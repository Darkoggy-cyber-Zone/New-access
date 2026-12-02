import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import {
  isValidPairingCode,
  normalizePairingCode,
  parseConnectionAddress,
  signSessionToken,
  SlidingWindowRateLimiter,
  verifyPassword,
  verifySessionToken,
} from './auth';
import {
  buildAndroidSourceBundle,
  getApkFilePath,
  getApkMetadata,
  saveUploadedApk,
} from './apkService';
import { NexusDatabase } from './db';
import { SignalingHub } from './signaling';

export interface NexusServerInstance {
  app: express.Express;
  httpServer: http.Server;
  db: NexusDatabase;
  signaling: SignalingHub;
  startedAt: number;
}

export function createNexusServer(options?: { dbPath?: string }): NexusServerInstance {
  const app = express();
  app.set('trust proxy', 1);

  const startedAt = Date.now();
  const db = new NexusDatabase(options?.dbPath);
  const httpServer = http.createServer(app);
  const signaling = new SignalingHub(httpServer, db);
  const pairLimiter = new SlidingWindowRateLimiter(12, 60_000);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (req: Request, res: Response) => {
    const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'wss' : 'ws';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
    res.json({
      status: 'ok',
      service: 'NEXUS REMOTE Signaling & Control Relay',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      onlineDevices: signaling.getOnlineDeviceCount(),
      activeControllers: signaling.getActiveControllerCount(),
      signalingUrl: `${proto}://${host}/ws/signaling`,
      timestamp: Date.now(),
    });
  });

  app.get('/api/devices', (_req: Request, res: Response) => {
    const online = signaling.listOnlineDevices();
    const onlineMap = new Map(online.map((d) => [d.deviceId, d]));
    const registered = db.listDevices(25).map((dev) => {
      const live = onlineMap.get(dev.id);
      return {
        id: dev.id,
        name: dev.name,
        model: dev.model,
        androidVersion: dev.androidVersion,
        localIp: dev.localIp,
        localPort: dev.localPort,
        passwordRequired: dev.passwordRequired,
        permissions: live?.permissions ?? dev.permissions,
        online: Boolean(live),
        screenState: live?.screenState ?? 'idle',
        locationSharingEnabled: live?.locationSharingEnabled ?? false,
        telemetry: live?.telemetry ?? null,
        location: live?.location ?? null,
        lastSeenAt: dev.lastSeenAt,
      };
    });
    res.json({ devices: registered });
  });

  app.get('/api/connections', (_req: Request, res: Response) => {
    db.expireStaleSessions();
    const sessions = db.listRecentSessions(30);
    const logs = db.listLogs(50);
    res.json({ sessions, logs });
  });

  app.post('/api/sessions/parse-address', (req: Request, res: Response) => {
    const address = typeof req.body?.address === 'string' ? req.body.address : '';
    try {
      const parsed = parseConnectionAddress(address);
      res.json({ parsed });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid connection address.',
      });
    }
  });

  app.post('/api/sessions/pair', (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = pairLimiter.check(`pair:${clientIp}`);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `Too many pairing attempts. Try again in ${rate.retryAfterSec}s.`,
      });
      return;
    }

    const rawCode = typeof req.body?.pairingCode === 'string' ? req.body.pairingCode : '';
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const controllerLabel =
      typeof req.body?.controllerLabel === 'string' && req.body.controllerLabel.trim()
        ? req.body.controllerLabel.trim().slice(0, 80)
        : 'Web Browser Controller';
    const connectionMode = req.body?.connectionMode === 'lan' ? 'lan' : 'relay';

    if (!rawCode && !deviceId) {
      res.status(400).json({ error: 'A pairing code or device ID is required.' });
      return;
    }

    if (rawCode && !isValidPairingCode(rawCode)) {
      res.status(400).json({ error: 'Pairing code must be a valid 6-digit code (e.g. NX-482910).' });
      return;
    }

    const normalizedCode = rawCode ? normalizePairingCode(rawCode) : '';
    const device = deviceId
      ? db.getDeviceById(deviceId)
      : db.findDeviceByPairingCode(normalizedCode);

    if (!device) {
      res.status(404).json({
        error: 'No matching Android device is currently registered with that pairing code.',
      });
      return;
    }

    if (normalizedCode && device.pairingCode !== normalizedCode) {
      db.appendLog({
        deviceId: device.id,
        eventType: 'auth:invalid_code',
        detail: 'Rejected pairing attempt due to mismatched pairing code',
        ipAddress: clientIp,
      });
      res.status(401).json({ error: 'Invalid pairing code for the selected device.' });
      return;
    }

    const liveDevice = signaling.getOnlineDevice(device.id);
    if (!liveDevice) {
      res.status(503).json({
        error: 'Device is registered but its Local Server is currently offline or unreachable on the relay.',
      });
      return;
    }

    if (device.passwordRequired) {
      if (!password) {
        res.status(401).json({
          error: 'This device requires a session password.',
          passwordRequired: true,
        });
        return;
      }
      if (!device.passwordHash || !verifyPassword(password, device.passwordHash)) {
        db.appendLog({
          deviceId: device.id,
          eventType: 'auth:invalid_password',
          detail: 'Rejected pairing attempt due to incorrect password',
          ipAddress: clientIp,
        });
        res.status(401).json({ error: 'Incorrect session password.', passwordRequired: true });
        return;
      }
    }

    // Password optional still requires explicit Android owner approval!
    const initialStatus = device.passwordRequired ? 'active' : 'pending_approval';
    const sessionId = `sess_${crypto.randomUUID()}`;
    const jti = crypto.randomUUID();
    const { token, expiresAt } = signSessionToken({
      jti,
      sessionId,
      deviceId: device.id,
      role: 'controller',
    });

    db.createSession({
      id: sessionId,
      deviceId: device.id,
      controllerLabel,
      connectionMode,
      status: initialStatus,
      tokenJti: jti,
      expiresAt,
      createdAt: Date.now(),
      endedAt: null,
      endReason: null,
    });

    db.appendLog({
      deviceId: device.id,
      sessionId,
      eventType: initialStatus === 'active' ? 'session:started' : 'session:awaiting_approval',
      detail:
        initialStatus === 'active'
          ? `Authenticated ${controllerLabel} via ${connectionMode.toUpperCase()}`
          : `Requested Android owner approval for ${controllerLabel}`,
      ipAddress: clientIp,
    });

    if (initialStatus === 'pending_approval') {
      signaling.notifyDeviceApprovalRequired(device.id, sessionId, controllerLabel, connectionMode);
    }

    res.status(201).json({
      session: {
        id: sessionId,
        deviceId: device.id,
        status: initialStatus,
        connectionMode,
        expiresAt,
      },
      token,
      device: liveDevice,
    });
  });

  app.get('/api/sessions/:id', (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload || payload.sessionId !== req.params.id) {
      res.status(401).json({ error: 'Valid session Bearer token required.' });
      return;
    }

    const session = db.getSessionById(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    res.json({
      session,
      device: signaling.getOnlineDevice(session.deviceId),
    });
  });

  app.post('/api/sessions/:id/disconnect', (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload || payload.sessionId !== req.params.id) {
      res.status(401).json({ error: 'Valid session Bearer token required.' });
      return;
    }

    const session = db.getSessionById(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    db.updateSessionStatus(session.id, 'disconnected', 'Disconnected by web controller');
    db.appendLog({
      deviceId: session.deviceId,
      sessionId: session.id,
      eventType: 'session:disconnected',
      detail: 'Remote session closed cleanly by web controller',
      ipAddress: req.ip || 'unknown',
    });
    signaling.notifySessionState(session.id, 'disconnected', 'Disconnected by web controller');

    res.json({ ok: true, sessionId: session.id, status: 'disconnected' });
  });

  // APK & Source Bundle Endpoints
  app.get('/api/apk/metadata', async (_req: Request, res: Response) => {
    try {
      const metadata = await getApkMetadata();
      res.json(metadata);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect APK artifacts.' });
    }
  });

  app.get('/api/apk/download', async (_req: Request, res: Response) => {
    const metadata = await getApkMetadata();
    if (!metadata.available) {
      res.status(404).json({
        error: 'Compiled signed APK artifact not present on server disk yet.',
        buildEnvironmentNotice: metadata.buildEnvironmentNotice,
        sourceBundleUrl: metadata.sourceBundleUrl,
      });
      return;
    }

    const apkPath = getApkFilePath();
    const stat = fs.statSync(apkPath);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${metadata.fileName}"`);
    res.setHeader('Content-Length', String(stat.size));
    if (metadata.sha256) {
      res.setHeader('X-SHA256-Checksum', metadata.sha256);
    }
    fs.createReadStream(apkPath).pipe(res);
  });

  app.get('/api/apk/source-bundle', async (_req: Request, res: Response) => {
    try {
      const bundle = await buildAndroidSourceBundle();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${bundle.fileName}"`);
      res.setHeader('Content-Length', String(bundle.buffer.length));
      res.setHeader('X-SHA256-Checksum', bundle.sha256);
      res.send(bundle.buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to package Android source.' });
    }
  });

  app.post(
    '/api/apk/upload',
    express.raw({ type: ['application/vnd.android.package-archive', 'application/octet-stream'], limit: '80mb' }),
    async (req: Request, res: Response) => {
      const configuredAdmin = process.env.NEXUS_ADMIN_TOKEN?.trim();
      if (!configuredAdmin) {
        res.status(503).json({
          error: 'APK upload is disabled until NEXUS_ADMIN_TOKEN is configured in server environment secrets.',
        });
        return;
      }

      const authHeader = req.headers.authorization || '';
      const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const a = Buffer.from(provided, 'utf8');
      const b = Buffer.from(configuredAdmin, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'Unauthorized APK upload token.' });
        return;
      }

      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Expected raw binary APK body.' });
        return;
      }

      try {
        const versionName = String(req.headers['x-apk-version'] || '1.0.0').slice(0, 32);
        const versionCode = Number(req.headers['x-apk-version-code'] || 1) || 1;
        const result = await saveUploadedApk(req.body, { versionName, versionCode, signed: true });
        res.status(201).json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid APK upload.' });
      }
    }
  );

  app.use('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return { app, httpServer, db, signaling, startedAt };
}

export async function attachFrontendAndStart(instance: NexusServerInstance, port = 3000): Promise<void> {
  const { app, httpServer } = instance;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await new Promise<void>((resolve) => {
    httpServer.listen(port, '0.0.0.0', () => resolve());
  });
}

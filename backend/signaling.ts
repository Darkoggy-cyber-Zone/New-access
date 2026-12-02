import type { IncomingMessage, Server as HttpServer } from 'node:http';
import crypto from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import {
  generatePairingCode,
  hashPassword,
  normalizePairingCode,
  verifySessionToken,
  type SessionTokenPayload,
} from './auth';
import { type NexusDatabase } from './db';

export interface LiveDeviceTelemetry {
  batteryLevel: number | null;
  isCharging: boolean | null;
  screenWidth: number | null;
  screenHeight: number | null;
  networkType: string | null;
  uptimeSeconds: number | null;
  updatedAt: number;
}

export interface LiveDeviceLocation {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  provider: string | null;
  updatedAt: number;
}

export interface LiveDeviceState {
  deviceId: string;
  name: string;
  model: string;
  androidVersion: string;
  localIp: string;
  localPort: number;
  pairingCode: string;
  passwordRequired: boolean;
  permissions: {
    mediaProjection: boolean;
    accessibility: boolean;
    location: boolean;
  };
  screenState: 'idle' | 'requesting_consent' | 'sharing' | 'stopped';
  locationSharingEnabled: boolean;
  telemetry: LiveDeviceTelemetry | null;
  location: LiveDeviceLocation | null;
  connectedAt: number;
}

interface DeviceConnection {
  ws: WebSocket;
  state: LiveDeviceState;
  remoteIp: string;
}

interface ControllerConnection {
  ws: WebSocket;
  tokenPayload: SessionTokenPayload;
  remoteIp: string;
}

export class SignalingHub {
  private readonly wss: WebSocketServer;
  private readonly db: NexusDatabase;
  private readonly devices = new Map<string, DeviceConnection>();
  private readonly controllersBySession = new Map<string, ControllerConnection>();
  private readonly expiryTimer: NodeJS.Timeout;
  private closed = false;

  constructor(httpServer: HttpServer, db: NexusDatabase) {
    this.db = db;
    this.wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (request: IncomingMessage, socket, head) => {
      const reqUrl = new URL(request.url || '/', 'http://localhost');
      if (reqUrl.pathname !== '/ws/signaling') {
        return;
      }
      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit('connection', ws, request);
      });
    });

    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));

    this.expiryTimer = setInterval(() => {
      if (this.closed) return;
      const expiredCount = this.db.expireStaleSessions();
      if (expiredCount > 0) {
        for (const [sessionId, ctrl] of this.controllersBySession.entries()) {
          const session = this.db.getSessionById(sessionId);
          if (!session || session.status === 'expired' || session.status === 'revoked') {
            this.sendJson(ctrl.ws, {
              type: 'session:terminated',
              sessionId,
              reason: session?.endReason || 'Session expired',
            });
            ctrl.ws.close(4001, 'Session expired');
            this.controllersBySession.delete(sessionId);
          }
        }
      }
    }, 15_000);
  }

  getOnlineDeviceCount(): number {
    return this.devices.size;
  }

  getActiveControllerCount(): number {
    return this.controllersBySession.size;
  }

  getOnlineDevice(deviceId: string): LiveDeviceState | null {
    return this.devices.get(deviceId)?.state ?? null;
  }

  listOnlineDevices(): LiveDeviceState[] {
    return Array.from(this.devices.values()).map((conn) => conn.state);
  }

  notifyDeviceApprovalRequired(deviceId: string, sessionId: string, controllerLabel: string, mode: 'lan' | 'relay'): boolean {
    const conn = this.devices.get(deviceId);
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.sendJson(conn.ws, {
      type: 'session:approval_required',
      sessionId,
      controllerLabel,
      connectionMode: mode,
      requestedAt: Date.now(),
    });
    return true;
  }

  notifySessionState(sessionId: string, status: string, reason?: string): void {
    const ctrl = this.controllersBySession.get(sessionId);
    if (ctrl && ctrl.ws.readyState === WebSocket.OPEN) {
      this.sendJson(ctrl.ws, {
        type: 'session:state',
        sessionId,
        status,
        reason: reason ?? null,
      });
      if (status === 'revoked' || status === 'expired' || status === 'disconnected') {
        ctrl.ws.close(4000, reason || status);
        this.controllersBySession.delete(sessionId);
      }
    }

    const session = this.db.getSessionById(sessionId);
    if (session) {
      const deviceConn = this.devices.get(session.deviceId);
      if (deviceConn && deviceConn.ws.readyState === WebSocket.OPEN) {
        this.sendJson(deviceConn.ws, {
          type: 'session:state',
          sessionId,
          status,
          reason: reason ?? null,
        });
      }
    }
  }

  close(): void {
    this.closed = true;
    clearInterval(this.expiryTimer);
    for (const client of this.wss.clients) {
      client.terminate();
    }
    this.devices.clear();
    this.controllersBySession.clear();
    this.wss.close();
  }

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const remoteIp = req.socket.remoteAddress || 'unknown';
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const roleParam = reqUrl.searchParams.get('role');
    const tokenParam = reqUrl.searchParams.get('token');

    let registeredDeviceId: string | null = null;
    let boundSessionId: string | null = null;

    if (roleParam === 'controller' && tokenParam) {
      const payload = verifySessionToken(tokenParam);
      if (!payload || payload.role !== 'controller') {
        this.sendJson(ws, { type: 'error', code: 'UNAUTHORIZED', message: 'Invalid or expired session token.' });
        ws.close(4001, 'Unauthorized');
        return;
      }

      const session = this.db.getSessionById(payload.sessionId);
      if (!session || (session.status !== 'active' && session.status !== 'pending_approval')) {
        this.sendJson(ws, { type: 'error', code: 'SESSION_INACTIVE', message: 'Session is no longer active.' });
        ws.close(4002, 'Session inactive');
        return;
      }

      boundSessionId = payload.sessionId;
      this.controllersBySession.set(payload.sessionId, {
        ws,
        tokenPayload: payload,
        remoteIp,
      });

      const liveDevice = this.getOnlineDevice(payload.deviceId);
      this.sendJson(ws, {
        type: 'controller:connected',
        sessionId: payload.sessionId,
        status: session.status,
        expiresAt: session.expiresAt,
        device: liveDevice,
      });
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      } catch {
        this.sendJson(ws, { type: 'error', code: 'BAD_JSON', message: 'Malformed WebSocket JSON payload.' });
        return;
      }

      const type = String(msg.type || '');

      if (type === 'ping') {
        this.sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      // Android Host registration
      if (type === 'device:register') {
        const deviceId = String(msg.deviceId || '').trim() || `nx-${crypto.randomUUID().slice(0, 8)}`;
        const name = String(msg.name || 'Android Device').slice(0, 80);
        const model = String(msg.model || 'Android').slice(0, 80);
        const androidVersion = String(msg.androidVersion || '14').slice(0, 24);
        const localIp = String(msg.localIp || '0.0.0.0').slice(0, 64);
        const localPort = Number(msg.localPort) || 8443;
        const pairingCode = msg.pairingCode
          ? normalizePairingCode(String(msg.pairingCode))
          : generatePairingCode();

        const rawPassword = typeof msg.password === 'string' && msg.password.length > 0 ? msg.password : null;
        const incomingHash = typeof msg.passwordHash === 'string' && msg.passwordHash.startsWith('scrypt$')
          ? msg.passwordHash
          : null;

        const existing = this.db.getDeviceById(deviceId);
        const passwordRequired = Boolean(msg.passwordRequired ?? (rawPassword || incomingHash));
        const passwordHash = passwordRequired
          ? rawPassword
            ? hashPassword(rawPassword)
            : incomingHash || existing?.passwordHash || null
          : null;

        const permsObj = (msg.permissions as Record<string, unknown> | undefined) || {};
        const permissions = {
          mediaProjection: Boolean(permsObj.mediaProjection),
          accessibility: Boolean(permsObj.accessibility),
          location: Boolean(permsObj.location),
        };

        const now = Date.now();
        this.db.upsertDevice({
          id: deviceId,
          name,
          model,
          androidVersion,
          localIp,
          localPort,
          pairingCode,
          passwordHash,
          passwordRequired,
          permissions,
          lastSeenAt: now,
          createdAt: existing?.createdAt || now,
        });

        registeredDeviceId = deviceId;
        const liveState: LiveDeviceState = {
          deviceId,
          name,
          model,
          androidVersion,
          localIp,
          localPort,
          pairingCode,
          passwordRequired,
          permissions,
          screenState: 'idle',
          locationSharingEnabled: Boolean(msg.locationSharingEnabled) && permissions.location,
          telemetry: null,
          location: null,
          connectedAt: now,
        };

        this.devices.set(deviceId, { ws, state: liveState, remoteIp });
        this.db.appendLog({
          deviceId,
          eventType: 'device:online',
          detail: `Local server registered (${localIp}:${localPort})`,
          ipAddress: remoteIp,
        });

        this.sendJson(ws, {
          type: 'device:registered',
          deviceId,
          pairingCode,
          passwordRequired,
          serverTime: now,
        });
        return;
      }

      // Device-originated messages require registeredDeviceId
      if (registeredDeviceId && this.devices.has(registeredDeviceId)) {
        const deviceConn = this.devices.get(registeredDeviceId)!;

        if (type === 'device:telemetry') {
          const t = (msg.telemetry as Record<string, unknown> | undefined) || msg;
          deviceConn.state.telemetry = {
            batteryLevel: typeof t.batteryLevel === 'number' ? t.batteryLevel : null,
            isCharging: typeof t.isCharging === 'boolean' ? t.isCharging : null,
            screenWidth: typeof t.screenWidth === 'number' ? t.screenWidth : null,
            screenHeight: typeof t.screenHeight === 'number' ? t.screenHeight : null,
            networkType: typeof t.networkType === 'string' ? t.networkType.slice(0, 40) : null,
            uptimeSeconds: typeof t.uptimeSeconds === 'number' ? t.uptimeSeconds : null,
            updatedAt: Date.now(),
          };

          if (msg.permissions && typeof msg.permissions === 'object') {
            const p = msg.permissions as Record<string, unknown>;
            deviceConn.state.permissions = {
              mediaProjection: Boolean(p.mediaProjection),
              accessibility: Boolean(p.accessibility),
              location: Boolean(p.location),
            };
          }

          this.broadcastToDeviceControllers(registeredDeviceId, {
            type: 'device:update',
            device: deviceConn.state,
          });
          return;
        }

        if (type === 'device:location') {
          const sharingEnabled = Boolean(msg.locationSharingEnabled) && deviceConn.state.permissions.location;
          deviceConn.state.locationSharingEnabled = sharingEnabled;
          if (!sharingEnabled) {
            deviceConn.state.location = null;
          } else if (typeof msg.latitude === 'number' && typeof msg.longitude === 'number') {
            deviceConn.state.location = {
              latitude: msg.latitude,
              longitude: msg.longitude,
              accuracyMeters: typeof msg.accuracyMeters === 'number' ? msg.accuracyMeters : null,
              provider: typeof msg.provider === 'string' ? msg.provider.slice(0, 32) : null,
              updatedAt: Date.now(),
            };
          }
          this.broadcastToDeviceControllers(registeredDeviceId, {
            type: 'device:update',
            device: deviceConn.state,
          });
          return;
        }

        if (type === 'device:screen-state') {
          const stateVal = String(msg.screenState || 'idle');
          if (
            stateVal === 'idle' ||
            stateVal === 'requesting_consent' ||
            stateVal === 'sharing' ||
            stateVal === 'stopped'
          ) {
            deviceConn.state.screenState = stateVal;
          }
          this.broadcastToDeviceControllers(registeredDeviceId, {
            type: 'device:update',
            device: deviceConn.state,
          });
          return;
        }

        if (type === 'session:approve' || type === 'session:reject') {
          const sessionId = String(msg.sessionId || '');
          const session = this.db.getSessionById(sessionId);
          if (!session || session.deviceId !== registeredDeviceId) {
            return;
          }
          if (type === 'session:approve') {
            this.db.updateSessionStatus(sessionId, 'active');
            this.db.appendLog({
              deviceId: registeredDeviceId,
              sessionId,
              eventType: 'session:approved',
              detail: 'Device owner approved remote access session',
              ipAddress: remoteIp,
            });
            this.notifySessionState(sessionId, 'active');
          } else {
            this.db.updateSessionStatus(sessionId, 'revoked', 'Rejected by Android device owner');
            this.db.appendLog({
              deviceId: registeredDeviceId,
              sessionId,
              eventType: 'session:rejected',
              detail: 'Device owner denied remote access request',
              ipAddress: remoteIp,
            });
            this.notifySessionState(sessionId, 'revoked', 'Rejected by Android device owner');
          }
          return;
        }

        if (type === 'session:emergency_stop') {
          const revoked = this.db.revokeAllDeviceSessions(registeredDeviceId, 'Emergency stop pressed on Android device');
          deviceConn.state.screenState = 'stopped';
          deviceConn.state.location = null;
          deviceConn.state.locationSharingEnabled = false;
          this.db.appendLog({
            deviceId: registeredDeviceId,
            eventType: 'session:emergency_stop',
            detail: `Emergency stop triggered; revoked ${revoked} active session(s)`,
            ipAddress: remoteIp,
          });
          for (const [sid, ctrl] of this.controllersBySession.entries()) {
            if (ctrl.tokenPayload.deviceId === registeredDeviceId) {
              this.notifySessionState(sid, 'revoked', 'Emergency stop triggered on Android device');
            }
          }
          return;
        }

        if (type === 'webrtc:offer' || type === 'webrtc:answer' || type === 'webrtc:ice-candidate') {
          const targetSessionId = String(msg.sessionId || '');
          const ctrl = this.controllersBySession.get(targetSessionId);
          if (ctrl && ctrl.tokenPayload.deviceId === registeredDeviceId && ctrl.ws.readyState === WebSocket.OPEN) {
            this.sendJson(ctrl.ws, { ...msg, from: 'device' });
          }
          return;
        }
      }

      // Controller-originated messages require bound active session
      if (boundSessionId) {
        const ctrl = this.controllersBySession.get(boundSessionId);
        if (!ctrl) return;

        const session = this.db.getSessionById(boundSessionId);
        if (!session || session.status !== 'active') {
          this.sendJson(ws, {
            type: 'error',
            code: 'SESSION_NOT_ACTIVE',
            message: 'Session must be approved and active before sending control or signaling messages.',
          });
          return;
        }

        const deviceConn = this.devices.get(session.deviceId);
        if (!deviceConn || deviceConn.ws.readyState !== WebSocket.OPEN) {
          this.sendJson(ws, {
            type: 'error',
            code: 'DEVICE_OFFLINE',
            message: 'Target Android device is currently offline.',
          });
          return;
        }

        if (type === 'webrtc:offer' || type === 'webrtc:answer' || type === 'webrtc:ice-candidate') {
          this.sendJson(deviceConn.ws, { ...msg, sessionId: boundSessionId, from: 'controller' });
          return;
        }

        if (type === 'screen:request_start' || type === 'screen:request_stop') {
          this.sendJson(deviceConn.ws, {
            type,
            sessionId: boundSessionId,
          });
          return;
        }

        if (type === 'control:action') {
          if (!deviceConn.state.permissions.accessibility) {
            this.sendJson(ws, {
              type: 'error',
              code: 'ACCESSIBILITY_DISABLED',
              message: 'Android AccessibilityService is not enabled by the device owner.',
            });
            return;
          }
          this.sendJson(deviceConn.ws, {
            type: 'control:action',
            sessionId: boundSessionId,
            action: msg.action,
          });
          return;
        }

        if (type === 'location:request') {
          this.sendJson(deviceConn.ws, {
            type: 'location:request',
            sessionId: boundSessionId,
          });
        }
      }
    });

    ws.on('close', () => {
      if (registeredDeviceId) {
        this.devices.delete(registeredDeviceId);
        if (!this.closed) {
          this.db.appendLog({
            deviceId: registeredDeviceId,
            eventType: 'device:offline',
            detail: 'Device disconnected from signaling relay',
            ipAddress: remoteIp,
          });
          this.broadcastToDeviceControllers(registeredDeviceId, {
            type: 'device:offline',
            deviceId: registeredDeviceId,
          });
        }
      }
      if (boundSessionId) {
        this.controllersBySession.delete(boundSessionId);
      }
    });
  }

  private broadcastToDeviceControllers(deviceId: string, payload: unknown): void {
    for (const ctrl of this.controllersBySession.values()) {
      if (ctrl.tokenPayload.deviceId === deviceId && ctrl.ws.readyState === WebSocket.OPEN) {
        this.sendJson(ctrl.ws, payload);
      }
    }
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import {
  hashPassword,
  parseConnectionAddress,
  signSessionToken,
  SlidingWindowRateLimiter,
  verifyPassword,
  verifySessionToken,
} from './auth';
import { createNexusServer } from './server';

test('scrypt password hashing and timing-safe verification', () => {
  const hash = hashPassword('nexus-secret-pass-2026');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('nexus-secret-pass-2026', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);
});

test('HMAC session token signing, verification, and expiration', () => {
  const { token } = signSessionToken(
    { jti: 'jti-1', sessionId: 'sess-1', deviceId: 'dev-1', role: 'controller' },
    60_000
  );
  const verified = verifySessionToken(token);
  assert.ok(verified);
  assert.equal(verified.sessionId, 'sess-1');
  assert.equal(verified.deviceId, 'dev-1');

  const tampered = `${token.slice(0, -2)}xx`;
  assert.equal(verifySessionToken(tampered), null);

  const { token: expiredToken } = signSessionToken(
    { jti: 'jti-2', sessionId: 'sess-2', deviceId: 'dev-1', role: 'controller' },
    -1000
  );
  assert.equal(verifySessionToken(expiredToken), null);
});

test('sliding window rate limiter blocks after max attempts', () => {
  const limiter = new SlidingWindowRateLimiter(3, 60_000);
  const t0 = 1_000_000;
  assert.equal(limiter.check('1.2.3.4', t0).allowed, true);
  assert.equal(limiter.check('1.2.3.4', t0 + 100).allowed, true);
  assert.equal(limiter.check('1.2.3.4', t0 + 200).allowed, true);
  const blocked = limiter.check('1.2.3.4', t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec > 0);
});

test('parseConnectionAddress rejects invalid ports and parses valid URIs', () => {
  assert.throws(() => parseConnectionAddress(''), /empty/i);
  assert.throws(() => parseConnectionAddress('192.168.1.5:99999'), /port/i);
  const parsed = parseConnectionAddress('ws://192.168.1.25:8443/ws/signaling?code=NX-123456');
  assert.equal(parsed.ipAddress, '192.168.1.25');
  assert.equal(parsed.port, 8443);
  assert.equal(parsed.pairingCode, 'NX-123456');
  assert.equal(parsed.mode, 'lan');
});

test('end-to-end WebSocket device registration, pairing, approval, location privacy, and emergency stop', async () => {
  const nexus = createNexusServer({ dbPath: ':memory:' });
  await new Promise<void>((resolve) => nexus.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = nexus.httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws/signaling`;

  const deviceWs = new WebSocket(wsUrl);
  let controllerWs: WebSocket | null = null;

  try {
    await new Promise<void>((resolve, reject) => {
      deviceWs.on('open', () => {
        deviceWs.send(
          JSON.stringify({
            type: 'device:register',
            deviceId: 'pixel-test-01',
            name: 'Pixel 9 Pro',
            model: 'Google Pixel 9 Pro',
            androidVersion: '15',
            localIp: '192.168.1.44',
            localPort: 8443,
            pairingCode: 'NX-778899',
            passwordRequired: false,
            permissions: { mediaProjection: false, accessibility: true, location: true },
          })
        );
      });
      deviceWs.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as { type: string };
        if (msg.type === 'device:registered') resolve();
      });
      deviceWs.on('error', reject);
    });

    // Location must remain null when locationSharingEnabled is false
    deviceWs.send(
      JSON.stringify({
        type: 'device:location',
        locationSharingEnabled: false,
        latitude: 37.7749,
        longitude: -122.4194,
      })
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(nexus.signaling.getOnlineDevice('pixel-test-01')?.location, null);

    // Pair controller without password -> enters pending_approval and notifies device
    const approvalPromise = new Promise<string>((resolve) => {
      deviceWs.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; sessionId?: string };
        if (msg.type === 'session:approval_required' && msg.sessionId) {
          resolve(msg.sessionId);
        }
      });
    });

    const pairRes = await fetch(`${baseUrl}/api/sessions/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: 'NX-778899', connectionMode: 'relay' }),
    });
    assert.equal(pairRes.status, 201);
    const pairBody = (await pairRes.json()) as {
      session: { id: string; status: string };
      token: string;
    };
    assert.equal(pairBody.session.status, 'pending_approval');

    const requestedSessionId = await approvalPromise;
    assert.equal(requestedSessionId, pairBody.session.id);

    // Connect controller WebSocket and wait for device approval
    controllerWs = new WebSocket(`${wsUrl}?role=controller&token=${encodeURIComponent(pairBody.token)}`);
    const activatedPromise = new Promise<void>((resolve) => {
      controllerWs!.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; status?: string };
        if (msg.type === 'session:state' && msg.status === 'active') {
          resolve();
        }
      });
    });

    await new Promise<void>((resolve) => controllerWs!.on('open', () => resolve()));
    deviceWs.send(JSON.stringify({ type: 'session:approve', sessionId: pairBody.session.id }));
    await activatedPromise;

    assert.equal(nexus.db.getSessionById(pairBody.session.id)?.status, 'active');

    // Emergency stop revokes active session immediately
    const revokedPromise = new Promise<void>((resolve) => {
      controllerWs!.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; status?: string };
        if (msg.type === 'session:state' && msg.status === 'revoked') {
          resolve();
        }
      });
    });
    deviceWs.send(JSON.stringify({ type: 'session:emergency_stop' }));
    await revokedPromise;
    assert.equal(nexus.db.getSessionById(pairBody.session.id)?.status, 'revoked');

    // APK metadata & source bundle endpoints work cleanly
    const apkMetaRes = await fetch(`${baseUrl}/api/apk/metadata`);
    assert.equal(apkMetaRes.status, 200);
    const apkMeta = (await apkMetaRes.json()) as { available: boolean; sourceBundleSizeBytes: number };
    assert.equal(apkMeta.available, false);
    assert.ok(apkMeta.sourceBundleSizeBytes > 1000);
  } finally {
    controllerWs?.close();
    deviceWs.close();
    nexus.signaling.close();
    await new Promise((r) => setTimeout(r, 20));
    nexus.db.close();
    await new Promise<void>((resolve) => nexus.httpServer.close(() => resolve()));
  }
});

test('saveUploadedApk rejects fake ZIP archives missing AndroidManifest.xml or classes.dex', async () => {
  const { saveUploadedApk } = await import('./apkService');
  const JSZip = (await import('jszip')).default;
  const fakeZip = new JSZip();
  fakeZip.file('README.txt', 'not an apk '.repeat(200));
  const fakeBuf = await fakeZip.generateAsync({ type: 'nodebuffer' });

  await assert.rejects(
    () => saveUploadedApk(fakeBuf, { versionName: '1.0.0', versionCode: 1 }),
    /AndroidManifest\.xml or classes\.dex/i
  );
});


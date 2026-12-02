import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyConnectionQuality,
  formatBytes,
  formatUptime,
  mapClientPointToNormalized,
  parseQuickConnectInput,
  projectLatLngToSvg,
} from './connectionHelpers';

test('parseQuickConnectInput parses nexus URI, JSON payload, and host:port', () => {
  const fromUri = parseQuickConnectInput('nexus://pair?host=192.168.1.42&port=8443&code=482910&mode=lan');
  assert.equal(fromUri.ipAddress, '192.168.1.42');
  assert.equal(fromUri.port, 8443);
  assert.equal(fromUri.pairingCode, 'NX-482910');
  assert.equal(fromUri.mode, 'lan');

  const fromJson = parseQuickConnectInput(
    JSON.stringify({
      host: '10.0.0.15',
      port: 9000,
      relayUrl: 'wss://relay.example.com/ws/signaling',
      pairingCode: 'NX-912345',
      passwordRequired: true,
    })
  );
  assert.equal(fromJson.mode, 'relay');
  assert.equal(fromJson.pairingCode, 'NX-912345');
  assert.equal(fromJson.passwordRequired, true);

  const fromHostPort = parseQuickConnectInput('192.168.0.88:8443');
  assert.equal(fromHostPort.ipAddress, '192.168.0.88');
  assert.equal(fromHostPort.port, 8443);
});

test('mapClientPointToNormalized accounts for object-contain letterboxing', () => {
  // 800x400 landscape container showing a 1080x2160 (1:2) portrait video -> rendered width is 200px centered at x=300..500
  const rect = { left: 0, top: 0, width: 800, height: 400 };
  const center = mapClientPointToNormalized(400, 200, rect, 1080, 2160);
  assert.equal(center.inside, true);
  assert.equal(center.xNorm, 0.5);
  assert.equal(center.yNorm, 0.5);

  const outsideLeft = mapClientPointToNormalized(100, 200, rect, 1080, 2160);
  assert.equal(outsideLeft.inside, false);
  assert.equal(outsideLeft.xNorm, 0);
});

test('classifyConnectionQuality and projection helpers return deterministic values', () => {
  assert.equal(classifyConnectionQuality(null, 0), 'Idle');
  assert.equal(classifyConnectionQuality(32, 0), 'Excellent');
  assert.equal(classifyConnectionQuality(95, 3), 'Good');
  assert.equal(classifyConnectionQuality(200, 5), 'Fair');
  assert.equal(classifyConnectionQuality(320, 12), 'Degraded');

  const origin = projectLatLngToSvg(0, 0, 800, 400);
  assert.deepEqual(origin, { x: 400, y: 200 });

  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatUptime(3665), '1h 1m 5s');
});

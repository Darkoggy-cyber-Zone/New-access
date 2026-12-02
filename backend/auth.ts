import crypto from 'node:crypto';

const EPHEMERAL_SECRET = crypto.randomBytes(32);

function getSigningSecret(): Buffer {
  const configured = process.env.NEXUS_TOKEN_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return EPHEMERAL_SECRET;
}

export interface SessionTokenPayload {
  jti: string;
  sessionId: string;
  deviceId: string;
  role: 'controller' | 'device';
  iat: number;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3) {
    return false;
  }
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) {
    return false;
  }
  const expected = Buffer.from(hexHash, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (expected.length !== derived.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, derived);
}

export function signSessionToken(
  payload: Omit<SessionTokenPayload, 'iat' | 'exp'>,
  ttlMs = 15 * 60 * 1000
): { token: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + ttlMs;
  const fullPayload: SessionTokenPayload = {
    ...payload,
    iat: now,
    exp: expiresAt,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return {
    token: `${encoded}.${signature}`,
    expiresAt,
  };
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  const dotIndex = token.indexOf('.');
  if (dotIndex <= 0) {
    return null;
  }
  const encoded = token.slice(0, dotIndex);
  const sig = token.slice(dotIndex + 1);
  if (!encoded || !sig) {
    return null;
  }

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed.sessionId || !parsed.deviceId || !parsed.jti || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function generatePairingCode(): string {
  const digits = crypto.randomInt(100000, 999999);
  return `NX-${digits}`;
}

export function isValidPairingCode(code: string): boolean {
  return /^NX-\d{6}$/i.test(code.trim()) || /^\d{6}$/.test(code.trim());
}

export function normalizePairingCode(code: string): string {
  const trimmed = code.trim().toUpperCase();
  if (/^\d{6}$/.test(trimmed)) {
    return `NX-${trimmed}`;
  }
  return trimmed;
}

export interface ParsedConnectionAddress {
  serverAddress: string;
  ipAddress: string;
  port: number;
  pairingCode: string;
  deviceId: string;
  mode: 'lan' | 'relay';
  passwordRequired: boolean;
}

export function parseConnectionAddress(rawInput: string): ParsedConnectionAddress {
  const input = rawInput.trim();
  if (!input) {
    throw new Error('Connection address cannot be empty.');
  }

  if (input.startsWith('{')) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(input) as Record<string, unknown>;
    } catch {
      throw new Error('Invalid JSON pairing payload.');
    }

    const host = typeof parsed.host === 'string' ? parsed.host.trim() : '';
    const relayUrl = typeof parsed.relayUrl === 'string' ? parsed.relayUrl.trim() : '';
    const portNum = typeof parsed.port === 'number' ? parsed.port : Number(parsed.port || 8443);
    const code = typeof parsed.pairingCode === 'string' ? normalizePairingCode(parsed.pairingCode) : '';
    const deviceId = typeof parsed.deviceId === 'string' ? parsed.deviceId.trim() : '';
    const passwordRequired = Boolean(parsed.passwordRequired);

    if (!host && !relayUrl) {
      throw new Error('Pairing payload is missing a server host or relay URL.');
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }
    if (code && !isValidPairingCode(code)) {
      throw new Error('Pairing code must be a 6-digit code (e.g. NX-482910).');
    }

    return {
      serverAddress: relayUrl || `wss://${host}:${portNum}/ws/signaling`,
      ipAddress: host,
      port: portNum,
      pairingCode: code,
      deviceId,
      mode: relayUrl ? 'relay' : 'lan',
      passwordRequired,
    };
  }

  // URL formats: nexus://pair?... | ws://... | wss://... | http://... | https://...
  if (/^(nexus|wss?|https?):\/\//i.test(input)) {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      throw new Error('Malformed server connection URL.');
    }

    const host = url.hostname;
    const defaultPort = url.protocol === 'wss:' || url.protocol === 'https:' ? 443 : 8443;
    const port = url.port ? Number(url.port) : defaultPort;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('URL contains an invalid port number.');
    }

    const qHost = url.searchParams.get('host')?.trim() || host;
    const qPort = url.searchParams.get('port') ? Number(url.searchParams.get('port')) : port;
    if (!Number.isInteger(qPort) || qPort < 1 || qPort > 65535) {
      throw new Error('Connection port must be between 1 and 65535.');
    }
    const rawCode = url.searchParams.get('code')?.trim() || url.searchParams.get('pairingCode')?.trim() || '';
    const pairingCode = rawCode ? normalizePairingCode(rawCode) : '';
    if (pairingCode && !isValidPairingCode(pairingCode)) {
      throw new Error('Connection address contains an invalid pairing code.');
    }
    const deviceId = url.searchParams.get('deviceId')?.trim() || '';
    const modeParam = url.searchParams.get('mode');
    const isPrivateIp = isPrivateOrLanHost(qHost);
    const mode: 'lan' | 'relay' =
      modeParam === 'relay' || modeParam === 'lan'
        ? modeParam
        : isPrivateIp
          ? 'lan'
          : 'relay';

    const serverAddress =
      url.protocol === 'nexus:'
        ? url.searchParams.get('relay')?.trim() || `wss://${qHost}:${qPort}/ws/signaling`
        : input;

    return {
      serverAddress,
      ipAddress: qHost,
      port: qPort,
      pairingCode,
      deviceId,
      mode,
      passwordRequired: url.searchParams.get('pw') === '1',
    };
  }

  // Host:Port shorthand e.g. 192.168.1.45:8443
  const hostPortMatch = /^([a-zA-Z0-9.-]+):(\d{1,5})$/.exec(input);
  if (hostPortMatch) {
    const [, ipAddress, portStr] = hostPortMatch;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }
    return {
      serverAddress: `ws://${ipAddress}:${port}/ws/signaling`,
      ipAddress,
      port,
      pairingCode: '',
      deviceId: '',
      mode: isPrivateOrLanHost(ipAddress) ? 'lan' : 'relay',
      passwordRequired: false,
    };
  }

  // Bare IPv4 or hostname
  if (/^[a-zA-Z0-9.-]+$/.test(input) && input.includes('.')) {
    return {
      serverAddress: `ws://${input}:8443/ws/signaling`,
      ipAddress: input,
      port: 8443,
      pairingCode: '',
      deviceId: '',
      mode: isPrivateOrLanHost(input) ? 'lan' : 'relay',
      passwordRequired: false,
    };
  }

  throw new Error('Enter a valid Server URL (ws:// / wss:// / nexus://), IP:Port, or QR JSON payload.');
}

export function isPrivateOrLanHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (h.startsWith('10.') || h.startsWith('192.168.')) return true;
  const match172 = /^172\.(\d+)\./.exec(h);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return h.endsWith('.local');
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(maxAttempts = 10, windowMs = 60_000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    const existing = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (existing.length >= this.maxAttempts) {
      const oldest = existing[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, existing);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    existing.push(now);
    this.hits.set(key, existing);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxAttempts - existing.length),
      retryAfterSec: 0,
    };
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}

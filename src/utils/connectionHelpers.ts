import type { StreamQualityMetrics } from '../types/nexus';

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}

export function formatUptime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function formatTimestamp(ts: number | string | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export interface ClientParsedAddress {
  serverAddress: string;
  ipAddress: string;
  port: number;
  pairingCode: string;
  deviceId: string;
  mode: 'lan' | 'relay';
  passwordRequired: boolean;
}

export function parseQuickConnectInput(raw: string): ClientParsedAddress {
  const input = raw.trim();
  if (!input) {
    throw new Error('Enter a connection address, IP:Port, or QR payload.');
  }

  if (input.startsWith('{')) {
    const obj = JSON.parse(input) as Record<string, unknown>;
    const host = typeof obj.host === 'string' ? obj.host.trim() : '';
    const relayUrl = typeof obj.relayUrl === 'string' ? obj.relayUrl.trim() : '';
    const port = Number(obj.port || 8443);
    const code = typeof obj.pairingCode === 'string' ? obj.pairingCode.trim().toUpperCase() : '';
    if (!host && !relayUrl) {
      throw new Error('QR payload does not contain a host or relay address.');
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }
    return {
      serverAddress: relayUrl || `ws://${host}:${port}/ws/signaling`,
      ipAddress: host,
      port,
      pairingCode: /^\d{6}$/.test(code) ? `NX-${code}` : code,
      deviceId: typeof obj.deviceId === 'string' ? obj.deviceId : '',
      mode: relayUrl ? 'relay' : 'lan',
      passwordRequired: Boolean(obj.passwordRequired),
    };
  }

  if (/^(nexus|wss?|https?):\/\//i.test(input)) {
    const url = new URL(input);
    const host = url.searchParams.get('host')?.trim() || url.hostname;
    const defaultPort = url.protocol === 'wss:' || url.protocol === 'https:' ? 443 : 8443;
    const port = Number(url.searchParams.get('port') || url.port || defaultPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }
    const rawCode = (url.searchParams.get('code') || url.searchParams.get('pairingCode') || '').trim().toUpperCase();
    const pairingCode = /^\d{6}$/.test(rawCode) ? `NX-${rawCode}` : rawCode;
    const modeParam = url.searchParams.get('mode');
    const isLan =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
    const mode: 'lan' | 'relay' =
      modeParam === 'lan' || modeParam === 'relay' ? modeParam : isLan ? 'lan' : 'relay';

    return {
      serverAddress:
        url.protocol === 'nexus:' ? url.searchParams.get('relay') || `wss://${host}:${port}/ws/signaling` : input,
      ipAddress: host,
      port,
      pairingCode,
      deviceId: url.searchParams.get('deviceId') || '',
      mode,
      passwordRequired: url.searchParams.get('pw') === '1',
    };
  }

  const hostPort = /^([a-zA-Z0-9.-]+):(\d{1,5})$/.exec(input);
  if (hostPort) {
    const port = Number(hostPort[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be between 1 and 65535.');
    }
    const host = hostPort[1];
    const isLan = host.startsWith('192.168.') || host.startsWith('10.') || host === 'localhost' || host === '127.0.0.1';
    return {
      serverAddress: `ws://${host}:${port}/ws/signaling`,
      ipAddress: host,
      port,
      pairingCode: '',
      deviceId: '',
      mode: isLan ? 'lan' : 'relay',
      passwordRequired: false,
    };
  }

  throw new Error('Unsupported address format. Paste a ws://, wss://, nexus:// URL, IP:Port, or QR JSON.');
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Maps client pointer coordinates inside a letterboxed (<video object-contain>) viewport
 * onto normalized [0..1] Android screen coordinates.
 */
export function mapClientPointToNormalized(
  clientX: number,
  clientY: number,
  containerRect: Rect,
  videoWidth: number,
  videoHeight: number
): { xNorm: number; yNorm: number; inside: boolean } {
  if (containerRect.width <= 0 || containerRect.height <= 0 || videoWidth <= 0 || videoHeight <= 0) {
    return { xNorm: 0, yNorm: 0, inside: false };
  }

  const containerAspect = containerRect.width / containerRect.height;
  const videoAspect = videoWidth / videoHeight;

  let renderedWidth = containerRect.width;
  let renderedHeight = containerRect.height;
  let offsetX = 0;
  let offsetY = 0;

  if (videoAspect > containerAspect) {
    renderedHeight = containerRect.width / videoAspect;
    offsetY = (containerRect.height - renderedHeight) / 2;
  } else {
    renderedWidth = containerRect.height * videoAspect;
    offsetX = (containerRect.width - renderedWidth) / 2;
  }

  const relX = clientX - containerRect.left - offsetX;
  const relY = clientY - containerRect.top - offsetY;
  const inside = relX >= 0 && relX <= renderedWidth && relY >= 0 && relY <= renderedHeight;

  const xNorm = Math.min(1, Math.max(0, relX / renderedWidth));
  const yNorm = Math.min(1, Math.max(0, relY / renderedHeight));

  return {
    xNorm: Number(xNorm.toFixed(4)),
    yNorm: Number(yNorm.toFixed(4)),
    inside,
  };
}

export function classifyConnectionQuality(rttMs: number | null, packetsLost: number): StreamQualityMetrics['tier'] {
  if (rttMs == null) return 'Idle';
  if (rttMs < 60 && packetsLost <= 2) return 'Excellent';
  if (rttMs < 140 && packetsLost <= 10) return 'Good';
  if (rttMs < 260) return 'Fair';
  return 'Degraded';
}

export function projectLatLngToSvg(
  lat: number,
  lng: number,
  width = 800,
  height = 400
): { x: number; y: number } {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const clampedLng = Math.max(-180, Math.min(180, lng));
  const x = ((clampedLng + 180) / 360) * width;
  const y = ((90 - clampedLat) / 180) * height;
  return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
}

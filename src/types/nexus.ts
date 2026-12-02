export type NavTab = 'dashboard' | 'connect' | 'screen' | 'device' | 'location' | 'apk';

export type SessionStatus =
  | 'disconnected'
  | 'pairing'
  | 'pending_approval'
  | 'active'
  | 'revoked'
  | 'expired'
  | 'error';

export interface DevicePermissions {
  mediaProjection: boolean;
  accessibility: boolean;
  location: boolean;
}

export interface DeviceTelemetry {
  batteryLevel: number | null;
  isCharging: boolean | null;
  screenWidth: number | null;
  screenHeight: number | null;
  networkType: string | null;
  uptimeSeconds: number | null;
  updatedAt: number;
}

export interface DeviceLocation {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  provider: string | null;
  updatedAt: number;
}

export interface LiveDevice {
  id?: string;
  deviceId?: string;
  name: string;
  model: string;
  androidVersion: string;
  localIp: string;
  localPort: number;
  passwordRequired: boolean;
  permissions: DevicePermissions;
  online?: boolean;
  screenState: 'idle' | 'requesting_consent' | 'sharing' | 'stopped';
  locationSharingEnabled: boolean;
  telemetry: DeviceTelemetry | null;
  location: DeviceLocation | null;
  lastSeenAt?: number;
}

export interface SessionSummary {
  id: string;
  deviceId: string;
  deviceName?: string;
  deviceModel?: string;
  controllerLabel: string;
  connectionMode: 'lan' | 'relay';
  status: string;
  expiresAt: number;
  createdAt: number;
  endedAt: number | null;
  endReason: string | null;
}

export interface ConnectionLogEntry {
  id: number;
  deviceId: string;
  deviceName: string | null;
  sessionId: string | null;
  eventType: string;
  detail: string;
  ipAddress: string;
  createdAt: number;
}

export interface ServerHealth {
  status: string;
  service: string;
  uptimeSeconds: number;
  onlineDevices: number;
  activeControllers: number;
  signalingUrl: string;
  timestamp: number;
}

export interface ApkMetadata {
  available: boolean;
  fileName: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  sizeBytes: number | null;
  sha256: string | null;
  signed: boolean;
  updatedAt: string | null;
  downloadUrl: string | null;
  sourceBundleUrl: string;
  sourceBundleSizeBytes: number;
  sourceBundleSha256: string;
  buildEnvironmentNotice: string;
}

export interface StreamQualityMetrics {
  rttMs: number | null;
  bitrateKbps: number | null;
  packetsLost: number;
  frameWidth: number | null;
  frameHeight: number | null;
  fps: number | null;
  tier: 'Excellent' | 'Good' | 'Fair' | 'Degraded' | 'Idle';
}

export type RemoteControlAction =
  | { kind: 'tap'; xNorm: number; yNorm: number }
  | { kind: 'swipe'; startXNorm: number; startYNorm: number; endXNorm: number; endYNorm: number; durationMs: number }
  | { kind: 'scroll'; xNorm: number; yNorm: number; deltaY: number }
  | { kind: 'text'; text: string }
  | { kind: 'nav_home' }
  | { kind: 'nav_back' }
  | { kind: 'nav_recents' };

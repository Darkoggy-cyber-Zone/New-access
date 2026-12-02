import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface DeviceRecord {
  id: string;
  name: string;
  model: string;
  androidVersion: string;
  localIp: string;
  localPort: number;
  pairingCode: string;
  passwordHash: string | null;
  passwordRequired: boolean;
  permissions: {
    mediaProjection: boolean;
    accessibility: boolean;
    location: boolean;
  };
  lastSeenAt: number;
  createdAt: number;
}

export type SessionStatus = 'pending_approval' | 'active' | 'revoked' | 'expired' | 'disconnected';

export interface SessionRecord {
  id: string;
  deviceId: string;
  deviceName?: string;
  deviceModel?: string;
  controllerLabel: string;
  connectionMode: 'lan' | 'relay';
  status: SessionStatus;
  tokenJti: string;
  expiresAt: number;
  createdAt: number;
  endedAt: number | null;
  endReason: string | null;
}

export interface ConnectionLogRecord {
  id: number;
  deviceId: string;
  deviceName: string | null;
  sessionId: string | null;
  eventType: string;
  detail: string;
  ipAddress: string;
  createdAt: number;
}

export class NexusDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolvedPath =
      dbPath || process.env.NEXUS_DB_PATH?.trim() || path.resolve(process.cwd(), 'data', 'nexus-remote.db');

    if (resolvedPath !== ':memory:') {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }

    this.db = new DatabaseSync(resolvedPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        model TEXT NOT NULL,
        android_version TEXT NOT NULL,
        local_ip TEXT NOT NULL,
        local_port INTEGER NOT NULL,
        pairing_code TEXT NOT NULL,
        password_hash TEXT,
        password_required INTEGER NOT NULL DEFAULT 0,
        permissions_json TEXT NOT NULL,
        last_seen_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_devices_pairing_code ON devices(pairing_code);

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        controller_label TEXT NOT NULL,
        connection_mode TEXT NOT NULL,
        status TEXT NOT NULL,
        token_jti TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        ended_at INTEGER,
        end_reason TEXT,
        FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_device_id ON sessions(device_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);

      CREATE TABLE IF NOT EXISTS connection_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL,
        session_id TEXT,
        event_type TEXT NOT NULL,
        detail TEXT NOT NULL,
        ip_address TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_logs_created_at ON connection_logs(created_at DESC);
    `);
  }

  upsertDevice(device: DeviceRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO devices (
        id, name, model, android_version, local_ip, local_port,
        pairing_code, password_hash, password_required, permissions_json,
        last_seen_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        model = excluded.model,
        android_version = excluded.android_version,
        local_ip = excluded.local_ip,
        local_port = excluded.local_port,
        pairing_code = excluded.pairing_code,
        password_hash = excluded.password_hash,
        password_required = excluded.password_required,
        permissions_json = excluded.permissions_json,
        last_seen_at = excluded.last_seen_at
    `);
    stmt.run(
      device.id,
      device.name,
      device.model,
      device.androidVersion,
      device.localIp,
      device.localPort,
      device.pairingCode,
      device.passwordHash,
      device.passwordRequired ? 1 : 0,
      JSON.stringify(device.permissions),
      device.lastSeenAt,
      device.createdAt
    );
  }

  getDeviceById(id: string): DeviceRecord | null {
    const row = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapDeviceRow(row) : null;
  }

  findDeviceByPairingCode(code: string): DeviceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM devices WHERE pairing_code = ? ORDER BY last_seen_at DESC LIMIT 1')
      .get(code) as Record<string, unknown> | undefined;
    return row ? this.mapDeviceRow(row) : null;
  }

  listDevices(limit = 25): DeviceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM devices ORDER BY last_seen_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapDeviceRow(r));
  }

  createSession(session: SessionRecord): void {
    this.db
      .prepare(`
        INSERT INTO sessions (
          id, device_id, controller_label, connection_mode, status,
          token_jti, expires_at, created_at, ended_at, end_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        session.id,
        session.deviceId,
        session.controllerLabel,
        session.connectionMode,
        session.status,
        session.tokenJti,
        session.expiresAt,
        session.createdAt,
        session.endedAt,
        session.endReason
      );
  }

  getSessionById(id: string): SessionRecord | null {
    const row = this.db
      .prepare(`
        SELECT s.*, d.name AS device_name, d.model AS device_model
        FROM sessions s
        LEFT JOIN devices d ON d.id = s.device_id
        WHERE s.id = ?
      `)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapSessionRow(row) : null;
  }

  updateSessionStatus(id: string, status: SessionStatus, endReason?: string | null): void {
    const endedAt = status === 'revoked' || status === 'expired' || status === 'disconnected' ? Date.now() : null;
    this.db
      .prepare(`
        UPDATE sessions
        SET status = ?, ended_at = COALESCE(?, ended_at), end_reason = COALESCE(?, end_reason)
        WHERE id = ?
      `)
      .run(status, endedAt, endReason ?? null, id);
  }

  listRecentSessions(limit = 30): SessionRecord[] {
    const rows = this.db
      .prepare(`
        SELECT s.*, d.name AS device_name, d.model AS device_model
        FROM sessions s
        LEFT JOIN devices d ON d.id = s.device_id
        ORDER BY s.created_at DESC
        LIMIT ?
      `)
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapSessionRow(r));
  }

  expireStaleSessions(now = Date.now()): number {
    const result = this.db
      .prepare(`
        UPDATE sessions
        SET status = 'expired', ended_at = ?, end_reason = 'Token lifetime expired'
        WHERE status IN ('active', 'pending_approval') AND expires_at <= ?
      `)
      .run(now, now);
    return Number(result.changes || 0);
  }

  revokeAllDeviceSessions(deviceId: string, reason = 'Emergency stop triggered by device owner'): number {
    const now = Date.now();
    const result = this.db
      .prepare(`
        UPDATE sessions
        SET status = 'revoked', ended_at = ?, end_reason = ?
        WHERE device_id = ? AND status IN ('active', 'pending_approval')
      `)
      .run(now, reason, deviceId);
    return Number(result.changes || 0);
  }

  appendLog(entry: {
    deviceId: string;
    sessionId?: string | null;
    eventType: string;
    detail: string;
    ipAddress: string;
  }): void {
    this.db
      .prepare(`
        INSERT INTO connection_logs (device_id, session_id, event_type, detail, ip_address, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(entry.deviceId, entry.sessionId ?? null, entry.eventType, entry.detail, entry.ipAddress, Date.now());
  }

  listLogs(limit = 50): ConnectionLogRecord[] {
    const rows = this.db
      .prepare(`
        SELECT l.*, d.name AS device_name
        FROM connection_logs l
        LEFT JOIN devices d ON d.id = l.device_id
        ORDER BY l.created_at DESC
        LIMIT ?
      `)
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      deviceId: String(r.device_id),
      deviceName: r.device_name ? String(r.device_name) : null,
      sessionId: r.session_id ? String(r.session_id) : null,
      eventType: String(r.event_type),
      detail: String(r.detail),
      ipAddress: String(r.ip_address),
      createdAt: Number(r.created_at),
    }));
  }

  close(): void {
    this.db.close();
  }

  private mapDeviceRow(row: Record<string, unknown>): DeviceRecord {
    let permissions = { mediaProjection: false, accessibility: false, location: false };
    try {
      permissions = JSON.parse(String(row.permissions_json || '{}'));
    } catch {
      // default false
    }
    return {
      id: String(row.id),
      name: String(row.name),
      model: String(row.model),
      androidVersion: String(row.android_version),
      localIp: String(row.local_ip),
      localPort: Number(row.local_port),
      pairingCode: String(row.pairing_code),
      passwordHash: row.password_hash ? String(row.password_hash) : null,
      passwordRequired: Boolean(row.password_required),
      permissions: {
        mediaProjection: Boolean(permissions.mediaProjection),
        accessibility: Boolean(permissions.accessibility),
        location: Boolean(permissions.location),
      },
      lastSeenAt: Number(row.last_seen_at),
      createdAt: Number(row.created_at),
    };
  }

  private mapSessionRow(row: Record<string, unknown>): SessionRecord {
    return {
      id: String(row.id),
      deviceId: String(row.device_id),
      deviceName: row.device_name ? String(row.device_name) : undefined,
      deviceModel: row.device_model ? String(row.device_model) : undefined,
      controllerLabel: String(row.controller_label),
      connectionMode: row.connection_mode === 'lan' ? 'lan' : 'relay',
      status: String(row.status) as SessionStatus,
      tokenJti: String(row.token_jti),
      expiresAt: Number(row.expires_at),
      createdAt: Number(row.created_at),
      endedAt: row.ended_at != null ? Number(row.ended_at) : null,
      endReason: row.end_reason ? String(row.end_reason) : null,
    };
  }
}

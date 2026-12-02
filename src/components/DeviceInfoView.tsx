import { useMemo, useState } from 'react';
import { Battery, BatteryCharging, Cpu, Monitor, Search, Shield, Wifi } from 'lucide-react';
import type { ConnectionLogEntry, LiveDevice, SessionSummary } from '../types/nexus';
import { formatTimestamp, formatUptime } from '../utils/connectionHelpers';

interface DeviceInfoViewProps {
  connectedDevice: LiveDevice | null;
  devices: LiveDevice[];
  sessionsHistory: SessionSummary[];
  logs: ConnectionLogEntry[];
}

export function DeviceInfoView({
  connectedDevice,
  devices,
  sessionsHistory,
  logs,
}: DeviceInfoViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [eventFilter, setEventFilter] = useState<'all' | 'session' | 'auth' | 'device'>('all');

  const activeTarget = connectedDevice || devices.find((d) => d.online) || devices[0] || null;

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (eventFilter !== 'all' && !entry.eventType.startsWith(eventFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        entry.detail.toLowerCase().includes(q) ||
        entry.eventType.toLowerCase().includes(q) ||
        (entry.deviceName || entry.deviceId).toLowerCase().includes(q)
      );
    });
  }, [eventFilter, logs, searchQuery]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Device Information</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Live hardware telemetry, Android permission state, and persisted connection audit logs.
        </p>
      </div>

      {/* Hardware Telemetry Grid */}
      {!activeTarget ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-8 text-center">
          <Cpu className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No device telemetry available</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Connect an Android host to inspect battery level, screen resolution, server uptime, and permissions.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Device Model</span>
              <Cpu className="w-4 h-4 text-indigo-500" />
            </div>
            <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-50">{activeTarget.model}</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {activeTarget.name} · Android {activeTarget.androidVersion}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Battery &amp; Power</span>
              {activeTarget.telemetry?.isCharging ? (
                <BatteryCharging className="w-4 h-4 text-emerald-500" />
              ) : (
                <Battery className="w-4 h-4 text-indigo-500" />
              )}
            </div>
            <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-50 tabular-nums font-mono">
              {activeTarget.telemetry?.batteryLevel != null ? `${activeTarget.telemetry.batteryLevel}%` : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {activeTarget.telemetry?.isCharging == null
                ? 'Waiting for telemetry'
                : activeTarget.telemetry.isCharging
                  ? 'Charging'
                  : 'On battery'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Screen Resolution</span>
              <Monitor className="w-4 h-4 text-blue-500" />
            </div>
            <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
              {activeTarget.telemetry?.screenWidth && activeTarget.telemetry?.screenHeight
                ? `${activeTarget.telemetry.screenWidth} × ${activeTarget.telemetry.screenHeight}`
                : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Capture state: {activeTarget.screenState}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Network &amp; Local Endpoint</span>
              <Wifi className="w-4 h-4 text-indigo-500" />
            </div>
            <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-50">
              {activeTarget.telemetry?.networkType || (activeTarget.online ? 'Connected' : 'Offline')}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {activeTarget.localIp}:{activeTarget.localPort}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Local Server Uptime</span>
              <Shield className="w-4 h-4 text-emerald-500" />
            </div>
            <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
              {formatUptime(activeTarget.telemetry?.uptimeSeconds)}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {activeTarget.passwordRequired ? 'Password + Pairing protected' : 'Pairing + Approval protected'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Granted Permissions</span>
              <Shield className="w-4 h-4 text-indigo-500" />
            </div>
            <div className="mt-2 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">MediaProjection</span>
                <span className={activeTarget.permissions.mediaProjection ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-400'}>
                  {activeTarget.permissions.mediaProjection ? 'Active' : 'Prompt on share'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">AccessibilityService</span>
                <span className={activeTarget.permissions.accessibility ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-400'}>
                  {activeTarget.permissions.accessibility ? 'Enabled' : 'Disabled'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Location</span>
                <span className={activeTarget.permissions.location ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-400'}>
                  {activeTarget.permissions.location ? 'Permitted' : 'Denied'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Connection History & Audit Log */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Connection &amp; Security Audit History
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {sessionsHistory.length} session record(s) · {logs.length} security event(s)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="Filter connection logs"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search logs..."
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['all', 'session', 'auth', 'device'] as const).map((filterKey) => (
                <button
                  key={filterKey}
                  type="button"
                  onClick={() => setEventFilter(filterKey)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors ${
                    eventFilter === filterKey
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {filterKey}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No matching connection log entries found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Event</th>
                  <th className="py-2.5 pr-4 font-medium">Device</th>
                  <th className="py-2.5 pr-4 font-medium">Details</th>
                  <th className="py-2.5 pr-4 font-medium">Source IP</th>
                  <th className="py-2.5 text-right font-medium">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="h-10 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2 pr-4 font-mono text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                      {log.eventType}
                    </td>
                    <td className="py-2 pr-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {log.deviceName || log.deviceId}
                    </td>
                    <td className="py-2 pr-4 text-slate-600 dark:text-slate-300">{log.detail}</td>
                    <td className="py-2 pr-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {log.ipAddress}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestamp(log.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

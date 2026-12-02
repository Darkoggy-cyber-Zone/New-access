import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Download,
  Lock,
  Monitor,
  Server,
  ShieldCheck,
  Smartphone,
  Wifi,
} from 'lucide-react';
import type {
  ApkMetadata,
  LiveDevice,
  NavTab,
  ServerHealth,
  SessionStatus,
  SessionSummary,
} from '../types/nexus';
import { formatBytes, formatTimestamp, formatUptime } from '../utils/connectionHelpers';

interface DashboardViewProps {
  health: ServerHealth | null;
  devices: LiveDevice[];
  sessionsHistory: SessionSummary[];
  apkMetadata: ApkMetadata | null;
  sessionStatus: SessionStatus;
  connectedDevice: LiveDevice | null;
  loading: boolean;
  onNavigate: (tab: NavTab) => void;
  onSelectDeviceForConnect: (device: LiveDevice) => void;
  onDisconnect: () => void;
}

export function DashboardView({
  health,
  devices,
  sessionsHistory,
  apkMetadata,
  sessionStatus,
  connectedDevice,
  loading,
  onNavigate,
  onSelectDeviceForConnect,
  onDisconnect,
}: DashboardViewProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const onlineDevices = useMemo(() => devices.filter((d) => d.online), [devices]);

  const statusText =
    sessionStatus === 'active'
      ? 'Session Active'
      : sessionStatus === 'pending_approval'
        ? 'Awaiting Android Approval'
        : sessionStatus === 'pairing'
          ? 'Pairing'
          : 'Standby';

  return (
    <div className="space-y-8">
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 sm:p-8">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-indigo-600 dark:text-indigo-400">Android Remote Access</span>
              <span aria-hidden="true">·</span>
              <span>Local Server &amp; WebRTC Relay</span>
              <span aria-hidden="true">·</span>
              <span>Explicit Consent Required</span>
            </div>

            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Control authorized Android devices from any screen.
            </h1>

            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              NEXUS REMOTE pairs your browser directly with an integrated Android Local Server over LAN WebSocket or
              authenticated cloud relay, streaming MediaProjection video via WebRTC with explicit owner approval.
            </p>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            {sessionStatus === 'active' || sessionStatus === 'pending_approval' ? (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('screen')}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                >
                  <Monitor className="w-4 h-4" />
                  Open Remote Screen
                </button>
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  Disconnect Session
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('connect')}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
              >
                Quick Connect
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('apk')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              {apkMetadata?.available ? 'Download Android APK' : 'Android APK & Source'}
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-slate-900 overflow-hidden relative min-h-[220px]">
          {!imageFailed ? (
            <img
              src="/src/assets/images/nexus_device_hardware_1796206929079.jpg"
              alt="Android smartphone running NEXUS REMOTE local server grid"
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
              className="w-full h-full object-cover lg:h-full"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-gradient-to-br from-slate-900 via-indigo-950/60 to-slate-900 text-slate-200">
              <Smartphone className="w-10 h-10 text-indigo-400 mb-3" />
              <p className="text-sm font-medium">NEXUS REMOTE Android Host</p>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent flex flex-col justify-end p-5">
            <div className="flex items-center justify-between gap-4 text-xs text-slate-200">
              <div>
                <p className="font-semibold text-sm text-white">
                  {connectedDevice ? connectedDevice.name : 'Native Android Local Server'}
                </p>
                <p className="text-slate-300 mt-0.5">
                  {connectedDevice
                    ? `${connectedDevice.model} · Android ${connectedDevice.androidVersion}`
                    : `APK v${apkMetadata?.versionName ?? '1.0.0'} · MediaProjection + AccessibilityService`}
                </p>
              </div>
              <span className="font-mono text-xs text-indigo-300 whitespace-nowrap shrink-0">
                {apkMetadata?.available && apkMetadata.sizeBytes
                  ? formatBytes(apkMetadata.sizeBytes)
                  : formatBytes(apkMetadata?.sourceBundleSizeBytes)}
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/65 backdrop-blur-md p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Connection Status</span>
            <Activity className="w-4 h-4 text-indigo-500" />
          </div>
          <p className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-50">{statusText}</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {connectedDevice ? `Paired with ${connectedDevice.name}` : 'No active remote session'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/65 backdrop-blur-md p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Relay Server</span>
            <Server className="w-4 h-4 text-blue-500" />
          </div>
          <p className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
            {health?.status === 'ok' ? 'Operational' : loading ? 'Checking' : 'Offline'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Uptime {formatUptime(health?.uptimeSeconds)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/65 backdrop-blur-md p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Online Devices</span>
            <Wifi className="w-4 h-4 text-indigo-500" />
          </div>
          <p className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
            {onlineDevices.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {devices.length} total registered
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/65 backdrop-blur-md p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Security Model</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-50">Explicit Consent</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Short-lived HMAC tokens · scrypt hash
          </p>
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Registered Android Hosts</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live hosts connected to the signaling relay
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('connect')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0"
            >
              Pair New
            </button>
          </div>

          {devices.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
              <Smartphone className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">No Android hosts registered yet</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Install NEXUS REMOTE on Android, start the Local Server, and connect using the pairing code or QR.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('apk')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-3.5 py-2 text-xs font-medium hover:opacity-90 transition-opacity"
              >
                Get Android App
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {devices.map((dev) => {
                const devId = dev.id || dev.deviceId || '';
                return (
                  <li key={devId} className="py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {dev.name}
                        </span>
                        {dev.passwordRequired && (
                          <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-label="Password protected" />
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate font-mono tabular-nums">
                        {dev.model} · Android {dev.androidVersion} · {dev.localIp}:{dev.localPort}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className={`text-xs font-medium ${
                          dev.online ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {dev.online ? 'Online' : 'Offline'}
                      </span>
                      {dev.online && (
                        <button
                          type="button"
                          onClick={() => onSelectDeviceForConnect(dev)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                        >
                          Connect
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Recent Connections</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                SQLite-persisted remote session history
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('device')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0"
            >
              Full Audit Log
            </button>
          </div>

          {sessionsHistory.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">No recorded sessions yet</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Completed, active, and revoked pairing sessions will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 pr-4 font-medium">Device</th>
                    <th className="py-2.5 pr-4 font-medium">Transport</th>
                    <th className="py-2.5 pr-4 font-medium">State</th>
                    <th className="py-2.5 text-right font-medium">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {sessionsHistory.slice(0, 6).map((sess) => (
                    <tr key={sess.id} className="h-10 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 pr-4 font-medium text-slate-900 dark:text-slate-100">
                        {sess.deviceName || sess.deviceId}
                      </td>
                      <td className="py-2 pr-4 font-mono uppercase text-slate-600 dark:text-slate-300">
                        {sess.connectionMode}
                      </td>
                      <td className="py-2 pr-4">
                        <span
                          className={
                            sess.status === 'active'
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : sess.status === 'pending_approval'
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : sess.status === 'revoked'
                                  ? 'text-rose-600 dark:text-rose-400 font-medium'
                                  : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {sess.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatTimestamp(sess.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

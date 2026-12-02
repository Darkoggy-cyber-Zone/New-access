import { useEffect, useState } from 'react';
import {
  Cpu,
  Download,
  LayoutDashboard,
  Link2,
  MapPin,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { ApkDownloadView } from './components/ApkDownloadView';
import { ConnectDeviceView } from './components/ConnectDeviceView';
import { DashboardView } from './components/DashboardView';
import { DeviceInfoView } from './components/DeviceInfoView';
import { LocationView } from './components/LocationView';
import { RemoteScreenView } from './components/RemoteScreenView';
import { useNexusSession } from './hooks/useNexusSession';
import type { LiveDevice, NavTab } from './types/nexus';

const NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'connect', label: 'Connect Device', shortLabel: 'Connect', icon: Link2 },
  { id: 'screen', label: 'Remote Screen', shortLabel: 'Screen', icon: Monitor },
  { id: 'device', label: 'Device Info', shortLabel: 'Device', icon: Cpu },
  { id: 'location', label: 'Location', shortLabel: 'Map', icon: MapPin },
  { id: 'apk', label: 'Android APK', shortLabel: 'APK', icon: Download },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [darkMode, setDarkMode] = useState(true);
  const [preselectedDevice, setPreselectedDevice] = useState<LiveDevice | null>(null);

  const nexus = useNexusSession();

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  const handleSelectDeviceForConnect = (device: LiveDevice) => {
    setPreselectedDevice(device);
    setActiveTab('connect');
  };

  const activeItem = NAV_ITEMS.find((item) => item.id === activeTab) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-950/80 backdrop-blur-xl z-20">
        <div className="h-16 px-6 flex items-center border-b border-slate-200 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            NEXUS REMOTE
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors duration-100 whitespace-nowrap ${
                  isActive
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 px-2">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />
              {nexus.sessionStatus === 'active'
                ? 'Active Session'
                : nexus.sessionStatus === 'pending_approval'
                  ? 'Pending Approval'
                  : 'Standby'}
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              {nexus.health?.onlineDevices ?? 0} online
            </span>
          </div>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors duration-100"
          >
            <span>{darkMode ? 'Theme: Dark' : 'Theme: Light'}</span>
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 md:pl-64 flex flex-col min-w-0">
        {/* Top Bar (Strict 3-zone contract) */}
        <header className="sticky top-0 z-10 h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-[#090D16]/85 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="md:hidden font-display text-base font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              NEXUS REMOTE
            </span>
            <span className="hidden md:inline text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
              {activeItem.label}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span>
              {nexus.connectedDevice
                ? `Connected: ${nexus.connectedDevice.name}`
                : 'No active remote device'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="md:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {nexus.sessionStatus === 'active' || nexus.sessionStatus === 'pending_approval' ? (
              <button
                type="button"
                onClick={() => void nexus.disconnectSession()}
                className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('connect')}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                Quick Connect
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 sm:px-8 py-6 pb-24 md:pb-10 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              health={nexus.health}
              devices={nexus.devices}
              sessionsHistory={nexus.sessionsHistory}
              apkMetadata={nexus.apkMetadata}
              sessionStatus={nexus.sessionStatus}
              connectedDevice={nexus.connectedDevice}
              loading={nexus.loadingOverview}
              onNavigate={setActiveTab}
              onSelectDeviceForConnect={handleSelectDeviceForConnect}
              onDisconnect={() => void nexus.disconnectSession()}
            />
          )}

          {activeTab === 'connect' && (
            <ConnectDeviceView
              health={nexus.health}
              devices={nexus.devices}
              sessionStatus={nexus.sessionStatus}
              connectedDevice={nexus.connectedDevice}
              connectionError={nexus.connectionError}
              preselectedDevice={preselectedDevice}
              onPair={nexus.pairWithDevice}
              onDisconnect={() => void nexus.disconnectSession()}
            />
          )}

          {activeTab === 'screen' && (
            <RemoteScreenView
              sessionStatus={nexus.sessionStatus}
              connectedDevice={nexus.connectedDevice}
              remoteStream={nexus.remoteStream}
              streamMetrics={nexus.streamMetrics}
              onRequestScreenStart={nexus.requestScreenStart}
              onRequestScreenStop={nexus.requestScreenStop}
              onSendControl={nexus.sendControlAction}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'device' && (
            <DeviceInfoView
              connectedDevice={nexus.connectedDevice}
              devices={nexus.devices}
              sessionsHistory={nexus.sessionsHistory}
              logs={nexus.logs}
            />
          )}

          {activeTab === 'location' && (
            <LocationView
              sessionStatus={nexus.sessionStatus}
              connectedDevice={nexus.connectedDevice}
              onRequestLocationUpdate={nexus.requestLocationUpdate}
            />
          )}

          {activeTab === 'apk' && (
            <ApkDownloadView
              apkMetadata={nexus.apkMetadata}
              onRefreshMetadata={nexus.refreshServerData}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation (<= 15% mobile height: 56px / 844px = 6.6%) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 h-14 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md grid grid-cols-6 z-20"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium whitespace-nowrap ${
                isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

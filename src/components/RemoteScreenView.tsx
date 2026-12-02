import { type FormEvent, type PointerEvent, type WheelEvent, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Circle,
  Hand,
  Maximize2,
  Minimize2,
  Monitor,
  Play,
  RotateCw,
  Send,
  ShieldAlert,
  Square,
  StopCircle,
  Wifi,
} from 'lucide-react';
import type {
  LiveDevice,
  NavTab,
  RemoteControlAction,
  SessionStatus,
  StreamQualityMetrics,
} from '../types/nexus';
import { mapClientPointToNormalized } from '../utils/connectionHelpers';

interface RemoteScreenViewProps {
  sessionStatus: SessionStatus;
  connectedDevice: LiveDevice | null;
  remoteStream: MediaStream | null;
  streamMetrics: StreamQualityMetrics;
  onRequestScreenStart: () => void;
  onRequestScreenStop: () => void;
  onSendControl: (action: RemoteControlAction) => boolean;
  onNavigate: (tab: NavTab) => void;
}

export function RemoteScreenView({
  sessionStatus,
  connectedDevice,
  remoteStream,
  streamMetrics,
  onRequestScreenStart,
  onRequestScreenStop,
  onSendControl,
  onNavigate,
}: RemoteScreenViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const gestureStartRef = useRef<{ xNorm: number; yNorm: number; ts: number } | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [orientationMode, setOrientationMode] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [touchEnabled, setTouchEnabled] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [lastInteraction, setLastInteraction] = useState<string | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== remoteStream) {
      video.srcObject = remoteStream;
    }
  }, [remoteStream]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const accessibilityGranted = Boolean(connectedDevice?.permissions?.accessibility);
  const canInteract = sessionStatus === 'active' && accessibilityGranted && touchEnabled;

  const videoWidth =
    streamMetrics.frameWidth ||
    connectedDevice?.telemetry?.screenWidth ||
    (orientationMode === 'landscape' ? 2400 : 1080);
  const videoHeight =
    streamMetrics.frameHeight ||
    connectedDevice?.telemetry?.screenHeight ||
    (orientationMode === 'landscape' ? 1080 : 2400);

  const toggleFullscreen = async () => {
    if (!viewportRef.current) return;
    if (!document.fullscreenElement) {
      await viewportRef.current.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  };

  const cycleOrientation = () => {
    setOrientationMode((prev) => (prev === 'auto' ? 'landscape' : prev === 'landscape' ? 'portrait' : 'auto'));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!canInteract || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const mapped = mapClientPointToNormalized(e.clientX, e.clientY, rect, videoWidth, videoHeight);
    if (!mapped.inside) return;
    gestureStartRef.current = { xNorm: mapped.xNorm, yNorm: mapped.yNorm, ts: Date.now() };
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!canInteract || !viewportRef.current || !gestureStartRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const end = mapClientPointToNormalized(e.clientX, e.clientY, rect, videoWidth, videoHeight);
    const start = gestureStartRef.current;
    gestureStartRef.current = null;

    const dx = Math.abs(end.xNorm - start.xNorm);
    const dy = Math.abs(end.yNorm - start.yNorm);
    const durationMs = Math.max(80, Math.min(1200, Date.now() - start.ts));

    if (dx < 0.025 && dy < 0.025) {
      onSendControl({ kind: 'tap', xNorm: end.xNorm, yNorm: end.yNorm });
      setLastInteraction(`Tap (${Math.round(end.xNorm * 100)}%, ${Math.round(end.yNorm * 100)}%)`);
    } else {
      onSendControl({
        kind: 'swipe',
        startXNorm: start.xNorm,
        startYNorm: start.yNorm,
        endXNorm: end.xNorm,
        endYNorm: end.yNorm,
        durationMs,
      });
      setLastInteraction(`Swipe (${Math.round(start.xNorm * 100)}%, ${Math.round(start.yNorm * 100)}% → ${Math.round(end.xNorm * 100)}%, ${Math.round(end.yNorm * 100)}%)`);
    }
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!canInteract || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const mapped = mapClientPointToNormalized(e.clientX, e.clientY, rect, videoWidth, videoHeight);
    if (!mapped.inside) return;
    onSendControl({
      kind: 'scroll',
      xNorm: mapped.xNorm,
      yNorm: mapped.yNorm,
      deltaY: Math.round(e.deltaY),
    });
    setLastInteraction(`Scroll ${e.deltaY > 0 ? 'down' : 'up'}`);
  };

  const handleSendText = (e: FormEvent) => {
    e.preventDefault();
    if (!canInteract || !textInput.trim()) return;
    onSendControl({ kind: 'text', text: textInput });
    setLastInteraction(`Text input sent (${textInput.length} chars)`);
    setTextInput('');
  };

  const resolutionLabel =
    streamMetrics.frameWidth && streamMetrics.frameHeight
      ? `${streamMetrics.frameWidth}×${streamMetrics.frameHeight}`
      : connectedDevice?.telemetry?.screenWidth && connectedDevice?.telemetry?.screenHeight
        ? `${connectedDevice.telemetry.screenWidth}×${connectedDevice.telemetry.screenHeight}`
        : 'Waiting';

  const aspectClass =
    orientationMode === 'landscape'
      ? 'aspect-video max-w-4xl'
      : orientationMode === 'portrait'
        ? 'aspect-[9/19.5] max-w-sm'
        : 'aspect-[9/16] sm:aspect-video max-w-4xl';

  return (
    <div className="space-y-6">
      {/* Header Controls & Telemetry Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Remote Screen</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            <span>Resolution: {resolutionLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Quality: {streamMetrics.tier}</span>
            {streamMetrics.rttMs != null && (
              <>
                <span aria-hidden="true">·</span>
                <span>RTT: {streamMetrics.rttMs} ms</span>
              </>
            )}
            {streamMetrics.bitrateKbps != null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{streamMetrics.bitrateKbps} kbps</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {sessionStatus === 'active' && (
            <>
              {connectedDevice?.screenState === 'sharing' || remoteStream ? (
                <button
                  type="button"
                  onClick={onRequestScreenStop}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <StopCircle className="w-4 h-4" />
                  Stop Sharing
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onRequestScreenStart}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Play className="w-4 h-4" />
                  Request Screen Share
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={cycleOrientation}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Rotation: {orientationMode}
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>
        </div>
      </div>

      {/* Main Viewer + Interaction Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Live WebRTC Screen Surface */}
        <div className="xl:col-span-8 flex flex-col items-center rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-slate-950/95 p-4 sm:p-6">
          <div
            ref={viewportRef}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onWheel={handleWheel}
            className={`w-full ${aspectClass} relative rounded-xl overflow-hidden bg-slate-900 border border-slate-800 flex items-center justify-center select-none ${
              canInteract ? 'cursor-crosshair touch-none' : ''
            }`}
          >
            {remoteStream ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="p-8 text-center max-w-md space-y-3">
                <Monitor className="w-10 h-10 text-indigo-400 mx-auto" />
                {sessionStatus === 'disconnected' || sessionStatus === 'error' ? (
                  <>
                    <h2 className="text-base font-semibold text-white">No Active Device Session</h2>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Connect and pair with an Android host first. Once approved on Android, MediaProjection screen
                      video streams here in real time via WebRTC.
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate('connect')}
                      className="mt-2 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-xs font-semibold"
                    >
                      Go to Connect Device
                    </button>
                  </>
                ) : sessionStatus === 'pending_approval' ? (
                  <>
                    <h2 className="text-base font-semibold text-white">Waiting for Device Owner Approval</h2>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      The Android device owner must explicitly tap Approve on NEXUS REMOTE before screen capture or
                      interaction can begin.
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="text-base font-semibold text-white">
                      {connectedDevice?.screenState === 'requesting_consent'
                        ? 'Awaiting Android MediaProjection Consent'
                        : 'Screen Stream Standby'}
                    </h2>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Click Request Screen Share above (or tap Start Screen Share on the Android device) to trigger the
                      Android system MediaProjection consent dialog.
                    </p>
                  </>
                )}
              </div>
            )}

            {isFullscreen && (
              <button
                type="button"
                onClick={toggleFullscreen}
                className="absolute top-3 right-3 rounded-lg bg-slate-950/80 text-white px-3 py-1.5 text-xs font-medium border border-slate-700"
              >
                Exit Fullscreen
              </button>
            )}
          </div>
        </div>

        {/* Permission-Based Remote Interaction Panel */}
        <aside className="xl:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Remote Interaction</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Requires Android AccessibilityService permission
              </p>
            </div>
            <Hand className="w-4 h-4 text-indigo-500 shrink-0 mt-1" />
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">Accessibility Service</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {accessibilityGranted ? 'Enabled by device owner' : 'Disabled in Android Settings'}
                </p>
              </div>
              <span
                className={`text-xs font-medium ${
                  accessibilityGranted ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {accessibilityGranted ? 'Authorized' : 'Restricted'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <label htmlFor="remote-touch-toggle" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Enable Touch &amp; Mouse Input
              </label>
              <button
                id="remote-touch-toggle"
                type="button"
                role="switch"
                aria-checked={touchEnabled}
                disabled={sessionStatus !== 'active' || !accessibilityGranted}
                onClick={() => setTouchEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-40 ${
                  touchEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    touchEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {!accessibilityGranted && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/25 p-3.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                View-only mode. To authorize remote taps, swipes, and navigation, the device owner must manually enable
                NEXUS REMOTE inside Android Settings → Accessibility.
              </span>
            </div>
          )}

          {/* System Navigation Assistance */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Navigation Assistance</p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={!canInteract}
                onClick={() => {
                  onSendControl({ kind: 'nav_back' });
                  setLastInteraction('Back button');
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                disabled={!canInteract}
                onClick={() => {
                  onSendControl({ kind: 'nav_home' });
                  setLastInteraction('Home button');
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <Circle className="w-3.5 h-3.5" />
                Home
              </button>
              <button
                type="button"
                disabled={!canInteract}
                onClick={() => {
                  onSendControl({ kind: 'nav_recents' });
                  setLastInteraction('Recents button');
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <Square className="w-3.5 h-3.5" />
                Recents
              </button>
            </div>
          </div>

          {/* Remote Text Input */}
          <form onSubmit={handleSendText} className="space-y-2">
            <label htmlFor="remote-text-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Send Text to Focused Field
            </label>
            <div className="flex gap-2">
              <input
                id="remote-text-input"
                type="text"
                value={textInput}
                disabled={!canInteract}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Type text for permitted field..."
                className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                disabled={!canInteract || !textInput.trim()}
                aria-label="Send text to Android device"
                className="inline-flex items-center justify-center rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white px-3 py-2"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
            <div className="flex items-center gap-1.5">
              <Wifi className="w-3.5 h-3.5 text-indigo-500" />
              <span>{lastInteraction ? `Last action: ${lastInteraction}` : 'Click, drag, or scroll on screen when enabled'}</span>
            </div>
            <p>
              Android OS blocks remote input on lock screens, permission dialogs, and FLAG_SECURE windows by design.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

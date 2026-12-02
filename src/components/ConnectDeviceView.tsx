import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Eye,
  EyeOff,
  Link2,
  QrCode,
  Shield,
  Unplug,
  Upload,
} from 'lucide-react';
import type { PairParams } from '../hooks/useNexusSession';
import type { LiveDevice, ServerHealth, SessionStatus } from '../types/nexus';
import { parseQuickConnectInput } from '../utils/connectionHelpers';

interface ConnectDeviceViewProps {
  health: ServerHealth | null;
  devices: LiveDevice[];
  sessionStatus: SessionStatus;
  connectedDevice: LiveDevice | null;
  connectionError: string | null;
  preselectedDevice: LiveDevice | null;
  onPair: (params: PairParams) => Promise<boolean>;
  onDisconnect: () => void;
}

export function ConnectDeviceView({
  health,
  devices,
  sessionStatus,
  connectedDevice,
  connectionError,
  preselectedDevice,
  onPair,
  onDisconnect,
}: ConnectDeviceViewProps) {
  const [pasteAddress, setPasteAddress] = useState('');
  const [serverAddress, setServerAddress] = useState(health?.signalingUrl || '');
  const [ipAddress, setIpAddress] = useState('');
  const [port, setPort] = useState('8443');
  const [pairingCode, setPairingCode] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [connectionMode, setConnectionMode] = useState<'lan' | 'relay'>('relay');
  const [formMessage, setFormMessage] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const [relayQrDataUrl, setRelayQrDataUrl] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!serverAddress && health?.signalingUrl) {
      setServerAddress(health.signalingUrl);
    }
  }, [health?.signalingUrl, serverAddress]);

  useEffect(() => {
    if (preselectedDevice) {
      setDeviceId(preselectedDevice.id || preselectedDevice.deviceId || '');
      setIpAddress(preselectedDevice.localIp || '');
      setPort(String(preselectedDevice.localPort || 8443));
      setServerAddress(health?.signalingUrl || '');
      setConnectionMode('relay');
      setFormMessage({
        type: 'info',
        text: `Selected ${preselectedDevice.name}. Enter its 6-digit pairing code to authenticate.`,
      });
    }
  }, [preselectedDevice, health?.signalingUrl]);

  useEffect(() => {
    if (!health?.signalingUrl) return;
    const relayPayload = JSON.stringify({
      v: 1,
      type: 'nexus-relay',
      relayUrl: health.signalingUrl,
    });
    QRCode.toDataURL(relayPayload, {
      width: 200,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => setRelayQrDataUrl(url))
      .catch(() => setRelayQrDataUrl(null));
  }, [health?.signalingUrl]);

  const stopCameraScanner = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => stopCameraScanner();
  }, []);

  const applyParsedAddress = (raw: string) => {
    try {
      const parsed = parseQuickConnectInput(raw);
      setServerAddress(parsed.serverAddress);
      if (parsed.ipAddress) setIpAddress(parsed.ipAddress);
      setPort(String(parsed.port));
      if (parsed.pairingCode) setPairingCode(parsed.pairingCode);
      if (parsed.deviceId) setDeviceId(parsed.deviceId);
      setConnectionMode(parsed.mode);
      setFormMessage({
        type: 'info',
        text: `Loaded ${parsed.mode.toUpperCase()} connection address (${parsed.ipAddress || parsed.serverAddress}:${parsed.port}).`,
      });
    } catch (err) {
      setFormMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to parse connection address.',
      });
    }
  };

  const handleStartCameraScanner = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser context. Upload a QR image instead.');
      return;
    }
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = mediaStream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
          void videoRef.current.play();
        }
        const scanFrame = () => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || video.readyState !== video.HAVE_ENOUGH_DATA) {
            rafRef.current = requestAnimationFrame(scanFrame);
            return;
          }
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height);
            if (code?.data) {
              setPasteAddress(code.data);
              applyParsedAddress(code.data);
              stopCameraScanner();
              return;
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      }, 100);
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Camera permission denied. Upload a QR image file below.'
      );
      stopCameraScanner();
    }
  };

  const handleQrImageUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height);
        if (decoded?.data) {
          setPasteAddress(decoded.data);
          applyParsedAddress(decoded.data);
        } else {
          setCameraError('No valid QR pairing code detected in the uploaded image.');
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormMessage(null);

    const trimmedCode = pairingCode.trim();
    const numericPort = Number(port);
    if (!trimmedCode && !deviceId) {
      setFormMessage({ type: 'error', text: 'Enter the 6-digit pairing code shown on your Android device.' });
      return;
    }
    if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) {
      setFormMessage({ type: 'error', text: 'Port must be a valid integer between 1 and 65535.' });
      return;
    }

    await onPair({
      serverAddress: serverAddress.trim(),
      ipAddress: ipAddress.trim(),
      port: numericPort,
      pairingCode: trimmedCode,
      password,
      deviceId: deviceId.trim() || undefined,
      connectionMode,
    });
  };

  const isSessionOpen = sessionStatus === 'active' || sessionStatus === 'pending_approval' || sessionStatus === 'pairing';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Connect Android Device</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Paste your Android Local Server address, scan a pairing QR code, or authenticate via the relay.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70">
          {sessionStatus === 'active' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          ) : sessionStatus === 'error' || sessionStatus === 'revoked' ? (
            <AlertCircle className="w-4 h-4 text-rose-500" />
          ) : (
            <Shield className="w-4 h-4 text-indigo-500" />
          )}
          <span className="text-slate-700 dark:text-slate-200">
            Status: {sessionStatus === 'pending_approval' ? 'Waiting for Android Owner Approval' : sessionStatus}
          </span>
        </div>
      </div>

      {/* Direct Paste Bar */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5 sm:p-6">
        <label htmlFor="paste-connection-uri" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
          Paste Local Server Address or QR Payload
        </label>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-3">
          Accepts <code className="text-indigo-600 dark:text-indigo-400">nexus://pair?...</code>,{' '}
          <code className="text-indigo-600 dark:text-indigo-400">ws://192.168.x.x:8443</code>,{' '}
          <code className="text-indigo-600 dark:text-indigo-400">wss://...</code>, or JSON exported by the Android app.
        </p>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            id="paste-connection-uri"
            type="text"
            value={pasteAddress}
            onChange={(e) => setPasteAddress(e.target.value)}
            placeholder="e.g. nexus://pair?host=192.168.1.42&port=8443&code=NX-482910"
            className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            onClick={() => applyParsedAddress(pasteAddress)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 text-sm font-medium hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <ClipboardPaste className="w-4 h-4" />
            Parse Address
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Manual Connection & Pairing Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Session Credentials</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
              <button
                type="button"
                onClick={() => setConnectionMode('relay')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors duration-100 whitespace-nowrap ${
                  connectionMode === 'relay'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Cloud Relay
              </button>
              <button
                type="button"
                onClick={() => setConnectionMode('lan')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors duration-100 whitespace-nowrap ${
                  connectionMode === 'lan'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                LAN Direct
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="server-address-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Server Address (WebSocket / Relay URL)
              </label>
              <input
                id="server-address-input"
                type="text"
                value={serverAddress}
                onChange={(e) => setServerAddress(e.target.value)}
                placeholder="wss://relay.example.com/ws/signaling or ws://192.168.1.42:8443/ws/signaling"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="ip-address-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Device IP Address
              </label>
              <input
                id="ip-address-input"
                type="text"
                value={ipAddress}
                onChange={(e) => setIpAddress(e.target.value)}
                placeholder="192.168.1.42"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="port-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Server Port
              </label>
              <input
                id="port-input"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                placeholder="8443"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="pairing-code-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Pairing Code
              </label>
              <input
                id="pairing-code-input"
                type="text"
                value={pairingCode}
                onChange={(e) => setPairingCode(e.target.value.toUpperCase())}
                placeholder="NX-482910"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tracking-wider text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label htmlFor="session-password-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Optional Password
              </label>
              <div className="relative">
                <input
                  id="session-password-input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Leave blank if passwordless"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {connectionMode === 'lan'
              ? 'LAN Direct connects straight to your Android Local Server over local Wi-Fi. Private LAN IPs cannot be reached from public cloud hosts without the Authenticated Relay.'
              : 'Cloud Relay connects through this server over secure WebSocket signaling, requiring a valid pairing code and device-owner approval or password.'}
          </p>

          {(formMessage || connectionError) && (
            <div
              role="alert"
              className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
                connectionError || formMessage?.type === 'error'
                  ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-200'
                  : 'border-indigo-300 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-200'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{connectionError || formMessage?.text}</span>
            </div>
          )}

          {connectedDevice && isSessionOpen && (
            <div className="rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/25 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200">
              {sessionStatus === 'pending_approval'
                ? `Approval prompt sent to ${connectedDevice.name}. Tap "Approve" on the Android notification or app screen.`
                : `Connected to ${connectedDevice.name} (${connectedDevice.model})`}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={sessionStatus === 'pairing'}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Link2 className="w-4 h-4" />
              {sessionStatus === 'pairing' ? 'Connecting...' : 'Connect'}
            </button>

            <button
              type="button"
              onClick={onDisconnect}
              disabled={sessionStatus === 'disconnected'}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-slate-800 dark:text-slate-100 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap"
            >
              <Unplug className="w-4 h-4" />
              Disconnect
            </button>
          </div>
        </form>

        {/* QR Code Scanner & Relay Pairing QR */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">QR Code Pairing</h2>
              <QrCode className="w-4 h-4 text-indigo-500" />
            </div>

            <div className="flex flex-wrap gap-2">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={handleStartCameraScanner}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  <Camera className="w-4 h-4 text-indigo-500" />
                  Scan with Camera
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCameraScanner}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 text-white px-3.5 py-2 text-xs font-medium"
                >
                  Stop Camera
                </button>
              )}

              <label className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer">
                <Upload className="w-4 h-4 text-blue-500" />
                <span>Scan QR Image</span>
                <input type="file" accept="image/*" onChange={handleQrImageUpload} className="sr-only" />
              </label>
            </div>

            {cameraActive && (
              <div className="rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-black">
                <video ref={videoRef} playsInline muted className="w-full h-48 object-cover" />
                <canvas ref={canvasRef} className="hidden" />
              </div>
            )}

            {cameraError && <p className="text-xs text-rose-600 dark:text-rose-400">{cameraError}</p>}

            {relayQrDataUrl && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-4">
                <img
                  src={relayQrDataUrl}
                  alt="Relay server pairing QR code for Android host"
                  className="w-24 h-24 rounded-lg bg-white p-1.5 border border-slate-200 shrink-0"
                />
                <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">Relay Endpoint QR</p>
                  <p>Scan this from the Android NEXUS REMOTE app to bind its Local Server to this relay.</p>
                  <p className="font-mono text-[11px] text-slate-500 break-all">{health?.signalingUrl}</p>
                </div>
              </div>
            )}
          </div>

          {devices.some((d) => d.online) && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50 mb-3">
                Quick Select Online Device
              </h3>
              <div className="space-y-2">
                {devices
                  .filter((d) => d.online)
                  .map((dev) => {
                    const id = dev.id || dev.deviceId || '';
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setDeviceId(id);
                          setIpAddress(dev.localIp);
                          setPort(String(dev.localPort));
                          setConnectionMode('relay');
                          setFormMessage({
                            type: 'info',
                            text: `Selected ${dev.name}. Enter pairing code and click Connect.`,
                          });
                        }}
                        className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {dev.name}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 truncate">
                            {dev.model} · {dev.localIp}:{dev.localPort}
                          </p>
                        </div>
                        <span className="text-xs text-indigo-600 dark:text-indigo-400 font-medium shrink-0">Use</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

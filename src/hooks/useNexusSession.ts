import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ApkMetadata,
  ConnectionLogEntry,
  LiveDevice,
  RemoteControlAction,
  ServerHealth,
  SessionStatus,
  SessionSummary,
  StreamQualityMetrics,
} from '../types/nexus';
import { classifyConnectionQuality } from '../utils/connectionHelpers';

export interface PairParams {
  serverAddress: string;
  ipAddress: string;
  port: number;
  pairingCode: string;
  password: string;
  deviceId?: string;
  connectionMode: 'lan' | 'relay';
}

const DEFAULT_METRICS: StreamQualityMetrics = {
  rttMs: null,
  bitrateKbps: null,
  packetsLost: 0,
  frameWidth: null,
  frameHeight: null,
  fps: null,
  tier: 'Idle',
};

export function useNexusSession() {
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [devices, setDevices] = useState<LiveDevice[]>([]);
  const [sessionsHistory, setSessionsHistory] = useState<SessionSummary[]>([]);
  const [logs, setLogs] = useState<ConnectionLogEntry[]>([]);
  const [apkMetadata, setApkMetadata] = useState<ApkMetadata | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('disconnected');
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
  const [connectedDevice, setConnectedDevice] = useState<LiveDevice | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [streamMetrics, setStreamMetrics] = useState<StreamQualityMetrics>(DEFAULT_METRICS);

  const tokenRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dataChannelRef = useRef<RTCDataChannel | null>(null);
  const lastBytesRef = useRef<{ bytes: number; ts: number } | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const activeWsUrlRef = useRef<string | null>(null);

  const refreshServerData = useCallback(async () => {
    try {
      const [healthRes, devRes, connRes, apkRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/devices'),
        fetch('/api/connections'),
        fetch('/api/apk/metadata'),
      ]);

      if (healthRes.ok) {
        setHealth((await healthRes.json()) as ServerHealth);
      }
      if (devRes.ok) {
        const d = (await devRes.json()) as { devices: LiveDevice[] };
        setDevices(d.devices || []);
      }
      if (connRes.ok) {
        const c = (await connRes.json()) as {
          sessions: SessionSummary[];
          logs: ConnectionLogEntry[];
        };
        setSessionsHistory(c.sessions || []);
        setLogs(c.logs || []);
      }
      if (apkRes.ok) {
        setApkMetadata((await apkRes.json()) as ApkMetadata);
      }
    } catch {
      // keep existing state if transient poll fails
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    void refreshServerData();
    const id = setInterval(() => {
      void refreshServerData();
    }, 6000);
    return () => clearInterval(id);
  }, [refreshServerData]);

  const cleanupPeerConnection = useCallback(() => {
    if (dataChannelRef.current) {
      dataChannelRef.current.close();
      dataChannelRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    lastBytesRef.current = null;
    setRemoteStream(null);
    setStreamMetrics(DEFAULT_METRICS);
  }, []);

  const cleanupSocket = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      wsRef.current.onmessage = null;
      wsRef.current.close();
      wsRef.current = null;
    }
  }, []);

  const ensurePeerConnection = useCallback(
    (activeSessionId: string) => {
      if (pcRef.current && pcRef.current.connectionState !== 'closed') {
        return pcRef.current;
      }

      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
      });

      pc.ontrack = (event) => {
        const [stream] = event.streams;
        if (stream) {
          setRemoteStream(stream);
        } else {
          const fallback = new MediaStream([event.track]);
          setRemoteStream(fallback);
        }
      };

      pc.ondatachannel = (event) => {
        dataChannelRef.current = event.channel;
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'webrtc:ice-candidate',
              sessionId: activeSessionId,
              candidate: event.candidate.toJSON(),
            })
          );
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setStreamMetrics((prev) => ({ ...prev, tier: 'Degraded' }));
        }
      };

      pcRef.current = pc;
      return pc;
    },
    []
  );

  useEffect(() => {
    const id = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState === 'closed') return;
      try {
        const stats = await pc.getStats();
        let rttMs: number | null = null;
        let packetsLost = 0;
        let frameWidth: number | null = null;
        let frameHeight: number | null = null;
        let fps: number | null = null;
        let bitrateKbps: number | null = null;

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            if (typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
          }
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            packetsLost = Number(report.packetsLost || 0);
            frameWidth = typeof report.frameWidth === 'number' ? report.frameWidth : null;
            frameHeight = typeof report.frameHeight === 'number' ? report.frameHeight : null;
            fps = typeof report.framesPerSecond === 'number' ? Math.round(report.framesPerSecond) : null;

            const bytes = Number(report.bytesReceived || 0);
            const now = Number(report.timestamp || Date.now());
            if (lastBytesRef.current && now > lastBytesRef.current.ts) {
              const deltaBytes = bytes - lastBytesRef.current.bytes;
              const deltaSec = (now - lastBytesRef.current.ts) / 1000;
              if (deltaBytes >= 0 && deltaSec > 0) {
                bitrateKbps = Math.round((deltaBytes * 8) / deltaSec / 1000);
              }
            }
            lastBytesRef.current = { bytes, ts: now };
          }
        });

        setStreamMetrics({
          rttMs,
          bitrateKbps,
          packetsLost,
          frameWidth,
          frameHeight,
          fps,
          tier: classifyConnectionQuality(rttMs, packetsLost),
        });
      } catch {
        // ignore transient stats failure
      }
    }, 2000);

    return () => clearInterval(id);
  }, []);

  const openSignalingSocket = useCallback(
    (wsUrl: string, currentSessionId: string, directLanPayload?: { pairingCode: string; password: string }) => {
      cleanupSocket();
      activeWsUrlRef.current = wsUrl;

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch (err) {
        setConnectionError(err instanceof Error ? err.message : 'Unable to open WebSocket connection.');
        setSessionStatus('error');
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptsRef.current = 0;
        if (directLanPayload) {
          ws.send(
            JSON.stringify({
              type: 'controller:pair',
              pairingCode: directLanPayload.pairingCode,
              password: directLanPayload.password || undefined,
              controllerLabel: 'Web Browser Controller',
            })
          );
        }
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = String(msg.type || '');

        if (type === 'controller:connected') {
          if (msg.device) setConnectedDevice(msg.device as LiveDevice);
          if (typeof msg.status === 'string') setSessionStatus(msg.status as SessionStatus);
          if (typeof msg.expiresAt === 'number') setSessionExpiresAt(msg.expiresAt);
          return;
        }

        if (type === 'device:update' && msg.device) {
          setConnectedDevice(msg.device as LiveDevice);
          return;
        }

        if (type === 'device:offline') {
          setConnectionError('Android device went offline.');
          cleanupPeerConnection();
          return;
        }

        if (type === 'session:state' || type === 'session:terminated') {
          const st = String(msg.status || 'revoked') as SessionStatus;
          setSessionStatus(st);
          if (st === 'revoked' || st === 'expired' || st === 'disconnected') {
            setConnectionError(typeof msg.reason === 'string' && msg.reason ? msg.reason : `Session ${st}.`);
            cleanupPeerConnection();
            cleanupSocket();
            tokenRef.current = null;
            void refreshServerData();
          } else if (st === 'active') {
            setConnectionError(null);
            void refreshServerData();
          }
          return;
        }

        if (type === 'webrtc:offer' && msg.sdp) {
          const pc = ensurePeerConnection(currentSessionId);
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(
            JSON.stringify({
              type: 'webrtc:answer',
              sessionId: currentSessionId,
              sdp: pc.localDescription?.toJSON(),
            })
          );
          return;
        }

        if (type === 'webrtc:answer' && msg.sdp && pcRef.current) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          return;
        }

        if (type === 'webrtc:ice-candidate' && msg.candidate && pcRef.current) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
          } catch {
            // ignore late ICE candidate
          }
          return;
        }

        if (type === 'error') {
          setConnectionError(String(msg.message || 'Signaling error occurred.'));
        }
      };

      ws.onclose = (ev) => {
        if (ev.code === 4000 || ev.code === 4001 || ev.code === 4002) {
          return;
        }
        if (directLanPayload && ev.code !== 1000) {
          setConnectionError(
            'Could not reach Android Local Server directly from browser. Verify same Wi-Fi LAN IP/port or switch to Authenticated Relay mode.'
          );
          setSessionStatus('error');
          return;
        }
        if (tokenRef.current && reconnectAttemptsRef.current < 3) {
          reconnectAttemptsRef.current += 1;
          const delay = reconnectAttemptsRef.current * 1500;
          setTimeout(() => {
            if (tokenRef.current && activeWsUrlRef.current) {
              openSignalingSocket(activeWsUrlRef.current, currentSessionId, directLanPayload);
            }
          }, delay);
        }
      };
    },
    [cleanupPeerConnection, cleanupSocket, ensurePeerConnection, refreshServerData]
  );

  const pairWithDevice = useCallback(
    async (params: PairParams): Promise<boolean> => {
      setConnectionError(null);
      setSessionStatus('pairing');

      // Direct LAN connection to Android embedded Local Server when user explicitly supplies non-relay ws:// / wss:// LAN IP
      const isSameOriginRelay =
        params.connectionMode === 'relay' ||
        !params.serverAddress ||
        params.serverAddress.includes(window.location.host);

      if (!isSameOriginRelay && /^wss?:\/\//i.test(params.serverAddress)) {
        if (window.location.protocol === 'https:' && params.serverAddress.startsWith('ws://')) {
          setConnectionError(
            'Browser security blocks unencrypted ws:// LAN connections from an HTTPS page. Use wss:// on the Android Local Server or connect via Authenticated Relay mode.'
          );
          setSessionStatus('error');
          return false;
        }

        const directId = `lan_${Date.now()}`;
        setSessionId(directId);
        openSignalingSocket(params.serverAddress, directId, {
          pairingCode: params.pairingCode,
          password: params.password,
        });
        return true;
      }

      try {
        const response = await fetch('/api/sessions/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pairingCode: params.pairingCode,
            deviceId: params.deviceId || undefined,
            password: params.password || undefined,
            connectionMode: params.connectionMode,
            controllerLabel: navigator.userAgent.includes('Mobile') ? 'Mobile Web Controller' : 'Desktop Web Controller',
          }),
        });

        const data = (await response.json()) as {
          error?: string;
          session?: { id: string; status: SessionStatus; expiresAt: number };
          token?: string;
          device?: LiveDevice;
        };

        if (!response.ok || !data.session || !data.token) {
          setConnectionError(data.error || 'Pairing failed.');
          setSessionStatus('error');
          return false;
        }

        tokenRef.current = data.token;
        setSessionId(data.session.id);
        setSessionStatus(data.session.status);
        setSessionExpiresAt(data.session.expiresAt);
        setConnectedDevice(data.device || null);

        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${wsProto}//${window.location.host}/ws/signaling?role=controller&token=${encodeURIComponent(
          data.token
        )}`;
        openSignalingSocket(wsUrl, data.session.id);
        void refreshServerData();
        return true;
      } catch (err) {
        setConnectionError(err instanceof Error ? err.message : 'Network error during pairing.');
        setSessionStatus('error');
        return false;
      }
    },
    [openSignalingSocket, refreshServerData]
  );

  const disconnectSession = useCallback(async () => {
    const currentId = sessionId;
    const token = tokenRef.current;

    cleanupPeerConnection();
    cleanupSocket();
    tokenRef.current = null;
    activeWsUrlRef.current = null;
    setSessionStatus('disconnected');
    setSessionExpiresAt(null);
    setConnectedDevice(null);
    setConnectionError(null);
    setSessionId(null);

    if (currentId && token) {
      try {
        await fetch(`/api/sessions/${encodeURIComponent(currentId)}/disconnect`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // ignore network errors on teardown
      }
    }
    void refreshServerData();
  }, [cleanupPeerConnection, cleanupSocket, refreshServerData, sessionId]);

  const requestScreenStart = useCallback(() => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || !sessionId) {
      setConnectionError('Connect an active session before requesting screen sharing.');
      return;
    }
    wsRef.current.send(JSON.stringify({ type: 'screen:request_start', sessionId }));
  }, [sessionId]);

  const requestScreenStop = useCallback(() => {
    cleanupPeerConnection();
    if (wsRef.current?.readyState === WebSocket.OPEN && sessionId) {
      wsRef.current.send(JSON.stringify({ type: 'screen:request_stop', sessionId }));
    }
  }, [cleanupPeerConnection, sessionId]);

  const sendControlAction = useCallback(
    (action: RemoteControlAction) => {
      if (dataChannelRef.current?.readyState === 'open') {
        dataChannelRef.current.send(JSON.stringify({ type: 'control:action', action }));
        return true;
      }
      if (wsRef.current?.readyState === WebSocket.OPEN && sessionId) {
        wsRef.current.send(JSON.stringify({ type: 'control:action', sessionId, action }));
        return true;
      }
      return false;
    },
    [sessionId]
  );

  const requestLocationUpdate = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN && sessionId) {
      wsRef.current.send(JSON.stringify({ type: 'location:request', sessionId }));
    }
  }, [sessionId]);

  useEffect(() => {
    return () => {
      cleanupPeerConnection();
      cleanupSocket();
    };
  }, [cleanupPeerConnection, cleanupSocket]);

  return {
    health,
    devices,
    sessionsHistory,
    logs,
    apkMetadata,
    loadingOverview,
    sessionId,
    sessionStatus,
    sessionExpiresAt,
    connectedDevice,
    connectionError,
    remoteStream,
    streamMetrics,
    refreshServerData,
    pairWithDevice,
    disconnectSession,
    requestScreenStart,
    requestScreenStop,
    sendControlAction,
    requestLocationUpdate,
  };
}

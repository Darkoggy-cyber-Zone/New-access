import { useState } from 'react';
import { Compass, ExternalLink, Lock, MapPin, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react';
import type { LiveDevice, SessionStatus } from '../types/nexus';
import { formatTimestamp, projectLatLngToSvg } from '../utils/connectionHelpers';

interface LocationViewProps {
  sessionStatus: SessionStatus;
  connectedDevice: LiveDevice | null;
  onRequestLocationUpdate: () => void;
}

// Simplified continental polygon silhouettes for reliable offline/hermetic SVG world rendering
const WORLD_CONTINENT_PATHS = [
  // North America
  'M 95,55 L 220,45 L 265,95 L 235,145 L 185,175 L 145,160 L 110,120 Z',
  // South America
  'M 205,195 L 265,205 L 285,260 L 245,345 L 215,340 L 195,255 Z',
  // Europe
  'M 375,65 L 455,55 L 470,115 L 420,135 L 375,115 Z',
  // Africa
  'M 375,145 L 465,145 L 500,205 L 460,305 L 415,305 L 385,220 Z',
  // Asia
  'M 465,55 L 690,55 L 725,135 L 650,195 L 550,185 L 475,145 Z',
  // Australia
  'M 625,250 L 710,245 L 720,310 L 645,315 Z',
];

export function LocationView({
  sessionStatus,
  connectedDevice,
  onRequestLocationUpdate,
}: LocationViewProps) {
  const [viewerDisplayEnabled, setViewerDisplayEnabled] = useState(true);
  const [zoomLevel, setZoomLevel] = useState(1);

  const devicePermitted = Boolean(connectedDevice?.permissions?.location);
  const deviceSharingEnabled = Boolean(connectedDevice?.locationSharingEnabled);
  const location = connectedDevice?.location ?? null;
  const canShowLocation =
    sessionStatus === 'active' && devicePermitted && deviceSharingEnabled && viewerDisplayEnabled && location != null;

  const projected = canShowLocation && location ? projectLatLngToSvg(location.latitude, location.longitude, 800, 400) : null;

  const viewBox =
    projected && zoomLevel > 1
      ? (() => {
          const vw = 800 / zoomLevel;
          const vh = 400 / zoomLevel;
          const vx = Math.max(0, Math.min(800 - vw, projected.x - vw / 2));
          const vy = Math.max(0, Math.min(400 - vh, projected.y - vh / 2));
          return `${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`;
        })()
      : '0 0 800 400';

  const osmUrl =
    canShowLocation && location
      ? `https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=15/${location.latitude}/${location.longitude}`
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Device Location</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Opt-in GPS coordinate display. Coordinates appear only after explicit Android owner consent.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-3.5 py-2">
            <label htmlFor="location-display-toggle" className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Show Map Coordinates
            </label>
            <button
              id="location-display-toggle"
              type="button"
              role="switch"
              aria-checked={viewerDisplayEnabled}
              onClick={() => setViewerDisplayEnabled((v) => !v)}
              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                viewerDisplayEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  viewerDisplayEnabled ? 'translate-x-5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            disabled={sessionStatus !== 'active' || !devicePermitted || !deviceSharingEnabled}
            onClick={onRequestLocationUpdate}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Fix
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Vector Coordinate Map */}
        <div className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Compass className="w-4 h-4 text-indigo-500" />
              <span>WGS84 Equirectangular Coordinate Viewport</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Zoom out map"
                onClick={() => setZoomLevel((z) => Math.max(1, Number((z / 1.5).toFixed(2))))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Zoom in map"
                onClick={() => setZoomLevel((z) => Math.min(8, Number((z * 1.5).toFixed(2))))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B1120] aspect-[2/1]">
            <svg
              viewBox={viewBox}
              role="img"
              aria-label="Device coordinate map"
              className="w-full h-full block"
            >
              {/* Graticule grid lines */}
              {[1, 2, 3].map((i) => (
                <line
                  key={`h-${i}`}
                  x1={0}
                  y1={i * 100}
                  x2={800}
                  y2={i * 100}
                  className="stroke-slate-300/60 dark:stroke-slate-800"
                  strokeWidth={0.75}
                />
              ))}
              {[1, 2, 3, 4, 5, 6, 7].map((i) => (
                <line
                  key={`v-${i}`}
                  x1={i * 100}
                  y1={0}
                  x2={i * 100}
                  y2={400}
                  className="stroke-slate-300/60 dark:stroke-slate-800"
                  strokeWidth={0.75}
                />
              ))}

              {/* Equator & Prime Meridian */}
              <line x1={0} y1={200} x2={800} y2={200} className="stroke-indigo-400/40" strokeWidth={1} strokeDasharray="4 4" />
              <line x1={400} y1={0} x2={400} y2={400} className="stroke-indigo-400/40" strokeWidth={1} strokeDasharray="4 4" />

              {WORLD_CONTINENT_PATHS.map((d, idx) => (
                <path
                  key={idx}
                  d={d}
                  className="fill-slate-200 dark:fill-slate-800 stroke-slate-400 dark:stroke-slate-600/80"
                  strokeWidth={1.1}
                />
              ))}

              {projected && (
                <g>
                  <circle
                    cx={projected.x}
                    cy={projected.y}
                    r={18 / Math.sqrt(zoomLevel)}
                    className="fill-indigo-500/20 stroke-indigo-500/70"
                    strokeWidth={1.2}
                  />
                  <circle cx={projected.x} cy={projected.y} r={5 / Math.sqrt(zoomLevel)} className="fill-indigo-500 stroke-white" strokeWidth={1.5} />
                </g>
              )}
            </svg>

            {!canShowLocation && (
              <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center">
                <Lock className="w-8 h-8 text-indigo-400 mb-2.5" />
                <p className="text-sm font-semibold text-white">
                  {sessionStatus !== 'active'
                    ? 'No Active Device Session'
                    : !viewerDisplayEnabled
                      ? 'Map Coordinate Display Paused'
                      : !devicePermitted
                        ? 'Location Permission Not Granted on Android'
                        : !deviceSharingEnabled
                          ? 'Location Sharing Disabled by Device Owner'
                          : 'Waiting for GPS Coordinate Fix'}
                </p>
                <p className="text-xs text-slate-300 mt-1 max-w-md">
                  NEXUS REMOTE never collects or displays device coordinates unless the device owner grants runtime
                  location permission and turns on Location Sharing inside the Android app.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Location Telemetry & Privacy Gate Status */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">Telemetry &amp; Consent</h2>
            <MapPin className="w-4 h-4 text-indigo-500" />
          </div>

          <dl className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Android Runtime Permission</dt>
              <dd className={devicePermitted ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-500'}>
                {devicePermitted ? 'Granted' : 'Not Granted'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Owner Sharing Toggle</dt>
              <dd className={deviceSharingEnabled ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-500'}>
                {deviceSharingEnabled ? 'Enabled' : 'Disabled'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Latitude</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {canShowLocation && location ? location.latitude.toFixed(6) : '—'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Longitude</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {canShowLocation && location ? location.longitude.toFixed(6) : '—'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Accuracy</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {canShowLocation && location?.accuracyMeters != null ? `±${Math.round(location.accuracyMeters)} m` : '—'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Updated</dt>
              <dd className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {canShowLocation && location ? formatTimestamp(location.updatedAt) : '—'}
              </dd>
            </div>
          </dl>

          {osmUrl && (
            <a
              href={osmUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 w-full rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Open Coordinates in OpenStreetMap
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

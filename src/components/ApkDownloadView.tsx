import { type FormEvent, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Upload,
} from 'lucide-react';
import type { ApkMetadata } from '../types/nexus';
import { formatBytes, formatTimestamp } from '../utils/connectionHelpers';
import { downloadFileWithProgress, type DownloadResult } from '../utils/downloadWithProgress';

interface ApkDownloadViewProps {
  apkMetadata: ApkMetadata | null;
  onRefreshMetadata: () => Promise<void>;
}

export function ApkDownloadView({ apkMetadata, onRefreshMetadata }: ApkDownloadViewProps) {
  const [downloadingKind, setDownloadingKind] = useState<'apk' | 'source' | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [receivedBytes, setReceivedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState<number | null>(null);
  const [downloadResult, setDownloadResult] = useState<DownloadResult | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const [apkFile, setApkFile] = useState<File | null>(null);
  const [adminToken, setAdminToken] = useState('');
  const [apkVersion, setApkVersion] = useState('1.0.0');
  const [uploadingApk, setUploadingApk] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const handleDownload = async (kind: 'apk' | 'source') => {
    setDownloadError(null);
    setDownloadResult(null);
    setDownloadingKind(kind);
    setProgressPct(0);
    setReceivedBytes(0);
    setTotalBytes(null);

    try {
      const url = kind === 'apk' ? '/api/apk/download' : '/api/apk/source-bundle';
      const fallbackName = kind === 'apk' ? 'nexus-remote-release.apk' : 'nexus-remote-android-source.zip';
      const result = await downloadFileWithProgress(url, fallbackName, (pct, rec, tot) => {
        setProgressPct(pct);
        setReceivedBytes(rec);
        setTotalBytes(tot);
      });
      setDownloadResult(result);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingKind(null);
    }
  };

  const copySha256 = async (hash: string) => {
    await navigator.clipboard.writeText(hash);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 1800);
  };

  const handleUploadApk = async (e: FormEvent) => {
    e.preventDefault();
    setUploadStatus(null);
    if (!apkFile) {
      setUploadStatus({ ok: false, text: 'Select a compiled .apk file first.' });
      return;
    }
    if (!adminToken.trim()) {
      setUploadStatus({ ok: false, text: 'Enter the server NEXUS_ADMIN_TOKEN to authorize artifact upload.' });
      return;
    }
    setUploadingApk(true);
    try {
      const buf = await apkFile.arrayBuffer();
      const res = await fetch('/api/apk/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken.trim()}`,
          'Content-Type': 'application/vnd.android.package-archive',
          'x-apk-version': apkVersion.trim() || '1.0.0',
        },
        body: buf,
      });
      const body = (await res.json()) as { error?: string; sha256?: string; sizeBytes?: number };
      if (!res.ok) {
        setUploadStatus({ ok: false, text: body.error || 'APK upload failed.' });
      } else {
        setUploadStatus({
          ok: true,
          text: `Saved ${formatBytes(body.sizeBytes)} to artifacts/apk/nexus-remote-release.apk (SHA-256: ${body.sha256?.slice(0, 16)}...)`,
        });
        setApkFile(null);
        await onRefreshMetadata();
      }
    } catch (err) {
      setUploadStatus({ ok: false, text: err instanceof Error ? err.message : 'Network error during upload.' });
    } finally {
      setUploadingApk(false);
    }
  };

  const activeChecksum = apkMetadata?.available ? apkMetadata.sha256 : apkMetadata?.sourceBundleSha256;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">Android APK &amp; Build Artifacts</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Native Kotlin Android host with Local Server, MediaProjection WebRTC streaming, and AccessibilityService.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefreshMetadata()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Check Build Status
        </button>
      </div>

      {/* Primary Artifact Card */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                Version {apkMetadata?.versionName ?? '1.0.0'} (Build {apkMetadata?.versionCode ?? 1})
              </span>
              <span aria-hidden="true">·</span>
              <span>Android {apkMetadata?.minSdk ? `API ${apkMetadata.minSdk}+ (Android 8.0+)` : 'API 26+'}</span>
              <span aria-hidden="true">·</span>
              <span>{apkMetadata?.available ? 'Signed APK Ready' : 'Source Bundle Ready'}</span>
            </div>

            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50">
              {apkMetadata?.available
                ? 'Download Signed NEXUS REMOTE APK'
                : 'Compile or Download Android Kotlin Project'}
            </h2>

            {!apkMetadata?.available && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-950/25 p-4 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Signed APK binary is not compiled on this Node.js host yet</p>
                  <p>{apkMetadata?.buildEnvironmentNotice}</p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {apkMetadata?.available ? (
                <button
                  type="button"
                  disabled={downloadingKind !== null}
                  onClick={() => void handleDownload('apk')}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  {downloadingKind === 'apk'
                    ? `Downloading (${progressPct}%)`
                    : `Download Signed APK (${formatBytes(apkMetadata.sizeBytes)})`}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={downloadingKind !== null}
                  onClick={() => void handleDownload('source')}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <FileArchive className="w-4 h-4" />
                  {downloadingKind === 'source'
                    ? `Packaging (${progressPct}%)`
                    : `Download Kotlin Source Bundle (${formatBytes(apkMetadata?.sourceBundleSizeBytes)})`}
                </button>
              )}

              {apkMetadata?.available ? (
                <button
                  type="button"
                  disabled={downloadingKind !== null}
                  onClick={() => void handleDownload('source')}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap"
                >
                  <FileArchive className="w-4 h-4 text-indigo-500" />
                  {downloadingKind === 'source'
                    ? `Packaging (${progressPct}%)`
                    : `Download Kotlin Source Bundle (${formatBytes(apkMetadata?.sourceBundleSizeBytes)})`}
                </button>
              ) : (
                <button
                  type="button"
                  disabled
                  title="Compile android/ with Gradle and place nexus-remote-release.apk in artifacts/apk/ to enable direct APK download"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 px-4 py-2.5 text-sm font-medium cursor-not-allowed whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  APK Pending Gradle Build
                </button>
              )}
            </div>

            {downloadingKind && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>Transferring {downloadingKind === 'apk' ? 'APK' : 'Source ZIP'}...</span>
                  <span>
                    {formatBytes(receivedBytes)} / {formatBytes(totalBytes)} ({progressPct}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 transition-all duration-150"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {downloadError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{downloadError}</p>
            )}

            {downloadResult && (
              <div className="rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/25 p-3.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold">
                    Downloaded {downloadResult.fileName} ({formatBytes(downloadResult.sizeBytes)})
                  </p>
                  {downloadResult.verified === true && (
                    <p>SHA-256 integrity verified in browser against server header.</p>
                  )}
                  <p className="font-mono text-[11px] break-all opacity-90">
                    SHA-256: {downloadResult.computedSha256}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Checksum & Specs Panel */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 dark:text-slate-100">Artifact Verification</span>
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
            </div>

            <dl className="divide-y divide-slate-200 dark:divide-slate-800">
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">APK Status</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {apkMetadata?.available ? 'Available (Signed)' : 'Awaiting Gradle Build'}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Update Channel</dt>
                <dd className="text-slate-900 dark:text-slate-100">v{apkMetadata?.versionName ?? '1.0.0'} (Latest)</dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Artifact Size</dt>
                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {apkMetadata?.available
                    ? formatBytes(apkMetadata.sizeBytes)
                    : `${formatBytes(apkMetadata?.sourceBundleSizeBytes)} (Source ZIP)`}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Updated</dt>
                <dd className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {apkMetadata?.updatedAt ? formatTimestamp(apkMetadata.updatedAt) : 'Current workspace'}
                </dd>
              </div>
            </dl>

            {activeChecksum && (
              <div className="pt-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">
                    {apkMetadata?.available ? 'APK SHA-256 Checksum' : 'Source Bundle SHA-256'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copySha256(activeChecksum)}
                    className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedHash ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="font-mono text-[11px] break-all text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 rounded-lg p-2.5 border border-slate-200 dark:border-slate-800">
                  {activeChecksum}
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Build & Installation Guide */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-indigo-500" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Compile &amp; Sign Signed Release APK
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Run the included build script on a machine with JDK 17+ and Android SDK 35 installed to compile, sign with
            apksigner, and publish the APK into <code className="font-mono">artifacts/apk/</code>.
          </p>
          <pre className="rounded-xl bg-slate-950 text-slate-100 p-4 text-xs font-mono overflow-x-auto leading-relaxed">
{`cd android
./gradlew assembleRelease
# Or run the automated signing + placement script:
./scripts/build-apk.sh`}
          </pre>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6 space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
            Android Installation &amp; Permission Steps
          </h2>
          <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-300 list-decimal list-inside leading-relaxed">
            <li>Install the signed APK via <code className="font-mono">adb install nexus-remote-release.apk</code> or device package installer.</li>
            <li>Open NEXUS REMOTE, optionally configure a session password, and tap <strong>Start Local Server</strong>.</li>
            <li>Copy the displayed Local Server address / QR code into the <strong>Connect Device</strong> tab.</li>
            <li>Explicitly approve the incoming session notification, MediaProjection screen capture prompt, and optional AccessibilityService in Android Settings.</li>
          </ol>
        </div>
      </section>

      {/* Register Compiled Signed APK into artifacts/apk/ */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white/85 dark:bg-slate-900/70 backdrop-blur-md p-6">
        <form onSubmit={handleUploadApk} className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Add Signed APK to Artifacts
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Upload a compiled release <code className="font-mono">.apk</code> (from Android Studio,{' '}
                <code className="font-mono">./scripts/build-apk.sh</code>, or GitHub Actions CI) into{' '}
                <code className="font-mono">artifacts/apk/nexus-remote-release.apk</code>.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="apk-file-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Signed APK File (.apk)
              </label>
              <input
                id="apk-file-input"
                type="file"
                accept=".apk,application/vnd.android.package-archive"
                onChange={(e) => setApkFile(e.target.files?.[0] || null)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
              />
            </div>

            <div>
              <label htmlFor="apk-version-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Version Name
              </label>
              <input
                id="apk-version-input"
                type="text"
                value={apkVersion}
                onChange={(e) => setApkVersion(e.target.value)}
                placeholder="1.0.0"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="apk-admin-token" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Admin Upload Token (NEXUS_ADMIN_TOKEN)
              </label>
              <input
                id="apk-admin-token"
                type="password"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder="Configured in server secrets"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {uploadStatus && (
            <p className={`text-xs ${uploadStatus.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {uploadStatus.text}
            </p>
          )}

          <button
            type="submit"
            disabled={uploadingApk}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {uploadingApk ? 'Validating & Saving APK...' : 'Save APK to Artifacts'}
          </button>
        </form>
      </section>
    </div>
  );
}

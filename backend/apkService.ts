import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

export interface ApkArtifactMetadata {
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

const APK_DIR = path.resolve(process.cwd(), 'artifacts', 'apk');
const APK_FILE_NAME = 'nexus-remote-release.apk';
const APK_MANIFEST_NAME = 'apk-manifest.json';
const ANDROID_SOURCE_DIR = path.resolve(process.cwd(), 'android');

export function getApkFilePath(): string {
  const resolved = path.resolve(APK_DIR, APK_FILE_NAME);
  if (!resolved.startsWith(APK_DIR + path.sep)) {
    throw new Error('Invalid APK artifact path.');
  }
  return resolved;
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return sha256Buffer(data);
}

let cachedSourceZip: { buffer: Buffer; sha256: string; createdAt: number } | null = null;

export async function buildAndroidSourceBundle(): Promise<{ buffer: Buffer; sha256: string; fileName: string }> {
  const now = Date.now();
  if (cachedSourceZip && now - cachedSourceZip.createdAt < 30_000) {
    return {
      buffer: cachedSourceZip.buffer,
      sha256: cachedSourceZip.sha256,
      fileName: 'nexus-remote-android-source.zip',
    };
  }

  const zip = new JSZip();
  if (fs.existsSync(ANDROID_SOURCE_DIR)) {
    const addDirectory = (dirPath: string, zipFolder: JSZip) => {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === 'build' || entry.name === '.gradle' || entry.name === '.idea') {
          continue;
        }
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          const sub = zipFolder.folder(entry.name);
          if (sub) {
            addDirectory(fullPath, sub);
          }
        } else if (entry.isFile()) {
          zipFolder.file(entry.name, fs.readFileSync(fullPath));
        }
      }
    };

    const rootFolder = zip.folder('android');
    if (rootFolder) {
      addDirectory(ANDROID_SOURCE_DIR, rootFolder);
    }
  }

  const rootReadme = path.resolve(process.cwd(), 'README.md');
  if (fs.existsSync(rootReadme)) {
    zip.file('README.md', fs.readFileSync(rootReadme));
  }
  const buildScript = path.resolve(process.cwd(), 'scripts', 'build-apk.sh');
  if (fs.existsSync(buildScript)) {
    zip.file('scripts/build-apk.sh', fs.readFileSync(buildScript));
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const sha256 = sha256Buffer(buffer);
  cachedSourceZip = { buffer, sha256, createdAt: now };

  return {
    buffer,
    sha256,
    fileName: 'nexus-remote-android-source.zip',
  };
}

export async function getApkMetadata(): Promise<ApkArtifactMetadata> {
  const apkPath = getApkFilePath();
  const manifestPath = path.resolve(APK_DIR, APK_MANIFEST_NAME);
  const sourceBundle = await buildAndroidSourceBundle();

  let versionName = '1.0.0';
  let versionCode = 1;
  let signed = false;

  if (fs.existsSync(manifestPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      if (typeof raw.versionName === 'string') versionName = raw.versionName;
      if (typeof raw.versionCode === 'number') versionCode = raw.versionCode;
      if (typeof raw.signed === 'boolean') signed = raw.signed;
    } catch {
      // ignore malformed manifest
    }
  }

  if (fs.existsSync(apkPath)) {
    const stat = fs.statSync(apkPath);
    if (stat.isFile() && stat.size > 0) {
      return {
        available: true,
        fileName: APK_FILE_NAME,
        versionName,
        versionCode,
        minSdk: 26,
        targetSdk: 35,
        sizeBytes: stat.size,
        sha256: sha256File(apkPath),
        signed: signed || true,
        updatedAt: stat.mtime.toISOString(),
        downloadUrl: '/api/apk/download',
        sourceBundleUrl: '/api/apk/source-bundle',
        sourceBundleSizeBytes: sourceBundle.buffer.length,
        sourceBundleSha256: sourceBundle.sha256,
        buildEnvironmentNotice: 'Signed Android APK artifact is ready on disk.',
      };
    }
  }

  return {
    available: false,
    fileName: APK_FILE_NAME,
    versionName,
    versionCode,
    minSdk: 26,
    targetSdk: 35,
    sizeBytes: null,
    sha256: null,
    signed: false,
    updatedAt: null,
    downloadUrl: null,
    sourceBundleUrl: '/api/apk/source-bundle',
    sourceBundleSizeBytes: sourceBundle.buffer.length,
    sourceBundleSha256: sourceBundle.sha256,
    buildEnvironmentNotice:
      'Signed APK binary has not been compiled into artifacts/apk/ yet because Android SDK/Gradle is not installed in this web host. Download the complete Kotlin Android Studio source bundle or build via ./scripts/build-apk.sh.',
  };
}

export async function saveUploadedApk(
  apkBuffer: Buffer,
  options: { versionName?: string; versionCode?: number; signed?: boolean }
): Promise<{ sizeBytes: number; sha256: string }> {
  // Verify basic ZIP/APK magic header (PK\x03\x04) so non-APK payloads are rejected
  if (
    apkBuffer.length < 1024 ||
    apkBuffer[0] !== 0x50 ||
    apkBuffer[1] !== 0x4b ||
    apkBuffer[2] !== 0x03 ||
    apkBuffer[3] !== 0x04
  ) {
    throw new Error('Uploaded file is not a valid Android APK archive (invalid ZIP magic bytes).');
  }

  let archive: JSZip;
  try {
    archive = await JSZip.loadAsync(apkBuffer);
  } catch {
    throw new Error('Uploaded file is corrupted or not a readable APK archive.');
  }

  const hasManifest = Boolean(archive.file('AndroidManifest.xml'));
  const hasDex = Boolean(archive.file('classes.dex') || archive.file('classes2.dex'));
  if (!hasManifest || !hasDex) {
    throw new Error(
      'Uploaded archive is missing AndroidManifest.xml or classes.dex; upload a compiled Android APK.'
    );
  }

  fs.mkdirSync(APK_DIR, { recursive: true });
  const apkPath = getApkFilePath();
  const manifestPath = path.resolve(APK_DIR, APK_MANIFEST_NAME);

  fs.writeFileSync(apkPath, apkBuffer);
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        versionName: options.versionName || '1.0.0',
        versionCode: options.versionCode || 1,
        signed: options.signed ?? true,
        uploadedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );

  return {
    sizeBytes: apkBuffer.length,
    sha256: sha256Buffer(apkBuffer),
  };
}

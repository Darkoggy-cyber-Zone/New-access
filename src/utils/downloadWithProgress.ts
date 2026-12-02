export interface DownloadResult {
  fileName: string;
  sizeBytes: number;
  computedSha256: string;
  expectedSha256: string | null;
  verified: boolean | null;
}

function bufferToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function downloadFileWithProgress(
  url: string,
  fallbackFileName: string,
  onProgress: (percent: number, receivedBytes: number, totalBytes: number | null) => void
): Promise<DownloadResult> {
  const response = await fetch(url);
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try {
      const errJson = (await response.json()) as { error?: string };
      if (errJson.error) message = errJson.error;
    } catch {
      // ignore non-json
    }
    throw new Error(message);
  }

  const contentLengthHeader = response.headers.get('Content-Length');
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : null;
  const expectedSha256 = response.headers.get('X-SHA256-Checksum');
  const disposition = response.headers.get('Content-Disposition') || '';
  const nameMatch = /filename="([^"]+)"/i.exec(disposition);
  const fileName = nameMatch ? nameMatch[1] : fallbackFileName;

  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;

  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        receivedBytes += value.byteLength;
        const pct = totalBytes && totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 50;
        onProgress(pct, receivedBytes, totalBytes);
      }
    }
  } else {
    const ab = await response.arrayBuffer();
    chunks.push(new Uint8Array(ab));
    receivedBytes = ab.byteLength;
  }

  onProgress(100, receivedBytes, totalBytes ?? receivedBytes);

  const blob = new Blob(chunks as BlobPart[]);
  const arrayBuffer = await blob.arrayBuffer();

  let computedSha256 = '';
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
    computedSha256 = bufferToHex(digest);
  }

  const verified =
    expectedSha256 && computedSha256 ? expectedSha256.toLowerCase() === computedSha256.toLowerCase() : null;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

  return {
    fileName,
    sizeBytes: receivedBytes,
    computedSha256,
    expectedSha256,
    verified,
  };
}

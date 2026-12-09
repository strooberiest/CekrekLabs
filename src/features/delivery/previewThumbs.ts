import type { CapturedPhoto, CaptureHistoryItem, CaptureRecordStatus } from '../../types/frame';

export interface PreviewThumbnailResult {
  dataUrl: string;
  width: number;
  height: number;
}

export interface OriginalSessionPhotoPayload {
  /** 1-based chronological capture index */
  index: number;
  /** Capture status in session ('accepted' | 'rejected' | 'retaken' | 'removed') */
  status?: CaptureRecordStatus;
  /** Slot index this capture was taken for */
  slotIndex?: number;
  /** Timestamp when photo was captured */
  capturedAt?: number;
  /** Untouched original capture data URL (no editor crop, filter, adjustment, frame, idol, or sticker) */
  dataUrl: string;
  /** Preserved original MIME type (e.g. 'image/jpeg' or 'image/png') */
  mimeType: string;
  width: number;
  height: number;
  /** Lightweight aspect-ratio-preserving JPEG preview generated exclusively for inline email display */
  previewDataUrl?: string;
  previewWidth?: number;
  previewHeight?: number;
}

function detectDataUrlMimeType(dataUrl: string, fallback = 'image/jpeg'): string {
  const m = /^data:([a-zA-Z0-9.+/-]+);base64,/i.exec(dataUrl);
  return m ? m[1].toLowerCase() : fallback;
}

/**
 * Generates a lightweight JPEG preview from an existing canvas (e.g. the final HD framed strip)
 * strictly preserving aspect ratio without cropping. Uses white matte behind transparent PNGs
 * so JPEG previews render cleanly on light email backgrounds.
 */
export function createCanvasPreviewJpeg(
  sourceCanvas: HTMLCanvasElement,
  maxWidth = 540,
  maxHeight = 1080,
  quality = 0.8,
): PreviewThumbnailResult | null {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW <= 0 || srcH <= 0) return null;

  const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, srcW, srcH, 0, 0, outW, outH);

  return {
    dataUrl: outCanvas.toDataURL('image/jpeg', quality),
    width: outW,
    height: outH,
  };
}

/**
 * Generates a lightweight JPEG preview from a photo data URL without ever mutating or
 * re-compressing the original capture bytes. Strictly preserves aspect ratio (zero cropping).
 */
export function createDataUrlPreviewJpeg(
  dataUrl: string,
  maxWidth = 480,
  maxHeight = 480,
  quality = 0.78,
): Promise<PreviewThumbnailResult | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const srcW = img.naturalWidth;
      const srcH = img.naturalHeight;
      if (srcW <= 0 || srcH <= 0) {
        resolve(null);
        return;
      }
      const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
      const outW = Math.max(1, Math.round(srcW * scale));
      const outH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, srcW, srcH, 0, 0, outW, outH);
      resolve({
        dataUrl: canvas.toDataURL('image/jpeg', quality),
        width: outW,
        height: outH,
      });
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/**
 * Collects EVERY untouched original photo captured during the session in chronological order
 * (accepted, rejected, retaken, and removed) so the customer's private QR gallery includes
 * all original captures without frame, filter, sticker, vignette, or countdown overlays.
 */
export async function buildOriginalSessionPhotosPayload(
  photos: Record<number, CapturedPhoto>,
  slotCount: number,
  captureHistory: CaptureHistoryItem[] = [],
): Promise<OriginalSessionPhotoPayload[]> {
  const ordered: {
    index: number;
    photo: CapturedPhoto;
    status: CaptureRecordStatus;
    slotIndex: number;
    capturedAt: number;
  }[] = [];

  if (captureHistory.length > 0) {
    const seenIds = new Set<string>();
    const sorted = [...captureHistory].sort((a, b) => a.capturedAt - b.capturedAt || a.sequence - b.sequence);
    for (const item of sorted) {
      const p = item.photo;
      if (!p || !(p.originalDataUrl || p.dataUrl)) continue;
      if (seenIds.has(p.id)) continue;
      seenIds.add(p.id);
      ordered.push({
        index: ordered.length + 1,
        photo: p,
        status: item.status,
        slotIndex: item.slotIndex,
        capturedAt: item.capturedAt || p.capturedAt || Date.now(),
      });
    }
    // Safety net: include any accepted slot photo not already in captureHistory
    for (let i = 0; i < slotCount; i++) {
      const p = photos[i];
      if (p && (p.originalDataUrl || p.dataUrl) && !seenIds.has(p.id)) {
        seenIds.add(p.id);
        ordered.push({
          index: ordered.length + 1,
          photo: p,
          status: 'accepted',
          slotIndex: i,
          capturedAt: p.capturedAt || Date.now(),
        });
      }
    }
  } else {
    for (let i = 0; i < slotCount; i++) {
      const p = photos[i];
      if (p && (p.originalDataUrl || p.dataUrl)) {
        ordered.push({
          index: ordered.length + 1,
          photo: p,
          status: 'accepted',
          slotIndex: i,
          capturedAt: p.capturedAt || Date.now(),
        });
      }
    }
  }

  return Promise.all(
    ordered.map(async ({ index, photo, status, slotIndex, capturedAt }) => {
      const rawDataUrl = photo.originalDataUrl || photo.dataUrl;
      const mimeType = photo.originalMimeType || detectDataUrlMimeType(rawDataUrl, 'image/jpeg');
      const width = photo.originalWidth || photo.width || 0;
      const height = photo.originalHeight || photo.height || 0;
      const preview = await createDataUrlPreviewJpeg(rawDataUrl, 520, 520, 0.8);

      return {
        index,
        status,
        slotIndex,
        capturedAt,
        dataUrl: rawDataUrl,
        mimeType,
        width,
        height,
        previewDataUrl: preview?.dataUrl,
        previewWidth: preview?.width,
        previewHeight: preview?.height,
      };
    }),
  );
}

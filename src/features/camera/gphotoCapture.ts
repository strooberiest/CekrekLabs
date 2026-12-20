import type { CapturedPhoto } from '../../types/frame';
import { getCameraModel, type PreviewSource } from './cameraSettings';
import { CAMERAS, findGrantedCamera, getShutterLeadMs, shootCamera } from './usbCamera';

export interface GphotoCameraStatus {
  available: boolean;
  model: string | null;
  /** Time from requesting a photo until the flash fires: the countdown asks this much earlier. */
  shutterLeadMs: number;
}

/** The local service opens a new gphoto2 session for every photo, which takes longer. */
const LOCAL_SERVICE_SHUTTER_LEAD_MS = 3200;
export const NO_USB_CAMERA: GphotoCameraStatus = {
  available: false,
  model: null,
  shutterLeadMs: LOCAL_SERVICE_SHUTTER_LEAD_MS,
};

const MAX_VIEWPORT_LONG_EDGE = 2400;
const MAX_MIRRORED_ORIGINAL_LONG_EDGE = 3840;

export async function fetchGphotoCameraStatus(): Promise<GphotoCameraStatus> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return NO_USB_CAMERA;
  }
  if (await findGrantedCamera()) {
    return {
      available: true,
      model: CAMERAS[getCameraModel()].name,
      shutterLeadMs: getShutterLeadMs(),
    };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('/api/booth/camera/status', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return NO_USB_CAMERA;
    const data = (await res.json()) as { available?: boolean; model?: string | null };
    return {
      available: Boolean(data.available),
      model: typeof data.model === 'string' ? data.model : null,
      shutterLeadMs: LOCAL_SERVICE_SHUTTER_LEAD_MS,
    };
  } catch {
    return NO_USB_CAMERA;
  } finally {
    window.clearTimeout(timer);
  }
}

export function isGphotoVideoDevice(
  activeLabel: string | undefined,
  gphotoModel: string | null,
): boolean {
  const label = (activeLabel || '').toLowerCase();
  if (!label) return false;
  if (/canon|eos|gphoto|loopback|dslr|mirrorless/i.test(label)) {
    return true;
  }
  if (!gphotoModel) return false;
  const modelToken = gphotoModel.toLowerCase().split(/\s+/).find((w) => w.length >= 3);
  return Boolean(modelToken && label.includes(modelToken));
}

export function isCaptureCardVideoDevice(activeLabel: string | undefined): boolean {
  const label = (activeLabel || '').toLowerCase();
  if (!label) return false;
  return /usb3|usb video|macrosilicon|345f:2130|capture|cam link|hdmi/i.test(label);
}

/**
 * Picks the live preview camera. A Canon connected over USB freezes its HDMI output, so its capture
 * card shows no live picture: the preview then comes from a regular webcam. A Sony's stays live.
 */
export function pickPreviewDevice<T extends { kind: string; deviceId: string; label: string }>(
  devices: T[],
  usbCameraModel: string | null,
  source?: PreviewSource,
): T | undefined {
  const cams = devices.filter((d) => d.kind === 'videoinput' && d.deviceId && d.label);
  const directCamera = cams.find((d) => /canon|eos|dslr|mirrorless/i.test(d.label));
  if (source === 'webcam' || (usbCameraModel && /canon/i.test(usbCameraModel))) {
    const webcam = cams.find(
      (d) => !isGphotoVideoDevice(d.label, usbCameraModel) && !isCaptureCardVideoDevice(d.label),
    );
    return webcam ?? directCamera;
  }
  return (
    directCamera ?? cams.find((d) => /sony/i.test(d.label) || isCaptureCardVideoDevice(d.label))
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image blob as data URL.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode full-resolution camera image.'));
    img.src = url;
  });
}

/** Takes the photo over USB from this browser when allowed, else through the local booth service. */
async function requestCameraPhoto(signal: AbortSignal): Promise<Blob | null> {
  if (await findGrantedCamera()) return shootCamera();
  const res = await fetch('/api/booth/camera/capture', {
    method: 'POST',
    cache: 'no-store',
    signal,
  });
  return res.ok ? res.blob() : null;
}

export async function captureFullResFromGphoto(
  mirrored: boolean,
  cropAspect?: number,
): Promise<CapturedPhoto | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return null;
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 16000);
  try {
    const blob = await requestCameraPhoto(controller.signal);
    if (!blob || blob.size === 0) return null;

    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await loadImageFromUrl(objectUrl);
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      if (iw === 0 || ih === 0) return null;

      // Match object-fit: cover framing identical to useCamera.capturePhoto
      let sx = 0;
      let sy = 0;
      let sw = iw;
      let sh = ih;
      if (cropAspect && Number.isFinite(cropAspect) && cropAspect > 0) {
        const imgAspect = iw / ih;
        if (imgAspect > cropAspect) {
          sh = ih;
          sw = Math.max(1, Math.round(ih * cropAspect));
          sx = Math.round((iw - sw) / 2);
        } else if (imgAspect < cropAspect) {
          sw = iw;
          sh = Math.max(1, Math.round(iw / cropAspect));
          sy = Math.round((ih - sh) / 2);
        }
      }

      // Scale down only if larger than MAX_VIEWPORT_LONG_EDGE so 4R printing stays >300 DPI & editor stays fast
      const longEdge = Math.max(sw, sh);
      const scale = longEdge > MAX_VIEWPORT_LONG_EDGE ? MAX_VIEWPORT_LONG_EDGE / longEdge : 1;
      const outW = Math.max(1, Math.round(sw * scale));
      const outH = Math.max(1, Math.round(sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
      const viewportDataUrl = canvas.toDataURL('image/jpeg', 0.94);

      let originalDataUrl: string;
      let originalWidth = iw;
      let originalHeight = ih;

      if (!mirrored) {
        originalDataUrl = await blobToDataUrl(blob);
      } else {
        const origLong = Math.max(iw, ih);
        const origScale =
          origLong > MAX_MIRRORED_ORIGINAL_LONG_EDGE
            ? MAX_MIRRORED_ORIGINAL_LONG_EDGE / origLong
            : 1;
        originalWidth = Math.max(1, Math.round(iw * origScale));
        originalHeight = Math.max(1, Math.round(ih * origScale));
        const rawCanvas = document.createElement('canvas');
        rawCanvas.width = originalWidth;
        rawCanvas.height = originalHeight;
        const rawCtx = rawCanvas.getContext('2d');
        if (rawCtx) {
          rawCtx.imageSmoothingEnabled = true;
          rawCtx.imageSmoothingQuality = 'high';
          rawCtx.translate(originalWidth, 0);
          rawCtx.scale(-1, 1);
          rawCtx.drawImage(img, 0, 0, originalWidth, originalHeight);
          originalDataUrl = rawCanvas.toDataURL('image/jpeg', 0.94);
        } else {
          originalDataUrl = viewportDataUrl;
        }
      }

      return {
        id: `cam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: viewportDataUrl,
        originalDataUrl,
        originalMimeType: 'image/jpeg',
        originalWidth,
        originalHeight,
        width: outW,
        height: outH,
        mirrored,
        source: 'camera',
        capturedAt: Date.now(),
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch (err) {
    console.warn('[camera] Foto USB gagal, memakai gambar preview:', err);
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

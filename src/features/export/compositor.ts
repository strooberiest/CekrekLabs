import type {
  CapturedPhoto,
  CropTransform,
  FrameManifestItem,
  PhotoAdjustments,
  PhotoFilterId,
  SlotFilterConfig,
  StickerOverlay,
  TextOverlay,
} from '../../types/frame';
import type { IdolSlotOverlay } from '../idols/types/idol';
import { applyAdjustmentsToCanvas } from '../filters/adjustments';
import { applyFilterToCanvas } from '../filters/engine';
import { FILTER_REGISTRY, getFilterCssFallback } from '../filters/registry';
import { IDOL_BASE_HEIGHT_RATIO, isIdolOverlayActive } from '../idols/utils/poseAssignment';
import { computeStickerBox } from '../stickers/stickerGeometry';
import { DEFAULT_CROP } from '../../state/session';
import { sharpenCanvas } from './sharpen';
import { requiredPhotoMirror } from '../camera/photoOrientation';

export interface FilterDefinition {
  id: PhotoFilterId;
  label: string;
  cssFilter: string;
}

export const FILTER_DEFINITIONS: FilterDefinition[] = FILTER_REGISTRY.map((entry) => ({
  id: entry.id,
  label: entry.name,
  cssFilter: entry.cssFallback,
}));

export function getFilterCss(filterId: PhotoFilterId): string {
  return getFilterCssFallback(filterId);
}

/** Final exports must decode the untouched upload/camera capture, never the lightweight editor preview. */
export function getCompositingPhotoSource(photo: CapturedPhoto): string {
  return photo.originalDataUrl || photo.dataUrl;
}

/** Only compensate for transforms baked into the selected pixel source.
 * New previews are already mirrored; untouched HD sources are not. Legacy
 * captures without explicit pixel metadata retain their existing behavior. */
export function getCompositingPhotoMirror(photo: CapturedPhoto): boolean {
  const alreadyMirrored = !photo.originalDataUrl && (photo.dataUrlMirrored ?? false);
  return requiredPhotoMirror(photo.mirrored, Boolean(alreadyMirrored));
}

export interface DrawRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Pure cover-crop calculation matching docs/FRAMES.md:
 * - Scales photo with cover scale = max(slotW/photoW, slotH/photoH) * zoom
 * - Applies normalized panX / panY (-1..1) strictly clamped within the overflow
 *   so empty borders never appear inside a slot.
 */
export function computeCoverCropRect(
  slotX: number,
  slotY: number,
  slotW: number,
  slotH: number,
  photoW: number,
  photoH: number,
  crop: CropTransform = DEFAULT_CROP,
): DrawRect {
  const safePhotoW = Math.max(1, photoW);
  const safePhotoH = Math.max(1, photoH);
  const zoom = Math.min(3, Math.max(1, crop.zoom || 1));
  const panX = Math.min(1, Math.max(-1, crop.panX || 0));
  const panY = Math.min(1, Math.max(-1, crop.panY || 0));

  const coverScale = Math.max(slotW / safePhotoW, slotH / safePhotoH) * zoom;
  const dw = safePhotoW * coverScale;
  const dh = safePhotoH * coverScale;

  const maxOffsetX = Math.max(0, (dw - slotW) / 2);
  const maxOffsetY = Math.max(0, (dh - slotH) / 2);

  const dx = slotX + (slotW - dw) / 2 + panX * maxOffsetX;
  const dy = slotY + (slotH - dh) / 2 + panY * maxOffsetY;

  return { dx, dy, dw, dh };
}

function loadImage(src: string, attempt = 0): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => {
      if (attempt < 2 && !src.startsWith('data:')) {
        const retrySrc =
          attempt === 1
            ? `${src}${src.includes('?') ? '&' : '?'}r=${Date.now()}`
            : src;
        window.setTimeout(() => {
          loadImage(retrySrc, attempt + 1).then(resolve, reject);
        }, 250);
        return;
      }
      reject(new Error(`Failed to load image: ${src.slice(0, 64)}`));
    };
    img.src = src;
  });
}

function drawStickerOnCanvas(
  ctx: CanvasRenderingContext2D,
  sticker: StickerOverlay,
  frameW: number,
  frameH: number,
  stickerImg?: HTMLImageElement | null,
): void {
  const box = computeStickerBox(sticker, frameW, frameH);

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.1, sticker.opacity ?? 1));
  ctx.translate(box.cx, box.cy);
  ctx.rotate((sticker.rotation * Math.PI) / 180);
  if (sticker.flipped) {
    ctx.scale(-1, 1);
  }

  if (sticker.kind === 'image') {
    if (stickerImg && stickerImg.naturalWidth > 0) {
      ctx.drawImage(stickerImg, -box.width / 2, -box.height / 2, box.width, box.height);
    }
    ctx.restore();
    return;
  }

  const baseSize = Math.min(box.width, box.height);

  if (sticker.kind.startsWith('brick-')) {
    const colorMap: Record<string, string> = {
      'brick-red': '#E52420',
      'brick-yellow': '#FFCC13',
      'brick-blue': '#0872BE',
      'brick-green': '#219B20',
    };
    const fill = colorMap[sticker.kind] ?? '#E52420';
    const w = box.width;
    const h = box.height;

    ctx.fillStyle = fill;
    ctx.strokeStyle = '#17222C';
    ctx.lineWidth = Math.max(2, frameW * 0.004);
    const studW = w * 0.24;
    const studH = h * 0.24;
    ctx.fillRect(-w * 0.33, -h * 0.5 - studH + 2, studW, studH);
    ctx.strokeRect(-w * 0.33, -h * 0.5 - studH + 2, studW, studH);
    ctx.fillRect(w * 0.09, -h * 0.5 - studH + 2, studW, studH);
    ctx.strokeRect(w * 0.09, -h * 0.5 - studH + 2, studW, studH);

    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeRect(-w / 2, -h / 2, w, h);
  } else if (sticker.kind === 'star') {
    ctx.fillStyle = '#FFCC13';
    ctx.strokeStyle = '#17222C';
    ctx.lineWidth = Math.max(2, frameW * 0.004);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? baseSize * 0.48 : baseSize * 0.22;
      const angle = (i * Math.PI) / 5 - Math.PI / 2;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (sticker.kind === 'heart') {
    const s = baseSize * 0.46;
    ctx.fillStyle = '#E52420';
    ctx.strokeStyle = '#17222C';
    ctx.lineWidth = Math.max(2, frameW * 0.004);
    ctx.beginPath();
    ctx.moveTo(0, s * 0.75);
    ctx.bezierCurveTo(-s * 1.2, 0, -s * 0.9, -s * 0.9, 0, -s * 0.25);
    ctx.bezierCurveTo(s * 0.9, -s * 0.9, s * 1.2, 0, 0, s * 0.75);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    const s = baseSize * 0.48;
    ctx.fillStyle = '#FFF9EB';
    ctx.strokeStyle = '#17222C';
    ctx.lineWidth = Math.max(2, frameW * 0.004);
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.quadraticCurveTo(0, 0, s, 0);
    ctx.quadraticCurveTo(0, 0, 0, s);
    ctx.quadraticCurveTo(0, 0, -s, 0);
    ctx.quadraticCurveTo(0, 0, 0, -s);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

export interface ComposeOptions {
  frame: FrameManifestItem;
  photos: Record<number, CapturedPhoto>;
  crops: Record<number, CropTransform>;
  filter: PhotoFilterId;
  filterIntensity?: number;
  filterSeed?: number;
  slotFilters?: Record<number, SlotFilterConfig>;
  adjustments?: PhotoAdjustments;
  slotAdjustments?: Record<number, PhotoAdjustments>;
  /** When true, bypasses adjustments and filters for Before/After comparison */
  bypassEffects?: boolean;
  stickers?: StickerOverlay[];
  /** When false, skips drawing stickers on canvas (used when interactive DOM layer renders them at 60fps). */
  renderStickers?: boolean;
  texts?: TextOverlay[];
  /** Optional per-slot transparent idol PNG overlays (rendered inside slot composite before filtering) */
  idolOverlays?: Record<number, IdolSlotOverlay | null>;
  /**
   * Optional downscale cap for fast UI previews (never passed during final HD export).
   */
  previewMaxDimension?: number;
  /**
   * When true (used for final export/print/result), trims transparent outer
   * padding and centers the strip neatly on a transparent canvas.
   */
  centerAndTrim?: boolean;
  /**
   * Optional exact output dimensions (e.g. 360x1080 for Animated GIF export).
   */
  targetWidth?: number;
  targetHeight?: number;
  /** Restores the crispness that photos lose when shrunk into their slot. For final sheets. */
  sharpenPhotos?: boolean;
  /**
   * Optional solid background matte drawn underneath the strip (e.g. '#FFFFFF' for opaque GIFs).
   */
  backgroundFill?: string | null;
}

export interface SlotFrameOverride {
  source: CanvasImageSource;
  width: number;
  height: number;
  mirrored?: boolean;
}

/** Draws the untouched HD source with at most one horizontal mirror. */
export function drawCameraPhoto(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  rect: { dx: number; dy: number; dw: number; dh: number },
  mirrored: boolean,
  canvasWidth: number,
): void {
  ctx.save();
  if (mirrored) {
    ctx.translate(canvasWidth, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, rect.dx, rect.dy, rect.dw, rect.dh);
  ctx.restore();
}

export interface PreparedFrameComposer {
  width: number;
  height: number;
  renderFrame: (
    targetCanvas: HTMLCanvasElement,
    slotOverrides?: Record<number, SlotFrameOverride | null>,
  ) => void;
}

function findOpaqueBounds(
  canvas: HTMLCanvasElement,
): { x: number; y: number; width: number; height: number } | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const pad = 2;
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  const w = Math.min(width - x, maxX - minX + 1 + pad * 2);
  const h = Math.min(height - y, maxY - minY + 1 + pad * 2);
  return { x, y, width: w, height: h };
}

/**
 * Prepares a reusable shared compositing pipeline (preloading frame artwork, idol PNGs,
 * stickers, and static top overlay ONCE) so still HD export, Live Photo preview playback,
 * and 36-frame Animated GIF compositing share the exact same pixel rendering rules.
 */
export async function prepareFrameComposer(
  options: ComposeOptions,
): Promise<PreparedFrameComposer> {
  const {
    frame,
    photos,
    crops,
    filter,
    filterIntensity = 100,
    filterSeed = 1337,
    slotFilters = {},
    adjustments,
    slotAdjustments = {},
    bypassEffects = false,
    stickers = [],
    renderStickers = true,
    texts = [],
    idolOverlays = {},
    previewMaxDimension,
    targetWidth,
    targetHeight,
    backgroundFill = null,
    sharpenPhotos = false,
  } = options;

  let outW: number;
  let outH: number;
  if (targetWidth && targetHeight && targetWidth > 0 && targetHeight > 0) {
    outW = Math.max(1, Math.round(targetWidth));
    outH = Math.max(1, Math.round(targetHeight));
  } else {
    const scaleFactor =
      previewMaxDimension && previewMaxDimension > 0
        ? Math.min(1, previewMaxDimension / Math.max(frame.width, frame.height))
        : 1;
    outW = Math.max(1, Math.round(frame.width * scaleFactor));
    outH = Math.max(1, Math.round(frame.height * scaleFactor));
  }

  const scaleX = outW / Math.max(1, frame.width);
  const scaleY = outH / Math.max(1, frame.height);
  const avgScale = (scaleX + scaleY) / 2;

  const [frameImg, slotImgs, idolImgs, stickerImgs] = await Promise.all([
    loadImage(frame.src),
    Promise.all(
      frame.slots.map((_, idx) =>
        photos[idx]
          ? loadImage(getCompositingPhotoSource(photos[idx]))
          : Promise.resolve(null),
      ),
    ),
    Promise.all(
      frame.slots.map((_, idx) => {
        const ov = idolOverlays[idx];
        return isIdolOverlayActive(ov)
          ? loadImage(ov.poseSrc).catch(() => null)
          : Promise.resolve(null);
      }),
    ),
    renderStickers
      ? Promise.all(
          stickers.map((s) =>
            s.kind === 'image' && s.src
              ? loadImage(s.src).catch(() => null)
              : Promise.resolve(null),
          ),
        )
      : Promise.resolve([]),
  ]);

  const isOverlayMode = frame.slotRenderMode === 'overlay';

  // Pre-render static top decorations (unfiltered frame artwork in underlay mode + stickers + texts)
  // so multi-frame Live Photo playback & GIF compositing never re-draw static layers per frame.
  let staticTopCanvas: HTMLCanvasElement | null = null;
  const hasTopLayers = !isOverlayMode || (renderStickers && stickers.length > 0) || texts.length > 0;
  if (hasTopLayers) {
    staticTopCanvas = document.createElement('canvas');
    staticTopCanvas.width = outW;
    staticTopCanvas.height = outH;
    const topCtx = staticTopCanvas.getContext('2d');
    if (topCtx) {
      if (!isOverlayMode) {
        topCtx.drawImage(frameImg, 0, 0, outW, outH);
      }
      if (renderStickers) {
        stickers.forEach((sticker, idx) => {
          drawStickerOnCanvas(topCtx, sticker, outW, outH, stickerImgs[idx]);
        });
      }
      texts.forEach((item) => {
        if (!item.text.trim()) return;
        topCtx.save();
        const pxSize = Math.round(outW * item.fontSize);
        topCtx.font = `700 ${pxSize}px "Fredoka", "Plus Jakarta Sans", sans-serif`;
        topCtx.textAlign = 'center';
        topCtx.textBaseline = 'middle';
        const x = item.x * outW;
        const y = item.y * outH;
        topCtx.lineWidth = Math.max(3, pxSize * 0.14);
        topCtx.strokeStyle = item.color === '#222222' ? '#FFF9E8' : '#222222';
        topCtx.strokeText(item.text, x, y);
        topCtx.fillStyle = item.color;
        topCtx.fillText(item.text, x, y);
        topCtx.restore();
      });
    } else {
      staticTopCanvas = null;
    }
  }

  const slotBuffer = document.createElement('canvas');
  const slotCtx = slotBuffer.getContext('2d');

  const renderFrame = (
    targetCanvas: HTMLCanvasElement,
    slotOverrides?: Record<number, SlotFrameOverride | null>,
  ): void => {
    if (targetCanvas.width !== outW) targetCanvas.width = outW;
    if (targetCanvas.height !== outH) targetCanvas.height = outH;
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D Canvas context unavailable for compositing.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (backgroundFill) {
      ctx.fillStyle = backgroundFill;
      ctx.fillRect(0, 0, outW, outH);
    } else {
      ctx.clearRect(0, 0, outW, outH);
    }

    if (isOverlayMode) {
      ctx.save();
      ctx.drawImage(frameImg, 0, 0, outW, outH);
      ctx.restore();
    }

    frame.slots.forEach((slot, idx) => {
      const photo = photos[idx];
      const override = slotOverrides?.[idx] ?? null;
      const img = slotImgs[idx];
      const idolOv = idolOverlays[idx];
      const idolImg = idolImgs[idx];

      const hasPhotoSource = Boolean(override || (photo && img));
      if (!hasPhotoSource && !idolImg) return;

      const sx = slot.x * scaleX;
      const sy = slot.y * scaleY;
      const sw = Math.max(1, Math.round(slot.width * scaleX));
      const sh = Math.max(1, Math.round(slot.height * scaleY));

      if (slotCtx) {
        if (slotBuffer.width !== sw) slotBuffer.width = sw;
        if (slotBuffer.height !== sh) slotBuffer.height = sh;
        // Canvas resize resets context state. Restore high-quality scaling before
        // drawing the full-resolution camera capture into the print-sized slot.
        slotCtx.imageSmoothingEnabled = true;
        slotCtx.imageSmoothingQuality = 'high';
        slotCtx.clearRect(0, 0, sw, sh);

        // Step 1-2: Draw cover-cropped user photo (still or Live Photo frame) with one metadata-driven mirror.
        if (override) {
          const crop = crops[idx] ?? DEFAULT_CROP;
          const rect = computeCoverCropRect(0, 0, sw, sh, override.width, override.height, crop);
          drawCameraPhoto(
            slotCtx,
            override.source,
            rect,
            override.mirrored ?? photo?.mirrored ?? false,
            sw,
          );
        } else if (photo && img) {
          const crop = crops[idx] ?? DEFAULT_CROP;
          const rect = computeCoverCropRect(
            0,
            0,
            sw,
            sh,
            img.naturalWidth || photo.width,
            img.naturalHeight || photo.height,
            crop,
          );
          drawCameraPhoto(slotCtx, img, rect, getCompositingPhotoMirror(photo), sw);
          // Before the idol and filters, so neither they nor the frame artwork are altered.
          if (sharpenPhotos && rect.dw < (img.naturalWidth || photo.width)) {
            sharpenCanvas(slotCtx, sw, sh);
          }
        }

        // Step 3: Draw transparent Idol PNG onto the SAME composite buffer
        if (isIdolOverlayActive(idolOv) && idolImg && idolImg.naturalHeight > 0) {
          const idolAspect = idolImg.naturalWidth / idolImg.naturalHeight;
          const drawH = sh * IDOL_BASE_HEIGHT_RATIO * idolOv.scale;
          const drawW = drawH * idolAspect;
          const cx = idolOv.x * sw;
          const cy = idolOv.y * sh;
          const opacity =
            typeof idolOv.opacity === 'number' && Number.isFinite(idolOv.opacity)
              ? Math.min(1, Math.max(0.1, idolOv.opacity))
              : 1;
          const rotationDeg =
            typeof idolOv.rotation === 'number' && Number.isFinite(idolOv.rotation)
              ? idolOv.rotation
              : 0;

          slotCtx.save();
          slotCtx.globalAlpha = opacity;
          slotCtx.translate(cx, cy);
          if (rotationDeg !== 0) {
            slotCtx.rotate((rotationDeg * Math.PI) / 180);
          }
          if (idolOv.flipped) {
            slotCtx.scale(-1, 1);
          }
          slotCtx.drawImage(idolImg, -drawW / 2, -drawH / 2, drawW, drawH);
          slotCtx.restore();
        }

        // Step 4-5: Apply Adjustments + Filter to combined user + idol composite (never to frame/stickers)
        if (!bypassEffects) {
          const effectiveAdj = slotAdjustments[idx] ?? adjustments;
          if (effectiveAdj) {
            applyAdjustmentsToCanvas(slotBuffer, effectiveAdj, filterSeed + idx * 9973);
          }

          const effectiveFilter: SlotFilterConfig = slotFilters[idx] ?? {
            filterId: filter,
            intensity: filterIntensity,
            seed: filterSeed + idx * 9973,
          };
          applyFilterToCanvas(slotBuffer, effectiveFilter);
        }
      }

      // Step 6-7: Clip into frame slot bounds
      ctx.save();
      if (slot.rotation) {
        const rcx = sx + sw / 2;
        const rcy = sy + sh / 2;
        ctx.translate(rcx, rcy);
        ctx.rotate((slot.rotation * Math.PI) / 180);
        ctx.translate(-rcx, -rcy);
      }

      ctx.beginPath();
      if (slot.borderRadius && slot.borderRadius > 0) {
        ctx.roundRect(sx, sy, sw, sh, slot.borderRadius * avgScale);
      } else {
        ctx.rect(sx, sy, sw, sh);
      }
      ctx.clip();
      ctx.drawImage(slotBuffer, sx, sy, sw, sh);
      ctx.restore();
    });

    // Step 8: Render static unfiltered frame artwork, stickers & text on top
    if (staticTopCanvas) {
      ctx.drawImage(staticTopCanvas, 0, 0, outW, outH);
    } else {
      if (!isOverlayMode) {
        ctx.save();
        ctx.drawImage(frameImg, 0, 0, outW, outH);
        ctx.restore();
      }
      if (renderStickers) {
        stickers.forEach((sticker, idx) => {
          drawStickerOnCanvas(ctx, sticker, outW, outH, stickerImgs[idx]);
        });
      }
      texts.forEach((item) => {
        if (!item.text.trim()) return;
        ctx.save();
        const pxSize = Math.round(outW * item.fontSize);
        ctx.font = `700 ${pxSize}px "Fredoka", "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const x = item.x * outW;
        const y = item.y * outH;
        ctx.lineWidth = Math.max(3, pxSize * 0.14);
        ctx.strokeStyle = item.color === '#222222' ? '#FFF9E8' : '#222222';
        ctx.strokeText(item.text, x, y);
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, x, y);
        ctx.restore();
      });
    }
  };

  return {
    width: outW,
    height: outH,
    renderFrame,
  };
}

/**
 * 9-Step Unified Compositing Pipeline:
 * 1) Render raw user photo with cover-crop and its requested mirror orientation
 * 2) Composite transparent idol PNG onto the SAME slot buffer (X, Y, zoom, flip)
 * 3) Apply unified filter engine to the combined user + idol composite
 * 4) Clip cleanly to slot boundary (with rotation/borderRadius)
 * 5) Render unmodified original frame artwork as top layer (unfiltered)
 * 6) Render optional stickers & text, then optional trim & export
 */
export async function composeFrameToCanvas(
  options: ComposeOptions,
): Promise<HTMLCanvasElement> {
  const composer = await prepareFrameComposer(options);
  const canvas = document.createElement('canvas');
  canvas.width = composer.width;
  canvas.height = composer.height;
  composer.renderFrame(canvas);

  if (options.centerAndTrim) {
    const bounds = findOpaqueBounds(canvas);
    if (bounds && (bounds.width < composer.width - 20 || bounds.height < composer.height - 20)) {
      const margin = 24;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = bounds.width + margin * 2;
      outCanvas.height = bounds.height + margin * 2;
      const outCtx = outCanvas.getContext('2d');
      if (outCtx) {
        outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
        outCtx.drawImage(
          canvas,
          bounds.x,
          bounds.y,
          bounds.width,
          bounds.height,
          margin,
          margin,
          bounds.width,
          bounds.height,
        );
        return outCanvas;
      }
    }
  }

  return canvas;
}

export async function composeFrameToBlob(
  options: ComposeOptions,
  format: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.95,
): Promise<Blob> {
  const canvas = await composeFrameToCanvas({
    ...options,
    renderStickers: true,
    previewMaxDimension: undefined,
    centerAndTrim: options.centerAndTrim ?? true,
  });

  if (format === 'image/jpeg') {
    const jpgCanvas = document.createElement('canvas');
    jpgCanvas.width = canvas.width;
    jpgCanvas.height = canvas.height;
    const jCtx = jpgCanvas.getContext('2d');
    if (jCtx) {
      jCtx.fillStyle = '#FFFFFF';
      jCtx.fillRect(0, 0, jpgCanvas.width, jpgCanvas.height);
      jCtx.drawImage(canvas, 0, 0);
      return new Promise<Blob>((resolve, reject) => {
        jpgCanvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Failed to export JPG blob.'))),
          format,
          quality,
        );
      });
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to export image blob from canvas.'));
          return;
        }
        resolve(blob);
      },
      format,
      quality,
    );
  });
}

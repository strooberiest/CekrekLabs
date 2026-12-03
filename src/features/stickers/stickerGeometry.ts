import type { StickerOverlay } from '../../types/frame';

export const STICKER_SCALE_MIN = 0.2;
export const STICKER_SCALE_MAX = 3.0;
export const STICKER_POS_MIN = -0.1;
export const STICKER_POS_MAX = 1.1;
export const STICKER_OPACITY_MIN = 0.1;
export const STICKER_OPACITY_MAX = 1.0;

export interface StickerBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
}

/**
 * Shared resolution-independent sticker bounding box geometry used 1:1 by both
 * the interactive DOM overlay (`InteractiveStickerLayer`) and the HD Canvas 2D
 * compositor (`compositor.ts`). Preserves exact natural aspect ratio for images.
 */
export function computeStickerBox(
  sticker: Pick<
    StickerOverlay,
    'kind' | 'x' | 'y' | 'scale' | 'naturalWidth' | 'naturalHeight'
  >,
  frameW: number,
  frameH: number,
): StickerBox {
  const cx = sticker.x * frameW;
  const cy = sticker.y * frameH;
  const scale = Math.min(STICKER_SCALE_MAX, Math.max(STICKER_SCALE_MIN, sticker.scale || 1));
  const base = Math.min(frameW, frameH) * 0.24 * scale;

  if (sticker.kind === 'image') {
    const nw = Math.max(1, sticker.naturalWidth || 1);
    const nh = Math.max(1, sticker.naturalHeight || 1);
    const aspect = nw / nh;
    if (aspect >= 1) {
      return { cx, cy, width: base, height: base / aspect };
    }
    return { cx, cy, width: base * aspect, height: base };
  }

  if (sticker.kind.startsWith('brick-')) {
    return { cx, cy, width: base * 1.18, height: base * 0.72 };
  }

  return { cx, cy, width: base, height: base };
}

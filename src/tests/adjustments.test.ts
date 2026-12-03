import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyAdjustmentsToImageData,
  DEFAULT_ADJUSTMENTS,
  hasActiveAdjustments,
} from '../features/filters/adjustments';
import { useSessionStore } from '../state/session';
import type { CapturedPhoto } from '../types/frame';

function makeSyntheticImageData(width: number, height: number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // Sharp vertical edge down the middle (dark left = 40, bright right = 210)
      const base = x < width / 2 ? 40 : 210;
      const noise = ((x * 37 + y * 17) % 15) - 7;
      data[i] = Math.min(255, Math.max(0, base + noise));
      data[i + 1] = Math.min(255, Math.max(0, base + noise));
      data[i + 2] = Math.min(255, Math.max(0, base + noise));
      data[i + 3] = 255;
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

function makePhoto(id: string): CapturedPhoto {
  return {
    id,
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    width: 640,
    height: 480,
    mirrored: true,
    source: 'camera',
    capturedAt: Date.now(),
  };
}

describe('Photo Adjustments Engine & Frame Switching Integrity', () => {
  beforeEach(() => {
    useSessionStore.getState().resetSession();
  });

  it('returns unmodified pixels when all adjustments are zero', () => {
    expect(hasActiveAdjustments(DEFAULT_ADJUSTMENTS)).toBe(false);
    const img = makeSyntheticImageData(16, 16);
    const copy = new Uint8ClampedArray(img.data);
    applyAdjustmentsToImageData(img, DEFAULT_ADJUSTMENTS, 1337);
    expect(Array.from(img.data)).toEqual(Array.from(copy));
  });

  it('reduces noise in flat regions while preserving strong contrast edges via bilateral denoise', () => {
    const img = makeSyntheticImageData(24, 24);
    const leftEdgeBefore = img.data[(12 * 24 + 11) * 4];
    const rightEdgeBefore = img.data[(12 * 24 + 12) * 4];
    const edgeGapBefore = rightEdgeBefore - leftEdgeBefore;

    applyAdjustmentsToImageData(
      img,
      { ...DEFAULT_ADJUSTMENTS, noiseReduction: 80 },
      1337,
    );

    const leftEdgeAfter = img.data[(12 * 24 + 11) * 4];
    const rightEdgeAfter = img.data[(12 * 24 + 12) * 4];
    const edgeGapAfter = rightEdgeAfter - leftEdgeAfter;

    // Edge jump must remain strongly preserved (bilateral, NOT naive blur!)
    expect(edgeGapAfter).toBeGreaterThan(edgeGapBefore * 0.85);

    // Variance inside flat left region (cols 2..8) must drop
    const vals: number[] = [];
    for (let y = 4; y < 20; y++) {
      for (let x = 2; x < 9; x++) {
        vals.push(img.data[(y * 24 + x) * 4]);
      }
    }
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    expect(variance).toBeLessThan(8);
  });

  it('applies deterministic seeded film grain identically across runs', () => {
    const a = makeSyntheticImageData(12, 12);
    const b = makeSyntheticImageData(12, 12);
    applyAdjustmentsToImageData(a, { ...DEFAULT_ADJUSTMENTS, filmGrain: 65 }, 4242);
    applyAdjustmentsToImageData(b, { ...DEFAULT_ADJUSTMENTS, filmGrain: 65 }, 4242);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('preserves photos, filters, adjustments, and clamps stickers inside bounds when switching compatible frames', () => {
    const store = useSessionStore.getState();
    store.selectFrame('minions-4'); // 4 slots
    for (let i = 0; i < 4; i++) {
      store.setPhotoForSlot(i, makePhoto(`shot-${i}`));
    }
    store.setAdjustments({ brightness: 20, temperature: 15 }, true);
    store.applyFilterToAllSlots({ filterId: 'warm', intensity: 75 });
    store.addSticker({
      kind: 'star',
      x: 1.05,
      y: -0.05,
      scale: 1.0,
      rotation: 0,
      opacity: 1,
      flipped: false,
    });

    const ok = store.switchCompatibleFrame('blue-toy-story'); // also 4 slots
    expect(ok).toBe(true);

    const state = useSessionStore.getState();
    expect(state.selectedFrameId).toBe('blue-toy-story');
    expect(state.photos[0]?.id).toBe('shot-0');
    expect(state.photos[3]?.id).toBe('shot-3');
    expect(state.adjustments.brightness).toBe(20);
    expect(state.slotFilters[0]?.filterId).toBe('warm');
    // Sticker clamped safely inside frame bounds
    expect(state.stickers[0].x).toBeLessThanOrEqual(0.94);
    expect(state.stickers[0].y).toBeGreaterThanOrEqual(0.06);

    // Undo restores previous frame cleanly
    store.undo();
    expect(useSessionStore.getState().selectedFrameId).toBe('minions-4');
  });
});

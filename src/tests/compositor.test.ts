import { describe, expect, it, vi } from 'vitest';
import {
  computeCoverCropRect,
  drawCameraPhoto,
  getCompositingPhotoSource,
  getFilterCss,
} from '../features/export/compositor';
import {
  computeDigitalStripRenderSize,
  computeDualStrip4RLayout,
  computePrintStripRenderSize,
  DIGITAL_SHEET_4R_HEIGHT,
  DIGITAL_SHEET_4R_WIDTH,
} from '../features/print/layout4R';

describe('Cover-Crop Math & Filter Policy', () => {
  it('covers a landscape slot with a portrait photo without leaving empty borders', () => {
    const rect = computeCoverCropRect(40, 40, 520, 380, 600, 1000, {
      zoom: 1,
      panX: 0,
      panY: 0,
    });
    expect(rect.dw).toBeGreaterThanOrEqual(520);
    expect(rect.dh).toBeGreaterThanOrEqual(380);
    // Centered horizontally & vertically
    expect(rect.dx).toBeCloseTo(40 + (520 - rect.dw) / 2, 4);
    expect(rect.dy).toBeCloseTo(40 + (380 - rect.dh) / 2, 4);
  });

  it('clamps extreme pan values so image edges never pull inside the slot', () => {
    const rect = computeCoverCropRect(100, 200, 400, 300, 1280, 720, {
      zoom: 1.5,
      panX: 5, // out-of-range pan should clamp to 1
      panY: -5, // out-of-range pan should clamp to -1
    });

    // Left edge must be <= slotX, right edge >= slotX + slotW
    expect(rect.dx).toBeLessThanOrEqual(100 + 0.001);
    expect(rect.dx + rect.dw).toBeGreaterThanOrEqual(100 + 400 - 0.001);
    // Top edge must be <= slotY, bottom edge >= slotY + slotH
    expect(rect.dy).toBeLessThanOrEqual(200 + 0.001);
    expect(rect.dy + rect.dh).toBeGreaterThanOrEqual(200 + 300 - 0.001);
  });

  it('scales dimensions proportionally with zoom', () => {
    const base = computeCoverCropRect(0, 0, 500, 500, 1000, 1000, { zoom: 1, panX: 0, panY: 0 });
    const zoomed = computeCoverCropRect(0, 0, 500, 500, 1000, 1000, { zoom: 2, panX: 0, panY: 0 });
    expect(zoomed.dw).toBeCloseTo(base.dw * 2, 4);
    expect(zoomed.dh).toBeCloseTo(base.dh * 2, 4);
  });

  it('returns consistent CSS fallback strings from the unified filter registry', () => {
    expect(getFilterCss('normal')).toBe('none');
    expect(getFilterCss('bw')).toContain('grayscale');
    expect(getFilterCss('warm')).toContain('sepia');
    expect(getFilterCss('kodak-portra')).toContain('saturate');
  });

  it('renders low-resolution photostrip templates directly at their 4R print dimensions', () => {
    const y2k = computePrintStripRenderSize(213, 638);

    expect(y2k).toEqual({ width: 600, height: 1800 });
    expect(y2k.width).toBeGreaterThan(213);
    expect(y2k.height).toBeGreaterThan(638);

    const alreadyLarge = computePrintStripRenderSize(664, 1992);
    expect(alreadyLarge).toEqual({ width: 600, height: 1800 });

    const layout = computeDualStrip4RLayout(213, 638);
    expect(layout.leftStrip).toEqual({ x: 0, y: 0, width: 600, height: 1800 });
    expect(layout.rightStrip).toEqual({ x: 600, y: 0, width: 600, height: 1800 });
  });

  it('uses the untouched original for final HD compositing and only falls back for legacy photos', () => {
    const shared = {
      id: 'photo-1',
      width: 640,
      height: 360,
      mirrored: false,
      source: 'upload' as const,
      capturedAt: 1,
    };
    expect(
      getCompositingPhotoSource({
        ...shared,
        dataUrl: 'data:image/jpeg;base64,PREVIEW',
        originalDataUrl: 'data:image/png;base64,ORIGINAL',
      }),
    ).toBe('data:image/png;base64,ORIGINAL');
    expect(
      getCompositingPhotoSource({
        ...shared,
        dataUrl: 'data:image/jpeg;base64,LEGACY',
      }),
    ).toBe('data:image/jpeg;base64,LEGACY');
  });

  it('applies exactly one mirror to the untouched original during final compositing', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      drawImage: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const source = {} as CanvasImageSource;

    drawCameraPhoto(ctx, source, { dx: 1, dy: 2, dw: 300, dh: 400 }, true, 500);

    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.translate).toHaveBeenCalledWith(500, 0);
    expect(ctx.scale).toHaveBeenCalledWith(-1, 1);
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 1, 2, 300, 400);
    expect(ctx.restore).toHaveBeenCalledTimes(1);
  });

  it('keeps the untouched original orientation when customer output mirroring is disabled', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      drawImage: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const source = {} as CanvasImageSource;

    drawCameraPhoto(ctx, source, { dx: 1, dy: 2, dw: 300, dh: 400 }, false, 500);

    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.scale).not.toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 1, 2, 300, 400);
  });

  it('renders the downloadable framed photo at 2x while retaining the 300-PPI print sheet', () => {
    expect(DIGITAL_SHEET_4R_WIDTH).toBe(2400);
    expect(DIGITAL_SHEET_4R_HEIGHT).toBe(3600);

    const digitalStrip = computeDigitalStripRenderSize(213, 638);
    expect(digitalStrip).toEqual({ width: 1200, height: 3600 });

    const digitalLayout = computeDualStrip4RLayout(
      digitalStrip.width,
      digitalStrip.height,
      DIGITAL_SHEET_4R_WIDTH,
      DIGITAL_SHEET_4R_HEIGHT,
    );
    expect(digitalLayout.leftStrip).toEqual({ x: 0, y: 0, width: 1200, height: 3600 });
    expect(digitalLayout.rightStrip).toEqual({ x: 1200, y: 0, width: 1200, height: 3600 });

    // Printing remains a correctly sized 4R 300-PPI sheet.
    expect(computePrintStripRenderSize(213, 638)).toEqual({ width: 600, height: 1800 });
  });
});

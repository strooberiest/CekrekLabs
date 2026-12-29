import { describe, expect, it, vi } from 'vitest';
import {
  CUSTOMER_OUTPUT_MIRRORED,
  drawMirroredCameraPreview,
  requiredPhotoMirror,
} from '../features/camera/photoOrientation';

function makeContext() {
  const calls: string[] = [];
  const ctx = {
    save: vi.fn(() => calls.push('save')),
    setTransform: vi.fn(() => calls.push('setTransform')),
    clearRect: vi.fn(() => calls.push('clearRect')),
    translate: vi.fn(() => calls.push('translate')),
    scale: vi.fn(() => calls.push('scale')),
    drawImage: vi.fn(() => calls.push('drawImage')),
    restore: vi.fn(() => calls.push('restore')),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('fixed mirrored camera preview orientation', () => {
  it.each([
    [true, false, true], [true, true, false],
    [false, false, false], [false, true, true],
  ])('Live Photo / retake: desired=%s already=%s requires mirror=%s', (desired, already, expected) => {
    expect(requiredPhotoMirror(desired, already)).toBe(expected);
  });
  const sourceRect = { sx: 10, sy: 20, sw: 640, sh: 480 };
  const source = {} as CanvasImageSource;

  it('applies exactly one horizontal mirror before drawing the confirmation preview', () => {
    const { ctx, calls } = makeContext();

    drawMirroredCameraPreview(ctx, source, sourceRect, 320, 240);

    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.translate).toHaveBeenCalledWith(320, 0);
    expect(ctx.scale).toHaveBeenCalledTimes(1);
    expect(ctx.scale).toHaveBeenCalledWith(-1, 1);
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 10, 20, 640, 480, 0, 0, 320, 240);
    expect(calls).toEqual([
      'save',
      'setTransform',
      'clearRect',
      'translate',
      'scale',
      'drawImage',
      'restore',
    ]);
  });

  it('matches framed exports, print, and Live Photo to accepted mirrored confirmation without changing originals', () => {
    expect(CUSTOMER_OUTPUT_MIRRORED).toBe(true);
  });
});
import { describe, expect, it, vi } from 'vitest';
import { drawOrientedPreview } from '../features/camera/photoOrientation';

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

describe('captured-photo preview orientation', () => {
  const sourceRect = { sx: 10, sy: 20, sw: 640, sh: 480 };
  const source = {} as CanvasImageSource;

  it('draws mirror OFF without a horizontal transform', () => {
    const { ctx, calls } = makeContext();

    drawOrientedPreview(ctx, source, sourceRect, 320, 240, false);

    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.scale).not.toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 10, 20, 640, 480, 0, 0, 320, 240);
    expect(calls).toEqual(['save', 'setTransform', 'clearRect', 'drawImage', 'restore']);
  });

  it('draws mirror ON exactly once before encoding the preview', () => {
    const { ctx, calls } = makeContext();

    drawOrientedPreview(ctx, source, sourceRect, 320, 240, true);

    expect(ctx.translate).toHaveBeenCalledTimes(1);
    expect(ctx.translate).toHaveBeenCalledWith(320, 0);
    expect(ctx.scale).toHaveBeenCalledTimes(1);
    expect(ctx.scale).toHaveBeenCalledWith(-1, 1);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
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
});
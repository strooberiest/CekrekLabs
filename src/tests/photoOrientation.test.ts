import { describe, expect, it, vi } from 'vitest';
import { drawCameraPreview } from '../features/camera/photoOrientation';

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

describe('fixed non-mirrored camera preview orientation', () => {
  const sourceRect = { sx: 10, sy: 20, sw: 640, sh: 480 };
  const source = {} as CanvasImageSource;

  it('draws without any horizontal transform', () => {
    const { ctx, calls } = makeContext();

    drawCameraPreview(ctx, source, sourceRect, 320, 240);

    expect(ctx.translate).not.toHaveBeenCalled();
    expect(ctx.scale).not.toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(source, 10, 20, 640, 480, 0, 0, 320, 240);
    expect(calls).toEqual(['save', 'setTransform', 'clearRect', 'drawImage', 'restore']);
  });
});
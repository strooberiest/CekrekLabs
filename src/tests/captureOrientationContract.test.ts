import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { captureFullResFromGphoto } from '../features/camera/gphotoCapture';
import { useCamera } from '../features/camera/useCamera';
import { composeFrameToCanvas } from '../features/export/compositor';
import type { CapturedPhoto } from '../types/frame';

vi.mock('../features/camera/usbCamera', () => ({
  findGrantedCamera: vi.fn(async () => null),
  shootCamera: vi.fn(),
  getShutterLeadMs: vi.fn(() => 0),
  CAMERAS: {},
}));

// An asymmetric two-subject raster: model horizontal pixel order, not just calls
// to scale(). Real capture + real shared compositor run against this tiny canvas.
type Raster = { pixels: string[]; naturalWidth?: number; naturalHeight?: number };
const raw = ['green-shirt', 'light-headscarf'];
function installRasterCanvas() {
  const encoded = new Map<string, string[]>();
  let sequence = 0;
  vi.stubGlobal('Image', class {
    naturalWidth = 2;
    naturalHeight = 1;
    pixels = [...raw];
    onload?: () => void;
    set src(value: string) {
      this.pixels = encoded.get(value) ?? (value === 'frame' ? ['FRAME-TEXT'] : [...raw]);
      queueMicrotask(() => this.onload?.());
    }
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = this as HTMLCanvasElement & Raster;
    canvas.pixels ??= [];
    let flipped = false;
    const stack: boolean[] = [];
    return {
      save: () => stack.push(flipped),
      restore: () => { flipped = stack.pop() ?? false; },
      setTransform: () => { flipped = false; },
      clearRect: () => { canvas.pixels = []; },
      translate: () => {},
      scale: (x: number) => { if (x < 0) flipped = !flipped; },
      drawImage: (source: Raster) => {
        const pixels = flipped ? [...source.pixels].reverse() : [...source.pixels];
        if (source.pixels[0] === 'FRAME-TEXT') expect(flipped).toBe(false);
        // Transparent artwork does not replace photo pixels in this fixture.
        if (pixels.length && pixels[0] !== 'FRAME-TEXT') canvas.pixels = pixels;
      },
      beginPath: () => {}, rect: () => {}, clip: () => {},
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
    const url = `data:image/png;base64,fixture-${sequence++}`;
    encoded.set(url, [...(this as HTMLCanvasElement & Raster).pixels]);
    return url;
  });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['untouched-jpeg'], { type: 'image/jpeg' }) })));
  vi.stubGlobal('URL', { createObjectURL: () => 'usb-jpeg', revokeObjectURL: vi.fn() });
  return encoded;
}

async function framedPixels(photo: CapturedPhoto, size: number) {
  const canvas = await composeFrameToCanvas({
    frame: { id: 'test', name: 'test', category: 'test', src: 'frame', width: 2, height: 1,
      slots: [{ x: 0, y: 0, width: 2, height: 1 }] },
    photos: { 0: photo }, crops: {}, filter: 'normal', bypassEffects: true,
    targetWidth: size, targetHeight: size / 2,
  });
  return (canvas as HTMLCanvasElement & Raster).pixels;
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('accepted confirmation is the left/right contract', () => {
  it('Sony USB JPEG: confirmation, slot/Review preview, HD and print keep the same subjects on the same sides', async () => {
    const encoded = installRasterCanvas();
    const shot = await captureFullResFromGphoto(2);
    expect(shot).not.toBeNull();
    expect(shot!.originalDataUrl).toBe('data:image/jpeg;base64,dW50b3VjaGVkLWpwZWc=');
    const confirmation = encoded.get(shot!.dataUrl);
    expect(confirmation).toEqual(['light-headscarf', 'green-shirt']);
    expect(shot!.dataUrlMirrored).toBe(true);
    for (const size of [720, 1200, 600]) {
      expect(await framedPixels(shot!, size)).toEqual(confirmation);
    }
    // If only the baked preview is available, do not apply that mirror again.
    expect(await framedPixels({ ...shot!, originalDataUrl: undefined }, 720)).toEqual(confirmation);
  });

  it('HDMI fallback/webcam: raw source remains unmirrored while framed output matches confirmation', async () => {
    const encoded = installRasterCanvas();
    const { result, unmount } = renderHook(() => useCamera());
    const video = document.createElement('video');
    Object.defineProperties(video, { videoWidth: { value: 2 }, videoHeight: { value: 1 }, pixels: { value: raw } });
    Object.defineProperty(result.current.videoRef, 'current', { value: video, writable: true });
    const shot = result.current.capturePhoto(2)!;
    expect(encoded.get(shot.originalDataUrl!)).toEqual(raw);
    expect(await framedPixels(shot, 720)).toEqual(encoded.get(shot.dataUrl));
    unmount();
  });

  it('uploads and old metadata keep their existing orientation; originals are not rewritten', async () => {
    installRasterCanvas();
    const upload: CapturedPhoto = { id: 'upload', source: 'upload', dataUrl: 'upload-source',
      originalDataUrl: 'upload-source', width: 2, height: 1, mirrored: false, capturedAt: 1 };
    expect(await framedPixels(upload, 720)).toEqual(raw);
    expect(await framedPixels({ ...upload, source: 'camera' }, 720)).toEqual(raw);
    expect(upload.originalDataUrl).toBe('upload-source');
  });
});

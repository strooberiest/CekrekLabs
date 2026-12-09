import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { BoothPage } from '../pages/BoothPage';
import { ReviewPage } from '../pages/ReviewPage';
import { FRAME_MANIFEST, getFrameById } from '../features/frames/manifest';
import { useSessionStore } from '../state/session';
import { useIdolStore } from '../features/idols/store/idolStore';
import {
  clampIdolOverlay,
  DEFAULT_IDOL_POSITION,
  IDOL_OPACITY_MAX,
  IDOL_OPACITY_MIN,
  IDOL_ROTATION_MAX,
  IDOL_ROTATION_MIN,
  isIdolOverlayActive,
} from '../features/idols/utils/poseAssignment';
import { composeFrameToCanvas } from '../features/export/compositor';
import type { IdolManifest, IdolMember } from '../features/idols/types/idol';
import type { CapturedPhoto } from '../types/frame';

vi.mock('../scene/SceneRoot', () => ({
  SceneRoot: () => null,
}));

// Allow tests to control camera readiness & capture cleanly (stable callbacks like real useCamera)
const mockCapturePhoto = vi.fn<
  (mirrored: boolean, cropAspect?: number) => CapturedPhoto | null
>();
const mockEnableCamera = vi.fn(async () => mockCameraState.isReady);
const mockStopCamera = vi.fn();
const mockSwitchCamera = vi.fn(async () => undefined);
const mockCameraState = {
  isReady: false,
  isLoading: false,
  error: null as string | null,
};

vi.mock('../features/camera/useCamera', () => ({
  useCamera: () => {
    const videoRef = React.useRef<HTMLVideoElement | null>(null);
    React.useEffect(() => {
      if (videoRef.current && mockCameraState.isReady) {
        Object.defineProperty(videoRef.current, 'srcObject', {
          configurable: true,
          value: {} as MediaStream,
        });
      }
    });
    return {
      videoRef,
      isReady: mockCameraState.isReady,
      isLoading: mockCameraState.isLoading,
      error: mockCameraState.error,
      devices: [],
      facingMode: 'user' as const,
      enableCamera: mockEnableCamera,
      stopCamera: mockStopCamera,
      switchCamera: mockSwitchCamera,
      capturePhoto: mockCapturePhoto,
    };
  },
}));

const MEMBER_WINTER: IdolMember = {
  id: 'winter',
  groupId: 'aespa',
  groupName: 'aespa',
  name: 'Winter',
  thumbnail: '/idols/thumbnails/aespa-winter.png',
  defaultPosition: { ...DEFAULT_IDOL_POSITION },
  tags: ['aespa', 'winter'],
  poses: [
    { id: 'pose-1', name: 'Pose 1', src: '/idols/aespa/winter/pose-1.png', width: 400, height: 600 },
    { id: 'pose-2', name: 'Pose 2', src: '/idols/aespa/winter/pose-2.png', width: 400, height: 600 },
    { id: 'pose-3', name: 'Pose 3', src: '/idols/aespa/winter/pose-3.png', width: 400, height: 600 },
  ],
};

const MEMBER_KARINA: IdolMember = {
  id: 'karina',
  groupId: 'aespa',
  groupName: 'aespa',
  name: 'Karina',
  thumbnail: '/idols/thumbnails/aespa-karina.png',
  defaultPosition: { ...DEFAULT_IDOL_POSITION },
  tags: ['aespa', 'karina'],
  poses: [
    { id: 'k-pose-1', name: 'Peace', src: '/idols/aespa/karina/pose-1.png', width: 420, height: 620 },
  ],
};

const TEST_MANIFEST: IdolManifest = {
  version: 1,
  generatedAt: '2026-12-02T00:00:00Z',
  groups: [
    {
      id: 'aespa',
      name: 'aespa',
      category: 'K-Pop',
      thumbnail: '/idols/thumbnails/aespa-winter.png',
      memberCount: 2,
      members: [MEMBER_WINTER, MEMBER_KARINA],
    },
  ],
};

function makeCapturedPhoto(idx: number): CapturedPhoto {
  return {
    id: `cam-shot-${idx}`,
    dataUrl: `data:image/jpeg;base64,VIEWPORT_${idx}`,
    originalDataUrl: `data:image/jpeg;base64,ORIGINAL_RAW_${idx}`,
    originalMimeType: 'image/jpeg',
    originalWidth: 1280,
    originalHeight: 960,
    width: 960,
    height: 720,
    mirrored: true,
    source: 'camera',
    capturedAt: Date.now(),
  };
}

const LocationEcho: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="location-path">{loc.pathname}</div>;
};

describe('Per-Slot Idol Positioning (Store, BoothPage, Capture Sequence, Review & Compositor)', () => {
  beforeEach(() => {
    vi.useRealTimers();
    mockCameraState.isReady = false;
    mockCameraState.isLoading = false;
    mockCameraState.error = null;
    let shotSeq = 1;
    mockCapturePhoto.mockImplementation(() => makeCapturedPhoto(shotSeq++));

    useSessionStore.getState().resetSession();
    useIdolStore.getState().resetIdolSession();
    useIdolStore.getState().setManifest(TEST_MANIFEST);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores independent per-slot idol config (member, pose, x, y, scale, rotation, flip, opacity, enabled) and clamps bounds', () => {
    const store = useIdolStore.getState();
    store.selectMemberAndInit(MEMBER_WINTER, 4);

    // Customize each of the 4 slots independently
    store.updateSlotOverlay(0, { x: 0.25, y: 0.45, scale: 0.85, rotation: -15, flipped: true, opacity: 0.9 });
    store.updateSlotOverlay(1, { x: 0.78, y: 0.62, scale: 1.35, rotation: 22, flipped: false, opacity: 0.75 });
    store.setSlotMember(2, MEMBER_KARINA);
    store.updateSlotOverlay(2, { x: 0.5, y: 0.5, scale: 1.1, rotation: 0, opacity: 1 });
    store.setSlotEnabled(3, false);

    const s = useIdolStore.getState().slotOverlays;
    expect(s[0]).toMatchObject({ idolId: 'winter', x: 0.25, y: 0.45, scale: 0.85, rotation: -15, flipped: true, opacity: 0.9, enabled: true });
    expect(s[1]).toMatchObject({ idolId: 'winter', x: 0.78, y: 0.62, scale: 1.35, rotation: 22, flipped: false, opacity: 0.75, enabled: true });
    expect(s[2]).toMatchObject({ idolId: 'karina', poseId: 'k-pose-1', x: 0.5, y: 0.5, scale: 1.1, enabled: true });
    expect(s[3]?.enabled).toBe(false);
    expect(isIdolOverlayActive(s[3])).toBe(false);

    // Removing idol from slot #1 must not affect slots #0, #2, #3
    store.removeSlotOverlay(1);
    const afterRemove = useIdolStore.getState().slotOverlays;
    expect(afterRemove[1]).toBeNull();
    expect(afterRemove[0]?.x).toBe(0.25);
    expect(afterRemove[2]?.idolId).toBe('karina');
    expect(afterRemove[3]?.enabled).toBe(false);

    // Explicit opt-in applySlotToAll copies slot #0 to all 4 slots only when called
    store.applySlotToAll(0, 4);
    const afterApplyAll = useIdolStore.getState().slotOverlays;
    for (let i = 0; i < 4; i++) {
      expect(afterApplyAll[i]).toMatchObject({
        idolId: 'winter',
        x: 0.25,
        y: 0.45,
        scale: 0.85,
        rotation: -15,
        flipped: true,
        opacity: 0.9,
        enabled: true,
      });
    }

    // Clamp checks for rotation & opacity
    const clamped = clampIdolOverlay({
      idolId: 'winter',
      groupId: 'aespa',
      poseId: 'pose-1',
      poseName: 'Pose 1',
      poseSrc: '/idols/aespa/winter/pose-1.png',
      x: 0.5,
      y: 0.5,
      scale: 1,
      flipped: false,
      rotation: 540,
      opacity: 0.01,
    });
    expect(clamped.rotation).toBeLessThanOrEqual(IDOL_ROTATION_MAX);
    expect(clamped.rotation).toBeGreaterThanOrEqual(IDOL_ROTATION_MIN);
    expect(clamped.opacity).toBe(IDOL_OPACITY_MIN);
    expect(clampIdolOverlay({ ...clamped, opacity: 2.5 }).opacity).toBe(IDOL_OPACITY_MAX);
  });

  it.each([
    { slotCount: 3, label: '3-slot frame' },
    { slotCount: 4, label: '4-slot frame' },
    { slotCount: 5, label: '5-slot frame' },
    { slotCount: 8, label: '8-slot frame' },
  ])('renders dynamic clickable preview slots for $label and switches editing slot without starting capture', ({ slotCount }) => {
    const frame = FRAME_MANIFEST.find((f) => f.slots.length === slotCount);
    expect(frame).toBeDefined();
    useSessionStore.getState().selectFrame(frame!.id);
    useIdolStore.getState().selectMemberAndInit(MEMBER_WINTER, slotCount);

    render(
      <MemoryRouter initialEntries={['/booth']}>
        <BoothPage />
      </MemoryRouter>,
    );

    // Every dynamic slot must be clickable
    for (let i = 0; i < slotCount; i++) {
      expect(screen.getByTestId(`preview-slot-${i}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId(`preview-slot-${slotCount}`)).toBeNull();

    // Click last slot -> updates editing indicator & framing guide WITHOUT starting countdown
    const lastIdx = slotCount - 1;
    fireEvent.click(screen.getByTestId(`preview-slot-${lastIdx}`));

    expect(screen.getByTestId('editing-slot-indicator').textContent).toContain(
      `Mengatur Idol — Foto ${slotCount} dari ${slotCount}`,
    );
    expect(screen.getByTestId('slot-framing-guide').getAttribute('data-slot-index')).toBe(
      String(lastIdx),
    );
    expect(useSessionStore.getState().countdownValue).toBeNull();
    expect(Object.keys(useSessionStore.getState().photos)).toHaveLength(0);
  });

  it('preserves independent per-slot idol position/scale/rotation when switching slots and deselects on empty camera click', () => {
    const frame = FRAME_MANIFEST.find((f) => f.slots.length === 4)!;
    useSessionStore.getState().selectFrame(frame.id);
    useIdolStore.getState().selectMemberAndInit(MEMBER_WINTER, 4);

    render(
      <MemoryRouter initialEntries={['/booth']}>
        <BoothPage />
      </MemoryRouter>,
    );

    // Open Foto Bareng Idol panel
    fireEvent.click(screen.getByRole('button', { name: /foto bareng idol/i }));

    // Edit Slot #1 (Zoom 140%, Rotation 18°)
    fireEvent.change(screen.getByLabelText('Persentase Zoom Idol'), { target: { value: '140' } });
    fireEvent.change(screen.getByLabelText('Sudut rotasi Idol'), { target: { value: '18' } });

    // Switch to Slot #2 via Live Frame Preview -> verify Slot #2 still has default Zoom 100% & Rotation 0°
    fireEvent.click(screen.getByTestId('preview-slot-1'));
    expect(screen.getByTestId('editing-slot-indicator').textContent).toContain(
      'Mengatur Idol — Foto 2 dari 4',
    );
    expect((screen.getByLabelText('Persentase Zoom Idol') as HTMLInputElement).value).toBe('100');
    expect((screen.getByLabelText('Sudut rotasi Idol') as HTMLInputElement).value).toBe('0');

    // Edit Slot #2 independently (Zoom 75%, Rotation -25°)
    fireEvent.change(screen.getByLabelText('Persentase Zoom Idol'), { target: { value: '75' } });
    fireEvent.change(screen.getByLabelText('Sudut rotasi Idol'), { target: { value: '-25' } });

    // Switch back to Slot #1 -> all Slot #1 settings must remain preserved
    fireEvent.click(screen.getByTestId('preview-slot-0'));
    expect((screen.getByLabelText('Persentase Zoom Idol') as HTMLInputElement).value).toBe('140');
    expect((screen.getByLabelText('Sudut rotasi Idol') as HTMLInputElement).value).toBe('18');
    expect(useIdolStore.getState().slotOverlays[1]?.scale).toBe(0.75);
    expect(useIdolStore.getState().slotOverlays[1]?.rotation).toBe(-25);

    // Idol hitbox is selected when clicking a slot with an idol -> clicking empty camera stage deselects it
    expect(screen.getByTestId('live-idol-hitbox').getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('idol-rotate-handle')).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByTestId('camera-stage'));
    expect(screen.getByTestId('live-idol-hitbox').getAttribute('data-selected')).toBe('false');
    expect(screen.queryByTestId('idol-rotate-handle')).toBeNull();
  });

  it('always starts automatic capture at Foto #1 even when user last edited Foto #4, hides editing UI during capture, blocks slot switching, and keeps original captures + idol config into /review', () => {
    vi.useFakeTimers();
    mockCameraState.isReady = true;

    const frame = FRAME_MANIFEST.find((f) => f.slots.length === 4)!;
    useSessionStore.getState().selectFrame(frame.id);
    useSessionStore.getState().setTimerSeconds(3);
    useIdolStore.getState().selectMemberAndInit(MEMBER_WINTER, 4);
    useIdolStore.getState().updateSlotOverlay(0, { x: 0.22, scale: 0.9, rotation: -10 });
    useIdolStore.getState().updateSlotOverlay(1, { x: 0.8, scale: 1.2, rotation: 15 });
    useIdolStore.getState().updateSlotOverlay(2, { x: 0.5, scale: 1.0, rotation: 0 });
    useIdolStore.getState().updateSlotOverlay(3, { x: 0.65, scale: 1.4, rotation: 30 });

    render(
      <MemoryRouter initialEntries={['/booth']}>
        <LocationEcho />
        <Routes>
          <Route path="/booth" element={<BoothPage />} />
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // User clicks Foto #4 last before pressing shutter
    fireEvent.click(screen.getByTestId('preview-slot-3'));
    expect(screen.getByTestId('editing-slot-indicator').textContent).toContain(
      'Mengatur Idol — Foto 4 dari 4',
    );
    expect(screen.getByTestId('slot-framing-guide').getAttribute('data-slot-index')).toBe('3');

    // Press red Shutter button -> MUST jump immediately to Foto #1 (slot index 0)!
    fireEvent.click(screen.getByRole('button', { name: /mulai sesi foto otomatis/i }));

    expect(screen.getByTestId('slot-framing-guide').getAttribute('data-slot-index')).toBe('0');
    // Editing indicator, bounding box, resize handles, rotation handle MUST be hidden during countdown/capture
    expect(screen.queryByTestId('editing-slot-indicator')).toBeNull();
    expect(screen.queryByTestId('live-idol-hitbox')).toBeNull();
    expect(screen.queryByTestId('idol-rotate-handle')).toBeNull();
    expect(screen.queryByTestId('idol-resize-nw')).toBeNull();
    // Manual slot switching buttons are disabled/removed during capture sequence
    expect(screen.queryByTestId('preview-slot-2')).toBeNull();

    // Advance through all 4 slots with per-shot confirmation (GUNAKAN FOTO)
    for (let slot = 0; slot < 4; slot++) {
      if (slot > 0) {
        fireEvent.click(screen.getByRole('button', { name: /mulai sesi foto/i }));
      }
      expect(screen.getByTestId('slot-framing-guide').getAttribute('data-slot-index')).toBe(
        String(slot),
      );
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      // After countdown, confirmation preview appears — click GUNAKAN FOTO to commit to slot
      expect(screen.getByTestId('shot-confirmation-overlay')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('confirm-accept-btn'));

      expect(useSessionStore.getState().photos[slot]).toBeDefined();
      expect(useSessionStore.getState().photos[slot]?.originalDataUrl).toBe(
        `data:image/jpeg;base64,ORIGINAL_RAW_${slot + 1}`,
      );
    }

    expect(screen.getByTestId('location-path').textContent).toBe('/review');

    // Verify all 4 per-slot idol configurations AND untouched original captures survive intact into /review
    const overlays = useIdolStore.getState().slotOverlays;
    expect(overlays[0]).toMatchObject({ x: 0.22, scale: 0.9, rotation: -10 });
    expect(overlays[1]).toMatchObject({ x: 0.8, scale: 1.2, rotation: 15 });
    expect(overlays[2]).toMatchObject({ x: 0.5, scale: 1.0, rotation: 0 });
    expect(overlays[3]).toMatchObject({ x: 0.65, scale: 1.4, rotation: 30 });
    for (let i = 0; i < 4; i++) {
      expect(useSessionStore.getState().photos[i]?.originalDataUrl).toBe(
        `data:image/jpeg;base64,ORIGINAL_RAW_${i + 1}`,
      );
    }
  });

  it('composites per-slot rotation, opacity, flip, and skips disabled idol slots consistently in composeFrameToCanvas', async () => {
    const frame = getFrameById('minions-blue') ?? FRAME_MANIFEST[0];

    const calls: { op: string; args: unknown[] }[] = [];
    const mockCtx = {
      globalAlpha: 1,
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn((...args) => calls.push({ op: 'translate', args })),
      rotate: vi.fn((...args) => calls.push({ op: 'rotate', args })),
      scale: vi.fn((...args) => calls.push({ op: 'scale', args })),
      drawImage: vi.fn((...args) => calls.push({ op: 'drawImage', args })),
      beginPath: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      clip: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(16) })),
      putImageData: vi.fn(),
    };

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origImage = globalThis.Image;

    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => mockCtx as unknown as CanvasRenderingContext2D,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    class MockImage {
      naturalWidth = 400;
      naturalHeight = 600;
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      set src(val: string) {
        this._src = val;
        queueMicrotask(() => this.onload?.());
      }
      get src() {
        return this._src;
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    try {
      await composeFrameToCanvas({
        frame,
        photos: {},
        crops: {},
        filter: 'normal',
        bypassEffects: true,
        idolOverlays: {
          0: {
            idolId: 'winter',
            groupId: 'aespa',
            poseId: 'pose-1',
            poseName: 'Pose 1',
            poseSrc: '/idols/aespa/winter/pose-1.png',
            x: 0.3,
            y: 0.6,
            scale: 1.1,
            rotation: 45,
            flipped: true,
            opacity: 0.65,
            enabled: true,
          },
          1: {
            idolId: 'winter',
            groupId: 'aespa',
            poseId: 'pose-2',
            poseName: 'Pose 2',
            poseSrc: '/idols/aespa/winter/pose-2.png',
            x: 0.7,
            y: 0.5,
            scale: 0.9,
            rotation: -20,
            flipped: false,
            opacity: 1,
            enabled: false, // disabled slot must NOT be drawn
          },
        },
      });

      // Slot 0 rotated by 45 degrees and flipped
      const rotateCall = calls.find((c) => c.op === 'rotate');
      expect(rotateCall).toBeDefined();
      expect(rotateCall?.args[0]).toBeCloseTo((45 * Math.PI) / 180, 5);
      expect(calls.some((c) => c.op === 'scale' && c.args[0] === -1 && c.args[1] === 1)).toBe(true);

      // Only slot 0 idol PNG was loaded/drawn (slot 1 had enabled: false)
      const drawnIdolSrcs = calls
        .filter((c) => c.op === 'drawImage' && (c.args[0] as { src?: string })?.src?.includes('/idols/'))
        .map((c) => (c.args[0] as { src?: string }).src);
      expect(drawnIdolSrcs).toEqual(['/idols/aespa/winter/pose-1.png']);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      globalThis.Image = origImage;
    }
  });
});

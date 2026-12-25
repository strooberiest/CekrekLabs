import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  computeFramedVideoDimensions,
  sampleSlotFrameIndex,
} from '../features/livePhoto/videoMath';
import {
  PREFERRED_VIDEO_MIME_TYPES,
  extractSlotSegmentFromRecording,
} from '../features/livePhoto/useLivePhotoRecorder';
import { hasAnyLivePhotoMotion } from '../features/livePhoto/liveVideoJobManager';
import type { FullSessionLiveRecording, SlotLivePhoto } from '../features/livePhoto/types';
import { BoothPage } from '../pages/BoothPage';
import { ReviewPage } from '../pages/ReviewPage';
import { SessionCompletePage } from '../pages/SessionCompletePage';
import { FRAME_MANIFEST } from '../features/frames/manifest';
import { useSessionStore } from '../state/session';
import { useIdolStore } from '../features/idols/store/idolStore';
import type { CapturedPhoto } from '../types/frame';

vi.mock('../scene/SceneRoot', () => ({
  SceneRoot: () => null,
}));

const mockCapturePhoto = vi.fn<
  (mirrored: boolean, cropAspect?: number) => CapturedPhoto | null
>();
const mockEnableCamera = vi.fn(async () => true);
const mockStopCamera = vi.fn();
const mockSwitchCamera = vi.fn(async () => undefined);
const mockVideoDims = { width: 0, height: 0, ready: true };

vi.mock('../features/camera/useCamera', () => ({
  useCamera: () => {
    const videoRef = React.useRef<HTMLVideoElement | null>(null);
    const streamRef = React.useRef<MediaStream | null>(null);
    React.useEffect(() => {
      if (videoRef.current && mockVideoDims.ready) {
        Object.defineProperty(videoRef.current, 'srcObject', {
          configurable: true,
          value: {} as MediaStream,
        });
        Object.defineProperty(videoRef.current, 'videoWidth', {
          configurable: true,
          value: mockVideoDims.width,
        });
        Object.defineProperty(videoRef.current, 'videoHeight', {
          configurable: true,
          value: mockVideoDims.height,
        });
      }
    });
    return {
      videoRef,
      streamRef,
      cameraSettings: null,
      getLiveFpsSnapshot: () => ({
        requestedFps: 30,
        settingsFps: 30,
        measuredFps: 30,
        sampleCount: 30,
      }),
      isReady: mockVideoDims.ready,
      isLoading: false,
      error: null,
      devices: [],
      facingMode: 'user' as const,
      enableCamera: mockEnableCamera,
      stopCamera: mockStopCamera,
      switchCamera: mockSwitchCamera,
      capturePhoto: mockCapturePhoto,
    };
  },
}));

function makePhoto(idx: number): CapturedPhoto {
  return {
    id: `cam-${idx}`,
    dataUrl: `data:image/jpeg;base64,SHOT_${idx}`,
    originalDataUrl: `data:image/jpeg;base64,RAW_ORIG_${idx}`,
    originalMimeType: 'image/jpeg',
    originalWidth: 1280,
    originalHeight: 720,
    width: 1280,
    height: 720,
    mirrored: true,
    source: 'camera',
    capturedAt: 1_700_000_000_000 + idx * 5000,
  };
}

function makeVideoLiveClip(slotId: number, tag = 'V1'): SlotLivePhoto {
  return {
    slotId,
    photoId: `cam-${slotId}`,
    frames: [],
    videoUrl: `blob:http://localhost/live-${tag}-slot-${slotId}.webm`,
    startTimeMs: slotId * 5500,
    endTimeMs: slotId * 5500 + 3000,
    fps: 30,
    durationMs: 3000,
    capturedAt: 1_700_000_000_000 + slotId * 5500,
    mirrored: true,
    idolConfig: null,
    width: 1280,
    height: 720,
  };
}

describe('HD MP4 Live Photo Pipeline', () => {
  beforeEach(() => {
    vi.useRealTimers();
    mockVideoDims.width = 0;
    mockVideoDims.height = 0;
    mockVideoDims.ready = true;
    let seq = 1;
    mockCapturePhoto.mockImplementation(() => makePhoto(seq++));
    useSessionStore.getState().resetSession();
    useIdolStore.getState().resetIdolSession();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes H.264 even framed MP4 dimensions preserving exact native frame aspect ratio with zero stretching or upscaling', () => {
    // 1:3 classic strips (591x1772 -> 590x1772, 600x1800 -> 600x1800)
    expect(computeFramedVideoDimensions(591, 1772)).toEqual({ width: 590, height: 1772 });
    expect(computeFramedVideoDimensions(600, 1800)).toEqual({ width: 600, height: 1800 });

    // 2:3 frame (1200x1800) preserves exact 2:3 ratio & even dims
    const d23 = computeFramedVideoDimensions(1200, 1800);
    expect(Math.abs(d23.width / d23.height - 2 / 3)).toBeLessThan(0.01);
    expect(d23.width % 2).toBe(0);
    expect(d23.height % 2).toBe(0);

    // 4:3 frame (1600x1200) preserves exact 4:3 ratio
    const d43 = computeFramedVideoDimensions(1600, 1200);
    expect(Math.abs(d43.width / d43.height - 4 / 3)).toBeLessThan(0.01);

    // 1:1 square frame (1080x1080) preserves 1:1 ratio
    const d11 = computeFramedVideoDimensions(1080, 1080);
    expect(d11.width).toBe(d11.height);

    // Timeline mapping helper covers first and last frame smoothly
    expect(sampleSlotFrameIndex(90, 0, 90)).toBe(0);
    expect(sampleSlotFrameIndex(90, 89, 90)).toBe(89);
  });

  it('extracts strictly non-overlapping per-slot MP4 segments from a continuous full-session MediaRecorder recording', () => {
    const videoRecording: FullSessionLiveRecording = {
      sessionId: 'bp-video-rec-1',
      frames: [],
      videoBlob: new Blob([new Uint8Array(128)], { type: 'video/webm' }),
      videoUrl: 'blob:http://localhost/session-720p.webm',
      videoMimeType: 'video/webm;codecs=vp9',
      fps: 30,
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_018_500,
      durationMs: 18_500,
      mirrored: true,
      width: 1280,
      height: 720,
      shotElapsedMs: { 0: 5000, 1: 11000, 2: 17000 },
      shotTimestamps: {
        0: 1_700_000_005_000,
        1: 1_700_000_011_000,
        2: 1_700_000_017_000,
      },
    };

    const clip0 = extractSlotSegmentFromRecording({
      recording: videoRecording,
      slotId: 0,
      photoId: 'p0',
      mirrored: true,
      idolConfig: null,
    });
    const clip1 = extractSlotSegmentFromRecording({
      recording: videoRecording,
      slotId: 1,
      photoId: 'p1',
      mirrored: true,
      idolConfig: null,
    });
    const clip2 = extractSlotSegmentFromRecording({
      recording: videoRecording,
      slotId: 2,
      photoId: 'p2',
      mirrored: true,
      idolConfig: null,
    });

    expect(clip0?.videoUrl).toBe(videoRecording.videoUrl);
    expect(clip0?.fps).toBe(30);
    expect(clip0!.endTimeMs!).toBeLessThanOrEqual(clip1!.startTimeMs!);
    expect(clip1!.endTimeMs!).toBeLessThanOrEqual(clip2!.startTimeMs!);
    expect(hasAnyLivePhotoMotion({ 0: clip0!, 1: clip1!, 2: clip2! }, 3)).toBe(true);
  });

  it('maintains independent per-slot Live Photo video segments across 3, 4, and 8 slots, supports retake, slot swap, and frame switch without altering originalDataUrl', () => {
    const frame3 = FRAME_MANIFEST.find((f) => f.slots.length === 3)!;
    const frame4 = FRAME_MANIFEST.find((f) => f.slots.length === 4)!;
    const frame4Alt = FRAME_MANIFEST.find((f) => f.slots.length === 4 && f.id !== frame4.id)!;
    const frame8 = FRAME_MANIFEST.find((f) => f.slots.length === 8)!;

    for (const f of [frame3, frame4, frame8]) {
      const store = useSessionStore.getState();
      store.selectFrame(f.id);
      for (let i = 0; i < f.slots.length; i++) {
        store.setPhotoForSlot(i, makePhoto(i));
        store.setLivePhotoForSlot(i, makeVideoLiveClip(i, 'INIT'));
      }
      expect(Object.keys(useSessionStore.getState().livePhotos)).toHaveLength(f.slots.length);
      expect(hasAnyLivePhotoMotion(useSessionStore.getState().livePhotos, f.slots.length)).toBe(true);
    }

    const store = useSessionStore.getState();
    store.selectFrame(frame4.id);
    for (let i = 0; i < 4; i++) {
      store.setPhotoForSlot(i, makePhoto(i));
      store.setLivePhotoForSlot(i, makeVideoLiveClip(i, 'V1'));
    }

    // Retake slot #2 ONLY -> slots 0, 1, 3 stay intact
    store.setPhotoForSlot(2, makePhoto(99));
    store.setLivePhotoForSlot(2, makeVideoLiveClip(2, 'RETAKE'));
    const afterRetake = useSessionStore.getState();
    expect(afterRetake.livePhotos[2].videoUrl).toContain('RETAKE');
    expect(afterRetake.livePhotos[0].videoUrl).toContain('V1');
    expect(afterRetake.livePhotos[1].videoUrl).toContain('V1');
    expect(afterRetake.livePhotos[3].videoUrl).toContain('V1');

    // Swap slot #0 and slot #2 -> Live Photo video segments follow their swapped photos
    store.swapPhotoSlots(0, 2);
    const afterSwap = useSessionStore.getState();
    expect(afterSwap.livePhotos[0].videoUrl).toContain('RETAKE');
    expect(afterSwap.livePhotos[0].slotId).toBe(0);
    expect(afterSwap.livePhotos[2].videoUrl).toContain('V1');
    expect(afterSwap.livePhotos[2].slotId).toBe(2);

    // Switch to another compatible 4-slot frame -> Live Photos & untouched originals preserved
    expect(store.switchCompatibleFrame(frame4Alt.id)).toBe(true);
    const afterSwitch = useSessionStore.getState();
    expect(afterSwitch.selectedFrameId).toBe(frame4Alt.id);
    expect(Object.keys(afterSwitch.livePhotos)).toHaveLength(4);
    expect(afterSwitch.photos[2].originalDataUrl).toBe('data:image/jpeg;base64,RAW_ORIG_0');
  });

  it('shows single non-overlapping 5-4-3-2-1 LEGO yellow countdown centered in camera, supports Pause/Resume/Stop, hides toolbar toggles, and keeps subtle pre-session notice', () => {
    vi.useFakeTimers();
    const frame4 = FRAME_MANIFEST.find((f) => f.slots.length === 4)!;
    useSessionStore.getState().selectFrame(frame4.id);

    render(
      <MemoryRouter initialEntries={['/booth']}>
        <BoothPage />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('live-photo-toggle')).toBeNull();
    expect(screen.queryByTestId('live-photo-opt-out')).toBeNull();
    expect(screen.queryByRole('button', { name: /timer/i })).toBeNull();
    expect(screen.getByTestId('live-photo-consent-notice')).toBeInTheDocument();
    expect(useSessionStore.getState().timerSeconds).toBe(5);
    expect(useSessionStore.getState().livePhotoEnabled).toBe(true);

    // Hardware-accelerated H.264 & lightweight VP8 must always be prioritized ahead of CPU-heavy software VP9
    const h264Idx = PREFERRED_VIDEO_MIME_TYPES.findIndex((m) => m.includes('avc1'));
    const vp8Idx = PREFERRED_VIDEO_MIME_TYPES.findIndex((m) => m.includes('vp8'));
    const vp9Idx = PREFERRED_VIDEO_MIME_TYPES.findIndex((m) => m.includes('vp9'));
    expect(h264Idx).toBeGreaterThanOrEqual(0);
    expect(h264Idx).toBeLessThan(vp8Idx);
    expect(vp8Idx).toBeLessThan(vp9Idx);

    fireEvent.click(screen.getByRole('button', { name: /mulai sesi foto otomatis/i }));
    for (const expectedDigit of ['5', '4', '3', '2', '1']) {
      const nodes = screen.getAllByTestId('camera-countdown-number');
      expect(nodes).toHaveLength(1);
      expect(nodes[0].textContent).toBe(expectedDigit);
      expect(nodes[0].style.color).toBe('rgb(255, 204, 19)');
      expect(nodes[0].style.webkitTextStroke).toBe('');
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }

    // Shot #1 finishes -> displays per-shot confirmation preview (never auto-advances!)
    expect(screen.queryByTestId('camera-countdown-number')).toBeNull();
    expect(screen.getByTestId('shot-confirmation-overlay')).toBeInTheDocument();
    expect(useSessionStore.getState().captureHistory).toHaveLength(1);

    // Click FOTO ULANG (red brick) -> marks capture rejected, stays on slot 0, restarts 5s countdown
    fireEvent.click(screen.getByTestId('confirm-retake-btn'));
    expect(screen.getByTestId('camera-countdown-number').textContent).toBe('5');
    expect(useSessionStore.getState().captureHistory[0].status).toBe('rejected');

    fireEvent.click(screen.getByRole('button', { name: /jeda sesi foto/i }));
    expect(screen.queryByTestId('camera-countdown-number')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /lanjutkan sesi foto/i }));
    expect(screen.getByTestId('camera-countdown-number').textContent).toBe('5');

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: /batalkan sesi foto/i }));
    expect(screen.queryByTestId('camera-countdown-number')).toBeNull();
    expect(Object.keys(useSessionStore.getState().photos)).toHaveLength(0);
    // Original rejected capture MUST still be preserved in captureHistory!
    expect(useSessionStore.getState().captureHistory).toHaveLength(1);
  });

  it('renders compact Play/Pause Live Photo video control in /review preview card with still photo as default', () => {
    const frame3 = FRAME_MANIFEST.find((f) => f.slots.length === 3)!;
    const store = useSessionStore.getState();
    store.selectFrame(frame3.id);
    for (let i = 0; i < 3; i++) {
      store.setPhotoForSlot(i, makePhoto(i));
      store.setLivePhotoForSlot(i, makeVideoLiveClip(i, 'REV'));
    }

    render(
      <MemoryRouter initialEntries={['/review']}>
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const playBtn = screen.getByTestId('review-live-play-toggle');
    expect(playBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('live-photo-preview-canvas')).toBeNull();

    fireEvent.click(playBtn);
    expect(playBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('live-photo-preview-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('live-preview-active-badge')).toBeInTheDocument();

    fireEvent.click(playBtn);
    expect(playBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('live-photo-preview-canvas')).toBeNull();
  });

  it('locks Return Home while Live Photo MP4 is still processing so session reset cannot cancel it', async () => {
    const store = useSessionStore.getState();
    store.selectFrame('blue-basic');
    useSessionStore.setState({
      sessionToken: 'tok-live-mp4-encoding-01',
      exportBlob: new Blob(['png'], { type: 'image/png' }),
      exportObjectUrl: 'blob:http://localhost/test-strip-encoding',
    });
    store.setLiveVideoJob({ status: 'encoding', progress: 20, error: null });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          session: {
            sessionId: useSessionStore.getState().sessionId,
            frameName: 'Blue Basic',
            createdAt: Date.now(),
            customerClosed: false,
            printJob: useSessionStore.getState().printJob,
            gifStatus: 'ready',
            liveVideoJob: { status: 'encoding', progress: 20, error: null },
            gallery: {
              galleryToken: 'EncodingToken1234567890ABCDEFGHIJKLMN',
              sessionCode: 'CL-261225-LIVE',
              createdAt: Date.now(),
              completedAt: Date.now(),
              expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
              uploadStatus: 'ready',
              galleryStatus: 'active',
              publicHostConfigured: true,
              publicUrl: 'https://gallery.cekreklabs.id/gallery/EncodingToken1234567890ABCDEFGHIJKLMN',
              localPath: '/gallery/EncodingToken1234567890ABCDEFGHIJKLMN',
              assetCount: 5,
            },
          },
        }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/complete']}>
        <Routes>
          <Route path="/complete" element={<SessionCompletePage />} />
          <Route path="/" element={<div data-testid="reached-home">Home</div>} />
        </Routes>
      </MemoryRouter>,
    );

    const finishButton = await screen.findByTestId('complete-return-home-btn');
    expect(finishButton).toBeDisabled();
    expect(finishButton).toHaveTextContent(/tunggu live photo selesai/i);
    fireEvent.click(finishButton);
    expect(screen.queryByTestId('reached-home')).not.toBeInTheDocument();
    expect(useSessionStore.getState().liveVideoJob.status).toBe('encoding');
  });

  it('keeps SessionCompletePage QR gallery working cleanly when Live Photo MP4 processing fails on /complete', async () => {
    const store = useSessionStore.getState();
    store.selectFrame('blue-basic');
    useSessionStore.setState({
      sessionToken: 'tok-live-mp4-fallback-01',
      exportBlob: new Blob(['png'], { type: 'image/png' }),
      exportObjectUrl: 'blob:http://localhost/test-strip-fallback',
    });
    store.setLiveVideoJob({
      status: 'error',
      error: 'FFmpeg unavailable',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          session: {
            sessionId: useSessionStore.getState().sessionId,
            frameName: 'Blue Basic',
            createdAt: Date.now(),
            customerClosed: false,
            printJob: useSessionStore.getState().printJob,
            gifStatus: 'ready',
            gallery: {
              galleryToken: 'FallbackToken1234567890ABCDEFGHIJKLMN',
              sessionCode: 'CL-261208-FALL',
              createdAt: Date.now(),
              completedAt: Date.now(),
              expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
              uploadStatus: 'ready',
              galleryStatus: 'active',
              publicHostConfigured: true,
              publicUrl: 'https://gallery.cekreklabs.id/gallery/FallbackToken1234567890ABCDEFGHIJKLMN',
              localPath: '/gallery/FallbackToken1234567890ABCDEFGHIJKLMN',
              assetCount: 5,
            },
          },
        }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/complete']}>
        <Routes>
          <Route path="/complete" element={<SessionCompletePage />} />
          <Route path="/" element={<div data-testid="reached-home">Home</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('FOTOMU SUDAH SIAP!')).toBeInTheDocument();
    expect(await screen.findByTestId('gallery-ready-badge')).toHaveTextContent(/5 File Tersedia/i);
  });
});

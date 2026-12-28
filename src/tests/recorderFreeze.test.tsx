import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FROZEN_ENCODER_COOLDOWN_MS,
  selectSupportedVideoMimeType,
  useLivePhotoRecorder,
} from '../features/livePhoto/useLivePhotoRecorder';

let onFrame: (now: number) => void;
let stops: number;

class FakeRecorder {
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType: string;
  constructor(_: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? '';
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    stops += 1;
  }
}

beforeEach(() => {
  stops = 0;
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance', 'Date'] });
  const before = performance.now();
  vi.advanceTimersByTime(50);
  expect(performance.now() - before).toBe(50);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('MediaStream', class {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function record() {
  const video = {
    srcObject: {},
    play: vi.fn(() => Promise.resolve()),
    requestVideoFrameCallback: (cb: typeof onFrame) => {
      onFrame = cb;
      return 1;
    },
    cancelVideoFrameCallback: vi.fn(),
  };
  const track = { readyState: 'live', getSettings: () => ({ width: 1920, height: 1080 }) };
  const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;
  const ref = { current: video as unknown as HTMLVideoElement };
  const { result } = renderHook(() => useLivePhotoRecorder(ref));
  let started = false;
  act(() => {
    started = result.current.startSessionRecording({ sessionId: 's', stream, mirrored: false });
  });
  return { started, video, result };
}

const pass = (ms: number, pictures: boolean) =>
  act(() => {
    for (let t = 0; t < ms; t += 50) {
      vi.advanceTimersByTime(50);
      if (pictures) onFrame(performance.now());
    }
  });

describe('a recorder that freezes the preview', () => {
  it('does not let the legacy permanent encoder blacklist disable Live Photo forever', () => {
    localStorage.setItem('cekreklabs-frozen-encoders', JSON.stringify(['h264', 'other']));

    expect(record().started).toBe(true);
  });

  it('keeps recording while pictures arrive, also when they stop after the watch', () => {
    const { result, video } = record();
    pass(3500, true);
    pass(3000, false);
    expect(result.current.isRecording).toBe(true);
    expect(video.play).not.toHaveBeenCalled();
    expect(selectSupportedVideoMimeType()).toContain('avc1');
  });

  it('ignores a hidden tab, where no pictures are drawn', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const { result } = record();
    pass(2500, false);
    expect(result.current.isRecording).toBe(true);
  });

  it('temporarily falls back to another encoder when the first one freezes', () => {
    const first = record();
    pass(300, true);
    pass(1500, false);
    expect(first.result.current.isRecording).toBe(false);
    expect(stops).toBe(1);
    expect(first.video.play).toHaveBeenCalledOnce();
    expect(selectSupportedVideoMimeType()).toBe('video/webm;codecs=vp8');

    expect(record().started).toBe(true);
    pass(1500, false);
    expect(record().started).toBe(false);

    vi.setSystemTime(Date.now() + FROZEN_ENCODER_COOLDOWN_MS + 1);
    expect(record().started).toBe(true);
  });
});

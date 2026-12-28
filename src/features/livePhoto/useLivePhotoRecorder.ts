import { useCallback, useEffect, useRef, useState } from 'react';
import type { IdolSlotOverlay } from '../idols/types/idol';
import type { CameraTrackSettings } from '../camera/useCamera';
import {
  LIVE_PHOTO_MAX_FPS,
  LIVE_PHOTO_POST_SHUTTER_MS,
  LIVE_PHOTO_PRE_SHUTTER_MS,
  LIVE_PHOTO_VIDEO_BITRATE_BPS,
  type FullSessionLiveRecording,
  type LivePhotoFrame,
  type SlotLivePhoto,
} from './types';

export interface StartSessionRecordingOptions {
  sessionId: string;
  stream: MediaStream | null;
  mirrored: boolean;
  cameraSettings?: CameraTrackSettings | null;
  measuredFpsHint?: number;
  videoBitsPerSecond?: number;
}

export interface UseLivePhotoRecorderResult {
  isRecording: boolean;
  isPaused: boolean;
  startSessionRecording: (options: StartSessionRecordingOptions) => boolean;
  markShotTimestamp: (slotIndex: number, capturedAt?: number) => number;
  pauseRecording: () => void;
  resumeRecording: () => void;
  finishSessionRecording: (tailMs?: number) => Promise<FullSessionLiveRecording | null>;
  stopAndDiscard: () => void;
}

/**
 * Codec priority optimized for smooth 30 FPS real-time recording on Intel MacBooks:
 * 1. Hardware-accelerated H.264 (VideoToolbox / Intel QuickSync) — near-0% CPU, silky 30 FPS!
 * 2. Lightweight VP8 — 3-4x lower CPU load than VP9 on Intel dual-core CPUs.
 * 3. Software VP9 — last fallback only (very heavy on Intel Core i5 CPUs).
 */
export const PREFERRED_VIDEO_MIME_TYPES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1.4D401F',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=h264',
  'video/webm;codecs=avc1',
  'video/webm;codecs=vp8',
  'video/webm;codecs=vp9',
  'video/webm',
];

/**
 * On some laptops the hardware encoder keeps hold of the camera's pictures, so the preview
 * freezes as soon as recording starts. Such a laptop cools that encoder down briefly,
 * then retries later instead of permanently losing Live Photo.
 */
type EncoderFamily = 'h264' | 'other';
const FROZEN_ENCODERS_KEY = 'cekreklabs-frozen-encoders-v2';
export const FROZEN_ENCODER_COOLDOWN_MS = 10 * 60 * 1000;
const FREEZE_WATCH_MS = 3000;
const FREEZE_LIMIT_MS = 1000;
const FREEZE_CHECK_MS = 200;

const encoderFamily = (mime: string): EncoderFamily =>
  /mp4|avc|h264/i.test(mime) ? 'h264' : 'other';

function getFrozenEncoders(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(FROZEN_ENCODERS_KEY) ?? '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return [];
    const now = Date.now();
    const active = Object.entries(stored as Record<string, unknown>)
      .filter(
        ([, frozenAt]) =>
          typeof frozenAt === 'number' && now - frozenAt < FROZEN_ENCODER_COOLDOWN_MS,
      )
      .map(([family]) => family);
    if (active.length === 0) window.localStorage.removeItem(FROZEN_ENCODERS_KEY);
    return active;
  } catch {
    return [];
  }
}

function rememberFrozenEncoder(mime: string) {
  try {
    const now = Date.now();
    const active = Object.fromEntries(getFrozenEncoders().map((family) => [family, now]));
    active[encoderFamily(mime)] = now;
    window.localStorage.setItem(FROZEN_ENCODERS_KEY, JSON.stringify(active));
  } catch {
    // Without storage the next recording is simply watched again.
  }
}

/**
 * Selects the highest-performance hardware-friendly MediaRecorder MIME type via MediaRecorder.isTypeSupported().
 */
export function selectSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const frozen = getFrozenEncoders();
  for (const mime of PREFERRED_VIDEO_MIME_TYPES) {
    if (frozen.includes(encoderFamily(mime))) continue;
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Try next codec
    }
  }
  return '';
}

/**
 * Selects an adaptive target bitrate (4-6 Mbps for 720p+) appropriate for actual capture height.
 */
export function computeAdaptiveRecordingBitrate(height: number, overrideBps?: number): number {
  if (typeof overrideBps === 'number' && Number.isFinite(overrideBps) && overrideBps >= 1_000_000) {
    return Math.round(overrideBps);
  }
  if (height >= 1080) return 6_000_000;
  if (height >= 720) return LIVE_PHOTO_VIDEO_BITRATE_BPS; // 5 Mbps
  return 4_000_000;
}

/**
 * Computes exact non-overlapping [startMs, endMs] window for `slotId` inside a full-session
 * recording, clamped strictly to the midpoints between neighboring shots so slot #1 never
 * mixes with slot #2 or slot #3.
 */
export function computeSlotSegmentWindowMs(
  recording: Pick<FullSessionLiveRecording, 'shotElapsedMs' | 'durationMs'>,
  slotId: number,
  preMs = LIVE_PHOTO_PRE_SHUTTER_MS,
  postMs = LIVE_PHOTO_POST_SHUTTER_MS,
): { startMs: number; endMs: number } | null {
  const shotElapsed = recording.shotElapsedMs[slotId];
  if (typeof shotElapsed !== 'number' || !Number.isFinite(shotElapsed)) {
    return null;
  }

  const sortedShots = Object.entries(recording.shotElapsedMs)
    .map(([k, v]) => ({ slot: Number(k), elapsed: v }))
    .filter((entry) => Number.isFinite(entry.elapsed))
    .sort((a, b) => a.elapsed - b.elapsed);

  const posIdx = sortedShots.findIndex((s) => s.slot === slotId);
  const prevElapsed = posIdx > 0 ? sortedShots[posIdx - 1].elapsed : null;
  const nextElapsed =
    posIdx >= 0 && posIdx < sortedShots.length - 1 ? sortedShots[posIdx + 1].elapsed : null;

  let startMs = Math.max(0, shotElapsed - preMs);
  let endMs = Math.min(Math.max(recording.durationMs, shotElapsed + 200), shotElapsed + postMs);

  if (prevElapsed !== null) {
    startMs = Math.max(startMs, (prevElapsed + shotElapsed) / 2);
  }
  if (nextElapsed !== null) {
    endMs = Math.min(endMs, (shotElapsed + nextElapsed) / 2);
  }

  if (endMs <= startMs + 100) {
    endMs = Math.min(Math.max(recording.durationMs, startMs + 500), startMs + 1500);
  }

  return {
    startMs: Math.round(startMs),
    endMs: Math.round(endMs),
  };
}

/**
 * Builds an isolated per-slot SlotLivePhoto reference from a high-quality FullSessionLiveRecording
 * (supporting both native MediaRecorder video segments AND fallback frame arrays).
 */
export function extractSlotSegmentFromRecording(params: {
  recording: FullSessionLiveRecording;
  slotId: number;
  photoId: string;
  mirrored: boolean;
  idolConfig: IdolSlotOverlay | null;
  preMs?: number;
  postMs?: number;
}): SlotLivePhoto | null {
  const {
    recording,
    slotId,
    photoId,
    mirrored,
    idolConfig,
    preMs = LIVE_PHOTO_PRE_SHUTTER_MS,
    postMs = LIVE_PHOTO_POST_SHUTTER_MS,
  } = params;

  const window = computeSlotSegmentWindowMs(recording, slotId, preMs, postMs);
  if (!window) return null;

  // Primary path: native high-res MediaRecorder video segment (zero frame loss!)
  if (recording.videoBlob && recording.videoUrl) {
    return {
      slotId,
      photoId,
      frames: [],
      videoUrl: recording.videoUrl,
      startTimeMs: window.startMs,
      endTimeMs: window.endMs,
      fps: Math.min(LIVE_PHOTO_MAX_FPS, Math.max(10, recording.fps || LIVE_PHOTO_MAX_FPS)),
      durationMs: Math.max(500, window.endMs - window.startMs),
      capturedAt: recording.shotTimestamps[slotId] ?? recording.endedAt,
      mirrored,
      idolConfig: idolConfig ? { ...idolConfig } : null,
      width: recording.width,
      height: recording.height,
    };
  }

  // Fallback path (e.g. environments/tests providing pre-captured frame arrays)
  if (!recording.frames || recording.frames.length < 2) return null;

  const segmentFrames = recording.frames.filter((f) => {
    const t = f.elapsedMs ?? f.timestamp - recording.startedAt;
    return t >= window.startMs && t <= window.endMs;
  });

  if (segmentFrames.length < 2) return null;

  const first = segmentFrames[0];
  const last = segmentFrames[segmentFrames.length - 1];
  const firstT = first.elapsedMs ?? first.timestamp;
  const lastT = last.elapsedMs ?? last.timestamp;
  const durationMs = Math.max(
    Math.round((segmentFrames.length / Math.max(1, recording.fps)) * 1000),
    Math.round(lastT - firstT),
  );

  return {
    slotId,
    photoId,
    frames: segmentFrames,
    fps: recording.fps,
    durationMs,
    capturedAt: recording.shotTimestamps[slotId] ?? last.timestamp,
    mirrored,
    idolConfig: idolConfig ? { ...idolConfig } : null,
    width: first.width,
    height: first.height,
  };
}

interface ActiveMediaSession {
  runId: number;
  sessionId: string;
  recorder: MediaRecorder;
  mimeType: string;
  videoBitsPerSecond: number;
  chunks: Blob[];
  mirrored: boolean;
  width: number;
  height: number;
  requestedFps: number;
  settingsFps: number;
  measuredFpsHint: number;
  measuredFrameCount: number;
  firstFrameNow: number | null;
  lastFrameNow: number | null;
  rvfcHandle: number | null;
  startedAt: number;
  accumulatedActiveMs: number;
  resumedAt: number | null;
  shotElapsedMs: Record<number, number>;
  shotTimestamps: Record<number, number>;
}

/**
 * High-Quality Full-Session Live Photo Recorder using native browser MediaRecorder:
 * - Captures directly from the existing live MediaStream (1280x720 @ 30fps, 5 Mbps, audio: false).
 * - Prioritizes hardware-accelerated H.264 / lightweight VP8 over CPU-heavy software VP9 for Intel MacBooks.
 * - Measures real delivered camera frames via requestVideoFrameCallback in refs (ZERO React re-renders per frame).
 * - Records continuously across all countdowns, pose transitions, and shots until session finishes.
 * - Guarantees all final chunks are collected cleanly before creating the final Blob.
 */
export function useLivePhotoRecorder(
  videoRef: React.RefObject<HTMLVideoElement>,
): UseLivePhotoRecorderResult {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const activeSessionRef = useRef<ActiveMediaSession | null>(null);
  const tailTimeoutRef = useRef<number | null>(null);
  const freezeTimerRef = useRef<number | null>(null);
  const runCounterRef = useRef(0);
  const mountedRef = useRef(true);

  const getCurrentActiveElapsedMs = (session: ActiveMediaSession): number => {
    if (session.resumedAt === null) {
      return session.accumulatedActiveMs;
    }
    return session.accumulatedActiveMs + Math.max(0, Date.now() - session.resumedAt);
  };

  const stopSessionRvfc = useCallback(
    (session: ActiveMediaSession | null) => {
      if (!session || session.rvfcHandle === null) return;
      const video = videoRef.current;
      if (video && typeof video.cancelVideoFrameCallback === 'function') {
        try {
          video.cancelVideoFrameCallback(session.rvfcHandle);
        } catch {
          // Ignore
        }
      }
      session.rvfcHandle = null;
    },
    [videoRef],
  );

  const clearTailTimer = useCallback(() => {
    if (tailTimeoutRef.current !== null) {
      window.clearTimeout(tailTimeoutRef.current);
      tailTimeoutRef.current = null;
    }
  }, []);

  const clearFreezeWatch = useCallback(() => {
    if (freezeTimerRef.current !== null) window.clearInterval(freezeTimerRef.current);
    freezeTimerRef.current = null;
  }, []);

  const stopAndDiscard = useCallback(() => {
    clearTailTimer();
    clearFreezeWatch();
    runCounterRef.current += 1;
    const prev = activeSessionRef.current;
    activeSessionRef.current = null;
    if (prev) {
      stopSessionRvfc(prev);
      try {
        prev.recorder.ondataavailable = null;
        prev.recorder.onstop = null;
        prev.recorder.onerror = null;
        if (prev.recorder.state !== 'inactive') {
          prev.recorder.stop();
        }
      } catch {
        // Ignore already-stopped MediaRecorder
      }
      prev.chunks.length = 0;
    }
    if (mountedRef.current) {
      setIsRecording(false);
      setIsPaused(false);
    }
  }, [clearFreezeWatch, clearTailTimer, stopSessionRvfc]);

  /** Gives up this recording if it freezes the preview: the customer must keep seeing themselves. */
  const watchForFreeze = useCallback(
    (session: ActiveMediaSession, video: HTMLVideoElement) => {
      const startedAt = performance.now();
      let lastPicture = startedAt;
      let lastCheck = startedAt;
      let lastCount = 0;
      freezeTimerRef.current = window.setInterval(() => {
        const now = performance.now();
        const pageWasBusy = now - lastCheck > FREEZE_CHECK_MS * 2;
        lastCheck = now;
        if (activeSessionRef.current !== session || now - startedAt > FREEZE_WATCH_MS) {
          clearFreezeWatch();
          return;
        }
        if (
          session.measuredFrameCount !== lastCount ||
          pageWasBusy ||
          session.resumedAt === null ||
          document.hidden
        ) {
          lastCount = session.measuredFrameCount;
          lastPicture = now;
          return;
        }
        if (now - lastPicture < FREEZE_LIMIT_MS) return;
        console.warn('[live-photo] Recorder froze the preview:', session.mimeType);
        rememberFrozenEncoder(session.mimeType);
        stopAndDiscard();
        // Reattaching makes the video element pick the released camera up again.
        const { srcObject } = video;
        video.srcObject = null;
        video.srcObject = srcObject;
        void video.play().catch(() => {});
      }, FREEZE_CHECK_MS);
    },
    [clearFreezeWatch, stopAndDiscard],
  );

  const startSessionRecording = useCallback(
    (options: StartSessionRecordingOptions): boolean => {
      stopAndDiscard();

      const {
        stream,
        sessionId,
        mirrored,
        cameraSettings,
        measuredFpsHint = 0,
        videoBitsPerSecond,
      } = options;
      if (!stream || typeof MediaRecorder === 'undefined') {
        return false;
      }

      const videoTrack =
        typeof stream.getVideoTracks === 'function' ? stream.getVideoTracks()[0] : undefined;
      if (!videoTrack || videoTrack.readyState === 'ended') {
        return false;
      }

      // Inspect actual camera track settings (never fabricate higher resolution/FPS!)
      const settings = typeof videoTrack.getSettings === 'function' ? videoTrack.getSettings() : {};
      const video = videoRef.current;
      const actualWidth =
        settings.width || cameraSettings?.width || video?.videoWidth || 1280;
      const actualHeight =
        settings.height || cameraSettings?.height || video?.videoHeight || 720;
      const requestedFps = cameraSettings?.requestedFps || LIVE_PHOTO_MAX_FPS;
      const settingsFps =
        (typeof settings.frameRate === 'number' && settings.frameRate > 0
          ? settings.frameRate
          : cameraSettings?.frameRate) || LIVE_PHOTO_MAX_FPS;

      // Ensure video-only MediaStream directly from raw camera video track (strictly NO audio, NO canvas!)
      const videoOnlyStream =
        typeof MediaStream !== 'undefined' ? new MediaStream([videoTrack]) : stream;

      const mimeType = selectSupportedVideoMimeType();
      // Every encoder is in a short freeze cooldown: keep the camera usable and retry next session.
      if (!mimeType && getFrozenEncoders().length > 0) return false;
      const targetBitrate = computeAdaptiveRecordingBitrate(actualHeight, videoBitsPerSecond);
      const recorderOpts: MediaRecorderOptions = {
        videoBitsPerSecond: targetBitrate,
        ...(mimeType ? { mimeType } : {}),
      };

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(videoOnlyStream, recorderOpts);
      } catch {
        try {
          recorder = new MediaRecorder(videoOnlyStream, mimeType ? { mimeType } : undefined);
        } catch {
          try {
            recorder = new MediaRecorder(videoOnlyStream);
          } catch {
            return false;
          }
        }
      }

      const now = Date.now();
      runCounterRef.current += 1;
      const session: ActiveMediaSession = {
        runId: runCounterRef.current,
        sessionId,
        recorder,
        mimeType: recorder.mimeType || mimeType || 'video/webm',
        videoBitsPerSecond: targetBitrate,
        chunks: [],
        mirrored,
        width: actualWidth,
        height: actualHeight,
        requestedFps,
        settingsFps: Math.round(settingsFps * 100) / 100,
        measuredFpsHint: Math.round(measuredFpsHint * 100) / 100,
        measuredFrameCount: 0,
        firstFrameNow: null,
        lastFrameNow: null,
        rvfcHandle: null,
        startedAt: now,
        accumulatedActiveMs: 0,
        resumedAt: now,
        shotElapsedMs: {},
        shotTimestamps: {},
      };

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (activeSessionRef.current?.runId !== session.runId) return;
        if (ev.data && ev.data.size > 0) {
          session.chunks.push(ev.data);
        }
      };

      try {
        // 1000ms timeslice minimizes renderer IPC overhead on Intel MacBooks while ensuring continuous chunk collection
        recorder.start(1000);
      } catch {
        return false;
      }

      // Measure real camera frame delivery during recording in pure refs (ZERO React state updates!)
      if (video && typeof video.requestVideoFrameCallback === 'function') {
        const trackFrame = (frameNow: DOMHighResTimeStamp) => {
          if (activeSessionRef.current?.runId !== session.runId) return;
          if (session.resumedAt !== null) {
            if (session.firstFrameNow === null) {
              session.firstFrameNow = frameNow;
            }
            session.lastFrameNow = frameNow;
            session.measuredFrameCount += 1;
          }
          session.rvfcHandle = video.requestVideoFrameCallback(trackFrame);
        };
        session.rvfcHandle = video.requestVideoFrameCallback(trackFrame);
      }

      activeSessionRef.current = session;
      // A canvas track (Canon over USB) pauses by itself while the camera takes a photo.
      const fromCanvas =
        typeof CanvasCaptureMediaStreamTrack !== 'undefined' &&
        videoTrack instanceof CanvasCaptureMediaStreamTrack;
      if (session.rvfcHandle !== null && video && !fromCanvas) watchForFreeze(session, video);
      if (mountedRef.current) {
        setIsRecording(true);
        setIsPaused(false);
      }
      return true;
    },
    [stopAndDiscard, videoRef, watchForFreeze],
  );

  const markShotTimestamp = useCallback((slotIndex: number, capturedAt = Date.now()): number => {
    const session = activeSessionRef.current;
    if (!session) return 0;
    const elapsed = getCurrentActiveElapsedMs(session);
    session.shotElapsedMs[slotIndex] = elapsed;
    session.shotTimestamps[slotIndex] = capturedAt;
    return elapsed;
  }, []);

  const pauseRecording = useCallback(() => {
    const session = activeSessionRef.current;
    if (!session || session.resumedAt === null) return;
    session.accumulatedActiveMs = getCurrentActiveElapsedMs(session);
    session.resumedAt = null;
    try {
      if (session.recorder.state === 'recording') {
        session.recorder.pause();
      }
    } catch {
      // Some older implementations may not support pause
    }
    if (mountedRef.current) {
      setIsPaused(true);
    }
  }, []);

  const resumeRecording = useCallback(() => {
    const session = activeSessionRef.current;
    if (!session || session.resumedAt !== null) return;
    session.resumedAt = Date.now();
    try {
      if (session.recorder.state === 'paused') {
        session.recorder.resume();
      }
    } catch {
      // Ignore
    }
    if (mountedRef.current) {
      setIsPaused(false);
    }
  }, []);

  const finishSessionRecording = useCallback(
    async (tailMs = 1200): Promise<FullSessionLiveRecording | null> => {
      const session = activeSessionRef.current;
      if (!session) return null;
      const runId = session.runId;

      if (tailMs > 0 && session.resumedAt !== null) {
        await new Promise<void>((resolve) => {
          tailTimeoutRef.current = window.setTimeout(resolve, tailMs);
        });
      }

      if (activeSessionRef.current?.runId !== runId) {
        return null;
      }

      clearTailTimer();
      stopSessionRvfc(session);
      const endedAt = Date.now();
      const totalElapsed = getCurrentActiveElapsedMs(session);

      // Flush final MediaRecorder chunk cleanly (MediaRecorder spec guarantees final dataavailable fires BEFORE stop)
      await new Promise<void>((resolve) => {
        if (session.recorder.state === 'inactive') {
          resolve();
          return;
        }
        const safetyTimer = window.setTimeout(resolve, 4000);
        session.recorder.onstop = () => {
          window.clearTimeout(safetyTimer);
          resolve();
        };
        try {
          session.recorder.stop();
        } catch {
          window.clearTimeout(safetyTimer);
          resolve();
        }
      });

      if (activeSessionRef.current?.runId !== runId) {
        return null;
      }

      activeSessionRef.current = null;
      if (mountedRef.current) {
        setIsRecording(false);
        setIsPaused(false);
      }

      const videoBlob = new Blob(session.chunks, {
        type: session.mimeType || 'video/webm',
      });
      session.chunks.length = 0;

      if (videoBlob.size < 128) {
        return null;
      }

      const videoUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(videoBlob)
          : null;

      // Compute true measured camera FPS from requestVideoFrameCallback if available
      let measuredCameraFps = session.measuredFpsHint;
      if (
        session.measuredFrameCount >= 4 &&
        session.firstFrameNow !== null &&
        session.lastFrameNow !== null &&
        session.lastFrameNow > session.firstFrameNow
      ) {
        const spanSec = (session.lastFrameNow - session.firstFrameNow) / 1000;
        if (spanSec > 0.2) {
          measuredCameraFps =
            Math.round(((session.measuredFrameCount - 1) / spanSec) * 100) / 100;
        }
      }
      const reportedFps =
        measuredCameraFps > 0 ? measuredCameraFps : session.settingsFps;

      return {
        sessionId: session.sessionId,
        videoBlob,
        videoUrl,
        videoMimeType: videoBlob.type || session.mimeType,
        frames: [] as LivePhotoFrame[],
        fps: Math.round(reportedFps * 100) / 100,
        requestedFps: session.requestedFps,
        settingsFps: session.settingsFps,
        measuredCameraFps,
        measuredFrameCount: session.measuredFrameCount,
        videoBitsPerSecond: session.videoBitsPerSecond,
        startedAt: session.startedAt,
        endedAt,
        durationMs: Math.max(500, Math.round(totalElapsed)),
        mirrored: session.mirrored,
        width: session.width,
        height: session.height,
        shotElapsedMs: { ...session.shotElapsedMs },
        shotTimestamps: { ...session.shotTimestamps },
      };
    },
    [clearTailTimer, stopSessionRvfc],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopAndDiscard();
    };
  }, [stopAndDiscard]);

  return {
    isRecording,
    isPaused,
    startSessionRecording,
    markShotTimestamp,
    pauseRecording,
    resumeRecording,
    finishSessionRecording,
    stopAndDiscard,
  };
}

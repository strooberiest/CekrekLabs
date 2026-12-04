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

const PREFERRED_VIDEO_MIME_TYPES = [
  'video/webm;codecs=vp9',
  'video/mp4;codecs=avc1.42E01E',
  'video/webm;codecs=h264',
  'video/webm;codecs=vp8',
  'video/webm',
];

/**
 * Selects the highest-quality compatible MediaRecorder MIME type via MediaRecorder.isTypeSupported().
 */
export function selectSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const mime of PREFERRED_VIDEO_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Try next codec
    }
  }
  return '';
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
  chunks: Blob[];
  mirrored: boolean;
  width: number;
  height: number;
  cameraFps: number;
  startedAt: number;
  accumulatedActiveMs: number;
  resumedAt: number | null;
  shotElapsedMs: Record<number, number>;
  shotTimestamps: Record<number, number>;
}

/**
 * High-Quality Full-Session Live Photo Recorder using native browser MediaRecorder:
 * - Captures directly from the existing live MediaStream (1280x720 @ 30fps, 4 Mbps, audio: false).
 * - Zero canvas.toBlob main-thread locking, zero dropped frames, zero 45-frame truncation!
 * - Records continuously across all countdowns, pose transitions, and shots until session finishes.
 * - Supports Pause/Resume (MediaRecorder.pause/resume) and Stop/Discard cleanly.
 */
export function useLivePhotoRecorder(
  videoRef: React.RefObject<HTMLVideoElement>,
): UseLivePhotoRecorderResult {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const activeSessionRef = useRef<ActiveMediaSession | null>(null);
  const tailTimeoutRef = useRef<number | null>(null);
  const runCounterRef = useRef(0);
  const mountedRef = useRef(true);

  const getCurrentActiveElapsedMs = (session: ActiveMediaSession): number => {
    if (session.resumedAt === null) {
      return session.accumulatedActiveMs;
    }
    return session.accumulatedActiveMs + Math.max(0, Date.now() - session.resumedAt);
  };

  const clearTailTimer = useCallback(() => {
    if (tailTimeoutRef.current !== null) {
      window.clearTimeout(tailTimeoutRef.current);
      tailTimeoutRef.current = null;
    }
  }, []);

  const stopAndDiscard = useCallback(() => {
    clearTailTimer();
    runCounterRef.current += 1;
    const prev = activeSessionRef.current;
    activeSessionRef.current = null;
    if (prev) {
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
  }, [clearTailTimer]);

  const startSessionRecording = useCallback(
    (options: StartSessionRecordingOptions): boolean => {
      stopAndDiscard();

      const { stream, sessionId, mirrored, cameraSettings, videoBitsPerSecond } = options;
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
      const actualFps =
        (typeof settings.frameRate === 'number' && settings.frameRate > 0
          ? settings.frameRate
          : cameraSettings?.frameRate) || 30;

      // Ensure video-only MediaStream (strictly NO audio track!)
      const videoOnlyStream =
        typeof MediaStream !== 'undefined' ? new MediaStream([videoTrack]) : stream;

      const mimeType = selectSupportedVideoMimeType();
      const recorderOpts: MediaRecorderOptions = {
        videoBitsPerSecond: videoBitsPerSecond ?? LIVE_PHOTO_VIDEO_BITRATE_BPS,
        ...(mimeType ? { mimeType } : {}),
      };

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(videoOnlyStream, recorderOpts);
      } catch {
        try {
          recorder = new MediaRecorder(videoOnlyStream);
        } catch {
          return false;
        }
      }

      const now = Date.now();
      runCounterRef.current += 1;
      const session: ActiveMediaSession = {
        runId: runCounterRef.current,
        sessionId,
        recorder,
        mimeType: recorder.mimeType || mimeType || 'video/webm',
        chunks: [],
        mirrored,
        width: actualWidth,
        height: actualHeight,
        cameraFps: Math.round(actualFps * 100) / 100,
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
        recorder.start(250);
      } catch {
        return false;
      }

      activeSessionRef.current = session;
      if (mountedRef.current) {
        setIsRecording(true);
        setIsPaused(false);
      }
      return true;
    },
    [stopAndDiscard, videoRef],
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
      const endedAt = Date.now();
      const totalElapsed = getCurrentActiveElapsedMs(session);

      // Flush final MediaRecorder chunk cleanly
      await new Promise<void>((resolve) => {
        if (session.recorder.state === 'inactive') {
          resolve();
          return;
        }
        const safetyTimer = window.setTimeout(resolve, 3000);
        session.recorder.onstop = () => {
          window.clearTimeout(safetyTimer);
          resolve();
        };
        try {
          session.recorder.requestData?.();
        } catch {
          // Ignore optional requestData failure
        }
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

      return {
        sessionId: session.sessionId,
        videoBlob,
        videoUrl,
        videoMimeType: videoBlob.type || session.mimeType,
        frames: [] as LivePhotoFrame[],
        fps: session.cameraFps,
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
    [clearTailTimer],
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

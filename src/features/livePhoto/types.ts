import type { IdolSlotOverlay } from '../idols/types/idol';

export const LIVE_PHOTO_MAX_FPS = 30;
export const LIVE_PHOTO_PRE_SHUTTER_MS = 1500;
export const LIVE_PHOTO_POST_SHUTTER_MS = 1500;
export const LIVE_PHOTO_TOTAL_MS = LIVE_PHOTO_PRE_SHUTTER_MS + LIVE_PHOTO_POST_SHUTTER_MS;
export const LIVE_PHOTO_VIDEO_BITRATE_BPS = 5_000_000; // 5 Mbps (within 4-6 Mbps HD target)
export const LIVE_RAW_MP4_FILENAME = 'cekreklabs-live-raw.mp4';
export const LIVE_FRAMED_MP4_FILENAME = 'cekreklabs-live-framed.mp4';

export interface LivePhotoFrame {
  /** Object URL (blob:) or data URL (used only in non-MediaRecorder test fixtures) */
  src: string;
  blob?: Blob;
  timestamp: number;
  elapsedMs?: number;
  width: number;
  height: number;
}

export interface SlotLivePhoto {
  /** 0-based dynamic slot index in the frame */
  slotId: number;
  /** Matches CapturedPhoto.id for this slot */
  photoId: string;
  /** Optional fallback frame array (empty when using native MediaRecorder videoUrl) */
  frames: LivePhotoFrame[];
  /** Native MediaRecorder video blob URL for smooth MP4 playback & backend FFmpeg extraction */
  videoUrl?: string | null;
  /** Non-overlapping segment start/end timestamps (ms) inside videoUrl */
  startTimeMs?: number;
  endTimeMs?: number;
  /** Actual source FPS reported by camera track (never fabricated) */
  fps: number;
  durationMs: number;
  /** Shutter timestamp in ms */
  capturedAt: number;
  mirrored: boolean;
  /** Idol overlay snapshot active during capture (editor renders latest idol edits live) */
  idolConfig: IdolSlotOverlay | null;
  width: number;
  height: number;
}

export interface FullSessionLiveRecording {
  sessionId: string;
  /** High-quality MediaRecorder source recording Blob (720p/1080p @ up to 30fps, 3-5 Mbps, no audio) */
  videoBlob?: Blob | null;
  /** Object URL for videoBlob (revoked cleanly on session reset) */
  videoUrl?: string | null;
  /** Codec MIME type chosen via MediaRecorder.isTypeSupported() */
  videoMimeType?: string | null;
  /** Optional fallback frame array (empty when using native MediaRecorder) */
  frames: LivePhotoFrame[];
  /** Actual camera track FPS (prefers real requestVideoFrameCallback measurement when available) */
  fps: number;
  /** Target FPS requested from getUserMedia */
  requestedFps?: number;
  /** Frame rate reported by MediaStreamTrack.getSettings() */
  settingsFps?: number;
  /** Actual frames/sec delivered by camera during recording (requestVideoFrameCallback) */
  measuredCameraFps?: number;
  /** Actual count of video frames presented during active recording */
  measuredFrameCount?: number;
  /** Video bitrate configured on MediaRecorder (bps) */
  videoBitsPerSecond?: number;
  startedAt: number;
  endedAt: number;
  /** True active session recording duration in ms (follows actual session length) */
  durationMs: number;
  mirrored: boolean;
  /** Actual camera resolution reported by getSettings() / videoWidth x videoHeight */
  width: number;
  height: number;
  /** Per-slot active elapsed shutter timestamps (ms from session start, excluding pauses) */
  shotElapsedMs: Record<number, number>;
  /** Per-slot wall-clock shutter timestamps (Date.now()) */
  shotTimestamps: Record<number, number>;
}

export type LiveVideoJobStatus =
  | 'idle'
  | 'rendering'
  | 'encoding'
  | 'uploading'
  | 'ready'
  | 'skipped'
  | 'error';

export interface LiveVideoJobState {
  status: LiveVideoJobStatus;
  progress: number; // 0..100
  framedFilename: string;
  rawFilename: string;
  framedWidth: number;
  framedHeight: number;
  framedFps: number;
  framedFrameCount: number;
  framedDurationMs: number;
  framedSizeBytes: number;
  rawWidth: number;
  rawHeight: number;
  rawFps: number;
  rawFrameCount: number;
  rawDurationMs: number;
  rawSizeBytes: number;
  cameraWidth: number;
  cameraHeight: number;
  cameraFps: number;
  encodingMs: number;
  error: string | null;
  updatedAt: number | null;
}

export const INITIAL_LIVE_VIDEO_JOB: LiveVideoJobState = {
  status: 'idle',
  progress: 0,
  framedFilename: LIVE_FRAMED_MP4_FILENAME,
  rawFilename: LIVE_RAW_MP4_FILENAME,
  framedWidth: 0,
  framedHeight: 0,
  framedFps: 0,
  framedFrameCount: 0,
  framedDurationMs: 0,
  framedSizeBytes: 0,
  rawWidth: 0,
  rawHeight: 0,
  rawFps: 0,
  rawFrameCount: 0,
  rawDurationMs: 0,
  rawSizeBytes: 0,
  cameraWidth: 0,
  cameraHeight: 0,
  cameraFps: 0,
  encodingMs: 0,
  error: null,
  updatedAt: null,
};

export function collectUrlsFromRecording(
  recording: FullSessionLiveRecording | null | undefined,
  out: Set<string>,
): void {
  if (!recording) return;
  if (recording.videoUrl?.startsWith('blob:')) {
    out.add(recording.videoUrl);
  }
  for (const f of recording.frames) {
    if (f.src.startsWith('blob:')) out.add(f.src);
  }
}

export function collectUrlsFromLiveMap(
  map: Record<number, SlotLivePhoto> | null | undefined,
  out: Set<string>,
): void {
  if (!map) return;
  for (const clip of Object.values(map)) {
    if (!clip) continue;
    if (clip.videoUrl?.startsWith('blob:')) out.add(clip.videoUrl);
    for (const f of clip.frames) {
      if (f.src.startsWith('blob:')) out.add(f.src);
    }
  }
}

export function revokeSlotLivePhotoUrls(
  clip?: SlotLivePhoto | null,
  keepSet?: Set<string>,
): void {
  if (!clip || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  if (clip.videoUrl?.startsWith('blob:') && !keepSet?.has(clip.videoUrl)) {
    try {
      URL.revokeObjectURL(clip.videoUrl);
    } catch {
      // Ignore
    }
  }
  for (const f of clip.frames) {
    if (f.src.startsWith('blob:') && !keepSet?.has(f.src)) {
      try {
        URL.revokeObjectURL(f.src);
      } catch {
        // Ignore already-revoked URLs
      }
    }
  }
}

export function revokeFullSessionRecordingUrls(
  recording?: FullSessionLiveRecording | null,
  keepSet?: Set<string>,
): void {
  if (!recording || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  if (recording.videoUrl?.startsWith('blob:') && !keepSet?.has(recording.videoUrl)) {
    try {
      URL.revokeObjectURL(recording.videoUrl);
    } catch {
      // Ignore
    }
  }
  for (const f of recording.frames) {
    if (f.src.startsWith('blob:') && !keepSet?.has(f.src)) {
      try {
        URL.revokeObjectURL(f.src);
      } catch {
        // Ignore
      }
    }
  }
}

export function revokeLivePhotosMapUrls(
  map: Record<number, SlotLivePhoto> | null | undefined,
  keepSet?: Set<string>,
): void {
  if (!map || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
  for (const clip of Object.values(map)) {
    revokeSlotLivePhotoUrls(clip, keepSet);
  }
}

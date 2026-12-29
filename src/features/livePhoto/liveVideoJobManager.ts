import {
  prepareFrameComposer,
  type ComposeOptions,
  type SlotFrameOverride,
} from '../export/compositor';
import {
  fetchSessionSlotFrameBlob,
  uploadSessionFramedFrames,
  uploadSessionRawVideo,
  type SlotVideoWindowPayload,
} from '../delivery/boothApi';
import { useSessionStore } from '../../state/session';
import { requiredPhotoMirror } from '../camera/photoOrientation';
import { computeFramedVideoDimensions, sampleSlotFrameIndex } from './videoMath';
import { computeSlotSegmentWindowMs } from './useLivePhotoRecorder';
import {
  LIVE_PHOTO_MAX_FPS,
  type FullSessionLiveRecording,
  type SlotLivePhoto,
} from './types';

export interface StartLiveVideoJobParams {
  sessionId: string;
  composeOptions: ComposeOptions;
  livePhotos: Record<number, SlotLivePhoto>;
  /** Full continuous chronological raw session MediaRecorder video for cekreklabs-live-raw.mp4 */
  rawSessionRecording?: FullSessionLiveRecording | null;
  /** Separate retake clips per slot so retakes update cekreklabs-live-framed.mp4 without altering raw chronology */
  retakeLiveRecordings?: Record<number, FullSessionLiveRecording>;
}

interface ActiveJobHandle {
  sessionId: string;
  cancelled: boolean;
  promise: Promise<void>;
}

let activeJob: ActiveJobHandle | null = null;

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca rekaman video Live Photo.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToJpegBase64(canvas: HTMLCanvasElement, quality = 0.92): Promise<string> {
  if (typeof canvas.toBlob === 'function') {
    return new Promise((resolve) => {
      canvas.toBlob(
        async (blob) => {
          if (blob && blob.size > 0) {
            try {
              const b64 = await blobToBase64(blob);
              resolve(b64);
              return;
            } catch {
              // Fall through to synchronous fallback
            }
          }
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const comma = dataUrl.indexOf(',');
          resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
        },
        'image/jpeg',
        quality,
      );
    });
  }
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const comma = dataUrl.indexOf(',');
  return Promise.resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(resolve, 0);
    } else {
      resolve();
    }
  });
}

/**
 * Checks whether at least one slot in the selected frame has real Live Photo motion
 * (MediaRecorder video segment or test frame array). Never fabricates motion from still photos.
 */
export function hasAnyLivePhotoMotion(
  livePhotos: Record<number, SlotLivePhoto>,
  slotCount: number,
): boolean {
  for (let i = 0; i < slotCount; i++) {
    const clip = livePhotos[i];
    if (clip && (Boolean(clip.videoUrl) || clip.frames.length >= 2)) {
      return true;
    }
  }
  return false;
}

async function waitForSessionToken(sessionId: string, timeoutMs = 10_000): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = useSessionStore.getState();
    if (state.sessionId !== sessionId) return null;
    if (state.sessionToken) return state.sessionToken;
    if (state.printJob.status === 'error') return null;
    await new Promise((r) => window.setTimeout(r, 150));
  }
  const finalState = useSessionStore.getState();
  return finalState.sessionId === sessionId ? finalState.sessionToken : null;
}

/**
 * Cancels any running background MP4 job (e.g. when returning home / starting a new customer session).
 */
export function hasActiveLiveVideoJob(sessionId: string): boolean {
  return Boolean(activeJob && !activeJob.cancelled && activeJob.sessionId === sessionId);
}

export function cancelActiveLiveVideoJob(onlySessionId?: string): void {
  if (!activeJob) return;
  if (onlySessionId && activeJob.sessionId !== onlySessionId) return;
  activeJob.cancelled = true;
  activeJob = null;
}

/**
 * Waits cleanly for an in-flight background HD MP4 encoding job for `sessionId` to finish
 * before sending the customer's email so both `cekreklabs-live-raw.mp4` and `cekreklabs-live-framed.mp4`
 * are bundled. Never throws; returns cleanly on timeout/error so HD still photo email always proceeds.
 */
export async function waitForActiveLiveVideoJob(
  sessionId: string,
  timeoutMs = 45_000,
): Promise<void> {
  if (!activeJob || activeJob.sessionId !== sessionId) return;
  await Promise.race([
    activeJob.promise.catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

/**
 * Starts independent background HD MP4 processing (`cekreklabs-live-raw.mp4` + `cekreklabs-live-framed.mp4`)
 * via local FFmpeg. Survives React route navigation (/review -> /send-photo) and NEVER blocks or delays printing.
 */
export function startBackgroundLiveVideoJob(params: StartLiveVideoJobParams): Promise<void> {
  const {
    sessionId,
    composeOptions,
    livePhotos,
    rawSessionRecording = null,
    retakeLiveRecordings = {},
  } = params;

  const slotCount = composeOptions.frame.slots.length;
  const sourceVideoBlob = rawSessionRecording?.videoBlob ?? null;
  if (!sourceVideoBlob || !rawSessionRecording) {
    useSessionStore.getState().setLiveVideoJob({
      status: 'skipped',
      progress: 0,
      error: null,
    });
    return Promise.resolve();
  }

  cancelActiveLiveVideoJob();

  const handle: ActiveJobHandle = {
    sessionId,
    cancelled: false,
    promise: Promise.resolve(),
  };

  const isStillActive = () =>
    !handle.cancelled && useSessionStore.getState().sessionId === sessionId;

  const run = async () => {
    const store = useSessionStore.getState;
    const createdUrls: string[] = [];
    const slotImageMap = new Map<string, HTMLImageElement>();

    try {
      const dims = computeFramedVideoDimensions(
        composeOptions.frame.width,
        composeOptions.frame.height,
      );

      store().setLiveVideoJob({
        status: 'uploading',
        progress: 10,
        framedWidth: dims.width,
        framedHeight: dims.height,
        cameraWidth: rawSessionRecording.width,
        cameraHeight: rawSessionRecording.height,
        cameraFps: rawSessionRecording.fps,
        error: null,
      });

      const token = await waitForSessionToken(sessionId);
      if (!isStillActive()) return;
      if (!token) {
        throw new Error('Token sesi tidak tersedia untuk memproses video Live Photo.');
      }

      const videoBase64 = await blobToBase64(sourceVideoBlob);
      if (!isStillActive()) return;

      // Match each slot (even after slot swaps or frame switches) to its exact source window & optional retake clip
      const retakeByVideoUrl = new Map<string, FullSessionLiveRecording>();
      for (const rec of Object.values(retakeLiveRecordings)) {
        if (rec?.videoUrl) retakeByVideoUrl.set(rec.videoUrl, rec);
      }

      const slotWindows: SlotVideoWindowPayload[] = [];
      for (let s = 0; s < slotCount; s++) {
        const clip = livePhotos[s];
        const matchedRetake =
          (clip?.videoUrl ? retakeByVideoUrl.get(clip.videoUrl) : undefined) ??
          retakeLiveRecordings[s];

        if (matchedRetake?.videoBlob && clip?.videoUrl === matchedRetake.videoUrl) {
          const computedWin = computeSlotSegmentWindowMs(matchedRetake, s);
          const startTimeMs =
            typeof clip.startTimeMs === 'number' ? clip.startTimeMs : (computedWin?.startMs ?? 0);
          const endTimeMs =
            typeof clip.endTimeMs === 'number'
              ? clip.endTimeMs
              : (computedWin?.endMs ?? (matchedRetake.durationMs || 3000));
          const retakeVideoBase64 = await blobToBase64(matchedRetake.videoBlob);
          if (!isStillActive()) return;
          slotWindows.push({
            slotId: s,
            startTimeMs,
            endTimeMs,
            retakeVideoBase64,
            retakeMimeType: matchedRetake.videoMimeType || 'video/webm',
          });
        } else if (
          clip &&
          typeof clip.startTimeMs === 'number' &&
          typeof clip.endTimeMs === 'number' &&
          clip.endTimeMs > clip.startTimeMs
        ) {
          slotWindows.push({
            slotId: s,
            startTimeMs: clip.startTimeMs,
            endTimeMs: clip.endTimeMs,
          });
        } else if (rawSessionRecording.shotTimestamps[s] !== undefined) {
          const computedWin = computeSlotSegmentWindowMs(rawSessionRecording, s);
          if (computedWin) {
            slotWindows.push({
              slotId: s,
              startTimeMs: computedWin.startMs,
              endTimeMs: computedWin.endMs,
            });
          }
        }
      }

      // 1) Upload raw MediaRecorder video -> backend asynchronously encodes cekreklabs-live-raw.mp4
      //    and extracts crisp source-FPS per-slot frames for edited framed MP4 compositing
      const uploadRes = await uploadSessionRawVideo({
        sessionId,
        sessionToken: token,
        videoBase64,
        videoMimeType: rawSessionRecording.videoMimeType || 'video/webm',
        mirrored: rawSessionRecording.mirrored,
        durationMs: rawSessionRecording.durationMs,
        cameraWidth: rawSessionRecording.width,
        cameraHeight: rawSessionRecording.height,
        cameraFps: rawSessionRecording.fps,
        slotWindows,
      });
      if (!isStillActive()) return;

      if (!uploadRes.ffmpegAvailable) {
        throw new Error('FFmpeg tidak tersedia di backend lokal untuk konversi MP4.');
      }

      // Preserve exact measured source FPS (e.g. 29.97 or 24.5) — NEVER round up or duplicate frames!
      const rawMeasuredFps =
        uploadRes.sourceFps && uploadRes.sourceFps > 0 && uploadRes.sourceFps <= 120
          ? uploadRes.sourceFps
          : rawSessionRecording.fps || LIVE_PHOTO_MAX_FPS;
      const effectiveFps = Math.max(
        5,
        Math.min(LIVE_PHOTO_MAX_FPS, Math.round(rawMeasuredFps * 100) / 100),
      );

      store().setLiveVideoJob({
        status: 'rendering',
        progress: 35,
        framedFps: effectiveFps,
      });

      const activeSlotCounts: number[] = [];
      for (let idx = 0; idx < slotCount; idx++) {
        const len = uploadRes.slotFrames[idx]?.length ?? 0;
        if (len >= 2) activeSlotCounts.push(len);
      }

      const maxSlotFrameCount = activeSlotCounts.length ? Math.max(...activeSlotCounts) : 0;
      const minSlotFrameCount = activeSlotCounts.length ? Math.min(...activeSlotCounts) : 0;

      if (maxSlotFrameCount < 2) {
        if (uploadRes.session.liveVideoJob) {
          store().setLiveVideoJob(uploadRes.session.liveVideoJob);
        } else {
          store().setLiveVideoJob({ status: 'ready', progress: 100, error: null });
        }
        return;
      }

      // 2) Prepare shared frame compositor at exact native-ratio even HD dimensions (e.g. 590x1772 for 1:3)
      const composer = await prepareFrameComposer({
        ...composeOptions,
        renderStickers: true,
        previewMaxDimension: undefined,
        centerAndTrim: false,
        targetWidth: dims.width,
        targetHeight: dims.height,
        backgroundFill: '#FFFFFF',
      });
      if (!isStillActive()) return;

      // Eliminate resampling duplicate jitter: when all active slots have closely matched frame counts
      // (within 25% of each other), lock timeline to `minSlotFrameCount` so EVERY slot advances strictly
      // 1:1 chronologically with ZERO inserted duplicate frames (up to 180 frames = 6s @ 30fps)!
      const useExactOneToOne =
        minSlotFrameCount >= 2 && minSlotFrameCount >= Math.floor(maxSlotFrameCount * 0.75);
      const totalTimelineFrames = Math.min(
        180,
        Math.max(2, useExactOneToOne ? minSlotFrameCount : maxSlotFrameCount),
      );

      // 3) Fetch extracted source-FPS slot frames from localhost backend and decode
      const neededFetches: Array<{ slot: number; file: string; key: string }> = [];
      const seenKeys = new Set<string>();
      for (let t = 0; t < totalTimelineFrames; t++) {
        for (let s = 0; s < slotCount; s++) {
          const files = uploadRes.slotFrames[s];
          if (!files || files.length < 2) continue;
          const fi =
            useExactOneToOne && t < files.length
              ? t
              : sampleSlotFrameIndex(files.length, t, totalTimelineFrames);
          const file = files[fi];
          const key = `${s}:${file}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            neededFetches.push({ slot: s, file, key });
          }
        }
      }

      const batchSize = 12;
      for (let i = 0; i < neededFetches.length; i += batchSize) {
        if (!isStillActive()) return;
        const slice = neededFetches.slice(i, i + batchSize);
        await Promise.all(
          slice.map(async ({ slot, file, key }) => {
            const blob = await fetchSessionSlotFrameBlob(sessionId, slot, file, token);
            if (!blob) return;
            const objUrl = URL.createObjectURL(blob);
            createdUrls.push(objUrl);
            const img = await loadImageElement(objUrl);
            if (img && img.naturalWidth > 0) {
              slotImageMap.set(key, img);
            }
          }),
        );
        store().setLiveVideoJob({
          progress: 35 + Math.round(((i + slice.length) / Math.max(1, neededFetches.length)) * 20),
        });
      }
      if (!isStillActive()) return;

      // 4) Composite all edited framed video frames through shared compositor (frame, idols, filters, adjustments, stickers)
      const renderCanvas = document.createElement('canvas');
      renderCanvas.width = composer.width;
      renderCanvas.height = composer.height;
      const framesBase64: string[] = [];

      for (let t = 0; t < totalTimelineFrames; t++) {
        if (!isStillActive()) return;
        const overrides: Record<number, SlotFrameOverride | null> = {};
        for (let s = 0; s < slotCount; s++) {
          const files = uploadRes.slotFrames[s];
          if (!files || files.length < 2) continue;
          const fi =
            useExactOneToOne && t < files.length
              ? t
              : sampleSlotFrameIndex(files.length, t, totalTimelineFrames);
          const file = files[fi];
          const img = slotImageMap.get(`${s}:${file}`);
          if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
            const desiredMirrored = Boolean(
              composeOptions.photos[s]?.mirrored ??
                livePhotos[s]?.mirrored ??
                rawSessionRecording.mirrored,
            );
            const alreadyMirrored = Boolean(uploadRes.slotAlreadyMirrored?.[s]);
            overrides[s] = {
              source: img,
              width: img.naturalWidth,
              height: img.naturalHeight,
              mirrored: requiredPhotoMirror(desiredMirrored, alreadyMirrored),
            };
          }
        }

        composer.renderFrame(renderCanvas, overrides);
        const frameB64 = await canvasToJpegBase64(renderCanvas, 0.92);
        framesBase64.push(frameB64);

        if (t % 3 === 0 || t === totalTimelineFrames - 1) {
          store().setLiveVideoJob({
            progress: 55 + Math.round(((t + 1) / totalTimelineFrames) * 28),
          });
          await yieldToMainThread();
        }
      }
      if (!isStillActive()) return;

      // 5) Upload composited HD frames -> backend FFmpeg encodes cekreklabs-live-framed.mp4 (H.264 yuv420p +faststart)
      store().setLiveVideoJob({ status: 'encoding', progress: 84 });
      const framedRes = await uploadSessionFramedFrames({
        sessionId,
        sessionToken: token,
        framesBase64,
        fps: effectiveFps,
        width: composer.width,
        height: composer.height,
      });
      if (!isStillActive()) return;

      if (framedRes.session.liveVideoJob) {
        store().setLiveVideoJob({
          ...framedRes.session.liveVideoJob,
          status: 'ready',
          progress: 100,
          error: null,
        });
      } else {
        store().setLiveVideoJob({ status: 'ready', progress: 100, error: null });
      }
    } catch (err) {
      if (!isStillActive()) return;
      const msg =
        err instanceof Error ? err.message : 'Gagal membuat video Live Photo (MP4).';
      store().setLiveVideoJob({
        status: 'error',
        error: msg,
      });
    } finally {
      for (const url of createdUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore
        }
      }
      slotImageMap.clear();
      if (activeJob === handle) {
        activeJob = null;
      }
    }
  };

  handle.promise = run();
  activeJob = handle;
  return handle.promise;
}

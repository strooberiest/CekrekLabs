import React, { useEffect, useRef, useState } from 'react';
import {
  composeFrameToCanvas,
  prepareFrameComposer,
  type PreparedFrameComposer,
  type SlotFrameOverride,
} from '../features/export/compositor';
import { sampleSlotFrameIndex } from '../features/livePhoto/videoMath';
import {
  LIVE_PHOTO_MAX_FPS,
  type SlotLivePhoto,
} from '../features/livePhoto/types';
import { InteractiveStickerLayer } from '../features/stickers/components/InteractiveStickerLayer';
import type {
  CapturedPhoto,
  CropTransform,
  FrameManifestItem,
  PhotoAdjustments,
  PhotoFilterId,
  SlotFilterConfig,
  StickerOverlay,
  TextOverlay,
} from '../types/frame';
import type { IdolSlotOverlay } from '../features/idols/types/idol';
import { isIdolOverlayActive } from '../features/idols/utils/poseAssignment';
import { id } from '../i18n';

interface ComposedFramePreviewProps {
  frame: FrameManifestItem;
  photos: Record<number, CapturedPhoto>;
  crops: Record<number, CropTransform>;
  filter: PhotoFilterId;
  filterIntensity?: number;
  filterSeed?: number;
  slotFilters?: Record<number, SlotFilterConfig>;
  adjustments?: PhotoAdjustments;
  slotAdjustments?: Record<number, PhotoAdjustments>;
  bypassEffects?: boolean;
  stickers?: StickerOverlay[];
  texts?: TextOverlay[];
  idolOverlays?: Record<number, IdolSlotOverlay | null>;
  activeSlot?: number | null;
  /** Highlights the next upcoming capture slot during live booth session */
  nextCaptureSlot?: number | null;
  onSlotClick?: (slotIndex: number) => void;
  /** Disables clicking slots (e.g. while automatic capture sequence is running) */
  slotClickDisabled?: boolean;
  /** Visual variant for clickable slots: 'booth' uses yellow idol highlight, 'editor' uses red */
  slotMode?: 'editor' | 'booth';
  interactiveStickers?: boolean;
  selectedStickerId?: string | null;
  onSelectSticker?: (id: string | null) => void;
  onUpdateSticker?: (
    id: string,
    partial: Partial<StickerOverlay>,
    recordHistory?: boolean,
  ) => void;
  onDeleteSticker?: (id: string) => void;
  onStickerTransformStart?: () => void;
  onDropStickerData?: (dt: DataTransfer, normX: number, normY: number) => void;
  previewMaxDimension?: number;
  /** Optional per-slot Live Photo clips for simultaneous motion playback in /review */
  livePhotos?: Record<number, SlotLivePhoto>;
  /** When true, plays all slots' Live Photo video motion inside the preview card */
  isPlayingLive?: boolean;
  /** When true (e.g. during active camera recording), suspends expensive canvas re-compositing on the main thread */
  suspendPreviewRender?: boolean;
  className?: string;
}

/**
 * Renders a pixel-accurate preview using the exact same Canvas compositing
 * pipeline as final HD export, with optional interactive sticker layer & drop zone.
 */
export const ComposedFramePreview: React.FC<ComposedFramePreviewProps> = React.memo(({
  frame,
  photos,
  crops,
  filter,
  filterIntensity = 100,
  filterSeed = 1337,
  slotFilters = {},
  adjustments,
  slotAdjustments = {},
  bypassEffects = false,
  stickers = [],
  texts = [],
  idolOverlays = {},
  activeSlot = null,
  nextCaptureSlot = null,
  onSlotClick,
  slotClickDisabled = false,
  slotMode = 'editor',
  interactiveStickers = false,
  selectedStickerId = null,
  onSelectSticker,
  onUpdateSticker,
  onDeleteSticker,
  onStickerTransformStart,
  onDropStickerData,
  previewMaxDimension = 720,
  livePhotos,
  isPlayingLive = false,
  suspendPreviewRender = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement>(null);
  const composerRef = useRef<PreparedFrameComposer | null>(null);
  const decodedLiveImgsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [liveReady, setLiveReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const renderSeq = useRef(0);

  useEffect(() => {
    // Skip expensive synchronous 720px PNG canvas compositing while MediaRecorder is actively recording
    if (suspendPreviewRender) return;

    const seq = ++renderSeq.current;
    let cancelled = false;

    composeFrameToCanvas({
      frame,
      photos,
      crops,
      filter,
      filterIntensity,
      filterSeed,
      slotFilters,
      adjustments,
      slotAdjustments,
      bypassEffects,
      stickers,
      renderStickers: !interactiveStickers,
      texts,
      idolOverlays,
      previewMaxDimension,
    })
      .then((canvas) => {
        if (cancelled || seq !== renderSeq.current) return;
        setPreviewUrl(canvas.toDataURL('image/png'));
        setError(null);
      })
      .catch((err) => {
        if (cancelled || seq !== renderSeq.current) return;
        setError(err instanceof Error ? err.message : id.booth.previewFailed);
      });

    return () => {
      cancelled = true;
    };
  }, [
    frame,
    photos,
    crops,
    filter,
    filterIntensity,
    filterSeed,
    slotFilters,
    adjustments,
    slotAdjustments,
    bypassEffects,
    stickers,
    interactiveStickers,
    texts,
    idolOverlays,
    previewMaxDimension,
    suspendPreviewRender,
  ]);

  // Shared-pipeline 20 FPS Live Photo playback (supports both MediaRecorder videoUrl segments & legacy frame arrays)
  useEffect(() => {
    if (!isPlayingLive || !livePhotos) {
      composerRef.current = null;
      setLiveReady(false);
      return;
    }

    const slotCount = frame.slots.length;
    const hasAnyVideo = frame.slots.some((_, idx) => Boolean(livePhotos[idx]?.videoUrl));
    const hasAnyFrames = frame.slots.some((_, idx) => (livePhotos[idx]?.frames.length ?? 0) >= 2);
    if (!hasAnyVideo && !hasAnyFrames) {
      setLiveReady(false);
      return;
    }

    let cancelled = false;
    let intervalId: number | null = null;
    const slotVideos = new Map<number, { video: HTMLVideoElement; startSec: number; endSec: number }>();

    const cleanupVideos = () => {
      for (const entry of slotVideos.values()) {
        try {
          entry.video.pause();
          entry.video.removeAttribute('src');
          entry.video.load();
        } catch {
          // Ignore video cleanup errors
        }
      }
      slotVideos.clear();
    };

    const loadFrameImg = (src: string): Promise<HTMLImageElement | null> => {
      const cached = decodedLiveImgsRef.current.get(src);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        return Promise.resolve(cached);
      }
      return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          decodedLiveImgsRef.current.set(src, img);
          resolve(img);
        };
        img.onerror = () => resolve(null);
        img.src = src;
      });
    };

    const loadSlotVideo = (
      videoUrl: string,
      startMs: number,
      endMs: number,
    ): Promise<{ video: HTMLVideoElement; startSec: number; endSec: number } | null> => {
      return new Promise((resolve) => {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.crossOrigin = 'anonymous';
        const startSec = Math.max(0, startMs / 1000);
        const endSec = Math.max(startSec + 0.4, endMs / 1000);

        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          video.onloadeddata = null;
          video.onseeked = null;
          video.onerror = null;
          resolve(ok ? { video, startSec, endSec } : null);
        };

        const timer = window.setTimeout(() => finish(video.readyState >= 2), 4000);
        video.onerror = () => {
          window.clearTimeout(timer);
          finish(false);
        };
        video.onloadeddata = () => {
          try {
            if (startSec > 0.02) {
              video.onseeked = () => {
                window.clearTimeout(timer);
                finish(true);
              };
              video.currentTime = startSec;
            } else {
              window.clearTimeout(timer);
              finish(true);
            }
          } catch {
            window.clearTimeout(timer);
            finish(true);
          }
        };
        video.src = videoUrl;
        video.load();
      });
    };

    const startPlayback = async () => {
      try {
        const composer = await prepareFrameComposer({
          frame,
          photos,
          crops,
          filter,
          filterIntensity,
          filterSeed,
          slotFilters,
          adjustments,
          slotAdjustments,
          bypassEffects,
          stickers,
          renderStickers: !interactiveStickers,
          texts,
          idolOverlays,
          previewMaxDimension: Math.min(previewMaxDimension, 540),
        });
        if (cancelled) return;
        composerRef.current = composer;

        // Prepare hidden muted <video> elements for MediaRecorder slots
        if (hasAnyVideo) {
          const videoLoads = Array.from({ length: slotCount }, async (_, s) => {
            const clip = livePhotos[s];
            if (!clip?.videoUrl) return;
            const loaded = await loadSlotVideo(
              clip.videoUrl,
              clip.startTimeMs ?? 0,
              clip.endTimeMs ?? (clip.durationMs || 3000),
            );
            if (!cancelled && loaded) {
              slotVideos.set(s, loaded);
              void loaded.video.play().catch(() => undefined);
            }
          });
          await Promise.all(videoLoads);
          if (cancelled) {
            cleanupVideos();
            return;
          }
        }

        const maxClipFrames = Math.max(
          2,
          ...Array.from({ length: slotCount }, (_, idx) => livePhotos[idx]?.frames.length ?? 0),
        );
        const totalSteps = Math.min(90, Math.max(6, maxClipFrames));

        // Preload legacy frame images if any slot uses frame arrays instead of videoUrl
        if (hasAnyFrames) {
          const neededSrcs = new Set<string>();
          for (let t = 0; t < totalSteps; t++) {
            for (let s = 0; s < slotCount; s++) {
              const clip = livePhotos[s];
              if (!clip || clip.videoUrl || clip.frames.length < 2) continue;
              const fi = sampleSlotFrameIndex(clip.frames.length, t, totalSteps);
              const f = clip.frames[fi];
              if (f?.src) neededSrcs.add(f.src);
            }
          }
          await Promise.all(Array.from(neededSrcs).map((src) => loadFrameImg(src)));
          if (cancelled) {
            cleanupVideos();
            return;
          }
        }

        let step = 0;
        const drawStep = () => {
          if (cancelled) return;
          const canvas = liveCanvasRef.current;
          const activeComposer = composerRef.current;
          if (!canvas || !activeComposer) return;

          const overrides: Record<number, SlotFrameOverride | null> = {};
          for (let s = 0; s < slotCount; s++) {
            const clip = livePhotos[s];
            if (!clip) continue;
            const vidEntry = slotVideos.get(s);
            if (vidEntry) {
              const { video, startSec, endSec } = vidEntry;
              if (video.currentTime >= endSec || video.ended) {
                try {
                  video.currentTime = startSec;
                  if (video.paused) void video.play().catch(() => undefined);
                } catch {
                  // Ignore seek error
                }
              }
              if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
                overrides[s] = {
                  source: video,
                  width: video.videoWidth,
                  height: video.videoHeight,
                  mirrored: photos[s]?.mirrored ?? clip.mirrored,
                };
              }
              continue;
            }
            if (clip.frames.length < 2) continue;
            const fi = sampleSlotFrameIndex(clip.frames.length, step, totalSteps);
            const f = clip.frames[fi];
            const img = f ? decodedLiveImgsRef.current.get(f.src) : undefined;
            if (img && img.naturalWidth > 0) {
              overrides[s] = {
                source: img,
                width: img.naturalWidth,
                height: img.naturalHeight,
                mirrored: photos[s]?.mirrored ?? clip.mirrored,
              };
            }
          }

          activeComposer.renderFrame(canvas, overrides);
          step = (step + 1) % totalSteps;
        };

        drawStep();
        setLiveReady(true);
        intervalId = window.setInterval(drawStep, Math.round(1000 / LIVE_PHOTO_MAX_FPS));
      } catch {
        if (!cancelled) setLiveReady(false);
      }
    };

    void startPlayback();

    return () => {
      cancelled = true;
      if (intervalId !== null) window.clearInterval(intervalId);
      cleanupVideos();
    };
  }, [
    isPlayingLive,
    livePhotos,
    frame,
    photos,
    crops,
    filter,
    filterIntensity,
    filterSeed,
    slotFilters,
    adjustments,
    slotAdjustments,
    bypassEffects,
    stickers,
    interactiveStickers,
    texts,
    idolOverlays,
    previewMaxDimension,
  ]);

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onDropStickerData) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onDropStickerData) return;
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!onDropStickerData) return;
    e.preventDefault();
    setIsDragOver(false);

    const rect = containerRef.current?.getBoundingClientRect();
    let normX = 0.5;
    let normY = 0.5;
    if (rect && rect.width > 0 && rect.height > 0) {
      normX = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      normY = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    }
    onDropStickerData(e.dataTransfer, normX, normY);
  };

  return (
    <div
      ref={containerRef}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={(e) => {
        // Clicking empty canvas area deselects any selected sticker
        const target = e.target as HTMLElement | null;
        if (selectedStickerId && !target?.closest('[data-sticker-interactive="true"]')) {
          onSelectSticker?.(null);
        }
      }}
      aria-label={onDropStickerData ? id.booth.dropZoneAria : undefined}
      className={`relative mx-auto select-none bg-[#FFF9EB] shadow-[0_10px_20px_rgba(4,28,52,0.34),0_3px_6px_rgba(4,28,52,0.22)] ${
        interactiveStickers ? 'overflow-visible' : 'overflow-hidden'
      } ${className}`}
      style={{ aspectRatio: `${frame.width} / ${frame.height}` }}
    >
      <div className="relative h-full w-full overflow-hidden">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={`Pratinjau ${frame.name}`}
            className={`h-full w-full object-contain ${isPlayingLive && liveReady ? 'invisible' : ''}`}
            draggable={false}
          />
        ) : (
          <img
            src={frame.src}
            alt={frame.name}
            className={`h-full w-full object-contain opacity-95 ${isPlayingLive && liveReady ? 'invisible' : ''}`}
            draggable={false}
          />
        )}

        {/* Live Photo simultaneous playback canvas (visible only while Play is active) */}
        {isPlayingLive && (
          <canvas
            ref={liveCanvasRef}
            data-testid="live-photo-preview-canvas"
            aria-label={`Pratinjau Live Photo ${frame.name}`}
            className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${
              liveReady ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {/* Visual indicator for the next upcoming capture slot during live booth session */}
        {nextCaptureSlot !== null &&
          nextCaptureSlot >= 0 &&
          nextCaptureSlot < frame.slots.length &&
          (() => {
            const slot = frame.slots[nextCaptureSlot];
            return (
              <div
                aria-label={id.booth.nextSlotAria(nextCaptureSlot + 1)}
                style={{
                  left: `${(slot.x / frame.width) * 100}%`,
                  top: `${(slot.y / frame.height) * 100}%`,
                  width: `${(slot.width / frame.width) * 100}%`,
                  height: `${(slot.height / frame.height) * 100}%`,
                }}
                className="pointer-events-none absolute z-20 flex items-center justify-center ring-4 ring-inset ring-[#FFCC13] bg-[#FFCC13]/15"
              >
                <span className="bg-[#FFCC13] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#17222C] shadow-[0_2px_6px_rgba(0,0,0,0.35)]">
                  {id.booth.nextSlotBadge(nextCaptureSlot + 1)}
                </span>
              </div>
            );
          })()}

        {/* Optional clickable slot hit areas for selecting/editing slots */}
        {onSlotClick &&
          frame.slots.map((slot, idx) => {
            const isSelected = activeSlot === idx;
            const hasActiveIdol = isIdolOverlayActive(idolOverlays[idx]);
            const isBooth = slotMode === 'booth';
            return (
              <button
                key={idx}
                type="button"
                disabled={slotClickDisabled}
                data-testid={`preview-slot-${idx}`}
                aria-pressed={isSelected}
                onClick={() => {
                  if (slotClickDisabled) return;
                  if (selectedStickerId) {
                    onSelectSticker?.(null);
                  }
                  onSlotClick(idx);
                }}
                aria-label={
                  isBooth
                    ? id.booth.selectIdolSlotAria(idx + 1, frame.slots.length)
                    : id.booth.selectSlotAria(idx + 1)
                }
                style={{
                  left: `${(slot.x / frame.width) * 100}%`,
                  top: `${(slot.y / frame.height) * 100}%`,
                  width: `${(slot.width / frame.width) * 100}%`,
                  height: `${(slot.height / frame.height) * 100}%`,
                }}
                className={`absolute z-10 transition-all focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-[#FFCC13] ${
                  slotClickDisabled ? 'cursor-default' : 'cursor-pointer'
                } ${
                  isSelected
                    ? isBooth
                      ? 'bg-[#FFCC13]/12 ring-4 ring-inset ring-[#FFCC13]'
                      : 'ring-4 ring-inset ring-[#E52420]'
                    : isBooth
                      ? 'hover:bg-[#FFCC13]/8 hover:ring-4 hover:ring-inset hover:ring-[#FFCC13]/80'
                      : 'hover:ring-4 hover:ring-inset hover:ring-[#0872BE]/85'
                }`}
              >
                <span
                  className={`absolute left-1.5 top-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-extrabold shadow-[0_2px_4px_rgba(0,0,0,0.3)] ${
                    isSelected
                      ? isBooth
                        ? 'bg-[#FFCC13] text-[#17222C]'
                        : 'bg-[#E52420] text-[#FFF9EB]'
                      : 'bg-[#FFF9EB]/95 text-[#17222C]'
                  }`}
                >
                  <span>#{idx + 1}</span>
                  {isBooth && hasActiveIdol && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[#7D3AC1]"
                    />
                  )}
                </span>
              </button>
            );
          })}
      </div>

      {/* 60fps Interactive Sticker Layer (overflow-visible so X & rotate handle never clip at frame edges) */}
      {interactiveStickers && onSelectSticker && onUpdateSticker && (
        <InteractiveStickerLayer
          stickers={stickers}
          frameWidth={frame.width}
          frameHeight={frame.height}
          selectedStickerId={selectedStickerId}
          onSelectSticker={onSelectSticker}
          onUpdateSticker={onUpdateSticker}
          onDeleteSticker={onDeleteSticker}
          onTransformStart={onStickerTransformStart}
        />
      )}

      {/* Drop Zone Active Indicator */}
      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#0872BE]/35 backdrop-blur-[1px]">
          <span className="bg-[#FFCC13] px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-[#17222C] shadow-[0_6px_14px_rgba(4,28,52,0.4)]">
            {id.booth.dropStickerHere}
          </span>
        </div>
      )}

      {error && (
        <div className="absolute inset-x-2 bottom-2 z-40 bg-[#E52420] px-2 py-1 text-center text-xs font-bold text-white">
          {error}
        </div>
      )}
    </div>
  );
});

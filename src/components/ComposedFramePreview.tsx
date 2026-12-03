import React, { useEffect, useRef, useState } from 'react';
import { composeFrameToCanvas } from '../features/export/compositor';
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
  className?: string;
}

/**
 * Renders a pixel-accurate preview using the exact same Canvas compositing
 * pipeline as final HD export, with optional interactive sticker layer & drop zone.
 */
export const ComposedFramePreview: React.FC<ComposedFramePreviewProps> = ({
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
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const renderSeq = useRef(0);

  useEffect(() => {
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
            className="h-full w-full object-contain"
            draggable={false}
          />
        ) : (
          <img
            src={frame.src}
            alt={frame.name}
            className="h-full w-full object-contain opacity-95"
            draggable={false}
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
};

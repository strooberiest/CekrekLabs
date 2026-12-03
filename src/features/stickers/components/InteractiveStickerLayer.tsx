import React, { useRef } from 'react';
import { RotateCw, X } from 'lucide-react';
import {
  computeStickerBox,
  STICKER_SCALE_MAX,
  STICKER_SCALE_MIN,
} from '../stickerGeometry';
import type { StickerOverlay } from '../../../types/frame';
import { id } from '../../../i18n';

interface InteractiveStickerLayerProps {
  stickers: StickerOverlay[];
  frameWidth: number;
  frameHeight: number;
  selectedStickerId: string | null;
  onSelectSticker: (id: string | null) => void;
  onUpdateSticker: (
    id: string,
    partial: Partial<StickerOverlay>,
    recordHistory?: boolean,
  ) => void;
  onDeleteSticker?: (id: string) => void;
  onTransformStart?: () => void;
}

const BuiltInStickerSvg: React.FC<{ sticker: StickerOverlay }> = ({ sticker }) => {
  if (sticker.kind.startsWith('brick-')) {
    const colorMap: Record<string, string> = {
      'brick-red': '#E52420',
      'brick-yellow': '#FFCC13',
      'brick-blue': '#0872BE',
      'brick-green': '#219B20',
    };
    const fill = colorMap[sticker.kind] ?? '#E52420';
    return (
      <svg viewBox="0 0 118 72" className="h-full w-full overflow-visible">
        <rect x="20" y="2" width="28" height="16" fill={fill} stroke="#17222C" strokeWidth="4" />
        <rect x="70" y="2" width="28" height="16" fill={fill} stroke="#17222C" strokeWidth="4" />
        <rect x="4" y="16" width="110" height="52" fill={fill} stroke="#17222C" strokeWidth="4" />
      </svg>
    );
  }
  if (sticker.kind === 'star') {
    return (
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <polygon
          points="50,4 63,34 96,38 71,60 78,94 50,77 22,94 29,60 4,38 37,34"
          fill="#FFCC13"
          stroke="#17222C"
          strokeWidth="4"
        />
      </svg>
    );
  }
  if (sticker.kind === 'heart') {
    return (
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <path
          d="M50,86 C20,66 6,46 14,26 C22,8 42,10 50,26 C58,10 78,8 86,26 C94,46 80,66 50,86 Z"
          fill="#E52420"
          stroke="#17222C"
          strokeWidth="4"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full">
      <path
        d="M50,4 Q50,50 96,50 Q50,50 50,96 Q50,50 4,50 Q50,50 50,4 Z"
        fill="#FFF9EB"
        stroke="#17222C"
        strokeWidth="4"
      />
    </svg>
  );
};

export const InteractiveStickerLayer: React.FC<InteractiveStickerLayerProps> = ({
  stickers,
  frameWidth,
  frameHeight,
  selectedStickerId,
  onSelectSticker,
  onUpdateSticker,
  onDeleteSticker,
  onTransformStart,
}) => {
  const layerRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<{
    mode: 'drag' | 'resize' | 'rotate';
    stickerId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startScale: number;
    startRotation: number;
    startAngleDeg: number;
    historyRecorded: boolean;
  } | null>(null);

  const handleDragStart = (
    sticker: StickerOverlay,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onSelectSticker(sticker.id);
    actionRef.current = {
      mode: 'drag',
      stickerId: sticker.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: sticker.x,
      startY: sticker.y,
      startScale: sticker.scale,
      startRotation: sticker.rotation,
      startAngleDeg: 0,
      historyRecorded: false,
    };
  };

  const handleResizeStart = (
    sticker: StickerOverlay,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onSelectSticker(sticker.id);
    actionRef.current = {
      mode: 'resize',
      stickerId: sticker.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: sticker.x,
      startY: sticker.y,
      startScale: sticker.scale,
      startRotation: sticker.rotation,
      startAngleDeg: 0,
      historyRecorded: false,
    };
  };

  const handleRotateStart = (
    sticker: StickerOverlay,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onSelectSticker(sticker.id);
    const rect = layerRef.current?.getBoundingClientRect();
    const cx = rect ? rect.left + sticker.x * rect.width : e.clientX;
    const cy = rect ? rect.top + sticker.y * rect.height : e.clientY;
    const startAngleDeg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
    actionRef.current = {
      mode: 'rotate',
      stickerId: sticker.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: sticker.x,
      startY: sticker.y,
      startScale: sticker.scale,
      startRotation: sticker.rotation,
      startAngleDeg,
      historyRecorded: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const act = actionRef.current;
    const rect = layerRef.current?.getBoundingClientRect();
    if (!act || act.pointerId !== e.pointerId || !rect || rect.width <= 0 || rect.height <= 0) {
      return;
    }

    if (!act.historyRecorded) {
      const moved = Math.hypot(e.clientX - act.startClientX, e.clientY - act.startClientY);
      if (moved >= 2) {
        act.historyRecorded = true;
        onTransformStart?.();
      }
    }

    if (act.mode === 'drag') {
      const dx = (e.clientX - act.startClientX) / rect.width;
      const dy = (e.clientY - act.startClientY) / rect.height;
      onUpdateSticker(
        act.stickerId,
        {
          x: Number((act.startX + dx).toFixed(3)),
          y: Number((act.startY + dy).toFixed(3)),
        },
        false,
      );
      return;
    }

    const cx = rect.left + act.startX * rect.width;
    const cy = rect.top + act.startY * rect.height;

    if (act.mode === 'resize') {
      const startDist = Math.max(10, Math.hypot(act.startClientX - cx, act.startClientY - cy));
      const currDist = Math.max(5, Math.hypot(e.clientX - cx, e.clientY - cy));
      const nextScale = Math.min(
        STICKER_SCALE_MAX,
        Math.max(STICKER_SCALE_MIN, act.startScale * (currDist / startDist)),
      );
      onUpdateSticker(act.stickerId, { scale: Number(nextScale.toFixed(2)) }, false);
      return;
    }

    if (act.mode === 'rotate') {
      const currAngle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
      let nextRot = act.startRotation + (currAngle - act.startAngleDeg);
      while (nextRot > 180) nextRot -= 360;
      while (nextRot < -180) nextRot += 360;
      onUpdateSticker(act.stickerId, { rotation: Math.round(nextRot) }, false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (actionRef.current?.pointerId === e.pointerId) {
      actionRef.current = null;
    }
  };

  return (
    <div
      ref={layerRef}
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {stickers.map((sticker) => {
        const box = computeStickerBox(sticker, frameWidth, frameHeight);
        const isSelected = sticker.id === selectedStickerId;
        const wPct = (box.width / frameWidth) * 100;
        const hPct = (box.height / frameHeight) * 100;

        return (
          <div
            key={sticker.id}
            role="button"
            tabIndex={0}
            data-sticker-interactive="true"
            data-sticker-id={sticker.id}
            aria-label={id.editor.stickers.editStickerAria(sticker.name || sticker.kind)}
            aria-selected={isSelected}
            onPointerDown={(e) => handleDragStart(sticker, e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onClick={(e) => {
              e.stopPropagation();
              onSelectSticker(sticker.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectSticker(sticker.id);
              }
            }}
            style={{
              left: `${sticker.x * 100}%`,
              top: `${sticker.y * 100}%`,
              width: `${wPct}%`,
              height: `${hPct}%`,
              opacity: sticker.opacity ?? 1,
              transform: `translate(-50%, -50%) rotate(${sticker.rotation}deg)`,
              touchAction: 'none',
            }}
            className={`pointer-events-auto absolute cursor-grab select-none active:cursor-grabbing ${isSelected ? 'z-30 ring-2 ring-[#FFCC13] bg-[#FFCC13]/10' : 'z-20'
              }`}
          >
            <div
              style={{
                transform: sticker.flipped ? 'scaleX(-1)' : undefined,
              }}
              className="pointer-events-none h-full w-full"
            >
              {sticker.kind === 'image' && sticker.src ? (
                <img
                  src={sticker.src}
                  alt={sticker.name ?? 'Sticker'}
                  className="h-full w-full object-contain"
                  draggable={false}
                />
              ) : (
                <BuiltInStickerSvg sticker={sticker} />
              )}
            </div>

            {isSelected && (
              <>
                {/* Top-Center Rotation Handle (stays crisp & constant px at all zoom levels) */}
                <button
                  type="button"
                  data-sticker-interactive="true"
                  aria-label={id.editor.stickers.rotateHandleAria}
                  title={id.editor.stickers.rotateHandleTitle}
                  onPointerDown={(e) => handleRotateStart(sticker, e)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute -top-7 left-1/2 flex h-[22px] w-[22px] -translate-x-1/2 cursor-grab items-center justify-center rounded-full bg-[#0872BE] text-[#FFF9EB] shadow-[0_2px_6px_rgba(0,0,0,0.45)] ring-1 ring-[#FFF9EB]/80 active:cursor-grabbing"
                >
                  <RotateCw className="h-3 w-3" />
                </button>

                {/* Top-Right Compact Red Delete X Button (22x22px, follows position, scale & rotation) */}
                {onDeleteSticker && (
                  <button
                    type="button"
                    data-sticker-interactive="true"
                    aria-label={id.editor.stickers.deleteHandleAria(sticker.name || sticker.kind)}
                    title={id.editor.stickers.deleteHandleTitle}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSticker(sticker.id);
                    }}
                    className="absolute -right-2.5 -top-2.5 z-40 flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-full bg-[#E52420] text-[#FFF9EB] shadow-[0_2px_6px_rgba(0,0,0,0.5)] ring-1 ring-[#FFF9EB] transition-transform hover:scale-110 active:scale-95"
                  >
                    <X className="h-3.5 w-3.5 stroke-[2.75]" />
                  </button>
                )}

                {/* 3 Corner Proportional Resize Handles (NW, SW, SE — zero collision with top-right X) */}
                {(
                  [
                    { corner: 'nw', cls: '-left-2 -top-2 cursor-nwse-resize' },
                    { corner: 'sw', cls: '-bottom-2 -left-2 cursor-nesw-resize' },
                    { corner: 'se', cls: '-bottom-2 -right-2 cursor-nwse-resize' },
                  ] as const
                ).map(({ corner, cls }) => (
                  <button
                    key={corner}
                    type="button"
                    data-sticker-interactive="true"
                    aria-label={id.editor.stickers.resizeHandleAria(corner)}
                    title={id.editor.stickers.resizeHandleTitle}
                    onPointerDown={(e) => handleResizeStart(sticker, e)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute h-3.5 w-3.5 bg-[#FFCC13] shadow-[1px_2px_4px_rgba(0,0,0,0.45)] ring-1 ring-[#17222C] ${cls}`}
                  />
                ))}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import {
  IDOL_BASE_HEIGHT_RATIO,
  IDOL_SCALE_MAX,
  IDOL_SCALE_MIN,
  isIdolOverlayActive,
  normalizeIdolRotation,
} from '../utils/poseAssignment';
import type { IdolSlotOverlay } from '../types/idol';
import { id } from '../../../i18n';

interface LiveIdolOverlayProps {
  overlay: IdolSlotOverlay;
  poseWidth?: number;
  poseHeight?: number;
  showGuide?: boolean;
  /** Controlled selection state; clicking outside hides bounding box & handles */
  selected?: boolean;
  onSelect?: () => void;
  /** When true (during countdown or capture), hides all selection boxes/handles */
  disabled?: boolean;
  /** Set false when the live composite canvas already renders the filtered idol PNG */
  renderImage?: boolean;
  onChangeTransform: (
    partial: Partial<Pick<IdolSlotOverlay, 'x' | 'y' | 'scale' | 'rotation'>>,
  ) => void;
}

type HandleCorner = 'nw' | 'ne' | 'sw' | 'se';

/**
 * Interactive pointer-driven Idol overlay inside the live camera slot stage.
 * - Uses normalized slot-relative coordinates (x, y, scale, rotation, flipped, opacity)
 *   matching compositor.ts 1:1.
 * - Drag anywhere inside the idol box to move X / Y.
 * - Drag any of the 4 corner handles to resize proportionally.
 * - Drag the top rotation handle to rotate smoothly (-180°..180°).
 * - Two-finger pinch-to-zoom on touchscreens.
 * - Click empty area outside to deselect; all handles auto-hide during countdown/capture.
 */
export const LiveIdolOverlay: React.FC<LiveIdolOverlayProps> = ({
  overlay,
  poseWidth = 900,
  poseHeight = 1200,
  showGuide = true,
  selected = true,
  onSelect,
  disabled = false,
  renderImage = false,
  onChangeTransform,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [activeInteraction, setActiveInteraction] = useState(false);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStateRef = useRef<{
    mode: 'drag' | 'resize' | 'rotate' | 'pinch';
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startScale: number;
    startRotation: number;
    startPointerAngle: number;
    startPinchDist: number;
    corner?: HandleCorner;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({ w: rect.width, h: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [overlay.poseSrc, poseWidth, poseHeight]);

  if (!isIdolOverlayActive(overlay)) {
    return null;
  }

  const aspect = poseHeight > 0 ? poseWidth / poseHeight : 0.75;
  const heightFrac = IDOL_BASE_HEIGHT_RATIO * overlay.scale;
  const rotation = overlay.rotation ?? 0;
  const opacity = overlay.opacity ?? 1;

  const boxWidthPercent = (() => {
    if (containerSize.w <= 0 || containerSize.h <= 0) {
      return heightFrac * aspect * 75;
    }
    const pxH = containerSize.h * heightFrac;
    const pxW = pxH * aspect;
    return (pxW / containerSize.w) * 100;
  })();

  const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.stopPropagation();
    onSelect?.();
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic test events without active pointerId
      }
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      dragStateRef.current = {
        mode: 'pinch',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: overlay.x,
        startY: overlay.y,
        startScale: overlay.scale,
        startRotation: rotation,
        startPointerAngle: 0,
        startPinchDist: Math.max(10, dist),
      };
    } else {
      dragStateRef.current = {
        mode: 'drag',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: overlay.x,
        startY: overlay.y,
        startScale: overlay.scale,
        startRotation: rotation,
        startPointerAngle: 0,
        startPinchDist: 0,
      };
    }
    setActiveInteraction(true);
  };

  const handleResizePointerDown = (
    corner: HandleCorner,
    e: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (disabled) return;
    e.stopPropagation();
    onSelect?.();
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic test events
      }
    }
    dragStateRef.current = {
      mode: 'resize',
      corner,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: overlay.x,
      startY: overlay.y,
      startScale: overlay.scale,
      startRotation: rotation,
      startPointerAngle: 0,
      startPinchDist: 0,
    };
    setActiveInteraction(true);
  };

  const handleRotatePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    e.stopPropagation();
    onSelect?.();
    const containerBox = containerRef.current?.getBoundingClientRect();
    if (!containerBox || containerBox.width <= 0 || containerBox.height <= 0) return;

    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic test events
      }
    }

    const centerX = containerBox.left + overlay.x * containerBox.width;
    const centerY = containerBox.top + overlay.y * containerBox.height;
    const startPointerAngle = Math.atan2(e.clientY - centerY, e.clientX - centerX);

    dragStateRef.current = {
      mode: 'rotate',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: overlay.x,
      startY: overlay.y,
      startScale: overlay.scale,
      startRotation: rotation,
      startPointerAngle,
      startPinchDist: 0,
    };
    setActiveInteraction(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (disabled) return;
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    const st = dragStateRef.current;
    const containerBox = containerRef.current?.getBoundingClientRect();
    if (!st || !containerBox || containerBox.width <= 0 || containerBox.height <= 0) return;

    if (st.mode === 'pinch' && pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const ratio = dist / Math.max(10, st.startPinchDist);
      const nextScale = Math.min(IDOL_SCALE_MAX, Math.max(IDOL_SCALE_MIN, st.startScale * ratio));
      onChangeTransform({ scale: Number(nextScale.toFixed(2)) });
      return;
    }

    if (st.mode === 'drag' && st.pointerId === e.pointerId) {
      const dx = (e.clientX - st.startClientX) / containerBox.width;
      const dy = (e.clientY - st.startClientY) / containerBox.height;
      onChangeTransform({
        x: Number((st.startX + dx).toFixed(3)),
        y: Number((st.startY + dy).toFixed(3)),
      });
      return;
    }

    if (st.mode === 'resize' && st.pointerId === e.pointerId) {
      const centerX = containerBox.left + st.startX * containerBox.width;
      const centerY = containerBox.top + st.startY * containerBox.height;
      const startDist = Math.max(
        12,
        Math.hypot(st.startClientX - centerX, st.startClientY - centerY),
      );
      const currDist = Math.max(6, Math.hypot(e.clientX - centerX, e.clientY - centerY));
      const nextScale = Math.min(
        IDOL_SCALE_MAX,
        Math.max(IDOL_SCALE_MIN, st.startScale * (currDist / startDist)),
      );
      onChangeTransform({ scale: Number(nextScale.toFixed(2)) });
      return;
    }

    if (st.mode === 'rotate' && st.pointerId === e.pointerId) {
      const centerX = containerBox.left + st.startX * containerBox.width;
      const centerY = containerBox.top + st.startY * containerBox.height;
      const currAngle = Math.atan2(e.clientY - centerY, e.clientX - centerX);
      const deltaDeg = ((currAngle - st.startPointerAngle) * 180) / Math.PI;
      let nextRot = normalizeIdolRotation(st.startRotation + deltaDeg);
      if (!e.shiftKey && Math.abs(nextRot) <= 3) {
        nextRot = 0;
      }
      onChangeTransform({ rotation: nextRot });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (dragStateRef.current?.pointerId === e.pointerId || pointersRef.current.size === 0) {
      dragStateRef.current = null;
      setActiveInteraction(false);
    }
  };

  const imgStyle: React.CSSProperties = {
    position: 'absolute',
    left: `${overlay.x * 100}%`,
    top: `${overlay.y * 100}%`,
    height: `${heightFrac * 100}%`,
    width: 'auto',
    maxWidth: 'none',
    opacity,
    transform: `translate(-50%, -50%) rotate(${rotation}deg) ${overlay.flipped ? 'scaleX(-1)' : ''}`,
  };

  if (disabled) {
    return renderImage ? (
      <div
        ref={containerRef}
        data-testid="live-idol-stage"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <img
          src={overlay.poseSrc}
          alt={`Idol pose ${overlay.poseName}`}
          draggable={false}
          style={imgStyle}
          className="select-none"
        />
      </div>
    ) : null;
  }

  const showSelectionBox = (selected && showGuide) || activeInteraction;

  return (
    <div
      ref={containerRef}
      data-testid="live-idol-stage"
      className="pointer-events-none absolute inset-0 overflow-visible"
    >
      {/* Clipped Idol Image Layer (exact slot crop boundary matching compositor.ts) */}
      {renderImage && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <img
            src={overlay.poseSrc}
            alt={`Idol pose ${overlay.poseName}`}
            draggable={false}
            style={imgStyle}
            className="pointer-events-none select-none"
          />
        </div>
      )}

      {/* Interactive Selection, Drag, Resize & Rotate Hit Box (overflow-visible so handles never clip) */}
      <div
        role="application"
        data-idol-interactive="true"
        data-testid="live-idol-hitbox"
        data-selected={showSelectionBox ? 'true' : 'false'}
        aria-label={id.idol.overlayBoxAria}
        onPointerDown={handleBoxPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          left: `${overlay.x * 100}%`,
          top: `${overlay.y * 100}%`,
          height: `${heightFrac * 100}%`,
          width: `${boxWidthPercent}%`,
          transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          touchAction: 'none',
        }}
        className={`pointer-events-auto absolute cursor-grab select-none active:cursor-grabbing ${
          showSelectionBox
            ? 'border-2 border-dashed border-[#FFCC13] bg-[#FFCC13]/5'
            : 'hover:border hover:border-dashed hover:border-[#FFCC13]/60'
        }`}
      >
        {showSelectionBox && (
          <>
            {/* Top Center Rotation Handle */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-5 left-1/2 h-5 w-0.5 -translate-x-1/2 bg-[#FFCC13]"
            />
            <button
              type="button"
              data-idol-interactive="true"
              data-testid="idol-rotate-handle"
              aria-label={id.idol.rotateHandleAria}
              title={id.idol.rotateHandleTitle}
              onPointerDown={handleRotatePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="absolute -top-9 left-1/2 flex h-6 w-6 -translate-x-1/2 cursor-grab items-center justify-center border border-[#17222C] bg-[#FFCC13] text-[#17222C] shadow-[1px_2px_4px_rgba(0,0,0,0.45)] active:cursor-grabbing"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>

            {/* 4 Corner Proportional Resize Handles */}
            {(
              [
                { corner: 'nw' as const, cls: '-left-2 -top-2 cursor-nwse-resize' },
                { corner: 'ne' as const, cls: '-right-2 -top-2 cursor-nesw-resize' },
                { corner: 'sw' as const, cls: '-bottom-2 -left-2 cursor-nesw-resize' },
                { corner: 'se' as const, cls: '-bottom-2 -right-2 cursor-nwse-resize' },
              ]
            ).map(({ corner, cls }) => (
              <button
                key={corner}
                type="button"
                data-idol-interactive="true"
                data-testid={`idol-resize-${corner}`}
                aria-label={id.idol.resizeHandleAria(corner)}
                onPointerDown={(e) => handleResizePointerDown(corner, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`absolute h-4 w-4 border border-[#17222C] bg-[#FFCC13] shadow-[1px_2px_3px_rgba(0,0,0,0.4)] ${cls}`}
              />
            ))}

            <span className="pointer-events-none absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap bg-[#17222C]/90 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#FFE673]">
              {Math.round(overlay.scale * 100)}%
              {rotation !== 0 ? ` · ${rotation}°` : ''}
            </span>
          </>
        )}
      </div>
    </div>
  );
};

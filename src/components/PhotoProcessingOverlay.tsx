import React, { useEffect, useState } from 'react';
import { id } from '../i18n';

/** The flash may land just after zero, so guests keep seeing themselves until it surely fired. */
const SHOW_AFTER_MS = 900;

const BRICK_COLORS = ['#E52420', '#FFCC13', '#0872BE', '#219B20'];

interface PhotoProcessingOverlayProps {
  shotNumber: number;
  totalShots: number;
}

/** Covers the wait between the shutter and the finished photo. Quick webcam shots never show it. */
export const PhotoProcessingOverlay: React.FC<PhotoProcessingOverlayProps> = ({
  shotNumber,
  totalShots,
}) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;
  return (
    <div
      role="status"
      data-testid="photo-processing-overlay"
      className="absolute inset-0 z-35 flex flex-col items-center justify-center gap-7 bg-[#071829]/95 p-6 text-center"
    >
      <span className="bg-[#FFCC13] px-4 py-1.5 text-xs font-extrabold uppercase tracking-wider text-[#17222C] shadow-[0_4px_12px_rgba(0,0,0,0.4)]">
        {id.booth.processingShot(shotNumber, totalShots)}
      </span>
      <div aria-hidden="true" className="flex items-end gap-1.5">
        {BRICK_COLORS.map((color, index) => (
          <span
            key={color}
            style={{ backgroundColor: color, animationDelay: `${index * 140}ms` }}
            className="plastic-grain flex h-14 w-14 items-center justify-center shadow-[inset_1px_1px_0_rgba(255,255,255,0.35),inset_-1px_-2px_0_rgba(0,0,0,0.25),0_8px_16px_rgba(0,0,0,0.4)] motion-safe:animate-bounce sm:h-16 sm:w-16"
          >
            <span
              style={{ backgroundColor: color }}
              className="h-8 w-8 rounded-full shadow-[inset_1px_1px_0_rgba(255,255,255,0.4),2px_3px_4px_rgba(0,0,0,0.35)]"
            />
          </span>
        ))}
      </div>
      <div className="space-y-2 text-[#FFF9EB]">
        <p className="font-display text-2xl font-black sm:text-3xl">{id.booth.processingTitle}</p>
        <p className="text-sm font-bold text-[#CBE6FA]">{id.booth.processingHint}</p>
      </div>
    </div>
  );
};

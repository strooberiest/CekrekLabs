import React from 'react';
import { BrickShadowLayer } from './BrickShadowLayer';
import { BrickStud } from './BrickStud';
import { BRICK_COLOR_SPECS, type BrickTone } from './palette';

export interface FrameDisplayProps {
  src: string;
  alt: string;
  /** Optional studded brick border mount (e.g. iconic yellow chamfered frame) */
  mountColor?: BrickTone | 'none';
  maxHeightClass?: string;
  /** Smaller brick mount & studs for compact sticky preview panels */
  compact?: boolean;
  className?: string;
}

/**
 * Elevated physical frame display object: stands cleanly off the blue baseplate
 * with soft, structured multi-layer display shadow (zero outlines!).
 */
export const FrameDisplay: React.FC<FrameDisplayProps> = ({
  src,
  alt,
  mountColor = 'none',
  maxHeightClass = 'h-64',
  compact = false,
  className = '',
}) => {
  if (mountColor !== 'none') {
    const p = BRICK_COLOR_SPECS[mountColor];
    const studSize = compact ? 19 : 27;
    const railPad = compact ? 'p-5 sm:p-6' : 'p-8 sm:p-10';
    const innerPad = compact ? 'p-2' : 'p-3';

    return (
      <div
        className={`relative drop-shadow-[0_12px_20px_rgba(4,28,52,0.32)] ${className}`}
      >
        <div
          style={{
            backgroundColor: p.main,
            boxShadow: `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}`,
          }}
          className={`plastic-grain yellow-chamfer-frame relative ${railPad}`}
        >
          {/* 3-color BrickStuds around all 4 rails */}
          <div className={`pointer-events-none absolute ${compact ? 'inset-x-7 top-1' : 'inset-x-10 top-2'} flex justify-around`}>
            {[0, 1, 2, 3].map((i) => (
              <BrickStud key={`t-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={studSize} />
            ))}
          </div>
          <div className={`pointer-events-none absolute ${compact ? 'inset-x-7 bottom-1' : 'inset-x-10 bottom-2'} flex justify-around`}>
            {[0, 1, 2, 3].map((i) => (
              <BrickStud key={`b-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={studSize} />
            ))}
          </div>
          <div className={`pointer-events-none absolute ${compact ? 'inset-y-8 left-1' : 'inset-y-12 left-2'} flex flex-col justify-around`}>
            {[0, 1, 2].map((i) => (
              <BrickStud key={`l-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={studSize} />
            ))}
          </div>
          <div className={`pointer-events-none absolute ${compact ? 'inset-y-8 right-1' : 'inset-y-12 right-2'} flex flex-col justify-around`}>
            {[0, 1, 2].map((i) => (
              <BrickStud key={`r-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={studSize} />
            ))}
          </div>

          <div
            className={`relative z-10 flex w-full items-center justify-center bg-[#EFE8D8] shadow-[inset_2px_2px_6px_rgba(0,0,0,0.18)] ${innerPad} ${maxHeightClass}`}
          >
            <img src={src} alt={alt} className="h-full w-auto object-contain" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <BrickShadowLayer elevation="display" className={`bg-[#EFE8D8] p-4 ${className}`}>
      <div className={`flex w-full items-center justify-center ${maxHeightClass}`}>
        <img
          src={src}
          alt={alt}
          className="h-full w-auto object-contain drop-shadow-[0_6px_12px_rgba(4,28,52,0.22)]"
        />
      </div>
    </BrickShadowLayer>
  );
};

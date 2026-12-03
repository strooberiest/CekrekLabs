import React from 'react';
import { BRICK_COLOR_SPECS, type BrickTone } from './brick-system/palette';
import { BrickStud } from './brick-system/BrickStud';

export type LegoBrickTone = BrickTone;

interface LegoBrickCardProps {
  color?: LegoBrickTone;
  studs?: number;
  interactive?: boolean;
  selected?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Physical overhead LEGO Brick container:
 * - Zero decorative outlines
 * - Derived 3-color BrickStuds across top margin
 * - Subtle molded micro-bevel + soft natural display shadow
 */
export const LegoBrickCard: React.FC<LegoBrickCardProps> = ({
  color = 'cream',
  studs = 4,
  interactive = false,
  selected = false,
  className = '',
  children,
}) => {
  const palette = BRICK_COLOR_SPECS[color];
  const studCount = Math.max(2, Math.min(8, studs));

  return (
    <div
      style={{
        backgroundColor: palette.main,
        color: palette.text,
        boxShadow: selected
          ? `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, 0 16px 28px rgba(4, 28, 52, 0.34), 0 5px 10px rgba(4, 28, 52, 0.22)`
          : `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, 0 10px 20px rgba(4, 28, 52, 0.26), 0 3px 6px rgba(4, 28, 52, 0.18)`,
      }}
      className={`plastic-grain relative rounded-[2px] transition-all duration-150 ${
        interactive ? 'hover:-translate-y-[3px] active:translate-y-[1px]' : ''
      } ${selected ? '-translate-y-[3px]' : ''} ${className}`}
    >
      {/* Top Raised 3-color BrickStuds */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-4 right-4 top-1.5 flex items-center justify-between"
      >
        {Array.from({ length: studCount }).map((_, idx) => (
          <BrickStud
            key={idx}
            baseColor={palette.main}
            highlightColor={palette.highlight}
            shadowColor={palette.shadow}
            size={22}
          />
        ))}
      </div>

      <div className="relative z-10">{children}</div>
    </div>
  );
};

interface LegoPhotoFrameProps {
  color?: 'yellow' | 'red' | 'blue' | 'green';
  className?: string;
  children: React.ReactNode;
}

/**
 * Yellow 45°-chamfered studded BrickFrame using 3-color non-overlapping BrickStuds
 * and soft elevated shadow (zero outlines!).
 */
export const LegoPhotoFrame: React.FC<LegoPhotoFrameProps> = ({
  color = 'yellow',
  className = '',
  children,
}) => {
  const p = BRICK_COLOR_SPECS[color];

  return (
    <div className={`relative drop-shadow-[0_14px_22px_rgba(4,28,52,0.34)] ${className}`}>
      <div
        style={{
          backgroundColor: p.main,
          boxShadow: `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}`,
        }}
        className="plastic-grain yellow-chamfer-frame relative p-8 sm:p-10"
      >
        <div className="pointer-events-none absolute inset-x-10 top-2 flex justify-around">
          {[0, 1, 2, 3].map((i) => (
            <BrickStud key={`t-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={22} />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-x-10 bottom-2 flex justify-around">
          {[0, 1, 2, 3].map((i) => (
            <BrickStud key={`b-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={22} />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-12 left-2 flex flex-col justify-around">
          {[0, 1, 2, 3].map((i) => (
            <BrickStud key={`l-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={22} />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-12 right-2 flex flex-col justify-around">
          {[0, 1, 2, 3].map((i) => (
            <BrickStud key={`r-${i}`} baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={22} />
          ))}
        </div>

        <div className="relative z-10 overflow-hidden bg-[#FFF9EB] shadow-[inset_2px_2px_6px_rgba(0,0,0,0.2)]">
          {children}
        </div>
      </div>
    </div>
  );
};

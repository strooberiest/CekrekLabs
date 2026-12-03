import React from 'react';
import { getBrickColorSpec, type BrickColorState, type BrickTone } from './palette';
import { BrickStud } from './BrickStud';
import type { BrickElevation } from './BrickShadowLayer';

export interface BrickProps {
  color?: BrickTone;
  colorState?: BrickColorState;
  /** Number of studs along horizontal axis (e.g. 2, 3, 4) */
  studCount?: number;
  /** Number of stud rows (1 for narrow, 2 for standard 2x4 brick) */
  studRows?: 1 | 2;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  label?: string;
  icon?: React.ReactNode;
  elevation?: BrickElevation;
  interactive?: boolean;
  selected?: boolean;
  className?: string;
  children?: React.ReactNode;
}

const SIZE_METRICS: Record<
  'xs' | 'sm' | 'md' | 'lg',
  { minH: string; px: string; studSize: number; text: string; gap: string }
> = {
  xs: {
    minH: 'min-h-[38px]',
    px: 'px-3 py-1.5',
    studSize: 17,
    text: 'text-[11px]',
    gap: 'gap-1',
  },
  sm: {
    minH: 'min-h-[60px]',
    px: 'px-5 py-3',
    studSize: 27,
    text: 'text-sm',
    gap: 'gap-1.5',
  },
  md: {
    minH: 'min-h-[76px]',
    px: 'px-6 py-3.5',
    studSize: 31,
    text: 'text-base',
    gap: 'gap-2',
  },
  lg: {
    minH: 'min-h-[88px]',
    px: 'px-8 py-4',
    studSize: 35,
    text: 'text-base sm:text-lg',
    gap: 'gap-2.5',
  },
};

const SHADOW_BY_ELEVATION: Record<BrickElevation, string> = {
  flat: '2px 3px 4px rgba(5, 32, 56, 0.24)',
  pressed: '1px 2px 2px rgba(5, 32, 56, 0.30)',
  resting: '4px 6px 9px rgba(5, 32, 56, 0.30), 1px 2px 3px rgba(5, 32, 56, 0.22)',
  raised: '6px 10px 16px rgba(5, 32, 56, 0.34), 2px 4px 5px rgba(5, 32, 56, 0.24)',
  display: '0 14px 26px rgba(5, 32, 56, 0.32), 0 5px 10px rgba(5, 32, 56, 0.22)',
};

/**
 * Core physical overhead LEGO Brick with 3-state saturation support
 * (muted ~50% -> hover ~85% -> vivid 100%, always 100% opaque, zero outlines).
 */
export const Brick: React.FC<BrickProps> = ({
  color = 'red',
  colorState = 'vivid',
  studCount = 4,
  studRows = 2,
  size = 'md',
  label,
  icon,
  elevation = 'resting',
  interactive = false,
  selected = false,
  className = '',
  children,
}) => {
  const palette = getBrickColorSpec(color, colorState);
  const m = SIZE_METRICS[size];
  const cols = Math.max(1, Math.min(6, studCount));
  const rows = studRows;
  const effectiveElevation: BrickElevation = selected ? 'raised' : elevation;

  return (
    <div
      style={{
        backgroundColor: palette.main,
        color: palette.text,
        boxShadow: `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, ${SHADOW_BY_ELEVATION[effectiveElevation]}`,
      }}
      className={`plastic-grain relative inline-flex select-none items-center justify-center rounded-[2px] transition-all duration-[220ms] ease-out ${interactive ? 'hover:-translate-y-[3px] active:translate-y-[2px]' : ''
        } ${selected ? '-translate-y-[3px]' : ''} ${m.minH} ${m.px} ${m.text} ${className}`}
    >
      {/* Symmetrical, proportional 3-color BrickStuds synced to brick saturation state */}
      <div
        aria-hidden="true"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
        className={`pointer-events-none absolute inset-2 grid place-items-center ${m.gap}`}
      >
        {Array.from({ length: cols * rows }).map((_, idx) => (
          <BrickStud
            key={idx}
            baseColor={palette.main}
            highlightColor={palette.highlight}
            shadowColor={palette.shadow}
            size={m.studSize}
            elevation={selected ? 'high' : 'medium'}
          />
        ))}
      </div>

      {/* Centered printed-on-brick label (compact so raised studs remain prominently visible) */}
      {(label || icon) && (
        <span
          style={{
            backgroundColor: `${palette.main}C8`,
          }}
          className="relative z-10 inline-flex items-center justify-center gap-2 px-2.5 py-0.5 text-center font-sans font-extrabold uppercase tracking-wider leading-tight transition-colors duration-[220ms] ease-out"
        >
          {icon}
          {label && <span>{label}</span>}
        </span>
      )}

      {children && <div className="relative z-10 w-full">{children}</div>}
    </div>
  );
};

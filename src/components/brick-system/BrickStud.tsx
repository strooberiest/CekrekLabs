import React from 'react';

export type StudElevation = 'low' | 'medium' | 'high';

export interface BrickStudProps {
  baseColor: string;
  highlightColor: string;
  shadowColor: string;
  size?: number;
  elevation?: StudElevation;
  className?: string;
}

const ELEVATION_OFFSETS: Record<
  StudElevation,
  { wallX: number; wallY: number; shadowX: number; shadowY: number }
> = {
  low: { wallX: 1.6, wallY: 2.2, shadowX: 3.0, shadowY: 3.8 },
  medium: { wallX: 2.3, wallY: 3.1, shadowX: 4.2, shadowY: 5.2 },
  high: { wallX: 3.0, wallY: 4.0, shadowX: 5.2, shadowY: 6.4 },
};

/**
 * Multi-layer extruded physical LEGO stud (BrickStud / RaisedStud):
 * 1) Short, crisp OUTER cast shadow on the brick surface (bottom / bottom-right)
 * 2) Tight contact shadow ring anchoring the stud base to the brick deck
 * 3) Solid cylindrical sidewall thickness (gives real physical height!)
 * 4) Raised top cap with subtle molded ABS rim bevel (never a sterile flat circle)
 * 5) Restrained INNER top-left specular highlight strictly inside the stud cap
 */
export const BrickStud: React.FC<BrickStudProps> = ({
  baseColor,
  highlightColor,
  shadowColor,
  size = 28,
  elevation = 'medium',
  className = '',
}) => {
  const o = ELEVATION_OFFSETS[elevation];
  const topCx = 18.5;
  const topCy = 18.0;
  const r = 13.6;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      aria-hidden="true"
      className={`block shrink-0 select-none overflow-visible ${className}`}
    >
      {/* 1. Short, crisp OUTER shadow cast onto brick deck (bottom / bottom-right) */}
      <circle
        cx={topCx + o.shadowX}
        cy={topCy + o.shadowY}
        r={r + 0.4}
        fill="rgba(8, 18, 30, 0.30)"
      />

      {/* 2. Tight contact shadow directly beneath stud base */}
      <circle
        cx={topCx + o.wallX + 0.7}
        cy={topCy + o.wallY + 0.9}
        r={r + 0.3}
        fill="rgba(8, 18, 30, 0.38)"
      />

      {/* 3. Extruded cylindrical stud sidewall (real visible plastic thickness!) */}
      <circle
        cx={topCx + o.wallX}
        cy={topCy + o.wallY}
        r={r}
        fill={shadowColor}
        className="transition-[fill] duration-[220ms] ease-out"
      />
      {/* Mid-cylinder bridge to make vertical wall continuous with zero gap */}
      <circle
        cx={topCx + o.wallX * 0.52}
        cy={topCy + o.wallY * 0.52}
        r={r}
        fill={shadowColor}
        className="transition-[fill] duration-[220ms] ease-out"
      />

      {/* 4. Raised top face of stud */}
      <circle
        cx={topCx}
        cy={topCy}
        r={r}
        fill={baseColor}
        className="transition-[fill] duration-[220ms] ease-out"
      />

      {/* Crisp top-left edge catch-light on molded lip */}
      <path
        d="M 6.4 22.8 A 13.0 13.0 0 0 1 23.2 6.0"
        fill="none"
        stroke={highlightColor}
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.58"
        className="transition-[stroke] duration-[220ms] ease-out"
      />

      {/* Subtle molded inner ring (breaks flat sterile vector circle look) */}
      <circle
        cx={topCx}
        cy={topCy}
        r={r - 2.3}
        fill="none"
        stroke={shadowColor}
        strokeWidth="1.15"
        opacity="0.24"
        className="transition-[stroke] duration-[220ms] ease-out"
      />

      {/* 5. Restrained INNER top-left highlight strictly inside the stud cap */}
      <path
        d="M 10.4 15.6 A 8.4 8.4 0 0 1 16.0 10.0"
        fill="none"
        stroke={highlightColor}
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.86"
        className="transition-[stroke] duration-[220ms] ease-out"
      />
    </svg>
  );
};

/** Alias matching specification naming */
export const RaisedStud = BrickStud;

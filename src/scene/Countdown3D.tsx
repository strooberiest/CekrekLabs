import React from 'react';
import { useSessionStore } from '../state/session';

interface Countdown3DProps {
  value: number | null;
}

/**
 * V3 Sharp 90° Overhead Countdown Brick rendered on top of the live video feed (z-30).
 * Zero border-radius, raised circular studs, satin plastic surface, short contact shadow.
 */
export const Countdown3D: React.FC<Countdown3DProps> = ({ value }) => {
  const reducedMotion = useSessionStore((s) => s.reducedMotion);

  if (value === null || value <= 0) return null;

  const bg = value === 1 ? '#E52420' : value === 2 ? '#FFCC13' : '#0872BE';
  const text = value === 2 ? '#17222C' : '#FFF9EB';

  return (
    <div
      key={value}
      role="status"
      aria-live="assertive"
      aria-label={`Capturing in ${value}`}
      style={{
        backgroundColor: bg,
        color: text,
        boxShadow: '0 16px 38px rgba(0, 0, 0, 0.48)',
      }}
      className={`plastic-surface pointer-events-none absolute left-1/2 top-1/2 z-30 flex h-28 w-28 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-none sm:h-36 sm:w-36 ${
        reducedMotion ? '' : 'transition-transform duration-150'
      }`}
    >
      {/* 2x2 Overhead Circular Studs */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-2.5 grid grid-cols-2 grid-rows-2 place-items-center opacity-50"
      >
        {[0, 1, 2, 3].map((i) => (
          <span key={i} style={{ backgroundColor: bg }} className="overhead-stud h-7 w-7 sm:h-8 sm:w-8" />
        ))}
      </span>

      <span className="relative z-10 font-sans text-7xl font-extrabold leading-none sm:text-8xl">
        {value}
      </span>
    </div>
  );
};

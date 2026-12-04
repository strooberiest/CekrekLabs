import React from 'react';
import { useSessionStore } from '../state/session';

interface Countdown3DProps {
  value: number | null;
}

/**
 * Clean single-layer center camera countdown overlay (5 -> 4 -> 3 -> 2 -> 1):
 * - Centered strictly inside the camera viewport (`inset-0 flex items-center justify-center`).
 * - Renders strictly ONE digit at a time (`key={value}`) so prior numbers unmount cleanly.
 * - Uses Plus Jakarta Sans true weight 800 (zero faux-bold), LEGO yellow (#FFCC13),
 *   thin crisp outline & soft shadow (no -webkit-text-stroke, no 3D duplicate layers).
 * - Never enters still captures or Live Photo GIFs (which read directly from <video>).
 */
export const Countdown3D: React.FC<Countdown3DProps> = ({ value }) => {
  const reducedMotion = useSessionStore((s) => s.reducedMotion);

  if (value === null || value <= 0) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      aria-label={`Mengambil foto dalam ${value} detik`}
      className="pointer-events-none absolute inset-0 z-30 flex select-none items-center justify-center"
    >
      <span
        key={value}
        data-testid="camera-countdown-number"
        data-countdown-value={value}
        style={{
          color: '#FFCC13',
          textShadow:
            '-2px -2px 0 rgba(10, 19, 28, 0.82), 2px -2px 0 rgba(10, 19, 28, 0.82), -2px 2px 0 rgba(10, 19, 28, 0.82), 2px 2px 0 rgba(10, 19, 28, 0.82), 0 8px 20px rgba(0, 0, 0, 0.45)',
        }}
        className={`font-sans text-[8.5rem] font-extrabold leading-none tabular-nums sm:text-[10.5rem] lg:text-[12.5rem] ${
          reducedMotion ? '' : 'countdown-pop'
        }`}
      >
        {value}
      </span>
    </div>
  );
};

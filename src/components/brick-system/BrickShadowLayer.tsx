import React from 'react';

export type BrickElevation = 'flat' | 'resting' | 'raised' | 'display' | 'pressed';

interface BrickShadowLayerProps {
  elevation?: BrickElevation;
  className?: string;
  children: React.ReactNode;
}

const ELEVATION_SHADOW: Record<BrickElevation, string> = {
  flat: '0 2px 3px rgba(6, 36, 62, 0.22)',
  pressed: '1px 2px 3px rgba(6, 36, 62, 0.28)',
  resting: '3px 5px 8px rgba(6, 36, 62, 0.30), 1px 2px 3px rgba(6, 36, 62, 0.22)',
  raised: '5px 9px 14px rgba(6, 36, 62, 0.32), 2px 4px 5px rgba(6, 36, 62, 0.22)',
  display: '0 14px 28px rgba(4, 28, 52, 0.32), 0 5px 10px rgba(4, 28, 52, 0.22)',
};

/**
 * Reusable physical contact & display shadow wrapper separating bricks and
 * displayed frames cleanly from the baseplate without using harsh outlines.
 */
export const BrickShadowLayer: React.FC<BrickShadowLayerProps> = ({
  elevation = 'resting',
  className = '',
  children,
}) => {
  return (
    <div
      style={{ boxShadow: ELEVATION_SHADOW[elevation] }}
      className={`transition-shadow duration-150 ${className}`}
    >
      {children}
    </div>
  );
};

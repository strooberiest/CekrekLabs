import React from 'react';
import { BrickButton } from '../components/brick-system/BrickButton';
import type { BrickTone } from '../components/brick-system/palette';
import type { BrickColorKey } from './materials';

export interface BrickButton3DProps {
  label: string;
  color?: BrickColorKey;
  studsX?: number;
  studsZ?: number;
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  type?: 'button' | 'submit';
  ariaLabel?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  icon?: React.ReactNode;
}

function mapColorKeyToTone(color: BrickColorKey): BrickTone {
  switch (color) {
    case 'red':
      return 'red';
    case 'yellow':
    case 'baseYellow':
      return 'yellow';
    case 'blue':
    case 'baseBlue':
      return 'blue';
    case 'green':
      return 'green';
    case 'orange':
      return 'orange';
    case 'cream':
    case 'white':
    case 'lightGray':
      return 'cream';
    default:
      return 'dark';
  }
}

/**
 * Unified BrickButton3D backed by the reusable 3-color-stud BrickButton component.
 * Guarantees chunky, tactile proportions, zero outlines, and consistent hover/press
 * physics across every page of CekrekLabs.
 */
export const BrickButton3D: React.FC<BrickButton3DProps> = ({
  color = 'red',
  studsX = 4,
  studsZ = 2,
  ...rest
}) => {
  return (
    <BrickButton
      {...rest}
      color={mapColorKeyToTone(color)}
      studCount={studsX}
      studRows={studsZ <= 1 ? 1 : 2}
    />
  );
};

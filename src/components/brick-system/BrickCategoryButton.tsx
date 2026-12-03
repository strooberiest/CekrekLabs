import React from 'react';
import { BrickButton } from './BrickButton';
import type { BrickTone } from './palette';

export interface BrickCategoryButtonProps {
  label: string;
  active?: boolean;
  /** Permanent brick color identity (never turns white when unselected!) */
  color?: BrickTone;
  size?: 'xs' | 'sm';
  studCount?: number;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Chunky mini-brick button for Categories, Slot Filters, Timers, and Settings.
 * Retains its own permanent brick color identity:
 * - Unselected: ~50% muted saturation (100% opaque, full 3-color stud depth)
 * - Hover: ~85% saturation + gentle lift
 * - Active/Selected: 100% full vivid saturation + elevated shadow (zero outline!)
 */
export const BrickCategoryButton: React.FC<BrickCategoryButtonProps> = ({
  label,
  active = false,
  color = 'yellow',
  size = 'sm',
  studCount = 3,
  icon,
  onClick,
  disabled = false,
  className = '',
}) => {
  return (
    <BrickButton
      label={label}
      color={color}
      selectable
      studCount={studCount}
      studRows={1}
      size={size}
      selected={active}
      disabled={disabled}
      icon={icon}
      onClick={onClick}
      className={className}
    />
  );
};

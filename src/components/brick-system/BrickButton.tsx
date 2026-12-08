import React, { useState } from 'react';
import { Brick } from './Brick';
import type { BrickColorState, BrickTone } from './palette';
import { useSessionStore } from '../../state/session';
import { playBrickHover, playBrickSnap } from '../../utils/sound';

export interface BrickButtonProps {
  label: string;
  color?: BrickTone;
  /**
   * When true (categories, filters, nav items, timers), unselected renders at
   * ~50% muted saturation, hover at ~85%, and selected at 100% vivid saturation.
   * When false (standalone action CTAs), always renders at 100% vivid saturation.
   */
  selectable?: boolean;
  studCount?: number;
  studRows?: 1 | 2;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  type?: 'button' | 'submit';
  ariaLabel?: string;
  testId?: string;
  className?: string;
  icon?: React.ReactNode;
}

/**
 * Interactive semantic <button> rendered as a physical LEGO Brick with
 * saturation-driven selection states (muted -> hover -> vivid), zero outlines,
 * and smooth 220ms color + physical lift/snap transitions.
 */
export const BrickButton: React.FC<BrickButtonProps> = ({
  label,
  color = 'red',
  selectable = false,
  studCount = 4,
  studRows = 2,
  size = 'md',
  selected = false,
  disabled = false,
  onClick,
  type = 'button',
  ariaLabel,
  testId,
  className = '',
  icon,
}) => {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const reducedMotion = useSessionStore((s) => s.reducedMotion);

  const handleActivate = () => {
    if (disabled) return;
    playBrickSnap(soundEnabled);
    onClick?.();
  };

  const colorState: BrickColorState = disabled
    ? 'muted'
    : !selectable
      ? 'vivid'
      : selected
        ? 'vivid'
        : hovered
          ? 'hover'
          : 'muted';

  const elevation = disabled
    ? 'flat'
    : pressed
      ? 'pressed'
      : selected || hovered
        ? 'raised'
        : 'resting';

  return (
    <button
      type={type}
      disabled={disabled}
      data-testid={testId}
      aria-label={ariaLabel ?? label}
      aria-pressed={selectable || selected ? selected : undefined}
      onClick={handleActivate}
      onPointerEnter={() => {
        if (disabled) return;
        setHovered(true);
        playBrickHover(soundEnabled);
      }}
      onPointerLeave={() => {
        setHovered(false);
        setPressed(false);
      }}
      onPointerDown={() => !disabled && setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !disabled) setPressed(true);
      }}
      onKeyUp={() => setPressed(false)}
      className={`group inline-flex cursor-pointer border-0 bg-transparent p-0 transition-transform duration-[220ms] ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB]/90 focus-visible:ring-offset-4 focus-visible:ring-offset-[#087AB5] disabled:cursor-not-allowed ${
        !reducedMotion && !disabled
          ? pressed
            ? 'translate-y-[2px]'
            : hovered || selected
              ? '-translate-y-[3px]'
              : ''
          : ''
      } ${className}`}
    >
      <Brick
        color={color}
        colorState={colorState}
        studCount={studCount}
        studRows={studRows}
        size={size}
        label={label}
        icon={icon}
        elevation={elevation}
        selected={selected}
        className="w-full"
      />
    </button>
  );
};

import React, { useState } from 'react';
import { Check, Heart, Star } from 'lucide-react';
import { getBrickColorSpec, type BrickColorState, type BrickTone } from './palette';
import { BrickStud } from './BrickStud';
import type { FrameManifestItem } from '../../types/frame';
import { getCategoryLabel, id } from '../../i18n';

export interface FrameCardProps {
  frame: FrameManifestItem;
  selected?: boolean;
  isFavorite?: boolean;
  /** Permanent brick color identity of this frame card */
  brickTone?: BrickTone;
  onSelect: () => void;
  onToggleFavorite?: () => void;
}

const DEFAULT_TONE_BY_CATEGORY: Record<string, BrickTone> = {
  'K-Pop': 'purple',
  Idol: 'purple',
  Character: 'red',
  Graduation: 'blue',
  Polkadots: 'orange',
  Basic: 'green',
};

/**
 * Elevated physical Frame Selection display object with saturation-driven states:
 * - Unselected: retains its own brick color at ~50% muted saturation (never white!)
 * - Hover: brightens to ~85% saturation + lifts softly
 * - Selected: 100% vivid LEGO saturation + elevated shadow (zero outlines/borders!)
 * - Original frame artwork stays 100% untouched & crisp inside the elevated stage.
 */
export const FrameCard: React.FC<FrameCardProps> = ({
  frame,
  selected = false,
  isFavorite = false,
  brickTone,
  onSelect,
  onToggleFavorite,
}) => {
  const [hovered, setHovered] = useState(false);

  const tone: BrickTone =
    brickTone ??
    (frame.brickColor as BrickTone | undefined) ??
    DEFAULT_TONE_BY_CATEGORY[frame.category] ??
    'yellow';

  const colorState: BrickColorState = selected ? 'vivid' : hovered ? 'hover' : 'muted';
  const palette = getBrickColorSpec(tone, colorState);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        backgroundColor: palette.main,
        color: palette.text,
        boxShadow: selected
          ? `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, 0 18px 32px rgba(4, 28, 52, 0.38), 0 6px 12px rgba(4, 28, 52, 0.25)`
          : hovered
            ? `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, 0 15px 28px rgba(4, 28, 52, 0.33), 0 5px 10px rgba(4, 28, 52, 0.22)`
            : `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, 0 12px 24px rgba(4, 28, 52, 0.28), 0 4px 8px rgba(4, 28, 52, 0.18)`,
      }}
      className={`plastic-grain group relative flex flex-col rounded-[2px] p-5 pt-8 transition-all duration-[220ms] ease-out ${selected || hovered ? '-translate-y-[4px]' : ''
        }`}
    >
      {/* Top 3-color Raised BrickStuds synced to muted / hover / vivid saturation */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-5 right-5 top-1.5 flex items-center justify-between"
      >
        {[0, 1, 2, 3].map((i) => (
          <BrickStud
            key={i}
            baseColor={palette.main}
            highlightColor={palette.highlight}
            shadowColor={palette.shadow}
            size={24}
            elevation={selected ? 'high' : 'medium'}
          />
        ))}
      </div>

      {/* Featured Badge (sharp LEGO yellow brick tag at top-left) */}
      {frame.isFeatured && (
        <span
          style={{
            backgroundColor: '#FFCC13',
            color: '#17222C',
            boxShadow: '2px 3px 6px rgba(4, 28, 52, 0.28)',
          }}
          className="pointer-events-none absolute left-4 top-8 z-10 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider"
        >
          <Star className="h-3 w-3 fill-current" />
          UNGGULAN
        </span>
      )}

      {/* Favorite Mini Brick Toggle (red muted -> vivid when favorited) */}
      {onToggleFavorite && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite();
          }}
          aria-label={
            isFavorite ? id.frames.removeFavAria(frame.name) : id.frames.addFavAria(frame.name)
          }
          aria-pressed={isFavorite}
          style={{
            backgroundColor: isFavorite ? '#E52420' : '#C25B58',
            boxShadow: '2px 3px 6px rgba(4, 28, 52, 0.26)',
          }}
          className="absolute right-5 top-10 z-20 inline-flex h-10 w-10 items-center justify-center transition-all duration-[220ms] ease-out hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB]"
        >
          <Heart
            className={`h-4 w-4 ${isFavorite ? 'fill-[#FFF9EB] text-[#FFF9EB]' : 'text-[#FFF9EB]/90'}`}
          />
        </button>
      )}

      {/* Main Clickable Frame Display */}
      <button
        type="button"
        onClick={onSelect}
        className="flex w-full cursor-pointer flex-col border-0 bg-transparent p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB] focus-visible:ring-offset-2"
      >
        {/* Warm matte studio recess (no stark white box) preserving original frame artwork */}
        <div className="relative flex h-64 w-full items-center justify-center bg-[#EFE8D8] p-4 shadow-[inset_0_2px_6px_rgba(4,28,52,0.16)]">
          <img
            src={frame.thumbnail ?? frame.src}
            alt={frame.name}
            loading="lazy"
            decoding="async"
            className="h-full w-auto object-contain drop-shadow-[0_8px_14px_rgba(4,28,52,0.24)] transition-transform duration-200 group-hover:scale-[1.03]"
          />
          <span className="absolute bottom-2.5 left-2.5 bg-[#17222C] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#FFF9EB]">
            {id.common.shots(frame.slots.length)}
          </span>
        </div>

        {/* Clean Frame Metadata */}
        <div className="mt-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate font-sans text-base font-extrabold leading-snug">
              {frame.name}
            </h2>
            <p className="mt-0.5 text-xs font-bold opacity-85">
              {getCategoryLabel(frame.category)} · {id.common.photos(frame.slots.length)}
            </p>
          </div>
          {selected && (
            <span className="inline-flex shrink-0 items-center gap-1 bg-[#17222C] px-2.5 py-1 text-xs font-extrabold uppercase text-[#FFF9EB] shadow-[2px_3px_5px_rgba(0,0,0,0.2)]">
              <Check className="h-3.5 w-3.5" />
              {id.frames.pickedBadge}
            </span>
          )}
        </div>
      </button>
    </div>
  );
};

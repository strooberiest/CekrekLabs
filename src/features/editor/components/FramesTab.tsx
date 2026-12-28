import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import {
  BrickButton,
  BrickCategoryButton,
  type BrickTone,
} from '../../../components/brick-system';
import {
  FRAME_MANIFEST,
  isFrameCompatibleWithIdolOverlay,
} from '../../frames/manifest';
import type { FrameManifestItem } from '../../../types/frame';
import { getCategoryLabel, id } from '../../../i18n';

const CATEGORY_TONES: Record<string, BrickTone> = {
  'K-Pop': 'purple',
  Character: 'red',
  Graduation: 'blue',
  Polkadots: 'orange',
  Basic: 'green',
};

interface FramesTabProps {
  currentFrame: FrameManifestItem;
  hasActiveIdol: boolean;
  onSwitchCompatible: (frameId: string) => void;
  onSwitchIncompatible: (frameId: string, strategy: 'keep-first' | 'keep-and-add') => void;
}

export const FramesTab: React.FC<FramesTabProps> = ({
  currentFrame,
  hasActiveIdol,
  onSwitchCompatible,
  onSwitchIncompatible,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [showAllSlotCounts, setShowAllSlotCounts] = useState(false);
  const [pendingIncompatible, setPendingIncompatible] = useState<FrameManifestItem | null>(null);

  const slotCount = currentFrame.slots.length;

  const baseFrames = useMemo(() => {
    return FRAME_MANIFEST.filter((f) => {
      if (!showAllSlotCounts && f.slots.length !== slotCount) return false;
      if (hasActiveIdol && !isFrameCompatibleWithIdolOverlay(f)) return false;
      return true;
    });
  }, [hasActiveIdol, showAllSlotCounts, slotCount]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of baseFrames) {
      counts.set(f.category, (counts.get(f.category) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [baseFrames]);

  const visibleFrames = useMemo(() => {
    if (selectedCategory === 'All') return baseFrames;
    return baseFrames.filter((f) => f.category === selectedCategory);
  }, [baseFrames, selectedCategory]);

  const handleClickFrame = (target: FrameManifestItem) => {
    if (target.id === currentFrame.id) return;
    if (target.slots.length === slotCount) {
      setPendingIncompatible(null);
      onSwitchCompatible(target.id);
      return;
    }
    // Never silently delete or duplicate photos: show explicit explanation & options
    setPendingIncompatible(target);
  };

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header Status + Slot Compatibility Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="bg-[#FFCC13] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#17222C]">
            {showAllSlotCounts
              ? id.editor.framesTab.allFramesCount(baseFrames.length)
              : id.editor.framesTab.compatibleCount(slotCount, baseFrames.length)}
          </span>
          <span className="text-[11px] font-semibold text-[#CBE6FA]">
            {id.editor.framesTab.keepsEditsNote}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowAllSlotCounts((v) => !v);
            setSelectedCategory('All');
            setPendingIncompatible(null);
          }}
          className="bg-[#054E78] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673] transition-colors hover:bg-[#086296]"
        >
          {showAllSlotCounts
            ? id.editor.framesTab.onlyCompatible(slotCount)
            : id.editor.framesTab.showOtherSlots}
        </button>
      </div>

      {/* Category Filter Bricks */}
      <div className="flex flex-wrap items-center gap-2">
        <BrickCategoryButton
          label={id.editor.framesTab.allCount(baseFrames.length)}
          color="yellow"
          size="xs"
          studCount={2}
          active={selectedCategory === 'All'}
          onClick={() => setSelectedCategory('All')}
        />
        {categories.map(([cat, count]) => (
          <BrickCategoryButton
            key={cat}
            label={`${getCategoryLabel(cat)} (${count})`}
            color={CATEGORY_TONES[cat] ?? 'blue'}
            size="xs"
            studCount={2}
            active={selectedCategory === cat}
            onClick={() => setSelectedCategory(cat)}
          />
        ))}
      </div>

      {/* Explicit Confirmation Notice for Mismatched Slot Count */}
      {pendingIncompatible && (
        <div
          role="alertdialog"
          aria-label={id.editor.framesTab.mismatchAria}
          className="flex flex-col gap-2.5 bg-[#043959] p-3.5 text-xs text-[#FFF9EB] ring-2 ring-[#FFCC13]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FFCC13]" />
            <div>
              <p className="font-extrabold text-[#FFE673]">
                {id.editor.framesTab.mismatchTitle(
                  pendingIncompatible.name,
                  pendingIncompatible.slots.length,
                )}
              </p>
              <p className="mt-1 font-semibold leading-relaxed text-[#CBE6FA]">
                {pendingIncompatible.slots.length > slotCount
                  ? id.editor.framesTab.mismatchMoreDesc(
                      slotCount,
                      pendingIncompatible.slots.length,
                    )
                  : id.editor.framesTab.mismatchFewerDesc(
                      slotCount,
                      pendingIncompatible.slots.length,
                    )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <BrickButton
              label={id.common.cancel}
              color="cream"
              studCount={2}
              studRows={1}
              size="xs"
              onClick={() => setPendingIncompatible(null)}
            />
            {pendingIncompatible.slots.length > slotCount ? (
              <BrickButton
                label={id.editor.framesTab.switchAndShoot(
                  pendingIncompatible.slots.length - slotCount,
                )}
                color="green"
                studCount={3}
                studRows={1}
                size="xs"
                onClick={() => {
                  const targetId = pendingIncompatible.id;
                  setPendingIncompatible(null);
                  onSwitchIncompatible(targetId, 'keep-and-add');
                }}
              />
            ) : (
              <BrickButton
                label={id.editor.framesTab.keepFirstPhotos(pendingIncompatible.slots.length)}
                color="yellow"
                studCount={3}
                studRows={1}
                size="xs"
                onClick={() => {
                  const targetId = pendingIncompatible.id;
                  setPendingIncompatible(null);
                  onSwitchIncompatible(targetId, 'keep-first');
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Frame Thumbnails Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {visibleFrames.map((f) => {
          const isCurrent = f.id === currentFrame.id;
          const mismatch = f.slots.length !== slotCount;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => handleClickFrame(f)}
              aria-pressed={isCurrent}
              className={`group relative flex cursor-pointer flex-col items-center gap-2 border-0 p-2.5 text-left transition-all ${
                isCurrent
                  ? 'bg-[#FFCC13] text-[#17222C] shadow-[0_8px_18px_rgba(4,28,52,0.36)]'
                  : 'bg-[#054E78] text-[#FFF9EB] hover:-translate-y-0.5 hover:bg-[#086296]'
              }`}
            >
              <div className="relative flex h-36 w-full items-center justify-center bg-[#EFE8D8] p-2">
                <img
                  src={f.thumbnail ?? f.src}
                  alt={f.name}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-auto object-contain"
                  draggable={false}
                />
                <span
                  className={`absolute left-1.5 top-1.5 px-1.5 py-0.5 text-[9px] font-extrabold uppercase ${
                    mismatch
                      ? 'bg-[#E52420] text-[#FFF9EB]'
                      : 'bg-[#17222C] text-[#FFF9EB]'
                  }`}
                >
                  {id.common.photos(f.slots.length)}
                </span>
                {isCurrent && (
                  <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center bg-[#219B20] text-white">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>
              <div className="w-full min-w-0">
                <p className="truncate text-xs font-extrabold">{f.name}</p>
                <p
                  className={`truncate text-[10px] font-bold ${
                    isCurrent ? 'text-[#2C3A47]' : 'text-[#CBE6FA]'
                  }`}
                >
                  {getCategoryLabel(f.category)}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

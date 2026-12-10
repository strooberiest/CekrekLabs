import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  BrickButton,
  BrickCategoryButton,
  BrickStud,
  getBrickColorSpec,
  type BrickColorState,
} from '../../../components/brick-system';
import {
  DEFAULT_FEATURED_FILTER_IDS,
  FILTER_CATEGORIES,
  getFilterById,
  searchFilters,
} from '../../filters/registry';
import { fetchCatalogSync } from '../../catalog/catalogSync';
import {
  getCachedFilterThumbnail,
  requestFilterThumbnail,
} from '../../filters/thumbnailCache';
import type {
  FilterCategoryId,
  FilterRegistryEntry,
  PhotoFilterId,
} from '../../filters/types';
import { useSessionStore } from '../../../state/session';
import { playBrickSnap } from '../../../utils/sound';
import { getFilterCategoryLabel, id } from '../../../i18n';

interface CompactFilterTileProps {
  entry: FilterRegistryEntry;
  selected: boolean;
  onSelect: (id: PhotoFilterId) => void;
}

const CompactFilterTile: React.FC<CompactFilterTileProps> = ({ entry, selected, onSelect }) => {
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const [hovered, setHovered] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => getCachedFilterThumbnail(entry.id));
  const [visible, setVisible] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const el = btnRef.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '160px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible || thumbUrl) return;
    return requestFilterThumbnail(entry.id, (url) => setThumbUrl(url));
  }, [entry.id, thumbUrl, visible]);

  const state: BrickColorState = selected ? 'vivid' : hovered ? 'hover' : 'muted';
  const p = getBrickColorSpec(entry.brickTone, state);

  return (
    <button
      ref={btnRef}
      type="button"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => {
        playBrickSnap(soundEnabled);
        onSelect(entry.id);
      }}
      aria-pressed={selected}
      title={entry.description}
      style={{
        backgroundColor: p.main,
        color: p.text,
        boxShadow: selected
          ? `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}, 0 6px 14px rgba(4,28,52,0.34)`
          : `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}, 2px 3px 6px rgba(4,28,52,0.22)`,
      }}
      className={`plastic-grain relative flex w-full cursor-pointer flex-col border-0 p-1.5 pt-3.5 text-center transition-transform duration-150 active:translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB] ${
        selected ? '-translate-y-0.5 ring-2 ring-[#FFF9EB]' : hovered ? '-translate-y-0.5' : ''
      }`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-2 right-2 top-0.5 flex justify-around"
      >
        <BrickStud baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={12} elevation="low" />
        <BrickStud baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={12} elevation="low" />
      </span>

      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#17222C]">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={id.editor.filters.previewAlt(entry.name)}
            className="h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#065280] text-[9px] font-bold text-[#CBE6FA]">
            ...
          </div>
        )}
      </div>

      <span className="mt-1 line-clamp-1 text-[10px] font-extrabold uppercase tracking-wider">
        {entry.name}
      </span>
    </button>
  );
};

interface FiltersTabProps {
  scope: 'all' | 'slot';
  activeSlot: number;
  selected: PhotoFilterId;
  intensity: number;
  onScopeChange: (scope: 'all' | 'slot') => void;
  onSelect: (id: PhotoFilterId) => void;
  onIntensityChange: (intensity: number) => void;
  locked?: boolean;
  onUnlockClick?: () => void;
}

export const FiltersTab: React.FC<FiltersTabProps> = ({
  scope,
  activeSlot,
  selected,
  intensity,
  onScopeChange,
  onSelect,
  onIntensityChange,
  locked = false,
  onUnlockClick,
}) => {
  const [category, setCategory] = useState<FilterCategoryId>('featured');
  const [featuredIds, setFeaturedIds] = useState<PhotoFilterId[]>(DEFAULT_FEATURED_FILTER_IDS);
  const [disabledIds, setDisabledIds] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');

  useEffect(() => {
    let active = true;
    void fetchCatalogSync().then((synced) => {
      if (!active || !synced?.filterOverrides?.length) return;
      const featured = synced.filterOverrides
        .filter((f) => f.isActive && f.isFeatured)
        .sort((a, b) => (a.featuredOrder || 999) - (b.featuredOrder || 999))
        .map((f) => f.filterId as PhotoFilterId);
      if (featured.length > 0) setFeaturedIds(featured);
      const disabled = new Set(
        synced.filterOverrides.filter((f) => !f.isActive).map((f) => f.filterId),
      );
      setDisabledIds(disabled);
    });
    return () => {
      active = false;
    };
  }, []);

  const selectedEntry = useMemo(() => getFilterById(selected), [selected]);
  const filteredEntries = useMemo(
    () =>
      searchFilters(query, category, featuredIds).filter(
        (entry) => entry.id === 'normal' || !disabledIds.has(entry.id),
      ),
    [query, category, featuredIds, disabledIds],
  );

  const handleSafeSelect = (filterId: PhotoFilterId) => {
    if (locked) return;
    onSelect(filterId);
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Scope & Active Filter Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <BrickCategoryButton
            label={id.editor.filters.allPhotos}
            color="yellow"
            size="xs"
            studCount={2}
            active={scope === 'all'}
            onClick={() => onScopeChange('all')}
          />
          <BrickCategoryButton
            label={id.editor.filters.selectedPhoto(activeSlot + 1)}
            color="purple"
            size="xs"
            studCount={2}
            active={scope === 'slot'}
            onClick={() => onScopeChange('slot')}
          />
        </div>

        <span className="bg-[#FFCC13] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#17222C]">
          {selectedEntry.name}
          {selectedEntry.supportsIntensity ? ` · ${Math.round(intensity)}%` : ''}
        </span>
      </div>

      {/* Search + Intensity Row */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label
          style={{
            backgroundColor: '#054E78',
            boxShadow: 'inset 2px 2px 4px rgba(3,35,58,0.45)',
          }}
          className="relative flex items-center"
        >
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#B9DCF4]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={id.editor.filters.searchPlaceholder}
            aria-label={id.editor.filters.searchAria}
            className="w-full border-0 bg-transparent py-1.5 pl-8 pr-7 text-xs font-bold text-[#FFF9EB] placeholder:text-[#A8D1EC] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={id.editor.filters.clearSearchAria}
              className="absolute right-2 text-[#FFE673] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </label>

        <div className="flex items-center gap-2 bg-[#054E78] px-2.5 py-1.5">
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#FFE673]" />
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#CBE6FA]">
            {id.editor.filters.intensity}
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            disabled={!selectedEntry.supportsIntensity}
            value={selectedEntry.supportsIntensity ? intensity : 0}
            onChange={(e) => onIntensityChange(Number(e.target.value))}
            aria-label={id.editor.filters.intensityAria}
            className="min-w-0 flex-1 accent-[#FFCC13] disabled:opacity-40"
          />
          <span className="w-9 text-right font-mono text-xs font-extrabold text-[#FFF9EB]">
            {selectedEntry.supportsIntensity ? `${Math.round(intensity)}%` : '0%'}
          </span>
        </div>
      </div>

      {/* Category Bricks */}
      <div className="flex flex-wrap items-center gap-2">
        {FILTER_CATEGORIES.map((cat) => (
          <div key={cat.id} className="relative inline-flex items-center">
            <BrickCategoryButton
              label={
                cat.id === 'featured'
                  ? 'Paling Populer'
                  : getFilterCategoryLabel(cat.id, cat.label)
              }
              color={cat.brickTone}
              size="xs"
              studCount={2}
              active={category === cat.id}
              onClick={() => setCategory(cat.id)}
            />
            {cat.id === 'featured' && (
              <span
                data-testid="featured-category-badge"
                className="pointer-events-none -ml-2 -mt-6 z-10 bg-[#E52420] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-white shadow"
              >
                POPULER
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Compact Scrollable Grid + Optional Translucent Locked Overlay (for Basic package) */}
      <div className="relative">
        {filteredEntries.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#054E78] p-4 text-xs font-bold text-[#CBE6FA]">
            <span>{id.editor.filters.noMatch(query)}</span>
            <BrickButton
              label={id.editor.filters.showAll}
              color="yellow"
              size="xs"
              studCount={2}
              studRows={1}
              onClick={() => {
                setQuery('');
                setCategory('all');
              }}
            />
          </div>
        ) : (
          <div
            aria-label={id.editor.filters.gridAria}
            className="grid grid-cols-3 gap-2.5 sm:grid-cols-4"
          >
            {filteredEntries.map((entry) => (
              <CompactFilterTile
                key={entry.id}
                entry={entry}
                selected={!locked && selected === entry.id}
                onSelect={handleSafeSelect}
              />
            ))}
          </div>
        )}

        {locked && (
          <div
            data-testid="filter-locked-overlay"
            style={{ backgroundColor: 'rgba(0, 0, 0, 0.56)' }}
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 p-4 text-center"
          >
            <div className="flex h-12 w-12 items-center justify-center bg-[#FFCC13] text-[#17222C] shadow-[0_6px_16px_rgba(0,0,0,0.45)]">
              <Lock className="h-7 w-7" />
            </div>
            <div className="font-display text-base font-black uppercase tracking-wider text-[#FFCC13] drop-shadow">
              FILTER TERKUNCI
            </div>
            <p className="max-w-xs text-xs font-bold text-white drop-shadow">
              Buka akses seluruh koleksi filter CekrekLabs
            </p>
            {onUnlockClick && (
              <div className="mt-1">
                <BrickButton
                  testId="unlock-filters-cta"
                  label="UNLOCK +5K"
                  color="yellow"
                  studCount={3}
                  studRows={1}
                  size="sm"
                  icon={<Lock className="h-3.5 w-3.5" />}
                  onClick={onUnlockClick}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

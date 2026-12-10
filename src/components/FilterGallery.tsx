import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Grid3X3, Lock, Rows3, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  BrickButton,
  BrickCategoryButton,
  BrickStud,
  getBrickColorSpec,
  type BrickColorState,
} from './brick-system';
import {
  DEFAULT_FEATURED_FILTER_IDS,
  FILTER_CATEGORIES,
  getFilterById,
  searchFilters,
} from '../features/filters/registry';
import { fetchCatalogSync } from '../features/catalog/catalogSync';
import {
  getCachedFilterThumbnail,
  requestFilterThumbnail,
} from '../features/filters/thumbnailCache';
import { getExampleImageUrl } from '../features/filters/exampleImage';
import type { FilterCategoryId, FilterRegistryEntry, PhotoFilterId } from '../features/filters/types';
import { useSessionStore } from '../state/session';
import { playBrickSnap } from '../utils/sound';
import { getFilterCategoryLabel, id } from '../i18n';

interface FilterCardProps {
  entry: FilterRegistryEntry;
  selected: boolean;
  onSelect: (id: PhotoFilterId) => void;
}

const FilterCard: React.FC<FilterCardProps> = ({ entry, selected, onSelect }) => {
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const [hovered, setHovered] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => getCachedFilterThumbnail(entry.id));
  const [visible, setVisible] = useState(false);
  const cardRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || visible) return;

    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '180px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible || thumbUrl) return;
    return requestFilterThumbnail(entry.id, (url) => {
      setThumbUrl(url);
    });
  }, [entry.id, thumbUrl, visible]);

  const colorState: BrickColorState = selected ? 'vivid' : hovered ? 'hover' : 'muted';
  const p = getBrickColorSpec(entry.brickTone, colorState);

  return (
    <button
      ref={cardRef}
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
          ? `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}, 0 8px 16px rgba(4,28,52,0.34)`
          : hovered
            ? `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}, 0 6px 12px rgba(4,28,52,0.28)`
            : `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}, 3px 4px 6px rgba(4,28,52,0.22)`,
      }}
      className={`plastic-grain group relative flex w-[112px] shrink-0 cursor-pointer flex-col border-0 p-1.5 pt-4 text-center transition-all duration-[200ms] ease-out active:translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB] ${selected || hovered ? '-translate-y-1' : ''
        }`}
    >
      {/* 2 Raised 3-Color BrickStuds with inner highlight + outer bottom-right shadow */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-2 right-2 top-0.5 flex justify-around"
      >
        <BrickStud baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={15} elevation="low" />
        <BrickStud baseColor={p.main} highlightColor={p.highlight} shadowColor={p.shadow} size={15} elevation="low" />
      </span>

      {/* Filter Thumbnail rendered via Unified Filter Engine using assets/example.png */}
      <div className="relative h-[68px] w-full overflow-hidden bg-[#17222C]">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={id.editor.filters.previewAlt(entry.name)}
            className="h-full w-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#066296] text-[10px] font-bold text-[#CBE6FA]">
            {id.common.loading}
          </div>
        )}
      </div>

      <span className="mt-1.5 line-clamp-1 text-[10px] font-extrabold uppercase tracking-wider">
        {entry.name}
      </span>
    </button>
  );
};

export interface FilterGalleryProps {
  selected: PhotoFilterId;
  intensity: number;
  onSelect: (id: PhotoFilterId) => void;
  onIntensityChange: (intensity: number) => void;
  headerActions?: React.ReactNode;
  title?: string;
  compact?: boolean;
  locked?: boolean;
  onUnlockClick?: () => void;
}

export const FilterGallery: React.FC<FilterGalleryProps> = ({
  selected,
  intensity,
  onSelect,
  onIntensityChange,
  headerActions,
  title = 'Galeri Filter',
  locked = false,
  onUnlockClick,
}) => {
  const [category, setCategory] = useState<FilterCategoryId>('featured');
  const [featuredIds, setFeaturedIds] = useState<PhotoFilterId[]>(DEFAULT_FEATURED_FILTER_IDS);
  const [disabledIds, setDisabledIds] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const carouselRef = useRef<HTMLDivElement | null>(null);

  // Sync featured & active filters from Admin Dashboard (`/api/catalog/sync`)
  useEffect(() => {
    let active = true;
    void fetchCatalogSync().then((synced) => {
      if (!active || !synced?.filterOverrides?.length) return;
      const featured = synced.filterOverrides
        .filter((f) => f.isActive && f.isFeatured)
        .sort((a, b) => (a.featuredOrder || 999) - (b.featuredOrder || 999))
        .map((f) => f.filterId as PhotoFilterId);
      if (featured.length > 0) {
        setFeaturedIds(featured);
      }
      setDisabledIds(
        new Set(synced.filterOverrides.filter((f) => !f.isActive).map((f) => f.filterId)),
      );
    });
    return () => {
      active = false;
    };
  }, []);

  const hasExampleFile = useMemo(() => Boolean(getExampleImageUrl()), []);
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

  const scrollCarousel = (delta: number) => {
    carouselRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <section
      aria-label="Galeri Filter foto"
      style={{
        backgroundColor: '#066296',
        boxShadow:
          'inset 2px 2px 0 rgba(135,206,255,0.28), inset -2px -3px 0 rgba(3,48,82,0.62), 0 12px 24px rgba(4,28,52,0.3)',
      }}
      className="plastic-grain flex flex-col gap-4 p-4 text-[#FFF9EB] sm:p-5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="font-display text-base font-bold uppercase tracking-wider text-[#FFF9EB] sm:text-lg">
            {title}
          </h2>
          <span className="bg-[#FFCC13] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#17222C]">
            {selectedEntry.name}
            {selectedEntry.supportsIntensity ? ` · ${Math.round(intensity)}%` : ''}
          </span>
          <span className="text-[11px] font-bold text-[#CBE6FA]">
            {filteredEntries.length} Filter
          </span>
          {!hasExampleFile && (
            <span className="bg-[#054E78] px-2 py-0.5 text-[10px] font-bold text-[#FFE673]">
              Contoh pratinjau bawaan
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {headerActions}
          <BrickButton
            label={expanded ? 'Karousel' : 'Lihat Semua'}
            color="yellow"
            studCount={2}
            studRows={1}
            size="xs"
            icon={expanded ? <Rows3 className="h-3.5 w-3.5" /> : <Grid3X3 className="h-3.5 w-3.5" />}
            onClick={() => setExpanded((v) => !v)}
          />
        </div>
      </div>

      {/* Category Bricks + Search + Intensity Slider */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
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

        <div className="flex flex-wrap items-center gap-3">
          {/* Search Filter */}
          <label
            style={{
              backgroundColor: '#054E78',
              boxShadow: 'inset 2px 2px 4px rgba(3,35,58,0.45)',
            }}
            className="relative flex w-48 items-center sm:w-56"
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

          {/* Filter Intensity 0–100% */}
          <div className="flex items-center gap-2 bg-[#054E78] px-2.5 py-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#FFE673]" />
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
              className="w-24 accent-[#FFCC13] disabled:opacity-40 sm:w-28"
            />
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              disabled={!selectedEntry.supportsIntensity}
              value={selectedEntry.supportsIntensity ? Math.round(intensity) : 0}
              onChange={(e) =>
                onIntensityChange(Math.min(100, Math.max(0, Number(e.target.value) || 0)))
              }
              aria-label={id.editor.filters.intensityAria}
              className="w-12 border-0 bg-[#033A5C] px-1.5 py-0.5 text-center font-mono text-xs font-extrabold text-[#FFF9EB] disabled:opacity-40"
            />
            <span className="text-[11px] font-bold text-[#CBE6FA]">%</span>
          </div>
        </div>
      </div>

      {/* Filter Cards + Optional Translucent Locked Overlay (for Basic package) */}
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
        ) : expanded ? (
          <div
            style={{ gap: 'var(--filter-thumb-gap)' }}
            className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-9 xl:grid-cols-11"
          >
            {filteredEntries.map((entry) => (
              <FilterCard
                key={entry.id}
                entry={entry}
                selected={!locked && selected === entry.id}
                onSelect={handleSafeSelect}
              />
            ))}
          </div>
        ) : (
          <div className="relative flex items-center gap-2">
            <BrickButton
              label=""
              ariaLabel="Geser Filter ke kiri"
              color="blue"
              studCount={1}
              studRows={1}
              size="xs"
              icon={<ChevronLeft className="h-4 w-4" />}
              onClick={() => scrollCarousel(-360)}
              className="hidden shrink-0 sm:inline-flex"
            />

            <div
              ref={carouselRef}
              style={{ gap: 'var(--filter-thumb-gap)' }}
              className="no-scrollbar flex flex-1 items-stretch overflow-x-auto py-1.5"
            >
              {filteredEntries.map((entry) => (
                <FilterCard
                  key={entry.id}
                  entry={entry}
                  selected={!locked && selected === entry.id}
                  onSelect={handleSafeSelect}
                />
              ))}
            </div>

            <BrickButton
              label=""
              ariaLabel="Geser Filter ke kanan"
              color="blue"
              studCount={1}
              studRows={1}
              size="xs"
              icon={<ChevronRight className="h-4 w-4" />}
              onClick={() => scrollCarousel(360)}
              className="hidden shrink-0 sm:inline-flex"
            />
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
    </section>
  );
};

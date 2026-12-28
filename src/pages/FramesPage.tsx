import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Heart, Search, Shuffle } from 'lucide-react';
import {
  BaseplateBoard,
  BrickButton,
  BrickCategoryButton,
  FrameCard,
  FrameDisplay,
  type BrickTone,
} from '../components/brick-system';
import {
  FRAME_MANIFEST,
  getAvailableSlotCounts,
  isFrameCompatibleWithIdolOverlay,
  registerSyncedCustomFrames,
} from '../features/frames/manifest';
import { fetchCatalogSync } from '../features/catalog/catalogSync';
import { useIdolStore } from '../features/idols/store/idolStore';
import { useSessionStore } from '../state/session';
import { playBrickSnap } from '../utils/sound';
import { getCategoryLabel, id } from '../i18n';

const SLOT_TONES: Record<number, BrickTone> = {
  2: 'red',
  3: 'green',
  4: 'yellow',
  5: 'orange',
  8: 'purple',
};

export const FramesPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const selectFrame = useSessionStore((s) => s.selectFrame);
  const setPhase = useSessionStore((s) => s.setPhase);
  const favoriteFrameIds = useSessionStore((s) => s.favoriteFrameIds);
  const toggleFavoriteFrame = useSessionStore((s) => s.toggleFavoriteFrame);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);

  // Category & Subcategory live in URL query params for Browser Back/Forward support
  const activeCategory = searchParams.get('category') || null;
  const activeSubcategory = searchParams.get('subcategory') || null;

  const [slotFilter, setSlotFilter] = useState<number | 'all'>('all');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [search, setSearch] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  // Do not paint the bundled startup catalog while the authoritative Admin
  // catalog is still in flight. Showing it briefly makes removed/changed
  // frames look like they came back from cache after payment.
  const [catalogFrames, setCatalogFrames] = useState(() => [] as typeof FRAME_MANIFEST);
  const [catalogReady, setCatalogReady] = useState(false);

  // Sync admin-published custom frames from `/api/catalog/sync`
  useEffect(() => {
    let active = true;
    void fetchCatalogSync().then((synced) => {
      if (!active) return;
      if (synced && Array.isArray(synced.customFrames)) {
        registerSyncedCustomFrames(synced.customFrames);
      }
      // A network failure may deliberately fall back to the last in-memory
      // catalog, but only after the live request has settled—never during it.
      setCatalogFrames([...FRAME_MANIFEST]);
      setCatalogReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setPhase('browsing');
    const highlight = searchParams.get('highlight');
    if (highlight && catalogFrames.some((f) => f.id === highlight)) {
      setPreviewId(highlight);
    }
  }, [catalogFrames, setPhase, searchParams]);

  const slotCounts = useMemo(() => getAvailableSlotCounts(catalogFrames), [catalogFrames]);

  const filteredFrames = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = catalogFrames.filter((frame) => {
      if (activeCategory && frame.category.toLowerCase() !== activeCategory.toLowerCase()) {
        return false;
      }
      if (
        activeSubcategory &&
        (frame.subcategory ?? '').toLowerCase() !== activeSubcategory.toLowerCase()
      ) {
        return false;
      }
      if (slotFilter !== 'all' && frame.slots.length !== slotFilter) return false;
      if (onlyFavorites && !favoriteFrameIds.includes(frame.id)) return false;
      if (q) {
        const haystack = [
          frame.name,
          frame.category,
          frame.subcategory ?? '',
          ...(frame.tags ?? []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const fa = a.isFeatured ? 0 : 1;
      const fb = b.isFeatured ? 0 : 1;
      return fa - fb;
    });
  }, [activeCategory, activeSubcategory, slotFilter, onlyFavorites, favoriteFrameIds, search, catalogFrames]);

  useEffect(() => {
    if (previewId && !filteredFrames.some((f) => f.id === previewId)) {
      setPreviewId(null);
    }
  }, [filteredFrames, previewId]);

  const selectedFrame = useMemo(
    () => filteredFrames.find((f) => f.id === previewId) ?? null,
    [filteredFrames, previewId],
  );

  const pageTitle = activeSubcategory
    ? id.frames.titleCategory(getCategoryLabel(activeSubcategory))
    : activeCategory
      ? id.frames.titleCategory(getCategoryLabel(activeCategory))
      : id.frames.titleAll;

  const setCategoryFilter = (cat?: string, subcat?: string) => {
    const next = new URLSearchParams();
    if (cat) next.set('category', cat);
    if (subcat) next.set('subcategory', subcat);
    setSearchParams(next);
  };

  const handleRandomFrame = () => {
    if (filteredFrames.length === 0) return;
    const pool =
      filteredFrames.length > 1
        ? filteredFrames.filter((f) => f.id !== previewId)
        : filteredFrames;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    playBrickSnap(soundEnabled);
    setPreviewId(chosen.id);
  };

  const handleConfirmFrame = () => {
    if (!selectedFrame) return;
    selectFrame(selectedFrame.id);
    if (!isFrameCompatibleWithIdolOverlay(selectedFrame)) {
      useIdolStore.getState().resetIdolSession();
    }
    navigate('/booth');
  };

  if (!catalogReady) {
    return (
      <BaseplateBoard className="gap-5 lg:gap-6">
        <div className="flex items-center gap-6">
          <BrickButton
            label={id.common.backUpper}
            color="red"
            studCount={2}
            studRows={2}
            size="sm"
            icon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => navigate('/')}
          />
          <div
            data-testid="frame-catalog-loading"
            role="status"
            className="bg-[#055B8C] px-6 py-5 text-base font-extrabold text-[#FFF9EB] shadow-[0_12px_24px_rgba(4,28,52,0.32)]"
          >
            Memuat bingkai terbaru dari panel admin…
          </div>
        </div>
      </BaseplateBoard>
    );
  }

  return (
    <BaseplateBoard className="gap-5 lg:gap-6">
      {/* COMPACT HEADER BAR: Back + Dynamic Breadcrumb + Dynamic Title & Count */}
      <div className="flex flex-wrap items-center gap-6">
        <BrickButton
          label={id.common.backUpper}
          color="red"
          studCount={2}
          studRows={2}
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={() => navigate('/')}
        />
        <div className="min-w-0">
          {/* Interactive Hierarchical Breadcrumb */}
          <nav
            aria-label={id.frames.breadcrumbAria}
            className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold uppercase tracking-widest text-[#FFE673] drop-shadow-[0_1px_2px_rgba(4,28,52,0.45)]"
          >
            <button
              type="button"
              onClick={() => setCategoryFilter()}
              className="cursor-pointer border-0 bg-transparent p-0 text-current hover:underline"
            >
              {id.frames.allFrames}
            </button>
            {activeCategory && (
              <>
                <ChevronRight className="h-3.5 w-3.5 opacity-80" />
                <button
                  type="button"
                  onClick={() => setCategoryFilter(activeCategory)}
                  className="cursor-pointer border-0 bg-transparent p-0 text-current hover:underline"
                >
                  {getCategoryLabel(activeCategory)}
                </button>
              </>
            )}
            {activeSubcategory && (
              <>
                <ChevronRight className="h-3.5 w-3.5 opacity-80" />
                <span className="text-[#FFF9EB]">{getCategoryLabel(activeSubcategory)}</span>
              </>
            )}
          </nav>

          <div className="mt-0.5 flex flex-wrap items-baseline gap-3">
            <h1 className="text-2xl font-extrabold text-[#FFF9EB] drop-shadow-[0_2px_4px_rgba(4,28,52,0.45)] sm:text-3xl">
              {pageTitle}
            </h1>
            <span className="text-xs font-bold text-[#CBE6FA]">
              {id.frames.countSummary(filteredFrames.length, catalogFrames.length)}
            </span>
          </div>
        </div>
      </div>

      {/* STREAMLINED FILTER ROW: Slot Bricks + Favorites + Search (no duplicate Category row!) */}
      <section aria-label={id.frames.filtersAria} className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex flex-wrap items-center gap-5">
          <BrickCategoryButton
            label={id.frames.allSlots}
            active={slotFilter === 'all'}
            color="blue"
            onClick={() => setSlotFilter('all')}
          />
          {slotCounts.map((count) => (
            <BrickCategoryButton
              key={count}
              label={id.common.photos(count)}
              active={slotFilter === count}
              color={SLOT_TONES[count] ?? 'green'}
              onClick={() => setSlotFilter(count)}
            />
          ))}
          <BrickCategoryButton
            label={id.frames.favorites(favoriteFrameIds.length)}
            active={onlyFavorites}
            color="red"
            icon={<Heart className={`h-3.5 w-3.5 ${onlyFavorites ? 'fill-current' : ''}`} />}
            onClick={() => setOnlyFavorites((v) => !v)}
          />
        </div>

        <label
          style={{
            backgroundColor: '#055B8C',
            boxShadow:
              'inset 2px 2px 4px rgba(3, 35, 58, 0.45), 0 6px 14px rgba(4, 28, 52, 0.24)',
          }}
          className="plastic-grain relative flex w-full items-center sm:w-72"
        >
          <Search className="pointer-events-none absolute left-4 h-4 w-4 text-[#B9DCF4]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={id.frames.searchPlaceholder}
            aria-label={id.frames.searchAria}
            className="w-full border-0 bg-transparent py-3.5 pl-11 pr-4 text-sm font-bold text-[#FFF9EB] placeholder:text-[#A8D1EC] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
          />
        </label>
      </section>

      {/* MAIN SPLIT: ~72% Natural-Flow Frame Catalogue + ~28% Compact Sticky Preview Panel */}
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,72fr)_minmax(270px,28fr)] lg:gap-8">
        {/* LEFT (~72%): Natural full-height catalogue */}
        <div className="min-w-0">
          {filteredFrames.length === 0 ? (
            <div
              style={{
                backgroundColor: '#066296',
                boxShadow:
                  'inset 2px 2px 0 rgba(135,206,255,0.28), inset -2px -3px 0 rgba(3,48,82,0.6), 0 14px 28px rgba(4,28,52,0.32)',
              }}
              className="plastic-grain flex flex-col items-center gap-6 p-12 text-center"
            >
              <p className="text-xl font-extrabold text-[#FFF9EB]">
                {id.frames.emptyMessage}
              </p>
              <BrickButton
                label={id.frames.showAllCta}
                color="red"
                studCount={4}
                size="md"
                onClick={() => {
                  setCategoryFilter();
                  setSlotFilter('all');
                  setOnlyFavorites(false);
                  setSearch('');
                }}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
              {filteredFrames.map((frame) => (
                <FrameCard
                  key={frame.id}
                  frame={frame}
                  selected={previewId === frame.id}
                  isFavorite={favoriteFrameIds.includes(frame.id)}
                  onSelect={() => {
                    playBrickSnap(soundEnabled);
                    setPreviewId(frame.id);
                  }}
                  onToggleFavorite={() => {
                    playBrickSnap(soundEnabled);
                    toggleFavoriteFrame(frame.id);
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {/* RIGHT (~28%): Compact Sticky Preview Panel */}
        <aside aria-label={id.frames.selectedDetailsAria} className="hidden lg:sticky lg:top-24 lg:block">
          <div
            style={{
              backgroundColor: '#066296',
              boxShadow:
                'inset 2px 2px 0 rgba(135,206,255,0.3), inset -2px -3px 0 rgba(3,48,82,0.65), 0 16px 32px rgba(4,28,52,0.38), 0 6px 12px rgba(4,28,52,0.24)',
            }}
            className="plastic-grain flex flex-col gap-3 p-3.5 text-[#FFF9EB]"
          >
            {selectedFrame ? (
              <div key={selectedFrame.id} className="preview-swap-in flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="bg-[#E52420] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#FFF9EB]">
                    {getCategoryLabel(selectedFrame.subcategory ?? selectedFrame.category)}
                  </span>
                  <span className="text-[11px] font-extrabold text-[#FFE673]">
                    {id.common.photos(selectedFrame.slots.length)}
                  </span>
                </div>

                <FrameDisplay
                  src={selectedFrame.src}
                  alt={id.frames.selectedAlt(selectedFrame.name)}
                  mountColor="yellow"
                  compact
                  maxHeightClass="h-32 xl:h-36"
                />

                <div className="min-w-0">
                  <h2 className="truncate text-base font-extrabold leading-tight text-[#FFF9EB]">
                    {selectedFrame.name}
                  </h2>
                  <p className="mt-0.5 text-[11px] font-bold text-[#CBE6FA]">
                    {id.frames.autoShotsMeta(
                      getCategoryLabel(selectedFrame.category),
                      selectedFrame.slots.length,
                    )}
                  </p>
                  {!isFrameCompatibleWithIdolOverlay(selectedFrame) && (
                    <span className="mt-1.5 inline-block bg-[#7D3AC1] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#FFF9EB]">
                      {id.frames.builtInIdolBadge}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2.5 py-5 text-center">
                <div
                  style={{ boxShadow: '4px 6px 12px rgba(4,28,52,0.28)' }}
                  className="flex h-11 w-11 items-center justify-center bg-[#FFCC13] text-2xl font-extrabold text-[#17222C]"
                >
                  ?
                </div>
                <h2 className="text-base font-extrabold text-[#FFF9EB]">
                  {id.frames.selectPromptTitle}
                </h2>
                <p className="text-xs font-semibold leading-relaxed text-[#CBE6FA]">
                  {id.frames.selectPromptDescPrefix}
                  <strong className="text-[#FFE673]">{id.frames.randomFrameCta}</strong>
                  {id.frames.selectPromptDescSuffix}
                </p>
              </div>
            )}

            <div className="flex flex-col gap-3 pt-1">
              <BrickButton
                label={id.frames.randomFrameCta}
                color="yellow"
                studCount={4}
                studRows={2}
                size="sm"
                icon={<Shuffle className="h-4 w-4" />}
                className="w-full"
                onClick={handleRandomFrame}
                disabled={filteredFrames.length === 0}
              />
              <BrickButton
                label={id.frames.useThisFrameCta}
                color="green"
                studCount={4}
                studRows={2}
                size="sm"
                className="w-full"
                onClick={handleConfirmFrame}
                disabled={!selectedFrame}
              />
            </div>
          </div>
        </aside>
      </div>

      {/* MOBILE / TABLET STICKY BOTTOM ACTION BAR */}
      {selectedFrame && (
        <div
          style={{
            backgroundColor: '#066296',
            boxShadow: '0 -10px 24px rgba(4,28,52,0.38)',
          }}
          className="plastic-grain fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-4 px-4 py-3 text-[#FFF9EB] lg:hidden"
        >
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={selectedFrame.src}
              alt={selectedFrame.name}
              className="h-14 w-auto shrink-0 bg-[#EFE8D8] p-1 object-contain shadow-[0_3px_6px_rgba(4,28,52,0.28)]"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold text-[#FFF9EB]">{selectedFrame.name}</p>
              <p className="text-xs font-bold text-[#FFE673]">
                {getCategoryLabel(selectedFrame.subcategory ?? selectedFrame.category)} ·{' '}
                {id.common.photos(selectedFrame.slots.length)}
              </p>
            </div>
          </div>
          <BrickButton
            label={id.frames.useFrameShortCta}
            color="green"
            studCount={3}
            studRows={1}
            size="sm"
            className="shrink-0"
            onClick={handleConfirmFrame}
          />
        </div>
      )}
    </BaseplateBoard>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Copy,
  FlipHorizontal,
  Heart,
  Layers,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { LegoBrickCard } from '../../../components/LegoBrickCard';
import { BrickButton, BrickCategoryButton } from '../../../components/brick-system';
import {
  BLOCKPHOTO_STICKER_MIME,
  loadStickerFromBlob,
  type LoadedStickerAsset,
} from '../stickerLoader';
import {
  STICKER_OPACITY_MAX,
  STICKER_OPACITY_MIN,
  STICKER_POS_MAX,
  STICKER_POS_MIN,
  STICKER_SCALE_MAX,
  STICKER_SCALE_MIN,
} from '../stickerGeometry';
import { useStickerLibrary, useStickerLibraryStore } from '../store/stickerLibraryStore';
import type { StickerCatalogItem } from '../types';
import type { BuiltInStickerKind, StickerOverlay } from '../../../types/frame';
import { formatNumberId, getStickerCategoryLabel, id } from '../../../i18n';

const BUILTIN_STICKER_OPTIONS: { kind: BuiltInStickerKind; label: string; swatch: string }[] = [
  { kind: 'brick-red', label: id.editor.stickers.builtin['brick-red'], swatch: '#E52420' },
  { kind: 'brick-yellow', label: id.editor.stickers.builtin['brick-yellow'], swatch: '#FFCC13' },
  { kind: 'brick-blue', label: id.editor.stickers.builtin['brick-blue'], swatch: '#0872BE' },
  { kind: 'brick-green', label: id.editor.stickers.builtin['brick-green'], swatch: '#219B20' },
  { kind: 'star', label: id.editor.stickers.builtin.star, swatch: '#FFCC13' },
  { kind: 'heart', label: id.editor.stickers.builtin.heart, swatch: '#E52420' },
  { kind: 'sparkle', label: id.editor.stickers.builtin.sparkle, swatch: '#FFF9EB' },
];

type LibraryTab = 'all' | 'favorites' | 'recent' | 'bricks' | string;

const PAGE_CHUNK = 60;

interface StickerLibraryCardProps {
  stickers: StickerOverlay[];
  selectedStickerId: string | null;
  statusMessage?: string | null;
  errorMessage?: string | null;
  /** When embedded inside a tabbed editor panel, omits outer LegoBrickCard wrapper */
  embedded?: boolean;
  onSelectSticker: (id: string | null) => void;
  onAddCatalogSticker: (item: StickerCatalogItem) => void;
  onAddImageSticker: (asset: LoadedStickerAsset, x?: number, y?: number) => void;
  onAddBuiltInSticker: (kind: BuiltInStickerKind) => void;
  onUpdateSticker: (
    id: string,
    partial: Partial<StickerOverlay>,
    recordHistory?: boolean,
  ) => void;
  onDuplicateSticker: (id: string) => void;
  onReorderSticker: (id: string, direction: 'up' | 'down' | 'front' | 'back') => void;
  onRemoveSticker: (id: string) => void;
  onStatusChange: (msg: string | null, err?: string | null) => void;
}

export const StickerLibraryCard: React.FC<StickerLibraryCardProps> = ({
  stickers,
  selectedStickerId,
  statusMessage,
  errorMessage,
  embedded = false,
  onSelectSticker,
  onAddCatalogSticker,
  onAddImageSticker,
  onAddBuiltInSticker,
  onUpdateSticker,
  onDuplicateSticker,
  onReorderSticker,
  onRemoveSticker,
  onStatusChange,
}) => {
  const { manifest, loading, error } = useStickerLibrary();
  const favoriteIds = useStickerLibraryStore((s) => s.favoriteIds);
  const recentIds = useStickerLibraryStore((s) => s.recentIds);
  const toggleFavorite = useStickerLibraryStore((s) => s.toggleFavorite);
  const recordRecent = useStickerLibraryStore((s) => s.recordRecent);

  const [activeTab, setActiveTab] = useState<LibraryTab>('all');
  const [activeSub, setActiveSub] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_CHUNK);
  const [busy, setBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const stickerMap = useMemo(() => {
    const map = new Map<string, StickerCatalogItem>();
    for (const s of manifest?.stickers ?? []) {
      map.set(s.id, s);
    }
    return map;
  }, [manifest]);

  const activeCategoryMeta = useMemo(
    () => manifest?.categories.find((c) => c.id === activeTab) ?? null,
    [activeTab, manifest],
  );

  const filteredStickers = useMemo(() => {
    if (!manifest || activeTab === 'bricks') return [];

    let pool: StickerCatalogItem[];
    if (activeTab === 'favorites') {
      pool = favoriteIds
        .map((id) => stickerMap.get(id))
        .filter((x): x is StickerCatalogItem => Boolean(x));
    } else if (activeTab === 'recent') {
      pool = recentIds
        .map((id) => stickerMap.get(id))
        .filter((x): x is StickerCatalogItem => Boolean(x));
    } else if (activeTab === 'all') {
      pool = manifest.stickers;
    } else {
      pool = manifest.stickers.filter((s) => s.cat === activeTab);
      if (activeSub !== 'all') {
        pool = pool.filter((s) => s.sub === activeSub);
      }
    }

    const q = query.trim().toLowerCase();
    if (!q) return pool;
    return pool.filter((item) => {
      if (item.cat.includes(q) || item.sub.includes(q)) return true;
      return item.tags.some((t) => t.toLowerCase().includes(q));
    });
  }, [activeSub, activeTab, favoriteIds, manifest, query, recentIds, stickerMap]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(PAGE_CHUNK);
    if (scrollBoxRef.current) {
      scrollBoxRef.current.scrollTop = 0;
    }
  }, [activeTab, activeSub, query]);

  // Progressive lazy loading inside scrollable sticker grid
  useEffect(() => {
    const rootEl = scrollBoxRef.current;
    const targetEl = sentinelRef.current;
    if (!rootEl || !targetEl || visibleCount >= filteredStickers.length) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((v) => Math.min(filteredStickers.length, v + PAGE_CHUNK));
        }
      },
      { root: rootEl, rootMargin: '160px' },
    );

    observer.observe(targetEl);
    return () => observer.disconnect();
  }, [filteredStickers.length, visibleCount]);

  const visibleStickers = useMemo(
    () => filteredStickers.slice(0, visibleCount),
    [filteredStickers, visibleCount],
  );

  const selectedSticker =
    selectedStickerId ? (stickers.find((s) => s.id === selectedStickerId) ?? null) : null;

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setBusy(true);
    onStatusChange(null, null);
    try {
      let added = 0;
      for (const file of Array.from(files)) {
        const asset = await loadStickerFromBlob(file, file.name);
        onAddImageSticker(asset);
        added += 1;
      }
      onStatusChange(id.editor.stickers.addedCustom(added), null);
    } catch (err) {
      onStatusChange(
        null,
        err instanceof Error ? err.message : id.editor.stickers.failedCustom,
      );
    } finally {
      e.target.value = '';
      setBusy(false);
    }
  };

  const zoomPct = selectedSticker ? Math.round(selectedSticker.scale * 100) : 100;
  const posXPct = selectedSticker ? Math.round(selectedSticker.x * 100) : 50;
  const posYPct = selectedSticker ? Math.round(selectedSticker.y * 100) : 50;
  const rotDeg = selectedSticker ? Math.round(selectedSticker.rotation) : 0;
  const opacityPct = selectedSticker ? Math.round((selectedSticker.opacity ?? 1) * 100) : 100;

  const content = (
    <>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Layers className="h-4 w-4 text-[#FFCC13]" />
          <h2 className="font-display text-lg font-bold text-[#FFF9EB]">
            {id.editor.stickers.title}
          </h2>
          {manifest && (
            <span className="bg-[#FFCC13] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#17222C]">
              {id.editor.stickers.countBadge(formatNumberId(manifest.stickers.length))}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <BrickButton
            label={busy ? id.editor.stickers.loadingBtn : id.editor.stickers.uploadPng}
            color="cream"
            studCount={2}
            studRows={1}
            size="xs"
            disabled={busy}
            icon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => fileInputRef.current?.click()}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/webp,image/*"
            multiple
            onChange={(e) => void handleUploadFiles(e)}
            className="sr-only"
            aria-label={id.editor.stickers.uploadInputAria}
          />
        </div>
      </div>

      {/* Search Stickers */}
      <label
        style={{
          backgroundColor: '#054E78',
          boxShadow: 'inset 2px 2px 4px rgba(3,35,58,0.45)',
        }}
        className="relative flex items-center"
      >
        <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#B9DCF4]" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={id.editor.stickers.searchPlaceholder}
          aria-label={id.editor.stickers.searchAria}
          className="w-full border-0 bg-transparent py-2 pl-9 pr-8 text-xs font-bold text-[#FFF9EB] placeholder:text-[#A8D1EC] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={id.editor.stickers.clearSearchAria}
            className="absolute right-2.5 text-[#FFE673] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </label>

      {/* Primary Filter Brick Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <BrickCategoryButton
          label={id.editor.stickers.allStickers(manifest?.stickers.length ?? 0)}
          color="yellow"
          size="xs"
          studCount={2}
          active={activeTab === 'all'}
          onClick={() => {
            setActiveTab('all');
            setActiveSub('all');
          }}
        />
        <BrickCategoryButton
          label={id.editor.stickers.favorites(favoriteIds.length)}
          color="red"
          size="xs"
          studCount={2}
          active={activeTab === 'favorites'}
          icon={<Heart className="h-3 w-3" />}
          onClick={() => {
            setActiveTab('favorites');
            setActiveSub('all');
          }}
        />
        <BrickCategoryButton
          label={id.editor.stickers.recent(recentIds.length)}
          color="green"
          size="xs"
          studCount={2}
          active={activeTab === 'recent'}
          icon={<Clock className="h-3 w-3" />}
          onClick={() => {
            setActiveTab('recent');
            setActiveSub('all');
          }}
        />
        {manifest?.categories.map((cat) => (
          <BrickCategoryButton
            key={cat.id}
            label={`${getStickerCategoryLabel(cat.id, cat.name)} (${cat.count})`}
            color={cat.tone}
            size="xs"
            studCount={2}
            active={activeTab === cat.id}
            onClick={() => {
              setActiveTab(cat.id);
              setActiveSub('all');
            }}
          />
        ))}
        <BrickCategoryButton
          label={id.editor.stickers.legoBricks}
          color="orange"
          size="xs"
          studCount={2}
          active={activeTab === 'bricks'}
          icon={<Sparkles className="h-3 w-3" />}
          onClick={() => {
            setActiveTab('bricks');
            setActiveSub('all');
          }}
        />
      </div>

      {/* Subcategories for Active Category */}
      {activeCategoryMeta && activeCategoryMeta.subcategories.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[#FFF9EB]/15 pt-2">
          <BrickCategoryButton
            label={id.editor.stickers.allInCategory(
              getStickerCategoryLabel(activeCategoryMeta.id, activeCategoryMeta.name),
            )}
            color="cream"
            size="xs"
            studCount={2}
            active={activeSub === 'all'}
            onClick={() => setActiveSub('all')}
          />
          {activeCategoryMeta.subcategories.map((sub) => (
            <BrickCategoryButton
              key={sub.id}
              label={`${sub.name} (${sub.count})`}
              color={activeCategoryMeta.tone}
              size="xs"
              studCount={2}
              active={activeSub === sub.id}
              onClick={() => setActiveSub(sub.id)}
            />
          ))}
        </div>
      )}

      {/* Scrollable Sticker Catalog Area */}
      {activeTab === 'bricks' ? (
        <div className="flex flex-wrap gap-2.5 bg-[#054E78] p-3">
          {BUILTIN_STICKER_OPTIONS.map((opt) => (
            <BrickButton
              key={opt.kind}
              label={`+ ${opt.label}`}
              color="cream"
              studCount={2}
              studRows={1}
              size="xs"
              icon={<span className="h-2.5 w-2.5" style={{ backgroundColor: opt.swatch }} />}
              onClick={() => onAddBuiltInSticker(opt.kind)}
            />
          ))}
        </div>
      ) : (
        <div
          ref={scrollBoxRef}
          aria-label={id.editor.stickers.gridAria}
          className="max-h-[300px] overflow-y-auto bg-[#043D60] p-2.5 shadow-[inset_2px_2px_6px_rgba(2,20,34,0.45)]"
        >
          {loading ? (
            <div className="py-10 text-center text-xs font-extrabold text-[#CBE6FA]">
              {id.editor.stickers.loadingLibrary}
            </div>
          ) : error ? (
            <div className="bg-[#E52420] p-3 text-xs font-bold text-[#FFF9EB]">{error}</div>
          ) : filteredStickers.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-xs font-bold text-[#CBE6FA]">
              <span>
                {activeTab === 'favorites'
                  ? id.editor.stickers.emptyFavorites
                  : activeTab === 'recent'
                    ? id.editor.stickers.emptyRecent
                    : id.editor.stickers.emptySearch}
              </span>
              {(query || activeTab !== 'all') && (
                <BrickButton
                  label={id.editor.stickers.showAll}
                  color="yellow"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  onClick={() => {
                    setQuery('');
                    setActiveTab('all');
                    setActiveSub('all');
                  }}
                />
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-5 md:grid-cols-6">
                {visibleStickers.map((item) => {
                  const isFav = favoriteIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = 'copy';
                        e.dataTransfer.setData(
                          BLOCKPHOTO_STICKER_MIME,
                          JSON.stringify({
                            id: item.id,
                            src: item.src,
                            name: `Stiker ${item.cat}`,
                            w: item.w,
                            h: item.h,
                          }),
                        );
                        e.dataTransfer.setData('text/uri-list', item.src);
                        recordRecent(item.id);
                      }}
                      className="group relative flex aspect-square items-center justify-center bg-[#06588A] p-1.5 transition-transform duration-150 hover:-translate-y-0.5 hover:bg-[#086CA8]"
                    >
                      <button
                        type="button"
                        onClick={() => onAddCatalogSticker(item)}
                        aria-label={id.editor.stickers.addStickerAria(item.sub)}
                        title={id.editor.stickers.addStickerTitle}
                        className="flex h-full w-full cursor-pointer items-center justify-center border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFCC13]"
                      >
                        <img
                          src={item.thumb}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          className="h-full w-full object-contain"
                        />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavorite(item.id);
                        }}
                        aria-label={
                          isFav ? id.editor.stickers.favRemoveAria : id.editor.stickers.favAddAria
                        }
                        className={`absolute right-1 top-1 flex h-5 w-5 items-center justify-center transition-opacity ${
                          isFav
                            ? 'bg-[#E52420] text-[#FFF9EB] opacity-100'
                            : 'bg-[#033A5C]/80 text-[#CBE6FA] opacity-0 group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        <Heart className={`h-3 w-3 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>

              {visibleCount < filteredStickers.length && (
                <div ref={sentinelRef} className="mt-3 flex justify-center">
                  <BrickButton
                    label={id.editor.stickers.loadMore(filteredStickers.length - visibleCount)}
                    color="yellow"
                    studCount={3}
                    studRows={1}
                    size="xs"
                    onClick={() =>
                      setVisibleCount((v) => Math.min(filteredStickers.length, v + PAGE_CHUNK))
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Status / Error Banner */}
      {statusMessage && (
        <div role="status" aria-live="polite" className="bg-[#219B20] px-3 py-2 text-xs font-bold text-[#FFF9EB]">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div role="alert" className="bg-[#E52420] px-3 py-2 text-xs font-bold text-[#FFF9EB]">
          {errorMessage}
        </div>
      )}

      {/* Active Sticker Layers & Transform Editor */}
      {stickers.length > 0 && (
        <div
          data-sticker-controls="true"
          className="flex flex-col gap-3 border-t border-[#FFF9EB]/15 pt-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673]">
              {id.editor.stickers.activeLayers(stickers.length)}
            </span>
            <span className="text-[10px] font-bold text-[#CBE6FA]">
              {id.editor.stickers.dragHint}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {stickers.map((s, idx) => {
              const active = selectedSticker?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSticker(s.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-extrabold transition-colors ${
                    active
                      ? 'bg-[#FFCC13] text-[#17222C]'
                      : 'bg-[#054E78] text-[#FFF9EB] hover:bg-[#085A8B]'
                  }`}
                >
                  {s.kind === 'image' && s.src && (
                    <img src={s.src} alt="" className="h-4 w-4 object-contain" />
                  )}
                  <span>#{idx + 1}</span>
                </button>
              );
            })}
          </div>

          {selectedSticker && (
            <div className="flex flex-col gap-2.5 bg-[#054E78] p-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-[11px] font-extrabold text-[#FFE673]">
                  <span className="flex items-center justify-between">
                    <span>{id.editor.stickers.zoom}</span>
                    <span className="flex items-center gap-1 font-mono text-[#FFF9EB]">
                      <input
                        type="number"
                        min={20}
                        max={300}
                        step={1}
                        aria-label={id.editor.stickers.zoomAria}
                        value={zoomPct}
                        onChange={(e) => {
                          const v = Math.min(
                            STICKER_SCALE_MAX * 100,
                            Math.max(STICKER_SCALE_MIN * 100, Number(e.target.value) || 100),
                          );
                          onUpdateSticker(
                            selectedSticker.id,
                            { scale: Number((v / 100).toFixed(2)) },
                            true,
                          );
                        }}
                        className="w-12 bg-[#033A5C] px-1 py-0.5 text-center text-xs font-extrabold text-[#FFF9EB]"
                      />
                      %
                    </span>
                  </span>
                  <input
                    type="range"
                    min={20}
                    max={300}
                    step={1}
                    aria-label={id.editor.stickers.zoomSliderAria}
                    value={zoomPct}
                    onChange={(e) =>
                      onUpdateSticker(selectedSticker.id, {
                        scale: Number((Number(e.target.value) / 100).toFixed(2)),
                      })
                    }
                    className="w-full accent-[#FFCC13]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-extrabold text-[#FFE673]">
                  <span className="flex items-center justify-between">
                    <span>{id.editor.stickers.opacity}</span>
                    <span className="flex items-center gap-1 font-mono text-[#FFF9EB]">
                      <input
                        type="number"
                        min={10}
                        max={100}
                        step={1}
                        aria-label={id.editor.stickers.opacityAria}
                        value={opacityPct}
                        onChange={(e) => {
                          const v = Math.min(
                            STICKER_OPACITY_MAX * 100,
                            Math.max(STICKER_OPACITY_MIN * 100, Number(e.target.value) || 100),
                          );
                          onUpdateSticker(
                            selectedSticker.id,
                            { opacity: Number((v / 100).toFixed(2)) },
                            true,
                          );
                        }}
                        className="w-12 bg-[#033A5C] px-1 py-0.5 text-center text-xs font-extrabold text-[#FFF9EB]"
                      />
                      %
                    </span>
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={1}
                    aria-label={id.editor.stickers.opacitySliderAria}
                    value={opacityPct}
                    onChange={(e) =>
                      onUpdateSticker(selectedSticker.id, {
                        opacity: Number((Number(e.target.value) / 100).toFixed(2)),
                      })
                    }
                    className="w-full accent-[#FFCC13]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-extrabold text-[#FFE673]">
                  <span className="flex items-center justify-between">
                    <span>{id.editor.stickers.positionX}</span>
                    <span className="flex items-center gap-1 font-mono text-[#FFF9EB]">
                      <input
                        type="number"
                        min={-10}
                        max={110}
                        step={1}
                        aria-label={id.editor.stickers.posXAria}
                        value={posXPct}
                        onChange={(e) => {
                          const v = Math.min(
                            STICKER_POS_MAX * 100,
                            Math.max(STICKER_POS_MIN * 100, Number(e.target.value) || 0),
                          );
                          onUpdateSticker(
                            selectedSticker.id,
                            { x: Number((v / 100).toFixed(3)) },
                            true,
                          );
                        }}
                        className="w-12 bg-[#033A5C] px-1 py-0.5 text-center text-xs font-extrabold text-[#FFF9EB]"
                      />
                      %
                    </span>
                  </span>
                  <input
                    type="range"
                    min={-10}
                    max={110}
                    step={1}
                    aria-label={id.editor.stickers.posXSliderAria}
                    value={posXPct}
                    onChange={(e) =>
                      onUpdateSticker(selectedSticker.id, {
                        x: Number((Number(e.target.value) / 100).toFixed(3)),
                      })
                    }
                    className="w-full accent-[#FFCC13]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-extrabold text-[#FFE673]">
                  <span className="flex items-center justify-between">
                    <span>{id.editor.stickers.positionY}</span>
                    <span className="flex items-center gap-1 font-mono text-[#FFF9EB]">
                      <input
                        type="number"
                        min={-10}
                        max={110}
                        step={1}
                        aria-label={id.editor.stickers.posYAria}
                        value={posYPct}
                        onChange={(e) => {
                          const v = Math.min(
                            STICKER_POS_MAX * 100,
                            Math.max(STICKER_POS_MIN * 100, Number(e.target.value) || 0),
                          );
                          onUpdateSticker(
                            selectedSticker.id,
                            { y: Number((v / 100).toFixed(3)) },
                            true,
                          );
                        }}
                        className="w-12 bg-[#033A5C] px-1 py-0.5 text-center text-xs font-extrabold text-[#FFF9EB]"
                      />
                      %
                    </span>
                  </span>
                  <input
                    type="range"
                    min={-10}
                    max={110}
                    step={1}
                    aria-label={id.editor.stickers.posYSliderAria}
                    value={posYPct}
                    onChange={(e) =>
                      onUpdateSticker(selectedSticker.id, {
                        y: Number((Number(e.target.value) / 100).toFixed(3)),
                      })
                    }
                    className="w-full accent-[#FFCC13]"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-[11px] font-extrabold text-[#FFE673]">
                <span className="flex items-center justify-between">
                  <span>{id.editor.stickers.rotate}</span>
                  <span className="flex items-center gap-1 font-mono text-[#FFF9EB]">
                    <input
                      type="number"
                      min={-180}
                      max={180}
                      step={1}
                      aria-label={id.editor.stickers.rotateAria}
                      value={rotDeg}
                      onChange={(e) => {
                        const v = Math.min(180, Math.max(-180, Number(e.target.value) || 0));
                        onUpdateSticker(selectedSticker.id, { rotation: v }, true);
                      }}
                      className="w-14 bg-[#033A5C] px-1 py-0.5 text-center text-xs font-extrabold text-[#FFF9EB]"
                    />
                    °
                  </span>
                </span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  aria-label={id.editor.stickers.rotateSliderAria}
                  value={rotDeg}
                  onChange={(e) =>
                    onUpdateSticker(selectedSticker.id, { rotation: Number(e.target.value) })
                  }
                  className="w-full accent-[#FFCC13]"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <BrickButton
                  label={id.editor.stickers.flip}
                  color="purple"
                  selectable
                  selected={Boolean(selectedSticker.flipped)}
                  studCount={2}
                  studRows={1}
                  size="xs"
                  icon={<FlipHorizontal className="h-3.5 w-3.5" />}
                  onClick={() =>
                    onUpdateSticker(
                      selectedSticker.id,
                      { flipped: !selectedSticker.flipped },
                      true,
                    )
                  }
                />
                <BrickButton
                  label={id.editor.stickers.duplicate}
                  color="yellow"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  icon={<Copy className="h-3.5 w-3.5" />}
                  onClick={() => onDuplicateSticker(selectedSticker.id)}
                />
                <BrickButton
                  label={id.editor.stickers.forward}
                  color="blue"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  icon={<ArrowUp className="h-3.5 w-3.5" />}
                  onClick={() => onReorderSticker(selectedSticker.id, 'up')}
                />
                <BrickButton
                  label={id.editor.stickers.backward}
                  color="blue"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  icon={<ArrowDown className="h-3.5 w-3.5" />}
                  onClick={() => onReorderSticker(selectedSticker.id, 'down')}
                />
                <BrickButton
                  label={id.editor.stickers.front}
                  color="green"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  onClick={() => onReorderSticker(selectedSticker.id, 'front')}
                />
                <BrickButton
                  label={id.editor.stickers.back}
                  color="orange"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  onClick={() => onReorderSticker(selectedSticker.id, 'back')}
                />
                <BrickButton
                  label={id.editor.stickers.delete}
                  color="red"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => onRemoveSticker(selectedSticker.id)}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );

  if (embedded) {
    return <div className="flex flex-col gap-3 text-[#FFF9EB]">{content}</div>;
  }

  return (
    <LegoBrickCard color="blue" studs={6} className="flex flex-col gap-3.5 p-4 pt-7 text-[#FFF9EB]">
      {content}
    </LegoBrickCard>
  );
};

import { useEffect } from 'react';
import { create } from 'zustand';
import type { StickerManifest } from '../types';
import { fetchCatalogSync } from '../../catalog/catalogSync';
import { id } from '../../../i18n';

const FAVORITES_KEY = 'cekreklabs:sticker-favorites:v1';
const RECENT_KEY = 'cekreklabs:sticker-recent:v1';
const MAX_RECENT = 48;

function loadStoredIds(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveStoredIds(key: string, ids: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

export interface StickerLibraryState {
  manifest: StickerManifest | null;
  loading: boolean;
  error: string | null;
  favoriteIds: string[];
  recentIds: string[];

  setManifest: (manifest: StickerManifest) => void;
  loadManifest: () => Promise<void>;
  toggleFavorite: (id: string) => void;
  recordRecent: (id: string) => void;
}

let inFlightManifest: Promise<void> | null = null;

export const useStickerLibraryStore = create<StickerLibraryState>((set, get) => ({
  manifest: null,
  loading: false,
  error: null,
  favoriteIds: loadStoredIds(FAVORITES_KEY),
  recentIds: loadStoredIds(RECENT_KEY),

  setManifest: (manifest) => set({ manifest, loading: false, error: null }),

  loadManifest: async () => {
    const state = get();
    if (state.manifest) return;
    if (inFlightManifest) return inFlightManifest;

    set({ loading: true, error: null });
    inFlightManifest = fetch('/stickers/manifest.json')
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(id.editor.stickers.loader.manifestFailed);
        }
        const json = (await res.json()) as StickerManifest;
        const synced = await fetchCatalogSync().catch(() => null);
        if (synced?.customStickers?.length) {
          const customItems = synced.customStickers.map((cs) => {
            const catId = `admin-${cs.category.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'umum'}`;
            return {
              id: cs.id,
              src: cs.publicUrl,
              thumb: cs.publicUrl,
              w: 512,
              h: 512,
              cat: catId,
              sub: cs.category || 'Umum',
              tags: [cs.name.toLowerCase(), cs.category.toLowerCase(), 'admin'],
            };
          });
          const existingIds = new Set(json.stickers.map((s) => s.id));
          const mergedStickers = [
            ...customItems.filter((ci) => !existingIds.has(ci.id)),
            ...json.stickers,
          ];
          const existingCatIds = new Set(json.categories.map((c) => c.id));
          const newCats = Array.from(
            new Map(
              customItems.map((ci) => [
                ci.cat,
                {
                  id: ci.cat,
                  name: ci.sub,
                  tone: 'yellow' as const,
                  count: customItems.filter((x) => x.cat === ci.cat).length,
                  subcategories: [{ id: ci.sub, name: ci.sub, count: customItems.filter((x) => x.cat === ci.cat).length }],
                },
              ]),
            ).values(),
          ).filter((c) => !existingCatIds.has(c.id));
          set({
            manifest: {
              ...json,
              categories: [...newCats, ...json.categories],
              stickers: mergedStickers,
            },
            loading: false,
            error: null,
          });
        } else {
          set({ manifest: json, loading: false, error: null });
        }
      })
      .catch((err) => {
        set({
          loading: false,
          error: err instanceof Error ? err.message : id.editor.stickers.loader.manifestFailed,
        });
      })
      .finally(() => {
        inFlightManifest = null;
      });

    return inFlightManifest;
  },

  toggleFavorite: (id) => {
    const current = get().favoriteIds;
    const next = current.includes(id) ? current.filter((x) => x !== id) : [id, ...current];
    saveStoredIds(FAVORITES_KEY, next);
    set({ favoriteIds: next });
  },

  recordRecent: (id) => {
    const current = get().recentIds;
    const next = [id, ...current.filter((x) => x !== id)].slice(0, MAX_RECENT);
    saveStoredIds(RECENT_KEY, next);
    set({ recentIds: next });
  },
}));

export function useStickerLibrary() {
  const manifest = useStickerLibraryStore((s) => s.manifest);
  const loading = useStickerLibraryStore((s) => s.loading);
  const error = useStickerLibraryStore((s) => s.error);
  const loadManifest = useStickerLibraryStore((s) => s.loadManifest);

  useEffect(() => {
    if (!manifest && !loading) {
      void loadManifest();
    }
  }, [loadManifest, loading, manifest]);

  return { manifest, loading, error };
}

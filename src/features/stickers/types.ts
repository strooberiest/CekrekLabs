import type { BrickTone } from '../../components/brick-system/palette';

export interface StickerSubcategoryMeta {
  id: string;
  name: string;
  count: number;
}

export interface StickerCategoryMeta {
  id: string;
  name: string;
  tone: BrickTone;
  count: number;
  subcategories: StickerSubcategoryMeta[];
}

export interface StickerCatalogItem {
  id: string;
  src: string;
  thumb: string;
  w: number;
  h: number;
  cat: string;
  sub: string;
  tags: string[];
}

export interface StickerManifestStats {
  totalScanned: number;
  uniqueCount: number;
  exactDuplicatesRemoved: number;
  visualDuplicatesRemoved: number;
  failed: number;
}

export interface StickerManifest {
  version: number;
  generatedAt: string;
  stats: StickerManifestStats;
  categories: StickerCategoryMeta[];
  stickers: StickerCatalogItem[];
}

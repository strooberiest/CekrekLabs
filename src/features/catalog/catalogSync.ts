/**
 * CekrekLabs Catalog & Settings Sync Client
 *
 * Syncs admin-published custom frames, filter overrides, stickers, idols, and
 * pricing/settings from `/api/catalog/sync` with localStorage cache fallback
 * so the photobox stays operational even if the network drops temporarily.
 */

export interface SyncedPublicSettings {
  businessName: string;
  logoUrl: string;
  basicPrice: number;
  premiumPrice: number;
  sessionDurationSeconds: number;
  cameraCountdownSeconds: number;
  overtimeToleranceSeconds: number;
  redVignetteSeconds: number;
  overtimeFee: number;
  cashCodeExpiryMinutes: number;
  galleryRetentionDays: number;
  printCopies: number;
  qrisEnabled: boolean;
  cashEnabled: boolean;
  maintenanceMode: boolean;
  cameraMirrorEnabled?: boolean;
}

export interface SyncedFrameSlot {
  id: string;
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  cropMode: 'cover' | 'contain';
  maskShape: 'rect' | 'rounded' | 'circle';
  layer: 'under' | 'over';
}

export interface SyncedCustomFrame {
  id: string;
  name: string;
  category: string;
  publicUrl: string;
  width: number;
  height: number;
  printSizePreset: '2x6' | '4x6' | 'custom';
  dpi: number;
  slots: SyncedFrameSlot[];
  sortOrder: number;
  isFeatured: boolean;
  version: number;
}

export interface SyncedFilterOverride {
  filterId: string;
  name: string;
  category: string;
  defaultIntensity: number;
  sortOrder: number;
  isActive: boolean;
  isFeatured?: boolean;
  featuredOrder?: number;
  lutUrl: string | null;
  isCustom: boolean;
}

export interface SyncedCustomSticker {
  id: string;
  name: string;
  category: string;
  publicUrl: string;
  defaultScale: number;
  sortOrder: number;
}

export interface SyncedCustomIdol {
  id: string;
  name: string;
  groupName: string;
  publicUrl: string;
  defaultScale: number;
  defaultX: number;
  defaultY: number;
  sortOrder: number;
}

export interface CatalogSyncPayload {
  version: number;
  publicSettings: SyncedPublicSettings;
  customFrames: SyncedCustomFrame[];
  filterOverrides: SyncedFilterOverride[];
  customStickers: SyncedCustomSticker[];
  customIdols: SyncedCustomIdol[];
}

const CACHE_KEY = 'cekreklabs:catalog-sync:v1';

export function getCachedCatalogSync(): CatalogSyncPayload | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CatalogSyncPayload;
  } catch {
    return null;
  }
}

export async function fetchCatalogSync(): Promise<CatalogSyncPayload | null> {
  try {
    const res = await fetch('/api/catalog/sync', { cache: 'no-store' });
    if (!res.ok) return getCachedCatalogSync();
    const data = (await res.json()) as CatalogSyncPayload;
    try {
      window.localStorage.setItem(CACHE_KEY, JSON.stringify(data));
    } catch {
      // ignore quota errors
    }
    return data;
  } catch {
    return getCachedCatalogSync();
  }
}

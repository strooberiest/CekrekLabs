import rawFrames from '../../data/frames.json';
import type { FrameManifestItem, FrameSlot } from '../../types/frame';
import type { SyncedCustomFrame } from '../catalog/catalogSync';

export interface ManifestValidationResult {
  valid: FrameManifestItem[];
  errors: string[];
}

export interface SubcategoryNode {
  name: string;
  count: number;
}

export interface CategoryTreeNode {
  name: string;
  count: number;
  subcategories: SubcategoryNode[];
}

export function validateFrameManifest(items: unknown): ManifestValidationResult {
  const valid: FrameManifestItem[] = [];
  const errors: string[] = [];

  if (!Array.isArray(items)) {
    return { valid, errors: ['Frame manifest must be an array.'] };
  }

  const seenIds = new Set<string>();

  items.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') {
      errors.push(`Entry #${idx}: must be an object.`);
      return;
    }

    const item = raw as Partial<FrameManifestItem>;

    if (!item.id || typeof item.id !== 'string' || !item.id.trim()) {
      errors.push(`Entry #${idx}: missing valid string id.`);
      return;
    }
    if (seenIds.has(item.id)) {
      errors.push(`Frame "${item.id}": duplicate id.`);
      return;
    }
    seenIds.add(item.id);

    if (!item.name || typeof item.name !== 'string') {
      errors.push(`Frame "${item.id}": missing valid name.`);
      return;
    }
    if (!item.category || typeof item.category !== 'string') {
      errors.push(`Frame "${item.id}": missing valid category.`);
      return;
    }
    if (!item.src || typeof item.src !== 'string') {
      errors.push(`Frame "${item.id}": missing valid src path.`);
      return;
    }
    if (typeof item.width !== 'number' || item.width <= 0 || !Number.isFinite(item.width)) {
      errors.push(`Frame "${item.id}": width must be a positive number.`);
      return;
    }
    if (typeof item.height !== 'number' || item.height <= 0 || !Number.isFinite(item.height)) {
      errors.push(`Frame "${item.id}": height must be a positive number.`);
      return;
    }
    if (!Array.isArray(item.slots) || item.slots.length === 0) {
      errors.push(`Frame "${item.id}": must define at least one slot.`);
      return;
    }

    const invalidSlot = item.slots.find((slot: FrameSlot, sIdx: number) => {
      if (
        typeof slot.x !== 'number' ||
        typeof slot.y !== 'number' ||
        typeof slot.width !== 'number' ||
        typeof slot.height !== 'number'
      ) {
        errors.push(`Frame "${item.id}" slot #${sIdx}: non-numeric bounds.`);
        return true;
      }
      if (slot.width <= 0 || slot.height <= 0) {
        errors.push(`Frame "${item.id}" slot #${sIdx}: width and height must be positive.`);
        return true;
      }
      if (
        slot.x < 0 ||
        slot.y < 0 ||
        slot.x + slot.width > item.width! ||
        slot.y + slot.height > item.height!
      ) {
        errors.push(`Frame "${item.id}" slot #${sIdx}: slot exceeds frame dimensions.`);
        return true;
      }
      return false;
    });

    if (invalidSlot) {
      return;
    }

    valid.push(item as FrameManifestItem);
  });

  return { valid, errors };
}

const validated = validateFrameManifest(rawFrames);

const BUILTIN_BY_ID = new Map(validated.valid.map((f) => [f.id, f]));

export const FRAME_MANIFEST: FrameManifestItem[] = [...validated.valid];
export const FRAME_MANIFEST_ERRORS: string[] = validated.errors;

/**
 * Merges active admin-published frames from `/api/catalog/sync` into
 * `FRAME_MANIFEST` in-place without duplicates so `/frames`, `/booth`, `/review`,
 * and `compositor.ts` immediately reflect admin uploads, slot edits, renames,
 * and active/inactive toggles.
 */
export function registerSyncedCustomFrames(customFrames: SyncedCustomFrame[]): number {
  if (!Array.isArray(customFrames) || customFrames.length === 0) return FRAME_MANIFEST.length;

  const isAuthoritativeCatalog = customFrames.some(
    (cf) => typeof cf?.publicUrl === 'string' && cf.publicUrl.startsWith('/frames/'),
  );

  const toManifestItem = (cf: SyncedCustomFrame): FrameManifestItem | null => {
    if (!cf || !cf.id || !cf.publicUrl || !Array.isArray(cf.slots) || cf.slots.length === 0) {
      return null;
    }
    const builtin = BUILTIN_BY_ID.get(cf.id);
    const w = Math.max(200, Number(cf.width) || builtin?.width || 1200);
    const h = Math.max(200, Number(cf.height) || builtin?.height || 1800);
    const sortedSlots = [...cf.slots].sort((a, b) => (a.order || 0) - (b.order || 0));
    const pixelSlots: FrameSlot[] = sortedSlots.map((s) => ({
      x: Math.round(Math.max(0, Math.min(1, Number(s.x) || 0)) * w),
      y: Math.round(Math.max(0, Math.min(1, Number(s.y) || 0)) * h),
      width: Math.max(10, Math.round(Math.max(0.05, Math.min(1, Number(s.width) || 0.8)) * w)),
      height: Math.max(10, Math.round(Math.max(0.05, Math.min(1, Number(s.height) || 0.25)) * h)),
    }));
    return {
      ...(builtin ?? {}),
      id: cf.id,
      name: cf.name,
      category: cf.category || builtin?.category || 'Custom',
      subcategory: builtin?.subcategory || 'Admin',
      isFeatured: Boolean(cf.isFeatured),
      src: cf.publicUrl,
      thumbnail: cf.publicUrl,
      width: w,
      height: h,
      slotCount: pixelSlots.length,
      slots: pixelSlots,
      slotRenderMode: builtin?.slotRenderMode || 'underlay',
    };
  };

  if (isAuthoritativeCatalog) {
    const nextItems: FrameManifestItem[] = [];
    const seen = new Set<string>();
    for (const cf of customFrames) {
      const item = toManifestItem(cf);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        nextItems.push(item);
      }
    }
    if (nextItems.length > 0) {
      FRAME_MANIFEST.splice(0, FRAME_MANIFEST.length, ...nextItems);
    }
    return FRAME_MANIFEST.length;
  }

  // Legacy mode (only uploaded custom frames in DB): keep built-ins + prepend uploaded frames
  const nextBuiltins = validated.valid.map((f) => ({ ...f }));
  const customItems: FrameManifestItem[] = [];
  for (const cf of customFrames) {
    const item = toManifestItem(cf);
    if (!item) continue;
    const existingIdx = nextBuiltins.findIndex((b) => b.id === item.id);
    if (existingIdx >= 0) {
      nextBuiltins[existingIdx] = item;
    } else {
      customItems.push(item);
    }
  }
  FRAME_MANIFEST.splice(0, FRAME_MANIFEST.length, ...customItems, ...nextBuiltins);
  return FRAME_MANIFEST.length;
}

export function getFrameById(id: string | null | undefined): FrameManifestItem | undefined {
  if (!id) return undefined;
  return FRAME_MANIFEST.find((f) => f.id === id);
}

export function getFrameSlotCount(frame: FrameManifestItem): number {
  return frame.slots.length;
}

export function getSlotAspectRatio(slot: FrameSlot): number {
  return slot.width / slot.height;
}

export function getFrameCategories(frames: FrameManifestItem[] = FRAME_MANIFEST): string[] {
  return Array.from(new Set(frames.map((f) => f.category)));
}

export function getAvailableSlotCounts(frames: FrameManifestItem[] = FRAME_MANIFEST): number[] {
  return Array.from(new Set(frames.map((f) => f.slots.length))).sort((a, b) => a - b);
}

/**
 * Frames that already have a permanent idol artwork baked into them (e.g. K-Pop
 * category frames or frames flagged with `hasPermanentIdol: true` /
 * `supportsIdolOverlay: false`) remain available as regular frames, while the
 * optional idol overlay inside Camera Booth & Review is disabled for them.
 */
export function isFrameCompatibleWithIdolOverlay(frame: FrameManifestItem): boolean {
  if (frame.hasPermanentIdol === true || frame.supportsIdolOverlay === false) {
    return false;
  }
  if (frame.category.toLowerCase() === 'k-pop' || frame.category.toLowerCase() === 'idol') {
    return false;
  }
  return true;
}

export const isFrameCompatibleWithIdolMode = isFrameCompatibleWithIdolOverlay;

/**
 * Dynamically builds the hierarchical category -> subcategory tree from the
 * validated frame manifest so adding new frames automatically populates the mega menu.
 */
export function getCategoryTree(frames: FrameManifestItem[] = FRAME_MANIFEST): CategoryTreeNode[] {
  const map = new Map<string, { count: number; subs: Map<string, number> }>();

  for (const frame of frames) {
    let catEntry = map.get(frame.category);
    if (!catEntry) {
      catEntry = { count: 0, subs: new Map() };
      map.set(frame.category, catEntry);
    }
    catEntry.count += 1;

    if (frame.subcategory) {
      catEntry.subs.set(frame.subcategory, (catEntry.subs.get(frame.subcategory) ?? 0) + 1);
    }
  }

  return Array.from(map.entries()).map(([name, info]) => ({
    name,
    count: info.count,
    subcategories: Array.from(info.subs.entries()).map(([subName, count]) => ({
      name: subName,
      count,
    })),
  }));
}

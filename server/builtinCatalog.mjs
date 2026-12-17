/**
 * Public, versioned built-in catalog metadata for the isolated Admin service.
 *
 * The files under /app/catalog are copied at image build time from the web
 * release manifests. This module exposes only public static URLs and never
 * host paths, upload paths, or runtime data.
 */
import fs from 'node:fs';
import path from 'node:path';

const catalogRoot = path.resolve(process.env.CEKREKLABS_CATALOG_DIR || process.cwd(), 'catalog');
const sourceManifestPaths = {
  'frames.json': path.resolve(process.cwd(), 'src', 'data', 'frames.json'),
  'stickers-manifest.json': path.resolve(process.cwd(), 'public', 'stickers', 'manifest.json'),
  'idols-manifest.json': path.resolve(process.cwd(), 'public', 'idols', 'manifest.json'),
};
let cached = null;

function readJson(filename, fallback) {
  for (const candidate of [path.join(catalogRoot, filename), sourceManifestPaths[filename]]) {
    if (!candidate) continue;
    try {
      return JSON.parse(fs.readFileSync(candidate, 'utf8'));
    } catch {
      // Try the next known public manifest. This makes local/server tests use
      // the same metadata that the production image copies to /catalog.
    }
  }
  return fallback;
}

function slotToRelative(slot, index, width, height) {
  return {
    id: `slot-${index + 1}`,
    order: index + 1,
    x: Number((Number(slot.x || 0) / width).toFixed(6)),
    y: Number((Number(slot.y || 0) / height).toFixed(6)),
    width: Number((Number(slot.width || width) / width).toFixed(6)),
    height: Number((Number(slot.height || height) / height).toFixed(6)),
    rotation: 0,
    cropMode: 'cover',
    maskShape: 'rect',
    layer: 'under',
  };
}

function loadCatalog() {
  if (cached) return cached;
  const framesManifest = readJson('frames.json', []);
  const stickersManifest = readJson('stickers-manifest.json', { stickers: [] });
  const idolsManifest = readJson('idols-manifest.json', { groups: [] });

  cached = {
    frames: Array.isArray(framesManifest)
      ? framesManifest.map((frame, index) => {
          const width = Number(frame.width || 1);
          const height = Number(frame.height || 1);
          return {
            id: `builtin-frame-${frame.id}`,
            sourceKey: `builtin:frame:${frame.id}`,
            origin: 'builtin',
            name: String(frame.name || frame.id),
            category: String(frame.category || 'Built-in'),
            publicUrl: String(frame.src || ''),
            width,
            height,
            printSizePreset: 'custom',
            dpi: 300,
            slots: (Array.isArray(frame.slots) ? frame.slots : []).map((slot, slotIndex) =>
              slotToRelative(slot, slotIndex, width, height),
            ),
            sortOrder: index,
            isActive: true,
            isFeatured: false,
            version: 1,
            createdAt: 0,
            updatedAt: 0,
          };
        })
      : [],
    stickers: Array.isArray(stickersManifest.stickers)
      ? stickersManifest.stickers.map((sticker, index) => ({
          id: `builtin-sticker-${sticker.id}`,
          sourceKey: `builtin:sticker:${sticker.id}`,
          origin: 'builtin',
          name: String(sticker.id || `Stiker ${index + 1}`),
          category: String(sticker.cat || 'Built-in'),
          publicUrl: String(sticker.thumb || sticker.src || ''),
          defaultScale: 0.22,
          sortOrder: index,
          isActive: true,
          createdAt: 0,
        }))
      : [],
    idols: Array.isArray(idolsManifest.groups)
      ? idolsManifest.groups.flatMap((group, groupIndex) =>
          (Array.isArray(group.members) ? group.members : []).flatMap((member, memberIndex) =>
            (Array.isArray(member.poses) ? member.poses : []).map((pose, poseIndex) => ({
              id: `builtin-idol-${group.id}-${member.id}-${pose.id}`,
              sourceKey: `builtin:idol:${group.id}:${member.id}:${pose.id}`,
              origin: 'builtin',
              name: `${member.name || member.id} — ${pose.name || pose.id}`,
              groupName: String(group.name || member.groupName || 'Built-in'),
              publicUrl: String(pose.src || member.thumbnail || group.thumbnail || ''),
              defaultScale: Number(member.defaultPosition?.scale || 0.72),
              defaultX: Number(member.defaultPosition?.x || 0.5),
              defaultY: Number(member.defaultPosition?.y || 0.55),
              sortOrder: groupIndex * 100 + memberIndex * 10 + poseIndex,
              isActive: true,
              createdAt: 0,
            })),
          ),
        )
      : [],
  };
  return cached;
}

export function getBuiltinFrames() { return loadCatalog().frames; }
export function getBuiltinStickers() { return loadCatalog().stickers; }
export function getBuiltinIdols() { return loadCatalog().idols; }

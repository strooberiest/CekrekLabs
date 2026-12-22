import { describe, expect, it } from 'vitest';
import { buildAdminFrameManifest } from '../features/frames/manifest';
import type { SyncedCustomFrame } from '../features/catalog/catalogSync';

function syncedFrame(id: string, category: string): SyncedCustomFrame {
  return {
    id,
    name: `Frame ${id}`,
    category,
    publicUrl: `/api/admin/uploads/frames/${id}.png`,
    width: 1200,
    height: 3600,
    printSizePreset: '2x6',
    dpi: 300,
    slots: [
      {
        id: 'slot-1',
        order: 1,
        x: 0.1,
        y: 0.1,
        width: 0.8,
        height: 0.25,
        rotation: 0,
        cropMode: 'cover',
        maskShape: 'rect',
        layer: 'under',
      },
    ],
    sortOrder: 0,
    isFeatured: false,
    version: 1,
  };
}

describe('authoritative Admin Frame Art catalog', () => {
  it('returns only frames published by Admin instead of appending bundled frames', () => {
    const result = buildAdminFrameManifest([
      syncedFrame('admin-one', 'Character'),
      syncedFrame('admin-two', 'Lainnya'),
    ]);

    expect(result).toHaveLength(2);
    expect(result.map((frame) => frame.id)).toEqual(['admin-one', 'admin-two']);
    expect(result.map((frame) => frame.category)).toEqual(['Character', 'Lainnya']);
    expect(result.every((frame) => frame.src.startsWith('/api/admin/uploads/frames/'))).toBe(true);
  });

  it('allows Admin to publish an intentionally empty active catalog', () => {
    expect(buildAdminFrameManifest([])).toEqual([]);
  });
});

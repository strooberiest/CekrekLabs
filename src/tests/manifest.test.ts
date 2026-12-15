import { describe, expect, it } from 'vitest';
import {
  FRAME_MANIFEST,
  FRAME_MANIFEST_ERRORS,
  getAvailableSlotCounts,
  getCategoryTree,
  getFrameById,
  getFrameSlotCount,
  isFrameCompatibleWithIdolOverlay,
  validateFrameManifest,
} from '../features/frames/manifest';

describe('Frame Manifest Validation & Dynamic Slot Support', () => {
  it('loads all 65 real user frame templates from assets/bingkai-v2 with zero validation errors', () => {
    expect(FRAME_MANIFEST_ERRORS).toEqual([]);
    expect(FRAME_MANIFEST.length).toBe(65);
  });

  it('supports multiple dynamic slot counts (3, 4, 5, and 8 slots) rather than hardcoding 4', () => {
    const slotCounts = getAvailableSlotCounts(FRAME_MANIFEST);
    expect(slotCounts).toContain(3);
    expect(slotCounts).toContain(4);
    expect(slotCounts).toContain(5);
    expect(slotCounts).toContain(8);
  });

  it('returns exact slot counts per real frame via getFrameSlotCount', () => {
    const minions4 = getFrameById('minions-4');
    const blueBasic = getFrameById('blue-basic');
    const unmuh = getFrameById('unmuh-babel-photostrip');
    const polka5 = getFrameById('polkadots-blue');
    const polka8 = getFrameById('polkadots-red');

    expect(minions4).toBeDefined();
    expect(blueBasic).toBeDefined();
    expect(unmuh).toBeDefined();
    expect(polka5).toBeDefined();
    expect(polka8).toBeDefined();

    expect(getFrameSlotCount(minions4!)).toBe(4);
    expect(getFrameSlotCount(blueBasic!)).toBe(3);
    expect(getFrameSlotCount(unmuh!)).toBe(3);
    expect(getFrameSlotCount(polka5!)).toBe(5);
    expect(getFrameSlotCount(polka8!)).toBe(8);
    expect(isFrameCompatibleWithIdolOverlay(blueBasic!)).toBe(true);
  });

  it('builds hierarchical category -> subcategory tree dynamically from manifest', () => {
    const tree = getCategoryTree(FRAME_MANIFEST);
    const campus = tree.find((c) => c.name === 'Campus');
    const character = tree.find((c) => c.name === 'Character');
    const aesthetic = tree.find((c) => c.name === 'Aesthetic');
    const polkadots = tree.find((c) => c.name === 'Polkadots');
    const graduation = tree.find((c) => c.name === 'Graduation');
    const basic = tree.find((c) => c.name === 'Basic');

    expect(campus).toBeDefined();
    expect(aesthetic).toBeDefined();
    expect(character).toBeDefined();
    expect(character!.subcategories.map((s) => s.name)).toEqual(
      expect.arrayContaining(['Minions', 'Toy Story', 'Manga']),
    );
    expect(polkadots).toBeDefined();
    expect(polkadots!.subcategories.map((s) => s.name)).toEqual(
      expect.arrayContaining(['Blue', 'Pink', 'Yellow', 'Red', 'Pastel']),
    );
    expect(graduation).toBeDefined();
    expect(basic).toBeDefined();
  });

  it('rejects duplicate IDs, empty slots, and out-of-bounds slot rectangles', () => {
    const result = validateFrameManifest([
      {
        id: 'ok-1',
        name: 'OK',
        category: 'Basic',
        src: '/frames/ok.png',
        width: 500,
        height: 500,
        slots: [{ x: 10, y: 10, width: 100, height: 100 }],
      },
      {
        id: 'ok-1',
        name: 'Dup',
        category: 'Basic',
        src: '/frames/dup.png',
        width: 500,
        height: 500,
        slots: [{ x: 10, y: 10, width: 100, height: 100 }],
      },
      {
        id: 'bad-bounds',
        name: 'Bad Bounds',
        category: 'Basic',
        src: '/frames/bad.png',
        width: 500,
        height: 500,
        slots: [{ x: 450, y: 10, width: 100, height: 100 }],
      },
      {
        id: 'empty-slots',
        name: 'Empty',
        category: 'Basic',
        src: '/frames/empty.png',
        width: 500,
        height: 500,
        slots: [],
      },
    ]);

    expect(result.valid).toHaveLength(1);
    expect(result.valid[0].id).toBe('ok-1');
    expect(result.errors).toHaveLength(3);
  });
});

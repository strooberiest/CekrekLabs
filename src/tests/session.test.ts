import { beforeEach, describe, expect, it } from 'vitest';
import { areAllSlotsFilled, useSessionStore } from '../state/session';
import type { CapturedPhoto } from '../types/frame';

function makePhoto(id: string): CapturedPhoto {
  return {
    id,
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    width: 640,
    height: 480,
    mirrored: true,
    source: 'camera',
    capturedAt: Date.now(),
  };
}

describe('Session State Machine & Slot Integrity', () => {
  beforeEach(() => {
    useSessionStore.getState().resetSession();
  });

  it('starts on home with no selected frame and sound enabled by default', () => {
    const state = useSessionStore.getState();
    expect(state.phase).toBe('home');
    expect(state.selectedFrameId).toBeNull();
    expect(state.soundEnabled).toBe(true);
  });

  it('preserves slots 1, 3, and 4 when retaking slot 2 in a 4-slot frame', () => {
    const store = useSessionStore.getState();
    store.selectFrame('minions-4');
    store.setPhotoForSlot(0, makePhoto('p1'));
    store.setPhotoForSlot(1, makePhoto('p2-old'));
    store.setPhotoForSlot(2, makePhoto('p3'));
    store.setPhotoForSlot(3, makePhoto('p4'));

    expect(areAllSlotsFilled('minions-4', useSessionStore.getState().photos)).toBe(true);

    store.setPhotoForSlot(1, makePhoto('p2-new'));
    const updated = useSessionStore.getState().photos;
    expect(updated[0].id).toBe('p1');
    expect(updated[1].id).toBe('p2-new');
    expect(updated[2].id).toBe('p3');
    expect(updated[3].id).toBe('p4');
  });

  it('only allows switching frames with matching slot counts', () => {
    const store = useSessionStore.getState();
    store.selectFrame('minions-4'); // 4 slots

    // Switching to 3-slot frame must be rejected
    expect(store.switchCompatibleFrame('blue-basic')).toBe(false);
    expect(useSessionStore.getState().selectedFrameId).toBe('minions-4');

    // Switching to another 4-slot frame succeeds
    expect(store.switchCompatibleFrame('blue-toy-story')).toBe(true);
    expect(useSessionStore.getState().selectedFrameId).toBe('blue-toy-story');
  });

  it('supports swapping photo slots and undo/redo', () => {
    const store = useSessionStore.getState();
    store.selectFrame('blue-basic');
    store.setPhotoForSlot(0, makePhoto('first'));
    store.setPhotoForSlot(1, makePhoto('second'));
    store.setPhotoForSlot(2, makePhoto('third'));

    store.swapPhotoSlots(0, 1);
    expect(useSessionStore.getState().photos[0].id).toBe('second');
    expect(useSessionStore.getState().photos[1].id).toBe('first');

    store.undo();
    expect(useSessionStore.getState().photos[0].id).toBe('first');
    expect(useSessionStore.getState().photos[1].id).toBe('second');

    store.redo();
    expect(useSessionStore.getState().photos[0].id).toBe('second');
  });

  it('supports per-slot and apply-all unified filter configurations with undo/redo', () => {
    const store = useSessionStore.getState();
    store.selectFrame('blue-basic'); // 3 slots
    store.setFilter('warm');
    expect(useSessionStore.getState().filter).toBe('warm');

    store.setPhotoForSlot(0, makePhoto('p0'));
    store.setPhotoForSlot(1, makePhoto('p1'));
    store.setPhotoForSlot(2, makePhoto('p2'));

    store.setSlotFilter(1, { filterId: 'kodak-portra', intensity: 80 });
    expect(useSessionStore.getState().slotFilters[1]?.filterId).toBe('kodak-portra');
    expect(useSessionStore.getState().slotFilters[1]?.intensity).toBe(80);
    expect(useSessionStore.getState().slotFilters[0]?.filterId).toBe('warm');

    store.applyFilterToAllSlots({ filterId: 'bw', intensity: 65 });
    expect(useSessionStore.getState().slotFilters[0]?.filterId).toBe('bw');
    expect(useSessionStore.getState().slotFilters[1]?.filterId).toBe('bw');
    expect(useSessionStore.getState().slotFilters[2]?.intensity).toBe(65);

    store.undo();
    expect(useSessionStore.getState().slotFilters[1]?.filterId).toBe('kodak-portra');
  });
});

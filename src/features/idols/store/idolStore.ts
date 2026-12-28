import { create } from 'zustand';
import {
  assignPosesForSlots,
  clampIdolOverlay,
  createOverlayFromPose,
} from '../utils/poseAssignment';
import type {
  IdolManifest,
  IdolMember,
  IdolPose,
  IdolPoseMode,
  IdolSlotOverlay,
  PhotoboxMode,
} from '../types/idol';

const FAVORITE_IDOLS_KEY = 'cekreklabs:favorite-idols:v1';

function loadFavoriteIdols(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITE_IDOLS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveFavoriteIdols(ids: string[]): void {
  try {
    localStorage.setItem(FAVORITE_IDOLS_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

export interface IdolState {
  mode: PhotoboxMode;
  manifest: IdolManifest;
  manifestLoaded: boolean;
  manifestLoading: boolean;

  selectedGroupId: string | null;
  selectedIdolId: string | null;
  poseMode: IdolPoseMode;
  samePoseId: string | null;
  slotOverlays: Record<number, IdolSlotOverlay | null>;
  showPositionGuide: boolean;
  favoriteIdolKeys: string[]; // format: `${groupId}:${idolId}`

  setMode: (mode: PhotoboxMode) => void;
  setManifest: (manifest: IdolManifest) => void;
  setManifestLoading: (loading: boolean) => void;

  selectGroup: (groupId: string | null) => void;
  selectIdol: (groupId: string, idolId: string) => void;
  selectMemberAndInit: (member: IdolMember, slotCount: number, pose?: IdolPose) => void;
  clearIdol: () => void;
  setPoseMode: (mode: IdolPoseMode, member: IdolMember, slotCount: number) => void;
  setSamePoseId: (poseId: string, member: IdolMember, slotCount: number) => void;
  initializeSlotsForFrame: (member: IdolMember, slotCount: number) => void;

  setSlotMember: (slotIndex: number, member: IdolMember, pose?: IdolPose) => void;
  setSlotPose: (slotIndex: number, member: IdolMember, pose: IdolPose) => void;
  setSlotEnabled: (slotIndex: number, enabled: boolean) => void;
  updateSlotOverlay: (slotIndex: number, partial: Partial<IdolSlotOverlay>) => void;
  applySlotToAll: (sourceSlotIndex: number, slotCount: number) => void;
  resetSlotOverlay: (slotIndex: number, member: IdolMember) => void;
  removeSlotOverlay: (slotIndex: number) => void;
  restoreSlotOverlay: (slotIndex: number, member: IdolMember) => void;
  swapSlotOverlays: (slotA: number, slotB: number) => void;

  setShowPositionGuide: (show: boolean) => void;
  toggleFavoriteIdol: (groupId: string, idolId: string) => void;
  resetIdolSession: () => void;
}

export const useIdolStore = create<IdolState>((set, get) => ({
  mode: 'classic',
  manifest: { version: 1, generatedAt: '', groups: [] },
  manifestLoaded: false,
  manifestLoading: false,

  selectedGroupId: null,
  selectedIdolId: null,
  poseMode: 'sequential',
  samePoseId: null,
  slotOverlays: {},
  showPositionGuide: true,
  favoriteIdolKeys: loadFavoriteIdols(),

  setMode: (mode) => set({ mode }),

  setManifest: (manifest) => set({ manifest, manifestLoaded: true, manifestLoading: false }),
  setManifestLoading: (manifestLoading) => set({ manifestLoading }),

  selectGroup: (selectedGroupId) =>
    set({
      selectedGroupId,
      selectedIdolId: null,
      slotOverlays: {},
    }),

  selectIdol: (groupId, idolId) =>
    set({
      mode: 'idol',
      selectedGroupId: groupId,
      selectedIdolId: idolId,
      slotOverlays: {},
      samePoseId: null,
    }),

  selectMemberAndInit: (member, slotCount, pose) => {
    const chosenPose = pose ?? member.poses[0];
    // Selecting a member means selecting their pose package: distribute poses
    // across every frame slot immediately. Per-slot controls remain available
    // afterwards for optional manual adjustments.
    const nextMode: IdolPoseMode = pose ? 'same' : 'sequential';
    const sameId = chosenPose?.id ?? undefined;
    const next = assignPosesForSlots(
      member,
      slotCount,
      nextMode,
      {},
      sameId,
    );
    set({
      mode: 'idol',
      selectedGroupId: member.groupId,
      selectedIdolId: member.id,
      poseMode: nextMode,
      samePoseId: sameId ?? null,
      slotOverlays: next,
    });
  },

  clearIdol: () =>
    set({
      mode: 'classic',
      selectedGroupId: null,
      selectedIdolId: null,
      samePoseId: null,
      slotOverlays: {},
    }),

  setPoseMode: (poseMode, member, slotCount) => {
    const state = get();
    const sameId = state.samePoseId ?? member.poses[0]?.id ?? null;
    const hasAnyNonNull = Object.values(state.slotOverlays).some((v) => v !== null && v !== undefined);
    const next = assignPosesForSlots(
      member,
      slotCount,
      poseMode,
      state.slotOverlays,
      sameId ?? undefined,
      Math.random,
      hasAnyNonNull,
    );
    set({ poseMode, samePoseId: sameId, slotOverlays: next });
  },

  setSamePoseId: (poseId, member, slotCount) => {
    const state = get();
    const next = assignPosesForSlots(member, slotCount, 'same', state.slotOverlays, poseId);
    set({ poseMode: 'same', samePoseId: poseId, slotOverlays: next });
  },

  initializeSlotsForFrame: (member, slotCount) => {
    const state = get();
    const sameId = state.samePoseId ?? member.poses[0]?.id ?? undefined;
    const next = assignPosesForSlots(
      member,
      slotCount,
      state.poseMode,
      state.slotOverlays,
      sameId,
    );
    set({ slotOverlays: next, samePoseId: sameId ?? null });
  },

  setSlotMember: (slotIndex, member, pose) => {
    const current = get().slotOverlays[slotIndex];
    const chosenPose =
      pose ??
      (current && current.idolId === member.id
        ? member.poses.find((p) => p.id === current.poseId)
        : undefined) ??
      member.poses[slotIndex % Math.max(1, member.poses.length)] ??
      member.poses[0];
    if (!chosenPose) return;

    const next = createOverlayFromPose(
      member,
      chosenPose,
      current
        ? {
            x: current.x,
            y: current.y,
            scale: current.scale,
            rotation: current.rotation,
            flipped: current.flipped,
            opacity: current.opacity,
            enabled: true,
          }
        : undefined,
    );

    set((s) => ({
      mode: 'idol',
      selectedGroupId: s.selectedGroupId ?? member.groupId,
      selectedIdolId: s.selectedIdolId ?? member.id,
      poseMode: 'custom',
      slotOverlays: { ...s.slotOverlays, [slotIndex]: next },
    }));
  },

  setSlotPose: (slotIndex, member, pose) => {
    const current = get().slotOverlays[slotIndex];
    const next = createOverlayFromPose(
      member,
      pose,
      current
        ? {
            x: current.x,
            y: current.y,
            scale: current.scale,
            rotation: current.rotation,
            flipped: current.flipped,
            opacity: current.opacity,
            enabled: true,
          }
        : undefined,
    );
    set((s) => ({
      mode: 'idol',
      poseMode: 'custom',
      slotOverlays: { ...s.slotOverlays, [slotIndex]: next },
    }));
  },

  setSlotEnabled: (slotIndex, enabled) => {
    const current = get().slotOverlays[slotIndex];
    if (!current) return;
    set((s) => ({
      slotOverlays: {
        ...s.slotOverlays,
        [slotIndex]: clampIdolOverlay({ ...current, enabled }),
      },
    }));
  },

  updateSlotOverlay: (slotIndex, partial) => {
    const current = get().slotOverlays[slotIndex];
    if (!current) return;
    const updated = clampIdolOverlay({ ...current, ...partial });
    set((s) => ({
      slotOverlays: { ...s.slotOverlays, [slotIndex]: updated },
    }));
  },

  applySlotToAll: (sourceSlotIndex, slotCount) => {
    if (slotCount <= 0) return;
    const source = get().slotOverlays[sourceSlotIndex] ?? null;
    const next: Record<number, IdolSlotOverlay | null> = {};
    for (let i = 0; i < slotCount; i++) {
      next[i] = source ? clampIdolOverlay({ ...source }) : null;
    }
    set({
      slotOverlays: next,
      poseMode: source ? 'same' : 'custom',
      samePoseId: source?.poseId ?? null,
    });
  },

  resetSlotOverlay: (slotIndex, member) => {
    const current = get().slotOverlays[slotIndex];
    const pose = member.poses.find((p) => p.id === current?.poseId) ?? member.poses[0];
    if (!pose) return;
    set((s) => ({
      slotOverlays: { ...s.slotOverlays, [slotIndex]: createOverlayFromPose(member, pose) },
    }));
  },

  removeSlotOverlay: (slotIndex) => {
    set((s) => ({
      slotOverlays: { ...s.slotOverlays, [slotIndex]: null },
    }));
  },

  restoreSlotOverlay: (slotIndex, member) => {
    const existing = get().slotOverlays[slotIndex];
    if (existing) {
      set((s) => ({
        slotOverlays: { ...s.slotOverlays, [slotIndex]: clampIdolOverlay({ ...existing, enabled: true }) },
      }));
      return;
    }
    const pose = member.poses[slotIndex % member.poses.length] ?? member.poses[0];
    if (!pose) return;
    set((s) => ({
      slotOverlays: { ...s.slotOverlays, [slotIndex]: createOverlayFromPose(member, pose) },
    }));
  },

  swapSlotOverlays: (slotA, slotB) => {
    if (slotA === slotB) return;
    set((s) => {
      const next = { ...s.slotOverlays };
      const a = next[slotA] ?? null;
      const b = next[slotB] ?? null;
      next[slotA] = b;
      next[slotB] = a;
      return { slotOverlays: next };
    });
  },

  setShowPositionGuide: (showPositionGuide) => set({ showPositionGuide }),

  toggleFavoriteIdol: (groupId, idolId) => {
    const key = `${groupId}:${idolId}`;
    const current = get().favoriteIdolKeys;
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    saveFavoriteIdols(next);
    set({ favoriteIdolKeys: next });
  },

  resetIdolSession: () =>
    set({
      selectedGroupId: null,
      selectedIdolId: null,
      poseMode: 'sequential',
      samePoseId: null,
      slotOverlays: {},
      showPositionGuide: true,
    }),
}));

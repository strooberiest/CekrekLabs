import type {
  IdolDefaultPosition,
  IdolMember,
  IdolPose,
  IdolPoseMode,
  IdolSlotOverlay,
} from '../types/idol';

export const IDOL_BASE_HEIGHT_RATIO = 0.8;
export const IDOL_SCALE_MIN = 0.25;
export const IDOL_SCALE_MAX = 2.5;
export const IDOL_POS_MIN = -0.35;
export const IDOL_POS_MAX = 1.35;
export const IDOL_ROTATION_MIN = -180;
export const IDOL_ROTATION_MAX = 180;
export const IDOL_OPACITY_MIN = 0.1;
export const IDOL_OPACITY_MAX = 1;

export const DEFAULT_IDOL_POSITION: IdolDefaultPosition = {
  x: 0.74,
  y: 0.58,
  scale: 1.0,
  flipped: false,
  rotation: 0,
  opacity: 1,
  enabled: true,
};

export function normalizeIdolRotation(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180 && deg > 0) wrapped = 180;
  return Math.round(wrapped);
}

export function isIdolOverlayActive(
  overlay: IdolSlotOverlay | null | undefined,
): overlay is IdolSlotOverlay {
  return Boolean(overlay && overlay.enabled !== false && overlay.poseSrc);
}

export type IdolOverlayClampInput = Omit<
  IdolSlotOverlay,
  'rotation' | 'opacity' | 'enabled'
> &
  Partial<Pick<IdolSlotOverlay, 'rotation' | 'opacity' | 'enabled'>>;

export function clampIdolOverlay(overlay: IdolOverlayClampInput): IdolSlotOverlay {
  const rawOpacity = typeof overlay.opacity === 'number' && Number.isFinite(overlay.opacity)
    ? overlay.opacity
    : 1;
  const rawRotation = typeof overlay.rotation === 'number' && Number.isFinite(overlay.rotation)
    ? overlay.rotation
    : 0;
  return {
    ...overlay,
    x: Math.min(IDOL_POS_MAX, Math.max(IDOL_POS_MIN, overlay.x)),
    y: Math.min(IDOL_POS_MAX, Math.max(IDOL_POS_MIN, overlay.y)),
    scale: Math.min(IDOL_SCALE_MAX, Math.max(IDOL_SCALE_MIN, overlay.scale)),
    rotation: Math.min(
      IDOL_ROTATION_MAX,
      Math.max(IDOL_ROTATION_MIN, normalizeIdolRotation(rawRotation)),
    ),
    opacity: Number(
      Math.min(IDOL_OPACITY_MAX, Math.max(IDOL_OPACITY_MIN, rawOpacity)).toFixed(2),
    ),
    enabled: overlay.enabled !== false,
  };
}

export function createOverlayFromPose(
  member: IdolMember,
  pose: IdolPose,
  positionOverride?: Partial<IdolDefaultPosition>,
): IdolSlotOverlay {
  const base = member.defaultPosition ?? DEFAULT_IDOL_POSITION;
  return clampIdolOverlay({
    idolId: member.id,
    groupId: member.groupId,
    poseId: pose.id,
    poseSrc: pose.src,
    poseName: pose.name,
    x: positionOverride?.x ?? base.x,
    y: positionOverride?.y ?? base.y,
    // Always default Zoom to 100% (1.0) relative to IDOL_BASE_HEIGHT_RATIO unless explicitly overridden
    scale: positionOverride?.scale ?? 1.0,
    rotation: positionOverride?.rotation ?? base.rotation ?? 0,
    flipped: positionOverride?.flipped ?? base.flipped,
    opacity: positionOverride?.opacity ?? base.opacity ?? 1,
    enabled: positionOverride?.enabled ?? base.enabled ?? true,
  });
}

/**
 * Generates per-slot idol overlays for ANY dynamic frame slot count (2, 3, 4, 5, 8+).
 * Automatically reuses poses cleanly when poses.length < slotCount.
 */
export function assignPosesForSlots(
  member: IdolMember,
  slotCount: number,
  mode: IdolPoseMode,
  existing: Record<number, IdolSlotOverlay | null> = {},
  samePoseId?: string,
  rng: () => number = Math.random,
  preserveRemoved = false,
): Record<number, IdolSlotOverlay | null> {
  const result: Record<number, IdolSlotOverlay | null> = {};
  const poses = member.poses;
  if (poses.length === 0 || slotCount <= 0) return result;

  const chosenSamePose = poses.find((p) => p.id === samePoseId) ?? poses[0];

  for (let i = 0; i < slotCount; i++) {
    const prev = existing[i];
    if (preserveRemoved && prev === null) {
      result[i] = null;
      continue;
    }

    const keepPos = prev
      ? {
          x: prev.x,
          y: prev.y,
          scale: prev.scale,
          rotation: prev.rotation,
          flipped: prev.flipped,
          opacity: prev.opacity,
          enabled: prev.enabled,
        }
      : undefined;

    let pose: IdolPose;
    if (mode === 'same') {
      pose = chosenSamePose;
    } else if (mode === 'sequential') {
      pose = poses[i % poses.length];
    } else if (mode === 'random') {
      const idx = Math.floor(rng() * poses.length) % poses.length;
      pose = poses[idx];
    } else {
      // custom: preserve user's chosen pose for this slot if still valid
      pose = poses.find((p) => p.id === prev?.poseId) ?? poses[i % poses.length];
    }

    result[i] = createOverlayFromPose(member, pose, keepPos);
  }

  return result;
}

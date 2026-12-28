export type PhotoboxMode = 'classic' | 'idol';

export interface AlphaBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IdolPose {
  id: string;
  name: string;
  src: string;
  /** Lightweight UI-only preview. HD compositor and print always use src. */
  thumbnail?: string;
  width: number;
  height: number;
  alphaBoundingBox?: AlphaBoundingBox;
}

export interface IdolDefaultPosition {
  /** Normalized horizontal center within slot (0..1). Default ~0.74 (right side, leaving room for user) */
  x: number;
  /** Normalized vertical center within slot (0..1). Default ~0.56 */
  y: number;
  /** Relative height scale of idol relative to slot height (0.25..2.5) */
  scale: number;
  flipped: boolean;
  /** Rotation angle in degrees (-180..180). Default 0 */
  rotation?: number;
  /** Opacity (0.1..1). Default 1 */
  opacity?: number;
  /** Enabled flag for this slot. Default true */
  enabled?: boolean;
}

export interface IdolMember {
  id: string;
  groupId: string;
  groupName: string;
  name: string;
  thumbnail: string;
  defaultPosition: IdolDefaultPosition;
  tags: string[];
  poses: IdolPose[];
}

export interface IdolGroup {
  id: string;
  name: string;
  category: string;
  thumbnail: string;
  memberCount: number;
  members: IdolMember[];
}

export interface IdolManifest {
  version: number;
  generatedAt: string;
  groups: IdolGroup[];
}

export type IdolPoseMode = 'same' | 'sequential' | 'random' | 'custom';

/**
 * Per-slot normalized idol overlay state (resolution-independent so live
 * camera preview, review editor, and HD Canvas export match 1:1).
 */
export interface IdolSlotOverlay {
  idolId: string;
  groupId: string;
  poseId: string;
  poseSrc: string;
  poseName: string;
  /** Normalized center X inside photo slot (-0.35..1.35) */
  x: number;
  /** Normalized center Y inside photo slot (-0.35..1.35) */
  y: number;
  /** Relative height compared to slot height (0.25..2.5) */
  scale: number;
  /** Rotation in degrees (-180..180) */
  rotation: number;
  /** Horizontal flip of idol PNG ONLY (independent of camera mirror) */
  flipped: boolean;
  /** Opacity (0.1..1.0) */
  opacity: number;
  /** Whether idol is enabled for this specific slot */
  enabled: boolean;
}

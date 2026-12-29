import type { PhotoFilterId, SlotFilterConfig } from '../features/filters/types';

export type { PhotoFilterId, SlotFilterConfig };

export interface FrameSlot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  borderRadius?: number;
  maskSrc?: string;
}

export interface FrameManifestItem {
  id: string;
  name: string;
  category: string;
  subcategory?: string;
  tags?: string[];
  slotCount?: number;
  src: string;
  thumbnail?: string;
  width: number;
  height: number;
  slots: FrameSlot[];
  /**
   * 'underlay': draws photos BEHIND a transparent PNG frame.
   * 'overlay': draws the frame first, then clips & draws photos cleanly inside
   *            each slot (used for opaque Canva template PNGs with sky/hill placeholders).
   */
  slotRenderMode?: 'underlay' | 'overlay';
  hasPermanentIdol?: boolean;
  supportsIdolOverlay?: boolean;
  isFeatured?: boolean;
  isDevelopmentPlaceholder?: boolean;
  description?: string;
  accentColor?: string;
  brickColor?: 'red' | 'blue' | 'yellow' | 'green' | 'orange' | 'purple';
}

export interface CropTransform {
  zoom: number; // 1.0 to 3.0
  panX: number; // -1 to 1 normalized pan within overflow
  panY: number; // -1 to 1 normalized pan within overflow
}

export interface PhotoAdjustments {
  /** Basic adjustments (-100..100, default 0) */
  brightness: number;
  exposure: number;
  contrast: number;
  saturation: number;
  highlights: number;
  shadows: number;
  temperature: number;
  /** Detail adjustments (0..100, default 0) */
  sharpness: number;
  noiseReduction: number;
  filmGrain: number;
}

export interface CapturedPhoto {
  id: string;
  dataUrl: string;
  /** Horizontal mirror already baked into dataUrl pixels relative to the original.
   * Absent on legacy/imported captures; do not infer or rewrite old sessions. */
  dataUrlMirrored?: boolean;
  /**
   * Untouched original capture preserved BEFORE any editor crop, filter,
   * adjustment, frame compositing, idol overlay, or sticker.
   * Keeps original format (JPEG for camera, exact original PNG/JPEG for uploads).
   */
  originalDataUrl?: string;
  originalMimeType?: string;
  originalWidth?: number;
  originalHeight?: number;
  width: number;
  height: number;
  /** Desired output mirror relative to the untouched original/decoded video. */
  mirrored: boolean;
  source: 'camera' | 'upload';
  capturedAt: number;
}

export type BuiltInStickerKind =
  | 'brick-red'
  | 'brick-yellow'
  | 'brick-blue'
  | 'brick-green'
  | 'star'
  | 'heart'
  | 'sparkle';

export interface StickerOverlay {
  id: string;
  kind: BuiltInStickerKind | 'image';
  /** Local CORS-safe data URL for transparent PNG/WebP stickers */
  src?: string;
  name?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  x: number; // -0.1..1.1 normalized to frame width
  y: number; // -0.1..1.1 normalized to frame height
  scale: number; // 0.2..3.0 (1.0 = 100%)
  rotation: number; // -180..180 degrees
  opacity?: number; // 0.1..1.0 (default 1)
  flipped?: boolean; // horizontal flip
}

export interface TextOverlay {
  id: string;
  text: string;
  x: number; // 0..1
  y: number; // 0..1
  color: string;
  fontSize: number; // relative to frame width (e.g. 0.045)
}

export type CaptureRecordStatus = 'accepted' | 'rejected' | 'retaken' | 'removed';

export interface CaptureHistoryItem {
  captureId: string;
  slotIndex: number;
  photo: CapturedPhoto;
  status: CaptureRecordStatus;
  sequence: number;
  capturedAt: number;
}

export type TimerSeconds = 3 | 5 | 10;
export type CaptureMode = 'auto' | 'manual';

export type PackageId = 'BASIC' | 'PREMIUM';
export type PaymentMethod = 'none' | 'qris';
export type PaymentStatus = 'not_required' | 'unpaid' | 'pending' | 'paid';
export type OvertimePaymentStatus = 'none' | 'required' | 'pending' | 'paid' | 'waived';

export interface PhotoPackageSpec {
  id: PackageId;
  name: string;
  title: string;
  price: number;
  durationSeconds: number;
  filterEnabled: boolean;
  caption: string;
}

export interface SessionPackageState {
  packageId: PackageId;
  price: number;
  durationSeconds: number;
  filterEnabled: boolean;
  selectedAt: number;
  expiresAt: number;
  /** Timestamp when session timer was permanently stopped (e.g. Print confirmed) */
  timerStoppedAt?: number | null;
  /** Overtime billing state (Rp5.000 single charge after > 5 min overtime / > 15 min total) */
  overtimePaymentStatus?: OvertimePaymentStatus;
  overtimeOrderId?: string | null;
  overtimeFee?: number;
  overtimeWarningSeconds?: number;
  overtimePaymentThresholdSeconds?: number;
  /** Fintar Direct API verified payment binding (1 payment = 1 session) */
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentReference: string | null;
  orderId?: string | null;
  externalId?: string | null;
  paidSessionToken?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
}

export type SessionPhase =
  | 'home'
  | 'browsing'
  | 'frameSelected'
  | 'setup'
  | 'ready'
  | 'countdown'
  | 'capturing'
  | 'betweenShots'
  | 'review'
  | 'composing'
  | 'printing'
  | 'sendPhoto'
  | 'thankYou'
  | 'result';

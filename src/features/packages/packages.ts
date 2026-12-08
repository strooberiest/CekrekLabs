import type { PackageId, PhotoPackageSpec, SessionPackageState } from '../../types/frame';

export const SESSION_DURATION_SECONDS = 600; // 10 minutes normal session
export const OVERTIME_WARNING_SECONDS = 120; // -02:00 red vignette warning
export const OVERTIME_PAYMENT_THRESHOLD_SECONDS = 300; // -05:00 (>15 min total) automatic overtime fee
export const OVERTIME_FEE_IDR = 5000;

export const PHOTO_PACKAGES: Record<PackageId, PhotoPackageSpec> = {
  BASIC: {
    id: 'BASIC',
    name: 'Paket Basic',
    title: 'Tanpa Filter',
    price: 27000,
    durationSeconds: SESSION_DURATION_SECONDS,
    filterEnabled: false,
    caption: 'Foto natural · Sesi 10 menit',
  },
  PREMIUM: {
    id: 'PREMIUM',
    name: 'Paket Premium',
    title: 'Dengan Filter',
    price: 30000,
    durationSeconds: SESSION_DURATION_SECONDS,
    filterEnabled: true,
    caption: 'Bebas pilih filter · Sesi 10 menit',
  },
};

export function getPackageSpec(packageId: PackageId): PhotoPackageSpec {
  return PHOTO_PACKAGES[packageId];
}

export function createSessionPackageState(
  packageId: PackageId,
  now = Date.now(),
): SessionPackageState {
  const spec = getPackageSpec(packageId);
  return {
    packageId: spec.id,
    price: spec.price,
    durationSeconds: spec.durationSeconds,
    filterEnabled: spec.filterEnabled,
    selectedAt: now,
    expiresAt: now + spec.durationSeconds * 1000,
    paymentMethod: 'none',
    paymentStatus: 'not_required',
    paymentReference: null,
  };
}

export function formatPackagePriceIdr(price: number): string {
  return `Rp${new Intl.NumberFormat('id-ID').format(price)}`;
}

/**
 * Computes signed remaining seconds from `expiresAt - now`:
 * - Positive (> 0): remaining time before normal 15-min limit (ceil so 15:00..00:01)
 * - Zero (0): exact expiry boundary (00:00)
 * - Negative (< 0): overtime seconds past normal limit (-00:01, -01:00, -05:00, ...)
 */
export function computeSignedRemainingSeconds(expiresAt: number, now = Date.now()): number {
  const diffMs = expiresAt - now;
  if (diffMs > 0) {
    return Math.ceil(diffMs / 1000);
  }
  const overtimeSec = Math.floor(Math.abs(diffMs) / 1000);
  return overtimeSec === 0 ? 0 : -overtimeSec;
}

export function formatRemainingSeconds(seconds: number): string {
  const isNegative = seconds < 0;
  const absSec = Math.floor(Math.abs(seconds));
  const mins = Math.floor(absSec / 60);
  const secs = absSec % 60;
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return isNegative ? `-${base}` : base;
}

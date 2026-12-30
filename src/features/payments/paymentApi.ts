import type { OvertimePaymentStatus, PackageId } from '../../types/frame';
import type { ActivatePaidSessionPayload } from '../../state/session';

export const PENDING_ORDER_STORAGE_KEY = 'cekreklabs:pending-payment-order:v1';

export interface PaymentInstructions {
  title: string;
  steps: string[];
}

export interface PaymentCustomerInput {
  name: string;
  email?: string;
  phone?: string;
}

export type PublicOrderStatus = 'pending' | 'succeeded' | 'expired' | 'failed';

export interface PublicPaymentOrder {
  orderId: string;
  externalId: string;
  fintarTransactionId: string;
  packageId: PackageId;
  packageName: string;
  amount: number;
  currency: string;
  durationSeconds: number;
  filterEnabled: boolean;
  mode: 'test' | 'live';
  status: PublicOrderStatus;
  qrString: string | null;
  instructions: PaymentInstructions;
  expiresAt: string;
  expiresAtMs: number;
  paidAt: string | null;
  sessionConsumed: boolean;
  latePaidNeedsRecovery: boolean;
  customer: {
    name: string;
    email: string | null;
    phone: string | null;
  };
  unlockedSession?: ActivatePaidSessionPayload;
}

export interface PaymentPublicConfig {
  ok: boolean;
  paymentEnabled: boolean;
  mode: 'test' | 'live';
  fintarConfigured: boolean;
  webhookConfigured: boolean;
  paymentExpiryMinutes: number;
  sessionDurationSeconds?: number;
  overtimeWarningSeconds?: number;
  overtimePaymentThresholdSeconds?: number;
  overtimeFee?: number;
  packages: Record<
    PackageId,
    {
      packageId: PackageId;
      name: string;
      itemName: string;
      price: number;
      durationSeconds: number;
      filterEnabled: boolean;
    }
  >;
}

export interface StoredPendingPaymentOrder {
  orderId: string;
  orderAccessToken: string;
  packageId: PackageId;
  customer?: PaymentCustomerInput;
}

export function loadPendingPaymentOrderStorage(): StoredPendingPaymentOrder | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(PENDING_ORDER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPendingPaymentOrder>;
    if (
      !parsed ||
      typeof parsed.orderId !== 'string' ||
      typeof parsed.orderAccessToken !== 'string' ||
      (parsed.packageId !== 'BASIC' && parsed.packageId !== 'PREMIUM')
    ) {
      return null;
    }
    return {
      orderId: parsed.orderId,
      orderAccessToken: parsed.orderAccessToken,
      packageId: parsed.packageId,
      customer: {
        name: parsed.customer?.name || '',
        email: parsed.customer?.email || undefined,
        phone: parsed.customer?.phone || undefined,
      },
    };
  } catch {
    return null;
  }
}

export function savePendingPaymentOrderStorage(entry: StoredPendingPaymentOrder): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(PENDING_ORDER_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage errors
  }
}

export function clearPendingPaymentOrderStorage(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(PENDING_ORDER_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Parses a unified "Email atau Nomor HP/WhatsApp" input string cleanly into
 * `{ email }` or `{ phone }` without fabricating fake customer details.
 */
export function parseCustomerContactInput(rawContact: string): {
  email?: string;
  phone?: string;
  error?: string;
} {
  const trimmed = rawContact.trim();
  if (!trimmed) {
    return { error: 'Mohon isi alamat email atau nomor HP/WhatsApp.' };
  }
  if (trimmed.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
      return { error: 'Format alamat email belum valid.' };
    }
    return { email: trimmed.toLowerCase() };
  }
  const digits = trimmed.replace(/[\s().-]+/g, '');
  if (!/^(?:\+?62|0)8[1-9][0-9]{6,11}$/.test(digits)) {
    return {
      error: 'Masukkan alamat email yang valid atau nomor HP (contoh: 081234567890).',
    };
  }
  return { phone: digits };
}

export async function fetchPaymentPublicConfig(): Promise<PaymentPublicConfig> {
  const res = await fetch('/api/payments/config', {
    method: 'GET',
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as Partial<PaymentPublicConfig> & {
    error?: string;
  };
  if (!res.ok || !data.packages) {
    throw new Error(data.error || `Gagal memuat konfigurasi pembayaran (${res.status}).`);
  }
  return data as PaymentPublicConfig;
}

export async function createOrResumePaymentOrder(params: {
  packageId: PackageId;
  customer?: PaymentCustomerInput;
  previousOrderId?: string | null;
  previousOrderAccessToken?: string | null;
  replaceExpired?: boolean;
}): Promise<{
  reusedPaidOrder: boolean;
  reusedPendingOrder: boolean;
  orderAccessToken: string;
  order: PublicPaymentOrder;
}> {
  const res = await fetch('/api/payments/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      packageId: params.packageId,
      customer: params.customer,
      previousOrderId: params.previousOrderId ?? undefined,
      previousOrderAccessToken: params.previousOrderAccessToken ?? undefined,
      replaceExpired: Boolean(params.replaceExpired),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    reusedPaidOrder?: boolean;
    reusedPendingOrder?: boolean;
    orderAccessToken?: string;
    order?: PublicPaymentOrder;
    error?: string;
  };
  if (!res.ok || !data.order || !data.orderAccessToken) {
    throw new Error(data.error || `Gagal membuat QRIS pembayaran (${res.status}).`);
  }
  return {
    reusedPaidOrder: Boolean(data.reusedPaidOrder),
    reusedPendingOrder: Boolean(data.reusedPendingOrder),
    orderAccessToken: data.orderAccessToken,
    order: data.order,
  };
}

export async function pollPaymentOrderStatus(params: {
  orderId: string;
  orderAccessToken: string;
  reconcile?: boolean;
}): Promise<PublicPaymentOrder> {
  const qs = params.reconcile ? '?reconcile=1' : '';
  const res = await fetch(`/api/payments/orders/${encodeURIComponent(params.orderId)}${qs}`, {
    method: 'GET',
    headers: {
      'X-Order-Access-Token': params.orderAccessToken,
    },
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as {
    order?: PublicPaymentOrder;
    error?: string;
  };
  if (!res.ok || !data.order) {
    throw new Error(data.error || `Gagal memeriksa status pembayaran (${res.status}).`);
  }
  return data.order;
}

export async function abandonPaymentOrder(params: {
  orderId: string;
  orderAccessToken: string;
}): Promise<void> {
  try {
    await fetch(`/api/payments/orders/${encodeURIComponent(params.orderId)}/abandon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Order-Access-Token': params.orderAccessToken,
      },
    });
  } catch {
    // Best-effort abandon notification
  }
}

export interface VerifiedBackendSessionInfo {
  sessionId: string;
  packageId: PackageId;
  price: number;
  durationSeconds: number;
  filterEnabled: boolean;
  orderId: string;
  externalId: string;
  fintarTransactionId: string;
  sessionStartedAt: number;
  sessionExpiresAt: number;
  timerStoppedAt: number | null;
  normalDurationSeconds?: number;
  actualDurationSeconds?: number;
  overtimeSeconds?: number;
  sessionEndedAt?: number | null;
  isOvertime?: boolean;
  overtimePaymentStatus?: OvertimePaymentStatus;
  overtimeRequired?: boolean;
  overtimeFee?: number;
  overtimeOrderId?: string | null;
  overtimeWarningSeconds?: number;
  overtimePaymentThresholdSeconds?: number;
}

export async function activateQrisSessionOnBackend(params: {
  orderId: string;
  orderAccessToken: string;
}): Promise<void> {
  const res = await fetch('/api/payments/session/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(params),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({})) as { ok?: boolean };
  if (!res.ok || data.ok !== true) {
    throw new Error('Pembayaran sudah diterima, tetapi aktivasi sesi belum berhasil. Coba lanjutkan sesi tanpa membayar ulang.');
  }
  // Do not navigate or discard the pending order until the browser can use the
  // cookie. A blocked cookie/edge request must leave a recoverable paid screen.
  const verified = await verifyPaidSessionOnBackend({});
  if (!verified.valid || verified.transientError || verified.session?.orderId !== params.orderId) {
    throw new Error('Sesi pembayaran belum dapat diverifikasi.');
  }
}

export async function verifyPaidSessionOnBackend(params: {
  orderId?: string | null;
  paidSessionToken?: string | null;
}): Promise<{
  paymentEnabled: boolean;
  valid: boolean;
  reason?: string;
  transientError?: boolean;
  session?: VerifiedBackendSessionInfo;
}> {
  void params;
  // CASH redemption establishes an HttpOnly session cookie. No bearer proof is
  // sent from JavaScript during the normal browser verification path.
  const res = await fetch('/api/payments/session/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as {
    paymentEnabled?: boolean;
    valid?: boolean;
    reason?: string;
    session?: VerifiedBackendSessionInfo;
  };
  if (!res.ok) {
    return { paymentEnabled: true, valid: false, reason: 'http_error', transientError: true };
  }
  return {
    paymentEnabled: Boolean(data.paymentEnabled),
    valid: Boolean(data.valid),
    reason: data.reason,
    transientError: false,
    session: data.session,
  };
}

export async function stopSessionTimerOnBackend(params: {
  orderId?: string | null;
  paidSessionToken?: string | null;
  sessionId?: string | null;
}): Promise<{ blockedByOvertime: boolean }> {
  if (!params.orderId && !params.sessionId) return { blockedByOvertime: false };
  const res = await fetch('/api/payments/session/stop-timer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: params.orderId ?? null,
      paidSessionToken: params.paidSessionToken ?? null,
      sessionId: params.sessionId ?? null,
    }),
  });
  const data = await res.json().catch(() => ({})) as { code?: string; error?: string };
  if (res.status === 402 && data.code === 'OVERTIME_PAYMENT_REQUIRED') {
    return { blockedByOvertime: true };
  }
  if (!res.ok) throw new Error(data.error || 'Gagal memvalidasi pembayaran sebelum cetak.');
  return { blockedByOvertime: false };
}

export async function consumePaidSessionOnBackend(params: {
  orderId?: string | null;
  paidSessionToken?: string | null;
  sessionId?: string | null;
}): Promise<void> {
  if (!params.orderId && !params.sessionId) return;
  const res = await fetch('/api/payments/session/consume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: params.orderId ?? null,
      paidSessionToken: params.paidSessionToken ?? null,
      sessionId: params.sessionId ?? null,
    }),
  });
  const data = await res.json().catch(() => ({})) as { consumed?: boolean; error?: string };
  if (!res.ok || data.consumed !== true) {
    throw new Error('Sesi belum dapat ditutup. Periksa pembayaran overtime dan coba lagi; hasil foto tetap dipertahankan.');
  }
}

export interface OperatorRevenueSummary {
  packageRevenue: number;
  overtimeRevenue: number;
  totalRevenue: number;
  paidPackageCount: number;
  paidOvertimeCount: number;
  qrisPackageRevenue?: number;
  qrisPackageCount?: number;
  cashPackageRevenue?: number;
  cashPackageCount?: number;
  complimentaryCount?: number;
  qrisOvertimeRevenue?: number;
  qrisOvertimeCount?: number;
  cashOvertimeRevenue?: number;
  cashOvertimeCount?: number;
  waivedOvertimeCount: number;
}

export interface OperatorAuditLogEntry {
  timestamp: string;
  action: string;
  orderId?: string;
  externalId?: string;
  sessionId?: string | null;
  paymentMethod?: string;
  amount?: number;
  amountWaived?: number;
  operatorLabel?: string;
  reason?: string;
}

export interface OperatorRecoverOrderSummary {
  orderId: string;
  externalId: string;
  fintarTransactionId: string | null;
  packageId: PackageId;
  amount: number;
  paymentMethod?: 'QRIS' | 'CASH' | 'COMPLIMENTARY';
  operatorLabel?: string | null;
  status: PublicOrderStatus | 'cash_paid' | 'complimentary';
  sessionConsumed: boolean;
  latePaidNeedsRecovery: boolean;
  customerName: string;
  customerContact: string;
  createdAt: number;
  paidAt: string | null;
  normalDurationSeconds?: number;
  actualDurationSeconds?: number;
  overtimeSeconds?: number;
  sessionStartedAt?: number | null;
  sessionEndedAt?: number | null;
  isOvertime?: boolean;
  overtimePaymentStatus?: OvertimePaymentStatus;
  overtimePaymentMethod?: 'QRIS' | 'CASH' | null;
  overtimeRequired?: boolean;
  overtimeFee?: number;
  overtimePaidAmount?: number;
  overtimeFintarTransactionId?: string | null;
  printStatus?: string;
}

export async function createOrResumeOvertimeOrder(params: {
  orderId: string;
  paidSessionToken: string;
  replaceExpired?: boolean;
}): Promise<{
  alreadyPaid: boolean;
  reusedPendingOrder: boolean;
  overtimeStatus: OvertimePaymentStatus | string;
  order: PublicPaymentOrder | null;
}> {
  const res = await fetch('/api/payments/overtime/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Payment-Order-Id': params.orderId,
      'X-Payment-Session-Token': params.paidSessionToken,
    },
    body: JSON.stringify({
      orderId: params.orderId,
      paidSessionToken: params.paidSessionToken,
      replaceExpired: Boolean(params.replaceExpired),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    alreadyPaid?: boolean;
    reusedPendingOrder?: boolean;
    overtimeStatus?: OvertimePaymentStatus | string;
    order?: PublicPaymentOrder | null;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Gagal membuat QRIS overtime (${res.status}).`);
  }
  return {
    alreadyPaid: Boolean(data.alreadyPaid),
    reusedPendingOrder: Boolean(data.reusedPendingOrder),
    overtimeStatus: data.overtimeStatus ?? 'pending',
    order: data.order ?? null,
  };
}

export async function pollOvertimeOrderStatus(params: {
  overtimeOrderId: string;
  parentOrderId: string;
  paidSessionToken: string;
  reconcile?: boolean;
}): Promise<{
  overtimeStatus: OvertimePaymentStatus | string;
  order: PublicPaymentOrder;
}> {
  const qs = params.reconcile ? '?reconcile=1' : '';
  const res = await fetch(
    `/api/payments/overtime/orders/${encodeURIComponent(params.overtimeOrderId)}${qs}`,
    {
      method: 'GET',
      headers: {
        'X-Payment-Order-Id': params.parentOrderId,
        'X-Payment-Session-Token': params.paidSessionToken,
      },
      cache: 'no-store',
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    overtimeStatus?: OvertimePaymentStatus | string;
    order?: PublicPaymentOrder;
    error?: string;
  };
  if (!res.ok || !data.order) {
    throw new Error(data.error || `Gagal memeriksa status pembayaran overtime (${res.status}).`);
  }
  return {
    overtimeStatus: data.overtimeStatus ?? data.order.status,
    order: data.order,
  };
}

export async function operatorActivateManualSession(params: {
  operatorPin: string;
  packageId: PackageId;
  paymentMethod: 'CASH' | 'COMPLIMENTARY';
  previousOrderId?: string | null;
  operatorLabel?: string;
  note?: string;
}): Promise<{
  reusedPaidQris: boolean;
  paymentMethod: 'CASH' | 'COMPLIMENTARY';
  amount: number;
  unlockedSession: ActivatePaidSessionPayload;
}> {
  const res = await fetch('/api/payments/operator/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operatorPin: params.operatorPin,
      action: 'manual_activate',
      packageId: params.packageId,
      paymentMethod: params.paymentMethod,
      previousOrderId: params.previousOrderId ?? null,
      operatorLabel: params.operatorLabel || 'Petugas Booth',
      note: params.note || '',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    reusedPaidQris?: boolean;
    paymentMethod?: 'CASH' | 'COMPLIMENTARY';
    amount?: number;
    unlockedSession?: ActivatePaidSessionPayload;
    error?: string;
  };
  if (!res.ok || !data.unlockedSession) {
    throw new Error(data.error || 'Gagal membuka sesi manual.');
  }
  return {
    reusedPaidQris: Boolean(data.reusedPaidQris),
    paymentMethod: data.paymentMethod ?? params.paymentMethod,
    amount: Number(data.amount ?? 0),
    unlockedSession: data.unlockedSession,
  };
}

export async function operatorConfirmCashOvertime(params: {
  operatorPin: string;
  orderId: string;
  operatorLabel?: string;
  reason?: string;
}): Promise<void> {
  const res = await fetch('/api/payments/operator/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operatorPin: params.operatorPin,
      action: 'cash_overtime',
      orderId: params.orderId,
      operatorLabel: params.operatorLabel || 'Petugas Booth',
      reason: params.reason || 'Pembayaran overtime tunai Rp5.000 dikonfirmasi petugas',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Gagal mengonfirmasi pembayaran overtime tunai.');
  }
}

export async function operatorWaiveOvertimeFee(params: {
  operatorPin: string;
  orderId: string;
  reason?: string;
}): Promise<void> {
  const res = await fetch('/api/payments/operator/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operatorPin: params.operatorPin,
      action: 'waive_overtime',
      orderId: params.orderId,
      reason: params.reason || 'Pembebasan biaya overtime oleh petugas',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Gagal membebaskan biaya overtime.');
  }
}

export async function operatorEndPaidSession(params: {
  operatorPin: string;
  orderId: string;
}): Promise<void> {
  const res = await fetch('/api/payments/operator/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operatorPin: params.operatorPin,
      action: 'end_session',
      orderId: params.orderId,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Gagal mengakhiri sesi.');
  }
}

export async function operatorListPaymentOrders(
  operatorPin: string,
): Promise<{
  orders: OperatorRecoverOrderSummary[];
  webhookUrl: string | null;
  summary: OperatorRevenueSummary | null;
  auditLog: OperatorAuditLogEntry[];
}> {
  const res = await fetch('/api/payments/operator/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operatorPin, action: 'list' }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    orders?: OperatorRecoverOrderSummary[];
    webhookUrl?: string | null;
    summary?: OperatorRevenueSummary | null;
    auditLog?: OperatorAuditLogEntry[];
    error?: string;
  };
  if (!res.ok || !data.orders) {
    throw new Error(data.error || 'PIN petugas tidak valid.');
  }
  return {
    orders: data.orders,
    webhookUrl: typeof data.webhookUrl === 'string' ? data.webhookUrl : null,
    summary: data.summary ?? null,
    auditLog: Array.isArray(data.auditLog) ? data.auditLog : [],
  };
}

export async function operatorUnlockPaidOrder(params: {
  operatorPin: string;
  orderIdOrExternalId: string;
}): Promise<{ unlockedSession: ActivatePaidSessionPayload; order: PublicPaymentOrder }> {
  const res = await fetch('/api/payments/operator/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operatorPin: params.operatorPin,
      action: 'unlock',
      orderId: params.orderIdOrExternalId.trim(),
      externalId: params.orderIdOrExternalId.trim(),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    unlockedSession?: ActivatePaidSessionPayload;
    order?: PublicPaymentOrder;
    error?: string;
  };
  if (!res.ok || !data.unlockedSession || !data.order) {
    throw new Error(data.error || 'Gagal memulihkan transaksi.');
  }
  return {
    unlockedSession: data.unlockedSession,
    order: data.order,
  };
}

export interface RedeemCashCodeResponse {
  ok: boolean;
  type?: 'SESSION' | 'OVERTIME';
  order?: PublicPaymentOrder;
  unlockedSession?: ActivatePaidSessionPayload;
  sessionId?: string;
  overtimeFeeStatus?: string;
  overtimePaymentStatus?: OvertimePaymentStatus | string;
  transactionId?: string;
  error?: string;
}

export async function redeemCashPaymentCode(params: {
  code: string;
  packageId: 'BASIC' | 'PREMIUM' | 'OVERTIME' | 'FILTER_UPGRADE';
  sessionId?: string | null;
  previousOrderId?: string | null;
}): Promise<RedeemCashCodeResponse> {
  const res = await fetch('/api/payments/cash/redeem', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: params.code.replace(/\D+/g, ''),
      packageId: params.packageId,
      sessionId: params.sessionId || null,
      previousOrderId: params.previousOrderId || null,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as RedeemCashCodeResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Kode pembayaran tidak valid.');
  }
  return data;
}

export async function createOrResumeFilterUpgradeOrder(params: {
  parentOrderId: string;
  paidSessionToken: string;
  replaceExpired?: boolean;
}): Promise<{
  alreadyUnlocked?: boolean;
  reusedPendingOrder?: boolean;
  orderAccessToken?: string;
  order?: PublicPaymentOrder;
}> {
  const res = await fetch('/api/payments/filter-upgrade/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Payment-Order-Id': params.parentOrderId,
      'X-Payment-Session-Token': params.paidSessionToken,
    },
    body: JSON.stringify({
      parentOrderId: params.parentOrderId,
      paidSessionToken: params.paidSessionToken,
      replaceExpired: Boolean(params.replaceExpired),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    alreadyUnlocked?: boolean;
    reusedPendingOrder?: boolean;
    orderAccessToken?: string;
    order?: PublicPaymentOrder;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Gagal membuat QRIS upgrade filter.');
  }
  return data;
}

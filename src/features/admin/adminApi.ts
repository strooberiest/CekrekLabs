/**
 * Typed client for CekrekLabs Admin Dashboard REST API (`/api/admin/*`).
 * Always uses `credentials: 'include'` for secure HTTP-only session cookies.
 */

export type AdminRole = 'SUPER_ADMIN' | 'OPERATOR';

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  role: AdminRole;
  isActive?: boolean;
  createdAt?: number;
  lastLoginAt?: number | null;
}

export interface CashCodeRecord {
  id: string;
  code: string | null;
  codeMasked: string;
  packageId: 'BASIC' | 'PREMIUM' | 'OVERTIME' | 'FILTER_UPGRADE' | 'FREE';
  amount: number;
  status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'CANCELLED';
  transactionId: string;
  boothSessionId: string | null;
  targetSessionId: string | null;
  replacedFromCodeId: string | null;
  reason: string | null;
  createdByUserId: string;
  createdByName: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  cancelledAt: number | null;
}

export interface UnifiedTransaction {
  id: string;
  fintarTransactionId?: string | null;
  packageId: string;
  amount: number;
  paymentMethod:
    | 'QRIS'
    | 'CASH'
    | 'COMPLIMENTARY'
    | 'OVERTIME_QRIS'
    | 'OVERTIME_CASH'
    | 'OVERTIME_WAIVED'
    | 'FILTER_UPGRADE_QRIS'
    | 'FILTER_UPGRADE_CASH';
  status: string;
  paidAt: number;
  sessionId: string | null;
  operatorName: string;
  actualDurationSeconds: number | null;
  overtimeSeconds: number;
  printStatus: string;
  galleryStatus: string;
  mode: string;
  countsAsRevenue: boolean;
  notes?: string | null;
}

export interface ActiveBoothSession {
  sessionId: string;
  orderId: string;
  packageId: string;
  paymentMethod: string;
  amount?: number;
  sessionStartedAt: number | null;
  sessionExpiresAt: number | null;
  remainingSeconds: number;
  usedSeconds?: number;
  overtimeFeeStatus: string;
  printStatus: string;
  galleryStatus?: string;
}

export interface AdminOverviewData {
  stats: {
    totalRevenue: number;
    todayRevenue: number;
    qrisRevenue: number;
    cashRevenue: number;
    overtimeRevenue: number;
    filterUpgradeRevenue?: number;
    filterUpgradeCount?: number;
    totalCustomers: number;
    basicCount: number;
    premiumCount: number;
    freeCount: number;
    activeCashCodesCount: number;
    activeSessionsCount: number;
    overtimeCount: number;
    overtimeWaivedCount: number;
  };
  charts: {
    dailyRevenue: Array<{ date: string; revenue: number }>;
    hourlyCustomers: Array<{ hour: number; count: number }>;
    packageComparison: Array<{ label: string; value: number }>;
    paymentMethodComparison: Array<{ label: string; value: number }>;
    overtimeStats: Array<{ label: string; value: number }>;
  };
  systemStatus: {
    paymentMode: string;
    qrisEnabled: boolean;
    cashEnabled: boolean;
    cameraOnline: boolean;
    cameraCount: number;
    printerOnline: boolean;
    printerName: string;
    boothConnected: boolean;
    galleriesTotal: number;
    galleriesReady: number;
  };
  activeSessions: ActiveBoothSession[];
}

export interface AdminFrameSlot {
  id: string;
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  cropMode: 'cover' | 'contain';
  maskShape: 'rect' | 'rounded' | 'circle';
  layer: 'under' | 'over';
}

export interface AdminCustomFrame {
  id: string;
  origin?: 'custom' | 'managed';
  sourceKey?: string;
  name: string;
  category: string;
  publicUrl: string;
  width: number;
  height: number;
  printSizePreset: '2x6' | '4x6' | 'custom';
  dpi: number;
  slots: AdminFrameSlot[];
  sortOrder: number;
  isActive: boolean;
  isFeatured: boolean;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface AdminFilterOverride {
  filterId: string;
  name: string;
  category: string;
  defaultIntensity: number;
  sortOrder: number;
  isActive: boolean;
  isFeatured?: boolean;
  featuredOrder?: number;
  lutUrl: string | null;
  isCustom: boolean;
  updatedAt?: number;
}

export interface AdminSticker {
  id: string;
  origin?: 'custom' | 'managed';
  sourceKey?: string;
  name: string;
  category: string;
  publicUrl: string;
  defaultScale: number;
  sortOrder: number;
  isActive: boolean;
  createdAt: number;
}

export interface AdminIdol {
  id: string;
  origin?: 'custom' | 'managed';
  sourceKey?: string;
  name: string;
  groupName: string;
  publicUrl: string;
  defaultScale: number;
  defaultX: number;
  defaultY: number;
  sortOrder: number;
  isActive: boolean;
  createdAt: number;
}

export interface AdminGalleryItem {
  tokenHash: string;
  sessionId: string;
  sessionCode?: string | null;
  frameName?: string | null;
  createdAt: number;
  completedAt: number;
  expiresAt: number;
  fileCount: number;
  totalBytes: number;
  uploadStatus: string;
  galleryStatus: string;
  publicUrl?: string | null;
  localPath?: string | null;
  autoDeleteScheduled: boolean;
}

export interface AdminAppSettings {
  businessName: string;
  logoUrl: string;
  basicPrice: number;
  premiumPrice: number;
  sessionDurationSeconds: number;
  cameraCountdownSeconds: number;
  overtimeToleranceSeconds: number;
  redVignetteSeconds: number;
  overtimeFee: number;
  cashCodeExpiryMinutes: number;
  galleryRetentionDays: number;
  printCopies: number;
  qrisEnabled: boolean;
  cashEnabled: boolean;
  maintenanceMode: boolean;
  cameraConfig: {
    sourceType: 'webcam' | 'canon_eos_m10';
    deviceId: string;
    deviceLabel: string;
    resolution: string;
    targetFps: number;
    mirrorPreview: boolean;
    iso: string;
    shutterSpeed: string;
    aperture: string;
    exposureCompensation: number;
  };
  printerConfig: {
    printerName: string;
    paperSize: string;
    orientation: 'portrait' | 'landscape';
    copies: number;
    marginMm: number;
    scaling: 'fit' | 'fill' | 'actual';
    silentMode: boolean;
  };
}

export interface AdminAuditLog {
  id: string;
  actorUserId: string | null;
  actorUsername: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: number;
}

async function adminFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (${res.status})`);
  }
  return data;
}

export const adminApi = {
  bootstrapStatus: () => adminFetch<{ hasAdminUsers: boolean }>('/api/admin/auth/bootstrap-status'),
  login: (username: string, password: string) =>
    adminFetch<{ ok: boolean; user: AdminUser }>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => adminFetch<{ ok: boolean }>('/api/admin/auth/logout', { method: 'POST' }),
  me: () => adminFetch<{ user: AdminUser }>('/api/admin/auth/me'),

  overview: (params?: { from?: string; to?: string; mode?: string }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.mode) qs.set('mode', params.mode);
    return adminFetch<AdminOverviewData>(`/api/admin/overview${qs.toString() ? `?${qs}` : ''}`);
  },

  listCashCodes: (params?: { status?: string; packageId?: string; createdBy?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.packageId) qs.set('packageId', params.packageId);
    if (params?.createdBy) qs.set('createdBy', params.createdBy);
    return adminFetch<{ codes: CashCodeRecord[] }>(
      `/api/admin/cash-codes${qs.toString() ? `?${qs}` : ''}`,
    );
  },
  createCashCode: (payload: {
    packageId: 'BASIC' | 'PREMIUM' | 'OVERTIME' | 'FILTER_UPGRADE' | 'FREE';
    targetSessionId?: string | null;
    reason?: string | null;
  }) =>
    adminFetch<{ ok: boolean; codeRecord: CashCodeRecord }>('/api/admin/cash-codes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cancelCashCode: (id: string) =>
    adminFetch<{ ok: boolean; codeRecord: CashCodeRecord }>(`/api/admin/cash-codes/${id}/cancel`, {
      method: 'POST',
    }),
  replaceCashCode: (id: string) =>
    adminFetch<{ ok: boolean; codeRecord: CashCodeRecord }>(`/api/admin/cash-codes/${id}/replace`, {
      method: 'POST',
    }),

  listTransactions: (params?: { mode?: string; method?: string; from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.mode) qs.set('mode', params.mode);
    if (params?.method) qs.set('method', params.method);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    return adminFetch<{ transactions: UnifiedTransaction[] }>(
      `/api/admin/transactions${qs.toString() ? `?${qs}` : ''}`,
    );
  },

  sessionAction: (
    sessionId: string,
    action: 'extend' | 'waive-overtime' | 'end',
    body?: Record<string, unknown>,
  ) =>
    adminFetch<{ ok: boolean }>(`/api/admin/sessions/${encodeURIComponent(sessionId)}/${action}`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  listFrames: () => adminFetch<{ frames: AdminCustomFrame[] }>('/api/admin/frames'),
  createFrame: (payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean; frame: AdminCustomFrame }>('/api/admin/frames', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateFrame: (id: string, payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean }>(`/api/admin/frames/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteFrame: (id: string) =>
    adminFetch<{ ok: boolean }>(`/api/admin/frames/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listFilters: () => adminFetch<{ overrides: AdminFilterOverride[] }>('/api/admin/filters'),
  upsertFilter: (payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean; filterId: string }>('/api/admin/filters', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listStickers: () => adminFetch<{ stickers: AdminSticker[] }>('/api/admin/stickers'),
  createSticker: (payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean; sticker: AdminSticker }>('/api/admin/stickers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSticker: (id: string, payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean }>(`/api/admin/stickers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteSticker: (id: string) =>
    adminFetch<{ ok: boolean }>(`/api/admin/stickers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listIdols: () => adminFetch<{ idols: AdminIdol[] }>('/api/admin/idols'),
  createIdol: (payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean; idol: AdminIdol }>('/api/admin/idols', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateIdol: (id: string, payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean }>(`/api/admin/idols/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteIdol: (id: string) =>
    adminFetch<{ ok: boolean }>(`/api/admin/idols/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listGalleries: () => adminFetch<{ galleries: AdminGalleryItem[] }>('/api/admin/galleries'),
  deleteGallery: (tokenHash: string) =>
    adminFetch<{ ok: boolean }>(`/api/admin/galleries/${encodeURIComponent(tokenHash)}`, {
      method: 'DELETE',
    }),

  getCamera: () =>
    adminFetch<{
      cameraConfig: AdminAppSettings['cameraConfig'];
      hardware: {
        detectedCount: number;
        devices: Array<{ id: string; label: string; type: string; supportsManualExposure: boolean }>;
        canonBridgeSupported: boolean;
      };
    }>('/api/admin/camera'),
  updateCamera: (patch: Partial<AdminAppSettings['cameraConfig']>) =>
    adminFetch<{ ok: boolean; cameraConfig: AdminAppSettings['cameraConfig'] }>(
      '/api/admin/camera',
      { method: 'PUT', body: JSON.stringify(patch) },
    ),

  getPrinter: () =>
    adminFetch<{
      printerConfig: AdminAppSettings['printerConfig'];
      detected: {
        available: boolean;
        activePrinter: string;
        printers: Array<{ name: string; status: string; online: boolean }>;
      };
    }>('/api/admin/printer'),
  updatePrinter: (patch: Partial<AdminAppSettings['printerConfig']>) =>
    adminFetch<{ ok: boolean; printerConfig: AdminAppSettings['printerConfig'] }>(
      '/api/admin/printer',
      { method: 'PUT', body: JSON.stringify(patch) },
    ),
  testPrint: () =>
    adminFetch<{ ok: boolean; online: boolean; message: string }>('/api/admin/printer/test', {
      method: 'POST',
    }),

  getSettings: () => adminFetch<{ settings: AdminAppSettings }>('/api/admin/settings'),
  updateSettings: (patch: Partial<AdminAppSettings>) =>
    adminFetch<{ ok: boolean; settings: AdminAppSettings }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  listUsers: () => adminFetch<{ users: AdminUser[] }>('/api/admin/users'),
  createUser: (payload: {
    username: string;
    password: string;
    displayName: string;
    role: AdminRole;
  }) =>
    adminFetch<{ ok: boolean; user: AdminUser }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (id: string, payload: Record<string, unknown>) =>
    adminFetch<{ ok: boolean; user: AdminUser }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string) =>
    adminFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listAuditLogs: (limit = 150) =>
    adminFetch<{ logs: AdminAuditLog[] }>(`/api/admin/audit-logs?limit=${limit}`),
};

export function formatIdr(amount: number): string {
  return `Rp${Math.round(amount || 0).toLocaleString('id-ID')}`;
}

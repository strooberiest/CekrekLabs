/**
 * CekrekLabs — Fintar.id Direct API Dynamic QRIS Payment & Paid-Session Service
 *
 * Security Guarantees:
 * - Server-side ONLY Fintar Direct API integration (`POST /v1/transactions`, `GET /v1/transactions/:id`)
 * - Never exposes `FINTAR_API_KEY` or `FINTAR_WEBHOOK_SECRET` to frontend, logs, or responses
 * - Package pricing is strictly determined by backend configuration (`BASIC_PRICE`, `PREMIUM_PRICE`)
 * - Requires honest customer `name` + (`email` or `phone`) — never fabricates fake customer data
 * - Enforces unique `Idempotency-Key` per order and reuses active pending/paid orders across refreshes
 * - Verifies `Fintar-Signature-V1` (`t=<unix>,v1=<hmac_sha256_hex>`) over raw request body with
 *   `crypto.timingSafeEqual` and 5-minute replay-attack window (`<= 300s`), plus `Fintar-Event-Id` deduplication
 * - Strictly requires verified `status === "succeeded"`, matching transaction ID, external ID, IDR currency,
 *   exact package nominal, and transaction mode (`test` vs `live`) before unlocking
 * - Single-use paid sessions: 1 payment = 1 photo session; marked consumed when session completes
 * - Late payments on superseded/abandoned orders are quarantined for PIN-verified operator recovery
 *   so they NEVER unlock a different customer's kiosk session.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { loadServerEnv, syncServerEnvIfChanged } from './envLoader.mjs';

const ROOT_DIR = process.cwd();
const PAYMENTS_DIR = path.resolve(
  process.env.CEKREKLABS_PAYMENT_RUNTIME_DIR || path.join(ROOT_DIR, '.booth-runtime', 'payments'),
);
const ORDERS_DIR = path.join(PAYMENTS_DIR, 'orders');
const EVENTS_FILE = path.join(PAYMENTS_DIR, 'processed-events.json');
const AUDIT_LOG_FILE = path.join(PAYMENTS_DIR, 'audit-log.jsonl');
const TUNNEL_META_FILE = path.join(PAYMENTS_DIR, 'webhook-tunnel.json');

function appendPaymentAuditLog(entry) {
  try {
    fs.mkdirSync(PAYMENTS_DIR, { recursive: true });
    const record = {
      timestamp: new Date().toISOString(),
      ...entry,
    };
    fs.appendFileSync(AUDIT_LOG_FILE, `${JSON.stringify(record)}\n`, 'utf8');
  } catch {
    // Best-effort audit log append
  }
}

function readRecentAuditLogs(limit = 20) {
  try {
    if (!fs.existsSync(AUDIT_LOG_FILE)) return [];
    const lines = fs
      .readFileSync(AUDIT_LOG_FILE, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    return lines
      .slice(-limit)
      .reverse()
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function readActiveTunnelWebhookUrl() {
  const configuredPublicWebhook = String(process.env.FINTAR_WEBHOOK_PUBLIC_URL || '').trim();
  if (configuredPublicWebhook.startsWith('https://')) {
    return configuredPublicWebhook;
  }
  try {
    if (!fs.existsSync(TUNNEL_META_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(TUNNEL_META_FILE, 'utf8'));
    return typeof parsed?.webhookUrl === 'string' ? parsed.webhookUrl : null;
  } catch {
    return null;
  }
}

const WEBHOOK_TOLERANCE_SECONDS = 300; // Official Fintar 5-minute replay window
const RECONCILE_COOLDOWN_MS = 12_000; // Respect Fintar API rate limits
const MAX_PROCESSED_EVENTS = 2000;
const OPERATOR_PIN_MAX_FAILURES = 5;
const OPERATOR_PIN_LOCKOUT_MS = 5 * 60 * 1000; // 5-minute lockout after 5 wrong PINs

const operatorPinFailures = new Map();

function getClientKeyForPin(req) {
  const raw =
    req?.headers?.['cf-connecting-ip'] ||
    req?.headers?.['x-forwarded-for'] ||
    req?.socket?.remoteAddress ||
    'kiosk-local';
  return String(Array.isArray(raw) ? raw[0] : raw).split(',')[0].trim() || 'kiosk-local';
}

function checkOperatorPinLockout(req) {
  const key = getClientKeyForPin(req);
  const now = Date.now();
  const list = (operatorPinFailures.get(key) || []).filter((t) => now - t < OPERATOR_PIN_LOCKOUT_MS);
  if (list.length >= OPERATOR_PIN_MAX_FAILURES) {
    const oldest = list[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + OPERATOR_PIN_LOCKOUT_MS - now) / 1000));
    return { locked: true, retryAfterSec };
  }
  operatorPinFailures.set(key, list);
  return { locked: false, remainingAttempts: OPERATOR_PIN_MAX_FAILURES - list.length };
}

function recordOperatorPinFailure(req) {
  const key = getClientKeyForPin(req);
  const now = Date.now();
  const list = (operatorPinFailures.get(key) || []).filter((t) => now - t < OPERATOR_PIN_LOCKOUT_MS);
  list.push(now);
  operatorPinFailures.set(key, list);
  return Math.max(0, OPERATOR_PIN_MAX_FAILURES - list.length);
}

function clearOperatorPinFailures(req) {
  operatorPinFailures.delete(getClientKeyForPin(req));
}

export function resetOperatorPinRateLimitForTesting() {
  operatorPinFailures.clear();
}

function isOrderSessionAuthorized(order) {
  if (!order) return false;
  return (
    order.status === 'succeeded' ||
    order.paymentMethod === 'CASH' ||
    order.paymentMethod === 'COMPLIMENTARY'
  );
}

loadServerEnv(false);
fs.mkdirSync(ORDERS_DIR, { recursive: true });

const orderEmitter = new EventEmitter();
orderEmitter.setMaxListeners(100);

let customFetchImpl = null;

/**
 * Allows tests to inject a deterministic Fintar Sandbox HTTP mock without touching global fetch.
 */
export function setFintarFetchForTesting(fn) {
  customFetchImpl = fn;
}

function getFetch() {
  return customFetchImpl || globalThis.fetch;
}

export function getPaymentConfig() {
  syncServerEnvIfChanged();
  const modeRaw = String(process.env.FINTAR_MODE || 'test').trim().toLowerCase();
  const mode = modeRaw === 'live' ? 'live' : 'test';
  const enabledRaw = String(process.env.PAYMENT_ENABLED ?? 'true').trim().toLowerCase();
  const envEnabled = enabledRaw !== 'false' && enabledRaw !== '0' && enabledRaw !== 'no';
  const paymentEnabled = process.env.VITEST
    ? process.env.VITEST_ENFORCE_PAYMENT === 'true' && envEnabled
    : envEnabled;

  const basicPrice = Math.max(1000, Math.round(Number(process.env.BASIC_PRICE || 27000)));
  const premiumPrice = Math.max(1000, Math.round(Number(process.env.PREMIUM_PRICE || 30000)));
  const sessionDurationSeconds = Math.max(
    60,
    Math.round(Number(process.env.SESSION_DURATION_SECONDS || 600)),
  );
  const overtimeWarningSeconds = Math.max(
    1,
    Math.round(Number(process.env.OVERTIME_WARNING_SECONDS || 120)),
  );
  const overtimePaymentThresholdSeconds = Math.max(
    1,
    Math.round(Number(process.env.OVERTIME_PAYMENT_THRESHOLD_SECONDS || 300)),
  );
  const overtimeFee = Math.max(1000, Math.round(Number(process.env.OVERTIME_FEE || 5000)));
  const paymentExpiryMinutes = Math.min(
    1440,
    Math.max(1, Math.round(Number(process.env.PAYMENT_EXPIRY_MINUTES || 5))),
  );

  // Separate Live vs Sandbox credentials (falls back to FINTAR_API_KEY / FINTAR_WEBHOOK_SECRET)
  const apiKey = String(
    mode === 'live'
      ? process.env.FINTAR_LIVE_API_KEY || process.env.FINTAR_API_KEY || ''
      : process.env.FINTAR_SANDBOX_API_KEY || process.env.FINTAR_API_KEY || '',
  ).trim();
  const webhookSecret = String(
    mode === 'live'
      ? process.env.FINTAR_LIVE_WEBHOOK_SECRET || process.env.FINTAR_WEBHOOK_SECRET || ''
      : process.env.FINTAR_SANDBOX_WEBHOOK_SECRET || process.env.FINTAR_WEBHOOK_SECRET || '',
  ).trim();
  const webhookPublicUrl = String(process.env.FINTAR_WEBHOOK_PUBLIC_URL || '').trim();
  const apiUrl = String(process.env.FINTAR_API_URL || 'https://api.fintar.id/v1')
    .trim()
    .replace(/\/+$/, '');
  const operatorPin = String(process.env.BOOTH_OPERATOR_PIN || '').trim();
  const kioskCustomerName = String(
    process.env.FINTAR_KIOSK_CUSTOMER_NAME || 'Kiosk CekrekLabs',
  ).trim();
  const kioskCustomerEmail = String(
    process.env.FINTAR_KIOSK_CUSTOMER_EMAIL || 'cekreklabs@gmail.com',
  ).trim();

  return {
    apiKey,
    webhookSecret,
    webhookPublicUrl,
    apiUrl,
    mode,
    paymentEnabled,
    basicPrice,
    premiumPrice,
    sessionDurationSeconds,
    overtimeWarningSeconds,
    overtimePaymentThresholdSeconds,
    overtimeFee,
    paymentExpiryMinutes,
    operatorPin,
    kioskCustomerName,
    kioskCustomerEmail,
  };
}

export function isPaymentEnabled() {
  return getPaymentConfig().paymentEnabled;
}

export function getBackendPackageDefinition(packageId, cfg = getPaymentConfig()) {
  const durationMin = Math.max(1, Math.round(cfg.sessionDurationSeconds / 60));
  if (packageId === 'BASIC') {
    return {
      packageId: 'BASIC',
      name: 'Paket Tanpa Filter',
      itemName: `CekrekLabs — Paket Tanpa Filter (Sesi ${durationMin} Menit)`,
      price: cfg.basicPrice,
      durationSeconds: cfg.sessionDurationSeconds,
      filterEnabled: false,
    };
  }
  if (packageId === 'PREMIUM') {
    return {
      packageId: 'PREMIUM',
      name: 'Paket Dengan Filter',
      itemName: `CekrekLabs — Paket Dengan Filter (Sesi ${durationMin} Menit)`,
      price: cfg.premiumPrice,
      durationSeconds: cfg.sessionDurationSeconds,
      filterEnabled: true,
    };
  }
  return null;
}

function hashSecretToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function verifyHashedToken(expectedHash, providedToken) {
  if (!expectedHash || typeof providedToken !== 'string' || !providedToken.trim()) {
    return false;
  }
  const actualBuf = Buffer.from(hashSecretToken(providedToken.trim()), 'hex');
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function verifyPinTimingSafe(providedPin, expectedPin) {
  const a = typeof providedPin === 'string' ? providedPin.trim() : '';
  const b = typeof expectedPin === 'string' ? expectedPin.trim() : '';
  if (!a || !b) return false;
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function sanitizeOrderId(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim();
  return /^ord[_-][a-zA-Z0-9_-]{6,64}$/.test(cleaned) ? cleaned : null;
}

function getOrderPath(orderId) {
  return path.join(ORDERS_DIR, `${orderId}.json`);
}

function saveOrder(order) {
  fs.mkdirSync(ORDERS_DIR, { recursive: true });
  order.updatedAt = Date.now();
  const filePath = getOrderPath(order.orderId);
  const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  fs.writeFileSync(tmpPath, JSON.stringify(order, null, 2));
  fs.renameSync(tmpPath, filePath);
  orderEmitter.emit(`order:${order.orderId}`, order);
}

export function loadOrderById(orderId) {
  const safeId = sanitizeOrderId(orderId);
  if (!safeId) return null;
  const filePath = getOrderPath(safeId);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function listAllOrders() {
  if (!fs.existsSync(ORDERS_DIR)) return [];
  const list = [];
  for (const entry of fs.readdirSync(ORDERS_DIR)) {
    if (!entry.endsWith('.json')) continue;
    const filePath = path.join(ORDERS_DIR, entry);
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && parsed.orderId) list.push(parsed);
    } catch {
      // Ignore partial/corrupt files
    }
  }
  list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return list;
}

function findOrderByFintarOrExternalId(fintarTransactionId, externalId) {
  const all = listAllOrders();
  for (const ord of all) {
    if (fintarTransactionId && ord.fintarTransactionId === fintarTransactionId) {
      return ord;
    }
    if (externalId && ord.externalId === externalId) {
      return ord;
    }
  }
  return null;
}

function loadProcessedEvents() {
  if (!fs.existsSync(EVENTS_FILE)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(EVENTS_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function markEventProcessed(eventId, meta = {}) {
  if (!eventId) return;
  fs.mkdirSync(PAYMENTS_DIR, { recursive: true });
  const events = loadProcessedEvents();
  events[eventId] = { processedAt: Date.now(), ...meta };
  const keys = Object.keys(events);
  if (keys.length > MAX_PROCESSED_EVENTS) {
    keys
      .sort((a, b) => (events[a]?.processedAt || 0) - (events[b]?.processedAt || 0))
      .slice(0, keys.length - MAX_PROCESSED_EVENTS)
      .forEach((k) => delete events[k]);
  }
  const tmp = `${EVENTS_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(events, null, 2));
  fs.renameSync(tmp, EVENTS_FILE);
}

/**
 * Validates honest customer contact fields required by Fintar Direct API:
 * `customer.name` (required) and at least one of `customer.email` or `customer.phone`.
 */
export function validateCustomerInput(rawCustomer) {
  if (!rawCustomer || typeof rawCustomer !== 'object') {
    return { ok: false, error: 'Mohon isi nama dan email atau nomor HP terlebih dahulu.' };
  }

  const name = String(rawCustomer.name || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length < 2 || name.length > 80 || /[<>\r\n]/.test(name)) {
    return { ok: false, error: 'Mohon masukkan nama pelanggan yang valid (minimal 2 karakter).' };
  }

  const rawEmail = String(rawCustomer.email || '').trim().toLowerCase();
  const rawPhone = String(rawCustomer.phone || '')
    .replace(/[\s().-]+/g, '')
    .trim();

  let email = null;
  if (rawEmail) {
    if (rawEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail)) {
      return { ok: false, error: 'Format alamat email tidak valid.' };
    }
    email = rawEmail;
  }

  let phone = null;
  if (rawPhone) {
    if (!/^(?:\+?62|0)8[1-9][0-9]{6,11}$/.test(rawPhone)) {
      return {
        ok: false,
        error: 'Format nomor HP/WhatsApp tidak valid (gunakan contoh 0812xxxxxxxx).',
      };
    }
    phone = rawPhone.startsWith('+62')
      ? `0${rawPhone.slice(3)}`
      : rawPhone.startsWith('628')
        ? `0${rawPhone.slice(2)}`
        : rawPhone;
  }

  if (!email && !phone) {
    return {
      ok: false,
      error: 'Mohon isi alamat email atau nomor HP/WhatsApp untuk pembuatan QRIS.',
    };
  }

  return {
    ok: true,
    customer: {
      name,
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
    },
  };
}

function normalizeInstructions(raw) {
  const defaultSteps = [
    'Buka aplikasi mobile banking atau e-wallet (GoPay, OVO, DANA, ShopeePay, BCA, Mandiri, BRI, dll).',
    'Pilih menu Scan / Bayar QRIS.',
    'Arahkan kamera ke kode QRIS pada layar ini.',
    'Periksa nama merchant & nominal pembayaran, lalu konfirmasi pembayaran.',
  ];
  if (!raw) {
    return { title: 'Cara Pembayaran QRIS', steps: defaultSteps };
  }
  if (Array.isArray(raw)) {
    const first = raw[0];
    if (first && Array.isArray(first.steps) && first.steps.length > 0) {
      return {
        title: String(first.title || 'Cara Pembayaran QRIS'),
        steps: first.steps.map((s) => String(s)).filter(Boolean),
      };
    }
    const flat = raw.map((s) => (typeof s === 'string' ? s : '')).filter(Boolean);
    if (flat.length > 0) {
      return { title: 'Cara Pembayaran QRIS', steps: flat };
    }
  }
  if (typeof raw === 'object' && Array.isArray(raw.steps) && raw.steps.length > 0) {
    return {
      title: String(raw.title || 'Cara Pembayaran QRIS'),
      steps: raw.steps.map((s) => String(s)).filter(Boolean),
    };
  }
  return { title: 'Cara Pembayaran QRIS', steps: defaultSteps };
}

/**
 * Verifies official Fintar webhook signature header:
 * `Fintar-Signature-V1: t=<unix_timestamp>,v1=<hmac_sha256_hex>[,v1=<rotated_hex>]`
 * Signed payload: `${t}.${rawBody}`
 * Enforces 5-minute replay tolerance and timing-safe comparison.
 */
export function verifyFintarWebhookSignature({
  signatureHeader,
  rawBody,
  webhookSecret,
  nowMs = Date.now(),
  toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS,
}) {
  if (!webhookSecret || typeof webhookSecret !== 'string') {
    return { valid: false, reason: 'Webhook secret is not configured on backend.' };
  }
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return { valid: false, reason: 'Missing Fintar-Signature-V1 header.' };
  }

  const parts = signatureHeader.split(',').map((p) => p.trim());
  let timestampStr = null;
  const signatures = [];

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === 't' && !timestampStr) {
      timestampStr = v;
    } else if (k === 'v1' && /^[0-9a-fA-F]{64}$/.test(v)) {
      signatures.push(v.toLowerCase());
    }
  }

  if (!timestampStr || !/^\d{9,12}$/.test(timestampStr) || signatures.length === 0) {
    return { valid: false, reason: 'Malformed Fintar-Signature-V1 header.' };
  }

  const timestampSec = Number(timestampStr);
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - timestampSec) > toleranceSeconds) {
    return { valid: false, reason: 'Webhook timestamp outside 5-minute replay tolerance.' };
  }

  const signedPayload = `${timestampStr}.${rawBody}`;
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload, 'utf8')
    .digest('hex')
    .toLowerCase();
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  for (const candidateHex of signatures) {
    const candidateBuf = Buffer.from(candidateHex, 'hex');
    if (
      candidateBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return { valid: true, timestampSec };
    }
  }

  return { valid: false, reason: 'Invalid Fintar HMAC-SHA256 signature.' };
}

function ensurePaidSessionMinted(order, cfg = getPaymentConfig()) {
  if (!isOrderSessionAuthorized(order) || order.sessionConsumed || order.latePaidNeedsRecovery) {
    return null;
  }
  if (order.paidSessionId && order.paidSessionPlainToken) {
    return {
      sessionId: order.paidSessionId,
      packageId: order.packageId,
      price: order.amount,
      durationSeconds: order.durationSeconds || cfg.sessionDurationSeconds,
      filterEnabled: Boolean(order.filterEnabled),
      orderId: order.orderId,
      externalId: order.externalId,
      fintarTransactionId: order.fintarTransactionId,
      paidSessionToken: order.paidSessionPlainToken,
      sessionStartedAt: order.sessionStartedAt,
      sessionExpiresAt: order.sessionExpiresAt,
      customerName: order.customer?.name || null,
      customerEmail: order.customer?.email || null,
      customerPhone: order.customer?.phone || null,
    };
  }

  // Mint single-use paid session credentials ONCE upon verified succeeded payment
  const now = Date.now();
  const durationSeconds = order.durationSeconds || cfg.sessionDurationSeconds;
  const paidSessionId = `bp-${now.toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
  const paidSessionToken = crypto.randomBytes(32).toString('hex');

  order.paidSessionId = paidSessionId;
  order.paidSessionTokenHash = hashSecretToken(paidSessionToken);
  // Kept only in protected server-side order record until claimed/consumed; stripped on consumption
  order.paidSessionPlainToken = paidSessionToken;
  order.sessionStartedAt = now;
  order.sessionExpiresAt = now + durationSeconds * 1000;
  order.sessionConsumed = false;
  saveOrder(order);

  return {
    sessionId: order.paidSessionId,
    packageId: order.packageId,
    price: order.amount,
    durationSeconds,
    filterEnabled: Boolean(order.filterEnabled),
    orderId: order.orderId,
    externalId: order.externalId,
    fintarTransactionId: order.fintarTransactionId,
    paidSessionToken,
    sessionStartedAt: order.sessionStartedAt,
    sessionExpiresAt: order.sessionExpiresAt,
    customerName: order.customer?.name || null,
    customerEmail: order.customer?.email || null,
    customerPhone: order.customer?.phone || null,
  };
}

function getEffectiveDisplayStatus(order, now = Date.now()) {
  if (order.status === 'succeeded') return 'succeeded';
  if (order.status === 'cash_paid' || order.status === 'complimentary') return order.status;
  if (order.status === 'failed' || order.status === 'canceled') return 'failed';
  if (order.status === 'expired') return 'expired';
  if (order.expiresAtMs && now >= order.expiresAtMs) return 'expired';
  return 'pending';
}

function toPublicOrder(order, includeUnlockSession = false) {
  const effectiveStatus = getEffectiveDisplayStatus(order);
  const showQr = effectiveStatus === 'pending' && !order.abandoned;
  const unlockedSession =
    includeUnlockSession &&
    isOrderSessionAuthorized(order) &&
    !order.abandoned &&
    !order.latePaidNeedsRecovery &&
    !order.sessionConsumed
      ? ensurePaidSessionMinted(order)
      : null;

  return {
    orderId: order.orderId,
    externalId: order.externalId,
    fintarTransactionId: order.fintarTransactionId,
    packageId: order.packageId,
    packageName: order.packageName,
    amount: order.amount,
    currency: order.currency,
    durationSeconds: order.durationSeconds,
    filterEnabled: Boolean(order.filterEnabled),
    mode: order.mode,
    status: effectiveStatus,
    qrString: showQr ? order.qrString : null,
    instructions: order.instructions,
    expiresAt: order.expiresAt,
    expiresAtMs: order.expiresAtMs,
    paidAt: order.paidAt || null,
    sessionConsumed: Boolean(order.sessionConsumed),
    latePaidNeedsRecovery: Boolean(order.latePaidNeedsRecovery),
    customer: {
      name: order.customer?.name || '',
      email: order.customer?.email || null,
      phone: order.customer?.phone || null,
    },
    ...(unlockedSession ? { unlockedSession } : {}),
  };
}

async function callFintarCreateTransaction(cfg, payload, idempotencyKey) {
  if (!cfg.apiKey) {
    const err = new Error(
      'FINTAR_API_KEY belum dikonfigurasi pada file .env server CekrekLabs.',
    );
    err.statusCode = 503;
    throw err;
  }

  if (cfg.mode === 'test' && cfg.apiKey.startsWith('ft_live_')) {
    const err = new Error(
      'Keamanan aktif: FINTAR_MODE=test tidak mengizinkan penggunaan live key (ft_live_).',
    );
    err.statusCode = 500;
    throw err;
  }
  if (cfg.mode === 'live' && !cfg.apiKey.startsWith('ft_live_')) {
    const err = new Error(
      'Keamanan aktif: FINTAR_MODE=live wajib menggunakan Live API Key dengan prefix ft_live_.',
    );
    err.statusCode = 500;
    throw err;
  }

  const fetchFn = getFetch();
  const response = await fetchFn(`${cfg.apiUrl}/transactions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      'Idempotency-Key': idempotencyKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let parsed = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = {};
  }

  if (!response.ok) {
    const err = new Error('QRIS belum dapat dibuat. Silakan coba lagi atau gunakan CASH.');
    err.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502;
    throw err;
  }

  const resolvedTx =
    parsed?.data && typeof parsed.data === 'object' && parsed.data.id ? parsed.data : parsed;
  if (cfg.mode === 'live' && resolvedTx?.livemode === false) {
    const err = new Error(
      'Keamanan aktif: Transaksi Sandbox (livemode: false) ditolak pada mode Live Production.',
    );
    err.statusCode = 502;
    throw err;
  }
  return resolvedTx;
}

async function callFintarGetTransaction(cfg, fintarTransactionId) {
  if (!cfg.apiKey || !fintarTransactionId) return null;
  if (cfg.mode === 'live' && !cfg.apiKey.startsWith('ft_live_')) return null;
  const fetchFn = getFetch();
  const response = await fetchFn(
    `${cfg.apiUrl}/transactions/${encodeURIComponent(fintarTransactionId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
    },
  );
  if (!response.ok) return null;
  const parsed = await response.json().catch(() => null);
  if (!parsed || typeof parsed !== 'object') return null;
  return parsed?.data && typeof parsed.data === 'object' && parsed.data.id ? parsed.data : parsed;
}

/**
 * Reconciles an order against Fintar `GET /v1/transactions/:id` with strict rate-limit protection.
 */
async function reconcileOrderWithFintar(order, { force = false } = {}) {
  const cfg = getPaymentConfig();
  if (!order?.fintarTransactionId || !cfg.apiKey) return order;
  if (order.status === 'succeeded') return order;

  const now = Date.now();
  if (!force && order.lastReconciledAt && now - order.lastReconciledAt < RECONCILE_COOLDOWN_MS) {
    return order;
  }

  order.lastReconciledAt = now;
  saveOrder(order);

  try {
    const remote = await callFintarGetTransaction(cfg, order.fintarTransactionId);
    if (!remote) return order;

    const remoteId = String(remote.id || remote.payment_request_id || '');
    if (remoteId && remoteId !== order.fintarTransactionId) return order;
    if (remote.external_id && String(remote.external_id) !== order.externalId) return order;
    if (remote.amount !== undefined && Number(remote.amount) !== order.amount) return order;
    if (remote.currency && String(remote.currency).toUpperCase() !== 'IDR') return order;
    if (typeof remote.livemode === 'boolean') {
      const remoteMode = remote.livemode ? 'live' : 'test';
      if (remoteMode !== order.mode) return order;
    }

    const remoteStatus = String(remote.status || '').toLowerCase();
    if (remoteStatus === 'succeeded') {
      order.status = 'succeeded';
      order.paidAt = remote.paid_at || new Date().toISOString();
      if (order.transactionType === 'OVERTIME') {
        markParentOvertimePaid(order);
      } else if (order.transactionType === 'FILTER_UPGRADE') {
        markParentFilterUpgradePaid(order);
      } else if (order.abandoned || order.supersededByOrderId) {
        order.latePaidNeedsRecovery = true;
      } else {
        ensurePaidSessionMinted(order, cfg);
      }
      saveOrder(order);
    } else if (remoteStatus === 'expired' && order.status !== 'succeeded') {
      order.status = 'expired';
      saveOrder(order);
    } else if ((remoteStatus === 'failed' || remoteStatus === 'canceled') && order.status !== 'succeeded') {
      order.status = 'failed';
      saveOrder(order);
    }
  } catch {
    // Non-fatal network hiccup; keep current local status
  }

  return order;
}

/**
 * Marks parent package order as filter-unlocked once a FILTER_UPGRADE Fintar transaction is verified succeeded.
 * Completely separate from overtime: never resets timer, never changes overtime status, never starts a new session.
 */
function markParentFilterUpgradePaid(upgradeOrder) {
  if (!upgradeOrder || upgradeOrder.transactionType !== 'FILTER_UPGRADE') return null;
  const parentOrder = upgradeOrder.parentOrderId ? loadOrderById(upgradeOrder.parentOrderId) : null;
  if (!parentOrder) return null;
  const now = Date.now();
  parentOrder.filterEnabled = true;
  parentOrder.filterUpgradeStatus = 'PAID';
  parentOrder.filterUpgradeOrderId = upgradeOrder.orderId;
  parentOrder.filterUpgradeAmount = upgradeOrder.amount;
  parentOrder.filterUpgradePaymentMethod = 'QRIS';
  parentOrder.filterUpgradePaidAt = now;
  parentOrder.updatedAt = now;
  saveOrder(parentOrder);
  appendPaymentAuditLog({
    action: 'FILTER_UPGRADE_QRIS_PAID',
    orderId: parentOrder.orderId,
    upgradeOrderId: upgradeOrder.orderId,
    sessionId: parentOrder.paidSessionId,
    amount: upgradeOrder.amount,
  });
  return parentOrder;
}

/**
 * Marks parent package order as overtime-paid once an OVERTIME Fintar transaction is verified succeeded.
 * Never resets the customer's session timer, never creates a new session, never changes package.
 */
function markParentOvertimePaid(overtimeOrder) {
  if (!overtimeOrder || overtimeOrder.transactionType !== 'OVERTIME') return null;
  const parent = overtimeOrder.parentOrderId ? loadOrderById(overtimeOrder.parentOrderId) : null;
  if (!parent) return null;
  if (overtimeOrder.paidSessionId && parent.paidSessionId && overtimeOrder.paidSessionId !== parent.paidSessionId) {
    return null;
  }
  if (parent.overtimePaymentStatus !== 'paid' && parent.overtimePaymentStatus !== 'waived') {
    parent.overtimePaymentStatus = 'paid';
    parent.overtimePaidAt = overtimeOrder.paidAt || new Date().toISOString();
    parent.overtimePaidAmount = overtimeOrder.amount;
    parent.overtimeOrderId = overtimeOrder.orderId;
    parent.overtimeFintarTransactionId = overtimeOrder.fintarTransactionId;
    saveOrder(parent);
  }
  return parent;
}

/**
 * Checks whether a paid session has crossed the overtime payment threshold (> 5 min overtime / > 15 min total)
 * and has NOT yet paid or been waived.
 */
function evaluateOvertimePaymentRequirement(order, cfg = getPaymentConfig(), now = Date.now()) {
  const timing = computeSessionTimingMetrics(order, now);
  const status = order?.overtimePaymentStatus || 'none';
  const alreadySettled = status === 'paid' || status === 'waived';
  const thresholdSec = cfg.overtimePaymentThresholdSeconds;
  // Strictly > thresholdSec (passing -05:00 -> -05:01 / > 15 min total)
  const thresholdCrossed = timing.overtimeSeconds > thresholdSec;
  const overtimeRequired = Boolean(thresholdCrossed && !alreadySettled);

  return {
    timing,
    overtimeStatus: alreadySettled ? status : overtimeRequired ? (status === 'pending' ? 'pending' : 'required') : status,
    overtimeRequired,
    overtimeFee: Number(order?.overtimeFee || cfg.overtimeFee),
    thresholdSeconds: thresholdSec,
    warningSeconds: cfg.overtimeWarningSeconds,
  };
}

/**
 * Backend check used by galleryService.mjs to block gallery issuance/downloads
 * whenever a paid session has an unpaid overtime fee past threshold.
 */
export function checkOvertimeLockForOrder(orderId) {
  const cfg = getPaymentConfig();
  if (!cfg.paymentEnabled || !orderId) return { locked: false };
  const order = loadOrderById(orderId);
  if (!order) return { locked: false };
  const evalRes = evaluateOvertimePaymentRequirement(order, cfg);
  if (evalRes.overtimeRequired) {
    return {
      locked: true,
      overtimeFee: evalRes.overtimeFee,
      overtimeSeconds: evalRes.timing.overtimeSeconds,
      error: `Biaya tambahan waktu Rp${new Intl.NumberFormat('id-ID').format(evalRes.overtimeFee)} wajib dilunasi sebelum mencetak atau mengunduh foto.`,
    };
  }
  return { locked: false };
}

/**
 * Computes normal duration, actual usage duration, and overtime seconds for a paid session.
 * Separates normal 10-minute limit from active session status so overtime never voids a paid session.
 */
export function computeSessionTimingMetrics(order, now = Date.now()) {
  const normalDurationSeconds = Number(order?.durationSeconds || 600);
  const startedAt = typeof order?.sessionStartedAt === 'number' ? order.sessionStartedAt : null;
  const endedAt =
    typeof order?.timerStoppedAt === 'number'
      ? order.timerStoppedAt
      : typeof order?.consumedAt === 'number'
        ? order.consumedAt
        : null;

  if (!startedAt) {
    return {
      normalDurationSeconds,
      actualDurationSeconds: 0,
      overtimeSeconds: 0,
      sessionStartedAt: null,
      sessionEndedAt: endedAt,
      isOvertime: false,
    };
  }

  const refEnd = endedAt ?? now;
  const actualDurationSeconds = Math.max(0, Math.round((refEnd - startedAt) / 1000));
  const overtimeSeconds =
    typeof order?.sessionExpiresAt === 'number'
      ? Math.max(0, Math.round((refEnd - order.sessionExpiresAt) / 1000))
      : Math.max(0, actualDurationSeconds - normalDurationSeconds);

  return {
    normalDurationSeconds,
    actualDurationSeconds,
    overtimeSeconds,
    sessionStartedAt: startedAt,
    sessionEndedAt: endedAt,
    isOvertime: overtimeSeconds > 0,
  };
}

function finalizeSessionTimingOnOrder(order, endedAt = Date.now()) {
  if (!order.timerStoppedAt) {
    order.timerStoppedAt = endedAt;
  }
  const metrics = computeSessionTimingMetrics(order, order.timerStoppedAt);
  order.normalDurationSeconds = metrics.normalDurationSeconds;
  order.actualDurationSeconds = metrics.actualDurationSeconds;
  order.overtimeSeconds = metrics.overtimeSeconds;
  order.sessionEndedAt = order.timerStoppedAt;
  return metrics;
}

/**
 * Validates whether a photo session is backed by a valid, unconsumed paid order.
 * Called by `boothService.mjs` to protect print/video/email APIs when `PAYMENT_ENABLED=true`.
 * NOTE: Overtime past 15 minutes NEVER invalidates a paid order.
 */
export function verifyAndBindPaidOrderForBoothSession({
  orderId,
  paidSessionToken,
  boothSessionId,
}) {
  const cfg = getPaymentConfig();
  if (!cfg.paymentEnabled) {
    return {
      ok: true,
      paymentRequired: false,
      packageId: null,
      filterEnabled: true,
    };
  }

  const order = loadOrderById(orderId);
  if (!order) {
    return { ok: false, statusCode: 402, error: 'Sesi pembayaran tidak ditemukan.' };
  }
  if (!isOrderSessionAuthorized(order)) {
    return { ok: false, statusCode: 402, error: 'Pembayaran QRIS belum terverifikasi berhasil.' };
  }
  if (!verifyHashedToken(order.paidSessionTokenHash, paidSessionToken)) {
    return { ok: false, statusCode: 401, error: 'Token sesi berbayar tidak valid.' };
  }
  if (order.sessionConsumed && order.boundBoothSessionId !== boothSessionId) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Transaksi pembayaran ini sudah digunakan pada sesi sebelumnya.',
    };
  }
  if (order.boundBoothSessionId && order.boundBoothSessionId !== boothSessionId) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Satu pembayaran hanya berlaku untuk satu sesi foto.',
    };
  }

  // Enforce backend overtime payment lock BEFORE allowing Epson L3110 printing or export!
  // If timerStoppedAt was already atomically recorded BEFORE crossing threshold, encoding/printing/email never triggers overtime.
  const now = Date.now();
  const overtimeEval = evaluateOvertimePaymentRequirement(order, cfg, now);
  if (overtimeEval.overtimeRequired) {
    return {
      ok: false,
      statusCode: 402,
      code: 'OVERTIME_PAYMENT_REQUIRED',
      error: `Biaya tambahan waktu Rp${new Intl.NumberFormat('id-ID').format(overtimeEval.overtimeFee)} wajib dilunasi sebelum mencetak foto.`,
      overtimeFee: overtimeEval.overtimeFee,
      overtimeSeconds: overtimeEval.timing.overtimeSeconds,
    };
  }

  if (!order.boundBoothSessionId) {
    order.boundBoothSessionId = boothSessionId;
  }
  // Atomically stop session timer & record final actual duration / overtime before printing starts
  const timing = finalizeSessionTimingOnOrder(order, now);
  order.printStatus = 'printing';
  saveOrder(order);

  return {
    ok: true,
    paymentRequired: true,
    orderId: order.orderId,
    externalId: order.externalId,
    packageId: order.packageId,
    filterEnabled: Boolean(order.filterEnabled),
    timerStoppedAt: order.timerStoppedAt,
    actualDurationSeconds: timing.actualDurationSeconds,
    overtimeSeconds: timing.overtimeSeconds,
  };
}

/**
 * Atomically stops the session timer once the customer confirms Print/Final Result.
 * Refuses to stop timer if an unpaid overtime fee is required (prevents bypassing overtime lock).
 * Printing, MP4 encoding, and SMTP email delivery are never counted against session duration.
 */
export function stopPaidSessionTimer({ orderId, paidSessionToken, boothSessionId }) {
  const cfg = getPaymentConfig();
  const order = orderId ? loadOrderById(orderId) : null;
  if (!order || !isOrderSessionAuthorized(order) || order.sessionConsumed) return null;
  const authorizedByToken =
    paidSessionToken && verifyHashedToken(order.paidSessionTokenHash, paidSessionToken);
  const authorizedByBooth = boothSessionId && order.boundBoothSessionId === boothSessionId;
  if (!authorizedByToken && !authorizedByBooth) return null;

  const now = Date.now();
  const overtimeEval = evaluateOvertimePaymentRequirement(order, cfg, now);
  if (overtimeEval.overtimeRequired) {
    return {
      blockedByOvertime: true,
      overtimeFee: overtimeEval.overtimeFee,
      overtimeSeconds: overtimeEval.timing.overtimeSeconds,
      timerStoppedAt: null,
    };
  }

  const timing = finalizeSessionTimingOnOrder(order, now);
  saveOrder(order);
  return {
    blockedByOvertime: false,
    timerStoppedAt: order.timerStoppedAt,
    ...timing,
  };
}

/**
 * Marks a paid order as consumed (`sessionConsumed = true`) when the customer completes
 * their photobox session so the transaction can NEVER be reused for a second session.
 */
export function consumePaidOrderForSession({ orderId, paidSessionToken, boothSessionId }) {
  const order = orderId ? loadOrderById(orderId) : null;
  if (!order) {
    if (boothSessionId) {
      const matched = listAllOrders().find((o) => o.boundBoothSessionId === boothSessionId);
      if (matched) {
        return consumePaidOrderForSession({ orderId: matched.orderId, boothSessionId });
      }
    }
    return false;
  }

  const authorizedByToken =
    paidSessionToken && verifyHashedToken(order.paidSessionTokenHash, paidSessionToken);
  const authorizedByBooth = boothSessionId && order.boundBoothSessionId === boothSessionId;
  if (!authorizedByToken && !authorizedByBooth) {
    return false;
  }

  // Completion must not make an unpaid surcharge impossible to settle. Apply
  // the same invariant to explicit consume and booth-close callers.
  if (evaluateOvertimePaymentRequirement(order).overtimeRequired) return false;

  if (!order.sessionConsumed) {
    order.sessionConsumed = true;
    order.consumedAt = Date.now();
    finalizeSessionTimingOnOrder(order, order.consumedAt);
    order.paidSessionPlainToken = null;
    saveOrder(order);
  }
  return true;
}

// ============================================================================
// HTTP HELPERS
// ============================================================================

function readRawBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large.'));
        req.destroy?.();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const buf = await readRawBody(req, maxBytes);
  const text = buf.toString('utf8');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON payload.');
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function getHeader(req, lowerName) {
  const headers = req.headers || {};
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lowerName) {
      return Array.isArray(v) ? v[0] : v || '';
    }
  }
  return '';
}

// ============================================================================
// WEBHOOK HANDLER (Shared by local Vite/Booth server AND dedicated public tunnel server)
// ============================================================================

export async function handleFintarWebhookRequest(req, res) {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  if (urlObj.pathname !== '/api/webhooks/fintar') {
    return false;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return true;
  }

  try {
    const cfg = getPaymentConfig();
    const rawBuf = await readRawBody(req, 256 * 1024);
    const rawBody = rawBuf.toString('utf8');
    const signatureHeader = getHeader(req, 'fintar-signature-v1');

    const sigCheck = verifyFintarWebhookSignature({
      signatureHeader,
      rawBody,
      webhookSecret: cfg.webhookSecret,
    });
    if (!sigCheck.valid) {
      sendJson(res, 401, { error: sigCheck.reason || 'Invalid webhook signature.' });
      return true;
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      sendJson(res, 400, { error: 'Invalid webhook JSON.' });
      return true;
    }

    const eventId = String(getHeader(req, 'fintar-event-id') || payload?.id || '').trim();
    const eventType = String(payload?.type || payload?.event || '').trim();

    if (eventId) {
      const processed = loadProcessedEvents();
      if (processed[eventId]) {
        sendJson(res, 200, { ok: true, deduplicated: true });
        return true;
      }
    }

    const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
    const fintarTxId = String(data.payment_request_id || data.id || '').trim();
    const externalId = String(data.external_id || '').trim();

    const order = findOrderByFintarOrExternalId(fintarTxId, externalId);
    if (!order) {
      // Unknown transaction (e.g. from a different merchant endpoint); return 404 without recording false unlock
      sendJson(res, 404, { error: 'Matching transaction not found.' });
      return true;
    }

    // Strict cross-validation of transaction ID, external ID, nominal, IDR currency, and livemode
    if (fintarTxId && order.fintarTransactionId && fintarTxId !== order.fintarTransactionId) {
      sendJson(res, 400, { error: 'Transaction ID mismatch.' });
      return true;
    }
    if (externalId && order.externalId && externalId !== order.externalId) {
      sendJson(res, 400, { error: 'External ID mismatch.' });
      return true;
    }
    if (data.amount !== undefined && Number(data.amount) !== order.amount) {
      sendJson(res, 400, { error: 'Transaction amount mismatch.' });
      return true;
    }
    if (data.currency && String(data.currency).toUpperCase() !== 'IDR') {
      sendJson(res, 400, { error: 'Unsupported currency (must be IDR).' });
      return true;
    }
    if (cfg.mode === 'live') {
      if (payload.livemode !== true) {
        sendJson(res, 400, {
          error: 'Mode Live wajib livemode: true — event Sandbox ditolak.',
        });
        return true;
      }
      if (order.mode !== 'live') {
        sendJson(res, 400, {
          error: 'Transaksi Sandbox tidak dapat digunakan pada mode Live.',
        });
        return true;
      }
    } else if (typeof payload.livemode === 'boolean') {
      const eventMode = payload.livemode ? 'live' : 'test';
      if (eventMode !== order.mode) {
        sendJson(res, 400, { error: 'Transaction mode mismatch (test vs live).' });
        return true;
      }
    }

    const txStatus = String(data.status || '').trim().toLowerCase();

    if (eventType === 'payment.paid') {
      // Payment is ONLY valid when verified status is strictly 'succeeded'
      if (txStatus !== 'succeeded') {
        sendJson(res, 400, { error: 'payment.paid requires data.status === "succeeded".' });
        return true;
      }

      order.status = 'succeeded';
      order.paidAt = data.paid_at || order.paidAt || new Date().toISOString();

      if (order.transactionType === 'OVERTIME') {
        markParentOvertimePaid(order);
      } else if (order.transactionType === 'FILTER_UPGRADE') {
        markParentFilterUpgradePaid(order);
      } else if (order.abandoned || order.supersededByOrderId) {
        // Late payment on an abandoned/superseded order MUST NOT hijack a new customer's session!
        order.latePaidNeedsRecovery = true;
      } else {
        ensurePaidSessionMinted(order, cfg);
      }
      saveOrder(order);
    } else if (eventType === 'payment.expired') {
      if (order.status !== 'succeeded') {
        order.status = 'expired';
        saveOrder(order);
      }
    } else if (eventType === 'payment.failed') {
      if (order.status !== 'succeeded') {
        order.status = 'failed';
        saveOrder(order);
      }
    }

    if (eventId) {
      markEventProcessed(eventId, { orderId: order.orderId, eventType });
    }

    sendJson(res, 200, { ok: true, deduplicated: false });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Webhook processing failed.',
    });
    return true;
  }
}

// ============================================================================
// LOCAL KIOSK PAYMENT API HANDLER (/api/payments/* + /api/webhooks/fintar)
// ============================================================================

export async function handlePaymentApiRequest(req, res) {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  const pathname = urlObj.pathname;

  if (pathname === '/api/webhooks/fintar') {
    return handleFintarWebhookRequest(req, res);
  }

  if (!pathname.startsWith('/api/payments')) {
    return false;
  }

  try {
    const cfg = getPaymentConfig();

    // GET /api/payments/config — Public non-secret package pricing & mode configuration
    if (req.method === 'GET' && pathname === '/api/payments/config') {
      sendJson(res, 200, {
        ok: true,
        paymentEnabled: cfg.paymentEnabled,
        mode: cfg.mode,
        fintarConfigured: Boolean(cfg.apiKey),
        webhookConfigured: Boolean(cfg.webhookSecret),
        paymentExpiryMinutes: cfg.paymentExpiryMinutes,
        sessionDurationSeconds: cfg.sessionDurationSeconds,
        overtimeWarningSeconds: cfg.overtimeWarningSeconds,
        overtimePaymentThresholdSeconds: cfg.overtimePaymentThresholdSeconds,
        overtimeFee: cfg.overtimeFee,
        packages: {
          BASIC: getBackendPackageDefinition('BASIC', cfg),
          PREMIUM: getBackendPackageDefinition('PREMIUM', cfg),
        },
      });
      return true;
    }

    // POST /api/payments/overtime/orders — Create or safely reuse single-charge Rp5.000 OVERTIME Fintar QRIS
    if (req.method === 'POST' && pathname === '/api/payments/overtime/orders') {
      const body = await readJsonBody(req);
      const parentOrderId = sanitizeOrderId(
        body.orderId || getHeader(req, 'x-payment-order-id') || '',
      );
      const paidSessionToken =
        body.paidSessionToken || getHeader(req, 'x-payment-session-token') || '';
      const parent = parentOrderId ? loadOrderById(parentOrderId) : null;

      if (!parent || !isOrderSessionAuthorized(parent) || parent.transactionType === 'OVERTIME') {
        sendJson(res, 404, { error: 'Sesi berbayar tidak ditemukan.' });
        return true;
      }
      if (!verifyHashedToken(parent.paidSessionTokenHash, paidSessionToken)) {
        sendJson(res, 401, { error: 'Token sesi berbayar tidak valid.' });
        return true;
      }

      // 1) If already paid or waived, NEVER charge twice!
      if (parent.overtimePaymentStatus === 'paid' || parent.overtimePaymentStatus === 'waived') {
        const existingOt = parent.overtimeOrderId ? loadOrderById(parent.overtimeOrderId) : null;
        sendJson(res, 200, {
          ok: true,
          alreadyPaid: true,
          overtimeStatus: parent.overtimePaymentStatus,
          order: existingOt ? toPublicOrder(existingOt, false) : null,
        });
        return true;
      }

      // 2) Check existing overtime order to avoid duplicate charges on refresh, re-render, or late payment!
      if (parent.overtimeOrderId) {
        let prevOt = loadOrderById(parent.overtimeOrderId);
        if (prevOt) {
          if (body.replaceExpired && prevOt.status !== 'succeeded') {
            prevOt = await reconcileOrderWithFintar(prevOt, { force: true });
          }
          if (prevOt.status === 'succeeded') {
            markParentOvertimePaid(prevOt);
            sendJson(res, 200, {
              ok: true,
              alreadyPaid: true,
              overtimeStatus: 'paid',
              order: toPublicOrder(prevOt, false),
            });
            return true;
          }
          const prevStatus = getEffectiveDisplayStatus(prevOt);
          if (!body.replaceExpired && prevStatus === 'pending' && prevOt.expiresAtMs - Date.now() > 5000) {
            sendJson(res, 200, {
              ok: true,
              alreadyPaid: false,
              reusedPendingOrder: true,
              overtimeStatus: 'pending',
              order: toPublicOrder(prevOt, false),
            });
            return true;
          }
        }
      }

      // 3) Create fresh Fintar QRIS transaction of Rp5.000 (transactionType: 'OVERTIME')
      const now = Date.now();
      const otOrderId = `ord_ot_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const externalId = `CL-OVERTIME-${now}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const idempotencyKey = `idem-${externalId}`;

      const fintarPayload = {
        order_items: [
          {
            name: 'CekrekLabs — Biaya Tambahan Waktu Sesi (Overtime)',
            price: cfg.overtimeFee,
            quantity: 1,
          },
        ],
        payment_methods: ['qris'],
        external_id: externalId,
        expires_in_minutes: cfg.paymentExpiryMinutes,
        customer: {
          name: parent.customer?.name || cfg.kioskCustomerName || 'Pelanggan CekrekLabs',
          // Manual/complimentary sessions do not collect customer contact details,
          // while Fintar still requires a contact when creating the overtime QRIS.
          // Use the configured merchant kiosk email just like initial kiosk checkout.
          email: parent.customer?.email || cfg.kioskCustomerEmail || 'cekreklabs@gmail.com',
          ...(parent.customer?.phone ? { phone: parent.customer.phone } : {}),
        },
      };

      const tx = await callFintarCreateTransaction(cfg, fintarPayload, idempotencyKey);
      const txId = String(tx?.id || tx?.payment_request_id || '').trim();
      const qrString = String(tx?.payment?.qr_string || tx?.qr_string || '').trim();
      if (!txId || !qrString) {
        sendJson(res, 502, {
          error: 'Fintar tidak mengembalikan QRIS dinamis overtime yang valid.',
        });
        return true;
      }

      const expiresAtIso =
        tx.expires_at ||
        new Date(now + cfg.paymentExpiryMinutes * 60 * 1000).toISOString();
      const expiresAtMs = Number.isFinite(Date.parse(expiresAtIso))
        ? Date.parse(expiresAtIso)
        : now + cfg.paymentExpiryMinutes * 60 * 1000;

      const otOrder = {
        orderId: otOrderId,
        transactionType: 'OVERTIME',
        parentOrderId: parent.orderId,
        paidSessionId: parent.paidSessionId,
        externalId,
        idempotencyKey,
        fintarTransactionId: txId,
        packageId: parent.packageId,
        packageName: 'Biaya Tambahan Waktu (Overtime)',
        amount: cfg.overtimeFee,
        currency: 'IDR',
        durationSeconds: parent.durationSeconds,
        filterEnabled: Boolean(parent.filterEnabled),
        mode: cfg.mode,
        status: 'pending',
        qrString,
        instructions: tx?.instructions || {
          title: 'Cara Pembayaran QRIS Overtime',
          steps: [
            'Buka aplikasi mobile banking atau e-wallet pendukung QRIS.',
            'Pindai kode QRIS dan konfirmasi pembayaran biaya tambahan Rp5.000.',
            'Fitur cetak foto akan terbuka otomatis begitu pembayaran terverifikasi.',
          ],
        },
        expiresAt: expiresAtIso,
        expiresAtMs,
        createdAt: now,
        updatedAt: now,
        paidAt: null,
        sessionConsumed: false,
        customer: parent.customer,
      };
      saveOrder(otOrder);

      parent.overtimeOrderId = otOrderId;
      parent.overtimeFee = cfg.overtimeFee;
      parent.overtimePaymentStatus = 'pending';
      parent.overtimeFintarTransactionId = txId;
      saveOrder(parent);

      sendJson(res, 201, {
        ok: true,
        alreadyPaid: false,
        reusedPendingOrder: false,
        overtimeStatus: 'pending',
        order: toPublicOrder(otOrder, false),
      });
      return true;
    }

    // GET /api/payments/overtime/orders/:overtimeOrderId — Poll / reconcile overtime QRIS status
    const overtimeStatusMatch = pathname.match(/^\/api\/payments\/overtime\/orders\/([^/]+)$/);
    if (req.method === 'GET' && overtimeStatusMatch) {
      const otOrderId = sanitizeOrderId(decodeURIComponent(overtimeStatusMatch[1]));
      const parentOrderId = sanitizeOrderId(
        getHeader(req, 'x-payment-order-id') || urlObj.searchParams.get('parentOrderId') || '',
      );
      const paidSessionToken =
        getHeader(req, 'x-payment-session-token') || urlObj.searchParams.get('token') || '';

      const otOrder = otOrderId ? loadOrderById(otOrderId) : null;
      const parent = parentOrderId
        ? loadOrderById(parentOrderId)
        : otOrder?.parentOrderId
          ? loadOrderById(otOrder.parentOrderId)
          : null;

      if (!otOrder || otOrder.transactionType !== 'OVERTIME' || !parent) {
        sendJson(res, 404, { error: 'Transaksi overtime tidak ditemukan.' });
        return true;
      }
      if (!verifyHashedToken(parent.paidSessionTokenHash, paidSessionToken)) {
        sendJson(res, 401, { error: 'Token sesi berbayar tidak valid.' });
        return true;
      }

      if (parent.overtimePaymentStatus === 'waived') {
        sendJson(res, 200, {
          ok: true,
          overtimeStatus: 'waived',
          order: toPublicOrder(otOrder, false),
        });
        return true;
      }

      const forceReconcile = urlObj.searchParams.get('reconcile') === '1';
      let currentOt = otOrder;
      if (currentOt.status !== 'succeeded' && (forceReconcile || currentOt.status === 'pending')) {
        currentOt = await reconcileOrderWithFintar(currentOt, { force: forceReconcile });
      }
      const refreshedParent = loadOrderById(parent.orderId) || parent;

      sendJson(res, 200, {
        ok: true,
        overtimeStatus:
          refreshedParent.overtimePaymentStatus ||
          (currentOt.status === 'succeeded' ? 'paid' : getEffectiveDisplayStatus(currentOt)),
        order: toPublicOrder(currentOt, false),
      });
      return true;
    }

    // POST /api/payments/orders — Create dynamic Fintar QRIS order (or safely reuse active/paid order)
    if (req.method === 'POST' && pathname === '/api/payments/orders') {
      const body = await readJsonBody(req);
      const pkgDef = getBackendPackageDefinition(body.packageId, cfg);
      if (!pkgDef) {
        sendJson(res, 400, { error: 'Pilihan paket tidak valid.' });
        return true;
      }

      // Check previous order first to prevent double-charging on refresh or late payment at expiry!
      const prevOrderId = sanitizeOrderId(body.previousOrderId);
      const prevAccessToken = String(body.previousOrderAccessToken || '').trim();
      let prevOrder = prevOrderId ? loadOrderById(prevOrderId) : null;
      if (
        prevOrder &&
        (!verifyHashedToken(prevOrder.orderAccessTokenHash, prevAccessToken) ||
          prevOrder.mode !== cfg.mode)
      ) {
        prevOrder = null;
      }

      if (prevOrder) {
        // Reconcile previous order before creating a replacement QRIS (Requirement 9!)
        if (body.replaceExpired && prevOrder.status !== 'succeeded') {
          prevOrder = await reconcileOrderWithFintar(prevOrder, { force: true });
        }

        // Quarantined late settlements require PIN-verified operator recovery;
        // an order-access proof alone must not remove that quarantine on resume.
        if (prevOrder.status === 'succeeded' && prevOrder.latePaidNeedsRecovery) {
          sendJson(res, 409, { error: 'Pembayaran diterima terlambat. Minta petugas memulihkan sesi; jangan membayar ulang.' });
          return true;
        }
        // 1) If customer ALREADY paid on the previous order and hasn't used it, unlock immediately without charging again!
        if (prevOrder.status === 'succeeded' && !prevOrder.sessionConsumed) {
          prevOrder.abandoned = false;
          saveOrder(prevOrder);
          sendJson(res, 200, {
            reusedPaidOrder: true,
            reusedPendingOrder: false,
            orderAccessToken: prevAccessToken,
            order: toPublicOrder(prevOrder, true),
          });
          return true;
        }

        // 2) If previous order is still pending & unexpired for the same package (e.g. page refresh), reuse it!
        const prevEffective = getEffectiveDisplayStatus(prevOrder);
        if (
          !body.replaceExpired &&
          prevEffective === 'pending' &&
          !prevOrder.abandoned &&
          prevOrder.packageId === pkgDef.packageId &&
          prevOrder.expiresAtMs - Date.now() > 5000
        ) {
          sendJson(res, 200, {
            reusedPaidOrder: false,
            reusedPendingOrder: true,
            orderAccessToken: prevAccessToken,
            order: toPublicOrder(prevOrder, false),
          });
          return true;
        }
      }

      // Fintar Direct API requires customer.name + (customer.email or customer.phone) (HTTP 422 otherwise).
      // When customer form is omitted on kiosk /payment, use the real configured merchant kiosk contact
      // (FINTAR_KIOSK_CUSTOMER_NAME + FINTAR_KIOSK_CUSTOMER_EMAIL) — never fabricated fake user data.
      let resolvedCustomer;
      if (body.customer && typeof body.customer === 'object' && Object.keys(body.customer).length > 0) {
        const customerCheck = validateCustomerInput(body.customer);
        if (!customerCheck.ok) {
          sendJson(res, 400, { error: customerCheck.error });
          return true;
        }
        resolvedCustomer = customerCheck.customer;
      } else {
        resolvedCustomer = {
          name: cfg.kioskCustomerName || 'Kiosk CekrekLabs',
          email: cfg.kioskCustomerEmail || 'cekreklabs@gmail.com',
        };
      }

      const now = Date.now();
      const orderId = `ord_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
      const externalId = `CL-${pkgDef.packageId}-${now}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`;
      const idempotencyKey = `idem-${externalId}`;

      const fintarPayload = {
        order_items: [
          {
            name: pkgDef.itemName,
            price: pkgDef.price,
            quantity: 1,
          },
        ],
        external_id: externalId,
        payment_methods: ['qris'],
        expires_in_minutes: cfg.paymentExpiryMinutes,
        customer: resolvedCustomer,
      };

      const tx = await callFintarCreateTransaction(cfg, fintarPayload, idempotencyKey);
      const fintarTransactionId = String(tx?.id || tx?.payment_request_id || '').trim();
      const qrString = String(tx?.payment?.qr_string || tx?.qr_string || '').trim();

      if (!fintarTransactionId || !qrString) {
        sendJson(res, 502, {
          error: 'Respons Fintar tidak memuat ID transaksi atau string QRIS dinamis.',
        });
        return true;
      }

      const fallbackExpiresMs = now + cfg.paymentExpiryMinutes * 60 * 1000;
      const parsedExpiresMs = tx?.expires_at ? Date.parse(String(tx.expires_at)) : NaN;
      const expiresAtMs =
        Number.isFinite(parsedExpiresMs) && parsedExpiresMs > now
          ? parsedExpiresMs
          : fallbackExpiresMs;
      const expiresAt = tx?.expires_at
        ? String(tx.expires_at)
        : new Date(expiresAtMs).toISOString();

      const orderAccessToken = crypto.randomBytes(32).toString('hex');
      const newOrder = {
        orderId,
        orderAccessTokenHash: hashSecretToken(orderAccessToken),
        externalId,
        idempotencyKey,
        fintarTransactionId,
        packageId: pkgDef.packageId,
        packageName: pkgDef.name,
        amount: pkgDef.price,
        currency: 'IDR',
        durationSeconds: pkgDef.durationSeconds,
        filterEnabled: pkgDef.filterEnabled,
        mode: cfg.mode,
        customer: resolvedCustomer,
        qrString,
        instructions: normalizeInstructions(tx?.instructions),
        status: String(tx?.status || 'pending').toLowerCase() === 'succeeded' ? 'succeeded' : 'pending',
        expiresAt,
        expiresAtMs,
        paidAt: tx?.paid_at || null,
        abandoned: false,
        supersededByOrderId: null,
        latePaidNeedsRecovery: false,
        paidSessionId: null,
        paidSessionTokenHash: null,
        paidSessionPlainToken: null,
        sessionStartedAt: null,
        sessionExpiresAt: null,
        timerStoppedAt: null,
        sessionConsumed: false,
        boundBoothSessionId: null,
        lastReconciledAt: 0,
        createdAt: now,
        updatedAt: now,
      };

      // Mark any superseded previous order so late webhook payments go to operator recovery
      if (prevOrder && prevOrder.status !== 'succeeded') {
        prevOrder.supersededByOrderId = orderId;
        prevOrder.abandoned = true;
        saveOrder(prevOrder);
      }

      saveOrder(newOrder);

      sendJson(res, 201, {
        reusedPaidOrder: false,
        reusedPendingOrder: false,
        orderAccessToken,
        order: toPublicOrder(newOrder, newOrder.status === 'succeeded'),
      });
      return true;
    }

    // GET /api/payments/orders/:orderId/stream — Local SSE stream for instant webhook unlock
    const streamMatch = /^\/api\/payments\/orders\/(ord_[a-zA-Z0-9_-]+)\/stream$/.exec(pathname);
    if (req.method === 'GET' && streamMatch) {
      const orderId = sanitizeOrderId(streamMatch[1]);
      const token = urlObj.searchParams.get('token') || getHeader(req, 'x-order-access-token');
      const initialOrder = orderId ? loadOrderById(orderId) : null;

      if (!initialOrder || !verifyHashedToken(initialOrder.orderAccessTokenHash, token)) {
        sendJson(res, 401, { error: 'Unauthorized order stream token.' });
        return true;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      let closed = false;
      let lastSerialized = '';

      const pushSnapshot = (ord) => {
        if (closed || !ord) return;
        const payload = JSON.stringify({ order: toPublicOrder(ord, true) });
        if (payload === lastSerialized) return;
        lastSerialized = payload;
        res.write(`event: status\ndata: ${payload}\n\n`);
      };

      pushSnapshot(initialOrder);

      const onInProcessUpdate = (updated) => pushSnapshot(updated);
      orderEmitter.on(`order:${orderId}`, onInProcessUpdate);

      // Watch disk every 1.2s as well so webhooks received by separate `webhookPublicServer.mjs` propagate immediately!
      const diskWatcher = setInterval(() => {
        const fresh = loadOrderById(orderId);
        if (fresh) pushSnapshot(fresh);
      }, 1200);

      const keepAlive = setInterval(() => {
        if (!closed) res.write(': keepalive\n\n');
      }, 15_000);

      req.on('close', () => {
        closed = true;
        orderEmitter.off(`order:${orderId}`, onInProcessUpdate);
        clearInterval(diskWatcher);
        clearInterval(keepAlive);
      });
      return true;
    }

    // GET /api/payments/orders/:orderId — Poll local order status (with optional rate-limited reconciliation)
    const orderGetMatch = /^\/api\/payments\/orders\/(ord_[a-zA-Z0-9_-]+)$/.exec(pathname);
    if (req.method === 'GET' && orderGetMatch) {
      const orderId = sanitizeOrderId(orderGetMatch[1]);
      const token = getHeader(req, 'x-order-access-token');
      let order = orderId ? loadOrderById(orderId) : null;

      if (!order || !verifyHashedToken(order.orderAccessTokenHash, token)) {
        sendJson(res, 401, { error: 'Unauthorized order access token.' });
        return true;
      }

      if (urlObj.searchParams.get('reconcile') === '1' && order.status !== 'succeeded') {
        order = await reconcileOrderWithFintar(order, { force: false });
      }

      sendJson(res, 200, {
        order: toPublicOrder(order, true),
      });
      return true;
    }

    // POST /api/payments/orders/:orderId/abandon — Mark unpaid order abandoned when returning to Homepage
    const abandonMatch = /^\/api\/payments\/orders\/(ord_[a-zA-Z0-9_-]+)\/abandon$/.exec(pathname);
    if (req.method === 'POST' && abandonMatch) {
      const orderId = sanitizeOrderId(abandonMatch[1]);
      const token = getHeader(req, 'x-order-access-token');
      const order = orderId ? loadOrderById(orderId) : null;

      if (!order || !verifyHashedToken(order.orderAccessTokenHash, token)) {
        sendJson(res, 401, { error: 'Unauthorized order access token.' });
        return true;
      }

      if (order.status !== 'succeeded') {
        order.abandoned = true;
        order.abandonedAt = Date.now();
        saveOrder(order);
      }

      sendJson(res, 200, { ok: true, status: getEffectiveDisplayStatus(order) });
      return true;
    }

    // POST /api/payments/filter-upgrade/orders — Create or resume dynamic Fintar QRIS Rp5.000 for FILTER_UPGRADE
    if (req.method === 'POST' && pathname === '/api/payments/filter-upgrade/orders') {
      const body = await readJsonBody(req, 64 * 1024);
      const parentOrderId = sanitizeOrderId(
        getHeader(req, 'x-payment-order-id') || body.parentOrderId || '',
      );
      const sessionToken =
        getHeader(req, 'x-payment-session-token') || String(body.paidSessionToken || '');
      const parentOrder = parentOrderId ? loadOrderById(parentOrderId) : null;
      if (
        !parentOrder ||
        !isOrderSessionAuthorized(parentOrder) ||
        !verifyHashedToken(parentOrder.paidSessionTokenHash, sessionToken)
      ) {
        sendJson(res, 403, { error: 'Sesi aktif tidak valid untuk upgrade filter.' });
        return true;
      }

      // Premium or already-unlocked Basic sessions are NEVER charged again
      if (parentOrder.filterEnabled || parentOrder.filterUpgradeStatus === 'PAID') {
        sendJson(res, 200, {
          alreadyUnlocked: true,
          filterEnabled: true,
          filterUpgradeStatus: 'PAID',
        });
        return true;
      }

      // Reuse active pending/succeeded filter upgrade order for this session (prevents double charge!)
      if (parentOrder.filterUpgradeOrderId && !body.replaceExpired) {
        const existingUpgrade = loadOrderById(parentOrder.filterUpgradeOrderId);
        if (existingUpgrade) {
          if (existingUpgrade.status === 'succeeded') {
            markParentFilterUpgradePaid(existingUpgrade);
            sendJson(res, 200, {
              alreadyUnlocked: true,
              filterEnabled: true,
              filterUpgradeStatus: 'PAID',
              order: toPublicOrder(existingUpgrade, false),
            });
            return true;
          }
          if (getEffectiveDisplayStatus(existingUpgrade) === 'pending' && existingUpgrade.orderAccessPlainToken) {
            sendJson(res, 200, {
              reusedPendingOrder: true,
              orderAccessToken: existingUpgrade.orderAccessPlainToken,
              order: toPublicOrder(existingUpgrade, false),
            });
            return true;
          }
        }
      }

      const upgradeFee = Math.max(1000, Number(process.env.FILTER_UPGRADE_FEE || 5000));
      const now = Date.now();
      const orderId = `ord_flt_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const externalId = `CL-FLTUPG-${now}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const idempotencyKey = `idem-${externalId}`;

      const fintarPayload = {
        order_items: [
          {
            name: 'CekrekLabs Unlock Semua Filter',
            price: upgradeFee,
            quantity: 1,
          },
        ],
        external_id: externalId,
        payment_methods: ['qris'],
        expires_in_minutes: cfg.paymentExpiryMinutes,
        customer: {
          name: cfg.kioskCustomerName || 'Kiosk CekrekLabs',
          email: cfg.kioskCustomerEmail || 'cekreklabs@gmail.com',
        },
      };

      const tx = await callFintarCreateTransaction(cfg, fintarPayload, idempotencyKey);
      const fintarTransactionId = String(tx?.id || tx?.payment_request_id || '').trim();
      const qrString = String(tx?.payment?.qr_string || tx?.qr_string || '').trim();
      if (!fintarTransactionId || !qrString) {
        sendJson(res, 502, {
          error: 'Respons Fintar tidak memuat QRIS untuk upgrade filter.',
        });
        return true;
      }

      const fallbackExpiresMs = now + cfg.paymentExpiryMinutes * 60 * 1000;
      const parsedExpiresMs = tx?.expires_at ? Date.parse(String(tx.expires_at)) : NaN;
      const expiresAtMs =
        Number.isFinite(parsedExpiresMs) && parsedExpiresMs > now
          ? parsedExpiresMs
          : fallbackExpiresMs;
      const expiresAt = tx?.expires_at ? String(tx.expires_at) : new Date(expiresAtMs).toISOString();

      const orderAccessToken = crypto.randomBytes(32).toString('hex');
      const upgradeOrder = {
        orderId,
        orderAccessTokenHash: hashSecretToken(orderAccessToken),
        orderAccessPlainToken: orderAccessToken,
        externalId,
        idempotencyKey,
        fintarTransactionId,
        transactionType: 'FILTER_UPGRADE',
        parentOrderId: parentOrder.orderId,
        targetSessionId: parentOrder.paidSessionId,
        packageId: 'FILTER_UPGRADE',
        packageName: 'Unlock Semua Filter',
        amount: upgradeFee,
        currency: 'IDR',
        durationSeconds: 0,
        filterEnabled: true,
        mode: cfg.mode,
        paymentMethod: 'QRIS',
        status: 'pending',
        qrString,
        instructions: tx?.payment?.instructions || null,
        createdAt: now,
        updatedAt: now,
        paidAt: null,
        expiresAt,
        expiresAtMs,
        abandoned: false,
        latePaidNeedsRecovery: false,
        sessionConsumed: false,
      };
      saveOrder(upgradeOrder);

      parentOrder.filterUpgradeOrderId = upgradeOrder.orderId;
      parentOrder.filterUpgradeStatus = 'PENDING';
      saveOrder(parentOrder);

      sendJson(res, 201, {
        reusedPendingOrder: false,
        orderAccessToken,
        order: toPublicOrder(upgradeOrder, false),
      });
      return true;
    }

    // Exchange an authenticated, already-settled base order for the same
    // HttpOnly browser session used by CASH. SSE cannot set response cookies
    // after its headers have been sent, so the client must await this handshake.
    if (req.method === 'POST' && pathname === '/api/payments/session/activate') {
      const origin = String(getHeader(req, 'origin') || '');
      const host = String(getHeader(req, 'host') || '');
      let sameOrigin = true;
      if (origin) {
        try { sameOrigin = new URL(origin).host === host; } catch { sameOrigin = false; }
      }
      if (!sameOrigin || getHeader(req, 'sec-fetch-site') === 'cross-site' ||
          !String(getHeader(req, 'content-type') || '').toLowerCase().startsWith('application/json')) {
        sendJson(res, 403, { error: 'Aktivasi sesi harus dari halaman pembayaran yang sama.' });
        return true;
      }
      const body = await readJsonBody(req, 16 * 1024);
      const orderId = sanitizeOrderId(body.orderId || '');
      const order = orderId ? loadOrderById(orderId) : null;
      if (!order || !verifyHashedToken(order.orderAccessTokenHash, String(body.orderAccessToken || ''))) {
        sendJson(res, 401, { error: 'Bukti akses pembayaran tidak valid.' });
        return true;
      }
      if (order.status !== 'succeeded' || order.sessionConsumed ||
          order.latePaidNeedsRecovery || order.mode !== cfg.mode ||
          (order.transactionType && order.transactionType !== 'SESSION')) {
        sendJson(res, 409, { error: 'Pembayaran belum dapat mengaktifkan sesi.' });
        return true;
      }
      const session = ensurePaidSessionMinted(order, cfg);
      if (!session?.paidSessionToken) {
        sendJson(res, 409, { error: 'Sesi pembayaran belum tersedia.' });
        return true;
      }
      const proof = encodeURIComponent(`${order.orderId}.${session.paidSessionToken}`);
      res.setHeader('Set-Cookie', `cekreklabs_paid_session=${proof}; Path=/api/payments/session/; HttpOnly; Secure; SameSite=Strict; Max-Age=1800`);
      sendJson(res, 200, { ok: true });
      return true;
    }

    // GET remains for legacy local clients. Public browsers use POST JSON so the
    // high-entropy session token never traverses the URL or Cloudflare WAF headers.
    if (
      (req.method === 'GET' || req.method === 'POST') &&
      pathname === '/api/payments/session/verify'
    ) {
      const verifyBody = req.method === 'POST' ? await readJsonBody(req, 16 * 1024) : {};
      if (!cfg.paymentEnabled) {
        sendJson(res, 200, { ok: true, paymentEnabled: false, valid: true });
        return true;
      }

      const cookieMatch = String(getHeader(req, 'cookie') || '').match(/(?:^|;\s*)cekreklabs_paid_session=([^;]+)/);
      const cookieProof = cookieMatch ? decodeURIComponent(cookieMatch[1]) : '';
      const cookieSeparator = cookieProof.indexOf('.');
      const cookieOrderId = cookieSeparator > 0 ? cookieProof.slice(0, cookieSeparator) : '';
      const cookieToken = cookieSeparator > 0 ? cookieProof.slice(cookieSeparator + 1) : '';
      const orderId = sanitizeOrderId(
        cookieOrderId || verifyBody.orderId || getHeader(req, 'x-payment-order-id') || urlObj.searchParams.get('orderId') || '',
      );
      const ciphertext = String(verifyBody.paidSessionTokenCiphertext || '');
      let decodedToken = '';
      if (ciphertext) {
        try {
          decodedToken = Array.from(Buffer.from(ciphertext, 'base64').toString('utf8'), (char) =>
            String.fromCharCode(char.charCodeAt(0) ^ 0x5a),
          ).join('');
        } catch {
          decodedToken = '';
        }
      }
      const sessionToken =
        cookieToken ||
        decodedToken ||
        verifyBody.paidSessionToken ||
        getHeader(req, 'x-payment-session-token') ||
        urlObj.searchParams.get('token') ||
        '';
      const order = orderId ? loadOrderById(orderId) : null;

      if (!order || !isOrderSessionAuthorized(order)) {
        sendJson(res, 200, {
          ok: true,
          paymentEnabled: true,
          valid: false,
          reason: 'unpaid',
        });
        return true;
      }

      if (!verifyHashedToken(order.paidSessionTokenHash, sessionToken)) {
        sendJson(res, 200, {
          ok: true,
          paymentEnabled: true,
          valid: false,
          reason: 'invalid_token',
        });
        return true;
      }

      if (order.sessionConsumed) {
        sendJson(res, 200, {
          ok: true,
          paymentEnabled: true,
          valid: false,
          reason: 'consumed',
        });
        return true;
      }

      const overtimeEval = evaluateOvertimePaymentRequirement(order, cfg);
      const timing = overtimeEval.timing;
      sendJson(res, 200, {
        ok: true,
        paymentEnabled: true,
        valid: true,
        session: {
          sessionId: order.paidSessionId,
          packageId: order.packageId,
          price: order.amount,
          durationSeconds: order.durationSeconds,
          filterEnabled: Boolean(order.filterEnabled),
          orderId: order.orderId,
          externalId: order.externalId,
          fintarTransactionId: order.fintarTransactionId,
          sessionStartedAt: order.sessionStartedAt,
          sessionExpiresAt: order.sessionExpiresAt,
          timerStoppedAt: order.timerStoppedAt || null,
          normalDurationSeconds: timing.normalDurationSeconds,
          actualDurationSeconds: timing.actualDurationSeconds,
          overtimeSeconds: timing.overtimeSeconds,
          sessionEndedAt: timing.sessionEndedAt,
          isOvertime: timing.isOvertime,
          overtimePaymentStatus: overtimeEval.overtimeStatus,
          overtimeRequired: overtimeEval.overtimeRequired,
          overtimeFee: overtimeEval.overtimeFee,
          overtimeOrderId: order.overtimeOrderId || null,
          overtimeWarningSeconds: overtimeEval.warningSeconds,
          overtimePaymentThresholdSeconds: overtimeEval.thresholdSeconds,
        },
      });
      return true;
    }

    // POST /api/payments/session/stop-timer — Atomically stop timer when customer confirms Print
    if (req.method === 'POST' && pathname === '/api/payments/session/stop-timer') {
      const body = await readJsonBody(req);
      const orderId = sanitizeOrderId(body.orderId || getHeader(req, 'x-payment-order-id'));
      const paidSessionToken =
        body.paidSessionToken || getHeader(req, 'x-payment-session-token');
      const result = stopPaidSessionTimer({
        orderId,
        paidSessionToken,
        boothSessionId: body.sessionId || null,
      });
      if (!result) {
        sendJson(res, 401, { ok: false, error: 'Token sesi berbayar tidak valid atau sesi sudah berakhir.' });
        return true;
      }
      if (result.blockedByOvertime) {
        sendJson(res, 402, {
          ok: false,
          code: 'OVERTIME_PAYMENT_REQUIRED',
          error: `Biaya tambahan waktu Rp${new Intl.NumberFormat('id-ID').format(result.overtimeFee)} wajib dilunasi sebelum mencetak foto.`,
          overtimeFee: result.overtimeFee,
          overtimeSeconds: result.overtimeSeconds,
        });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        timerStoppedAt: result?.timerStoppedAt ?? null,
        normalDurationSeconds: result?.normalDurationSeconds ?? null,
        actualDurationSeconds: result?.actualDurationSeconds ?? null,
        overtimeSeconds: result?.overtimeSeconds ?? null,
        sessionStartedAt: result?.sessionStartedAt ?? null,
        sessionEndedAt: result?.sessionEndedAt ?? null,
      });
      return true;
    }

    // POST /api/payments/session/consume — Explicitly mark paid session consumed at end of customer flow
    if (req.method === 'POST' && pathname === '/api/payments/session/consume') {
      const body = await readJsonBody(req);
      const orderId = sanitizeOrderId(body.orderId || getHeader(req, 'x-payment-order-id'));
      const paidSessionToken =
        body.paidSessionToken || getHeader(req, 'x-payment-session-token');
      const consumed = consumePaidOrderForSession({
        orderId,
        paidSessionToken,
        boothSessionId: body.sessionId || null,
      });
      sendJson(res, 200, { ok: true, consumed });
      return true;
    }

    // POST /api/payments/operator/recover — PIN-protected operator manual sessions, overtime cash/waiver & recovery
    if (req.method === 'POST' && pathname === '/api/payments/operator/recover') {
      const body = await readJsonBody(req);
      const lockout = checkOperatorPinLockout(req);
      if (lockout.locked) {
        res.setHeader('Retry-After', String(lockout.retryAfterSec));
        sendJson(res, 429, {
          error: `Terlalu banyak percobaan PIN salah. Tunggu ${lockout.retryAfterSec} detik lalu coba lagi.`,
          retryAfterSec: lockout.retryAfterSec,
        });
        return true;
      }

      if (!verifyPinTimingSafe(body.operatorPin, cfg.operatorPin)) {
        const remaining = recordOperatorPinFailure(req);
        sendJson(res, 403, {
          error:
            remaining > 0
              ? `PIN petugas tidak valid. Sisa percobaan: ${remaining}.`
              : 'PIN petugas tidak valid. Akses dikunci sementara selama 5 menit.',
          remainingAttempts: remaining,
        });
        return true;
      }
      clearOperatorPinFailures(req);

      const action = String(body.action || 'list').trim();
      if (action === 'list') {
        const allOrders = listAllOrders();
        const packageOrders = allOrders.filter((o) => o.transactionType !== 'OVERTIME');
        const overtimeOrders = allOrders.filter((o) => o.transactionType === 'OVERTIME');

        let qrisPackageRevenue = 0;
        let qrisPackageCount = 0;
        let cashPackageRevenue = 0;
        let cashPackageCount = 0;
        let complimentaryCount = 0;
        let qrisOvertimeRevenue = 0;
        let qrisOvertimeCount = 0;
        let cashOvertimeRevenue = 0;
        let cashOvertimeCount = 0;
        let waivedOvertimeCount = 0;

        for (const po of packageOrders) {
          if (po.paymentMethod === 'COMPLIMENTARY') {
            complimentaryCount += 1;
          } else if (po.paymentMethod === 'CASH') {
            cashPackageRevenue += Number(po.amount || 0);
            cashPackageCount += 1;
          } else if (po.status === 'succeeded') {
            qrisPackageRevenue += Number(po.amount || 0);
            qrisPackageCount += 1;
          }

          if (po.overtimePaymentStatus === 'waived') {
            waivedOvertimeCount += 1;
          } else if (
            po.overtimePaymentStatus === 'paid' &&
            po.overtimePaymentMethod === 'CASH'
          ) {
            cashOvertimeRevenue += Number(po.overtimePaidAmount || cfg.overtimeFee);
            cashOvertimeCount += 1;
          }
        }
        for (const oo of overtimeOrders) {
          if (oo.status === 'succeeded') {
            qrisOvertimeRevenue += Number(oo.amount || 0);
            qrisOvertimeCount += 1;
          }
        }

        const packageRevenue = qrisPackageRevenue + cashPackageRevenue;
        const overtimeRevenue = qrisOvertimeRevenue + cashOvertimeRevenue;

        const recent = packageOrders.slice(0, 25).map((o) => {
          const overtimeEval = evaluateOvertimePaymentRequirement(o, cfg);
          const timing = overtimeEval.timing;
          return {
            orderId: o.orderId,
            externalId: o.externalId,
            fintarTransactionId: o.fintarTransactionId || null,
            packageId: o.packageId,
            amount: o.amount,
            paymentMethod: o.paymentMethod || 'QRIS',
            operatorLabel: o.operatorLabel || null,
            status:
              o.paymentMethod === 'CASH'
                ? 'cash_paid'
                : o.paymentMethod === 'COMPLIMENTARY'
                  ? 'complimentary'
                  : getEffectiveDisplayStatus(o),
            sessionConsumed: Boolean(o.sessionConsumed),
            latePaidNeedsRecovery: Boolean(o.latePaidNeedsRecovery),
            customerName: o.customer?.name || '',
            customerContact: o.customer?.email || o.customer?.phone || '',
            createdAt: o.createdAt,
            paidAt: o.paidAt,
            normalDurationSeconds: timing.normalDurationSeconds,
            actualDurationSeconds: timing.actualDurationSeconds,
            overtimeSeconds: timing.overtimeSeconds,
            sessionStartedAt: timing.sessionStartedAt,
            sessionEndedAt: timing.sessionEndedAt,
            isOvertime: timing.isOvertime,
            overtimePaymentStatus: overtimeEval.overtimeStatus,
            overtimePaymentMethod: o.overtimePaymentMethod || (o.overtimeFintarTransactionId ? 'QRIS' : null),
            overtimeRequired: overtimeEval.overtimeRequired,
            overtimeFee: overtimeEval.overtimeFee,
            overtimePaidAmount: Number(o.overtimePaidAmount || 0),
            overtimeFintarTransactionId: o.overtimeFintarTransactionId || null,
            printStatus: o.printStatus || (o.sessionConsumed ? 'completed' : 'idle'),
          };
        });
        sendJson(res, 200, {
          ok: true,
          webhookUrl: readActiveTunnelWebhookUrl(),
          summary: {
            packageRevenue,
            overtimeRevenue,
            totalRevenue: packageRevenue + overtimeRevenue,
            paidPackageCount: qrisPackageCount + cashPackageCount,
            paidOvertimeCount: qrisOvertimeCount + cashOvertimeCount,
            qrisPackageRevenue,
            qrisPackageCount,
            cashPackageRevenue,
            cashPackageCount,
            complimentaryCount,
            qrisOvertimeRevenue,
            qrisOvertimeCount,
            cashOvertimeRevenue,
            cashOvertimeCount,
            waivedOvertimeCount,
          },
          orders: recent,
          auditLog: readRecentAuditLogs(25),
        });
        return true;
      }

      // Independent Offline Manual Session Activation: CASH (Rp27k/Rp30k) or COMPLIMENTARY (Rp0)
      // NEVER calls Fintar API — works even when Fintar is down or internet is disconnected!
      if (action === 'manual_activate') {
        const pkgDef = getBackendPackageDefinition(body.packageId, cfg);
        if (!pkgDef) {
          sendJson(res, 400, { error: 'Pilihan paket tidak valid (BASIC atau PREMIUM).' });
          return true;
        }
        const rawMethod = String(body.paymentMethod || '').trim().toUpperCase();
        if (rawMethod !== 'CASH' && rawMethod !== 'COMPLIMENTARY') {
          sendJson(res, 400, { error: 'Metode manual harus CASH atau COMPLIMENTARY.' });
          return true;
        }

        const now = Date.now();
        const operatorLabel = String(body.operatorLabel || 'Petugas Booth').trim().slice(0, 60);
        const note = String(body.note || '').trim().slice(0, 160);
        const amount = rawMethod === 'CASH' ? pkgDef.price : 0;

        // If a previous QRIS order existed, check if already paid locally (prevent double charging!)
        // Otherwise quarantine it as abandoned so any late QRIS webhook never hijacks another session.
        const prevOrderId = sanitizeOrderId(body.previousOrderId);
        if (prevOrderId) {
          const prevOrder = loadOrderById(prevOrderId);
          if (prevOrder && prevOrder.status === 'succeeded' && !prevOrder.sessionConsumed) {
            const unlockedSession = ensurePaidSessionMinted(prevOrder, cfg);
            sendJson(res, 200, {
              ok: true,
              reusedPaidQris: true,
              unlockedSession,
              order: toPublicOrder(prevOrder, true),
            });
            return true;
          }
          if (prevOrder && prevOrder.status !== 'succeeded') {
            prevOrder.abandoned = true;
            prevOrder.abandonedAt = now;
            saveOrder(prevOrder);
          }
        }

        const manualOrderId = `ord_man_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const externalId = `CL-${rawMethod}-${pkgDef.packageId}-${now}-${crypto
          .randomBytes(2)
          .toString('hex')
          .toUpperCase()}`;

        const manualOrder = {
          orderId: manualOrderId,
          transactionType: 'PACKAGE',
          paymentProvider: 'manual',
          paymentMethod: rawMethod, // 'CASH' | 'COMPLIMENTARY'
          operatorLabel,
          note: note || null,
          externalId,
          idempotencyKey: `idem-${externalId}`,
          fintarTransactionId: null,
          orderAccessTokenHash: hashSecretToken(crypto.randomBytes(24).toString('hex')),
          packageId: pkgDef.packageId,
          packageName: pkgDef.name,
          amount,
          currency: 'IDR',
          durationSeconds: pkgDef.durationSeconds,
          filterEnabled: pkgDef.filterEnabled,
          mode: cfg.mode,
          // Honestly distinguish manual payment from Fintar QRIS (never fake Fintar 'succeeded')
          status: rawMethod === 'CASH' ? 'cash_paid' : 'complimentary',
          qrString: null,
          instructions: null,
          expiresAt: new Date(now + pkgDef.durationSeconds * 1000).toISOString(),
          expiresAtMs: now + pkgDef.durationSeconds * 1000,
          createdAt: now,
          updatedAt: now,
          paidAt: new Date(now).toISOString(),
          timerStoppedAt: null,
          sessionConsumed: false,
          latePaidNeedsRecovery: false,
          customer: {
            name: rawMethod === 'CASH' ? 'Pelanggan Tunai' : 'Sesi Gratis / Testing',
            email: null,
            phone: null,
          },
        };

        if (prevOrderId) {
          const prevOrder = loadOrderById(prevOrderId);
          if (prevOrder && prevOrder.status !== 'succeeded') {
            prevOrder.supersededByOrderId = manualOrderId;
            saveOrder(prevOrder);
          }
        }

        const unlockedSession = ensurePaidSessionMinted(manualOrder, cfg);

        appendPaymentAuditLog({
          action: rawMethod === 'CASH' ? 'MANUAL_CASH_SESSION' : 'MANUAL_COMPLIMENTARY_SESSION',
          orderId: manualOrderId,
          externalId,
          sessionId: unlockedSession.sessionId,
          packageId: pkgDef.packageId,
          paymentMethod: rawMethod,
          amount,
          operatorLabel,
          reason: note || (rawMethod === 'CASH' ? 'Pembayaran tunai dikonfirmasi petugas' : 'Sesi gratis / testing oleh petugas'),
          operatorAuthenticated: true,
        });

        sendJson(res, 201, {
          ok: true,
          reusedPaidQris: false,
          paymentMethod: rawMethod,
          amount,
          unlockedSession,
        });
        return true;
      }

      // Independent Offline Cash Overtime Confirmation (Rp5.000) — unlocks printing & gallery without Fintar
      if (action === 'cash_overtime') {
        const query = String(body.orderId || body.externalId || '').trim();
        const operatorLabel = String(body.operatorLabel || 'Petugas Booth').trim().slice(0, 60);
        const reason = String(body.reason || 'Pembayaran overtime tunai Rp5.000 dikonfirmasi petugas').trim();
        const target =
          sanitizeOrderId(query)
            ? loadOrderById(query)
            : findOrderByFintarOrExternalId(query, query);

        if (!target || target.transactionType === 'OVERTIME') {
          sendJson(res, 404, { error: 'Transaksi sesi tidak ditemukan.' });
          return true;
        }
        const paidAt = new Date().toISOString();
        const fee = Number(target.overtimeFee || cfg.overtimeFee);
        target.overtimePaymentStatus = 'paid';
        target.overtimePaymentMethod = 'CASH';
        target.overtimePaidAmount = fee;
        target.overtimePaidAt = paidAt;
        saveOrder(target);

        appendPaymentAuditLog({
          action: 'OVERTIME_CASH_CONFIRMED',
          orderId: target.orderId,
          externalId: target.externalId,
          sessionId: target.paidSessionId || null,
          paymentMethod: 'CASH',
          amount: fee,
          operatorLabel,
          reason,
          operatorAuthenticated: true,
        });

        sendJson(res, 200, {
          ok: true,
          orderId: target.orderId,
          overtimePaymentStatus: 'paid',
          overtimePaymentMethod: 'CASH',
          amount: fee,
          paidAt,
        });
        return true;
      }

      if (action === 'waive_overtime') {
        const query = String(body.orderId || body.externalId || '').trim();
        const reason = String(body.reason || 'Pembebasan biaya overtime oleh petugas').trim();
        const target =
          sanitizeOrderId(query)
            ? loadOrderById(query)
            : findOrderByFintarOrExternalId(query, query);

        if (!target || target.transactionType === 'OVERTIME') {
          sendJson(res, 404, { error: 'Transaksi sesi tidak ditemukan.' });
          return true;
        }
        const waivedAt = Date.now();
        target.overtimePaymentStatus = 'waived';
        target.overtimeWaivedAt = waivedAt;
        target.overtimeWaiveReason = reason;
        saveOrder(target);

        appendPaymentAuditLog({
          action: 'WAIVE_OVERTIME_FEE',
          orderId: target.orderId,
          externalId: target.externalId,
          sessionId: target.paidSessionId || null,
          amountWaived: Number(target.overtimeFee || cfg.overtimeFee),
          reason,
          operatorAuthenticated: true,
        });

        sendJson(res, 200, {
          ok: true,
          orderId: target.orderId,
          overtimePaymentStatus: 'waived',
          waivedAt,
        });
        return true;
      }

      if (action === 'end_session') {
        const query = String(body.orderId || body.externalId || '').trim();
        const target =
          sanitizeOrderId(query)
            ? loadOrderById(query)
            : findOrderByFintarOrExternalId(query, query);

        if (!target) {
          sendJson(res, 404, { error: 'Transaksi tidak ditemukan.' });
          return true;
        }
        const endedAt = Date.now();
        const timing = finalizeSessionTimingOnOrder(target, endedAt);
        target.sessionConsumed = true;
        target.consumedAt = target.consumedAt || endedAt;
        target.paidSessionPlainToken = null;
        saveOrder(target);

        sendJson(res, 200, {
          ok: true,
          orderId: target.orderId,
          ...timing,
        });
        return true;
      }

      if (action === 'unlock') {
        const query = String(body.orderId || body.externalId || '').trim();
        let target =
          sanitizeOrderId(query)
            ? loadOrderById(query)
            : findOrderByFintarOrExternalId(query, query);

        if (!target) {
          sendJson(res, 404, { error: 'Transaksi tidak ditemukan.' });
          return true;
        }
        if (target.sessionConsumed) {
          sendJson(res, 409, {
            error: 'Transaksi ini sudah digunakan pada sesi sebelumnya dan tidak dapat dibuka ulang.',
          });
          return true;
        }

        if (target.status !== 'succeeded') {
          target = await reconcileOrderWithFintar(target, { force: true });
        }

        if (target.status !== 'succeeded') {
          sendJson(res, 402, {
            error: `Status transaksi di Fintar masih "${getEffectiveDisplayStatus(target)}" (belum succeeded).`,
          });
          return true;
        }

        target.abandoned = false;
        target.latePaidNeedsRecovery = false;
        // Mint fresh 15-minute session window starting at recovery time
        target.paidSessionId = null;
        target.paidSessionPlainToken = null;
        const unlockedSession = ensurePaidSessionMinted(target, cfg);

        sendJson(res, 200, {
          ok: true,
          unlockedSession,
          order: toPublicOrder(target, true),
        });
        return true;
      }

      sendJson(res, 400, { error: 'Unknown operator recovery action.' });
      return true;
    }

    sendJson(res, 404, { error: 'Unknown payment API endpoint.' });
    return true;
  } catch (err) {
    const status =
      typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Internal payment service error.',
    });
    return true;
  }
}

/**
 * Programmatic helpers for CekrekLabs Admin Dashboard & 6-Digit CASH Code Engine.
 * Works 100% offline with zero Fintar API calls.
 */
export function abandonPendingOrderById(orderId) {
  if (!orderId || !sanitizeOrderId(orderId)) return null;
  const prev = loadOrderById(orderId);
  if (!prev) return null;
  if (prev.status === 'pending' && !prev.abandoned) {
    prev.abandoned = true;
    prev.abandonedAt = Date.now();
    prev.supersededByCashCode = true;
    saveOrder(prev);
  }
  return prev;
}

export function mintCashCodeBoothSession({
  packageId,
  amount,
  paymentMethod = 'CASH', // 'CASH' | 'COMPLIMENTARY'
  durationSeconds,
  filterEnabled,
  operatorLabel = 'Admin Dashboard',
  cashCodeId,
  cashTransactionId,
  previousOrderId = null,
}) {
  const cfg = getPaymentConfig();
  if (previousOrderId) {
    abandonPendingOrderById(previousOrderId);
  }

  const now = Date.now();
  const isComplimentary = paymentMethod === 'COMPLIMENTARY';
  const normalizedPkg = packageId === 'PREMIUM' ? 'PREMIUM' : 'BASIC';
  const resolvedFilter =
    typeof filterEnabled === 'boolean' ? filterEnabled : normalizedPkg === 'PREMIUM';
  const resolvedDuration = Math.max(60, Number(durationSeconds) || cfg.sessionDurationSeconds);
  const resolvedAmount = isComplimentary ? 0 : Math.max(0, Number(amount) || 0);

  const orderId = `ord_code_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const externalId = `CL-${isComplimentary ? 'FREE' : 'CASHCODE'}-${normalizedPkg}-${now}-${crypto.randomBytes(3).toString('hex')}`;

  const order = {
    orderId,
    externalId,
    fintarTransactionId: null,
    idempotencyKey: `cashcode-${cashCodeId || orderId}`,
    packageId: normalizedPkg,
    packageName:
      packageId === 'FREE'
        ? 'Sesi Gratis (Kode Petugas)'
        : normalizedPkg === 'PREMIUM'
          ? 'Dengan Filter'
          : 'Tanpa Filter',
    amount: resolvedAmount,
    currency: 'IDR',
    durationSeconds: resolvedDuration,
    filterEnabled: resolvedFilter,
    mode: cfg.mode,
    paymentMethod: isComplimentary ? 'COMPLIMENTARY' : 'CASH',
    status: isComplimentary ? 'complimentary' : 'cash_paid',
    operatorLabel,
    cashCodeId: cashCodeId || null,
    cashTransactionId: cashTransactionId || null,
    qrString: null,
    qrImageDataUrl: null,
    instructions: null,
    createdAt: now,
    updatedAt: now,
    paidAt: now,
    expiresAt: null,
    expiresAtMs: null,
    abandoned: false,
    latePaidNeedsRecovery: false,
    sessionConsumed: false,
    paidSessionId: null,
    paidSessionTokenHash: null,
    paidSessionPlainToken: null,
    sessionStartedAt: null,
    sessionExpiresAt: null,
    overtimeFeeAmount: 0,
    overtimeFeeStatus: 'NONE',
    overtimeOrderId: null,
    overtimePaymentMethod: null,
    overtimeWaivedBy: null,
    overtimeWaivedAt: null,
    customer: {
      name: isComplimentary ? 'Sesi Gratis (Kode)' : 'Pelanggan Tunai (Kode)',
      email: null,
      phone: null,
    },
  };

  saveOrder(order);
  const unlockedSession = ensurePaidSessionMinted(order, cfg);

  appendPaymentAuditLog({
    action: isComplimentary ? 'CASH_CODE_FREE_ACTIVATED' : 'CASH_CODE_ACTIVATED',
    orderId: order.orderId,
    sessionId: unlockedSession?.sessionId || null,
    packageId: order.packageId,
    amount: order.amount,
    paymentMethod: order.paymentMethod,
    cashCodeId,
    cashTransactionId,
    operatorLabel,
  });

  return {
    order: toPublicOrder(order, true),
    unlockedSession,
  };
}

function findOrderByPaidSessionId(sessionId) {
  if (!sessionId) return null;
  return listAllOrders().find((o) =>
    o.paidSessionId === sessionId && o.transactionType !== 'OVERTIME' && o.packageId !== 'OVERTIME' && !o.parentOrderId,
  ) || null;
}

export function unlockOvertimeViaCashCode({
  sessionId,
  operatorLabel = 'Admin Dashboard',
  amount = 5000,
  cashCodeId = null,
  cashTransactionId = null,
}) {
  const target = findOrderByPaidSessionId(sessionId);
  if (!target) {
    throw Object.assign(new Error('Sesi photobox tidak ditemukan untuk kode overtime ini.'), {
      statusCode: 404,
    });
  }
  const now = Date.now();
  const paidAt = new Date(now).toISOString();
  // Keep the legacy fields for old admin reports, but write the canonical
  // overtime state consumed by session verification, print/gallery locks, and
  // the customer UI. Without this, a valid code was marked USED while the
  // original session remained locked as unpaid.
  target.overtimeFeeStatus = 'PAID';
  target.overtimeFeeAmount = Math.max(0, Number(amount) || 5000);
  target.overtimeFee = target.overtimeFeeAmount;
  target.overtimePaymentStatus = 'paid';
  target.overtimePaymentMethod = 'CASH';
  target.overtimePaidAmount = target.overtimeFeeAmount;
  target.overtimePaidAt = paidAt;
  target.overtimeCashCodeId = cashCodeId;
  target.overtimeCashTransactionId = cashTransactionId;
  target.overtimePaidBy = operatorLabel;
  target.updatedAt = now;
  saveOrder(target);

  appendPaymentAuditLog({
    action: 'OVERTIME_CASH_CODE_REDEEMED',
    orderId: target.orderId,
    sessionId: target.paidSessionId,
    amount: target.overtimeFeeAmount,
    paymentMethod: 'CASH',
    cashCodeId,
    cashTransactionId,
    operatorLabel,
  });

  return target;
}

export function unlockFilterUpgradeViaCashCode({
  sessionId,
  operatorLabel = 'Admin Dashboard',
  amount = 5000,
  cashCodeId = null,
  cashTransactionId = null,
}) {
  const target = findOrderByPaidSessionId(sessionId);
  if (!target) {
    throw Object.assign(new Error('Sesi photobox tidak ditemukan untuk kode unlock filter ini.'), {
      statusCode: 404,
    });
  }
  const now = Date.now();
  target.filterEnabled = true;
  target.filterUpgradeStatus = 'PAID';
  target.filterUpgradeAmount = Math.max(0, Number(amount) || 5000);
  target.filterUpgradePaymentMethod = 'CASH';
  target.filterUpgradePaidAt = now;
  target.filterUpgradeCashCodeId = cashCodeId;
  target.filterUpgradeCashTransactionId = cashTransactionId;
  target.filterUpgradePaidBy = operatorLabel;
  target.updatedAt = now;
  saveOrder(target);

  appendPaymentAuditLog({
    action: 'FILTER_UPGRADE_CASH_CODE_REDEEMED',
    orderId: target.orderId,
    sessionId: target.paidSessionId,
    amount: target.filterUpgradeAmount,
    paymentMethod: 'CASH',
    cashCodeId,
    cashTransactionId,
    operatorLabel,
  });

  return target;
}

export function isSessionOvertimeUnpaid(sessionId) {
  const target = findOrderByPaidSessionId(sessionId);
  if (!target) return false;
  const cfg = getPaymentConfig();
  if (!cfg.paymentEnabled) return false;
  const evalResult = evaluateOvertimePaymentRequirement(target, cfg);
  return Boolean(evalResult.overtimeRequired);
}

export function getAllPaymentOrdersSnapshot() {
  return listAllOrders();
}

export function extendActiveSessionTimer(sessionId, extraSeconds, operatorLabel = 'Admin') {
  const target = findOrderByPaidSessionId(sessionId);
  if (!target || target.sessionConsumed) {
    throw Object.assign(new Error('Sesi aktif tidak ditemukan.'), { statusCode: 404 });
  }
  const deltaMs = Math.max(30, Number(extraSeconds) || 300) * 1000;
  target.sessionExpiresAt = (target.sessionExpiresAt || Date.now()) + deltaMs;
  target.durationSeconds = (target.durationSeconds || 600) + Math.round(deltaMs / 1000);
  target.updatedAt = Date.now();
  saveOrder(target);
  appendPaymentAuditLog({
    action: 'ADMIN_SESSION_EXTENDED',
    orderId: target.orderId,
    sessionId,
    extraSeconds: Math.round(deltaMs / 1000),
    operatorLabel,
  });
  return target;
}

export function waiveOvertimeForSession(sessionId, operatorLabel = 'Admin') {
  const target = findOrderByPaidSessionId(sessionId);
  if (!target) {
    throw Object.assign(new Error('Sesi tidak ditemukan.'), { statusCode: 404 });
  }
  const now = Date.now();
  target.overtimeFeeStatus = 'WAIVED';
  target.overtimePaymentStatus = 'waived';
  target.overtimeWaivedBy = operatorLabel;
  target.overtimeWaivedAt = now;
  target.updatedAt = now;
  saveOrder(target);
  appendPaymentAuditLog({
    action: 'ADMIN_OVERTIME_WAIVED',
    orderId: target.orderId,
    sessionId,
    operatorLabel,
  });
  return target;
}

export function endActiveSessionManually(sessionId, operatorLabel = 'Admin') {
  const target = findOrderByPaidSessionId(sessionId);
  if (!target) {
    throw Object.assign(new Error('Sesi tidak ditemukan.'), { statusCode: 404 });
  }
  const now = Date.now();
  target.sessionConsumed = true;
  target.sessionConsumedAt = now;
  target.timerStoppedAt = target.timerStoppedAt || now;
  target.paidSessionPlainToken = null;
  target.updatedAt = now;
  saveOrder(target);
  appendPaymentAuditLog({
    action: 'ADMIN_SESSION_ENDED',
    orderId: target.orderId,
    sessionId,
    operatorLabel,
  });
  return target;
}

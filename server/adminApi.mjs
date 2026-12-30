/**
 * CekrekLabs Admin Dashboard REST API, Asset Storage, Catalog Sync & Exports
 *
 * Security:
 * - All `/api/admin/*` routes (except `/api/admin/auth/login`, `/api/admin/auth/logout`,
 *   `/api/admin/auth/bootstrap-status`, and static `/api/admin/uploads/*`) require a valid
 *   HTTP-only `cekreklabs_admin_session` cookie validated against SQLite `admin_sessions`.
 * - Role-based access control:
 *   - SUPER_ADMIN: full access (settings, users, frames/filters/stickers/idols, free codes, etc.)
 *   - OPERATOR: overview, CASH codes (BASIC/PREMIUM/OVERTIME), transactions, active sessions,
 *     galleries metadata, camera/printer operational checks.
 * - Strictly validates uploaded binary magic bytes (PNG/WebP/.cube), rejects executables/scripts.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  authenticateAdminLogin,
  countAdminUsers,
  createAdminUser,
  deleteAdminUser,
  getAuthenticatedAdminFromRequest,
  getClientIp,
  listAdminUsers,
  logoutAdminSession,
  updateAdminUser,
} from './adminAuth.mjs';
import {
  getAdminDb,
  getAdminUploadsRoot,
  getAllAppSettings,
  updateAppSettings,
  writeAdminAuditLog,
} from './adminDb.mjs';
import {
  cancelCashCode,
  createCashPaymentCode,
  listCashCodes,
  listCashTransactions,
  redeemCashCode,
  replaceExpiredCashCode,
} from './cashCodeService.mjs';
import {
  buildLosslessZipBuffer,
  deleteGalleryPhysicallyByTokenHash,
  listAllGalleriesMetadata,
} from './galleryStore.mjs';

import { getAdminPaymentOrdersSnapshot } from './adminPaymentSnapshot.mjs';

const execFileAsync = promisify(execFile);

const ALLOWED_UPLOAD_CATEGORIES = new Set(['frames', 'stickers', 'idols', 'luts', 'branding']);

let localPaymentServicePromise = null;
async function loadLocalPaymentService() {
  if (!localPaymentServicePromise) {
    localPaymentServicePromise = import('./paymentService.mjs');
  }
  return localPaymentServicePromise;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload terlalu besar.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Format JSON tidak valid.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sanitizeFilenameBase(name) {
  const base = path.basename(String(name || 'asset'))
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 60);
  return base || 'asset';
}

function detectSafeImageFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    // Parse IHDR width/height (bytes 16..23)
    const width = buf.length >= 24 ? buf.readUInt32BE(16) : 0;
    const height = buf.length >= 24 ? buf.readUInt32BE(20) : 0;
    return { mime: 'image/png', ext: 'png', width, height };
  }
  // WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp', width: 0, height: 0 };
  }
  return null;
}

function decodeBase64Upload(dataUrlOrBase64) {
  if (typeof dataUrlOrBase64 !== 'string' || !dataUrlOrBase64.trim()) {
    throw Object.assign(new Error('File upload kosong.'), { statusCode: 400 });
  }
  const trimmed = dataUrlOrBase64.trim();
  const commaIdx = trimmed.indexOf(',');
  const b64 = commaIdx >= 0 ? trimmed.slice(commaIdx + 1) : trimmed;
  return Buffer.from(b64, 'base64');
}

function saveValidatedImageUpload({ category, dataUrl, originalName, requirePngOnly = false, maxBytes = 15 * 1024 * 1024 }) {
  if (!ALLOWED_UPLOAD_CATEGORIES.has(category)) {
    throw Object.assign(new Error('Kategori upload tidak valid.'), { statusCode: 400 });
  }
  const buf = decodeBase64Upload(dataUrl);
  if (buf.length === 0 || buf.length > maxBytes) {
    throw Object.assign(
      new Error(`Ukuran file harus antara 1 byte hingga ${Math.round(maxBytes / (1024 * 1024))} MB.`),
      { statusCode: 400 },
    );
  }
  const detected = detectSafeImageFormat(buf);
  if (!detected) {
    throw Object.assign(
      new Error('Signature file ditolak. Hanya PNG atau WebP valid yang diizinkan.'),
      { statusCode: 400 },
    );
  }
  if (requirePngOnly && detected.ext !== 'png') {
    throw Object.assign(
      new Error('Format harus PNG transparan asli (signature PNG tidak valid).'),
      { statusCode: 400 },
    );
  }

  const dir = path.join(getAdminUploadsRoot(), category);
  fs.mkdirSync(dir, { recursive: true });
  const safeStem = sanitizeFilenameBase(originalName).replace(/\.(png|webp|jpg|jpeg)$/i, '');
  const filename = `${safeStem}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}.${detected.ext}`;
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, buf);

  return {
    filePath: fullPath,
    filename,
    publicUrl: `/api/admin/uploads/${category}/${filename}`,
    width: detected.width,
    height: detected.height,
    sizeBytes: buf.length,
    mime: detected.mime,
  };
}

function saveValidatedLutUpload({ contentText, originalName }) {
  const text = String(contentText || '').trim();
  if (!text || text.length > 5 * 1024 * 1024) {
    throw Object.assign(new Error('File LUT .cube kosong atau terlalu besar (maks 5 MB).'), {
      statusCode: 400,
    });
  }
  if (!/LUT_3D_SIZE|LUT_1D_SIZE/i.test(text)) {
    throw Object.assign(
      new Error('File LUT tidak valid (harus format .cube dengan header LUT_3D_SIZE/LUT_1D_SIZE).'),
      { statusCode: 400 },
    );
  }
  const dir = path.join(getAdminUploadsRoot(), 'luts');
  fs.mkdirSync(dir, { recursive: true });
  const safeStem = sanitizeFilenameBase(originalName).replace(/\.cube$/i, '');
  const filename = `${safeStem}-${Date.now().toString(36)}.cube`;
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, text, 'utf8');
  return {
    filePath: fullPath,
    publicUrl: `/api/admin/uploads/luts/${filename}`,
  };
}

function escapeCsvCell(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeXml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(colIdx) {
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/**
 * Generates a real, valid OOXML `.xlsx` workbook buffer using existing `buildLosslessZipBuffer`.
 */
function buildXlsxBuffer(headers, rows, sheetName = 'Transaksi') {
  const allRows = [headers, ...rows];
  const sheetRowsXml = allRows
    .map((row, rIdx) => {
      const cellsXml = row
        .map((cell, cIdx) => {
          const ref = `${colIndexToLetter(cIdx)}${rIdx + 1}`;
          if (typeof cell === 'number' && Number.isFinite(cell)) {
            return `<c r="${ref}"><v>${cell}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    })
    .join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`;

  return buildLosslessZipBuffer([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(relsXml, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(worksheetXml, 'utf8') },
  ]);
}

function toEpochMs(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) return asNum;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

async function buildUnifiedTransactionsList({
  mode = 'all',
  method = 'all',
  dateFrom = '',
  dateTo = '',
  isolatedPublicMode = false,
} = {}) {
  const orders = isolatedPublicMode
    ? getAdminPaymentOrdersSnapshot()
    : (await loadLocalPaymentService()).getAllPaymentOrdersSnapshot();
  const cashTxs = await listCashTransactions();
  const galleries = listAllGalleriesMetadata();
  const galleryBySession = new Map(galleries.map((g) => [g.sessionId, g]));

  const unified = [];
  const seenCashTxIds = new Set();

  // 1. Add CASH & COMPLIMENTARY transactions from SQLite cash_transactions (source of truth for cash received)
  const orderByCashTxId = new Map();
  for (const ord of orders) {
    if (ord.cashTransactionId) orderByCashTxId.set(ord.cashTransactionId, ord);
    if (ord.overtimeCashTransactionId) orderByCashTxId.set(ord.overtimeCashTransactionId, ord);
  }

  for (const ctx of cashTxs) {
    seenCashTxIds.add(ctx.id);
    const linkedOrder = orderByCashTxId.get(ctx.id);
    const sessionId = ctx.boothSessionId || linkedOrder?.paidSessionId || null;
    const gal = sessionId ? galleryBySession.get(sessionId) : null;
    const startedAt = linkedOrder?.sessionStartedAt || null;
    const endedAt = linkedOrder?.timerStoppedAt || linkedOrder?.sessionConsumedAt || null;
    const actualDurationSeconds =
      startedAt && endedAt ? Math.max(0, Math.round((endedAt - startedAt) / 1000)) : null;
    const overtimeSeconds =
      linkedOrder?.sessionExpiresAt && endedAt && endedAt > linkedOrder.sessionExpiresAt
        ? Math.round((endedAt - linkedOrder.sessionExpiresAt) / 1000)
        : 0;

    unified.push({
      id: ctx.id,
      packageId: ctx.packageId,
      amount: ctx.paymentMethod === 'COMPLIMENTARY' ? 0 : ctx.amount,
      paymentMethod: ctx.paymentMethod, // 'CASH' | 'COMPLIMENTARY' | 'OVERTIME_CASH'
      status: linkedOrder ? 'PAID' : 'CASH_RECEIVED',
      paidAt: ctx.cashReceivedAt,
      sessionId,
      operatorName: ctx.createdByName,
      actualDurationSeconds,
      overtimeSeconds,
      printStatus: linkedOrder?.printStatus || (linkedOrder?.sessionConsumed ? 'completed' : 'idle'),
      galleryStatus: gal ? gal.galleryStatus : 'none',
      mode: ctx.mode || 'live',
      countsAsRevenue: ctx.paymentMethod !== 'COMPLIMENTARY',
      notes: ctx.notes || null,
    });
  }

  // 2. Add Fintar QRIS orders & legacy PIN-bypass orders not already in cash_transactions
  for (const ord of orders) {
    if (ord.cashTransactionId && seenCashTxIds.has(ord.cashTransactionId)) continue;
    const isQris = !ord.paymentMethod || ord.paymentMethod === 'QRIS';
    const isSucceeded =
      ord.status === 'succeeded' || ord.status === 'cash_paid' || ord.status === 'complimentary';
    const gal = ord.paidSessionId ? galleryBySession.get(ord.paidSessionId) : null;
    const startedAt = ord.sessionStartedAt || null;
    const endedAt = ord.timerStoppedAt || ord.sessionConsumedAt || null;
    const actualDurationSeconds =
      startedAt && endedAt ? Math.max(0, Math.round((endedAt - startedAt) / 1000)) : null;
    const overtimeSeconds =
      ord.sessionExpiresAt && endedAt && endedAt > ord.sessionExpiresAt
        ? Math.round((endedAt - ord.sessionExpiresAt) / 1000)
        : 0;

    let mappedMethod = 'QRIS';
    if (ord.transactionType === 'OVERTIME') {
      mappedMethod = ord.paymentMethod === 'CASH' ? 'OVERTIME_CASH' : 'OVERTIME_QRIS';
    } else if (ord.transactionType === 'FILTER_UPGRADE') {
      mappedMethod = ord.paymentMethod === 'CASH' ? 'FILTER_UPGRADE_CASH' : 'FILTER_UPGRADE_QRIS';
    } else if (ord.paymentMethod === 'CASH') {
      mappedMethod = 'CASH';
    } else if (ord.paymentMethod === 'COMPLIMENTARY') {
      mappedMethod = 'COMPLIMENTARY';
    } else if (ord.overtimeFeeStatus === 'WAIVED' && ord.transactionType === 'OVERTIME') {
      mappedMethod = 'OVERTIME_WAIVED';
    }

    unified.push({
      id: ord.orderId,
      fintarTransactionId: ord.fintarTransactionId || null,
      packageId: ord.transactionType === 'OVERTIME' ? 'OVERTIME' : ord.packageId,
      amount: mappedMethod === 'COMPLIMENTARY' ? 0 : Number(ord.amount || 0),
      paymentMethod: mappedMethod,
      status: isSucceeded ? 'PAID' : String(ord.status || 'pending').toUpperCase(),
      paidAt: toEpochMs(ord.paidAt) || toEpochMs(ord.createdAt),
      sessionId: ord.paidSessionId || ord.targetSessionId || null,
      operatorName: ord.operatorLabel || (isQris ? 'Otomatis (Fintar)' : 'Petugas'),
      actualDurationSeconds,
      overtimeSeconds,
      printStatus: ord.printStatus || (ord.sessionConsumed ? 'completed' : 'idle'),
      galleryStatus: gal ? gal.galleryStatus : 'none',
      mode: ord.mode || 'test',
      countsAsRevenue: isSucceeded && mappedMethod !== 'COMPLIMENTARY',
      notes: ord.externalId || null,
    });

    // If overtime was waived directly on this session order, add a separate zero-revenue audit record
    if (ord.overtimeFeeStatus === 'WAIVED' && ord.overtimeWaivedAt) {
      unified.push({
        id: `${ord.orderId}-waived`,
        packageId: 'OVERTIME',
        amount: 0,
        paymentMethod: 'OVERTIME_WAIVED',
        status: 'WAIVED',
        paidAt: toEpochMs(ord.overtimeWaivedAt),
        sessionId: ord.paidSessionId || null,
        operatorName: ord.overtimeWaivedBy || 'Petugas',
        actualDurationSeconds,
        overtimeSeconds,
        printStatus: ord.printStatus || 'idle',
        galleryStatus: gal ? gal.galleryStatus : 'none',
        mode: ord.mode || 'test',
        countsAsRevenue: false,
        notes: 'Pembebasan biaya overtime',
      });
    }
  }

  let filtered = unified;
  if (mode && mode !== 'all') {
    const m = mode.toLowerCase();
    filtered = filtered.filter((t) => String(t.mode || 'test').toLowerCase() === m);
  }
  if (method && method !== 'all') {
    const pm = method.toUpperCase();
    filtered = filtered.filter((t) => t.paymentMethod === pm);
  }
  if (dateFrom) {
    const ms = Date.parse(dateFrom);
    if (!Number.isNaN(ms)) {
      filtered = filtered.filter((t) => t.paidAt >= ms);
    }
  }
  if (dateTo) {
    const ms = Date.parse(dateTo);
    if (!Number.isNaN(ms)) {
      filtered = filtered.filter((t) => t.paidAt <= ms + 24 * 60 * 60 * 1000 - 1);
    }
  }

  filtered.sort((a, b) => b.paidAt - a.paidAt);
  return filtered;
}

async function detectLocalPrinters(defaultPrinterName = 'Epson_L3110') {
  try {
    const { stdout } = await execFileAsync('lpstat', ['-p'], { timeout: 3000 });
    const printers = [];
    for (const line of String(stdout || '').split('\n')) {
      const m = line.match(/^printer\s+(\S+)\s+(.+)$/i);
      if (m) {
        printers.push({
          name: m[1],
          status: m[2].trim(),
          online: !/disabled|offline|stopped/i.test(m[2]),
        });
      }
    }
    return { available: printers.length > 0, printers, activePrinter: defaultPrinterName };
  } catch {
    return {
      available: false,
      printers: [{ name: defaultPrinterName, status: 'Tidak terdeteksi (CUPS offline/sandbox)', online: false }],
      activePrinter: defaultPrinterName,
    };
  }
}

async function detectLocalCameraHardware() {
  const devices = [];
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('system_profiler', ['SPCameraDataType', '-json'], {
        timeout: 4000,
      });
      const parsed = JSON.parse(stdout || '{}');
      const cams = Array.isArray(parsed.SPCameraDataType) ? parsed.SPCameraDataType : [];
      for (const c of cams) {
        const name = c._name || 'Kamera macOS';
        devices.push({
          id: c.spcamera_unique_id || name,
          label: name,
          type: /canon|eos/i.test(name) ? 'canon_eos_m10' : 'webcam',
          supportsManualExposure: /canon|eos/i.test(name),
        });
      }
    } catch {
      // ignore if system_profiler unavailable
    }
  }
  return {
    detectedCount: devices.length,
    devices,
    canonBridgeSupported: false, // Honest: Canon EOS M10 tether requires gphoto2/EOS Utility
  };
}

function parseUrl(req) {
  return new URL(req.url || '/', 'http://127.0.0.1');
}

export function syncSettingsToProcessEnv(settings) {
  if (!settings || typeof settings !== 'object') return;
  if (typeof settings.basicPrice === 'number' && settings.basicPrice > 0) {
    process.env.BASIC_PRICE = String(settings.basicPrice);
  }
  if (typeof settings.premiumPrice === 'number' && settings.premiumPrice > 0) {
    process.env.PREMIUM_PRICE = String(settings.premiumPrice);
  }
  if (typeof settings.sessionDurationSeconds === 'number' && settings.sessionDurationSeconds > 0) {
    process.env.SESSION_DURATION_SECONDS = String(settings.sessionDurationSeconds);
  }
  if (typeof settings.overtimeFee === 'number' && settings.overtimeFee >= 0) {
    process.env.OVERTIME_FEE = String(settings.overtimeFee);
  }
  if (typeof settings.filterUpgradeFee === 'number' && settings.filterUpgradeFee >= 0) {
    process.env.FILTER_UPGRADE_FEE = String(settings.filterUpgradeFee);
  }
  if (typeof settings.redVignetteSeconds === 'number' && settings.redVignetteSeconds > 0) {
    process.env.OVERTIME_WARNING_SECONDS = String(settings.redVignetteSeconds);
  }
  if (typeof settings.overtimeToleranceSeconds === 'number' && settings.overtimeToleranceSeconds > 0) {
    process.env.OVERTIME_PAYMENT_THRESHOLD_SECONDS = String(settings.overtimeToleranceSeconds);
  }
  if (typeof settings.galleryRetentionDays === 'number' && settings.galleryRetentionDays >= 1) {
    process.env.GALLERY_RETENTION_DAYS = String(Math.floor(settings.galleryRetentionDays));
  }
  if (typeof settings.printCopies === 'number' && settings.printCopies >= 1) {
    process.env.BOOTH_PRINT_COPIES = String(Math.min(10, Math.floor(settings.printCopies)));
  }
  if (settings.printerConfig && typeof settings.printerConfig === 'object') {
    if (settings.printerConfig.printerName) {
      process.env.BOOTH_PRINTER_NAME = String(settings.printerConfig.printerName);
    }
    if (typeof settings.printerConfig.copies === 'number' && settings.printerConfig.copies >= 1) {
      process.env.BOOTH_PRINT_COPIES = String(Math.min(10, Math.floor(settings.printerConfig.copies)));
    }
    if (settings.printerConfig.paperSize) {
      process.env.BOOTH_PRINT_PAPER_SIZE = String(settings.printerConfig.paperSize);
    }
    if (settings.printerConfig.orientation) {
      process.env.BOOTH_PRINT_ORIENTATION = String(settings.printerConfig.orientation);
    }
  }
}

export async function hydrateSettingsEnvFromDb() {
  try {
    const settings = await getAllAppSettings();
    syncSettingsToProcessEnv(settings);
  } catch {
    // ignore startup hydration error
  }
}

export async function handleAdminApiRequest(req, res, options = {}) {
  const isolatedPublicMode = Boolean(options?.isolatedPublicMode);
  const allowCashRedemption = Boolean(options?.allowCashRedemption);
  const parsedUrl = parseUrl(req);
  const pathname = parsedUrl.pathname;
  const method = (req.method || 'GET').toUpperCase();
  const ipAddress = getClientIp(req);

  try {
    // 1. Customer endpoint: redeem 6-digit CASH code
    // In isolated public admin mode, payment/session state belongs to paymentPublicServer;
    // do not mint split-brain local sessions here.
    if (pathname === '/api/payments/cash/redeem' && method === 'POST') {
      if (isolatedPublicMode && !allowCashRedemption) {
        sendJson(res, 501, {
          error:
            'Penukaran kode CASH memerlukan sinkronisasi satu sumber dengan layanan payment/booth dan tidak dijalankan pada adminPublicServer terisolasi.',
        });
        return true;
      }
      const body = await readJsonBody(req, 64 * 1024);
      const result = await redeemCashCode({
        rawCode: body.code,
        expectedPackageId: body.packageId,
        targetSessionId: body.sessionId || null,
        previousOrderId: body.previousOrderId || null,
        ipAddress,
      });
      const headers = result.retryAfterSeconds
        ? { 'Retry-After': String(result.retryAfterSeconds) }
        : {};
      // CASH session proof is delivered only as an HttpOnly same-origin cookie.
      // It is intentionally never placed in URL, browser storage, or response JSON.
      if (result.ok && result.type === 'SESSION' && result.order?.orderId && result.unlockedSession?.paidSessionToken) {
        const proof = encodeURIComponent(`${result.order.orderId}.${result.unlockedSession.paidSessionToken}`);
        headers['Set-Cookie'] = `cekreklabs_paid_session=${proof}; Path=/api/payments/session/; HttpOnly; Secure; SameSite=Strict; Max-Age=1800`;
      }
      sendJson(res, result.statusCode || (result.ok ? 200 : 400), result, headers);
      return true;
    }

    // 2. Public read-only catalog & pricing sync for customer photobox
    if (pathname === '/api/catalog/sync' && method === 'GET') {
      const db = await getAdminDb();
      const settings = await getAllAppSettings();
      const customFrames = db
        .all('SELECT * FROM custom_frames WHERE is_active = 1 ORDER BY is_featured DESC, sort_order ASC, created_at DESC')
        .map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          publicUrl: r.public_url,
          width: Number(r.width),
          height: Number(r.height),
          printSizePreset: r.print_size_preset,
          dpi: Number(r.dpi),
          slots: JSON.parse(r.slots_json || '[]'),
          sortOrder: Number(r.sort_order),
          isFeatured: Boolean(r.is_featured),
          version: Number(r.version),
        }));
      const filterOverrides = db
        .all('SELECT * FROM filter_overrides ORDER BY is_featured DESC, featured_order ASC, sort_order ASC')
        .map((r) => ({
          filterId: r.filter_id,
          name: r.name,
          category: r.category,
          defaultIntensity: Number(r.default_intensity),
          sortOrder: Number(r.sort_order),
          isActive: Boolean(r.is_active),
          isFeatured: Boolean(r.is_featured),
          featuredOrder: Number(r.featured_order || 0),
          lutUrl: r.lut_path || null,
          isCustom: Boolean(r.is_custom),
        }));
      const customStickers = db
        .all('SELECT * FROM custom_stickers WHERE is_active = 1 ORDER BY sort_order ASC, created_at DESC')
        .map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          publicUrl: r.public_url,
          defaultScale: Number(r.default_scale),
          sortOrder: Number(r.sort_order),
        }));
      const customIdols = db
        .all('SELECT * FROM custom_idols WHERE is_active = 1 ORDER BY sort_order ASC, created_at DESC')
        .map((r) => ({
          id: r.id,
          name: r.name,
          groupName: r.group_name,
          publicUrl: r.public_url,
          defaultScale: Number(r.default_scale),
          defaultX: Number(r.default_x),
          defaultY: Number(r.default_y),
          sortOrder: Number(r.sort_order),
        }));

      sendJson(res, 200, {
        version: Date.now(),
        publicSettings: {
          businessName: settings.businessName,
          logoUrl: settings.logoUrl,
          basicPrice: settings.basicPrice,
          premiumPrice: settings.premiumPrice,
          sessionDurationSeconds: settings.sessionDurationSeconds,
          cameraCountdownSeconds: settings.cameraCountdownSeconds,
          overtimeToleranceSeconds: settings.overtimeToleranceSeconds,
          redVignetteSeconds: settings.redVignetteSeconds,
          overtimeFee: settings.overtimeFee,
          filterUpgradeFee: settings.filterUpgradeFee,
          cashCodeExpiryMinutes: settings.cashCodeExpiryMinutes,
          galleryRetentionDays: settings.galleryRetentionDays,
          printCopies: settings.printCopies,
          qrisEnabled: settings.qrisEnabled,
          cashEnabled: settings.cashEnabled,
          maintenanceMode: settings.maintenanceMode,
          cameraMirrorEnabled: Boolean(settings.cameraConfig?.mirrorPreview),
          cameraResolution: settings.cameraConfig?.resolution || '1280x720',
          cameraTargetFps: Number(settings.cameraConfig?.targetFps || 30),
        },
        customFrames,
        filterOverrides,
        customStickers,
        customIdols,
      });
      return true;
    }

    // 3. Static serving for validated admin uploads (PNG/WebP/LUT only)
    const uploadMatch = pathname.match(/^\/api\/admin\/uploads\/([a-z]+)\/([a-zA-Z0-9._-]+)$/);
    if (uploadMatch && method === 'GET') {
      const [, category, filename] = uploadMatch;
      if (!ALLOWED_UPLOAD_CATEGORIES.has(category)) {
        sendJson(res, 404, { error: 'Not found' });
        return true;
      }
      const uploadsRoot = getAdminUploadsRoot();
      const targetPath = path.resolve(uploadsRoot, category, filename);
      if (!targetPath.startsWith(path.resolve(uploadsRoot, category) + path.sep)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return true;
      }
      if (!fs.existsSync(targetPath)) {
        sendJson(res, 404, { error: 'Asset not found' });
        return true;
      }
      const ext = path.extname(filename).toLowerCase();
      const contentType =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.cube'
              ? 'text/plain; charset=utf-8'
              : 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      });
      fs.createReadStream(targetPath).pipe(res);
      return true;
    }

    // Only handle `/api/admin/*` from here on
    if (!pathname.startsWith('/api/admin/')) {
      return false;
    }

    // 4. Unauthenticated Admin Auth endpoints
    if (pathname === '/api/admin/auth/bootstrap-status' && method === 'GET') {
      const total = await countAdminUsers();
      sendJson(res, 200, { hasAdminUsers: total > 0 });
      return true;
    }

    if (pathname === '/api/admin/auth/login' && method === 'POST') {
      const body = await readJsonBody(req, 32 * 1024);
      const result = await authenticateAdminLogin(req, body.username, body.password);
      if (!result.ok) {
        const headers = result.retryAfterSeconds
          ? { 'Retry-After': String(result.retryAfterSeconds) }
          : {};
        sendJson(res, result.statusCode, { error: result.error }, headers);
        return true;
      }
      sendJson(
        res,
        200,
        { ok: true, user: result.user },
        { 'Set-Cookie': result.cookieHeader },
      );
      return true;
    }

    if (pathname === '/api/admin/auth/logout' && method === 'POST') {
      const clearCookie = await logoutAdminSession(req);
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
      return true;
    }

    // 5. Require authenticated Admin session for all remaining `/api/admin/*` routes
    const admin = await getAuthenticatedAdminFromRequest(req);
    if (!admin) {
      sendJson(res, 401, { error: 'Autentikasi admin diperlukan. Silakan login terlebih dahulu.' });
      return true;
    }

    if (pathname === '/api/admin/auth/me' && method === 'GET') {
      sendJson(res, 200, { user: admin });
      return true;
    }

    // 6. Overview Analytics & Real-Time System Status
    if (pathname === '/api/admin/overview' && method === 'GET') {
      const dateFrom = parsedUrl.searchParams.get('from') || '';
      const dateTo = parsedUrl.searchParams.get('to') || '';
      const mode = parsedUrl.searchParams.get('mode') || 'all';

      const transactions = await buildUnifiedTransactionsList({
        mode,
        dateFrom,
        dateTo,
        isolatedPublicMode,
      });
      const activeCodes = await listCashCodes({ status: 'ACTIVE' });
      const orders = isolatedPublicMode
        ? getAdminPaymentOrdersSnapshot()
        : (await loadLocalPaymentService()).getAllPaymentOrdersSnapshot();
      const galleries = listAllGalleriesMetadata();
      const settings = await getAllAppSettings();
      const printerStatus = isolatedPublicMode
        ? { available: false, printers: [], activePrinter: null }
        : await detectLocalPrinters(settings.printerConfig?.printerName);
      const cameraStatus = isolatedPublicMode
        ? { detectedCount: 0, devices: [], canonBridgeSupported: false }
        : await detectLocalCameraHardware();

      const now = Date.now();
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const todayMs = startOfToday.getTime();

      let totalRevenue = 0;
      let todayRevenue = 0;
      let qrisRevenue = 0;
      let cashRevenue = 0;
      let overtimeRevenue = 0;
      let filterUpgradeRevenue = 0;
      let filterUpgradeCount = 0;
      let totalCustomers = 0;
      let basicCount = 0;
      let premiumCount = 0;
      let freeCount = 0;
      let overtimeCount = 0;
      let overtimeWaivedCount = 0;

      const dailyMap = new Map();
      const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));

      for (const tx of transactions) {
        const isPaid = tx.status === 'PAID' || tx.status === 'CASH_RECEIVED';
        if (isPaid && tx.countsAsRevenue) {
          totalRevenue += tx.amount;
          if (tx.paidAt >= todayMs) todayRevenue += tx.amount;
          if (tx.paymentMethod === 'QRIS') qrisRevenue += tx.amount;
          if (tx.paymentMethod === 'CASH') cashRevenue += tx.amount;
          if (tx.paymentMethod === 'OVERTIME_QRIS' || tx.paymentMethod === 'OVERTIME_CASH') {
            overtimeRevenue += tx.amount;
            overtimeCount += 1;
          }
          if (
            tx.paymentMethod === 'FILTER_UPGRADE_QRIS' ||
            tx.paymentMethod === 'FILTER_UPGRADE_CASH'
          ) {
            filterUpgradeRevenue += tx.amount;
            filterUpgradeCount += 1;
          }
          const d = new Date(tx.paidAt);
          if (tx.paidAt > 0 && !Number.isNaN(d.getTime())) {
            const dayKey = d.toISOString().slice(0, 10);
            dailyMap.set(dayKey, (dailyMap.get(dayKey) || 0) + tx.amount);
          }
        }
        if (tx.paymentMethod === 'OVERTIME_WAIVED') {
          overtimeWaivedCount += 1;
        }
        if (
          isPaid &&
          tx.paymentMethod !== 'OVERTIME_QRIS' &&
          tx.paymentMethod !== 'OVERTIME_CASH' &&
          tx.paymentMethod !== 'OVERTIME_WAIVED' &&
          tx.paymentMethod !== 'FILTER_UPGRADE_QRIS' &&
          tx.paymentMethod !== 'FILTER_UPGRADE_CASH'
        ) {
          totalCustomers += 1;
          if (tx.paymentMethod === 'COMPLIMENTARY') freeCount += 1;
          else if (tx.packageId === 'PREMIUM') premiumCount += 1;
          else basicCount += 1;
          if (tx.paidAt > 0) {
            const hr = new Date(tx.paidAt).getHours();
            if (hourlyBuckets[hr]) hourlyBuckets[hr].count += 1;
          }
        }
      }

      const activeSessions = orders
        .filter((o) => o.paidSessionId && !o.sessionConsumed)
        .map((o) => ({
          sessionId: o.paidSessionId,
          orderId: o.orderId,
          packageId: o.packageId,
          paymentMethod: o.paymentMethod || 'QRIS',
          sessionStartedAt: o.sessionStartedAt,
          sessionExpiresAt: o.sessionExpiresAt,
          remainingSeconds: o.sessionExpiresAt
            ? Math.round((o.sessionExpiresAt - now) / 1000)
            : 0,
          overtimeFeeStatus: o.overtimeFeeStatus || 'NONE',
          printStatus: o.printStatus || 'idle',
        }));

      const dailyRevenueSeries = Array.from(dailyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-14)
        .map(([date, revenue]) => ({ date, revenue }));

      sendJson(res, 200, {
        stats: {
          totalRevenue,
          todayRevenue,
          qrisRevenue,
          cashRevenue,
          overtimeRevenue,
          filterUpgradeRevenue,
          filterUpgradeCount,
          totalCustomers,
          basicCount,
          premiumCount,
          freeCount,
          activeCashCodesCount: activeCodes.length,
          activeSessionsCount: activeSessions.length,
          overtimeCount,
          overtimeWaivedCount,
        },
        charts: {
          dailyRevenue: dailyRevenueSeries,
          hourlyCustomers: hourlyBuckets,
          packageComparison: [
            { label: 'Tanpa Filter (Basic)', value: basicCount },
            { label: 'Dengan Filter (Premium)', value: premiumCount },
            { label: 'Sesi Gratis', value: freeCount },
          ],
          paymentMethodComparison: [
            { label: 'QRIS Fintar', value: qrisRevenue },
            { label: 'Tunai (CASH)', value: cashRevenue },
            { label: 'Upgrade Filter', value: filterUpgradeRevenue },
            { label: 'Overtime', value: overtimeRevenue },
          ],
          overtimeStats: [
            { label: 'Overtime Dibayar', value: overtimeCount },
            { label: 'Overtime Dibebaskan', value: overtimeWaivedCount },
          ],
        },
        systemStatus: {
          paymentMode: (process.env.FINTAR_MODE || 'test').trim().toLowerCase(),
          qrisEnabled: settings.qrisEnabled,
          cashEnabled: settings.cashEnabled,
          cameraOnline: isolatedPublicMode ? null : cameraStatus.detectedCount > 0,
          cameraCount: isolatedPublicMode ? null : cameraStatus.detectedCount,
          printerOnline: isolatedPublicMode ? null : printerStatus.printers.some((p) => p.online),
          printerName: isolatedPublicMode ? null : printerStatus.activePrinter,
          boothConnected: !isolatedPublicMode,
          dataSource: isolatedPublicMode ? 'admin-sqlite-payment-snapshot' : 'booth-local-unified',
          galleriesTotal: galleries.length,
          galleriesReady: galleries.filter((g) => g.uploadStatus === 'ready').length,
        },
        activeSessions,
      });
      return true;
    }

    // 7. CASH Code Management
    if (pathname === '/api/admin/cash-codes' && method === 'GET') {
      const codes = await listCashCodes({
        status: parsedUrl.searchParams.get('status') || '',
        packageId: parsedUrl.searchParams.get('packageId') || '',
        createdBy: parsedUrl.searchParams.get('createdBy') || '',
        dateFrom: parsedUrl.searchParams.get('from') || '',
        dateTo: parsedUrl.searchParams.get('to') || '',
      });
      sendJson(res, 200, { codes });
      return true;
    }

    if (pathname === '/api/admin/cash-codes' && method === 'POST') {
      const body = await readJsonBody(req, 32 * 1024);
      const created = await createCashPaymentCode({
        packageId: body.packageId,
        targetSessionId: body.targetSessionId || null,
        reason: body.reason || null,
        actor: admin,
        ipAddress,
      });
      sendJson(res, 201, { ok: true, codeRecord: created });
      return true;
    }

    const cancelCodeMatch = pathname.match(/^\/api\/admin\/cash-codes\/([a-zA-Z0-9_-]+)\/cancel$/);
    if (cancelCodeMatch && method === 'POST') {
      const updated = await cancelCashCode({
        codeId: cancelCodeMatch[1],
        actor: admin,
        ipAddress,
      });
      sendJson(res, 200, { ok: true, codeRecord: updated });
      return true;
    }

    const replaceCodeMatch = pathname.match(/^\/api\/admin\/cash-codes\/([a-zA-Z0-9_-]+)\/replace$/);
    if (replaceCodeMatch && method === 'POST') {
      const replaced = await replaceExpiredCashCode({
        codeId: replaceCodeMatch[1],
        actor: admin,
        ipAddress,
      });
      sendJson(res, 201, { ok: true, codeRecord: replaced });
      return true;
    }

    // 8. Transactions & CSV/XLSX Export
    if (pathname === '/api/admin/transactions' && method === 'GET') {
      const transactions = await buildUnifiedTransactionsList({
        mode: parsedUrl.searchParams.get('mode') || 'all',
        method: parsedUrl.searchParams.get('method') || 'all',
        dateFrom: parsedUrl.searchParams.get('from') || '',
        dateTo: parsedUrl.searchParams.get('to') || '',
        isolatedPublicMode,
      });
      sendJson(res, 200, {
        transactions,
        dataSource: isolatedPublicMode ? 'admin-sqlite-payment-snapshot' : 'booth-local-unified',
      });
      return true;
    }

    if (pathname === '/api/admin/transactions/export' && method === 'GET') {
      const format = (parsedUrl.searchParams.get('format') || 'csv').toLowerCase();
      const transactions = await buildUnifiedTransactionsList({
        mode: parsedUrl.searchParams.get('mode') || 'all',
        method: parsedUrl.searchParams.get('method') || 'all',
        dateFrom: parsedUrl.searchParams.get('from') || '',
        dateTo: parsedUrl.searchParams.get('to') || '',
        isolatedPublicMode,
      });

      const headers = [
        'ID Transaksi',
        'Paket',
        'Nominal (IDR)',
        'Metode Pembayaran',
        'Status',
        'Waktu Pembayaran',
        'ID Sesi',
        'Petugas',
        'Durasi Aktual (detik)',
        'Overtime (detik)',
        'Status Cetak',
        'Status Galeri',
        'Mode',
      ];
      const rows = transactions.map((t) => [
        t.id,
        t.packageId,
        t.amount,
        t.paymentMethod,
        t.status,
        t.paidAt > 0 && !Number.isNaN(new Date(t.paidAt).getTime())
          ? new Date(t.paidAt).toISOString()
          : '',
        t.sessionId || '',
        t.operatorName || '',
        t.actualDurationSeconds ?? '',
        t.overtimeSeconds ?? 0,
        t.printStatus || '',
        t.galleryStatus || '',
        t.mode || '',
      ]);

      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'xlsx') {
        const xlsxBuf = buildXlsxBuffer(headers, rows, 'Laporan CekrekLabs');
        res.writeHead(200, {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="cekreklabs-transaksi-${stamp}.xlsx"`,
          'Content-Length': String(xlsxBuf.length),
          'Cache-Control': 'no-store',
        });
        res.end(xlsxBuf);
        return true;
      }

      const csvLines = [headers, ...rows]
        .map((r) => r.map(escapeCsvCell).join(','))
        .join('\r\n');
      const csvBuf = Buffer.from('\uFEFF' + csvLines, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="cekreklabs-transaksi-${stamp}.csv"`,
        'Content-Length': String(csvBuf.length),
        'Cache-Control': 'no-store',
      });
      res.end(csvBuf);
      return true;
    }

    // 9. Active Session Management
    if (pathname === '/api/admin/sessions/active' && method === 'GET') {
      const now = Date.now();
      // Snapshot visibility is read-only; mutations below remain disabled.
      const orders = isolatedPublicMode
        ? getAdminPaymentOrdersSnapshot()
        : (await loadLocalPaymentService()).getAllPaymentOrdersSnapshot();
      const galleries = listAllGalleriesMetadata();
      const galleryBySession = new Map(galleries.map((g) => [g.sessionId, g]));
      const sessions = orders
        .filter((o) => o.paidSessionId && !o.sessionConsumed)
        .map((o) => {
          const gal = galleryBySession.get(o.paidSessionId);
          return {
            sessionId: o.paidSessionId,
            orderId: o.orderId,
            packageId: o.packageId,
            paymentMethod: o.paymentMethod || 'QRIS',
            amount: Number(o.amount || 0),
            sessionStartedAt: o.sessionStartedAt,
            sessionExpiresAt: o.sessionExpiresAt,
            remainingSeconds: o.sessionExpiresAt
              ? Math.round((o.sessionExpiresAt - now) / 1000)
              : 0,
            usedSeconds: o.sessionStartedAt
              ? Math.max(0, Math.round((now - o.sessionStartedAt) / 1000))
              : 0,
            overtimeFeeStatus: o.overtimeFeeStatus || 'NONE',
            printStatus: o.printStatus || 'idle',
            galleryStatus: gal ? gal.uploadStatus : 'pending',
          };
        });
      sendJson(res, 200, { sessions, readOnly: isolatedPublicMode });
      return true;
    }

    const sessionActionMatch = pathname.match(
      /^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)\/(extend|waive-overtime|end)$/,
    );
    if (sessionActionMatch && method === 'POST') {
      if (isolatedPublicMode) {
        sendJson(res, 501, {
          error:
            'Aksi sesi aktif (extend/waive-overtime/end) memerlukan koneksi ke state payment/booth tunggal dan dinonaktifkan pada adminPublicServer terisolasi.',
        });
        return true;
      }
      const [, sessionId, action] = sessionActionMatch;
      const body = await readJsonBody(req, 16 * 1024);
      const {
        extendActiveSessionTimer,
        waiveOvertimeForSession,
        endActiveSessionManually,
      } = await loadLocalPaymentService();
      if (action === 'extend') {
        const extraSeconds = Math.max(60, Math.min(3600, Number(body.extraSeconds || 300)));
        extendActiveSessionTimer(sessionId, extraSeconds, admin.displayName || admin.username);
        await writeAdminAuditLog({
          actorUserId: admin.id,
          actorUsername: admin.username,
          actorRole: admin.role,
          action: 'SESSION_EXTENDED',
          targetType: 'booth_session',
          targetId: sessionId,
          details: { extraSeconds },
          ipAddress,
        });
      } else if (action === 'waive-overtime') {
        waiveOvertimeForSession(sessionId, admin.displayName || admin.username);
        await writeAdminAuditLog({
          actorUserId: admin.id,
          actorUsername: admin.username,
          actorRole: admin.role,
          action: 'SESSION_OVERTIME_WAIVED',
          targetType: 'booth_session',
          targetId: sessionId,
          ipAddress,
        });
      } else if (action === 'end') {
        endActiveSessionManually(sessionId, admin.displayName || admin.username);
        await writeAdminAuditLog({
          actorUserId: admin.id,
          actorUsername: admin.username,
          actorRole: admin.role,
          action: 'SESSION_ENDED_MANUALLY',
          targetType: 'booth_session',
          targetId: sessionId,
          ipAddress,
        });
      }
      sendJson(res, 200, { ok: true });
      return true;
    }

    // 10. Frame Management (SUPER_ADMIN for write)
    if (pathname === '/api/admin/frames' && method === 'GET') {
      const db = await getAdminDb();
      const rows = db.all('SELECT * FROM custom_frames ORDER BY sort_order ASC, created_at DESC');
      const frames = rows.map((r) => ({
        id: r.id,
        sourceKey: r.id.startsWith('builtin-frame-') ? `builtin:${r.id}` : `custom:${r.id}`,
        origin: r.id.startsWith('builtin-frame-') ? 'managed' : 'custom',
        name: r.name,
        category: r.category,
        publicUrl: r.public_url,
        width: Number(r.width),
        height: Number(r.height),
        printSizePreset: r.print_size_preset,
        dpi: Number(r.dpi),
        slots: JSON.parse(r.slots_json || '[]'),
        sortOrder: Number(r.sort_order),
        isActive: Boolean(r.is_active),
        isFeatured: Boolean(r.is_featured),
        version: Number(r.version),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }));
      sendJson(res, 200, { frames });
      return true;
    }

    if (pathname === '/api/admin/frames' && method === 'POST') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengelola bingkai.' });
        return true;
      }
      const body = await readJsonBody(req, 25 * 1024 * 1024);
      const uploaded = saveValidatedImageUpload({
        category: 'frames',
        dataUrl: body.imageDataUrl,
        originalName: body.filename || body.name || 'frame.png',
        requirePngOnly: true,
      });
      const db = await getAdminDb();
      const now = Date.now();
      const id = `frm-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const name = String(body.name || 'Bingkai Baru').trim().slice(0, 80);
      const category = String(body.category || 'Custom').trim().slice(0, 48);
      const preset = ['2x6', '4x6', 'custom'].includes(body.printSizePreset)
        ? body.printSizePreset
        : '4x6';
      const dpi = Math.max(72, Math.min(600, Number(body.dpi || 300)));
      const slots = Array.isArray(body.slots)
        ? body.slots
        : [
            { id: 'slot-1', order: 1, x: 0.08, y: 0.06, width: 0.84, height: 0.25, rotation: 0, cropMode: 'cover', maskShape: 'rect', layer: 'under' },
            { id: 'slot-2', order: 2, x: 0.08, y: 0.35, width: 0.84, height: 0.25, rotation: 0, cropMode: 'cover', maskShape: 'rect', layer: 'under' },
            { id: 'slot-3', order: 3, x: 0.08, y: 0.64, width: 0.84, height: 0.25, rotation: 0, cropMode: 'cover', maskShape: 'rect', layer: 'under' },
          ];
      const sortOrder = Number(body.sortOrder || 0);
      const isActive = body.isActive !== false ? 1 : 0;
      const isFeatured = body.isFeatured ? 1 : 0;

      db.withAtomicTransaction(() => {
        db.run(
          `INSERT INTO custom_frames
           (id, name, category, file_path, public_url, width, height, print_size_preset, dpi, slots_json, sort_order, is_active, is_featured, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [
            id,
            name,
            category,
            uploaded.filePath,
            uploaded.publicUrl,
            uploaded.width || Number(body.width || 1200),
            uploaded.height || Number(body.height || 1800),
            preset,
            dpi,
            JSON.stringify(slots),
            sortOrder,
            isActive,
            isFeatured,
            now,
            now,
          ],
        );
      });

      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'FRAME_CREATED',
        targetType: 'frame',
        targetId: id,
        details: { name, category, slotCount: slots.length, preset, dpi },
        ipAddress,
      });

      sendJson(res, 201, {
        ok: true,
        frame: {
          id,
          name,
          category,
          publicUrl: uploaded.publicUrl,
          width: uploaded.width || Number(body.width || 1200),
          height: uploaded.height || Number(body.height || 1800),
          printSizePreset: preset,
          dpi,
          slots,
          sortOrder,
          isActive: Boolean(isActive),
          isFeatured: Boolean(isFeatured),
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      });
      return true;
    }

    const frameItemMatch = pathname.match(/^\/api\/admin\/frames\/([a-zA-Z0-9_-]+)$/);
    if (frameItemMatch && (method === 'PUT' || method === 'DELETE')) {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengubah atau menghapus bingkai.' });
        return true;
      }
      const frameId = frameItemMatch[1];
      const db = await getAdminDb();
      const existing = db.get('SELECT * FROM custom_frames WHERE id = ?', [frameId]);
      if (!existing) {
        sendJson(res, 404, { error: 'Bingkai tidak ditemukan.' });
        return true;
      }

      if (method === 'DELETE') {
        db.withAtomicTransaction(() => {
          db.run('DELETE FROM custom_frames WHERE id = ?', [frameId]);
        });
        if (existing.file_path && fs.existsSync(existing.file_path)) {
          try {
            fs.rmSync(existing.file_path, { force: true });
          } catch {
            // ignore
          }
        }
        await writeAdminAuditLog({
          actorUserId: admin.id,
          actorUsername: admin.username,
          actorRole: admin.role,
          action: 'FRAME_DELETED',
          targetType: 'frame',
          targetId: frameId,
          details: { name: existing.name },
          ipAddress,
        });
        sendJson(res, 200, { ok: true });
        return true;
      }

      const body = await readJsonBody(req, 5 * 1024 * 1024);
      const now = Date.now();
      const nextName = body.name ? String(body.name).trim().slice(0, 80) : existing.name;
      const nextCategory = body.category ? String(body.category).trim().slice(0, 48) : existing.category;
      const nextPreset = ['2x6', '4x6', 'custom'].includes(body.printSizePreset)
        ? body.printSizePreset
        : existing.print_size_preset;
      const nextDpi = body.dpi ? Math.max(72, Math.min(600, Number(body.dpi))) : existing.dpi;
      const nextSlotsJson = Array.isArray(body.slots) ? JSON.stringify(body.slots) : existing.slots_json;
      const nextSort = typeof body.sortOrder === 'number' ? body.sortOrder : existing.sort_order;
      const nextActive = typeof body.isActive === 'boolean' ? (body.isActive ? 1 : 0) : existing.is_active;
      const nextFeatured =
        typeof body.isFeatured === 'boolean' ? (body.isFeatured ? 1 : 0) : existing.is_featured;
      const nextVersion = Number(existing.version || 1) + 1;

      db.withAtomicTransaction(() => {
        db.run(
          `UPDATE custom_frames
           SET name = ?, category = ?, print_size_preset = ?, dpi = ?, slots_json = ?,
               sort_order = ?, is_active = ?, is_featured = ?, version = ?, updated_at = ?
           WHERE id = ?`,
          [
            nextName,
            nextCategory,
            nextPreset,
            nextDpi,
            nextSlotsJson,
            nextSort,
            nextActive,
            nextFeatured,
            nextVersion,
            now,
            frameId,
          ],
        );
      });

      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'FRAME_UPDATED',
        targetType: 'frame',
        targetId: frameId,
        details: { name: nextName, category: nextCategory, isActive: Boolean(nextActive), version: nextVersion },
        ipAddress,
      });

      sendJson(res, 200, { ok: true, version: nextVersion });
      return true;
    }

    // 11. Filter Management (overrides for 74 built-in + custom/LUT)
    if (pathname === '/api/admin/filters' && method === 'GET') {
      const db = await getAdminDb();
      const rows = db.all('SELECT * FROM filter_overrides ORDER BY is_featured DESC, featured_order ASC, sort_order ASC');
      sendJson(res, 200, {
        overrides: rows.map((r) => ({
          filterId: r.filter_id,
          name: r.name,
          category: r.category,
          defaultIntensity: Number(r.default_intensity),
          sortOrder: Number(r.sort_order),
          isActive: Boolean(r.is_active),
          isFeatured: Boolean(r.is_featured),
          featuredOrder: Number(r.featured_order || 0),
          lutUrl: r.lut_path || null,
          isCustom: Boolean(r.is_custom),
          updatedAt: Number(r.updated_at),
        })),
      });
      return true;
    }

    if (pathname === '/api/admin/filters' && method === 'POST') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengelola filter.' });
        return true;
      }
      const body = await readJsonBody(req, 6 * 1024 * 1024);
      const filterId = String(body.filterId || `custom-${Date.now().toString(36)}`).trim().slice(0, 64);
      const name = String(body.name || filterId).trim().slice(0, 64);
      const category = String(body.category || 'Custom').trim().slice(0, 48);
      const defaultIntensity = Math.max(0, Math.min(1, Number(body.defaultIntensity ?? 1)));
      const sortOrder = Number(body.sortOrder ?? 0);
      const isActive = body.isActive !== false ? 1 : 0;
      const isFeatured = body.isFeatured ? 1 : 0;
      const featuredOrder = Number(body.featuredOrder ?? 0);
      const isCustom = body.isCustom ? 1 : 0;
      let lutPublicUrl = body.lutUrl || null;
      if (body.lutContent) {
        const savedLut = saveValidatedLutUpload({
          contentText: body.lutContent,
          originalName: body.lutFilename || `${filterId}.cube`,
        });
        lutPublicUrl = savedLut.publicUrl;
      }

      const db = await getAdminDb();
      const now = Date.now();
      db.withAtomicTransaction(() => {
        db.run(
          `INSERT INTO filter_overrides (filter_id, name, category, default_intensity, sort_order, is_active, is_featured, featured_order, lut_path, is_custom, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(filter_id) DO UPDATE SET
             name = excluded.name,
             category = excluded.category,
             default_intensity = excluded.default_intensity,
             sort_order = excluded.sort_order,
             is_active = excluded.is_active,
             is_featured = excluded.is_featured,
             featured_order = excluded.featured_order,
             lut_path = COALESCE(excluded.lut_path, filter_overrides.lut_path),
             updated_at = excluded.updated_at`,
          [filterId, name, category, defaultIntensity, sortOrder, isActive, isFeatured, featuredOrder, lutPublicUrl, isCustom, now],
        );
      });

      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'FILTER_UPSERTED',
        targetType: 'filter',
        targetId: filterId,
        details: { name, category, defaultIntensity, isActive: Boolean(isActive), hasLut: Boolean(lutPublicUrl) },
        ipAddress,
      });

      sendJson(res, 200, { ok: true, filterId, lutUrl: lutPublicUrl });
      return true;
    }

    // 12. Sticker Management
    if (pathname === '/api/admin/stickers' && method === 'GET') {
      const db = await getAdminDb();
      const rows = db.all('SELECT * FROM custom_stickers ORDER BY sort_order ASC, created_at DESC');
      const stickers = rows.map((r) => ({
        id: r.id,
        sourceKey: r.id.startsWith('builtin-sticker-') ? `builtin:${r.id}` : `custom:${r.id}`,
        origin: r.id.startsWith('builtin-sticker-') ? 'managed' : 'custom',
        name: r.name,
        category: r.category,
        publicUrl: r.public_url,
        defaultScale: Number(r.default_scale),
        sortOrder: Number(r.sort_order),
        isActive: Boolean(r.is_active),
        createdAt: Number(r.created_at),
      }));
      sendJson(res, 200, { stickers });
      return true;
    }

    if (pathname === '/api/admin/stickers' && method === 'POST') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengelola stiker.' });
        return true;
      }
      const body = await readJsonBody(req, 15 * 1024 * 1024);
      const uploaded = saveValidatedImageUpload({
        category: 'stickers',
        dataUrl: body.imageDataUrl,
        originalName: body.filename || body.name || 'sticker.png',
        requirePngOnly: false,
      });
      const db = await getAdminDb();
      const now = Date.now();
      const id = `stk-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const name = String(body.name || 'Stiker Baru').trim().slice(0, 64);
      const category = String(body.category || 'Umum').trim().slice(0, 48);
      const defaultScale = Math.max(0.05, Math.min(1, Number(body.defaultScale || 0.22)));
      const sortOrder = Number(body.sortOrder || 0);

      db.withAtomicTransaction(() => {
        db.run(
          `INSERT INTO custom_stickers (id, name, category, file_path, public_url, default_scale, sort_order, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [id, name, category, uploaded.filePath, uploaded.publicUrl, defaultScale, sortOrder, now, now],
        );
      });

      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'STICKER_CREATED',
        targetType: 'sticker',
        targetId: id,
        details: { name, category },
        ipAddress,
      });

      sendJson(res, 201, {
        ok: true,
        sticker: { id, name, category, publicUrl: uploaded.publicUrl, defaultScale, sortOrder, isActive: true, createdAt: now },
      });
      return true;
    }

    const stickerItemMatch = pathname.match(/^\/api\/admin\/stickers\/([a-zA-Z0-9_-]+)$/);
    if (stickerItemMatch && (method === 'PUT' || method === 'DELETE')) {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengubah atau menghapus stiker.' });
        return true;
      }
      const id = stickerItemMatch[1];
      const db = await getAdminDb();
      const existing = db.get('SELECT * FROM custom_stickers WHERE id = ?', [id]);
      if (!existing) {
        sendJson(res, 404, { error: 'Stiker tidak ditemukan.' });
        return true;
      }
      if (method === 'DELETE') {
        db.withAtomicTransaction(() => db.run('DELETE FROM custom_stickers WHERE id = ?', [id]));
        if (existing.file_path && fs.existsSync(existing.file_path)) {
          try {
            fs.rmSync(existing.file_path, { force: true });
          } catch {
            // ignore
          }
        }
        sendJson(res, 200, { ok: true });
        return true;
      }
      const body = await readJsonBody(req, 64 * 1024);
      db.withAtomicTransaction(() => {
        db.run(
          `UPDATE custom_stickers SET name = ?, category = ?, default_scale = ?, sort_order = ?, is_active = ?, updated_at = ? WHERE id = ?`,
          [
            body.name ? String(body.name).trim().slice(0, 64) : existing.name,
            body.category ? String(body.category).trim().slice(0, 48) : existing.category,
            typeof body.defaultScale === 'number' ? body.defaultScale : existing.default_scale,
            typeof body.sortOrder === 'number' ? body.sortOrder : existing.sort_order,
            typeof body.isActive === 'boolean' ? (body.isActive ? 1 : 0) : existing.is_active,
            Date.now(),
            id,
          ],
        );
      });
      sendJson(res, 200, { ok: true });
      return true;
    }

    // 13. Idol Management
    if (pathname === '/api/admin/idols' && method === 'GET') {
      const db = await getAdminDb();
      const rows = db.all('SELECT * FROM custom_idols ORDER BY sort_order ASC, created_at DESC');
      const idols = rows.map((r) => ({
        id: r.id,
        sourceKey: r.id.startsWith('builtin-idol-') ? `builtin:${r.id}` : `custom:${r.id}`,
        origin: r.id.startsWith('builtin-idol-') ? 'managed' : 'custom',
        name: r.name,
        groupName: r.group_name,
        publicUrl: r.public_url,
        defaultScale: Number(r.default_scale),
        defaultX: Number(r.default_x),
        defaultY: Number(r.default_y),
        sortOrder: Number(r.sort_order),
        isActive: Boolean(r.is_active),
        createdAt: Number(r.created_at),
      }));
      sendJson(res, 200, { idols });
      return true;
    }

    if (pathname === '/api/admin/idols' && method === 'POST') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengelola idol.' });
        return true;
      }
      const body = await readJsonBody(req, 15 * 1024 * 1024);
      const uploaded = saveValidatedImageUpload({
        category: 'idols',
        dataUrl: body.imageDataUrl,
        originalName: body.filename || body.name || 'idol.png',
        requirePngOnly: true,
      });
      const db = await getAdminDb();
      const now = Date.now();
      const id = `idl-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const name = String(body.name || 'Idol Baru').trim().slice(0, 64);
      const groupName = String(body.groupName || 'K-Pop').trim().slice(0, 48);
      const defaultScale = Math.max(0.2, Math.min(1.5, Number(body.defaultScale ?? 0.72)));
      const defaultX = Math.max(0, Math.min(1, Number(body.defaultX ?? 0.5)));
      const defaultY = Math.max(0, Math.min(1, Number(body.defaultY ?? 0.55)));
      const sortOrder = Number(body.sortOrder || 0);

      db.withAtomicTransaction(() => {
        db.run(
          `INSERT INTO custom_idols (id, name, group_name, file_path, public_url, default_scale, default_x, default_y, sort_order, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [id, name, groupName, uploaded.filePath, uploaded.publicUrl, defaultScale, defaultX, defaultY, sortOrder, now, now],
        );
      });

      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'IDOL_CREATED',
        targetType: 'idol',
        targetId: id,
        details: { name, groupName },
        ipAddress,
      });

      sendJson(res, 201, {
        ok: true,
        idol: { id, name, groupName, publicUrl: uploaded.publicUrl, defaultScale, defaultX, defaultY, sortOrder, isActive: true, createdAt: now },
      });
      return true;
    }

    const idolItemMatch = pathname.match(/^\/api\/admin\/idols\/([a-zA-Z0-9_-]+)$/);
    if (idolItemMatch && (method === 'PUT' || method === 'DELETE')) {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengubah atau menghapus idol.' });
        return true;
      }
      const id = idolItemMatch[1];
      const db = await getAdminDb();
      const existing = db.get('SELECT * FROM custom_idols WHERE id = ?', [id]);
      if (!existing) {
        sendJson(res, 404, { error: 'Idol tidak ditemukan.' });
        return true;
      }
      if (method === 'DELETE') {
        db.withAtomicTransaction(() => db.run('DELETE FROM custom_idols WHERE id = ?', [id]));
        if (existing.file_path && fs.existsSync(existing.file_path)) {
          try {
            fs.rmSync(existing.file_path, { force: true });
          } catch {
            // ignore
          }
        }
        sendJson(res, 200, { ok: true });
        return true;
      }
      const body = await readJsonBody(req, 64 * 1024);
      db.withAtomicTransaction(() => {
        db.run(
          `UPDATE custom_idols SET name = ?, group_name = ?, default_scale = ?, default_x = ?, default_y = ?, sort_order = ?, is_active = ?, updated_at = ? WHERE id = ?`,
          [
            body.name ? String(body.name).trim().slice(0, 64) : existing.name,
            body.groupName ? String(body.groupName).trim().slice(0, 48) : existing.group_name,
            typeof body.defaultScale === 'number' ? body.defaultScale : existing.default_scale,
            typeof body.defaultX === 'number' ? body.defaultX : existing.default_x,
            typeof body.defaultY === 'number' ? body.defaultY : existing.default_y,
            typeof body.sortOrder === 'number' ? body.sortOrder : existing.sort_order,
            typeof body.isActive === 'boolean' ? (body.isActive ? 1 : 0) : existing.is_active,
            Date.now(),
            id,
          ],
        );
      });
      sendJson(res, 200, { ok: true });
      return true;
    }

    // 14. Gallery Management (metadata only, no public listing)
    if (pathname === '/api/admin/galleries' && method === 'GET') {
      sendJson(res, 200, { galleries: listAllGalleriesMetadata() });
      return true;
    }

    const galleryDeleteMatch = pathname.match(/^\/api\/admin\/galleries\/([a-fA-F0-9]{16,128})$/);
    if (galleryDeleteMatch && method === 'DELETE') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat menghapus galeri pelanggan.' });
        return true;
      }
      const deleted = deleteGalleryPhysicallyByTokenHash(galleryDeleteMatch[1]);
      if (!deleted) {
        sendJson(res, 404, { error: 'Galeri tidak ditemukan.' });
        return true;
      }
      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'GALLERY_DELETED_MANUALLY',
        targetType: 'gallery',
        targetId: galleryDeleteMatch[1].slice(0, 12),
        ipAddress,
      });
      sendJson(res, 200, { ok: true });
      return true;
    }

    // 15. Camera Settings & Hardware Detection (disabled in isolatedPublicMode)
    if (pathname === '/api/admin/camera' && (method === 'GET' || method === 'PUT')) {
      if (isolatedPublicMode) {
        sendJson(res, 404, { error: 'Not found.' });
        return true;
      }
    }
    if (pathname === '/api/admin/camera' && method === 'GET') {
      const settings = await getAllAppSettings();
      const hardware = await detectLocalCameraHardware();
      sendJson(res, 200, { cameraConfig: settings.cameraConfig, hardware });
      return true;
    }

    if (pathname === '/api/admin/camera' && method === 'PUT') {
      const body = await readJsonBody(req, 32 * 1024);
      const updated = await updateAppSettings({ cameraConfig: body }, admin.username);
      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'CAMERA_SETTINGS_UPDATED',
        targetType: 'settings',
        details: body,
        ipAddress,
      });
      sendJson(res, 200, { ok: true, cameraConfig: updated.cameraConfig });
      return true;
    }

    // 16. Printer Settings & Test Print (disabled in isolatedPublicMode)
    if (
      (pathname === '/api/admin/printer' && (method === 'GET' || method === 'PUT')) ||
      (pathname === '/api/admin/printer/test' && method === 'POST')
    ) {
      if (isolatedPublicMode) {
        sendJson(res, 404, { error: 'Not found.' });
        return true;
      }
    }
    if (pathname === '/api/admin/printer' && method === 'GET') {
      const settings = await getAllAppSettings();
      const detected = await detectLocalPrinters(settings.printerConfig?.printerName);
      sendJson(res, 200, { printerConfig: settings.printerConfig, detected });
      return true;
    }

    if (pathname === '/api/admin/printer' && method === 'PUT') {
      const body = await readJsonBody(req, 32 * 1024);
      const updated = await updateAppSettings({ printerConfig: body }, admin.username);
      syncSettingsToProcessEnv(updated);
      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'PRINTER_SETTINGS_UPDATED',
        targetType: 'settings',
        details: body,
        ipAddress,
      });
      sendJson(res, 200, { ok: true, printerConfig: updated.printerConfig });
      return true;
    }

    if (pathname === '/api/admin/printer/test' && method === 'POST') {
      const settings = await getAllAppSettings();
      const printerName = settings.printerConfig?.printerName || 'Epson_L3110';
      const detected = await detectLocalPrinters(printerName);
      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'PRINTER_TEST_TRIGGERED',
        targetType: 'printer',
        targetId: printerName,
        details: { online: detected.printers.some((p) => p.online) },
        ipAddress,
      });
      sendJson(res, 200, {
        ok: true,
        printerName,
        online: detected.printers.some((p) => p.online),
        message: detected.printers.some((p) => p.online)
          ? `Printer ${printerName} terdeteksi siap cetak.`
          : `Printer ${printerName} sedang offline / belum terhubung ke CUPS.`,
      });
      return true;
    }

    // 17. General Settings (SUPER_ADMIN for PUT)
    if (pathname === '/api/admin/settings' && method === 'GET') {
      const settings = await getAllAppSettings();
      sendJson(res, 200, { settings });
      return true;
    }

    if (pathname === '/api/admin/settings' && method === 'PUT') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengubah pengaturan umum.' });
        return true;
      }
      const body = await readJsonBody(req, 64 * 1024);
      const updated = await updateAppSettings(body, admin.username);
      // Sync database settings to backend runtime config for NEW sessions/transactions/galleries
      syncSettingsToProcessEnv(updated);

      await writeAdminAuditLog({
        actorUserId: admin.id,
        actorUsername: admin.username,
        actorRole: admin.role,
        action: 'GENERAL_SETTINGS_UPDATED',
        targetType: 'settings',
        details: body,
        ipAddress,
      });
      sendJson(res, 200, { ok: true, settings: updated });
      return true;
    }

    // 18. Admin Users Management (SUPER_ADMIN only)
    if (pathname === '/api/admin/users' && method === 'GET') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat melihat daftar pengguna.' });
        return true;
      }
      const users = await listAdminUsers();
      sendJson(res, 200, { users });
      return true;
    }

    if (pathname === '/api/admin/users' && method === 'POST') {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat menambah pengguna.' });
        return true;
      }
      const body = await readJsonBody(req, 32 * 1024);
      const created = await createAdminUser({
        username: body.username,
        password: body.password,
        displayName: body.displayName,
        role: body.role,
        actor: admin,
        ipAddress,
      });
      sendJson(res, 201, { ok: true, user: created });
      return true;
    }

    const userItemMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]+)$/);
    if (userItemMatch && (method === 'PUT' || method === 'DELETE')) {
      if (admin.role !== 'SUPER_ADMIN') {
        sendJson(res, 403, { error: 'Hanya SUPER ADMIN yang dapat mengelola pengguna.' });
        return true;
      }
      if (method === 'DELETE') {
        await deleteAdminUser(userItemMatch[1], admin, ipAddress);
        sendJson(res, 200, { ok: true });
        return true;
      }
      const body = await readJsonBody(req, 32 * 1024);
      const updated = await updateAdminUser(userItemMatch[1], body, admin, ipAddress);
      sendJson(res, 200, { ok: true, user: updated });
      return true;
    }

    // 19. Audit Logs
    if (pathname === '/api/admin/audit-logs' && method === 'GET') {
      const db = await getAdminDb();
      const limit = Math.max(10, Math.min(500, Number(parsedUrl.searchParams.get('limit') || 150)));
      const actionFilter = parsedUrl.searchParams.get('action') || '';
      const rows = actionFilter
        ? db.all('SELECT * FROM admin_audit_logs WHERE action = ? ORDER BY created_at DESC LIMIT ?', [
            actionFilter,
            limit,
          ])
        : db.all('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT ?', [limit]);
      sendJson(res, 200, {
        logs: rows.map((r) => ({
          id: r.id,
          actorUserId: r.actor_user_id,
          actorUsername: r.actor_username,
          actorRole: r.actor_role,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          details: r.details_json ? JSON.parse(r.details_json) : null,
          ipAddress: r.ip_address,
          createdAt: Number(r.created_at),
        })),
      });
      return true;
    }

    sendJson(res, 404, { error: 'Endpoint admin tidak ditemukan.' });
    return true;
  } catch (err) {
    const status =
      typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;
    sendJson(res, status, {
      error: err instanceof Error ? err.message : 'Terjadi kesalahan pada server admin.',
    });
    return true;
  }
}

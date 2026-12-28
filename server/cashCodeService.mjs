/**
 * CekrekLabs 6-Digit CASH Payment Code Engine
 *
 * Security & Accounting Guarantees:
 * - Cryptographically secure 6-digit numeric codes (`crypto.randomInt`)
 * - Unique among all active codes, hashed with SHA-256 + AES-256-GCM encrypted at rest
 * - Atomic SQLite `BEGIN IMMEDIATE` transaction on redemption (prevents double-spend even under concurrency)
 * - Separates cash received (`cash_transactions`) from code usage (`cash_codes`) so
 *   replacement codes for expired codes NEVER double-count revenue
 * - Zero dependency on Fintar API or internet connectivity
 * - Rate-limited customer redemption (8 failed attempts / 10 min per IP -> HTTP 429)
 */
import crypto from 'node:crypto';
import {
  decryptSensitiveText,
  encryptSensitiveText,
  getAdminDb,
  getAllAppSettings,
  hashSecretValue,
  writeAdminAuditLog,
} from './adminDb.mjs';

async function loadDefaultPaymentBridge() {
  const mod = await import('./paymentService.mjs');
  return {
    mintCashCodeBoothSession: mod.mintCashCodeBoothSession,
    unlockFilterUpgradeViaCashCode: mod.unlockFilterUpgradeViaCashCode,
    unlockOvertimeViaCashCode: mod.unlockOvertimeViaCashCode,
    getAllPaymentOrdersSnapshot: mod.getAllPaymentOrdersSnapshot,
  };
}

const MAX_REDEEM_FAILURES = 8;
const REDEEM_WINDOW_MS = 10 * 60 * 1000;
const redeemFailures = new Map();

export function resetCashRedeemRateLimitForTesting() {
  redeemFailures.clear();
}

function checkRedeemLockout(ip) {
  const now = Date.now();
  const entry = redeemFailures.get(ip);
  if (!entry) return { locked: false, retryAfterSeconds: 0 };
  if (now >= entry.resetAt) {
    redeemFailures.delete(ip);
    return { locked: false, retryAfterSeconds: 0 };
  }
  if (entry.count >= MAX_REDEEM_FAILURES) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { locked: false, retryAfterSeconds: 0 };
}

function recordRedeemFailure(ip) {
  const now = Date.now();
  const entry = redeemFailures.get(ip);
  if (!entry || now >= entry.resetAt) {
    redeemFailures.set(ip, { count: 1, resetAt: now + REDEEM_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearRedeemFailures(ip) {
  redeemFailures.delete(ip);
}

function generateUniqueSixDigitCode(db) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashSecretValue(code);
    const exists = db.get('SELECT id FROM cash_codes WHERE code_hash = ?', [codeHash]);
    if (!exists) {
      return { code, codeHash };
    }
  }
  throw new Error('Gagal menghasilkan kode 6 digit unik. Silakan coba lagi.');
}

function maskCode(code) {
  return `${code.slice(0, 2)}••${code.slice(4)}`;
}

export function expireStaleCashCodesInTx(db, now = Date.now()) {
  db.run(
    `UPDATE cash_codes
     SET status = 'EXPIRED'
     WHERE status = 'ACTIVE' AND expires_at <= ?`,
    [now],
  );
}

function serializeCashCodeRow(row, includePlainActiveCode = true) {
  const now = Date.now();
  const effectiveStatus =
    row.status === 'ACTIVE' && now >= Number(row.expires_at) ? 'EXPIRED' : row.status;
  const plainCode =
    includePlainActiveCode && effectiveStatus === 'ACTIVE'
      ? decryptSensitiveText(row.code_encrypted)
      : null;

  return {
    id: row.id,
    code: plainCode,
    codeMasked: row.code_masked,
    packageId: row.package_id,
    amount: Number(row.amount),
    status: effectiveStatus,
    transactionId: row.transaction_id,
    boothSessionId: row.booth_session_id || null,
    targetSessionId: row.target_session_id || null,
    replacedFromCodeId: row.replaced_from_code_id || null,
    reason: row.reason || null,
    createdByUserId: row.created_by_user_id,
    createdByName: row.created_by_name,
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    usedAt: row.used_at ? Number(row.used_at) : null,
    cancelledAt: row.cancelled_at ? Number(row.cancelled_at) : null,
  };
}

export async function createCashPaymentCode({
  packageId,
  targetSessionId = null,
  reason = null,
  actor,
  ipAddress = null,
  paymentBridge = null,
}) {
  const normalizedPkg = String(packageId || '').trim().toUpperCase();
  if (!['BASIC', 'PREMIUM', 'OVERTIME', 'FILTER_UPGRADE', 'FREE'].includes(normalizedPkg)) {
    throw Object.assign(new Error('Paket kode pembayaran tidak valid.'), { statusCode: 400 });
  }

  if (normalizedPkg === 'FREE' && actor.role !== 'SUPER_ADMIN') {
    throw Object.assign(
      new Error('Hanya SUPER ADMIN yang berwenang membuat kode Sesi Gratis.'),
      { statusCode: 403 },
    );
  }
  if (normalizedPkg === 'FREE' && (!reason || !String(reason).trim())) {
    throw Object.assign(new Error('Alasan sesi gratis wajib diisi.'), { statusCode: 400 });
  }
  if (
    (normalizedPkg === 'OVERTIME' || normalizedPkg === 'FILTER_UPGRADE') &&
    (!targetSessionId || !String(targetSessionId).trim())
  ) {
    throw Object.assign(
      new Error(
        normalizedPkg === 'FILTER_UPGRADE'
          ? 'ID sesi photobox wajib dipilih untuk kode Unlock Filter.'
          : 'ID sesi photobox wajib dipilih untuk kode Overtime.',
      ),
      { statusCode: 400 },
    );
  }

  const normalizedTargetSessionId = targetSessionId ? String(targetSessionId).trim() : null;
  if (normalizedPkg === 'OVERTIME' || normalizedPkg === 'FILTER_UPGRADE') {
    const bridge = paymentBridge || (await loadDefaultPaymentBridge());
    const targetOrder = bridge
      .getAllPaymentOrdersSnapshot()
      .find((order) => order.paidSessionId === normalizedTargetSessionId &&
        order.transactionType !== 'OVERTIME' && order.packageId !== 'OVERTIME' && !order.parentOrderId);
    const sessionIsAuthorized = Boolean(
      targetOrder &&
        !targetOrder.sessionConsumed &&
        (targetOrder.status === 'succeeded' ||
          targetOrder.paymentMethod === 'CASH' ||
          targetOrder.paymentMethod === 'COMPLIMENTARY'),
    );
    if (!sessionIsAuthorized) {
      throw Object.assign(
        new Error('ID sesi photobox tidak ditemukan atau sesi sudah berakhir. Salin ID sesi lengkap.'),
        { statusCode: 422 },
      );
    }
    if (
      normalizedPkg === 'OVERTIME' &&
      (['paid', 'waived'].includes(targetOrder.overtimePaymentStatus) ||
        ['PAID', 'WAIVED'].includes(String(targetOrder.overtimeFeeStatus || '').toUpperCase()))
    ) {
      throw Object.assign(new Error('Biaya overtime untuk sesi ini sudah diselesaikan.'), {
        statusCode: 409,
      });
    }
  }

  const settings = await getAllAppSettings();
  const amount =
    normalizedPkg === 'BASIC'
      ? Number(settings.basicPrice || 27000)
      : normalizedPkg === 'PREMIUM'
        ? Number(settings.premiumPrice || 30000)
        : normalizedPkg === 'OVERTIME'
          ? Number(settings.overtimeFee || 5000)
          : normalizedPkg === 'FILTER_UPGRADE'
            ? Number(settings.filterUpgradeFee || 5000)
            : 0;

  const paymentMethod =
    normalizedPkg === 'FREE'
      ? 'COMPLIMENTARY'
      : normalizedPkg === 'OVERTIME'
        ? 'OVERTIME_CASH'
        : normalizedPkg === 'FILTER_UPGRADE'
          ? 'FILTER_UPGRADE_CASH'
          : 'CASH';

  const expiryMs = Math.max(1, Number(settings.cashCodeExpiryMinutes || 10)) * 60 * 1000;
  const db = await getAdminDb();
  const now = Date.now();
  const expiresAt = now + expiryMs;
  const mode = (process.env.FINTAR_MODE || 'test').trim().toLowerCase() === 'live' ? 'live' : 'test';

  let createdRow = null;
  let plainCode = null;

  db.withAtomicTransaction(() => {
    expireStaleCashCodesInTx(db, now);
    const generated = generateUniqueSixDigitCode(db);
    plainCode = generated.code;

    const txId = `ctx-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const codeId = `ccd-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;

    db.run(
      `INSERT INTO cash_transactions
       (id, package_id, amount, payment_method, cash_received_at, created_by_user_id, created_by_name, linked_code_id, booth_session_id, notes, mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        txId,
        normalizedPkg,
        amount,
        paymentMethod,
        now,
        actor.id,
        actor.displayName || actor.username,
        codeId,
        normalizedTargetSessionId,
        reason ? String(reason).trim().slice(0, 200) : null,
        mode,
      ],
    );

    db.run(
      `INSERT INTO cash_codes
       (id, code_hash, code_encrypted, code_masked, package_id, amount, status, transaction_id, target_session_id, reason, created_by_user_id, created_by_name, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)`,
      [
        codeId,
        generated.codeHash,
        encryptSensitiveText(generated.code),
        maskCode(generated.code),
        normalizedPkg,
        amount,
        txId,
        normalizedTargetSessionId,
        reason ? String(reason).trim().slice(0, 200) : null,
        actor.id,
        actor.displayName || actor.username,
        now,
        expiresAt,
      ],
    );

    createdRow = db.get('SELECT * FROM cash_codes WHERE id = ?', [codeId]);
  });

  await writeAdminAuditLog({
    actorUserId: actor.id,
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'CASH_CODE_CREATED',
    targetType: 'cash_code',
    targetId: createdRow.id,
    details: {
      packageId: normalizedPkg,
      amount,
      transactionId: createdRow.transaction_id,
      targetSessionId: normalizedTargetSessionId,
      reason: reason || null,
      // NEVER log plaintext 6-digit code in audit logs
      codeMasked: createdRow.code_masked,
    },
    ipAddress,
  });

  return {
    ...serializeCashCodeRow(createdRow, true),
    code: plainCode,
  };
}

/**
 * Re-issue a replacement 6-digit code linked to an EXISTING cash transaction
 * (when the original code expired after cash was already received).
 * NEVER creates a new cash_transactions row — zero double-counting of revenue!
 */
export async function replaceExpiredCashCode({ codeId, actor, ipAddress = null }) {
  const settings = await getAllAppSettings();
  const expiryMs = Math.max(1, Number(settings.cashCodeExpiryMinutes || 10)) * 60 * 1000;
  const db = await getAdminDb();
  const now = Date.now();
  const expiresAt = now + expiryMs;

  let replacementRow = null;
  let plainCode = null;

  db.withAtomicTransaction(() => {
    expireStaleCashCodesInTx(db, now);
    const original = db.get('SELECT * FROM cash_codes WHERE id = ?', [codeId]);
    if (!original) {
      throw Object.assign(new Error('Kode pembayaran tidak ditemukan.'), { statusCode: 404 });
    }
    if (original.status === 'USED') {
      throw Object.assign(
        new Error('Kode ini sudah digunakan sehingga tidak dapat diterbitkan penggantinya.'),
        { statusCode: 409 },
      );
    }

    // Ensure no other code for the same cash transaction has already been USED
    const usedSibling = db.get(
      `SELECT id FROM cash_codes WHERE transaction_id = ? AND status = 'USED'`,
      [original.transaction_id],
    );
    if (usedSibling) {
      throw Object.assign(
        new Error('Transaksi tunai ini sudah pernah ditukarkan pada kode sebelumnya.'),
        { statusCode: 409 },
      );
    }

    // Cancel any remaining ACTIVE code for the same transaction
    db.run(
      `UPDATE cash_codes
       SET status = 'CANCELLED', cancelled_at = ?
       WHERE transaction_id = ? AND status = 'ACTIVE'`,
      [now, original.transaction_id],
    );

    const generated = generateUniqueSixDigitCode(db);
    plainCode = generated.code;
    const newCodeId = `ccd-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;

    db.run(
      `INSERT INTO cash_codes
       (id, code_hash, code_encrypted, code_masked, package_id, amount, status, transaction_id, target_session_id, replaced_from_code_id, reason, created_by_user_id, created_by_name, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newCodeId,
        generated.codeHash,
        encryptSensitiveText(generated.code),
        maskCode(generated.code),
        original.package_id,
        original.amount,
        original.transaction_id,
        original.target_session_id,
        original.id,
        original.reason,
        actor.id,
        actor.displayName || actor.username,
        now,
        expiresAt,
      ],
    );

    db.run('UPDATE cash_transactions SET linked_code_id = ? WHERE id = ?', [
      newCodeId,
      original.transaction_id,
    ]);

    replacementRow = db.get('SELECT * FROM cash_codes WHERE id = ?', [newCodeId]);
  });

  await writeAdminAuditLog({
    actorUserId: actor.id,
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'CASH_CODE_REPLACED',
    targetType: 'cash_code',
    targetId: replacementRow.id,
    details: {
      replacedFromCodeId: codeId,
      transactionId: replacementRow.transaction_id,
      packageId: replacementRow.package_id,
      codeMasked: replacementRow.code_masked,
    },
    ipAddress,
  });

  return {
    ...serializeCashCodeRow(replacementRow, true),
    code: plainCode,
  };
}

export async function cancelCashCode({ codeId, actor, ipAddress = null }) {
  const db = await getAdminDb();
  const now = Date.now();
  let updated = null;

  db.withAtomicTransaction(() => {
    expireStaleCashCodesInTx(db, now);
    const existing = db.get('SELECT * FROM cash_codes WHERE id = ?', [codeId]);
    if (!existing) {
      throw Object.assign(new Error('Kode pembayaran tidak ditemukan.'), { statusCode: 404 });
    }
    if (existing.status !== 'ACTIVE') {
      throw Object.assign(
        new Error(`Kode dengan status ${existing.status} tidak dapat dibatalkan.`),
        { statusCode: 409 },
      );
    }
    db.run(
      `UPDATE cash_codes SET status = 'CANCELLED', cancelled_at = ? WHERE id = ?`,
      [now, codeId],
    );
    updated = db.get('SELECT * FROM cash_codes WHERE id = ?', [codeId]);
  });

  await writeAdminAuditLog({
    actorUserId: actor.id,
    actorUsername: actor.username,
    actorRole: actor.role,
    action: 'CASH_CODE_CANCELLED',
    targetType: 'cash_code',
    targetId: codeId,
    details: { transactionId: updated.transaction_id, codeMasked: updated.code_masked },
    ipAddress,
  });

  return serializeCashCodeRow(updated, false);
}

export async function listCashCodes({ status = '', packageId = '', createdBy = '', dateFrom = '', dateTo = '' } = {}) {
  const db = await getAdminDb();
  const now = Date.now();
  db.withAtomicTransaction(() => {
    expireStaleCashCodesInTx(db, now);
  });

  const where = [];
  const params = [];
  if (status && ['ACTIVE', 'USED', 'EXPIRED', 'CANCELLED'].includes(status.toUpperCase())) {
    where.push('status = ?');
    params.push(status.toUpperCase());
  }
  if (packageId && ['BASIC', 'PREMIUM', 'OVERTIME', 'FILTER_UPGRADE', 'FREE'].includes(packageId.toUpperCase())) {
    where.push('package_id = ?');
    params.push(packageId.toUpperCase());
  }
  if (createdBy && String(createdBy).trim()) {
    where.push('LOWER(created_by_name) LIKE ?');
    params.push(`%${String(createdBy).trim().toLowerCase()}%`);
  }
  if (dateFrom) {
    const ms = Date.parse(dateFrom);
    if (!Number.isNaN(ms)) {
      where.push('created_at >= ?');
      params.push(ms);
    }
  }
  if (dateTo) {
    const ms = Date.parse(dateTo);
    if (!Number.isNaN(ms)) {
      where.push('created_at <= ?');
      params.push(ms + 24 * 60 * 60 * 1000 - 1);
    }
  }

  const sql = `SELECT * FROM cash_codes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 300`;
  const rows = db.all(sql, params);
  return rows.map((row) => serializeCashCodeRow(row, true));
}

export async function listCashTransactions() {
  const db = await getAdminDb();
  const rows = db.all('SELECT * FROM cash_transactions ORDER BY cash_received_at DESC LIMIT 500');
  return rows.map((r) => ({
    id: r.id,
    packageId: r.package_id,
    amount: Number(r.amount),
    paymentMethod: r.payment_method,
    cashReceivedAt: Number(r.cash_received_at),
    createdByUserId: r.created_by_user_id,
    createdByName: r.created_by_name,
    linkedCodeId: r.linked_code_id,
    boothSessionId: r.booth_session_id,
    orderId: r.order_id,
    notes: r.notes,
    mode: r.mode || 'live',
  }));
}

/**
 * Customer-facing 6-digit CASH code redemption.
 * Strictly atomic inside SQLite BEGIN IMMEDIATE transaction.
 */
export async function redeemCashCode({
  rawCode,
  expectedPackageId, // 'BASIC' | 'PREMIUM' | 'OVERTIME'
  targetSessionId = null,
  previousOrderId = null,
  ipAddress = '127.0.0.1',
  paymentBridge = null,
}) {
  const lock = checkRedeemLockout(ipAddress);
  if (lock.locked) {
    return {
      ok: false,
      statusCode: 429,
      retryAfterSeconds: lock.retryAfterSeconds,
      error: `Terlalu banyak percobaan kode salah. Coba lagi dalam ${Math.ceil(lock.retryAfterSeconds / 60)} menit.`,
    };
  }

  const cleaned = String(rawCode || '').replace(/\D+/g, '');
  if (cleaned.length !== 6) {
    recordRedeemFailure(ipAddress);
    return { ok: false, statusCode: 400, error: 'Kode pembayaran tidak valid.' };
  }

  const expectedPkg = String(expectedPackageId || '').trim().toUpperCase();
  const codeHash = hashSecretValue(cleaned);
  const settings = await getAllAppSettings();
  const db = await getAdminDb();
  const now = Date.now();

  let claimedCode = null;
  let errorResult = null;

  db.withAtomicTransaction(() => {
    expireStaleCashCodesInTx(db, now);
    const row = db.get('SELECT * FROM cash_codes WHERE code_hash = ?', [codeHash]);
    if (!row) {
      errorResult = { ok: false, statusCode: 404, error: 'Kode pembayaran tidak valid.' };
      return;
    }

    if (row.status === 'USED') {
      errorResult = { ok: false, statusCode: 409, error: 'Kode pembayaran sudah digunakan.' };
      return;
    }
    if (row.status === 'CANCELLED') {
      errorResult = { ok: false, statusCode: 410, error: 'Kode pembayaran tidak valid.' };
      return;
    }
    if (row.status === 'EXPIRED' || now >= Number(row.expires_at)) {
      if (row.status !== 'EXPIRED') {
        db.run(`UPDATE cash_codes SET status = 'EXPIRED' WHERE id = ?`, [row.id]);
      }
      errorResult = {
        ok: false,
        statusCode: 410,
        error: 'Kode sudah kedaluwarsa. Hubungi petugas.',
      };
      return;
    }

    // Package matching:
    // - OVERTIME code can only be redeemed for OVERTIME (and matching targetSessionId if set)
    // - FREE code works for BASIC or PREMIUM session selection
    // - BASIC code only works for BASIC; PREMIUM code only works for PREMIUM
    if (expectedPkg === 'OVERTIME') {
      if (row.package_id !== 'OVERTIME') {
        errorResult = {
          ok: false,
          statusCode: 422,
          error: 'Kode tidak sesuai dengan paket yang dipilih.',
        };
        return;
      }
      if (row.target_session_id && targetSessionId && row.target_session_id !== targetSessionId) {
        errorResult = {
          ok: false,
          statusCode: 422,
          error: 'Kode overtime ini terdaftar untuk sesi photobox yang berbeda.',
        };
        return;
      }
    } else if (expectedPkg === 'FILTER_UPGRADE') {
      if (row.package_id !== 'FILTER_UPGRADE') {
        errorResult = {
          ok: false,
          statusCode: 422,
          error: 'Kode tidak sesuai dengan paket yang dipilih.',
        };
        return;
      }
      if (row.target_session_id && targetSessionId && row.target_session_id !== targetSessionId) {
        errorResult = {
          ok: false,
          statusCode: 422,
          error: 'Kode unlock filter ini terdaftar untuk sesi photobox yang berbeda.',
        };
        return;
      }
    } else if (row.package_id === 'OVERTIME' || row.package_id === 'FILTER_UPGRADE') {
      errorResult = {
        ok: false,
        statusCode: 422,
        error: 'Kode tidak sesuai dengan paket yang dipilih.',
      };
      return;
    } else if (row.package_id !== 'FREE' && expectedPkg && row.package_id !== expectedPkg) {
      errorResult = {
        ok: false,
        statusCode: 422,
        error: 'Kode tidak sesuai dengan paket yang dipilih.',
      };
      return;
    }

    // Atomically mark USED inside BEGIN IMMEDIATE transaction
    db.run(
      `UPDATE cash_codes SET status = 'USED', used_at = ? WHERE id = ? AND status = 'ACTIVE'`,
      [now, row.id],
    );
    const verifyUsed = db.get('SELECT status FROM cash_codes WHERE id = ?', [row.id]);
    if (!verifyUsed || verifyUsed.status !== 'USED') {
      errorResult = { ok: false, statusCode: 409, error: 'Kode pembayaran sudah digunakan.' };
      return;
    }
    claimedCode = row;
  });

  if (errorResult) {
    recordRedeemFailure(ipAddress);
    return errorResult;
  }

  clearRedeemFailures(ipAddress);

  const bridge = paymentBridge || (await loadDefaultPaymentBridge());

  // Activate filter upgrade, overtime unlock, OR mint booth session offline (zero Fintar API calls)
  if (claimedCode.package_id === 'FILTER_UPGRADE') {
    const resolvedSessionId = claimedCode.target_session_id || targetSessionId;
    const updatedOrder = bridge.unlockFilterUpgradeViaCashCode({
      sessionId: resolvedSessionId,
      operatorLabel: claimedCode.created_by_name,
      amount: Number(claimedCode.amount),
      cashCodeId: claimedCode.id,
      cashTransactionId: claimedCode.transaction_id,
    });

    db.withAtomicTransaction(() => {
      db.run('UPDATE cash_codes SET booth_session_id = ? WHERE id = ?', [
        resolvedSessionId,
        claimedCode.id,
      ]);
      db.run('UPDATE cash_transactions SET booth_session_id = ?, order_id = ? WHERE id = ?', [
        resolvedSessionId,
        updatedOrder.orderId,
        claimedCode.transaction_id,
      ]);
    });

    await writeAdminAuditLog({
      actorUserId: claimedCode.created_by_user_id,
      actorUsername: claimedCode.created_by_name,
      actorRole: 'OPERATOR',
      action: 'CASH_FILTER_UPGRADE_CODE_USED',
      targetType: 'cash_code',
      targetId: claimedCode.id,
      details: { sessionId: resolvedSessionId, transactionId: claimedCode.transaction_id },
      ipAddress,
    });

    return {
      ok: true,
      statusCode: 200,
      type: 'FILTER_UPGRADE',
      sessionId: resolvedSessionId,
      filterEnabled: true,
      filterUpgradeStatus: 'PAID',
      transactionId: claimedCode.transaction_id,
    };
  }

  if (claimedCode.package_id === 'OVERTIME') {
    const resolvedSessionId = claimedCode.target_session_id || targetSessionId;
    const updatedOrder = bridge.unlockOvertimeViaCashCode({
      sessionId: resolvedSessionId,
      operatorLabel: claimedCode.created_by_name,
      amount: Number(claimedCode.amount),
      cashCodeId: claimedCode.id,
      cashTransactionId: claimedCode.transaction_id,
    });

    db.withAtomicTransaction(() => {
      db.run('UPDATE cash_codes SET booth_session_id = ? WHERE id = ?', [
        resolvedSessionId,
        claimedCode.id,
      ]);
      db.run('UPDATE cash_transactions SET booth_session_id = ?, order_id = ? WHERE id = ?', [
        resolvedSessionId,
        updatedOrder.orderId,
        claimedCode.transaction_id,
      ]);
    });

    await writeAdminAuditLog({
      actorUserId: claimedCode.created_by_user_id,
      actorUsername: claimedCode.created_by_name,
      actorRole: 'OPERATOR',
      action: 'CASH_OVERTIME_CODE_USED',
      targetType: 'cash_code',
      targetId: claimedCode.id,
      details: { sessionId: resolvedSessionId, transactionId: claimedCode.transaction_id },
      ipAddress,
    });

    return {
      ok: true,
      statusCode: 200,
      type: 'OVERTIME',
      sessionId: resolvedSessionId,
      overtimeFeeStatus: 'PAID',
      overtimePaymentStatus: 'paid',
      transactionId: claimedCode.transaction_id,
    };
  }

  // Regular BASIC / PREMIUM / FREE session activation
  const effectivePkg =
    claimedCode.package_id === 'FREE'
      ? expectedPkg === 'PREMIUM'
        ? 'PREMIUM'
        : 'BASIC'
      : claimedCode.package_id;

  const minted = bridge.mintCashCodeBoothSession({
    packageId: effectivePkg,
    amount: Number(claimedCode.amount),
    paymentMethod: claimedCode.package_id === 'FREE' ? 'COMPLIMENTARY' : 'CASH',
    durationSeconds: Number(settings.sessionDurationSeconds || 600),
    filterEnabled: effectivePkg === 'PREMIUM',
    operatorLabel: claimedCode.created_by_name,
    cashCodeId: claimedCode.id,
    cashTransactionId: claimedCode.transaction_id,
    previousOrderId,
  });

  db.withAtomicTransaction(() => {
    db.run('UPDATE cash_codes SET booth_session_id = ? WHERE id = ?', [
      minted.unlockedSession.sessionId,
      claimedCode.id,
    ]);
    db.run('UPDATE cash_transactions SET booth_session_id = ?, order_id = ? WHERE id = ?', [
      minted.unlockedSession.sessionId,
      minted.order.orderId,
      claimedCode.transaction_id,
    ]);
  });

  await writeAdminAuditLog({
    actorUserId: claimedCode.created_by_user_id,
    actorUsername: claimedCode.created_by_name,
    actorRole: 'OPERATOR',
    action: 'CASH_CODE_USED',
    targetType: 'cash_code',
    targetId: claimedCode.id,
    details: {
      packageId: effectivePkg,
      amount: Number(claimedCode.amount),
      boothSessionId: minted.unlockedSession.sessionId,
      transactionId: claimedCode.transaction_id,
    },
    ipAddress,
  });

  return {
    ok: true,
    statusCode: 200,
    type: 'SESSION',
    order: minted.order,
    unlockedSession: minted.unlockedSession,
    transactionId: claimedCode.transaction_id,
  };
}

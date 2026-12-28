import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAdminUser,
  resetAdminLoginRateLimitForTesting,
} from '../../server/adminAuth.mjs';
import {
  getAdminDb,
  resetAdminDbCacheForTesting,
} from '../../server/adminDb.mjs';
import { handleAdminApiRequest } from '../../server/adminApi.mjs';
import {
  getAllPaymentOrdersSnapshot,
  handlePaymentApiRequest,
} from '../../server/paymentService.mjs';
import { resetCashRedeemRateLimitForTesting } from '../../server/cashCodeService.mjs';

function makeMockReq(method, url, body = null, cookie = '', ip = '127.0.0.1') {
  const payload = body ? JSON.stringify(body) : '';
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = {
    'content-type': 'application/json',
    ...(cookie ? { cookie } : {}),
  };
  stream.socket = { remoteAddress: ip };
  return stream;
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    chunks: [],
    writeHead(code, headers = {}) {
      this.statusCode = code;
      for (const [k, v] of Object.entries(headers)) {
        this.headers[k.toLowerCase()] = v;
      }
    },
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    },
    get buffer() {
      return Buffer.concat(this.chunks);
    },
    get json() {
      return JSON.parse(this.buffer.toString('utf8'));
    },
  };
  return res;
}

// Minimal valid 1x1 transparent PNG
const VALID_1X1_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('CekrekLabs Admin Dashboard, RBAC, 6-Digit CASH Codes & Asset Management', () => {
  let tmpDir;
  let prevDbPath;
  let prevSessionSecret;
  let prevEncryptionKey;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cekreklabs-admin-test-'));
    prevDbPath = process.env.CEKREKLABS_ADMIN_DB_PATH;
    prevSessionSecret = process.env.ADMIN_SESSION_SECRET;
    prevEncryptionKey = process.env.ADMIN_ENCRYPTION_KEY;
    process.env.CEKREKLABS_ADMIN_DB_PATH = path.join(tmpDir, 'test.sqlite');
    process.env.ADMIN_SESSION_SECRET = 'vitest-ephemeral-session-secret-0123456789abcdef';
    process.env.ADMIN_ENCRYPTION_KEY = 'vitest-ephemeral-encryption-key-0123456789abcdef';
    resetAdminDbCacheForTesting();
    resetAdminLoginRateLimitForTesting();
    resetCashRedeemRateLimitForTesting();
  });

  afterEach(() => {
    resetAdminDbCacheForTesting();
    if (prevDbPath === undefined) delete process.env.CEKREKLABS_ADMIN_DB_PATH;
    else process.env.CEKREKLABS_ADMIN_DB_PATH = prevDbPath;
    if (prevSessionSecret === undefined) delete process.env.ADMIN_SESSION_SECRET;
    else process.env.ADMIN_SESSION_SECRET = prevSessionSecret;
    if (prevEncryptionKey === undefined) delete process.env.ADMIN_ENCRYPTION_KEY;
    else process.env.ADMIN_ENCRYPTION_KEY = prevEncryptionKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces bcrypt login, HTTP-only cookie, RBAC, atomic 6-digit CASH codes, replacement without double revenue, uploads, settings & CSV/XLSX export', async () => {
    // 1. Create SUPER_ADMIN and OPERATOR users with bcrypt password hashing
    const superAdmin = await createAdminUser({
      username: 'superadmin',
      password: 'SuperPassword123!',
      displayName: 'Chalisa Owner',
      role: 'SUPER_ADMIN',
    });
    await createAdminUser({
      username: 'kasir1',
      password: 'OperatorPassword123!',
      displayName: 'Kasir Booth 1',
      role: 'OPERATOR',
      actor: superAdmin,
    });

    // Verify password is stored as bcrypt hash, never plaintext
    const db = await getAdminDb();
    expect(
      db.get('SELECT COUNT(*) AS cnt FROM custom_frames').cnt,
      'Admin Frame Art must not be repopulated from the bundled frontend manifest',
    ).toBe(0);
    const rawUserRow = db.get('SELECT password_hash FROM admin_users WHERE username = ?', [
      'superadmin',
    ]);
    expect(rawUserRow.password_hash).toMatch(/^\$2[ab]\$/);
    expect(rawUserRow.password_hash).not.toContain('SuperPassword123!');

    // 2. Brute-force protection on login (5 failures -> 429)
    for (let i = 0; i < 5; i += 1) {
      const badRes = makeMockRes();
      await handleAdminApiRequest(
        makeMockReq('POST', '/api/admin/auth/login', {
          username: 'kasir1',
          password: 'WrongPassword!',
        }),
        badRes,
      );
      expect(badRes.statusCode).toBe(401);
    }
    const lockedRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/admin/auth/login', {
        username: 'kasir1',
        password: 'OperatorPassword123!',
      }),
      lockedRes,
    );
    expect(lockedRes.statusCode).toBe(429);

    // 3. Super Admin login -> HTTP-only cookie
    const superLoginRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/admin/auth/login', {
        username: 'superadmin',
        password: 'SuperPassword123!',
      }),
      superLoginRes,
    );
    expect(superLoginRes.statusCode).toBe(200);
    const superCookieHeader = superLoginRes.headers['set-cookie'];
    expect(superCookieHeader).toContain('HttpOnly');
    const superCookie = superCookieHeader.split(';')[0];

    // Operator login from fresh IP
    resetAdminLoginRateLimitForTesting();
    const opLoginRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/admin/auth/login', {
        username: 'kasir1',
        password: 'OperatorPassword123!',
      }),
      opLoginRes,
    );
    expect(opLoginRes.statusCode).toBe(200);
    const opCookie = opLoginRes.headers['set-cookie'].split(';')[0];

    // 4. Role restriction: OPERATOR cannot edit general settings or create FREE codes
    const opSettingsRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('PUT', '/api/admin/settings', { basicPrice: 28000 }, opCookie),
      opSettingsRes,
    );
    expect(opSettingsRes.statusCode).toBe(403);

    const opFreeRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq(
        'POST',
        '/api/admin/cash-codes',
        { packageId: 'FREE', reason: 'Coba gratis' },
        opCookie,
      ),
      opFreeRes,
    );
    expect(opFreeRes.statusCode).toBe(403);

    // 5. OPERATOR generates 6-digit CASH code for BASIC (Rp27.000) completely offline
    const createBasicRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/admin/cash-codes', { packageId: 'BASIC' }, opCookie),
      createBasicRes,
    );
    expect(createBasicRes.statusCode).toBe(201);
    const basicCode = createBasicRes.json.codeRecord.code;
    expect(basicCode).toMatch(/^\d{6}$/);
    expect(createBasicRes.json.codeRecord.amount).toBe(27000);

    // 6. Wrong code & wrong package validation
    const wrongCodeRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/payments/cash/redeem', { code: '000000', packageId: 'BASIC' }),
      wrongCodeRes,
    );
    expect(wrongCodeRes.statusCode).toBe(404);
    expect(wrongCodeRes.json.error).toBe('Kode pembayaran tidak valid.');

    const wrongPkgRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/payments/cash/redeem', { code: basicCode, packageId: 'PREMIUM' }),
      wrongPkgRes,
    );
    expect(wrongPkgRes.statusCode).toBe(422);
    expect(wrongPkgRes.json.error).toBe('Kode tidak sesuai dengan paket yang dipilih.');

    // 7. Concurrent atomic redemption -> exactly 1 succeeds, 1 gets 409 ("Kode pembayaran sudah digunakan.")
    const redeemRes1 = makeMockRes();
    const redeemRes2 = makeMockRes();
    await Promise.all([
      handleAdminApiRequest(
        makeMockReq('POST', '/api/payments/cash/redeem', { code: basicCode, packageId: 'BASIC' }),
        redeemRes1,
      ),
      handleAdminApiRequest(
        makeMockReq('POST', '/api/payments/cash/redeem', { code: basicCode, packageId: 'BASIC' }),
        redeemRes2,
      ),
    ]);
    const codesStatus = [redeemRes1.statusCode, redeemRes2.statusCode].sort();
    expect(codesStatus).toEqual([200, 409]);
    const winner = redeemRes1.statusCode === 200 ? redeemRes1.json : redeemRes2.json;
    const loser = redeemRes1.statusCode === 409 ? redeemRes1.json : redeemRes2.json;
    expect(winner.unlockedSession.sessionId).toMatch(/^bp-/);
    expect(winner.unlockedSession.filterEnabled).toBe(false);
    expect(loser.error).toBe('Kode pembayaran sudah digunakan.');

    // Regression test for infinite redirect loop: GET /api/payments/session/verify MUST accept CASH code orderId!
    const prevPayEnabled = process.env.PAYMENT_ENABLED;
    const prevVitestEnforce = process.env.VITEST_ENFORCE_PAYMENT;
    process.env.PAYMENT_ENABLED = 'true';
    process.env.VITEST_ENFORCE_PAYMENT = 'true';
    try {
      const verifyCashSessionReq = makeMockReq('GET', '/api/payments/session/verify');
      verifyCashSessionReq.headers['x-payment-order-id'] = winner.unlockedSession.orderId;
      verifyCashSessionReq.headers['x-payment-session-token'] = winner.unlockedSession.paidSessionToken;
      const verifyCashSessionRes = makeMockRes();
      await handlePaymentApiRequest(verifyCashSessionReq, verifyCashSessionRes);
      expect(verifyCashSessionRes.statusCode).toBe(200);
      expect(verifyCashSessionRes.json.paymentEnabled).toBe(true);
      expect(verifyCashSessionRes.json.valid).toBe(true);
      expect(verifyCashSessionRes.json.session.sessionId).toBe(winner.unlockedSession.sessionId);
    } finally {
      if (prevPayEnabled === undefined) delete process.env.PAYMENT_ENABLED;
      else process.env.PAYMENT_ENABLED = prevPayEnabled;
      if (prevVitestEnforce === undefined) delete process.env.VITEST_ENFORCE_PAYMENT;
      else process.env.VITEST_ENFORCE_PAYMENT = prevVitestEnforce;
    }

    // 8. Expired code + replacement code WITHOUT double-counting revenue
    const createPremRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/admin/cash-codes', { packageId: 'PREMIUM' }, opCookie),
      createPremRes,
    );
    const premCodeRec = createPremRes.json.codeRecord;
    // Force expire in DB
    db.withAtomicTransaction(() => {
      db.run('UPDATE cash_codes SET expires_at = ? WHERE id = ?', [Date.now() - 1000, premCodeRec.id]);
    });
    const expRedeemRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/payments/cash/redeem', {
        code: premCodeRec.code,
        packageId: 'PREMIUM',
      }),
      expRedeemRes,
    );
    expect(expRedeemRes.statusCode).toBe(410);
    expect(expRedeemRes.json.error).toBe('Kode sudah kedaluwarsa. Hubungi petugas.');

    const txCountBefore = db.get('SELECT COUNT(*) AS cnt FROM cash_transactions').cnt;
    const replaceRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', `/api/admin/cash-codes/${premCodeRec.id}/replace`, {}, opCookie),
      replaceRes,
    );
    expect(replaceRes.statusCode).toBe(201);
    const txCountAfter = db.get('SELECT COUNT(*) AS cnt FROM cash_transactions').cnt;
    expect(txCountAfter).toBe(txCountBefore); // ZERO double revenue!
    expect(replaceRes.json.codeRecord.transactionId).toBe(premCodeRec.transactionId);

    // 9. A mistyped target session must fail before cash revenue/code creation.
    const txBeforeInvalidTarget = db.get('SELECT COUNT(*) AS cnt FROM cash_transactions').cnt;
    const badTargetRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq(
        'POST',
        '/api/admin/cash-codes',
        { packageId: 'OVERTIME', targetSessionId: `${winner.unlockedSession.sessionId}-typo` },
        opCookie,
      ),
      badTargetRes,
    );
    expect(badTargetRes.statusCode).toBe(422);
    expect(db.get('SELECT COUNT(*) AS cnt FROM cash_transactions').cnt).toBe(
      txBeforeInvalidTarget,
    );

    // 9a. Overtime CASH code unlocks overtime on the exact active session offline
    const otCodeRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq(
        'POST',
        '/api/admin/cash-codes',
        { packageId: 'OVERTIME', targetSessionId: winner.unlockedSession.sessionId },
        opCookie,
      ),
      otCodeRes,
    );
    expect(otCodeRes.statusCode).toBe(201);
    const otRedeemRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/payments/cash/redeem', {
        code: otCodeRes.json.codeRecord.code,
        packageId: 'OVERTIME',
        sessionId: winner.unlockedSession.sessionId,
      }),
      otRedeemRes,
    );
    expect(otRedeemRes.statusCode).toBe(200);
    expect(otRedeemRes.json.overtimeFeeStatus).toBe('PAID');
    expect(otRedeemRes.json.overtimePaymentStatus).toBe('paid');
    const cashOvertimeParent = getAllPaymentOrdersSnapshot().find(
      (order) => order.paidSessionId === winner.unlockedSession.sessionId,
    );
    expect(cashOvertimeParent?.overtimePaymentStatus).toBe('paid');
    expect(cashOvertimeParent?.overtimePaymentMethod).toBe('CASH');

    // 9b. FILTER_UPGRADE CASH 6-digit code (Rp5.000) — isolated from initial package & overtime!
    const fltCodeRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq(
        'POST',
        '/api/admin/cash-codes',
        { packageId: 'FILTER_UPGRADE', targetSessionId: winner.unlockedSession.sessionId },
        opCookie,
      ),
      fltCodeRes,
    );
    expect(fltCodeRes.statusCode).toBe(201);
    expect(fltCodeRes.json.codeRecord.amount).toBe(5000);
    const fltCode = fltCodeRes.json.codeRecord.code;

    // Cannot redeem FILTER_UPGRADE code as BASIC or OVERTIME
    const badFltUseRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/payments/cash/redeem', {
        code: fltCode,
        packageId: 'OVERTIME',
        sessionId: winner.unlockedSession.sessionId,
      }),
      badFltUseRes,
    );
    expect(badFltUseRes.statusCode).toBe(422);

    // Redeem properly as FILTER_UPGRADE -> unlocks filterEnabled: true on backend without resetting timer
    const fltRedeemRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('POST', '/api/payments/cash/redeem', {
        code: fltCode,
        packageId: 'FILTER_UPGRADE',
        sessionId: winner.unlockedSession.sessionId,
      }),
      fltRedeemRes,
    );
    expect(fltRedeemRes.statusCode).toBe(200);
    expect(fltRedeemRes.json.filterEnabled).toBe(true);
    expect(fltRedeemRes.json.filterUpgradeStatus).toBe('PAID');

    // 10. Frame PNG upload & invalid executable upload rejection + catalog sync
    const badUploadRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq(
        'POST',
        '/api/admin/frames',
        {
          name: 'Evil Script',
          filename: 'malware.png',
          imageDataUrl: `data:image/png;base64,${Buffer.from('#!/bin/sh\nrm -rf /').toString('base64')}`,
        },
        superCookie,
      ),
      badUploadRes,
    );
    expect(badUploadRes.statusCode).toBe(400);

    const goodFrameRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq(
        'POST',
        '/api/admin/frames',
        {
          name: 'Frame Custom Admin',
          category: 'Event',
          filename: 'event-frame.png',
          imageDataUrl: VALID_1X1_PNG_DATA_URL,
          printSizePreset: '4x6',
          dpi: 300,
        },
        superCookie,
      ),
      goodFrameRes,
    );
    expect(goodFrameRes.statusCode).toBe(201);

    const syncRes = makeMockRes();
    await handleAdminApiRequest(makeMockReq('GET', '/api/catalog/sync'), syncRes);
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json.customFrames.some((f) => f.name === 'Frame Custom Admin')).toBe(true);
    expect(syncRes.json.publicSettings.cameraMirrorEnabled).toBe(true);

    // 11. Overview endpoint (verifies safe timestamp parsing on real orders)
    const overviewRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('GET', '/api/admin/overview', null, superCookie),
      overviewRes,
    );
    expect(overviewRes.statusCode).toBe(200);
    expect(typeof overviewRes.json.stats.totalRevenue).toBe('number');

    // 12. Export CSV & XLSX reports
    const csvRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('GET', '/api/admin/transactions/export?format=csv', null, superCookie),
      csvRes,
    );
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.buffer.toString('utf8')).toContain('ID Transaksi,Paket,Nominal (IDR)');

    const xlsxRes = makeMockRes();
    await handleAdminApiRequest(
      makeMockReq('GET', '/api/admin/transactions/export?format=xlsx', null, superCookie),
      xlsxRes,
    );
    expect(xlsxRes.statusCode).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml.sheet');
    // Valid ZIP/XLSX magic header: PK\x03\x04
    expect(xlsxRes.buffer[0]).toBe(0x50);
    expect(xlsxRes.buffer[1]).toBe(0x4b);
  }, 15000);
});

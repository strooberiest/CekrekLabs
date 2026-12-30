// @vitest-environment node
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Tests use disposable runtimes only; never load the repository .env.
vi.mock('../../server/envLoader.mjs', () => ({ loadServerEnv: vi.fn(), syncServerEnvIfChanged: vi.fn() }));
import {
  createAdminUser,
  resetAdminLoginRateLimitForTesting,
} from '../../server/adminAuth.mjs';
import {
  assertAdminSecretsConfigured,
  resetAdminDbCacheForTesting,
} from '../../server/adminDb.mjs';
import { createAdminPublicServer } from '../../server/adminPublicServer.mjs';
import { createPublicGalleryServer } from '../../server/galleryPublicServer.mjs';
import { hashGalleryToken } from '../../server/galleryStore.mjs';
import { createCashPaymentCode } from '../../server/cashCodeService.mjs';

function dispatchHttp(server, { method = 'GET', url = '/', headers = {}, body = null, ip = '127.0.0.1' }) {
  return new Promise((resolve, reject) => {
    const rawBody =
      body === null || body === undefined
        ? ''
        : typeof body === 'string'
          ? body
          : JSON.stringify(body);
    const req = Readable.from(rawBody ? [Buffer.from(rawBody, 'utf8')] : []);
    req.method = method;
    req.url = url;
    req.headers = {};
    for (const [k, v] of Object.entries(headers)) {
      req.headers[k.toLowerCase()] = v;
    }
    if (body && typeof body === 'object' && !req.headers['content-type']) {
      req.headers['content-type'] = 'application/json';
    }
    req.socket = { remoteAddress: ip, encrypted: false };

    const chunks = [];
    const resHeaders = {};
    const res = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        cb();
      },
    });
    res.statusCode = 200;
    res.setHeader = (k, v) => {
      resHeaders[k.toLowerCase()] = v;
    };
    res.getHeader = (k) => resHeaders[k.toLowerCase()];
    res.writeHead = (code, hdrs = {}) => {
      res.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) {
        resHeaders[k.toLowerCase()] = v;
      }
      return res;
    };
    res.on('finish', () => {
      const buffer = Buffer.concat(chunks);
      const text = buffer.toString('utf8');
      resolve({
        status: res.statusCode,
        headers: resHeaders,
        buffer,
        text,
        json() {
          return JSON.parse(text);
        },
      });
    });
    res.on('error', reject);

    // Ensure Emitter compatibility
    if (!(server instanceof EventEmitter)) {
      reject(new Error('Expected http.Server instance'));
      return;
    }
    server.emit('request', req, res);
  });
}

describe('Isolated Public Admin & Private Gallery Services — Security & Boundary Verification', () => {
  let tmpDir;
  let adminDir;
  let galleryDir;
  let paymentDir;
  let savedEnv;
  let adminServer;
  let galleryServer;

  const TEST_SESSION_SECRET = 'ephemeral-test-session-secret-9f8e7d6c5b4a3210';
  const TEST_ENCRYPTION_KEY = 'ephemeral-test-encryption-key-0123456789abcdef';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cekreklabs-public-iso-'));
    adminDir = path.join(tmpDir, 'admin-runtime');
    galleryDir = path.join(tmpDir, 'gallery-hdd');
    paymentDir = path.join(tmpDir, 'payment-runtime');
    fs.mkdirSync(adminDir, { recursive: true });
    fs.mkdirSync(paymentDir, { recursive: true });
    fs.mkdirSync(path.join(galleryDir, 'galleries'), { recursive: true });
    fs.mkdirSync(path.join(galleryDir, 'sessions'), { recursive: true });

    savedEnv = {
      CEKREKLABS_ADMIN_DB_PATH: process.env.CEKREKLABS_ADMIN_DB_PATH,
      CEKREKLABS_ADMIN_UPLOADS_DIR: process.env.CEKREKLABS_ADMIN_UPLOADS_DIR,
      CEKREKLABS_GALLERY_DIR: process.env.CEKREKLABS_GALLERY_DIR,
      CEKREKLABS_PAYMENT_RUNTIME_DIR: process.env.CEKREKLABS_PAYMENT_RUNTIME_DIR,
      ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET,
      ADMIN_ENCRYPTION_KEY: process.env.ADMIN_ENCRYPTION_KEY,
      ADMIN_COOKIE_SECURE: process.env.ADMIN_COOKIE_SECURE,
    };

    process.env.CEKREKLABS_ADMIN_DB_PATH = path.join(adminDir, 'cekreklabs.sqlite');
    process.env.CEKREKLABS_ADMIN_UPLOADS_DIR = path.join(adminDir, 'uploads');
    process.env.CEKREKLABS_GALLERY_DIR = galleryDir;
    process.env.CEKREKLABS_PAYMENT_RUNTIME_DIR = paymentDir;
    process.env.ADMIN_SESSION_SECRET = TEST_SESSION_SECRET;
    process.env.ADMIN_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    delete process.env.ADMIN_COOKIE_SECURE;

    resetAdminDbCacheForTesting();
    resetAdminLoginRateLimitForTesting();

    adminServer = createAdminPublicServer();
    galleryServer = createPublicGalleryServer();
  });

  afterEach(() => {
    adminServer = null;
    galleryServer = null;
    resetAdminDbCacheForTesting();

    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('fails closed when ADMIN_SESSION_SECRET or ADMIN_ENCRYPTION_KEY is missing or weak', () => {
    expect(() => assertAdminSecretsConfigured({})).toThrow(/Fail-closed/i);
    expect(() =>
      assertAdminSecretsConfigured({
        ADMIN_SESSION_SECRET: TEST_SESSION_SECRET,
        ADMIN_ENCRYPTION_KEY: '',
      }),
    ).toThrow(/ADMIN_ENCRYPTION_KEY/);
    expect(() =>
      assertAdminSecretsConfigured({
        ADMIN_SESSION_SECRET: 'change-me-please-123456',
        ADMIN_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      }),
    ).toThrow(/ADMIN_SESSION_SECRET/);

    delete process.env.ADMIN_ENCRYPTION_KEY;
    expect(() => createAdminPublicServer()).toThrow(/Fail-closed/i);
  });

  it('redeems a public FREE CASH code into a Payment-runtime session without exposing any other booth route', async () => {
    const issued = await createCashPaymentCode({
      packageId: 'FREE',
      actor: { id: 'admin-test', username: 'admin-test', displayName: 'Admin Test', role: 'SUPER_ADMIN' },
      reason: 'Regression public cash redeem',
      ipAddress: '127.0.0.1',
    });

    const response = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/payments/cash/redeem',
      body: { code: issued.code, packageId: 'BASIC' },
    });
    expect(response.status).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, type: 'SESSION' });
    expect(fs.readdirSync(path.join(paymentDir, 'orders'))).toHaveLength(1);

    const blocked = await dispatchHttp(adminServer, { method: 'GET', url: '/api/booth/health' });
    expect(blocked.status).toBe(404);
    const galleryCash = await dispatchHttp(galleryServer, {
      method: 'POST',
      url: '/api/payments/cash/redeem',
      body: { code: issued.code, packageId: 'BASIC' },
    });
    expect(galleryCash.status).toBe(404);
  });

  it('serves admin bootstrap-status, login, HttpOnly+Secure cookie, me, 401 guard, RBAC, read-only sessions and 501 for session mutations', async () => {
    // 1. Healthcheck
    const health = await dispatchHttp(adminServer, { method: 'GET', url: '/healthz' });
    expect(health.status).toBe(200);
    expect(health.json()).toEqual({ ok: true, service: 'cekreklabs-admin' });

    // 2. Bootstrap status before any admin user exists
    const bootEmpty = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/auth/bootstrap-status',
    });
    expect(bootEmpty.status).toBe(200);
    expect(bootEmpty.json()).toEqual({ hasAdminUsers: false });

    // 3. Unauthenticated admin endpoints strictly return 401
    for (const protectedPath of [
      '/api/admin/auth/me',
      '/api/admin/overview',
      '/api/admin/cash-codes',
      '/api/admin/settings',
      '/api/admin/users',
      '/api/admin/audit-logs',
    ]) {
      const r = await dispatchHttp(adminServer, { method: 'GET', url: protectedPath });
      expect(r.status).toBe(401);
    }

    // 4. Create SUPER_ADMIN and OPERATOR
    const superUser = await createAdminUser({
      username: 'owner_iso',
      password: 'OwnerStrongPassword!99',
      displayName: 'Owner Iso',
      role: 'SUPER_ADMIN',
    });
    await createAdminUser({
      username: 'kasir_iso',
      password: 'KasirStrongPassword!99',
      displayName: 'Kasir Iso',
      role: 'OPERATOR',
      actor: superUser,
    });

    const bootReady = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/auth/bootstrap-status',
    });
    expect(bootReady.json()).toEqual({ hasAdminUsers: true });

    // 5. Login as OPERATOR with x-forwarded-proto: https to verify Secure cookie flag
    const opLogin = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/admin/auth/login',
      headers: { 'x-forwarded-proto': 'https' },
      body: { username: 'kasir_iso', password: 'KasirStrongPassword!99' },
    });
    expect(opLogin.status).toBe(200);
    const opSetCookie = String(opLogin.headers['set-cookie'] || '');
    expect(opSetCookie).toContain('HttpOnly');
    expect(opSetCookie).toContain('SameSite=Lax');
    expect(opSetCookie).toContain('Secure');
    const opCookie = opSetCookie.split(';')[0];

    const opMe = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/auth/me',
      headers: { cookie: opCookie },
    });
    expect(opMe.status).toBe(200);
    expect(opMe.json().user.username).toBe('kasir_iso');
    expect(opMe.json().user.role).toBe('OPERATOR');

    // 6. RBAC: OPERATOR cannot perform SUPER_ADMIN actions (403)
    const opSettingsPut = await dispatchHttp(adminServer, {
      method: 'PUT',
      url: '/api/admin/settings',
      headers: { cookie: opCookie },
      body: { basicPrice: 99000 },
    });
    expect(opSettingsPut.status).toBe(403);

    const opUsersGet = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: opCookie },
    });
    expect(opUsersGet.status).toBe(403);

    const opFreeCode = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/admin/cash-codes',
      headers: { cookie: opCookie },
      body: { packageId: 'FREE', reason: 'Unauthorized test' },
    });
    expect(opFreeCode.status).toBe(403);

    // 7. OPERATOR CAN create normal CASH code and view unified reporting overview
    const opBasicCode = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/admin/cash-codes',
      headers: { cookie: opCookie },
      body: { packageId: 'BASIC' },
    });
    expect(opBasicCode.status).toBe(201);
    expect(opBasicCode.json().codeRecord.code).toMatch(/^\d{6}$/);

    const overviewRes = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/overview',
      headers: { cookie: opCookie },
    });
    expect(overviewRes.status).toBe(200);
    const overview = overviewRes.json();
    expect(overview.systemStatus.dataSource).toBe('admin-sqlite-payment-snapshot');
    expect(overview.systemStatus.cameraOnline).toBeNull();
    expect(overview.systemStatus.printerOnline).toBeNull();
    expect(overview.systemStatus.boothConnected).toBe(false);
    expect(overview.stats.activeCashCodesCount).toBe(1);
    expect(overviewRes.text).not.toContain(TEST_SESSION_SECRET);
    expect(overviewRes.text).not.toContain(TEST_ENCRYPTION_KEY);

    // 8. Read-only session snapshot, but live session mutation remains disabled
    const sessionsRes = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/sessions/active',
      headers: { cookie: opCookie },
    });
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.json()).toMatchObject({ sessions: [], readOnly: true });
    const sessionMutation = await dispatchHttp(adminServer, {
      method: 'POST', url: '/api/admin/sessions/example/end', headers: { cookie: opCookie },
    });
    expect(sessionMutation.status).toBe(501);

    // 9. SUPER_ADMIN can list users without leaking password hashes
    const saLogin = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/admin/auth/login',
      body: { username: 'owner_iso', password: 'OwnerStrongPassword!99' },
    });
    expect(saLogin.status).toBe(200);
    const saCookie = String(saLogin.headers['set-cookie'] || '').split(';')[0];

    const saUsers = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: saCookie },
    });
    expect(saUsers.status).toBe(200);
    expect(saUsers.json().users.length).toBe(2);
    expect(saUsers.text).not.toContain('$2a$');
    expect(saUsers.text).not.toContain('$2b$');
  });

  it('serves /api/catalog/sync read-only with strictly public fields and zero secret/path leaks', async () => {
    const postCatalog = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/catalog/sync',
    });
    expect(postCatalog.status).toBe(404);

    const res = await dispatchHttp(adminServer, { method: 'GET', url: '/api/catalog/sync' });
    expect(res.status).toBe(200);
    const json = res.json();

    expect(json.publicSettings.businessName).toBe('CekrekLabs');
    expect(typeof json.publicSettings.basicPrice).toBe('number');
    expect(typeof json.publicSettings.premiumPrice).toBe('number');
    expect(Array.isArray(json.customFrames)).toBe(true);
    expect(Array.isArray(json.filterOverrides)).toBe(true);

    expect(json.publicSettings.printerConfig).toBeUndefined();
    expect(json.publicSettings.cameraConfig).toBeUndefined();
    expect(res.text).not.toContain(TEST_SESSION_SECRET);
    expect(res.text).not.toContain(TEST_ENCRYPTION_KEY);
    expect(res.text).not.toContain(tmpDir);
    expect(res.text).not.toContain('BOOTH_OPERATOR_PIN');
  });

  it('keeps Admin Frame Art authoritative, seeds sticker/idol managed records once, and syncs only active rows', async () => {
    await createAdminUser({
      username: 'managed_owner',
      password: 'OwnerStrongPassword!99',
      displayName: 'Managed Owner',
      role: 'SUPER_ADMIN',
    });
    const login = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/admin/auth/login',
      body: { username: 'managed_owner', password: 'OwnerStrongPassword!99' },
    });
    const cookie = String(login.headers['set-cookie'] || '').split(';')[0];

    const [framesRes, stickersRes, idolsRes] = await Promise.all([
      dispatchHttp(adminServer, { method: 'GET', url: '/api/admin/frames', headers: { cookie } }),
      dispatchHttp(adminServer, { method: 'GET', url: '/api/admin/stickers', headers: { cookie } }),
      dispatchHttp(adminServer, { method: 'GET', url: '/api/admin/idols', headers: { cookie } }),
    ]);
    const frames = framesRes.json().frames;
    const stickers = stickersRes.json().stickers;
    const idols = idolsRes.json().idols;
    expect(frames).toEqual([]);
    expect(stickers.length).toBeGreaterThan(0);
    expect(idols.length).toBeGreaterThan(0);
    for (const items of [stickers, idols]) {
      expect(items.every((item) => item.origin === 'managed')).toBe(true);
      expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    }

    const managedSticker = stickers[0];
    const managedIdol = idols[0];
    for (const [route, body] of [
      [`/api/admin/stickers/${managedSticker.id}`, { name: 'Stiker Terkelola', isActive: false }],
      [`/api/admin/idols/${managedIdol.id}`, { name: 'Idol Terkelola', isActive: false }],
    ]) {
      const update = await dispatchHttp(adminServer, { method: 'PUT', url: route, headers: { cookie }, body });
      expect(update.status).toBe(200);
    }

    const afterUpdate = await dispatchHttp(adminServer, { method: 'GET', url: '/api/admin/frames', headers: { cookie } });
    expect(afterUpdate.json().frames).toEqual([]);
    const sync = await dispatchHttp(adminServer, { method: 'GET', url: '/api/catalog/sync' });
    expect(sync.json().customFrames).toEqual([]);
    expect(sync.json().customStickers.some((item) => item.id === managedSticker.id)).toBe(false);
    expect(sync.json().customIdols.some((item) => item.id === managedIdol.id)).toBe(false);
  });

  it('serves valid private gallery token from explicit CEKREKLABS_GALLERY_DIR and blocks invalid tokens and non-gallery routes', async () => {
    const validToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashGalleryToken(validToken);
    const sessionId = 'sess-iso-gallery-001';
    const sessionDir = path.join(galleryDir, 'sessions', sessionId);
    fs.mkdirSync(sessionDir, { recursive: true });
    const samplePng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    fs.writeFileSync(path.join(sessionDir, 'digital.png'), samplePng);
    fs.writeFileSync(path.join(sessionDir, 'framed-preview.png'), samplePng);

    const record = {
      tokenHash,
      sessionId,
      frameName: 'Classic 4 Slot',
      createdAt: Date.now() - 1000,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      galleryStatus: 'active',
      uploadStatus: 'ready',
      assets: [
        {
          key: 'framed-photo',
          kind: 'framed_photo',
          label: 'Foto Bingkai',
          filename: 'Framed-Photo.png',
          zipPath: 'CekrekLabs-Session/Framed-Photo.png',
          relPath: 'digital.png',
          mimeType: 'image/png',
          size: samplePng.length,
        },
      ],
    };
    fs.writeFileSync(
      path.join(galleryDir, 'galleries', `${tokenHash}.json`),
      JSON.stringify(record, null, 2),
    );

    const gh = await dispatchHttp(galleryServer, { method: 'GET', url: '/healthz' });
    expect(gh.status).toBe(200);

    const metaRes = await dispatchHttp(galleryServer, {
      method: 'GET',
      url: `/api/gallery/${validToken}`,
    });
    expect(metaRes.status).toBe(200);
    expect(metaRes.json().ok).toBe(true);
    expect(metaRes.json().gallery.sessionId).toBe(sessionId);
    expect(metaRes.json().gallery.assets.length).toBe(1);
    expect(metaRes.json().gallery.assets[0].thumbnailUrl).toBe(
      `/api/gallery/${validToken}/preview/framed-photo`,
    );

    const previewRes = await dispatchHttp(galleryServer, {
      method: 'GET',
      url: `/api/gallery/${validToken}/preview/framed-photo`,
    });
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers['content-type']).toBe('image/png');
    expect(previewRes.headers['cache-control']).toContain('private');
    expect(previewRes.buffer).toEqual(samplePng);

    const invalidPreviewRes = await dispatchHttp(galleryServer, {
      method: 'GET',
      url: `/api/gallery/${crypto.randomBytes(32).toString('base64url')}/preview/framed-photo`,
    });
    expect(invalidPreviewRes.status).toBe(404);

    const fileRes = await dispatchHttp(galleryServer, {
      method: 'GET',
      url: `/api/gallery/${validToken}/file/framed-photo`,
    });
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers['content-type']).toBe('image/png');
    expect(fileRes.buffer).toEqual(samplePng);

    const zipRes = await dispatchHttp(galleryServer, {
      method: 'GET',
      url: `/api/gallery/${validToken}/download-all`,
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers['content-type']).toBe('application/zip');
    expect(zipRes.buffer.subarray(0, 2).toString('ascii')).toBe('PK');

    const badShort = await dispatchHttp(galleryServer, {
      method: 'GET',
      url: '/api/gallery/short',
    });
    expect(badShort.status).toBe(404);

    const badUnknown = await dispatchHttp(galleryServer, {
      method: 'GET',
      url: `/api/gallery/${crypto.randomBytes(24).toString('base64url')}`,
    });
    expect(badUnknown.status).toBe(404);

    const uploadAttempt = await dispatchHttp(galleryServer, {
      method: 'POST',
      url: `/api/gallery/${validToken}`,
      body: { hack: true },
    });
    expect(uploadAttempt.status).toBe(405);

    for (const p of [
      '/',
      '/admin',
      '/admin/login',
      '/booth',
      '/frames',
      '/payment',
      '/api/admin/auth/me',
      '/api/catalog/sync',
      '/api/payments/config',
    ]) {
      const r = await dispatchHttp(galleryServer, { method: 'GET', url: p });
      expect(r.status).toBe(404);
    }
  });

  it('exposes gallery recovery link and path to authenticated admin for active galleries only', async () => {
    await createAdminUser({
      username: 'gallery_operator',
      password: 'OperatorStrongPassword!99',
      displayName: 'Gallery Operator',
      role: 'OPERATOR',
    });
    const login = await dispatchHttp(adminServer, {
      method: 'POST',
      url: '/api/admin/auth/login',
      body: { username: 'gallery_operator', password: 'OperatorStrongPassword!99' },
    });
    const cookie = String(login.headers['set-cookie'] || '').split(';')[0];

    const activeToken = crypto.randomBytes(32).toString('base64url');
    const activeHash = hashGalleryToken(activeToken);
    fs.writeFileSync(
      path.join(galleryDir, 'galleries', `${activeHash}.json`),
      JSON.stringify(
        {
          galleryToken: activeToken,
          tokenHash: activeHash,
          sessionId: 'sess-active-recovery',
          sessionCode: 'CL-261218-ABCD',
          frameName: 'Classic 4 Slot',
          createdAt: Date.now() - 2000,
          expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
          galleryStatus: 'active',
          uploadStatus: 'ready',
          publicUrl: `https://cekreklabs.lab-ilkom.my.id/gallery/${activeToken}`,
          localPath: `/gallery/${activeToken}`,
          assets: [],
        },
        null,
        2,
      ),
    );

    const expiredToken = crypto.randomBytes(32).toString('base64url');
    const expiredHash = hashGalleryToken(expiredToken);
    fs.writeFileSync(
      path.join(galleryDir, 'galleries', `${expiredHash}.json`),
      JSON.stringify(
        {
          galleryToken: expiredToken,
          tokenHash: expiredHash,
          sessionId: 'sess-expired-recovery',
          createdAt: Date.now() - 10 * 24 * 60 * 60 * 1000,
          expiresAt: Date.now() - 1000,
          galleryStatus: 'active',
          uploadStatus: 'ready',
          publicUrl: `https://cekreklabs.lab-ilkom.my.id/gallery/${expiredToken}`,
          localPath: `/gallery/${expiredToken}`,
          assets: [],
        },
        null,
        2,
      ),
    );

    const unauth = await dispatchHttp(adminServer, { method: 'GET', url: '/api/admin/galleries' });
    expect(unauth.status).toBe(401);

    const authed = await dispatchHttp(adminServer, {
      method: 'GET',
      url: '/api/admin/galleries',
      headers: { cookie },
    });
    expect(authed.status).toBe(200);
    const list = authed.json().galleries;
    const activeItem = list.find((g) => g.sessionId === 'sess-active-recovery');
    const expiredItem = list.find((g) => g.sessionId === 'sess-expired-recovery');

    expect(activeItem).toBeTruthy();
    expect(activeItem.publicUrl).toBe(`https://cekreklabs.lab-ilkom.my.id/gallery/${activeToken}`);
    expect(activeItem.localPath).toBe(`/gallery/${activeToken}`);
    expect(activeItem.sessionCode).toBe('CL-261218-ABCD');

    expect(expiredItem).toBeTruthy();
    expect(expiredItem.galleryStatus).toBe('expired');
    expect(expiredItem.publicUrl).toBeNull();
    expect(expiredItem.localPath).toBeNull();
  });

  it('allows only SUPER_ADMIN to delete one selected gallery and preserves every other gallery', async () => {
    const superUser = await createAdminUser({
      username: 'gallery_owner',
      password: 'OwnerStrongPassword!99',
      displayName: 'Gallery Owner',
      role: 'SUPER_ADMIN',
    });
    await createAdminUser({
      username: 'gallery_cashier',
      password: 'CashierStrongPassword!99',
      displayName: 'Gallery Cashier',
      role: 'OPERATOR',
      actor: superUser,
    });

    const login = async (username, password) => {
      const response = await dispatchHttp(adminServer, {
        method: 'POST',
        url: '/api/admin/auth/login',
        body: { username, password },
      });
      return String(response.headers['set-cookie'] || '').split(';')[0];
    };
    const ownerCookie = await login('gallery_owner', 'OwnerStrongPassword!99');
    const cashierCookie = await login('gallery_cashier', 'CashierStrongPassword!99');

    const createGalleryFixture = (sessionId) => {
      const token = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashGalleryToken(token);
      const sessionDir = path.join(galleryDir, 'sessions', sessionId);
      fs.mkdirSync(sessionDir, { recursive: true });
      fs.writeFileSync(path.join(sessionDir, 'digital.png'), Buffer.from('photo'));
      const recordPath = path.join(galleryDir, 'galleries', `${tokenHash}.json`);
      fs.writeFileSync(
        recordPath,
        JSON.stringify({
          galleryToken: token,
          tokenHash,
          sessionId,
          createdAt: Date.now(),
          expiresAt: Date.now() + 86_400_000,
          galleryStatus: 'active',
          uploadStatus: 'ready',
          assets: [],
        }),
      );
      return { tokenHash, sessionDir, recordPath };
    };

    const target = createGalleryFixture('sess-delete-target');
    const survivor = createGalleryFixture('sess-delete-survivor');

    const denied = await dispatchHttp(adminServer, {
      method: 'DELETE',
      url: `/api/admin/galleries/${target.tokenHash}`,
      headers: { cookie: cashierCookie },
    });
    expect(denied.status).toBe(403);
    expect(fs.existsSync(target.recordPath)).toBe(true);

    const deleted = await dispatchHttp(adminServer, {
      method: 'DELETE',
      url: `/api/admin/galleries/${target.tokenHash}`,
      headers: { cookie: ownerCookie },
    });
    expect(deleted.status).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });
    expect(fs.existsSync(target.recordPath)).toBe(false);
    expect(fs.existsSync(target.sessionDir)).toBe(false);
    expect(fs.existsSync(survivor.recordPath)).toBe(true);
    expect(fs.existsSync(survivor.sessionDir)).toBe(true);
  });

  it('mounts gallery storage writable only in admin-api so authenticated deletion can work', () => {
    const compose = fs.readFileSync(
      path.resolve(process.cwd(), 'deploy/docker-compose.services.yml'),
      'utf8',
    );
    const adminBlock = compose.split(/^  gallery-api:/m)[0];
    const galleryBlock = compose.split(/^  gallery-api:/m)[1];

    expect(adminBlock).toMatch(/HOST_GALLERY_HDD_DIR[^\n]*:\/app\/\.gallery-runtime(?:\s|$)/);
    expect(adminBlock).not.toMatch(/HOST_GALLERY_HDD_DIR[^\n]*:\/app\/\.gallery-runtime:ro/);
    expect(galleryBlock).toMatch(/HOST_GALLERY_HDD_DIR[^\n]*:\/app\/\.gallery-runtime:ro/);
  });

  it('strictly blocks all booth, camera, printer, media, SMTP, and internal payment routes on BOTH public servers', async () => {
    const blockedRoutes = [
      ['GET', '/api/booth/health'],
      ['POST', '/api/booth/print'],
      ['POST', '/api/booth/live-video'],
      ['POST', '/api/booth/operator-pin'],
      ['POST', '/api/booth/email'],
      ['GET', '/api/admin/camera'],
      ['PUT', '/api/admin/camera'],
      ['GET', '/api/admin/printer'],
      ['PUT', '/api/admin/printer'],
      ['POST', '/api/admin/printer/test'],
      ['GET', '/api/payments/config'],
      ['POST', '/api/payments/orders'],
      ['POST', '/api/webhooks/fintar'],
    ];

    for (const [method, routePath] of blockedRoutes) {
      const rAdmin = await dispatchHttp(adminServer, { method, url: routePath });
      expect(rAdmin.status, `adminPublicServer should block ${method} ${routePath}`).toBe(404);

      const rGallery = await dispatchHttp(galleryServer, { method, url: routePath });
      expect(rGallery.status, `galleryPublicServer should block ${method} ${routePath}`).toBe(404);
    }
  });

  it('verifies static module isolation: public admin and gallery entrypoints never import boothService or ffmpegService', () => {
    const adminPublicSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'server/adminPublicServer.mjs'),
      'utf8',
    );
    const galleryPublicSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'server/galleryPublicServer.mjs'),
      'utf8',
    );
    const galleryStoreSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'server/galleryStore.mjs'),
      'utf8',
    );

    for (const src of [adminPublicSrc, galleryPublicSrc, galleryStoreSrc]) {
      expect(src).not.toMatch(/from\s+['"]\.\/boothService\.mjs['"]/);
      expect(src).not.toMatch(/from\s+['"]\.\/ffmpegService\.mjs['"]/);
      expect(src).not.toMatch(/from\s+['"]\.\/paymentService\.mjs['"]/);
    }
  });
});

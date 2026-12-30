// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No repository .env reads or accidental payment/hardware initialization in this suite.
vi.mock('../../server/envLoader.mjs', () => ({ loadServerEnv: vi.fn(), syncServerEnvIfChanged: vi.fn() }));
vi.mock('../../server/paymentService.mjs', () => { throw new Error('Isolated admin imported paymentService'); });
import { createAdminPublicServer } from '../../server/adminPublicServer.mjs';
import { createAdminUser } from '../../server/adminAuth.mjs';
import { resetAdminDbCacheForTesting } from '../../server/adminDb.mjs';
import { createCashPaymentCode } from '../../server/cashCodeService.mjs';

const PAID_AT = Date.parse('2026-12-20T12:00:00Z');
const PRIVATE = 'PRIVATE-CUSTOMER-TOKEN-SENTINEL';

describe('production isolated admin payment snapshots', () => {
  let root, payments, server, base, cookie;
  const writeOrder = (id, extra = {}) => fs.writeFileSync(path.join(payments, 'orders', `${id}.json`), JSON.stringify({
    orderId: id, packageId: 'BASIC', amount: 27000, status: 'succeeded', paymentMethod: 'QRIS',
    mode: 'live', createdAt: PAID_AT, paidAt: PAID_AT, sessionConsumed: true,
    paidSessionPlainToken: PRIVATE, customer: { name: PRIVATE, email: PRIVATE }, ...extra,
  }));
  const request = (url, options = {}) => fetch(`${base}${url}`, { ...options, headers: { cookie, ...options.headers } });
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-payment-snapshot-'));
    payments = path.join(root, 'payment-runtime', 'payments');
    fs.mkdirSync(path.join(payments, 'orders'), { recursive: true });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FINTAR_MODE', 'live');
    vi.stubEnv('CEKREKLABS_PAYMENT_RUNTIME_DIR', payments);
    vi.stubEnv('CEKREKLABS_ADMIN_DB_PATH', path.join(root, 'admin', 'db.sqlite'));
    vi.stubEnv('CEKREKLABS_ADMIN_UPLOADS_DIR', path.join(root, 'uploads'));
    vi.stubEnv('CEKREKLABS_GALLERY_DIR', path.join(root, 'gallery'));
    vi.stubEnv('ADMIN_SESSION_SECRET', 'test-only-session-secret-0123456789abcdef');
    vi.stubEnv('ADMIN_ENCRYPTION_KEY', 'test-only-encryption-key-0123456789abcdef');
    vi.stubEnv('ADMIN_COOKIE_SECURE', 'false');
    resetAdminDbCacheForTesting();
    await createAdminUser({ username: 'snapshot_owner', password: 'StrongSnapshotPassword!99', displayName: 'Snapshot Owner', role: 'SUPER_ADMIN' });
    server = createAdminPublicServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${base}/api/admin/auth/login`, { method: 'POST', body: JSON.stringify({ username: 'snapshot_owner', password: 'StrongSnapshotPassword!99' }) });
    expect(login.status).toBe(200);
    cookie = login.headers.get('set-cookie').split(';')[0];
  });
  afterEach(async () => {
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
    resetAdminDbCacheForTesting();
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('includes QRIS and cash exactly once in filters, revenue, CSV/XLSX and read-only sessions', async () => {
    const cash = await createCashPaymentCode({ packageId: 'BASIC', actor: { id: 'test', username: 'test', displayName: 'Test', role: 'SUPER_ADMIN' } });
    const cashRows = (await (await request('/api/admin/transactions')).json()).transactions;
    expect(cashRows).toHaveLength(1);
    writeOrder('cash-linked', { paymentMethod: 'CASH', status: 'cash_paid', cashTransactionId: cashRows[0].id });
    writeOrder('qris-live', { paidSessionId: 'session-qris', sessionConsumed: false, sessionStartedAt: PAID_AT, sessionExpiresAt: PAID_AT + 600000 });
    writeOrder('qris-test', { mode: 'test', amount: 30000, packageId: 'PREMIUM' });
    writeOrder('qris-pending', { status: 'pending', amount: 1000 });
    writeOrder('qris-overtime', { transactionType: 'OVERTIME', amount: 5000 });
    writeOrder('qris-filter', { transactionType: 'FILTER_UPGRADE', amount: 3000 });
    const before = fs.readdirSync(path.join(payments, 'orders')).map(name => [name, fs.readFileSync(path.join(payments, 'orders', name), 'utf8')]);
    const all = await (await request('/api/admin/transactions')).json();
    expect(all.transactions).toHaveLength(6);
    expect(all.transactions.filter(tx => tx.paymentMethod === 'CASH')).toHaveLength(1);
    expect(JSON.stringify(all)).not.toContain(PRIVATE);
    expect(all.dataSource).toBe('admin-sqlite-payment-snapshot');
    const query = 'mode=live&method=QRIS&from=2026-12-20&to=2026-12-20';
    const filtered = await (await request(`/api/admin/transactions?${query}`)).json();
    expect(filtered.transactions.map(tx => tx.id).sort()).toEqual(['qris-live', 'qris-pending']);
    const csv = await (await request(`/api/admin/transactions/export?${query}&format=csv`)).text();
    expect(csv.trim().split('\r\n')).toHaveLength(3);
    expect(csv).toContain('qris-live');
    expect(csv).not.toContain('qris-test');
    const xlsx = Buffer.from(await (await request(`/api/admin/transactions/export?${query}&format=xlsx`)).arrayBuffer());
    expect(xlsx.subarray(0, 2).toString()).toBe('PK');
    // The existing lossless ZIP writer stores uncompressed XML entries.
    const xml = xlsx.toString();
    expect(xml.match(/<row r=/g)).toHaveLength(3);
    expect(xml).toContain('qris-live');
    expect(xml).not.toContain('qris-test');
    const overview = await (await request('/api/admin/overview?mode=live')).json();
    expect(overview.stats).toMatchObject({ totalRevenue: cashRows[0].amount + 35000, qrisRevenue: 27000, cashRevenue: cashRows[0].amount, overtimeRevenue: 5000, filterUpgradeRevenue: 3000, totalCustomers: 2, activeSessionsCount: 1 });
    expect(overview.systemStatus).toMatchObject({ boothConnected: false, cameraOnline: null, printerOnline: null });
    const sessions = await (await request('/api/admin/sessions/active')).json();
    expect(sessions.sessions.map(s => s.sessionId)).toEqual(['session-qris']);
    expect(JSON.stringify(sessions)).not.toContain(PRIVATE);
    for (const action of ['extend', 'waive-overtime', 'end']) expect((await request(`/api/admin/sessions/session-qris/${action}`, { method: 'POST' })).status).toBe(501);
    for (const url of ['/api/payments/orders', '/api/booth/health', '/api/admin/camera', '/api/admin/printer']) expect((await request(url)).status).toBe(404);
    expect((await fetch(`${base}/api/admin/transactions`)).status).toBe(401);
    expect(fs.readdirSync(path.join(payments, 'orders')).map(name => [name, fs.readFileSync(path.join(payments, 'orders', name), 'utf8')])).toEqual(before);
    expect(cash.code).toBeTruthy();
  });

  it('boots the unmocked production public wrapper in a disposable cwd with forbidden module import guards', () => {
    writeOrder('production-paid');
    const wrapper = new URL('../../server/adminPublicServer.mjs', import.meta.url).href;
    const auth = new URL('../../server/adminAuth.mjs', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { registerHooks } from 'node:module';
      import { syncBuiltinESMExports } from 'node:module';
      registerHooks({ resolve(specifier, context, nextResolve) {
        assert(!/(?:paymentService|boothService|ffmpegService|galleryService)\\.mjs$/.test(specifier), 'Forbidden service import: ' + specifier);
        return nextResolve(specifier, context);
      }});
      const originalRead = fs.readFileSync;
      fs.readFileSync = function(file, ...args) {
        assert(!String(file).endsWith('/.env'), 'Forbidden .env read');
        return originalRead.call(this, file, ...args);
      };
      syncBuiltinESMExports();
      const { createAdminUser } = await import(${JSON.stringify(auth)});
      await createAdminUser({ username: 'production_test', password: 'DisposableProductionPassword!99', displayName: 'Test', role: 'SUPER_ADMIN' });
      const { createAdminPublicServer } = await import(${JSON.stringify(wrapper)});
      const server = createAdminPublicServer();
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      try {
        const base = 'http://127.0.0.1:' + server.address().port;
        const login = await fetch(base + '/api/admin/auth/login', { method: 'POST', body: JSON.stringify({ username: 'production_test', password: 'DisposableProductionPassword!99' }) });
        assert.equal(login.status, 200);
        const headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
        const tx = await fetch(base + '/api/admin/transactions', { headers });
        assert.equal(tx.status, 200);
        const body = await tx.json();
        assert.deepEqual(body.transactions.map(tx => tx.id), ['production-paid']);
        const overview = await (await fetch(base + '/api/admin/overview', { headers })).json();
        assert.equal(overview.stats.qrisRevenue, 27000);
        assert.equal(overview.systemStatus.boothConnected, false);
        console.log('production-wrapper-ok');
      } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
    `], {
      cwd: root, timeout: 15000, encoding: 'utf8',
      env: {
        PATH: process.env.PATH, NODE_ENV: 'production', FINTAR_MODE: 'live',
        CEKREKLABS_PAYMENT_RUNTIME_DIR: payments,
        CEKREKLABS_ADMIN_DB_PATH: path.join(root, 'child-admin', 'db.sqlite'),
        CEKREKLABS_ADMIN_UPLOADS_DIR: path.join(root, 'child-uploads'),
        CEKREKLABS_GALLERY_DIR: path.join(root, 'child-gallery'),
        ADMIN_SESSION_SECRET: 'disposable-production-session-0123456789abcdef',
        ADMIN_ENCRYPTION_KEY: 'disposable-production-encryption-0123456789abcdef',
        ADMIN_COOKIE_SECURE: 'false',
      },
    });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    expect(child.stdout).toContain('production-wrapper-ok');
    expect(fs.readdirSync(payments)).toEqual(['orders']);
  });

  it('ignores malformed, temporary, oversized, mismatched and symlink records; observes atomic replacements without writing', async () => {
    writeOrder('valid');
    const orders = path.join(payments, 'orders');
    fs.writeFileSync(path.join(orders, 'broken.json'), '{');
    fs.writeFileSync(path.join(orders, 'not-order.json'), 'null');
    fs.writeFileSync(path.join(orders, 'oversized.json'), ' '.repeat(1024 * 1024 + 1));
    fs.writeFileSync(path.join(orders, 'other.json'), JSON.stringify({ orderId: 'mismatched' }));
    fs.writeFileSync(path.join(orders, 'valid.json.tmp-123'), JSON.stringify({ orderId: 'temporary' }));
    fs.writeFileSync(path.join(root, 'outside.json'), JSON.stringify({ orderId: 'escaped' }));
    fs.symlinkSync(path.join(root, 'outside.json'), path.join(orders, 'escaped.json'));
    expect((await (await request('/api/admin/transactions')).json()).transactions.map(tx => tx.id)).toEqual(['valid']);
    writeOrder('valid', { status: 'pending' });
    expect((await (await request('/api/admin/transactions')).json()).transactions[0].status).toBe('PENDING');
    vi.stubEnv('CEKREKLABS_PAYMENT_RUNTIME_DIR', path.join(root, 'missing'));
    expect((await (await request('/api/admin/transactions')).json()).transactions).toEqual([]);
    expect(fs.existsSync(path.join(root, 'missing'))).toBe(false);
    vi.stubEnv('CEKREKLABS_PAYMENT_RUNTIME_DIR', '');
    expect((await (await request('/api/admin/transactions')).json()).transactions).toEqual([]);
  });
});

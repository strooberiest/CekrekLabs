// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

// Runtime paths are resolved at import: never point these tests at booth data.
const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'cekreklabs-overtime-'));
let payment;
let cash;
let db;
const actor = { id: 'test-operator', role: 'SUPER_ADMIN', displayName: 'Test' };
beforeEach(async () => {
  vi.stubEnv('CEKREKLABS_PAYMENT_RUNTIME_DIR', path.join(runtime, 'payments'));
  vi.stubEnv('CEKREKLABS_ADMIN_DB_PATH', path.join(runtime, 'admin.sqlite'));
  vi.stubEnv('ADMIN_ENCRYPTION_KEY', 'disposable-overtime-encryption-key-0123456789');
  vi.stubEnv('VITEST_ENFORCE_PAYMENT', 'true');
  vi.stubEnv('PAYMENT_ENABLED', 'true');
  vi.resetModules();
  payment = await import('../../server/paymentService.mjs');
  cash = await import('../../server/cashCodeService.mjs');
  db = await import('../../server/adminDb.mjs');
});
afterEach(() => {
  db.resetAdminDbCacheForTesting();
  vi.unstubAllEnvs();
  fs.rmSync(runtime, { recursive: true, force: true });
});
function parent() {
  const { unlockedSession } = payment.mintCashCodeBoothSession({ packageId: 'BASIC', amount: 27000 });
  const file = path.join(runtime, 'payments', 'orders', `${unlockedSession.orderId}.json`);
  const order = JSON.parse(fs.readFileSync(file, 'utf8'));
  order.sessionStartedAt = Date.now() - 930000;
  order.sessionExpiresAt = Date.now() - 330000;
  fs.writeFileSync(file, JSON.stringify(order));
  return { unlockedSession, file };
}
describe('overtime lifecycle: disposable payment and admin runtimes, no provider/printing', () => {
  it('refuses premature consumption, keeps admin cash code available, then settles and consumes once', async () => {
    const { unlockedSession: s } = parent();
    expect(payment.consumePaidOrderForSession({ orderId: s.orderId, paidSessionToken: s.paidSessionToken, boothSessionId: s.sessionId })).toBe(false);
    expect(payment.loadOrderById(s.orderId).sessionConsumed).toBe(false);
    const code = await cash.createCashPaymentCode({ packageId: 'OVERTIME', targetSessionId: s.sessionId, actor });
    expect(code).toBeTruthy();
    const redeemed = await cash.redeemCashCode({ rawCode: code.code, expectedPackageId: 'OVERTIME', targetSessionId: s.sessionId });
    expect(redeemed).toMatchObject({ ok: true, type: 'OVERTIME', overtimePaymentStatus: 'paid' });
    const replay = await cash.redeemCashCode({ rawCode: code.code, expectedPackageId: 'OVERTIME', targetSessionId: s.sessionId });
    expect(replay).toMatchObject({ ok: false, statusCode: 409 });
    expect(payment.checkOvertimeLockForOrder(s.orderId).locked).toBe(false);
    const bound = payment.verifyAndBindPaidOrderForBoothSession({ orderId: s.orderId, paidSessionToken: s.paidSessionToken, boothSessionId: s.sessionId });
    expect(bound.ok).toBe(true);
    expect(payment.consumePaidOrderForSession({ boothSessionId: s.sessionId })).toBe(true);
    const consumedAt = payment.loadOrderById(s.orderId).consumedAt;
    expect(payment.consumePaidOrderForSession({ boothSessionId: s.sessionId })).toBe(true);
    expect(payment.loadOrderById(s.orderId).consumedAt).toBe(consumedAt);
  });
  it('refuses booth-bound consumption while surcharge is unpaid', () => {
    const { unlockedSession: s, file } = parent();
    const order = JSON.parse(fs.readFileSync(file, 'utf8'));
    order.boundBoothSessionId = s.sessionId;
    fs.writeFileSync(file, JSON.stringify(order));
    expect(payment.consumePaidOrderForSession({ boothSessionId: s.sessionId })).toBe(false);
    expect(payment.loadOrderById(s.orderId).sessionConsumed).toBe(false);
  });
  it('uses canonical overtime lock and admin waiver for the original session', () => {
    const { unlockedSession: s } = parent();
    expect(payment.isSessionOvertimeUnpaid(s.sessionId)).toBe(true);
    payment.waiveOvertimeForSession(s.sessionId, 'Test');
    expect(payment.loadOrderById(s.orderId).overtimePaymentStatus).toBe('waived');
    expect(payment.checkOvertimeLockForOrder(s.orderId).locked).toBe(false);
    expect(payment.isSessionOvertimeUnpaid(s.sessionId)).toBe(false);
  });
  it('rejects duplicate admin surcharge codes using canonical paid status, not only legacy status', async () => {
    const { unlockedSession: s, file } = parent();
    const order = JSON.parse(fs.readFileSync(file, 'utf8'));
    order.overtimePaymentStatus = 'paid';
    order.overtimeFeeStatus = 'NONE';
    fs.writeFileSync(file, JSON.stringify(order));
    await expect(cash.createCashPaymentCode({ packageId: 'OVERTIME', targetSessionId: s.sessionId, actor })).rejects.toMatchObject({ statusCode: 409 });
  });
});

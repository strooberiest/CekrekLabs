// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

let runtime;
let payment;
let cash;
let db;
beforeEach(async () => {
  runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'cekreklabs-parent-lookup-'));
  vi.stubEnv('CEKREKLABS_PAYMENT_RUNTIME_DIR', path.join(runtime, 'payments'));
  vi.stubEnv('CEKREKLABS_ADMIN_DB_PATH', path.join(runtime, 'admin.sqlite'));
  vi.stubEnv('ADMIN_ENCRYPTION_KEY', 'disposable-parent-lookup-encryption-key-012345');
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
function withChild(status) {
  const { unlockedSession: s } = payment.mintCashCodeBoothSession({ packageId: 'BASIC', amount: 27000 });
  const parentPath = path.join(runtime, 'payments', 'orders', `${s.orderId}.json`);
  const parent = JSON.parse(fs.readFileSync(parentPath, 'utf8'));
  parent.sessionStartedAt = Date.now() - 930000;
  parent.sessionExpiresAt = Date.now() - 330000;
  parent.overtimePaymentStatus = 'pending';
  parent.createdAt = Date.now() - 10000;
  fs.writeFileSync(parentPath, JSON.stringify(parent));
  const child = {
    orderId: 'ord_ot_shadow_test', transactionType: 'OVERTIME', packageId: 'OVERTIME',
    parentOrderId: parent.orderId, paidSessionId: parent.paidSessionId,
    status, amount: 5000, createdAt: Date.now(),
  };
  fs.writeFileSync(path.join(runtime, 'payments', 'orders', `${child.orderId}.json`), JSON.stringify(child));
  return { s, child };
}
describe('overtime parent lookup with a newer QRIS child', () => {
  it('allows CASH-code creation against the authorized parent while QRIS is pending', async () => {
    const { s } = withChild('pending');
    await expect(cash.createCashPaymentCode({
      packageId: 'OVERTIME', targetSessionId: s.sessionId,
      actor: { id: 'test', role: 'SUPER_ADMIN', displayName: 'Test' },
    })).resolves.toBeTruthy();
    expect(payment.isSessionOvertimeUnpaid(s.sessionId)).toBe(true);
  });
  it('settles CASH on the parent rather than overwriting the QRIS child', () => {
    const { s, child } = withChild('succeeded');
    payment.unlockOvertimeViaCashCode({ sessionId: s.sessionId, amount: 5000 });
    expect(payment.loadOrderById(s.orderId).overtimePaymentStatus).toBe('paid');
    expect(payment.loadOrderById(child.orderId).overtimePaymentStatus).toBeUndefined();
  });
  it('applies waiver to the parent and clears its overtime lock', () => {
    const { s, child } = withChild('pending');
    payment.waiveOvertimeForSession(s.sessionId, 'Test');
    expect(payment.loadOrderById(s.orderId).overtimePaymentStatus).toBe('waived');
    expect(payment.loadOrderById(child.orderId).overtimePaymentStatus).toBeUndefined();
    expect(payment.checkOvertimeLockForOrder(s.orderId).locked).toBe(false);
  });
});

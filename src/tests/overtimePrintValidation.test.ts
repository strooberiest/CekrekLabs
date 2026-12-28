import { afterEach, describe, expect, it, vi } from 'vitest';
import { stopSessionTimerOnBackend } from '../features/payments/paymentApi';

afterEach(() => vi.unstubAllGlobals());
const session = { orderId: 'test-paid-order', paidSessionToken: 'test-token', sessionId: 'test-session' };
describe('authoritative pre-print overtime validation', () => {
  it('returns the overtime gate instead of treating HTTP 402 as successful authorization', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 402, json: async () => ({ code: 'OVERTIME_PAYMENT_REQUIRED' }) }));
    await expect(stopSessionTimerOnBackend(session)).resolves.toEqual({ blockedByOvertime: true });
  });
  it('fails closed when validation is unreachable or session authentication fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(stopSessionTimerOnBackend(session)).rejects.toThrow('offline');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'invalid token' }) }));
    await expect(stopSessionTimerOnBackend(session)).rejects.toThrow('invalid token');
  });
  it('unlocks print only after the backend accepts the stopped timer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ timerStoppedAt: 123 }) }));
    await expect(stopSessionTimerOnBackend(session)).resolves.toEqual({ blockedByOvertime: false });
  });
});

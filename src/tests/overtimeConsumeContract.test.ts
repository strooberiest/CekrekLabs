import { afterEach, describe, expect, it, vi } from 'vitest';
import { consumePaidSessionOnBackend } from '../features/payments/paymentApi';
afterEach(() => vi.unstubAllGlobals());
describe('paid-session consumption contract', () => {
  it('rejects a server refusal rather than allowing the caller to reset the photo session', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ consumed: false }) }));
    await expect(consumePaidSessionOnBackend({ orderId: 'ord_contract_test', paidSessionToken: 'test-token' })).rejects.toThrow();
  });
  it('accepts only a confirmed consumed response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ consumed: true }) }));
    await expect(consumePaidSessionOnBackend({ orderId: 'ord_contract_test', paidSessionToken: 'test-token' })).resolves.toBeUndefined();
  });
});

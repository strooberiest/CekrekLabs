import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { OvertimePaymentModal } from '../components/OvertimePaymentModal';

const createOrResumeOvertimeOrder = vi.fn();
const pollOvertimeOrderStatus = vi.fn();
const toDataURL = vi.fn();
const toString = vi.fn();

vi.mock('../features/payments/paymentApi', () => ({
  createOrResumeOvertimeOrder: (...args: unknown[]) => createOrResumeOvertimeOrder(...args),
  pollOvertimeOrderStatus: (...args: unknown[]) => pollOvertimeOrderStatus(...args),
  operatorConfirmCashOvertime: vi.fn(),
  operatorWaiveOvertimeFee: vi.fn(),
  redeemCashPaymentCode: vi.fn(),
}));

vi.mock('qrcode', () => ({
  default: {
    toDataURL: (...args: unknown[]) => toDataURL(...args),
    toString: (...args: unknown[]) => toString(...args),
  },
}));

function makeOvertimeOrder(qrString: string | null) {
  const expiresAtMs = Date.now() + 5 * 60_000;
  return {
    orderId: 'ord_ot_test_01',
    externalId: 'CL-OVERTIME-TEST',
    fintarTransactionId: 'payreq_test_01',
    packageId: 'PREMIUM',
    packageName: 'Biaya Tambahan Waktu (Overtime)',
    amount: 5000,
    currency: 'IDR',
    durationSeconds: 900,
    filterEnabled: true,
    mode: 'test',
    status: 'pending',
    qrString,
    instructions: null,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
    paidAt: null,
    sessionConsumed: false,
    latePaidNeedsRecovery: false,
    customer: { name: 'Pelanggan', email: null, phone: null },
  };
}

describe('OvertimePaymentModal QR terminal states', () => {
  beforeEach(() => {
    createOrResumeOvertimeOrder.mockReset();
    pollOvertimeOrderStatus.mockReset();
    toDataURL.mockReset();
    toString.mockReset();
  });

  afterEach(() => {
    vi.clearAllTimers();
  });

  it('shows an actionable error instead of spinning forever when pending order has no QR payload', async () => {
    createOrResumeOvertimeOrder.mockResolvedValue({
      alreadyPaid: false,
      reusedPendingOrder: false,
      overtimeStatus: 'pending',
      order: makeOvertimeOrder(null),
    });

    render(
      <OvertimePaymentModal
        orderId="ord_parent_01"
        paidSessionToken="tok_parent_01"
        sessionId="bp_parent_01"
        totalUsageSeconds={1200}
      />,
    );

    expect(await screen.findByTestId('overtime-qris-render-error')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/data QRIS tidak diterima/i);
    expect(screen.queryByText('Memuat QRIS...')).toBeNull();
  });

  it('uses SVG fallback when PNG generation fails', async () => {
    createOrResumeOvertimeOrder.mockResolvedValue({
      alreadyPaid: false,
      reusedPendingOrder: false,
      overtimeStatus: 'pending',
      order: makeOvertimeOrder('000201010212TESTQRIS6304ABCD'),
    });
    toDataURL.mockRejectedValue(new Error('canvas unavailable'));
    toString.mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

    render(
      <OvertimePaymentModal
        orderId="ord_parent_01"
        paidSessionToken="tok_parent_01"
        sessionId="bp_parent_01"
        totalUsageSeconds={1200}
      />,
    );

    const image = await screen.findByTestId('overtime-qris-image');
    await waitFor(() => expect(image.getAttribute('src')).toMatch(/^data:image\/svg\+xml/));
    expect(screen.queryByTestId('overtime-qris-render-error')).toBeNull();
  });
});

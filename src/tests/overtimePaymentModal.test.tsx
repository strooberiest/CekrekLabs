import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OvertimePaymentModal } from '../components/OvertimePaymentModal';

const createOrResumeOvertimeOrder = vi.fn();
const pollOvertimeOrderStatus = vi.fn();
const redeemCashPaymentCode = vi.fn();
const toDataURL = vi.fn();
const toString = vi.fn();

vi.mock('../features/payments/paymentApi', () => ({
  createOrResumeOvertimeOrder: (...args: unknown[]) => createOrResumeOvertimeOrder(...args),
  pollOvertimeOrderStatus: (...args: unknown[]) => pollOvertimeOrderStatus(...args),
  operatorConfirmCashOvertime: vi.fn(),
  operatorWaiveOvertimeFee: vi.fn(),
  redeemCashPaymentCode: (...args: unknown[]) => redeemCashPaymentCode(...args),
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
    redeemCashPaymentCode.mockReset();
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

  it('terminates loading and offers retry when QRIS transaction creation fails', async () => {
    createOrResumeOvertimeOrder.mockRejectedValue(
      new Error('QRIS belum dapat dibuat. Silakan coba lagi atau gunakan CASH.'),
    );

    render(
      <OvertimePaymentModal
        orderId="ord_parent_01"
        paidSessionToken="tok_parent_01"
        sessionId="bp_parent_01"
        totalUsageSeconds={1200}
      />,
    );

    expect(await screen.findByTestId('overtime-qris-create-error')).toBeInTheDocument();
    expect(screen.queryByText('Memuat QRIS...')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /coba buat qris lagi/i }));
    await waitFor(() => expect(createOrResumeOvertimeOrder).toHaveBeenCalledTimes(2));
  });

  it('supports pasting 6-digit overtime CASH code and submitting with Enter', async () => {
    createOrResumeOvertimeOrder.mockResolvedValue({
      alreadyPaid: false,
      reusedPendingOrder: false,
      overtimeStatus: 'pending',
      order: makeOvertimeOrder('000201010212TESTQRIS6304ABCD'),
    });
    toDataURL.mockResolvedValue('data:image/png;base64,iVBORw0KGgo=');
    redeemCashPaymentCode.mockResolvedValue({
      ok: true,
      type: 'OVERTIME',
      overtimePaymentStatus: 'paid',
    });

    render(
      <OvertimePaymentModal
        orderId="ord_parent_01"
        paidSessionToken="tok_parent_01"
        sessionId="bp_parent_01"
        totalUsageSeconds={1200}
      />,
    );

    fireEvent.click(screen.getByTestId('overtime-tab-cash'));
    const input = screen.getByTestId('overtime-cash-code-input') as HTMLInputElement;

    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: { getData: () => '48-29 10' },
    });
    window.dispatchEvent(pasteEvent);

    await waitFor(() => expect(input.value).toBe('482910'));

    fireEvent.keyDown(window, { key: 'Enter' });

    await waitFor(() =>
      expect(redeemCashPaymentCode).toHaveBeenCalledWith({
        code: '482910',
        packageId: 'OVERTIME',
        sessionId: 'bp_parent_01',
      }),
    );
    expect(await screen.findByTestId('overtime-payment-success')).toBeInTheDocument();
  });
});

import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { BrickButton, BrickStud, getBrickColorSpec } from './brick-system';
import {
  formatPackagePriceIdr,
  formatRemainingSeconds,
  OVERTIME_FEE_IDR,
} from '../features/packages/packages';
import {
  createOrResumeOvertimeOrder,
  operatorWaiveOvertimeFee,
  pollOvertimeOrderStatus,
  type PublicPaymentOrder,
} from '../features/payments/paymentApi';
import { useSessionStore } from '../state/session';

interface OvertimePaymentModalProps {
  orderId: string;
  paidSessionToken: string;
  overtimeFee?: number;
  totalUsageSeconds: number;
  onSettled?: (status: 'paid' | 'waived') => void;
}

/**
 * Automatic LEGO-styled Fintar Dynamic QRIS Overtime Payment Modal (Rp5.000).
 * - Appears automatically once session usage exceeds 15 minutes (timer past -05:00).
 * - Creates/reuses ONE single-charge Fintar QRIS transaction of Rp5.000 (`transactionType: 'OVERTIME'`).
 * - Provides NO customer bypass button; only verified Fintar payment or PIN-authenticated operator waiver unlocks printing.
 * - Never resets the session timer, never creates a new session, never changes package.
 */
export const OvertimePaymentModal: React.FC<OvertimePaymentModalProps> = ({
  orderId,
  paidSessionToken,
  overtimeFee = OVERTIME_FEE_IDR,
  totalUsageSeconds,
  onSettled,
}) => {
  const setOvertimePaymentState = useSessionStore((s) => s.setOvertimePaymentState);

  const [otOrder, setOtOrder] = useState<PublicPaymentOrder | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settledStatus, setSettledStatus] = useState<'paid' | 'waived' | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Operator PIN waiver sub-panel
  const [operatorOpen, setOperatorOpen] = useState(false);
  const [operatorPin, setOperatorPin] = useState('');
  const [operatorReason, setOperatorReason] = useState('');
  const [operatorBusy, setOperatorBusy] = useState(false);
  const [operatorError, setOperatorError] = useState<string | null>(null);

  const initStartedRef = useRef(false);
  const settledHandledRef = useRef(false);

  const handleSettled = useCallback(
    (status: 'paid' | 'waived', otOrderId?: string | null) => {
      if (settledHandledRef.current) return;
      settledHandledRef.current = true;
      setSettledStatus(status);
      setOvertimePaymentState({
        overtimePaymentStatus: status,
        overtimeOrderId: otOrderId ?? otOrder?.orderId ?? null,
        overtimeFee,
      });
      window.setTimeout(() => {
        onSettled?.(status);
      }, 1600);
    },
    [onSettled, otOrder?.orderId, overtimeFee, setOvertimePaymentState],
  );

  const loadOrCreateOvertimeQr = useCallback(
    async (replaceExpired = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await createOrResumeOvertimeOrder({
          orderId,
          paidSessionToken,
          replaceExpired,
        });
        if (res.alreadyPaid || res.overtimeStatus === 'paid' || res.overtimeStatus === 'waived') {
          const finalStatus = res.overtimeStatus === 'waived' ? 'waived' : 'paid';
          handleSettled(finalStatus, res.order?.orderId ?? null);
          return;
        }
        if (res.order) {
          setOtOrder(res.order);
          setOvertimePaymentState({
            overtimePaymentStatus: 'pending',
            overtimeOrderId: res.order.orderId,
            overtimeFee: res.order.amount || overtimeFee,
          });
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Gagal membuat kode QRIS biaya tambahan.',
        );
      } finally {
        setLoading(false);
      }
    },
    [handleSettled, orderId, overtimeFee, paidSessionToken, setOvertimePaymentState],
  );

  // Create or resume ONCE per mount (backend guarantees zero duplicate Fintar charge on refresh/re-render)
  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;
    void loadOrCreateOvertimeQr(false);
  }, [loadOrCreateOvertimeQr]);

  // Render crisp QRIS PNG on pure white background whenever qrString updates
  useEffect(() => {
    const qrString = otOrder?.qrString;
    if (!qrString) {
      setQrDataUrl(null);
      return;
    }
    let active = true;
    void QRCode.toDataURL(qrString, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#000000', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [otOrder?.qrString]);

  // 1-second local clock for QRIS expiry countdown
  useEffect(() => {
    if (settledStatus) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [settledStatus]);

  const checkStatus = useCallback(
    async (reconcile = false) => {
      if (!otOrder?.orderId || settledHandledRef.current) return;
      setChecking(true);
      setError(null);
      try {
        const res = await pollOvertimeOrderStatus({
          overtimeOrderId: otOrder.orderId,
          parentOrderId: orderId,
          paidSessionToken,
          reconcile,
        });
        setOtOrder(res.order);
        if (
          res.overtimeStatus === 'paid' ||
          res.overtimeStatus === 'waived' ||
          res.order.status === 'succeeded'
        ) {
          handleSettled(
            res.overtimeStatus === 'waived' ? 'waived' : 'paid',
            res.order.orderId,
          );
        }
      } catch (err) {
        if (reconcile) {
          setError(
            err instanceof Error
              ? err.message
              : 'Gagal memeriksa status pembayaran overtime.',
          );
        }
      } finally {
        setChecking(false);
      }
    },
    [handleSettled, orderId, otOrder?.orderId, paidSessionToken],
  );

  // Automatic polling every 3s while pending
  useEffect(() => {
    if (!otOrder?.orderId || settledStatus) return;
    const t = window.setInterval(() => {
      void checkStatus(false);
    }, 3000);
    return () => window.clearInterval(t);
  }, [checkStatus, otOrder?.orderId, settledStatus]);

  const handleOperatorWaive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorPin.trim() || operatorBusy) return;
    setOperatorBusy(true);
    setOperatorError(null);
    try {
      await operatorWaiveOvertimeFee({
        operatorPin: operatorPin.trim(),
        orderId,
        reason: operatorReason.trim() || 'Pembebasan biaya overtime oleh petugas',
      });
      handleSettled('waived', otOrder?.orderId ?? null);
    } catch (err) {
      setOperatorError(
        err instanceof Error ? err.message : 'PIN petugas tidak valid.',
      );
    } finally {
      setOperatorBusy(false);
    }
  };

  const qrRemainingSec = otOrder?.expiresAtMs
    ? Math.max(0, Math.ceil((otOrder.expiresAtMs - nowMs) / 1000))
    : 0;
  const isQrExpired = Boolean(
    otOrder && (otOrder.status === 'expired' || (otOrder.expiresAtMs && qrRemainingSec <= 0)),
  );
  const redSpec = getBrickColorSpec('red', 'vivid');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="overtime-modal-title"
      data-testid="overtime-payment-modal"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#04121E]/85 p-4 backdrop-blur-sm"
    >
      <div
        style={{
          backgroundColor: '#065E91',
          boxShadow:
            'inset 3px 3px 0 rgba(165, 222, 255, 0.35), inset -3px -4px 0 rgba(3, 46, 78, 0.78), 0 24px 48px rgba(0, 0, 0, 0.6)',
        }}
        className="plastic-grain relative flex max-h-[94dvh] w-full max-w-lg flex-col overflow-y-auto rounded-none text-[#FFF9EB]"
      >
        {/* Top Red LEGO Brick Header */}
        <div
          style={{
            backgroundColor: redSpec.main,
            color: redSpec.text,
            boxShadow: `inset 2px 2px 0 ${redSpec.rimLight}, inset -2px -3px 0 ${redSpec.rimDark}`,
          }}
          className="plastic-grain relative flex flex-col items-center px-5 pb-4 pt-6 text-center"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-4 right-4 top-1.5 flex justify-between px-1"
          >
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <BrickStud
                key={i}
                baseColor={redSpec.main}
                highlightColor={redSpec.highlight}
                shadowColor={redSpec.shadow}
                size={12}
                elevation="high"
              />
            ))}
          </span>

          <div className="mt-1 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-[#FFE673]" aria-hidden="true" />
            <h2
              id="overtime-modal-title"
              className="font-display text-xl font-extrabold uppercase tracking-wider sm:text-2xl"
            >
              WAKTU SESI TERLEWATI
            </h2>
          </div>
          <p className="mt-1 text-xs font-bold text-[#FFE8E7] sm:text-sm">
            Kamu telah melewati batas toleransi waktu sesi.
          </p>
        </div>

        {/* Body */}
        <div className="flex flex-col items-center gap-4 p-5 text-center sm:p-6">
          {settledStatus ? (
            <div
              data-testid="overtime-payment-success"
              className="flex flex-col items-center gap-3 py-6"
            >
              <div className="flex h-20 w-20 items-center justify-center bg-[#219B20] text-white shadow-[0_10px_24px_rgba(0,0,0,0.35)]">
                <CheckCircle2 className="h-12 w-12 animate-bounce" />
              </div>
              <h3 className="font-display text-2xl font-extrabold text-[#63CE62]">
                {settledStatus === 'waived'
                  ? 'Biaya tambahan dibebaskan oleh petugas'
                  : 'Biaya tambahan berhasil dibayar'}
              </h3>
              <p className="text-xs font-semibold text-[#D8EEFF]">
                Fitur cetak foto telah aktif kembali. Mengembalikan ke halaman sesi...
              </p>
            </div>
          ) : (
            <>
              {/* Fee & Total Usage Summary */}
              <div className="flex w-full flex-col gap-1.5 bg-[#043C5E] p-3.5 text-center">
                <div
                  data-testid="overtime-fee-label"
                  className="font-display text-lg font-extrabold text-[#FFCC13] sm:text-xl"
                >
                  Biaya tambahan waktu {formatPackagePriceIdr(otOrder?.amount ?? overtimeFee)}
                </div>
                <div className="flex items-center justify-center gap-2 text-xs font-bold text-[#D8EEFF]">
                  <Clock className="h-3.5 w-3.5 text-[#FFE673]" aria-hidden="true" />
                  <span>
                    Total waktu penggunaan:{' '}
                    <strong className="font-mono text-[#FFE673]">
                      {formatRemainingSeconds(totalUsageSeconds)}
                    </strong>
                  </span>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="w-full bg-[#C61D1A] px-3 py-2 text-xs font-extrabold text-[#FFF9EB]"
                >
                  {error}
                </div>
              )}

              {/* Dynamic QRIS Stage */}
              {loading ? (
                <div className="flex flex-col items-center gap-2 py-8">
                  <Loader2 className="h-8 w-8 animate-spin text-[#FFCC13]" />
                  <p className="text-xs font-bold text-[#D8EEFF]">
                    Membuat QRIS dinamis {formatPackagePriceIdr(overtimeFee)}...
                  </p>
                </div>
              ) : isQrExpired ? (
                <div
                  data-testid="overtime-qris-expired"
                  className="flex w-full flex-col items-center gap-3 bg-[#043C5E] p-5"
                >
                  <p className="text-sm font-extrabold text-[#FFE673]">
                    Kode QRIS Overtime Kedaluwarsa
                  </p>
                  <p className="text-xs text-[#D8EEFF]">
                    Jika kamu belum membayar, buat kode QRIS pengganti. Jika sudah membayar, sistem
                    akan memverifikasi otomatis tanpa menagih ulang.
                  </p>
                  <BrickButton
                    label="Buat QRIS Pengganti"
                    color="yellow"
                    studCount={4}
                    studRows={1}
                    size="sm"
                    onClick={() => void loadOrCreateOvertimeQr(true)}
                  />
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <div
                    data-testid="overtime-qris-white-frame"
                    style={{ backgroundColor: '#FFFFFF' }}
                    className="p-3 shadow-[0_12px_28px_rgba(0,0,0,0.45)]"
                  >
                    {qrDataUrl ? (
                      <img
                        data-testid="overtime-qris-image"
                        src={qrDataUrl}
                        alt="QRIS Biaya Tambahan Waktu CekrekLabs"
                        className="h-[220px] w-[220px] object-contain"
                      />
                    ) : (
                      <div className="flex h-[220px] w-[220px] items-center justify-center text-xs font-bold text-[#17222C]">
                        Memuat QRIS...
                      </div>
                    )}
                  </div>

                  {/* QRIS Expiry & Status */}
                  <div className="flex flex-wrap items-center justify-center gap-3 text-xs font-extrabold">
                    <span
                      data-testid="overtime-status-badge"
                      className="bg-[#FFCC13] px-2.5 py-1 uppercase tracking-wider text-[#17222C]"
                    >
                      Menunggu Pembayaran
                    </span>
                    <span className="bg-[#043C5E] px-2.5 py-1 font-mono text-[#FFE673]">
                      Berlaku {formatRemainingSeconds(qrRemainingSec)}
                    </span>
                  </div>

                  {otOrder?.externalId && (
                    <div className="font-mono text-[10px] text-[#9FD0EE]">
                      Ref: {otOrder.externalId}
                    </div>
                  )}
                </div>
              )}

              {/* Actions: Check Payment Status + Operator Help (ZERO customer bypass!) */}
              <div className="flex w-full flex-wrap items-center justify-center gap-2.5 pt-1">
                <BrickButton
                  label={checking ? 'MEMERIKSA...' : 'PERIKSA STATUS PEMBAYARAN'}
                  color="green"
                  studCount={4}
                  studRows={1}
                  size="sm"
                  disabled={checking || loading || !otOrder}
                  icon={<RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />}
                  onClick={() => void checkStatus(true)}
                />
                <button
                  type="button"
                  data-testid="overtime-operator-help-btn"
                  onClick={() => {
                    setOperatorOpen((v) => !v);
                    setOperatorError(null);
                  }}
                  className="inline-flex h-10 items-center gap-1.5 bg-[#043C5E] px-3.5 text-xs font-extrabold uppercase tracking-wider text-[#CBE6FA] transition-colors hover:bg-[#084D78] hover:text-white"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Bantuan Petugas</span>
                </button>
              </div>

              {/* PIN-Authenticated Operator Waiver Panel */}
              {operatorOpen && (
                <form
                  onSubmit={(e) => void handleOperatorWaive(e)}
                  data-testid="overtime-operator-waive-form"
                  className="flex w-full flex-col gap-2.5 border-t border-white/15 bg-[#043C5E] p-3.5 text-left"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673]">
                    Pembebasan Biaya Overtime (Khusus Petugas)
                  </div>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={operatorPin}
                    onChange={(e) => setOperatorPin(e.target.value)}
                    placeholder="Masukkan PIN Petugas"
                    aria-label="PIN Petugas"
                    className="w-full border-0 bg-[#062438] px-3 py-2 text-xs font-bold text-white placeholder:text-[#8BBAD9]"
                  />
                  <input
                    type="text"
                    value={operatorReason}
                    onChange={(e) => setOperatorReason(e.target.value)}
                    placeholder="Alasan pembebasan (opsional, dicatat di audit log)"
                    aria-label="Alasan pembebasan"
                    className="w-full border-0 bg-[#062438] px-3 py-2 text-xs font-bold text-white placeholder:text-[#8BBAD9]"
                  />
                  {operatorError && (
                    <p role="alert" className="bg-[#C61D1A] px-2.5 py-1 text-xs font-bold text-white">
                      {operatorError}
                    </p>
                  )}
                  <BrickButton
                    type="submit"
                    label={operatorBusy ? 'MEMVERIFIKASI...' : 'BEBASKAN BIAYA OVERTIME'}
                    color="yellow"
                    studCount={3}
                    studRows={1}
                    size="xs"
                    disabled={operatorBusy || !operatorPin.trim()}
                  />
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

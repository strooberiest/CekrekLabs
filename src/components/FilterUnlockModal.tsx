import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Delete,
  Loader2,
  QrCode,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { BrickButton } from './brick-system';
import {
  createOrResumeFilterUpgradeOrder,
  pollPaymentOrderStatus,
  redeemCashPaymentCode,
  type PublicPaymentOrder,
} from '../features/payments/paymentApi';
import { formatPackagePriceIdr } from '../features/packages/packages';

interface FilterUnlockModalProps {
  open: boolean;
  sessionId: string;
  parentOrderId: string;
  paidSessionToken: string;
  onClose: () => void;
  onUnlocked: () => void;
}

export const FilterUnlockModal: React.FC<FilterUnlockModalProps> = ({
  open,
  sessionId,
  parentOrderId,
  paidSessionToken,
  onClose,
  onUnlocked,
}) => {
  const [tab, setTab] = useState<'QRIS' | 'CASH'>('QRIS');
  const [order, setOrder] = useState<PublicPaymentOrder | null>(null);
  const [orderAccessToken, setOrderAccessToken] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [loadingQr, setLoadingQr] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  // CASH 6-digit code state
  const [cashCode, setCashCode] = useState('');
  const [cashBusy, setCashBusy] = useState(false);
  const cashInputRef = useRef<HTMLInputElement | null>(null);
  const cashSubmittingRef = useRef(false);

  const triggerSuccess = useCallback(() => {
    setSucceeded(true);
    window.setTimeout(() => {
      onUnlocked();
    }, 900);
  }, [onUnlocked]);

  const initQris = useCallback(
    async (replaceExpired = false) => {
      setLoadingQr(true);
      setError(null);
      try {
        const res = await createOrResumeFilterUpgradeOrder({
          parentOrderId,
          paidSessionToken,
          replaceExpired,
        });
        if (res.alreadyUnlocked) {
          triggerSuccess();
          return;
        }
        if (res.order) {
          setOrder(res.order);
          if (res.orderAccessToken) setOrderAccessToken(res.orderAccessToken);
          if (res.order.status === 'succeeded') {
            triggerSuccess();
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal membuat QRIS upgrade filter.');
      } finally {
        setLoadingQr(false);
      }
    },
    [paidSessionToken, parentOrderId, triggerSuccess],
  );

  useEffect(() => {
    if (!open || tab !== 'QRIS' || order || succeeded) return;
    void initQris(false);
  }, [initQris, open, order, succeeded, tab]);

  useEffect(() => {
    if (!order?.qrString || order.status !== 'pending') {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(order.qrString, { width: 260, margin: 2 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [order?.qrString, order?.status]);

  // Poll local backend for QRIS status while modal is open
  useEffect(() => {
    if (!open || !order || !orderAccessToken || succeeded || tab !== 'QRIS') return;
    if (order.status !== 'pending') return;
    let active = true;
    const timer = window.setInterval(() => {
      void pollPaymentOrderStatus({
        orderId: order.orderId,
        orderAccessToken,
        reconcile: false,
      })
        .then((latest) => {
          if (!active) return;
          setOrder(latest);
          if (latest.status === 'succeeded') {
            triggerSuccess();
          }
        })
        .catch(() => {
          // ignore transient poll error
        });
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [open, order, orderAccessToken, succeeded, tab, triggerSuccess]);

  const handleCashSubmit = useCallback(async () => {
    if (cashCode.length !== 6 || cashSubmittingRef.current) return;
    cashSubmittingRef.current = true;
    setCashBusy(true);
    setError(null);
    try {
      await redeemCashPaymentCode({
        code: cashCode,
        packageId: 'FILTER_UPGRADE',
        sessionId,
      });
      triggerSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kode unlock filter tidak valid.');
    } finally {
      cashSubmittingRef.current = false;
      setCashBusy(false);
    }
  }, [cashCode, sessionId, triggerSuccess]);

  // Auto-focus hidden numeric input when CASH tab is active
  useEffect(() => {
    if (!open || tab !== 'CASH' || succeeded) return;
    const id = window.setTimeout(() => cashInputRef.current?.focus(), 60);
    return () => window.clearTimeout(id);
  }, [open, succeeded, tab]);

  // Unified physical keyboard & paste handler when CASH tab is active (matches PaymentPage)
  useEffect(() => {
    if (!open || tab !== 'CASH' || succeeded) return;

    const isOtherEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      if (target === cashInputRef.current) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isOtherEditableTarget(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        if (cashSubmittingRef.current) return;
        setError(null);
        setCashCode((prev) => (prev.length < 6 ? prev + e.key : prev));
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        if (cashSubmittingRef.current) return;
        setError(null);
        setCashCode((prev) => prev.slice(0, -1));
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        if (cashSubmittingRef.current) return;
        setError(null);
        setCashCode('');
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (cashCode.length === 6 && !cashSubmittingRef.current) {
          void handleCashSubmit();
        }
      }
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (isOtherEditableTarget(e.target)) return;
      const pasted = e.clipboardData?.getData('text') || '';
      const digits = pasted.replace(/\D+/g, '').slice(0, 6);
      if (!digits) return;
      e.preventDefault();
      if (cashSubmittingRef.current) return;
      setError(null);
      setCashCode(digits);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, [cashCode.length, handleCashSubmit, open, succeeded, tab]);

  if (!open) return null;

  const handleManualCheck = async () => {
    if (!order || !orderAccessToken) return;
    setChecking(true);
    setError(null);
    try {
      const latest = await pollPaymentOrderStatus({
        orderId: order.orderId,
        orderAccessToken,
        reconcile: true,
      });
      setOrder(latest);
      if (latest.status === 'succeeded') {
        triggerSuccess();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memeriksa status pembayaran.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="filter-unlock-title"
      data-testid="filter-unlock-modal"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-[#041422]/85 p-4 backdrop-blur-sm"
    >
      <div className="plastic-grain relative flex w-full max-w-md flex-col gap-4 border-2 border-[#FFCC13] bg-[#064A73] p-5 text-[#FFF9EB] shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 bg-[#FFCC13] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#17222C]">
              <Sparkles className="h-3 w-3" />
              <span>Upgrade Rp5.000</span>
            </div>
            <h2
              id="filter-unlock-title"
              className="mt-1.5 font-display text-xl font-black uppercase tracking-wide text-[#FFF9EB]"
            >
              UNLOCK SEMUA FILTER
            </h2>
            <p className="mt-0.5 text-xs font-semibold text-[#CBE6FA]">
              Buka seluruh koleksi filter CekrekLabs hanya dengan tambahan Rp5.000.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal unlock filter"
            className="bg-[#053654] p-1.5 text-[#CBE6FA] hover:bg-[#094D77] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {succeeded ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center bg-[#219B20] text-white">
              <CheckCircle2 className="h-10 w-10 animate-bounce" />
            </div>
            <p className="font-display text-xl font-black text-[#63CE62]">
              Semua filter berhasil dibuka!
            </p>
          </div>
        ) : (
          <>
            {/* Method Tabs: QRIS vs CASH */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="filter-unlock-tab-qris"
                onClick={() => {
                  setTab('QRIS');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 border-b-4 py-2 text-xs font-black uppercase ${
                  tab === 'QRIS'
                    ? 'border-[#C69600] bg-[#FFCC13] text-[#17222C]'
                    : 'border-[#042338] bg-[#053654] text-[#CBE6FA]'
                }`}
              >
                <QrCode className="h-4 w-4" />
                <span>QRIS ({formatPackagePriceIdr(5000)})</span>
              </button>
              <button
                type="button"
                data-testid="filter-unlock-tab-cash"
                onClick={() => {
                  setTab('CASH');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 border-b-4 py-2 text-xs font-black uppercase ${
                  tab === 'CASH'
                    ? 'border-[#C69600] bg-[#FFCC13] text-[#17222C]'
                    : 'border-[#042338] bg-[#053654] text-[#CBE6FA]'
                }`}
              >
                <Banknote className="h-4 w-4" />
                <span>CASH (Kode 6 Digit)</span>
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 bg-[#E52420] px-3 py-2 text-xs font-bold text-white"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {tab === 'QRIS' ? (
              <div className="flex flex-col items-center gap-3 bg-[#043452] p-4">
                {loadingQr ? (
                  <div className="flex flex-col items-center gap-2 py-8">
                    <Loader2 className="h-8 w-8 animate-spin text-[#FFCC13]" />
                    <span className="text-xs font-bold text-[#CBE6FA]">
                      Membuat QRIS Rp5.000...
                    </span>
                  </div>
                ) : qrDataUrl ? (
                  <>
                    <div className="bg-white p-3 shadow-lg">
                      <img
                        src={qrDataUrl}
                        alt="QRIS Unlock Semua Filter Rp5.000"
                        className="h-52 w-52 object-contain"
                      />
                    </div>
                    <p className="text-center text-[11px] font-semibold text-[#CBE6FA]">
                      Scan QRIS Rp5.000 — semua filter langsung terbuka otomatis setelah pembayaran berhasil.
                    </p>
                    <button
                      type="button"
                      disabled={checking}
                      onClick={() => void handleManualCheck()}
                      className="inline-flex items-center gap-1.5 bg-[#07273D] px-3 py-1.5 text-[11px] font-bold text-[#FFE673] hover:bg-[#0A3A59]"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                      <span>{checking ? 'Memeriksa...' : 'Periksa Status Pembayaran'}</span>
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-3 py-4 text-center">
                    <p className="text-xs text-[#CBE6FA]">QRIS belum tersedia atau kedaluwarsa.</p>
                    <BrickButton
                      label="BUAT QRIS BARU"
                      color="yellow"
                      studCount={3}
                      studRows={1}
                      size="sm"
                      onClick={() => void initQris(true)}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 bg-[#043452] p-4">
                <p className="text-center text-xs text-[#CBE6FA]">
                  Bayar tunai <strong>Rp5.000</strong> kepada petugas, lalu masukkan atau tempel (
                  <kbd className="font-mono text-[#FFE673]">Ctrl+V</kbd>) kode 6 digit untuk sesi{' '}
                  <span className="font-mono text-[#FFE673]">{sessionId}</span>.
                </p>
                <div
                  data-testid="filter-unlock-cash-code-display"
                  aria-label="Kode unlock filter 6 digit"
                  onClick={() => cashInputRef.current?.focus()}
                  className="grid w-full cursor-text grid-cols-6 gap-1.5"
                >
                  {[0, 1, 2, 3, 4, 5].map((i) => {
                    const isFilled = Boolean(cashCode[i]);
                    const isActiveSlot = i === cashCode.length && cashCode.length < 6;
                    return (
                      <div
                        key={i}
                        data-active-slot={isActiveSlot ? 'true' : 'false'}
                        className={`flex h-11 items-center justify-center border-2 font-mono text-lg font-black transition-colors ${
                          isFilled
                            ? 'border-[#FFCC13] bg-[#0B3654] text-[#FFCC13]'
                            : isActiveSlot
                              ? 'border-[#FFE673] bg-[#082E49] text-[#FFE673] ring-2 ring-[#FFCC13]/50'
                              : 'border-[#1E5C85] bg-[#062236] text-[#5B8EB0]'
                        }`}
                      >
                        {cashCode[i] ?? (isActiveSlot ? '_' : '•')}
                      </div>
                    );
                  })}
                </div>
                <input
                  ref={cashInputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  aria-label="Input kode unlock filter 6 digit"
                  data-testid="filter-unlock-cash-code-input"
                  value={cashCode}
                  onChange={(e) => {
                    if (cashSubmittingRef.current) return;
                    const digits = e.target.value.replace(/\D+/g, '').slice(0, 6);
                    setCashCode(digits);
                    setError(null);
                  }}
                  className="sr-only"
                />
                <div className="grid w-full grid-cols-3 gap-1.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      disabled={cashBusy}
                      onClick={() => {
                        setError(null);
                        setCashCode((p) => (p.length < 6 ? p + d : p));
                      }}
                      className="h-10 bg-[#0B3E61] font-mono text-base font-black text-white hover:bg-[#10517D] disabled:opacity-50"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={cashBusy}
                    onClick={() => {
                      setError(null);
                      setCashCode('');
                    }}
                    className="h-10 bg-[#C9221F] text-[11px] font-black uppercase text-white disabled:opacity-50"
                  >
                    Hapus
                  </button>
                  <button
                    type="button"
                    disabled={cashBusy}
                    onClick={() => {
                      setError(null);
                      setCashCode((p) => (p.length < 6 ? p + '0' : p));
                    }}
                    className="h-10 bg-[#0B3E61] font-mono text-base font-black text-white hover:bg-[#10517D] disabled:opacity-50"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    disabled={cashBusy}
                    onClick={() => {
                      setError(null);
                      setCashCode((p) => p.slice(0, -1));
                    }}
                    aria-label="Hapus digit"
                    className="flex h-10 items-center justify-center bg-[#082F4A] text-white disabled:opacity-50"
                  >
                    <Delete className="h-4 w-4" />
                  </button>
                </div>
                <BrickButton
                  label={cashBusy ? 'MEMVERIFIKASI...' : 'VERIFIKASI KODE UNLOCK'}
                  color="yellow"
                  studCount={4}
                  studRows={1}
                  size="sm"
                  className="w-full"
                  disabled={cashBusy || cashCode.length !== 6}
                  onClick={() => void handleCashSubmit()}
                />
              </div>
            )}

            <button
              type="button"
              data-testid="filter-unlock-cancel"
              onClick={onClose}
              className="w-full bg-[#053654] py-2 text-xs font-extrabold uppercase tracking-wider text-[#CBE6FA] hover:bg-[#084C75] hover:text-white"
            >
              Nanti Saja
            </button>
          </>
        )}
      </div>
    </div>
  );
};

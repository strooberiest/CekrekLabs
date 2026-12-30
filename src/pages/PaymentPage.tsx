import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CheckCircle2,
  Clock,
  Delete,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { BrickButton } from '../components/brick-system';
import {
  formatPackagePriceIdr,
  formatRemainingSeconds,
  PHOTO_PACKAGES,
} from '../features/packages/packages';
import {
  activateQrisSessionOnBackend,
  abandonPaymentOrder,
  clearPendingPaymentOrderStorage,
  createOrResumePaymentOrder,
  fetchPaymentPublicConfig,
  loadPendingPaymentOrderStorage,
  operatorActivateManualSession,
  operatorEndPaidSession,
  operatorListPaymentOrders,
  operatorUnlockPaidOrder,
  operatorWaiveOvertimeFee,
  pollPaymentOrderStatus,
  redeemCashPaymentCode,
  savePendingPaymentOrderStorage,
  verifyPaidSessionOnBackend,
  type OperatorAuditLogEntry,
  type OperatorRecoverOrderSummary,
  type OperatorRevenueSummary,
  type PaymentPublicConfig,
  type PublicPaymentOrder,
} from '../features/payments/paymentApi';
import { useSessionStore, type ActivatePaidSessionPayload } from '../state/session';
import type { PackageId } from '../types/frame';
import { playBrickSnap } from '../utils/sound';
import { fetchCatalogSync } from '../features/catalog/catalogSync';
import { id } from '../i18n';

export const PaymentPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const pendingPackageId = useSessionStore((s) => s.pendingPackageId);
  const selectedPackage = useSessionStore((s) => s.selectedPackage);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const activatePaidSession = useSessionStore((s) => s.activatePaidSession);
  const clearSelectedPackage = useSessionStore((s) => s.clearSelectedPackage);
  const selectPackage = useSessionStore((s) => s.selectPackage);
  const setPendingPackage = useSessionStore((s) => s.setPendingPackage);

  const queryPkg = useMemo<PackageId | null>(() => {
    const raw = new URLSearchParams(location.search).get('pkg');
    return raw === 'BASIC' || raw === 'PREMIUM' ? raw : null;
  }, [location.search]);

  const storedPending = useMemo(() => loadPendingPaymentOrderStorage(), []);
  const targetPackageId: PackageId | null =
    queryPkg ??
    pendingPackageId ??
    storedPending?.packageId ??
    selectedPackage?.packageId ??
    null;

  const [config, setConfig] = useState<PaymentPublicConfig | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [order, setOrder] = useState<PublicPaymentOrder | null>(null);
  const [orderAccessToken, setOrderAccessToken] = useState<string | null>(
    storedPending?.orderAccessToken ?? null,
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [creatingOrder, setCreatingOrder] = useState(true);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [unlocked, setUnlocked] = useState(false);
  const [networkNotice, setNetworkNotice] = useState<string | null>(null);
  const [activationError, setActivationError] = useState<string | null>(null);

  // Payment method selection: QRIS (Fintar) vs CASH (6-digit operator code, offline-capable)
  const [paymentTab, setPaymentTab] = useState<'QRIS' | 'CASH'>('QRIS');
  const [qrisEnabledSetting, setQrisEnabledSetting] = useState(true);
  const [cashEnabledSetting, setCashEnabledSetting] = useState(true);
  const [cashCode, setCashCode] = useState('');
  const [cashSubmitting, setCashSubmitting] = useState(false);
  const [cashError, setCashError] = useState<string | null>(null);

  // Operator assistance modal state
  const [operatorModalOpen, setOperatorModalOpen] = useState(false);
  const [operatorPin, setOperatorPin] = useState('');
  const [operatorAuthed, setOperatorAuthed] = useState(false);
  const [operatorOrders, setOperatorOrders] = useState<OperatorRecoverOrderSummary[]>([]);
  const [operatorSummary, setOperatorSummary] = useState<OperatorRevenueSummary | null>(null);
  const [operatorAuditLog, setOperatorAuditLog] = useState<OperatorAuditLogEntry[]>([]);
  const [operatorWebhookUrl, setOperatorWebhookUrl] = useState<string | null>(null);
  const [operatorLookupId, setOperatorLookupId] = useState('');
  const [operatorBusy, setOperatorBusy] = useState(false);
  const [operatorError, setOperatorError] = useState<string | null>(null);

  const unlockTriggeredRef = useRef(false);
  const activationFailedRef = useRef(false);
  const activationGenerationRef = useRef(0);
  const paymentMountedRef = useRef(true);
  const resumeAttemptedRef = useRef(false);
  const unlockTimerRef = useRef<number | null>(null);
  const cashInputRef = useRef<HTMLInputElement | null>(null);
  const cashSubmittingRef = useRef(false);

  const existingPaidOrderId =
    selectedPackage?.paymentStatus === 'paid' && selectedPackage.paidSessionToken
      ? selectedPackage.orderId ?? null
      : null;
  const existingPaidToken =
    selectedPackage?.paymentStatus === 'paid' ? selectedPackage.paidSessionToken ?? null : null;

  const [verifyingExistingSession, setVerifyingExistingSession] = useState(
    Boolean(existingPaidOrderId && existingPaidToken),
  );

  // Clean up any pending unlock redirect timer on unmount
  useEffect(() => {
    paymentMountedRef.current = true;
    const activationGeneration = activationGenerationRef;
    return () => {
      paymentMountedRef.current = false;
      activationGeneration.current++;
      if (unlockTimerRef.current !== null) {
        window.clearTimeout(unlockTimerRef.current);
        unlockTimerRef.current = null;
      }
    };
  }, []);

  // Redirect back to homepage if accessed with no package selected
  useEffect(() => {
    if (!targetPackageId) {
      navigate('/', { replace: true });
      return;
    }
    if (pendingPackageId !== targetPackageId) {
      setPendingPackage(targetPackageId);
    }
  }, [navigate, pendingPackageId, setPendingPackage, targetPackageId]);

  const handleVerifiedUnlock = useCallback(
    async (sessionPayload: ActivatePaidSessionPayload, qrisProof?: { orderId: string; orderAccessToken: string }) => {
      if (unlockTriggeredRef.current || (qrisProof && activationFailedRef.current)) return;
      unlockTriggeredRef.current = true;
      const generation = ++activationGenerationRef.current;
      setActivationError(null);
      try {
        if (qrisProof) await activateQrisSessionOnBackend(qrisProof);
        if (!paymentMountedRef.current || generation !== activationGenerationRef.current) return;
        setUnlocked(true);
        clearPendingPaymentOrderStorage();
        activatePaidSession(sessionPayload);
        unlockTimerRef.current = window.setTimeout(() => {
          navigate('/frames', { replace: true });
        }, 1350);
      } catch {
        if (!paymentMountedRef.current || generation !== activationGenerationRef.current) return;
        activationFailedRef.current = true;
        unlockTriggeredRef.current = false;
        setActivationError('Pembayaran sudah diterima. Sesi belum tersambung; lanjutkan sesi tanpa membayar ulang.');
      }
    },
    [activatePaidSession, navigate],
  );

  // Sync admin payment method toggles (qrisEnabled / cashEnabled) from `/api/catalog/sync`
  useEffect(() => {
    let active = true;
    void fetchCatalogSync().then((synced) => {
      if (!active || !synced?.publicSettings) return;
      const qrisOn = synced.publicSettings.qrisEnabled !== false;
      const cashOn = synced.publicSettings.cashEnabled !== false;
      setQrisEnabledSetting(qrisOn);
      setCashEnabledSetting(cashOn);
      if (!qrisOn && cashOn) {
        setPaymentTab('CASH');
      } else if (qrisOn && !cashOn) {
        setPaymentTab('QRIS');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Load backend payment config; if payment is explicitly disabled by operator in .env, pass straight through
  useEffect(() => {
    if (!targetPackageId) return;
    let active = true;
    void fetchPaymentPublicConfig()
      .then((cfg) => {
        if (!active) return;
        setConfig(cfg);
        if (!cfg.paymentEnabled) {
          selectPackage(targetPackageId);
          navigate('/frames', { replace: true });
        }
      })
      .catch((err) => {
        if (!active) return;
        setCreatingOrder(false);
        setFormError(
          err instanceof Error
            ? `${err.message} Pastikan server backend (npm run dev) sudah direstart.`
            : 'Gagal terhubung ke server pembayaran CekrekLabs. Restart npm run dev lalu coba lagi.',
        );
      });
    return () => {
      active = false;
    };
  }, [navigate, selectPackage, targetPackageId]);

  // Single Source of Truth: verify any existing local paid session with backend BEFORE redirecting to /frames
  // or creating a new QRIS order. Prevents any infinite redirect loop between /payment and /frames.
  useEffect(() => {
    if (!existingPaidOrderId || !existingPaidToken || unlockTriggeredRef.current) {
      setVerifyingExistingSession(false);
      return;
    }
    let active = true;
    setVerifyingExistingSession(true);
    void verifyPaidSessionOnBackend({
      orderId: existingPaidOrderId,
      paidSessionToken: existingPaidToken,
    })
      .then((res) => {
        if (!active) return;
        if (!res.paymentEnabled || res.valid || res.transientError) {
          unlockTriggeredRef.current = true;
          navigate('/frames', { replace: true });
          return;
        }
        // Backend authoritatively confirmed this local session is stale/unpaid/consumed -> clear it & stay on /payment
        clearSelectedPackage();
        setVerifyingExistingSession(false);
      })
      .catch(() => {
        if (!active) return;
        // Preserve active local paid session on transient network failure
        unlockTriggeredRef.current = true;
        navigate('/frames', { replace: true });
      });

    return () => {
      active = false;
    };
  }, [clearSelectedPackage, existingPaidOrderId, existingPaidToken, navigate]);

  // Auto-create or resume active pending/paid QRIS order immediately on mount ONLY when no verified active session exists
  // and QRIS tab is selected (zero customer form, zero duplicate charges!)
  useEffect(() => {
    if (
      verifyingExistingSession ||
      unlockTriggeredRef.current ||
      resumeAttemptedRef.current ||
      !targetPackageId ||
      !config ||
      paymentTab !== 'QRIS'
    ) {
      return;
    }
    if (!config.paymentEnabled) return;
    resumeAttemptedRef.current = true;

    let cancelled = false;
    const saved = loadPendingPaymentOrderStorage();
    const samePackageSaved = saved && saved.packageId === targetPackageId ? saved : null;

    setCreatingOrder(true);
    setFormError(null);
    void createOrResumePaymentOrder({
      packageId: targetPackageId,
      previousOrderId: samePackageSaved?.orderId ?? null,
      previousOrderAccessToken: samePackageSaved?.orderAccessToken ?? null,
      replaceExpired: false,
    })
      .then((res) => {
        if (cancelled || unlockTriggeredRef.current) return;
        setOrder(res.order);
        setOrderAccessToken(res.orderAccessToken);
        setNowMs(Date.now());
        savePendingPaymentOrderStorage({
          orderId: res.order.orderId,
          orderAccessToken: res.orderAccessToken,
          packageId: targetPackageId,
        });
        if (res.order.status === 'succeeded' && res.order.unlockedSession) {
          void handleVerifiedUnlock(res.order.unlockedSession, { orderId: res.order.orderId, orderAccessToken: res.orderAccessToken });
        }
      })
      .catch((err) => {
        if (cancelled || unlockTriggeredRef.current) return;
        clearPendingPaymentOrderStorage();
        setFormError(
          err instanceof Error
            ? err.message
            : 'Gagal membuat kode QRIS dinamis. Silakan coba lagi.',
        );
      })
      .finally(() => {
        if (!cancelled) {
          setCreatingOrder(false);
        }
      });
    return () => {
      cancelled = true;
      // Allow clean retry if React StrictMode remounts before order is set
      if (!order && !unlockTriggeredRef.current) {
        resumeAttemptedRef.current = false;
      }
    };
  }, [config, handleVerifiedUnlock, order, paymentTab, targetPackageId, verifyingExistingSession]);

  const handleVerifyCashCode = useCallback(async () => {
    if (!targetPackageId || cashCode.length !== 6 || cashSubmittingRef.current) return;
    cashSubmittingRef.current = true;
    setCashSubmitting(true);
    setCashError(null);
    try {
      const res = await redeemCashPaymentCode({
        code: cashCode,
        packageId: targetPackageId,
        previousOrderId: order?.orderId ?? null,
      });
      if (res.unlockedSession) {
        handleVerifiedUnlock(res.unlockedSession);
      }
    } catch (err) {
      setCashError(err instanceof Error ? err.message : 'Kode pembayaran tidak valid.');
    } finally {
      cashSubmittingRef.current = false;
      setCashSubmitting(false);
    }
  }, [cashCode, handleVerifiedUnlock, order?.orderId, targetPackageId]);

  // Auto-focus CASH 6-digit input when switching to CASH tab (without interfering with Operator PIN modal)
  useEffect(() => {
    if (paymentTab !== 'CASH' || operatorModalOpen || unlocked) return;
    const focusTimer = window.setTimeout(() => {
      cashInputRef.current?.focus({ preventScroll: true });
    }, 30);
    return () => window.clearTimeout(focusTimer);
  }, [operatorModalOpen, paymentTab, unlocked]);

  // Global physical keyboard & paste handler ONLY when CASH tab is active and no modal is open
  useEffect(() => {
    if (paymentTab !== 'CASH' || operatorModalOpen || unlocked) return;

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
        playBrickSnap(soundEnabled);
        setCashError(null);
        setCashCode((prev) => (prev.length < 6 ? prev + e.key : prev));
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        if (cashSubmittingRef.current) return;
        setCashError(null);
        setCashCode((prev) => prev.slice(0, -1));
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        if (cashSubmittingRef.current) return;
        setCashError(null);
        setCashCode('');
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (cashCode.length === 6 && !cashSubmittingRef.current) {
          void handleVerifyCashCode();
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
      setCashError(null);
      setCashCode(digits);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, [cashCode.length, handleVerifyCashCode, operatorModalOpen, paymentTab, soundEnabled, unlocked]);

  // Render dynamic QRIS string (`payment.qr_string`) via `qrcode` library onto crisp white PNG data URL
  useEffect(() => {
    const qrRaw = order?.status === 'pending' ? order.qrString : null;
    if (!qrRaw) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(qrRaw, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    })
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

  // Live 1-second QRIS expiry countdown based strictly on provider `expires_at`
  useEffect(() => {
    if (!order || order.status !== 'pending') return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [order]);

  // Subscribe to local SSE stream + lightweight local backend status poll (NEVER polls Fintar directly!)
  useEffect(() => {
    if (!order || !orderAccessToken || unlocked) return;
    if (order.status === 'succeeded' && order.unlockedSession) {
      void handleVerifiedUnlock(order.unlockedSession, { orderId: order.orderId, orderAccessToken });
      return;
    }
    if (order.status === 'failed') return;

    let active = true;
    let es: EventSource | null = null;

    if (typeof EventSource !== 'undefined') {
      const streamUrl = `/api/payments/orders/${encodeURIComponent(
        order.orderId,
      )}/stream?token=${encodeURIComponent(orderAccessToken)}`;
      es = new EventSource(streamUrl);
      es.addEventListener('status', (ev) => {
        if (!active) return;
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as { order?: PublicPaymentOrder };
          if (parsed.order) {
            setNetworkNotice(null);
            setOrder(parsed.order);
            if (parsed.order.status === 'succeeded' && parsed.order.unlockedSession) {
              void handleVerifiedUnlock(parsed.order.unlockedSession, { orderId: parsed.order.orderId, orderAccessToken });
            }
          }
        } catch {
          // Ignore malformed event
        }
      });
      es.onerror = () => {
        if (active) {
          setNetworkNotice('Menyambungkan ulang pemantauan pembayaran...');
        }
      };
    }

    // Lightweight 3.5s local status check against CekrekLabs backend (resilient to sleep/Wi-Fi hiccups)
    const pollTimer = window.setInterval(() => {
      if (!active || unlockTriggeredRef.current) return;
      void pollPaymentOrderStatus({
        orderId: order.orderId,
        orderAccessToken,
        reconcile: false,
      })
        .then((latest) => {
          if (!active) return;
          setNetworkNotice(null);
          setOrder(latest);
          if (latest.status === 'succeeded' && latest.unlockedSession) {
            void handleVerifiedUnlock(latest.unlockedSession, { orderId: latest.orderId, orderAccessToken });
          }
        })
        .catch(() => {
          if (active) {
            setNetworkNotice('Koneksi terputus sementara — menunggu sambungan kembali...');
          }
        });
    }, 3500);

    return () => {
      active = false;
      if (es) es.close();
      window.clearInterval(pollTimer);
    };
  }, [handleVerifiedUnlock, order, orderAccessToken, unlocked]);

  if (!targetPackageId) return null;

  const pkgSpec = PHOTO_PACKAGES[targetPackageId];
  const displayPrice = config?.packages[targetPackageId]?.price ?? pkgSpec.price;
  const displayDurationMin = Math.round(
    (config?.packages[targetPackageId]?.durationSeconds ?? pkgSpec.durationSeconds) / 60,
  );

  const remainingQrSeconds = order
    ? Math.max(0, Math.ceil((order.expiresAtMs - nowMs) / 1000))
    : 0;
  const effectiveStatus =
    unlocked || order?.status === 'succeeded'
      ? 'succeeded'
      : order?.status === 'failed'
        ? 'failed'
        : order && (order.status === 'expired' || remainingQrSeconds <= 0)
          ? 'expired'
          : order
            ? 'pending'
            : creatingOrder
              ? 'loading'
              : 'error';

  const submitCreateOrder = async (replaceExpired: boolean) => {
    if (creatingOrder || unlocked) return;
    playBrickSnap(soundEnabled);
    setFormError(null);
    setCreatingOrder(true);

    try {
      const res = await createOrResumePaymentOrder({
        packageId: targetPackageId,
        previousOrderId: order?.orderId ?? null,
        previousOrderAccessToken: orderAccessToken,
        replaceExpired,
      });

      setOrder(res.order);
      setOrderAccessToken(res.orderAccessToken);
      setNowMs(Date.now());
      savePendingPaymentOrderStorage({
        orderId: res.order.orderId,
        orderAccessToken: res.orderAccessToken,
        packageId: targetPackageId,
      });

      if (res.order.status === 'succeeded' && res.order.unlockedSession) {
        void handleVerifiedUnlock(res.order.unlockedSession, { orderId: res.order.orderId, orderAccessToken: res.orderAccessToken });
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal membuat kode QRIS.');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleReconcileCheck = async () => {
    if (!order || !orderAccessToken || checkingStatus || unlocked) return;
    playBrickSnap(soundEnabled);
    setCheckingStatus(true);
    try {
      const updated = await pollPaymentOrderStatus({
        orderId: order.orderId,
        orderAccessToken,
        reconcile: true,
      });
      setOrder(updated);
      if (updated.status === 'succeeded' && updated.unlockedSession) {
        void handleVerifiedUnlock(updated.unlockedSession, { orderId: updated.orderId, orderAccessToken });
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal memeriksa status pembayaran.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleBackToHome = () => {
    playBrickSnap(soundEnabled);
    if (order?.status === 'succeeded' && !unlocked) {
      setActivationError('Pembayaran sudah diterima. Lanjutkan sesi ini tanpa membuat pembayaran baru.');
      return;
    }
    activationGenerationRef.current++;
    if (order && orderAccessToken && order.status !== 'succeeded') {
      void abandonPaymentOrder({ orderId: order.orderId, orderAccessToken });
    }
    clearPendingPaymentOrderStorage();
    setPendingPackage(null);
    navigate('/');
  };

  const handleOperatorAuthAndLoad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorPin.trim() || operatorBusy) return;
    setOperatorBusy(true);
    setOperatorError(null);
    try {
      const res = await operatorListPaymentOrders(operatorPin.trim());
      setOperatorOrders(res.orders);
      setOperatorSummary(res.summary);
      setOperatorAuditLog(res.auditLog);
      setOperatorWebhookUrl(res.webhookUrl);
      setOperatorAuthed(true);
      if (order?.externalId && !operatorLookupId) {
        setOperatorLookupId(order.externalId);
      }
    } catch (err) {
      setOperatorError(err instanceof Error ? err.message : 'PIN petugas tidak valid.');
    } finally {
      setOperatorBusy(false);
    }
  };

  const handleOperatorEndSession = async (targetOrderId: string) => {
    if (!targetOrderId.trim() || operatorBusy) return;
    setOperatorBusy(true);
    setOperatorError(null);
    try {
      await operatorEndPaidSession({
        operatorPin: operatorPin.trim(),
        orderId: targetOrderId,
      });
      const res = await operatorListPaymentOrders(operatorPin.trim());
      setOperatorOrders(res.orders);
      setOperatorSummary(res.summary);
      setOperatorAuditLog(res.auditLog);
    } catch (err) {
      setOperatorError(err instanceof Error ? err.message : 'Gagal mengakhiri sesi.');
    } finally {
      setOperatorBusy(false);
    }
  };

  const handleOperatorWaiveOvertime = async (targetOrderId: string) => {
    if (!targetOrderId.trim() || operatorBusy) return;
    setOperatorBusy(true);
    setOperatorError(null);
    try {
      await operatorWaiveOvertimeFee({
        operatorPin: operatorPin.trim(),
        orderId: targetOrderId,
        reason: 'Pembebasan biaya overtime melalui Panel Petugas',
      });
      const res = await operatorListPaymentOrders(operatorPin.trim());
      setOperatorOrders(res.orders);
      setOperatorSummary(res.summary);
      setOperatorAuditLog(res.auditLog);
    } catch (err) {
      setOperatorError(
        err instanceof Error ? err.message : 'Gagal membebaskan biaya overtime.',
      );
    } finally {
      setOperatorBusy(false);
    }
  };

  const handleOperatorManualSession = async (paymentMethod: 'CASH' | 'COMPLIMENTARY') => {
    if (!operatorPin.trim() || operatorBusy || !targetPackageId) return;
    setOperatorBusy(true);
    setOperatorError(null);
    try {
      const res = await operatorActivateManualSession({
        operatorPin: operatorPin.trim(),
        packageId: targetPackageId,
        paymentMethod,
        previousOrderId: order?.orderId ?? null,
      });
      setOperatorModalOpen(false);
      // Immediately unlock 10-minute session & redirect to /frames without Fintar dependency
      clearPendingPaymentOrderStorage();
      activatePaidSession(res.unlockedSession);
      navigate('/frames', { replace: true });
    } catch (err) {
      setOperatorError(err instanceof Error ? err.message : 'Gagal membuka sesi manual.');
    } finally {
      setOperatorBusy(false);
    }
  };

  const handleOperatorRecoverOrder = async (targetId: string) => {
    if (!targetId.trim() || operatorBusy) return;
    setOperatorBusy(true);
    setOperatorError(null);
    try {
      const res = await operatorUnlockPaidOrder({
        operatorPin: operatorPin.trim(),
        orderIdOrExternalId: targetId.trim(),
      });
      setOperatorModalOpen(false);
      setOrder(res.order);
      handleVerifiedUnlock(res.unlockedSession);
    } catch (err) {
      setOperatorError(err instanceof Error ? err.message : 'Gagal memulihkan transaksi.');
    } finally {
      setOperatorBusy(false);
    }
  };

  return (
    <main
      data-testid="payment-page"
      className="relative z-10 flex min-h-0 w-full flex-1 flex-col items-center justify-center px-4 py-4 sm:px-6"
    >
      <div className="flex w-full max-w-4xl flex-col gap-4">
        {/* Top Bar: Back Button | CEKREKLABS LEGO Brand Logo | Operator Help Button */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <BrickButton
            label="KEMBALI"
            ariaLabel="Kembali ke pemilihan paket"
            color="yellow"
            studCount={2}
            studRows={1}
            size="xs"
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={handleBackToHome}
          />

          <div className="inline-flex items-center justify-center">
            <img
              src="/cekreklabs-logo.png"
              alt={id.navbar.brand}
              className="h-12 w-auto select-none object-contain drop-shadow-[0_6px_14px_rgba(4,24,44,0.45)] sm:h-14"
              draggable={false}
            />
          </div>

          <button
            type="button"
            data-testid="operator-help-btn"
            onClick={() => {
              playBrickSnap(soundEnabled);
              setOperatorError(null);
              setOperatorModalOpen(true);
            }}
            className="plastic-grain inline-flex h-9 cursor-pointer items-center gap-1.5 bg-[#053B5E] px-3 text-xs font-extrabold uppercase tracking-wider text-[#D7EEFF] shadow-[0_4px_10px_rgba(4,24,44,0.35)] transition-colors hover:bg-[#085280] hover:text-white"
          >
            <Wrench className="h-3.5 w-3.5 text-[#FFCC13]" />
            <span>Bantuan Petugas</span>
          </button>
        </header>

        {/* Main LEGO Payment Stage */}
        <section
          aria-labelledby="payment-heading"
          style={{
            backgroundColor: 'rgba(6, 94, 145, 0.94)',
            boxShadow:
              'inset 2px 2px 0 rgba(145, 212, 255, 0.30), inset -2px -3px 0 rgba(3, 46, 78, 0.65), 0 20px 42px rgba(4, 24, 44, 0.48)',
          }}
          className="plastic-grain grid grid-cols-1 items-stretch gap-6 p-5 text-[#FFF9EB] sm:p-7 lg:grid-cols-12"
        >
          {/* LEFT COLUMN: Package Summary & Payment Instructions */}
          <div className="flex flex-col justify-between gap-5 lg:col-span-5">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="bg-[#FFCC13] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-widest text-[#17222C]">
                  PEMBAYARAN QRIS
                </span>
                {config?.mode === 'test' && (
                  <span
                    data-testid="fintar-sandbox-badge"
                    className="bg-[#F4771D] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#17222C]"
                  >
                    MODE UJI (SANDBOX)
                  </span>
                )}
              </div>

              <h1
                id="payment-heading"
                data-testid="payment-package-title"
                className="font-display text-2xl font-extrabold leading-tight text-[#FFF9EB] sm:text-3xl"
              >
                {pkgSpec.title}
              </h1>

              <div className="flex flex-col gap-1.5 bg-[#043C5E] p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#9FD0EE]">
                    Harga Paket
                  </span>
                  <span
                    data-testid="payment-package-price"
                    className="font-display text-2xl font-extrabold text-[#FFCC13]"
                  >
                    {formatPackagePriceIdr(displayPrice)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-xs font-bold text-[#D8EEFF]">
                  <span>Durasi Sesi</span>
                  <span>{displayDurationMin} menit (setelah lunas)</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#D8EEFF]">
                  <span>Akses Filter</span>
                  <span>{pkgSpec.filterEnabled ? 'Semua 74 Filter Aktif' : 'Foto Natural (Tanpa Filter)'}</span>
                </div>
                {order && (
                  <div className="mt-1 border-t border-white/10 pt-2 font-mono text-[11px] text-[#9FD0EE]">
                    Ref: {order.externalId}
                  </div>
                )}
              </div>
            </div>

            {/* Clear Session Duration & Overtime Fee Policy (shown before payment) */}
            <div
              data-testid="payment-overtime-policy"
              className="flex flex-col gap-1.5 border-l-4 border-[#FFCC13] bg-[#043C5E]/95 p-3.5 text-xs font-bold leading-relaxed text-[#E6F4FF]"
            >
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673]">
                Ketentuan Waktu & Biaya Tambahan
              </div>
              <ul className="space-y-0.5 text-[11px] font-semibold text-[#D8EEFF]">
                <li>Durasi sesi {displayDurationMin} menit.</li>
                <li>
                  Toleransi tambahan waktu{' '}
                  {Math.round((config?.overtimePaymentThresholdSeconds ?? 300) / 60)} menit.
                </li>
                <li className="text-[#FFE673]">
                  Penggunaan lebih dari{' '}
                  {displayDurationMin +
                    Math.round((config?.overtimePaymentThresholdSeconds ?? 300) / 60)}{' '}
                  menit dikenakan biaya tambahan{' '}
                  {formatPackagePriceIdr(config?.overtimeFee ?? 5000)}.
                </li>
                <li>Biaya tambahan wajib dilunasi sebelum mencetak foto.</li>
              </ul>
            </div>

            {/* Official Fintar Payment Instructions */}
            <div className="flex flex-col gap-2 bg-[#043C5E]/85 p-4">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#FFE673]">
                {order?.instructions?.title ?? 'Cara Pembayaran QRIS'}
              </h2>
              <ol className="list-decimal space-y-1.5 pl-4 text-xs font-medium leading-relaxed text-[#D8EEFF]">
                {(
                  order?.instructions?.steps ?? [
                    'Buka aplikasi mobile banking atau e-wallet pendukung QRIS.',
                    'Pindai kode QRIS di sebelah kanan dan konfirmasi pembayaran sesuai nominal.',
                    `Sesi foto ${displayDurationMin} menit terbuka otomatis begitu pembayaran terverifikasi.`,
                  ]
                ).map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            </div>

            {/* Privacy Notice (Required before initial payment) */}
            <div
              data-testid="payment-privacy-notice"
              className="flex flex-col gap-1 bg-[#032D47]/90 p-3.5 text-[11px] font-medium leading-relaxed text-[#B8DDF7]"
            >
              <div className="font-extrabold uppercase tracking-wider text-[#FFE673]">
                Privasi & Penyimpanan Galeri Pribadi
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                <li>Seluruh hasil jepretan, termasuk foto ulang, akan tersimpan dalam galeri pribadi.</li>
                <li>Galeri dapat diakses oleh siapa pun yang memiliki QR atau link rahasia.</li>
                <li>Seluruh hasil foto disimpan selama 7 hari, lalu seluruh media dihapus otomatis.</li>
              </ul>
            </div>
          </div>

          {/* RIGHT COLUMN: Top-aligned Payment Method Tabs (QRIS vs CASH 6-Digit Code) -> Verified Unlock */}
          <div className="flex flex-col items-center justify-start bg-[#043C5E] p-5 sm:p-6 lg:col-span-7">
            {/* Payment Method Selector Tabs (hidden once unlocked; respects Admin QRIS/CASH toggles) */}
            {effectiveStatus !== 'succeeded' && (
              <div
                role="tablist"
                aria-label="Pilih metode pembayaran"
                className={`mb-3.5 grid w-full max-w-md gap-2 ${
                  qrisEnabledSetting && cashEnabledSetting ? 'grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {qrisEnabledSetting && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentTab === 'QRIS'}
                    data-testid="payment-tab-qris"
                    onClick={() => {
                      playBrickSnap(soundEnabled);
                      setPaymentTab('QRIS');
                      setCashError(null);
                    }}
                    className={`flex items-center justify-center gap-2 border-b-4 px-3 py-2.5 font-display text-xs font-extrabold uppercase tracking-wider transition ${paymentTab === 'QRIS'
                      ? 'border-[#C69600] bg-[#FFCC13] text-[#17222C]'
                      : 'border-[#041E30] bg-[#07273D] text-[#CBE6FA] hover:bg-[#0B3654]'
                      }`}
                  >
                    <QrCode className="h-4 w-4" />
                    <span>QRIS Otomatis</span>
                  </button>
                )}
                {cashEnabledSetting && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentTab === 'CASH'}
                    data-testid="payment-tab-cash"
                    onClick={() => {
                      playBrickSnap(soundEnabled);
                      setPaymentTab('CASH');
                      setCashError(null);
                    }}
                    className={`flex items-center justify-center gap-2 border-b-4 px-3 py-2.5 font-display text-xs font-extrabold uppercase tracking-wider transition ${paymentTab === 'CASH'
                      ? 'border-[#C69600] bg-[#FFCC13] text-[#17222C]'
                      : 'border-[#041E30] bg-[#07273D] text-[#CBE6FA] hover:bg-[#0B3654]'
                      }`}
                  >
                    <Banknote className="h-4 w-4" />
                    <span>Bayar Tunai (CASH)</span>
                  </button>
                )}
              </div>
            )}

            {/* STATE 1: Verified Payment Succeeded -> Animated Green Checkmark! */}
            {effectiveStatus === 'succeeded' && (
              <div
                data-testid="payment-success-panel"
                className="preview-swap-in flex flex-col items-center gap-4 py-8 text-center"
              >
                <div className="flex h-20 w-20 items-center justify-center bg-[#219B20] text-white shadow-[0_10px_24px_rgba(0,0,0,0.35)]">
                  <CheckCircle2 className="h-12 w-12 animate-bounce" />
                </div>
                <h2 className="font-display text-3xl font-extrabold text-[#63CE62]">
                  Pembayaran Berhasil!
                </h2>
                <p className="max-w-sm text-sm font-semibold text-[#D8EEFF]">
                  {unlocked
                    ? `Sesi foto ${displayDurationMin} menit Anda telah aktif. Mengarahkan otomatis ke pemilihan bingkai...`
                    : 'Pembayaran diterima. Menyambungkan sesi foto...'}
                </p>
                {activationError && (
                  <div role="alert" className="max-w-sm space-y-3 text-sm text-[#FFE673]">
                    <p>{activationError}</p>
                    <button type="button" data-testid="retry-paid-session-btn"
                      className="bg-[#FFCC13] px-4 py-2 font-bold text-[#17222C]"
                      onClick={() => {
                        if (order?.unlockedSession && orderAccessToken) {
                          activationFailedRef.current = false;
                          void handleVerifiedUnlock(order.unlockedSession, { orderId: order.orderId, orderAccessToken });
                        }
                      }}>
                      Lanjutkan Sesi Tanpa Bayar Ulang
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* CASH 6-DIGIT CODE PANEL (Zero Fintar API calls; unified physical keyboard + touchscreen keypad) */}
            {effectiveStatus !== 'succeeded' && paymentTab === 'CASH' && (
              <div
                data-testid="payment-cash-panel"
                className="flex w-full max-w-md flex-col items-center gap-3.5 text-center"
              >
                <div className="w-full bg-[#07273D] p-3 text-left text-xs text-[#D8EEFF]">
                  <p className="font-extrabold uppercase tracking-wider text-[#FFE673]">
                    Cara Pembayaran Tunai (CASH)
                  </p>
                  <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                    <li>
                      Bayar tunai sebesar{' '}
                      <strong className="text-white">{formatPackagePriceIdr(displayPrice)}</strong>{' '}
                      kepada petugas CekrekLabs.
                    </li>
                    <li>Masukkan 6 digit kode pembayaran lewat keyboard atau keypad di bawah.</li>
                    <li>Tekan <strong>Enter</strong> atau klik <strong>Verifikasi Kode</strong>.</li>
                  </ol>
                </div>

                {/* 6-Digit Display Boxes (clickable to focus physical keyboard input) */}
                <div
                  data-testid="cash-code-display"
                  aria-label="Kode pembayaran 6 digit"
                  onClick={() => cashInputRef.current?.focus()}
                  className="grid w-full cursor-text grid-cols-6 gap-2"
                >
                  {[0, 1, 2, 3, 4, 5].map((idx) => {
                    const isFilled = Boolean(cashCode[idx]);
                    const isActiveSlot = idx === cashCode.length && cashCode.length < 6;
                    return (
                      <div
                        key={idx}
                        data-active-slot={isActiveSlot ? 'true' : 'false'}
                        className={`flex h-12 items-center justify-center border-2 font-mono text-2xl font-black transition-colors sm:h-13 ${
                          isFilled
                            ? 'border-[#FFCC13] bg-[#0B3654] text-[#FFCC13]'
                            : isActiveSlot
                              ? 'border-[#FFE673] bg-[#082E49] text-[#FFE673] ring-2 ring-[#FFCC13]/50'
                              : 'border-[#1E5C85] bg-[#062236] text-[#5B8EB0]'
                        }`}
                      >
                        {cashCode[idx] ?? (isActiveSlot ? '_' : '•')}
                      </div>
                    );
                  })}
                </div>

                {/* Real focusable numeric input for physical keyboard, paste & screen readers */}
                <input
                  ref={cashInputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  aria-label="Input kode pembayaran 6 digit"
                  data-testid="cash-code-input"
                  value={cashCode}
                  onChange={(e) => {
                    if (cashSubmittingRef.current) return;
                    const digits = e.target.value.replace(/\D+/g, '').slice(0, 6);
                    setCashCode(digits);
                    setCashError(null);
                  }}
                  className="sr-only"
                />

                {cashError && (
                  <p
                    role="alert"
                    data-testid="cash-code-error"
                    className="w-full bg-[#E52420] px-3 py-2 text-xs font-bold text-white"
                  >
                    {cashError}
                  </p>
                )}

                {/* Touchscreen Numeric Keypad */}
                <div className="grid w-full grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      data-testid={`cash-keypad-${digit}`}
                      disabled={cashSubmitting}
                      onClick={() => {
                        playBrickSnap(soundEnabled);
                        setCashError(null);
                        setCashCode((prev) => (prev.length < 6 ? prev + digit : prev));
                      }}
                      className="h-11 border-b-4 border-[#041B2B] bg-[#0B3E61] font-mono text-xl font-black text-white shadow hover:bg-[#10517D] active:translate-y-0.5 disabled:opacity-50 sm:h-12"
                    >
                      {digit}
                    </button>
                  ))}
                  <button
                    type="button"
                    data-testid="cash-keypad-clear"
                    disabled={cashSubmitting}
                    onClick={() => {
                      playBrickSnap(soundEnabled);
                      setCashCode('');
                      setCashError(null);
                    }}
                    className="h-11 border-b-4 border-[#7A100E] bg-[#C9221F] font-display text-xs font-extrabold uppercase text-white hover:bg-[#DF2B28] active:translate-y-0.5 disabled:opacity-50 sm:h-12"
                  >
                    Hapus
                  </button>
                  <button
                    type="button"
                    data-testid="cash-keypad-0"
                    disabled={cashSubmitting}
                    onClick={() => {
                      playBrickSnap(soundEnabled);
                      setCashError(null);
                      setCashCode((prev) => (prev.length < 6 ? prev + '0' : prev));
                    }}
                    className="h-11 border-b-4 border-[#041B2B] bg-[#0B3E61] font-mono text-xl font-black text-white shadow hover:bg-[#10517D] active:translate-y-0.5 disabled:opacity-50 sm:h-12"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    data-testid="cash-keypad-backspace"
                    disabled={cashSubmitting}
                    aria-label="Hapus satu digit"
                    onClick={() => {
                      playBrickSnap(soundEnabled);
                      setCashCode((prev) => prev.slice(0, -1));
                      setCashError(null);
                    }}
                    className="flex h-11 items-center justify-center border-b-4 border-[#041B2B] bg-[#082F4A] text-white hover:bg-[#0D4164] active:translate-y-0.5 disabled:opacity-50 sm:h-12"
                  >
                    <Delete className="h-5 w-5" />
                  </button>
                </div>

                <BrickButton
                  label={cashSubmitting ? 'MEMVERIFIKASI KODE...' : 'VERIFIKASI KODE'}
                  color="yellow"
                  studCount={4}
                  studRows={1}
                  size="md"
                  className="w-full"
                  disabled={cashSubmitting || cashCode.length !== 6}
                  data-testid="verify-cash-code-btn"
                  icon={
                    cashSubmitting ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5" />
                    )
                  }
                  onClick={() => void handleVerifyCashCode()}
                />
              </div>
            )}

            {/* STATE 2: Loading / Creating Direct QRIS Automatically */}
            {paymentTab === 'QRIS' && effectiveStatus === 'loading' && (
              <div
                data-testid="payment-qris-loading"
                className="flex flex-col items-center gap-3 py-12 text-center"
              >
                <Loader2 className="h-12 w-12 animate-spin text-[#FFCC13]" />
                <h2 className="font-display text-xl font-extrabold text-[#FFF9EB]">
                  Membuat Kode QRIS Dinamis...
                </h2>
                <p className="max-w-xs text-xs font-semibold text-[#CBE6FA]">
                  Menghubungkan ke Fintar.id untuk nominal {formatPackagePriceIdr(displayPrice)}.
                </p>
              </div>
            )}

            {/* STATE 2b: Error creating QRIS -> Retry button (no customer form) */}
            {paymentTab === 'QRIS' && effectiveStatus === 'error' && (
              <div
                data-testid="payment-qris-error"
                className="flex w-full max-w-md flex-col items-center gap-4 py-8 text-center"
              >
                <AlertTriangle className="h-10 w-10 text-[#FFCC13]" />
                <p role="alert" className="bg-[#E52420] px-4 py-2 text-xs font-bold text-white">
                  {formError ?? 'Gagal membuat kode QRIS. Silakan coba lagi.'}
                </p>
                <BrickButton
                  label="COBA BUAT QRIS LAGI"
                  color="yellow"
                  studCount={4}
                  studRows={1}
                  size="md"
                  icon={<QrCode className="h-4 w-4" />}
                  onClick={() => void submitCreateOrder(false)}
                />
              </div>
            )}

            {/* STATE 3: Active Dynamic QRIS Waiting for Payment */}
            {paymentTab === 'QRIS' && effectiveStatus === 'pending' && order && (
              <div
                data-testid="payment-qris-active"
                className="flex w-full flex-col items-center gap-3.5"
              >
                {/* Status + Provider Expiry Countdown */}
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <span
                    data-testid="payment-status-pending"
                    className="inline-flex items-center gap-1.5 bg-[#FFCC13] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#17222C]"
                  >
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Menunggu Pembayaran</span>
                  </span>

                  <span
                    data-testid="qris-expiry-countdown"
                    className="inline-flex items-center gap-1.5 bg-[#07273D] px-3 py-1 font-mono text-xs font-extrabold text-[#FFE673]"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>Berlaku {formatRemainingSeconds(remainingQrSeconds)}</span>
                  </span>
                </div>

                {/* Pure Clean White QRIS Box — ZERO LEGO decorations on top of QRIS area! */}
                <div
                  data-testid="qris-white-frame"
                  style={{ backgroundColor: '#FFFFFF' }}
                  className="flex items-center justify-center bg-white p-4 shadow-[0_12px_28px_rgba(0,0,0,0.42)]"
                >
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`Kode QRIS Dinamis CekrekLabs ${formatPackagePriceIdr(order.amount)}`}
                      data-testid="dynamic-qris-image"
                      className="block h-[250px] w-[250px] select-none object-contain sm:h-[280px] sm:w-[280px]"
                      draggable={false}
                    />
                  ) : (
                    <div className="flex h-[250px] w-[250px] items-center justify-center bg-white text-xs font-bold text-[#17222C] sm:h-[280px] sm:w-[280px]">
                      Memuat gambar QRIS...
                    </div>
                  )}
                </div>

                <p className="text-center text-xs font-semibold text-[#CBE6FA]">
                  Pindai QRIS di atas — halaman akan terbuka otomatis setelah pembayaran berhasil.
                </p>

                {networkNotice && (
                  <p className="text-center text-[11px] font-bold text-[#FFE673]">
                    {networkNotice}
                  </p>
                )}

                {formError && (
                  <div
                    role="alert"
                    className="bg-[#E52420] px-3 py-1.5 text-xs font-bold text-white"
                  >
                    {formError}
                  </div>
                )}

                {/* Safe Backend Reconciliation Check (never unlocks unless Fintar confirms status === succeeded) */}
                <button
                  type="button"
                  data-testid="check-payment-status-btn"
                  disabled={checkingStatus}
                  onClick={() => void handleReconcileCheck()}
                  className="inline-flex cursor-pointer items-center gap-1.5 bg-[#07273D] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#D7EEFF] transition-colors hover:bg-[#093858] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                  <span>{checkingStatus ? 'Memeriksa...' : 'Periksa Status Pembayaran'}</span>
                </button>
              </div>
            )}

            {/* STATE 4: Expired or Failed QRIS — Old QRIS Hidden Immediately! */}
            {paymentTab === 'QRIS' && (effectiveStatus === 'expired' || effectiveStatus === 'failed') && (
              <div
                data-testid="payment-qris-expired"
                className="flex max-w-md flex-col items-center gap-4 py-6 text-center"
              >
                <div className="flex h-14 w-14 items-center justify-center bg-[#E52420] text-white">
                  <ShieldAlert className="h-8 w-8" />
                </div>
                <h2 className="font-display text-2xl font-extrabold text-[#FFE673]">
                  {effectiveStatus === 'failed' ? 'Pembayaran Gagal' : 'QRIS Kedaluwarsa'}
                </h2>
                <p className="text-xs font-semibold leading-relaxed text-[#D8EEFF] sm:text-sm">
                  {effectiveStatus === 'failed'
                    ? 'Transaksi sebelumnya tidak berhasil diproses. Silakan buat kode QRIS baru.'
                    : 'Batas waktu pembayaran QRIS telah habis. Sistem akan memeriksa transaksi sebelumnya terlebih dahulu sebelum membuat QRIS baru agar tidak terjadi pembayaran ganda.'}
                </p>

                {formError && (
                  <div
                    role="alert"
                    className="bg-[#E52420] px-3 py-2 text-xs font-bold text-white"
                  >
                    {formError}
                  </div>
                )}

                <BrickButton
                  label={creatingOrder ? 'MEMERIKSA & MEMBUAT...' : 'BUAT QRIS BARU'}
                  testId="regenerate-qris-btn"
                  color="yellow"
                  studCount={4}
                  studRows={1}
                  size="md"
                  disabled={creatingOrder}
                  icon={
                    creatingOrder ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )
                  }
                  onClick={() => void submitCreateOrder(true)}
                />
              </div>
            )}
          </div>
        </section>
      </div>

      {/* PIN-Protected Operator Assistance & Transaction Recovery Modal */}
      {operatorModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bantuan Petugas Pembayaran"
          data-testid="operator-payment-modal"
          onClick={() => setOperatorModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#03111E]/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#065E91',
              boxShadow:
                'inset 2px 2px 0 rgba(145,212,255,0.3), inset -2px -3px 0 rgba(3,46,78,0.65), 0 22px 44px rgba(0,0,0,0.6)',
            }}
            className="plastic-grain flex max-h-[85dvh] w-full max-w-lg flex-col gap-4 overflow-y-auto p-5 text-[#FFF9EB]"
          >
            <div className="flex items-center justify-between border-b border-white/15 pb-2.5">
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-[#FFCC13]" />
                <h2 className="font-display text-lg font-extrabold">Pemulihan Transaksi Petugas</h2>
              </div>
              <button
                type="button"
                onClick={() => setOperatorModalOpen(false)}
                aria-label="Tutup bantuan petugas"
                className="bg-[#E52420] p-1.5 text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!operatorAuthed ? (
              <form onSubmit={(e) => void handleOperatorAuthAndLoad(e)} className="flex flex-col gap-3">
                <p className="text-xs font-medium text-[#D8EEFF]">
                  Masukkan PIN petugas untuk memeriksa rekonsiliasi Fintar atau memulihkan pembayaran yang terlambat masuk setelah QRIS kedaluwarsa.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  value={operatorPin}
                  onChange={(e) => setOperatorPin(e.target.value)}
                  placeholder="PIN Petugas"
                  aria-label="PIN Petugas"
                  className="w-full border-0 bg-[#043C5E] px-3.5 py-2.5 text-sm font-bold text-white placeholder:text-[#8BBAD9] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
                />
                {operatorError && (
                  <p role="alert" className="bg-[#E52420] px-3 py-1.5 text-xs font-bold text-white">
                    {operatorError}
                  </p>
                )}
                <BrickButton
                  type="submit"
                  label={operatorBusy ? 'MEMVERIFIKASI...' : 'BUKA PANEL PETUGAS'}
                  color="yellow"
                  studCount={3}
                  studRows={1}
                  size="sm"
                  disabled={operatorBusy}
                />
              </form>
            ) : (
              <div className="flex flex-col gap-3.5">
                {/* Quick Offline Manual Session Actions (LEGO Yellow = Cash, Green = Free/Test, Red = Back) */}
                <div
                  data-testid="operator-manual-actions"
                  className="flex flex-col gap-2.5 border border-[#FFCC13]/35 bg-[#043C5E] p-3.5"
                >
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673]">
                    Buka Sesi Manual ({pkgSpec.title} · 10 Menit · Offline Ready)
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <BrickButton
                      testId="operator-cash-session-btn"
                      label={`TUNAI ${formatPackagePriceIdr(displayPrice)}`}
                      color="yellow"
                      studCount={3}
                      studRows={1}
                      size="sm"
                      disabled={operatorBusy}
                      onClick={() => void handleOperatorManualSession('CASH')}
                      className="w-full"
                    />
                    <BrickButton
                      testId="operator-free-session-btn"
                      label="SESI GRATIS / TEST"
                      color="green"
                      studCount={3}
                      studRows={1}
                      size="sm"
                      disabled={operatorBusy}
                      onClick={() => void handleOperatorManualSession('COMPLIMENTARY')}
                      className="w-full"
                    />
                    <BrickButton
                      testId="operator-back-qris-btn"
                      label="KEMBALI"
                      color="red"
                      studCount={2}
                      studRows={1}
                      size="sm"
                      disabled={operatorBusy}
                      onClick={() => setOperatorModalOpen(false)}
                      className="w-full"
                    />
                  </div>
                </div>

                {operatorSummary && (
                  <div
                    data-testid="operator-revenue-summary"
                    className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3"
                  >
                    <div className="bg-[#043C5E] p-2">
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#9FD0EE]">
                        QRIS Fintar
                      </div>
                      <div className="mt-0.5 font-display text-sm font-extrabold text-[#FFCC13]">
                        {formatPackagePriceIdr(operatorSummary.qrisPackageRevenue ?? operatorSummary.packageRevenue)}
                      </div>
                      <div className="text-[10px] text-[#CBE6FA]">
                        {operatorSummary.qrisPackageCount ?? operatorSummary.paidPackageCount} sesi
                      </div>
                    </div>
                    <div className="bg-[#043C5E] p-2">
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#9FD0EE]">
                        Pembayaran Tunai
                      </div>
                      <div className="mt-0.5 font-display text-sm font-extrabold text-[#63CE62]">
                        {formatPackagePriceIdr(operatorSummary.cashPackageRevenue ?? 0)}
                      </div>
                      <div className="text-[10px] text-[#CBE6FA]">
                        {operatorSummary.cashPackageCount ?? 0} sesi
                      </div>
                    </div>
                    <div className="bg-[#043C5E] p-2">
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#9FD0EE]">
                        Sesi Gratis (Rp0)
                      </div>
                      <div className="mt-0.5 font-display text-sm font-extrabold text-[#D8EEFF]">
                        {operatorSummary.complimentaryCount ?? 0} sesi
                      </div>
                      <div className="text-[10px] text-[#9FD0EE]">Bukan pendapatan</div>
                    </div>
                    <div className="bg-[#043C5E] p-2">
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#9FD0EE]">
                        Overtime QRIS
                      </div>
                      <div className="mt-0.5 font-display text-sm font-extrabold text-[#FFCC13]">
                        {formatPackagePriceIdr(operatorSummary.qrisOvertimeRevenue ?? 0)}
                      </div>
                      <div className="text-[10px] text-[#CBE6FA]">
                        {operatorSummary.qrisOvertimeCount ?? 0} transaksi
                      </div>
                    </div>
                    <div className="bg-[#043C5E] p-2">
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#9FD0EE]">
                        Overtime Tunai
                      </div>
                      <div className="mt-0.5 font-display text-sm font-extrabold text-[#63CE62]">
                        {formatPackagePriceIdr(operatorSummary.cashOvertimeRevenue ?? 0)}
                      </div>
                      <div className="text-[10px] text-[#CBE6FA]">
                        {operatorSummary.cashOvertimeCount ?? 0} transaksi
                      </div>
                    </div>
                    <div className="bg-[#043C5E] p-2">
                      <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#9FD0EE]">
                        Bebas Overtime
                      </div>
                      <div className="mt-0.5 font-display text-sm font-extrabold text-[#FFE673]">
                        {operatorSummary.waivedOvertimeCount} sesi
                      </div>
                      <div className="text-[10px] text-[#9FD0EE]">Tercatat audit log</div>
                    </div>
                  </div>
                )}

                {operatorWebhookUrl && (
                  <div className="bg-[#043C5E] p-2.5 text-[11px]">
                    <div className="font-extrabold uppercase tracking-wider text-[#FFE673]">
                      URL Webhook Fintar Aktif:
                    </div>
                    <div className="mt-1 select-all break-all font-mono text-xs text-[#63CE62]">
                      {operatorWebhookUrl}
                    </div>
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={operatorLookupId}
                    onChange={(e) => setOperatorLookupId(e.target.value)}
                    placeholder="Order ID / External ID (CL-...)"
                    aria-label="Order ID atau External ID"
                    className="flex-1 border-0 bg-[#043C5E] px-3 py-2 font-mono text-xs font-bold text-white placeholder:text-[#8BBAD9]"
                  />
                  <button
                    type="button"
                    disabled={operatorBusy || !operatorLookupId.trim()}
                    onClick={() => void handleOperatorRecoverOrder(operatorLookupId)}
                    className="bg-[#FFCC13] px-3 py-2 text-xs font-extrabold uppercase text-[#17222C] disabled:opacity-50"
                  >
                    Verifikasi & Buka
                  </button>
                </div>

                {operatorError && (
                  <p role="alert" className="bg-[#E52420] px-3 py-1.5 text-xs font-bold text-white">
                    {operatorError}
                  </p>
                )}

                <div className="flex max-h-60 flex-col gap-1.5 overflow-y-auto">
                  {operatorOrders.length === 0 ? (
                    <p className="text-xs text-[#CBE6FA]">Belum ada riwayat transaksi.</p>
                  ) : (
                    operatorOrders.map((item) => (
                      <div
                        key={item.orderId}
                        className="flex items-center justify-between gap-2 bg-[#043C5E] p-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono text-[11px] font-bold text-[#FFE673]">
                            {item.externalId}
                          </div>
                          <div className="truncate text-[11px] text-[#D8EEFF]">
                            <span className="mr-1 bg-[#065E91] px-1 py-0.5 font-mono text-[9px] font-extrabold uppercase text-[#FFE673]">
                              {item.paymentMethod ?? 'QRIS'}
                            </span>
                            {item.customerName} · {formatPackagePriceIdr(item.amount)} ·{' '}
                            <strong>{item.status.toUpperCase()}</strong>
                            {item.latePaidNeedsRecovery ? ' (LATE PAID)' : ''}
                            {item.sessionConsumed ? ' (SELESAI)' : ''}
                          </div>
                          {item.sessionStartedAt && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#B8DDF7]">
                              <span>
                                Normal: {formatRemainingSeconds(item.normalDurationSeconds ?? 600)}
                              </span>
                              <span>·</span>
                              <span>
                                Aktual: {formatRemainingSeconds(item.actualDurationSeconds ?? 0)}
                              </span>
                              <span>·</span>
                              <span>Print: {(item.printStatus ?? 'idle').toUpperCase()}</span>
                              {(item.overtimeSeconds ?? 0) > 0 && (
                                <span
                                  data-testid="operator-order-overtime"
                                  className="bg-[#E52420] px-1.5 py-0.5 font-extrabold text-[#FFF9EB]"
                                >
                                  OVERTIME +{formatRemainingSeconds(item.overtimeSeconds ?? 0)}
                                </span>
                              )}
                              {item.overtimePaymentStatus && item.overtimePaymentStatus !== 'none' && (
                                <span
                                  className={`px-1.5 py-0.5 font-extrabold uppercase ${item.overtimePaymentStatus === 'paid' ||
                                    item.overtimePaymentStatus === 'waived'
                                    ? 'bg-[#219B20] text-white'
                                    : 'bg-[#FFCC13] text-[#17222C]'
                                    }`}
                                >
                                  OT: {item.overtimePaymentStatus}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="mt-0.5 truncate font-mono text-[9px] text-[#8BBAD9]">
                            Fintar: {item.fintarTransactionId}
                            {item.overtimeFintarTransactionId
                              ? ` · OT: ${item.overtimeFintarTransactionId}`
                              : ''}
                          </div>
                        </div>
                        {!item.sessionConsumed && (
                          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                            {item.overtimeRequired && (
                              <button
                                type="button"
                                disabled={operatorBusy}
                                onClick={() => void handleOperatorWaiveOvertime(item.orderId)}
                                className="bg-[#FFCC13] px-2 py-1 text-[10px] font-extrabold uppercase text-[#17222C] disabled:opacity-50"
                              >
                                Bebaskan OT
                              </button>
                            )}
                            {item.status === 'succeeded' && item.sessionStartedAt && (
                              <button
                                type="button"
                                disabled={operatorBusy}
                                onClick={() => void handleOperatorEndSession(item.orderId)}
                                className="bg-[#E52420] px-2 py-1 text-[10px] font-extrabold uppercase text-white disabled:opacity-50"
                              >
                                Akhiri
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={operatorBusy}
                              onClick={() => void handleOperatorRecoverOrder(item.orderId)}
                              className="bg-[#219B20] px-2.5 py-1 text-[10px] font-extrabold uppercase text-white disabled:opacity-50"
                            >
                              Pulihkan
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {operatorAuditLog.length > 0 && (
                  <div className="bg-[#043C5E] p-2.5 text-[10px] text-[#CBE6FA]">
                    <div className="mb-1 font-extrabold uppercase tracking-wider text-[#FFE673]">
                      Audit Log Pembebasan Overtime ({operatorAuditLog.length})
                    </div>
                    <div className="max-h-24 space-y-1 overflow-y-auto font-mono">
                      {operatorAuditLog.slice(0, 5).map((entry, idx) => (
                        <div key={idx} className="truncate">
                          {entry.timestamp.slice(11, 19)} · {entry.externalId ?? entry.orderId} ·{' '}
                          {entry.reason}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
};

import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { verifyPaidSessionOnBackend } from '../features/payments/paymentApi';
import { useSessionStore } from '../state/session';

interface PaidSessionGuardProps {
  children: React.ReactNode;
}

/**
 * Protects all customer session routes (`/frames`, `/booth`, `/review`, `/send-photo`, `/thank-you`)
 * against direct URL bypass or reuse of consumed transactions.
 * Validates both local state and backend `/api/payments/session/verify` whenever payment is enabled.
 */
export const PaidSessionGuard: React.FC<PaidSessionGuardProps> = ({ children }) => {
  const location = useLocation();
  const selectedPackage = useSessionStore((s) => s.selectedPackage);
  const pendingPackageId = useSessionStore((s) => s.pendingPackageId);
  const clearSelectedPackage = useSessionStore((s) => s.clearSelectedPackage);
  const syncSessionTimerFromBackend = useSessionStore((s) => s.syncSessionTimerFromBackend);

  // Normal 15-minute duration limit NEVER terminates an active paid session;
  // overtime continues seamlessly until customer confirms Print or operator ends the session.
  const hasValidLocalPaidSession = Boolean(
    selectedPackage &&
      selectedPackage.paymentStatus === 'paid' &&
      selectedPackage.paidSessionToken &&
      selectedPackage.orderId,
  );

  const [checking, setChecking] = useState(!hasValidLocalPaidSession);
  const [allowed, setAllowed] = useState(hasValidLocalPaidSession);

  useEffect(() => {
    let active = true;
    if (!hasValidLocalPaidSession) {
      setChecking(true);
    }

    void verifyPaidSessionOnBackend({
      orderId: selectedPackage?.orderId ?? null,
      paidSessionToken: selectedPackage?.paidSessionToken ?? null,
    })
      .then((res) => {
        if (!active) return;
        if (!res.paymentEnabled) {
          setAllowed(true);
          setChecking(false);
          return;
        }

        if (!res.valid || !selectedPackage || selectedPackage.paymentStatus !== 'paid') {
          if (res.reason === 'consumed' || res.reason === 'invalid_token') {
            clearSelectedPackage();
          }
          setAllowed(false);
          setChecking(false);
          return;
        }

        // Always sync authoritative backend timing & overtime billing state so refresh never resets timer or hides overtime
        if (res.session) {
          syncSessionTimerFromBackend({
            sessionStartedAt: res.session.sessionStartedAt,
            sessionExpiresAt: res.session.sessionExpiresAt,
            timerStoppedAt: res.session.timerStoppedAt,
            overtimePaymentStatus: res.session.overtimePaymentStatus,
            overtimeOrderId: res.session.overtimeOrderId,
            overtimeFee: res.session.overtimeFee,
            overtimeWarningSeconds: res.session.overtimeWarningSeconds,
            overtimePaymentThresholdSeconds: res.session.overtimePaymentThresholdSeconds,
          });
        }

        setAllowed(true);
        setChecking(false);
      })
      .catch(() => {
        if (!active) return;
        setAllowed(hasValidLocalPaidSession);
        setChecking(false);
      });

    return () => {
      active = false;
    };
  }, [
    clearSelectedPackage,
    hasValidLocalPaidSession,
    location.pathname,
    selectedPackage,
    syncSessionTimerFromBackend,
  ]);

  if (checking) {
    return (
      <div
        data-testid="paid-session-verifying"
        className="relative z-10 flex min-h-0 flex-1 items-center justify-center p-6 text-sm font-extrabold uppercase tracking-wider text-[#FFF9EB]"
      >
        Memverifikasi sesi CekrekLabs...
      </div>
    );
  }

  if (!allowed) {
    if (pendingPackageId) {
      return <Navigate to={`/payment?pkg=${pendingPackageId}`} replace />;
    }
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};

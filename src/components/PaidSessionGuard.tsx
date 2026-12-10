import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { verifyPaidSessionOnBackend } from '../features/payments/paymentApi';
import { useSessionStore } from '../state/session';

interface PaidSessionGuardProps {
  children: React.ReactNode;
}

/**
 * Protects all customer session routes (`/frames`, `/booth`, `/review`, `/complete`)
 * against direct URL bypass or reuse of consumed transactions.
 *
 * Single Source of Truth guarantees:
 * - Uses primitive session keys (`orderId`, `paidSessionToken`, `paymentStatus`) in effect deps
 *   so `syncSessionTimerFromBackend` never triggers infinite re-verification loops.
 * - Never kicks out an active paid customer on transient network/5xx errors, negative timer
 *   (overtime), unpaid overtime, or locked Basic filter entitlement.
 * - Clears stale/invalid local session state before redirecting to `/payment` so `/payment`
 *   can never bounce back to `/frames`.
 */
export const PaidSessionGuard: React.FC<PaidSessionGuardProps> = ({ children }) => {
  const location = useLocation();
  const orderId = useSessionStore((s) => s.selectedPackage?.orderId ?? null);
  const paidSessionToken = useSessionStore((s) => s.selectedPackage?.paidSessionToken ?? null);
  const paymentStatus = useSessionStore((s) => s.selectedPackage?.paymentStatus ?? null);
  const pendingPackageId = useSessionStore((s) => s.pendingPackageId);
  const clearSelectedPackage = useSessionStore((s) => s.clearSelectedPackage);
  const syncSessionTimerFromBackend = useSessionStore((s) => s.syncSessionTimerFromBackend);

  // Normal 10-minute duration limit NEVER terminates an active paid session;
  // overtime continues seamlessly until customer confirms Print or operator ends the session.
  const hasValidLocalPaidSession = Boolean(
    paymentStatus === 'paid' && paidSessionToken && orderId,
  );

  const [checking, setChecking] = useState(!hasValidLocalPaidSession);
  const [allowed, setAllowed] = useState(hasValidLocalPaidSession);

  useEffect(() => {
    let active = true;
    if (!hasValidLocalPaidSession) {
      setChecking(true);
    }

    void verifyPaidSessionOnBackend({
      orderId,
      paidSessionToken,
    })
      .then((res) => {
        if (!active) return;

        if (!res.paymentEnabled) {
          setAllowed(true);
          setChecking(false);
          return;
        }

        // Transient backend/network error must NEVER redirect an active paid customer out of their session
        if (res.transientError) {
          setAllowed(hasValidLocalPaidSession);
          setChecking(false);
          return;
        }

        if (!res.valid || paymentStatus !== 'paid') {
          if (
            res.reason === 'consumed' ||
            res.reason === 'invalid_token' ||
            res.reason === 'unpaid'
          ) {
            clearSelectedPackage();
          }
          setAllowed(false);
          setChecking(false);
          return;
        }

        // Sync authoritative backend timing, filter entitlement & overtime billing state
        if (res.session) {
          syncSessionTimerFromBackend({
            sessionStartedAt: res.session.sessionStartedAt,
            sessionExpiresAt: res.session.sessionExpiresAt,
            timerStoppedAt: res.session.timerStoppedAt,
            filterEnabled: res.session.filterEnabled,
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
        // Network failure: preserve active local paid session without redirecting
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
    orderId,
    paidSessionToken,
    paymentStatus,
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

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Home, MailCheck, Printer } from 'lucide-react';
import { BrickButton } from '../components/brick-system';
import { PrintStatusBadge } from '../features/delivery/components/PrintStatusBadge';
import {
  notifySessionClosed,
  pollBoothSession,
  retryPrintAsOperator,
} from '../features/delivery/boothApi';
import {
  clearPendingPaymentOrderStorage,
  consumePaidSessionOnBackend,
} from '../features/payments/paymentApi';
import { useIdolStore } from '../features/idols/store/idolStore';
import { cancelActiveLiveVideoJob } from '../features/livePhoto/liveVideoJobManager';
import { useSessionStore } from '../state/session';
import { playPrintComplete } from '../utils/sound';
import { id } from '../i18n';

const AUTO_RETURN_SECONDS = 8;

export const ThankYouPage: React.FC = () => {
  const navigate = useNavigate();

  const sessionId = useSessionStore((s) => s.sessionId);
  const sessionToken = useSessionStore((s) => s.sessionToken);
  const selectedFrameId = useSessionStore((s) => s.selectedFrameId);
  const exportObjectUrl = useSessionStore((s) => s.exportObjectUrl);
  const printJob = useSessionStore((s) => s.printJob);
  const emailJob = useSessionStore((s) => s.emailJob);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);

  const setPhase = useSessionStore((s) => s.setPhase);
  const setPrintJob = useSessionStore((s) => s.setPrintJob);
  const resetSession = useSessionStore((s) => s.resetSession);
  const resetIdolSession = useIdolStore((s) => s.resetIdolSession);

  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const playedCompleteChimeRef = useRef(false);
  const exitingRef = useRef(false);

  const hasActiveSession = Boolean(selectedFrameId && exportObjectUrl);

  const finishAndReturnHome = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    const currentPkg = useSessionStore.getState().selectedPackage;
    // Cancel any in-flight HD MP4 encoding job for this customer session
    cancelActiveLiveVideoJob(sessionId);
    // Mark paid transaction consumed (single-use!) and close session UI without cancelling active print/email jobs
    void consumePaidSessionOnBackend({
      orderId: currentPkg?.orderId ?? null,
      paidSessionToken: currentPkg?.paidSessionToken ?? null,
      sessionId,
    });
    clearPendingPaymentOrderStorage();
    void notifySessionClosed(sessionId, sessionToken);
    // Wipe all client customer photo/email data so next customer starts completely isolated
    resetSession();
    resetIdolSession();
    navigate('/', { replace: true });
  }, [navigate, resetIdolSession, resetSession, sessionId, sessionToken]);

  useEffect(() => {
    if (!hasActiveSession) {
      navigate('/', { replace: true });
      return;
    }
    setPhase('thankYou');
  }, [hasActiveSession, navigate, setPhase]);

  // Continue polling real printer status until confirmed completion or terminal state
  useEffect(() => {
    if (!hasActiveSession || !sessionId) return;
    let active = true;

    const syncStatus = async () => {
      try {
        const token = useSessionStore.getState().sessionToken;
        const remote = await pollBoothSession(sessionId, token);
        if (!active || !remote) return;
        setPrintJob(remote.printJob);
      } catch {
        // Keep current status on transient poll failure
      }
    };

    void syncStatus();
    const interval = window.setInterval(() => {
      const st = useSessionStore.getState().printJob;
      if ((st.status === 'completed' && st.completionConfirmed) || st.status === 'error' || st.status === 'unknown') {
        return;
      }
      void syncStatus();
    }, 1500);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [hasActiveSession, sessionId, setPrintJob]);

  const isPrintConfirmedComplete =
    printJob.status === 'completed' && printJob.completionConfirmed === true;
  const isPrintStillWorking =
    printJob.status === 'preparing' ||
    printJob.status === 'queued' ||
    printJob.status === 'printing';
  const isPrintError = printJob.status === 'error';

  // Play completion chime once when physical print completion is genuinely confirmed
  useEffect(() => {
    if (isPrintConfirmedComplete && !playedCompleteChimeRef.current) {
      playedCompleteChimeRef.current = true;
      playPrintComplete(soundEnabled);
    }
  }, [isPrintConfirmedComplete, soundEnabled]);

  // Safe auto-return to homepage ONLY once email is done/skipped AND print is not in error/still actively printing
  const safeToAutoReturn =
    (emailJob.status === 'sent' || emailJob.status === 'skipped') &&
    !isPrintStillWorking &&
    !isPrintError;

  useEffect(() => {
    if (!hasActiveSession || !safeToAutoReturn) {
      setSecondsLeft(null);
      return;
    }

    setSecondsLeft(AUTO_RETURN_SECONDS);
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(timer);
          finishAndReturnHome();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [finishAndReturnHome, hasActiveSession, safeToAutoReturn]);

  const handleOperatorRetry = async (operatorPin: string) => {
    const updated = await retryPrintAsOperator({ sessionId, operatorPin });
    setPrintJob(updated.printJob);
  };

  if (!hasActiveSession) return null;

  return (
    <main className="relative z-10 flex min-h-0 w-full flex-1 flex-col items-center justify-center px-4 py-8 sm:px-8">
      <div
        style={{
          backgroundColor: 'rgba(6, 94, 145, 0.90)',
          boxShadow:
            'inset 2px 2px 0 rgba(145, 212, 255, 0.28), inset -2px -3px 0 rgba(3, 46, 78, 0.62), 0 18px 36px rgba(4, 24, 44, 0.42)',
        }}
        className="plastic-grain flex w-full max-w-xl flex-col items-center gap-6 p-7 text-center text-[#FFF9EB] backdrop-blur-[2px] sm:p-10"
      >
        {/* Brand Badge */}
        <div
          style={{
            backgroundColor: '#FFCC13',
            boxShadow:
              'inset 2px 2px 0 rgba(255,244,184,0.85), inset -2px -3px 0 rgba(176,130,0,0.6), 0 6px 12px rgba(4,28,52,0.28)',
          }}
          className="plastic-grain inline-flex items-center gap-2 px-4 py-1.5 text-xs font-extrabold uppercase tracking-widest text-[#17222C]"
        >
          <span>{id.navbar.brand}</span>
        </div>

        {/* Main Icon & Thank You Heading */}
        <div className="flex flex-col items-center gap-3">
          <div
            className={`flex h-16 w-16 items-center justify-center shadow-[0_8px_18px_rgba(4,24,44,0.36)] ${isPrintConfirmedComplete
              ? 'bg-[#219B20] text-[#FFF9EB]'
              : isPrintError
                ? 'bg-[#E52420] text-[#FFF9EB]'
                : 'bg-[#FFCC13] text-[#17222C]'
              }`}
          >
            {isPrintConfirmedComplete ? (
              <CheckCircle2 className="h-9 w-9" />
            ) : (
              <Printer className="h-9 w-9" />
            )}
          </div>

          <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#FFF9EB] sm:text-4xl">
            {id.thankYou.title}
          </h1>

          {/* Honest Print Status Copy — NEVER claims completed when only queued! */}
          {isPrintConfirmedComplete ? (
            <p
              data-testid="thankyou-print-message"
              className="bg-[#219B20] px-4 py-2 text-base font-extrabold text-[#FFF9EB] shadow-[0_4px_10px_rgba(4,24,44,0.3)] sm:text-lg"
            >
              {id.thankYou.printDone}
            </p>
          ) : isPrintStillWorking ? (
            <p
              data-testid="thankyou-print-message"
              className="max-w-md text-sm font-bold leading-relaxed text-[#FFE673] sm:text-base"
            >
              {printJob.status === 'printing'
                ? id.thankYou.printActivePrinting
                : id.thankYou.printActiveQueued}
            </p>
          ) : isPrintError ? (
            <p
              data-testid="thankyou-print-message"
              className="max-w-md text-sm font-bold leading-relaxed text-[#FFB4B2] sm:text-base"
            >
              {id.thankYou.printError}
            </p>
          ) : (
            <p
              data-testid="thankyou-print-message"
              className="max-w-md text-sm font-bold leading-relaxed text-[#FFE673] sm:text-base"
            >
              {id.thankYou.printUnknown}
            </p>
          )}
        </div>

        {/* Email Delivery Confirmation + Spam Notice */}
        {emailJob.status === 'sent' && emailJob.recipient && (
          <div className="flex flex-col items-center gap-1 bg-[#054E78] px-4 py-2.5 text-xs font-extrabold text-[#D8EEFF]">
            <span className="inline-flex items-center gap-2">
              <MailCheck className="h-4 w-4 shrink-0 text-[#63CE62]" />
              <span>{id.thankYou.emailSentTitle(emailJob.recipient)}</span>
            </span>
            <span className="text-[11px] font-semibold text-[#FFE673]">
              {id.thankYou.spamNotice}
            </span>
          </div>
        )}

        {/* Compact Live Print Status Indicator (with Operator Retry if error) */}
        <div className="w-full">
          <PrintStatusBadge printJob={printJob} onOperatorRetry={handleOperatorRetry} />
        </div>

        {/* Auto-return notice & manual Home brick button */}
        <div className="flex w-full flex-col items-center gap-3 pt-1">
          {secondsLeft !== null && (
            <p
              data-testid="auto-return-countdown"
              className="text-xs font-bold uppercase tracking-wider text-[#CBE6FA]"
            >
              {id.thankYou.autoReturn(secondsLeft)}
            </p>
          )}

          <BrickButton
            label={id.thankYou.backHomeCta}
            color="yellow"
            studCount={4}
            studRows={2}
            size="md"
            icon={<Home className="h-4 w-4" />}
            onClick={finishAndReturnHome}
            className="w-full sm:w-auto"
          />
        </div>
      </div>
    </main>
  );
};

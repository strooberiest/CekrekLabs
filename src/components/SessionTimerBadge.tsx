import React, { useEffect, useRef, useState } from 'react';
import { BellRing, Clock, X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { BrickStud, getBrickColorSpec, type BrickTone } from './brick-system';
import { OvertimePaymentModal } from './OvertimePaymentModal';
import {
  computeSignedRemainingSeconds,
  formatRemainingSeconds,
  OVERTIME_FEE_IDR,
  OVERTIME_PAYMENT_THRESHOLD_SECONDS,
  OVERTIME_WARNING_SECONDS,
} from '../features/packages/packages';
import { useSessionStore } from '../state/session';

const ACTIVE_TIMER_ROUTE_PREFIXES = ['/frames', '/booth', '/review', '/idols'];

function isSessionTimerRoute(pathname: string): boolean {
  return ACTIVE_TIMER_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * Large top-right LEGO brick 10-minute session timer + Red Vignette Warning (-02:00)
 * + Automatic Overtime Payment Modal (past -05:00 / >15 min total).
 * - Starts immediately when Fintar QRIS payment is verified (`selectedPackage.expiresAt`).
 * - Continues counting into negative overtime (`-00:01`, `-02:00`, `-05:01`, ...).
 * - Red vignette (`pointer-events: none`, radial-gradient) appears gradually at -02:00
 *   and stops immediately when overtime is paid/waived or session completes.
 *   Pure viewport UI overlay — NEVER baked into photos, MP4s, print sheets, or emails!
 * - Automatic Rp5.000 QRIS modal opens past -05:00, safely waiting if a camera shot is in progress.
 */
export const SessionTimerBadge: React.FC = () => {
  const location = useLocation();
  const selectedPackage = useSessionStore((s) => s.selectedPackage);
  const phase = useSessionStore((s) => s.phase);
  const [now, setNow] = useState(() => Date.now());
  const [fiveMinToastVisible, setFiveMinToastVisible] = useState(false);
  const warnedSessionKeyRef = useRef<string | null>(null);

  const shouldDisplay = Boolean(
    selectedPackage &&
      !selectedPackage.timerStoppedAt &&
      isSessionTimerRoute(location.pathname),
  );

  useEffect(() => {
    if (!shouldDisplay) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [shouldDisplay]);

  const signedRemainingSec = selectedPackage
    ? computeSignedRemainingSeconds(selectedPackage.expiresAt, now)
    : 0;

  // Brief non-intrusive 5-minute warning toast (strictly once per active session)
  useEffect(() => {
    if (!shouldDisplay || !selectedPackage) return;
    const sessionKey = `${selectedPackage.orderId ?? 'pkg'}:${selectedPackage.selectedAt}`;
    if (
      signedRemainingSec <= 300 &&
      signedRemainingSec > 0 &&
      warnedSessionKeyRef.current !== sessionKey
    ) {
      warnedSessionKeyRef.current = sessionKey;
      setFiveMinToastVisible(true);
      const dismissTimer = window.setTimeout(() => {
        setFiveMinToastVisible(false);
      }, 6000);
      return () => window.clearTimeout(dismissTimer);
    }
  }, [signedRemainingSec, selectedPackage, shouldDisplay]);

  if (!shouldDisplay || !selectedPackage) {
    return null;
  }

  const warningSec = selectedPackage.overtimeWarningSeconds ?? OVERTIME_WARNING_SECONDS;
  const thresholdSec =
    selectedPackage.overtimePaymentThresholdSeconds ?? OVERTIME_PAYMENT_THRESHOLD_SECONDS;
  const overtimeFee = selectedPackage.overtimeFee ?? OVERTIME_FEE_IDR;
  const overtimeSettled =
    selectedPackage.overtimePaymentStatus === 'paid' ||
    selectedPackage.overtimePaymentStatus === 'waived';

  const isOvertime = signedRemainingSec < 0;
  const overtimeElapsedSec = isOvertime ? Math.abs(signedRemainingSec) : 0;

  // Red vignette warning starts at -02:00 (120s overtime), ramps smoothly from 0.22 -> 0.54, stops once paid/waived
  const showRedVignette = !overtimeSettled && overtimeElapsedSec >= warningSec;
  const vignetteProgress = showRedVignette
    ? Math.min(1, (overtimeElapsedSec - warningSec) / Math.max(1, thresholdSec - warningSec))
    : 0;
  const vignetteEdgeAlpha = (0.24 + vignetteProgress * 0.3).toFixed(3);
  const vignetteMidAlpha = (0.08 + vignetteProgress * 0.12).toFixed(3);

  // Automatic overtime QRIS modal triggers past -05:00 (> 300s overtime = > 15 min total)
  // Safely defers while a countdown/shot is actively in progress!
  const isCaptureInProgress =
    phase === 'countdown' || phase === 'capturing' || phase === 'betweenShots';
  const showOvertimeModal = Boolean(
    !overtimeSettled &&
      overtimeElapsedSec > thresholdSec &&
      !isCaptureInProgress &&
      selectedPackage.orderId &&
      selectedPackage.paidSessionToken,
  );

  const totalUsageSeconds = Math.max(
    0,
    Math.floor((now - selectedPackage.selectedAt) / 1000),
  );

  const isRed = signedRemainingSec <= 60;
  const isOrange = !isRed && signedRemainingSec <= 180;
  const tone: BrickTone = isRed ? 'red' : isOrange ? 'orange' : 'yellow';
  const spec = getBrickColorSpec(tone, 'vivid');
  const formattedTime = formatRemainingSeconds(signedRemainingSec);
  const headerLabel = isOvertime ? 'LEWAT WAKTU' : 'WAKTU SESI';

  return (
    <>
      {/* Full-Viewport Red Vignette Warning Overlay (starts at -02:00, pointer-events: none, UI-only) */}
      {showRedVignette && (
        <div
          aria-hidden="true"
          data-testid="overtime-red-vignette"
          data-vignette-intensity={vignetteEdgeAlpha}
          style={{
            background: `radial-gradient(ellipse at center, rgba(229, 36, 32, 0) 48%, rgba(229, 36, 32, ${vignetteMidAlpha}) 78%, rgba(198, 29, 26, ${vignetteEdgeAlpha}) 100%)`,
            transition: 'opacity 700ms ease, background 700ms ease',
          }}
          className="pointer-events-none fixed inset-0 z-40"
        />
      )}

      {/* Top-Right Large 3D Overhead LEGO Brick Timer */}
      <div className="pointer-events-none fixed right-3 top-2.5 z-50 flex flex-col items-end gap-2 sm:right-4 sm:top-3">
        <div
          role="timer"
          aria-live="off"
          aria-label={
            isOvertime
              ? `Lewat waktu sesi ${formattedTime}`
              : `Sisa waktu sesi ${formattedTime}`
          }
          data-testid="session-timer-badge"
          data-package-id={selectedPackage.packageId}
          data-timer-tone={tone}
          data-remaining-seconds={signedRemainingSec}
          data-overtime={isOvertime ? 'true' : 'false'}
          style={{
            backgroundColor: spec.main,
            color: spec.text,
            boxShadow: `inset 2px 2px 0 ${spec.rimLight}, inset -2px -3px 0 ${spec.rimDark}, 0 5px 0 ${spec.rimDark}, 0 12px 24px rgba(4, 24, 44, 0.48)`,
          }}
          className="plastic-grain pointer-events-auto relative flex min-h-[76px] w-[184px] select-none flex-col items-center justify-center rounded-none px-3 pb-2 pt-4 transition-colors duration-300 sm:min-h-[86px] sm:w-[224px] sm:px-4 sm:pb-2.5 sm:pt-4.5"
        >
          {/* 4 Raised Dimensional LEGO Studs along top edge with highlight & drop shadow */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3 right-3 top-1.5 flex justify-between px-0.5 sm:left-3.5 sm:right-3.5"
          >
            {[0, 1, 2, 3].map((idx) => (
              <BrickStud
                key={idx}
                baseColor={spec.main}
                highlightColor={spec.highlight}
                shadowColor={spec.shadow}
                size={14}
                elevation="high"
              />
            ))}
          </span>

          {/* Small uppercase header label: WAKTU SESI / LEWAT WAKTU */}
          <div
            data-testid="session-timer-label"
            className="mt-1 flex items-center gap-1 text-[10px] font-extrabold uppercase leading-none tracking-[0.14em] opacity-90 sm:text-[11px]"
          >
            <Clock className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
            <span>{headerLabel}</span>
          </div>

          {/* Large high-contrast tabular MM:SS / -MM:SS countdown */}
          <span
            data-testid="session-timer-digits"
            className="mt-0.5 font-mono text-[32px] font-extrabold leading-none tabular-nums tracking-tight sm:text-[40px]"
          >
            {formattedTime}
          </span>
        </div>

        {/* Brief 5-minute warning toast */}
        {fiveMinToastVisible && !isOvertime && (
          <div
            role="status"
            aria-live="polite"
            data-testid="session-timer-5min-toast"
            style={{
              boxShadow: '0 8px 18px rgba(4, 24, 44, 0.45)',
            }}
            className="plastic-grain pointer-events-auto flex items-center gap-2 bg-[#071829]/95 px-3 py-2 text-xs font-extrabold text-[#FFE673]"
          >
            <BellRing className="h-3.5 w-3.5 shrink-0 text-[#FFCC13]" aria-hidden="true" />
            <span>Sisa waktu sesi 5 menit lagi!</span>
            <button
              type="button"
              onClick={() => setFiveMinToastVisible(false)}
              aria-label="Tutup peringatan waktu"
              className="ml-1 text-[#CBE6FA] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Automatic Overtime Payment Modal (opens past -05:00 / >15 min total, safely waits for active capture) */}
      {showOvertimeModal && selectedPackage.orderId && selectedPackage.paidSessionToken && (
        <OvertimePaymentModal
          orderId={selectedPackage.orderId}
          paidSessionToken={selectedPackage.paidSessionToken}
          overtimeFee={overtimeFee}
          totalUsageSeconds={totalUsageSeconds}
        />
      )}
    </>
  );
};

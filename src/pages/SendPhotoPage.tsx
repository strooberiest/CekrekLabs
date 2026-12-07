import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Film, Loader2, Mail, RotateCcw, Send } from 'lucide-react';
import { BrickButton } from '../components/brick-system';
import { PrintStatusBadge } from '../features/delivery/components/PrintStatusBadge';
import {
  isValidEmail,
  pollBoothSession,
  retryPrintAsOperator,
  sendDigitalPhotoEmail,
} from '../features/delivery/boothApi';
import { getFrameById } from '../features/frames/manifest';
import { waitForActiveLiveVideoJob } from '../features/livePhoto/liveVideoJobManager';
import { useSessionStore } from '../state/session';
import { playBrickSnap } from '../utils/sound';
import { id, translateCustomerError } from '../i18n';

export const SendPhotoPage: React.FC = () => {
  const navigate = useNavigate();

  const sessionId = useSessionStore((s) => s.sessionId);
  const sessionToken = useSessionStore((s) => s.sessionToken);
  const selectedFrameId = useSessionStore((s) => s.selectedFrameId);
  const exportObjectUrl = useSessionStore((s) => s.exportObjectUrl);
  const printJob = useSessionStore((s) => s.printJob);
  const emailJob = useSessionStore((s) => s.emailJob);
  const liveVideoJob = useSessionStore((s) => s.liveVideoJob);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);

  const setPhase = useSessionStore((s) => s.setPhase);
  const setPrintJob = useSessionStore((s) => s.setPrintJob);
  const setEmailJob = useSessionStore((s) => s.setEmailJob);
  const markEmailSkipped = useSessionStore((s) => s.markEmailSkipped);

  const frame = useMemo(() => getFrameById(selectedFrameId), [selectedFrameId]);
  const [emailInput, setEmailInput] = useState(emailJob.recipient ?? '');
  const [validationError, setValidationError] = useState<string | null>(null);
  const sendingLockRef = useRef(false);

  useEffect(() => {
    if (!frame || !exportObjectUrl) {
      navigate('/frames', { replace: true });
      return;
    }
    setPhase('sendPhoto');
  }, [exportObjectUrl, frame, navigate, setPhase]);

  // Poll live printing job status in background (never blocks email input or send!)
  useEffect(() => {
    if (!sessionId || !exportObjectUrl) return;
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
      const current = useSessionStore.getState().printJob.status;
      if (current === 'completed' || current === 'error' || current === 'unknown') {
        return;
      }
      void syncStatus();
    }, 1800);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [exportObjectUrl, sessionId, sessionToken, setPrintJob]);

  if (!frame || !exportObjectUrl) return null;

  const isSending = emailJob.status === 'sending';
  const alreadySent = emailJob.status === 'sent';
  const isFailed = emailJob.status === 'error';
  const isLiveVideoBusy =
    liveVideoJob.status === 'rendering' ||
    liveVideoJob.status === 'encoding' ||
    liveVideoJob.status === 'uploading';

  const submitEmail = async () => {
    if (sendingLockRef.current || isSending || alreadySent) {
      if (alreadySent) navigate('/thank-you');
      return;
    }

    const cleaned = emailInput.trim();
    if (!isValidEmail(cleaned)) {
      setValidationError(id.sendPhoto.invalidEmail);
      return;
    }

    playBrickSnap(soundEnabled);
    sendingLockRef.current = true;
    setValidationError(null);
    setEmailJob({ status: 'sending', recipient: cleaned, error: null });

    try {
      // Wait for sessionToken if initial /api/booth/print registration is still in flight
      let token = useSessionStore.getState().sessionToken;
      if (!token) {
        const deadline = Date.now() + 5000;
        while (!token && Date.now() < deadline) {
          const printStatus = useSessionStore.getState().printJob.status;
          if (printStatus === 'error') break;
          await new Promise((r) => window.setTimeout(r, 150));
          token = useSessionStore.getState().sessionToken;
        }
      }

      // If background HD MP4 Live Photo encoding is still running, wait cleanly so
      // cekreklabs-live-framed.mp4 and cekreklabs-live-raw.mp4 join the email delivery.
      // If video processing fails or times out, proceed seamlessly with HD still photo & originals.
      const currentLiveStatus = useSessionStore.getState().liveVideoJob.status;
      if (
        currentLiveStatus === 'rendering' ||
        currentLiveStatus === 'encoding' ||
        currentLiveStatus === 'uploading'
      ) {
        await waitForActiveLiveVideoJob(sessionId, 45000);
      }

      // Sends ONLY email via Google SMTP; NEVER re-prints the photo!
      const res = await sendDigitalPhotoEmail({
        sessionId,
        sessionToken: token,
        email: cleaned,
      });

      const job = res.session.emailJob;
      const acceptedBySmtp =
        job.status === 'sent' &&
        job.smtpAccepted === true &&
        (!Array.isArray(job.rejected) || job.rejected.length === 0);

      if (!acceptedBySmtp) {
        const reason = translateCustomerError(job.error || id.sendPhoto.unconfirmedSmtp, 'email');
        setEmailJob({ ...job, status: 'error', smtpAccepted: false, error: reason });
        setValidationError(reason);
        return;
      }

      setEmailJob(job);
      setPrintJob(res.session.printJob);
      navigate('/thank-you');
    } catch (err) {
      const msg = translateCustomerError(
        err instanceof Error ? err.message : null,
        'email',
      );
      setEmailJob({ status: 'error', recipient: cleaned, error: msg });
      setValidationError(msg);
    } finally {
      sendingLockRef.current = false;
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitEmail();
  };

  const handleSkip = () => {
    playBrickSnap(soundEnabled);
    markEmailSkipped();
    navigate('/thank-you');
  };

  const handleOperatorRetry = async (operatorPin: string) => {
    const updated = await retryPrintAsOperator({ sessionId, operatorPin });
    setPrintJob(updated.printJob);
  };

  return (
    <main className="relative z-10 flex min-h-0 w-full flex-1 flex-col items-center justify-center px-4 py-6 sm:px-8">
      <div className="flex w-full max-w-5xl flex-col gap-5">
        {/* Compact Top Brand Bar: CekrekLabs LEGO brick logo + Compact Print Status Indicator */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div
            style={{
              backgroundColor: '#FFCC13',
              boxShadow:
                'inset 2px 2px 0 rgba(255,244,184,0.85), inset -2px -3px 0 rgba(176,130,0,0.6), 0 6px 14px rgba(4,28,52,0.32)',
            }}
            className="plastic-grain inline-flex items-center gap-2 px-4 py-2 text-sm font-extrabold uppercase tracking-widest text-[#17222C]"
          >
            <span className="inline-flex gap-1" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[#FFCC13] shadow-[inset_1px_1px_1px_rgba(255,255,255,0.7),1px_1px_2px_rgba(150,110,0,0.6)]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#FFCC13] shadow-[inset_1px_1px_1px_rgba(255,255,255,0.7),1px_1px_2px_rgba(150,110,0,0.6)]" />
            </span>
            <span>{id.navbar.brand}</span>
          </div>

          <PrintStatusBadge printJob={printJob} onOperatorRetry={handleOperatorRetry} />
        </header>

        {/* Main Clean 2-Column Content: Left Photo Preview | Right Email Delivery Form */}
        <section
          aria-labelledby="send-photo-heading"
          style={{
            backgroundColor: 'rgba(6, 94, 145, 0.88)',
            boxShadow:
              'inset 2px 2px 0 rgba(145, 212, 255, 0.28), inset -2px -3px 0 rgba(3, 46, 78, 0.62), 0 18px 36px rgba(4, 24, 44, 0.4)',
          }}
          className="plastic-grain grid grid-cols-1 items-center gap-8 p-6 text-[#FFF9EB] backdrop-blur-[2px] sm:p-8 lg:grid-cols-12"
        >
          {/* LEFT: Customer Final HD Photo Preview */}
          <div className="flex flex-col items-center justify-center lg:col-span-5">
            <div
              style={{
                backgroundColor: '#FFCC13',
                boxShadow:
                  'inset 2px 2px 0 rgba(255,244,184,0.85), inset -2px -3px 0 rgba(176,130,0,0.55), 0 14px 28px rgba(4,24,44,0.38)',
              }}
              className="plastic-grain p-3"
            >
              <div className="flex items-center justify-center bg-[#EFE8D8] p-2.5 shadow-[inset_2px_2px_6px_rgba(0,0,0,0.16)]">
                <img
                  src={exportObjectUrl}
                  alt={id.sendPhoto.previewAlt(frame.name)}
                  className="max-h-[430px] w-auto object-contain drop-shadow-[0_6px_12px_rgba(4,28,52,0.24)]"
                />
              </div>
            </div>
          </div>

          {/* RIGHT: Email Delivery Form ("Bawa Pulang Kenanganmu!") */}
          <div className="flex flex-col gap-5 lg:col-span-7">
            <div>
              <span className="inline-block bg-[#FFCC13] px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-[#17222C]">
                {id.sendPhoto.badge}
              </span>
              <h1
                id="send-photo-heading"
                className="mt-3 font-display text-3xl font-extrabold leading-tight text-[#FFF9EB] sm:text-4xl"
              >
                {id.sendPhoto.title}
              </h1>
              <p className="mt-2 text-sm font-semibold leading-relaxed text-[#D8EEFF] sm:text-base">
                {id.sendPhoto.subtitle}
              </p>
            </div>

            <form onSubmit={handleFormSubmit} className="flex flex-col gap-4" noValidate>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#FFE673]">
                  {id.sendPhoto.emailLabel}
                </span>
                <div
                  style={{
                    backgroundColor: '#043C5E',
                    boxShadow: 'inset 2px 2px 6px rgba(2,22,38,0.55)',
                  }}
                  className="relative flex items-center"
                >
                  <Mail className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#9FD0EE]" />
                  <input
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    value={emailInput}
                    disabled={isSending || alreadySent}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      if (validationError) setValidationError(null);
                    }}
                    placeholder={id.sendPhoto.emailPlaceholder}
                    aria-label={id.sendPhoto.emailAria}
                    className="w-full border-0 bg-transparent py-3.5 pl-10 pr-4 text-base font-bold text-[#FFF9EB] placeholder:text-[#8BBAD9] focus:outline-none focus:ring-2 focus:ring-[#FFCC13] disabled:opacity-60"
                  />
                </div>
              </label>

              {/* Compact Live Photo HD MP4 Background Status (only shown when Live Photo was recorded) */}
              {isLiveVideoBusy && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="live-video-status-badge"
                  data-live-status={liveVideoJob.status}
                  className="inline-flex items-center gap-2 bg-[#043C5E]/90 px-3 py-1.5 text-[11px] font-bold text-[#CBE6FA]"
                >
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#FFCC13]" />
                  <span>{id.sendPhoto.liveVideoPreparing}</span>
                </div>
              )}

              {liveVideoJob.status === 'ready' && !alreadySent && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="live-video-status-badge"
                  data-live-status="ready"
                  className="inline-flex items-center gap-2 bg-[#043C5E]/90 px-3 py-1.5 text-[11px] font-bold text-[#9EF09D]"
                >
                  <Film className="h-3.5 w-3.5 shrink-0" />
                  <span>{id.sendPhoto.liveVideoReady}</span>
                </div>
              )}

              {liveVideoJob.status === 'error' && !alreadySent && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="live-video-status-badge"
                  data-live-status="error"
                  className="inline-flex items-center gap-2 bg-[#5A3408]/90 px-3 py-1.5 text-[11px] font-bold text-[#FFE673]"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{id.sendPhoto.liveVideoFailed}</span>
                </div>
              )}

              {/* Explicit Email Delivery Status: Sending / Sent / Failed */}
              {isSending && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="email-status-badge"
                  className="inline-flex items-center gap-2 bg-[#043C5E] px-3.5 py-2 text-xs font-extrabold text-[#FFE673]"
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>
                    {isLiveVideoBusy
                      ? id.sendPhoto.sendingWithVideoStatus(emailJob.recipient ?? emailInput.trim())
                      : id.sendPhoto.sendingStatus(emailJob.recipient ?? emailInput.trim())}
                  </span>
                </div>
              )}

              {alreadySent && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="email-status-badge"
                  className="flex flex-col gap-1 bg-[#219B20] px-3.5 py-2 text-xs font-extrabold text-[#FFF9EB]"
                >
                  <span className="inline-flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{id.sendPhoto.sentStatus(emailJob.recipient ?? '')}</span>
                  </span>
                  <span className="pl-6 text-[11px] font-semibold text-[#E8FFE8]">
                    {id.sendPhoto.spamNotice}
                  </span>
                </div>
              )}

              {(isFailed || validationError) && (
                <div
                  role="alert"
                  data-testid="email-status-badge"
                  className="flex flex-wrap items-center justify-between gap-2 bg-[#E52420] px-3.5 py-2.5 text-xs font-extrabold text-[#FFF9EB]"
                >
                  <span className="inline-flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      {isFailed
                        ? validationError || emailJob.error || id.sendPhoto.failedStatus()
                        : validationError}
                    </span>
                  </span>
                </div>
              )}

              <div className="flex flex-col gap-3 pt-1">
                {isFailed ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <BrickButton
                      label={id.sendPhoto.retryCta}
                      color="yellow"
                      studCount={4}
                      studRows={2}
                      size="md"
                      type="submit"
                      disabled={isSending}
                      icon={<RotateCcw className="h-5 w-5" />}
                      className="flex-1"
                    />
                  </div>
                ) : (
                  <BrickButton
                    label={
                      isSending
                        ? id.sendPhoto.sendingCta
                        : alreadySent
                          ? id.sendPhoto.sentCta
                          : id.sendPhoto.sendCta
                    }
                    color="green"
                    studCount={5}
                    studRows={2}
                    size="md"
                    type="submit"
                    disabled={isSending}
                    icon={<Send className="h-5 w-5" />}
                    className="w-full"
                  />
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] font-semibold text-[#B9DCF4]">
                    {id.sendPhoto.privacyNote}
                  </span>
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={handleSkip}
                    className="cursor-pointer border-0 bg-transparent px-2 py-1 text-xs font-extrabold uppercase tracking-wider text-[#FFE673] underline decoration-[#FFE673]/60 underline-offset-4 transition-colors hover:text-white disabled:opacity-50"
                  >
                    {id.sendPhoto.skip}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
};

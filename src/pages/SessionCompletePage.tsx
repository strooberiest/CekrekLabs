import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Home,
  Loader2,
  Lock,
  Maximize2,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import { BrickButton } from '../components/brick-system';
import { OvertimePaymentModal } from '../components/OvertimePaymentModal';
import {
  OVERTIME_FEE_IDR,
  OVERTIME_PAYMENT_THRESHOLD_SECONDS,
} from '../features/packages/packages';
import { getPrintTarget, printSessionSheet } from '../features/print/browserPrint';
import { PrintStatusBadge } from '../features/delivery/components/PrintStatusBadge';
import {
  fetchBoothSessionStatus,
  notifySessionClosed,
  retryBoothGalleryPreparation,
  retryPrintAsOperator,
  type BoothGallerySummary,
} from '../features/delivery/boothApi';
import { consumePaidSessionOnBackend } from '../features/payments/paymentApi';
import { hasActiveLiveVideoJob } from '../features/livePhoto/liveVideoJobManager';
import { useIdolStore } from '../features/idols/store/idolStore';
import { useSessionStore } from '../state/session';

function formatExpiryDateWib(ts: number): string {
  try {
    const d = new Date(ts);
    const datePart = new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    }).format(d);
    const timePart = new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jakarta',
    }).format(d);
    return `${datePart}, pukul ${timePart.replace(':', '.')} WIB`;
  } catch {
    return new Date(ts).toLocaleString('id-ID');
  }
}

/**
 * CekrekLabs Final Session Completion Screen ("FOTOMU SUDAH SIAP!").
 * Replaces legacy Gmail delivery with Private 256-bit QR Gallery access:
 * - Shows final framed photo preview, live print status, encoding/upload progress, and big QR code.
 * - Never shows QR as ready until gallery assets are genuinely ready; supports manual retry on failure.
 * - Returning to homepage resets booth UI for next customer WITHOUT deleting this customer's 7-day gallery.
 */
export const SessionCompletePage: React.FC = () => {
  const navigate = useNavigate();

  const sessionId = useSessionStore((s) => s.sessionId);
  const sessionToken = useSessionStore((s) => s.sessionToken);
  const selectedPackage = useSessionStore((s) => s.selectedPackage);
  const exportObjectUrl = useSessionStore((s) => s.exportObjectUrl);
  const printJob = useSessionStore((s) => s.printJob);
  const liveVideoJob = useSessionStore((s) => s.liveVideoJob);
  const setPrintJob = useSessionStore((s) => s.setPrintJob);
  const setLiveVideoJob = useSessionStore((s) => s.setLiveVideoJob);
  const setPhase = useSessionStore((s) => s.setPhase);
  const resetSession = useSessionStore((s) => s.resetSession);
  const resetIdolSession = useIdolStore((s) => s.resetIdolSession);

  const [gallery, setGallery] = useState<BoothGallerySummary | null>(null);
  const [gifStatus, setGifStatus] = useState<string>('encoding');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [overtimeModalOpen, setOvertimeModalOpen] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const overtimeSettled =
    selectedPackage?.overtimePaymentStatus === 'paid' ||
    selectedPackage?.overtimePaymentStatus === 'waived';
  const overtimeThresholdSec =
    selectedPackage?.overtimePaymentThresholdSeconds ?? OVERTIME_PAYMENT_THRESHOLD_SECONDS;
  const stoppedOrNowMs = selectedPackage?.timerStoppedAt ?? Date.now();
  const isOvertimeUnpaid = Boolean(
    selectedPackage &&
      !overtimeSettled &&
      (selectedPackage.overtimePaymentStatus === 'required' ||
        selectedPackage.overtimePaymentStatus === 'pending' ||
        stoppedOrNowMs - selectedPackage.expiresAt > overtimeThresholdSec * 1000),
  );
  const totalUsageSeconds = selectedPackage
    ? Math.max(0, Math.floor((stoppedOrNowMs - selectedPackage.selectedAt) / 1000))
    : 0;

  useEffect(() => {
    if (isOvertimeUnpaid) {
      setOvertimeModalOpen(true);
    }
  }, [isOvertimeUnpaid]);

  useEffect(() => {
    setPhase('thankYou');
  }, [setPhase]);

  // Poll backend session status for live print updates, GIF readiness, Framed Live MP4, and QR Gallery
  useEffect(() => {
    if (!sessionId || !sessionToken) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetchBoothSessionStatus(sessionId, sessionToken);
        if (!active) return;
        // The server cannot see a printer that is connected to this laptop.
        if (getPrintTarget() === 'server') setPrintJob(res.session.printJob);
        // The browser may still be compositing the framed MP4 after the server
        // finishes its raw MP4. Never overwrite that active job with server idle/ready.
        if (res.session.liveVideoJob && !hasActiveLiveVideoJob(sessionId)) {
          setLiveVideoJob(res.session.liveVideoJob);
        }
        if (res.session.gifStatus) {
          setGifStatus(res.session.gifStatus);
        }
        if (res.session.gallery) {
          setGallery(res.session.gallery);
          setGalleryError(null);
        }
      } catch {
        // Keep polling on transient hiccup without wiping local files
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 2500);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionId, sessionToken, setLiveVideoJob, setPrintJob]);

  // A failed initial booth submission cannot be recovered by polling because
  // no per-session token was minted. Never leave the customer on an infinite
  // "preparing gallery" spinner; send them back to Review to submit again.
  useEffect(() => {
    if (gallery || sessionToken || isOvertimeUnpaid) return;
    if (printJob.status === 'error') {
      setGalleryError(
        'Galeri belum berhasil dibuat. Kembali ke hasil foto lalu tekan cetak lagi.',
      );
    }
  }, [gallery, isOvertimeUnpaid, printJob.status, sessionToken]);

  // Generate QR code ONLY for verified public HTTPS URL (never fake localhost as public!)
  const qrTargetUrl = gallery?.publicUrl ?? null;
  const isLiveVideoEncoding =
    liveVideoJob.status === 'rendering' ||
    liveVideoJob.status === 'encoding' ||
    liveVideoJob.status === 'uploading';
  const isMediaEncoding =
    gifStatus === 'encoding' ||
    isLiveVideoEncoding;
  const isGalleryReady = Boolean(gallery && gallery.uploadStatus === 'ready' && gallery.assetCount > 0);
  const canFinish = !isOvertimeUnpaid && isGalleryReady && !isMediaEncoding;

  useEffect(() => {
    if (!qrTargetUrl || !isGalleryReady) {
      setQrDataUrl(null);
      return;
    }
    let active = true;
    void QRCode.toDataURL(qrTargetUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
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
  }, [isGalleryReady, qrTargetUrl]);

  const handleOperatorRetryPrint = useCallback(
    async (operatorPin: string) => {
      const updated = await retryPrintAsOperator({ sessionId, operatorPin });
      if (getPrintTarget() === 'browser' && exportObjectUrl) {
        await printSessionSheet(sessionId, exportObjectUrl, setPrintJob, { reprint: true });
        return;
      }
      setPrintJob(updated.printJob);
    },
    [exportObjectUrl, sessionId, setPrintJob],
  );

  const handleRetryGallery = async () => {
    if (!sessionId || retrying) return;
    if (!sessionToken) {
      navigate('/review');
      return;
    }
    setRetrying(true);
    setGalleryError(null);
    try {
      const res = await retryBoothGalleryPreparation(sessionId, sessionToken);
      if (res.session.gallery) {
        setGallery(res.session.gallery);
      }
    } catch (err) {
      setGalleryError(
        err instanceof Error ? err.message : 'Gagal menyiapkan galeri. Silakan coba lagi.',
      );
    } finally {
      setRetrying(false);
    }
  };

  const handleFinishAndReturnHome = async () => {
    // The framed MP4 is rendered in this browser. Resetting the session while it is
    // active revokes its source blobs and changes sessionId, cancelling the job.
    if (!canFinish) return;
    // A rejected consume must leave all browser photo state intact.
    setFinishError(null);
    try {
      if (selectedPackage?.orderId && selectedPackage?.paidSessionToken) {
        await consumePaidSessionOnBackend({
          orderId: selectedPackage.orderId,
          paidSessionToken: selectedPackage.paidSessionToken,
          sessionId,
        });
      }
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : 'Sesi belum dapat ditutup. Hasil foto tetap dipertahankan.');
      return;
    }
    if (sessionId && sessionToken) {
      void notifySessionClosed(sessionId, sessionToken);
    }
    resetIdolSession();
    resetSession();
    navigate('/', { replace: true });
  };

  return (
    <main
      data-testid="session-complete-page"
      className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-5 p-4 sm:p-6"
    >
      {finishError && <div role="alert" className="w-full bg-red-100 p-4 font-bold text-red-800">{finishError}</div>}
      {/* Header Banner */}
      <div className="text-center">
        <h1 className="font-display text-3xl font-extrabold uppercase tracking-tight text-[#FFCC13] drop-shadow-[0_3px_6px_rgba(4,24,44,0.55)] sm:text-4xl">
          FOTOMU SUDAH SIAP!
        </h1>
        <p className="mt-1.5 text-sm font-bold text-[#E6F4FF] sm:text-base">
          Scan QR di bawah untuk menyimpan semua hasil fotomu.
        </p>
      </div>

      {/* Main 2-Column LEGO Card: Left Final Photo Preview + Print Status | Right Big QR Gallery */}
      <div
        style={{
          backgroundColor: 'rgba(6, 94, 145, 0.94)',
          boxShadow:
            'inset 2px 2px 0 rgba(145, 212, 255, 0.28), inset -2px -3px 0 rgba(3, 46, 78, 0.65), 0 18px 36px rgba(4, 24, 44, 0.48)',
        }}
        className="plastic-grain grid w-full grid-cols-1 gap-6 p-5 text-[#FFF9EB] md:grid-cols-12 sm:p-6"
      >
        {/* LEFT: Final Framed Photo Preview & Silent Print Status */}
        <div className="flex flex-col items-center justify-between gap-4 md:col-span-5">
          <div className="flex w-full flex-1 items-center justify-center bg-[#043C5E] p-4">
            {exportObjectUrl ? (
              <img
                data-testid="complete-final-photo-preview"
                src={exportObjectUrl}
                alt="Pratinjau foto final CekrekLabs"
                className="max-h-[360px] w-auto object-contain shadow-[0_12px_26px_rgba(0,0,0,0.45)]"
              />
            ) : (
              <div className="flex h-64 w-44 items-center justify-center bg-[#06253A] text-xs font-bold text-[#9FD0EE]">
                Foto Final Siap
              </div>
            )}
          </div>

          <div className="w-full">
            <PrintStatusBadge
              printJob={printJob}
              onOperatorRetry={handleOperatorRetryPrint}
              canReprint={getPrintTarget() === 'browser'}
            />
          </div>
        </div>

        {/* RIGHT: Private QR Gallery Access + Progress + Actions */}
        <div className="flex flex-col items-center justify-between gap-4 bg-[#043C5E] p-5 text-center md:col-span-7">
          {/* Status Pills */}
          <div className="flex w-full flex-wrap items-center justify-center gap-2 text-xs font-extrabold">
            {isGalleryReady ? (
              <span
                data-testid="gallery-ready-badge"
                className="inline-flex items-center gap-1.5 bg-[#219B20] px-3 py-1 text-white"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Galeri Siap · {gallery?.assetCount ?? 0} File Tersedia</span>
              </span>
            ) : galleryError ? (
              <span className="inline-flex items-center gap-1.5 bg-[#B42318] px-3 py-1 text-white">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Galeri Belum Berhasil Dibuat</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 bg-[#FFCC13] px-3 py-1 text-[#17222C]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Menyiapkan Galeri Digital...</span>
              </span>
            )}

            {isMediaEncoding && (
              <span className="inline-flex items-center gap-1.5 bg-[#065E91] px-3 py-1 text-[#FFE673]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Memproses GIF & Live Photo MP4...</span>
              </span>
            )}
          </div>

          {/* QR Code Area (Strictly locked if overtime is unpaid!) */}
          {isOvertimeUnpaid ? (
            <div
              data-testid="final-gallery-locked-card"
              className="flex w-full flex-col items-center gap-3 border-2 border-[#FFCC13]/70 bg-[#062A42] p-6 text-center"
            >
              <div className="flex h-16 w-16 items-center justify-center bg-[#FFCC13] text-[#17222C] shadow-[0_8px_20px_rgba(0,0,0,0.4)]">
                <Lock className="h-9 w-9" />
              </div>
              <h2 className="font-display text-xl font-black uppercase tracking-wide text-[#FFE673]">
                Galeri Foto Terkunci
              </h2>
              <p className="max-w-sm text-xs font-bold leading-relaxed text-[#D8EEFF]">
                Lunasi biaya tambahan Rp5.000 untuk mengambil seluruh hasil fotomu.
              </p>
              <div className="mt-1">
                <BrickButton
                  testId="overtime-pay-now-btn"
                  label="BAYAR SEKARANG"
                  color="yellow"
                  studCount={4}
                  studRows={1}
                  size="md"
                  onClick={() => setOvertimeModalOpen(true)}
                />
              </div>
            </div>
          ) : galleryError ? (
            <div className="flex flex-col items-center gap-3 py-6">
              <AlertTriangle className="h-10 w-10 text-[#FFCC13]" />
              <p className="max-w-sm text-xs font-bold text-[#FFE8E7]">{galleryError}</p>
              <BrickButton
                label={
                  !sessionToken
                    ? 'KEMBALI KE HASIL FOTO'
                    : retrying
                      ? 'MENGULANG...'
                      : 'COBA SIAPKAN GALERI LAGI'
                }
                color="yellow"
                studCount={4}
                studRows={1}
                size="sm"
                disabled={retrying}
                icon={<RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />}
                onClick={() => void handleRetryGallery()}
              />
            </div>
          ) : qrDataUrl && qrTargetUrl ? (
            <div className="flex flex-col items-center gap-3">
              <div
                data-testid="complete-qr-white-frame"
                style={{ backgroundColor: '#FFFFFF' }}
                className="p-3.5 shadow-[0_14px_30px_rgba(0,0,0,0.45)]"
              >
                <img
                  data-testid="complete-gallery-qr-image"
                  src={qrDataUrl}
                  alt="QR Galeri Pribadi CekrekLabs"
                  className="h-[220px] w-[220px] object-contain sm:h-[240px] sm:w-[240px]"
                />
              </div>
              <button
                type="button"
                data-testid="enlarge-qr-btn"
                onClick={() => setQrModalOpen(true)}
                className="inline-flex items-center gap-1.5 bg-[#065E91] px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-[#FFE673] transition hover:bg-[#0872BE]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Tampilkan QR Lebih Besar</span>
              </button>
            </div>
          ) : isGalleryReady && gallery && !gallery.publicHostConfigured ? (
            <div
              data-testid="gallery-public-host-notice"
              className="flex w-full flex-col items-center gap-3 border border-[#FFCC13]/50 bg-[#062A42] p-5 text-center"
            >
              <QrCode className="h-10 w-10 text-[#FFCC13]" />
              <p className="text-sm font-extrabold text-[#FFE673]">
                Domain Publik Galeri Belum Dikonfigurasi
              </p>
              <p className="max-w-md text-xs leading-relaxed text-[#D8EEFF]">
                Aset digital ({gallery.assetCount} file) sudah tersimpan aman di booth. Untuk
                menampilkan QR yang dapat dipindai dari HP pelanggan lewat internet, atur{' '}
                <code className="bg-black/30 px-1.5 py-0.5 text-[#FFE673]">
                  PUBLIC_GALLERY_BASE_URL
                </code>{' '}
                di file <code className="bg-black/30 px-1.5 py-0.5">.env</code> ke domain HTTPS
                resmi galeri Anda.
              </p>
              <a
                href={gallery.localPath}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-local-gallery-preview-link"
                className="inline-flex items-center gap-1.5 bg-[#FFCC13] px-4 py-2 text-xs font-extrabold uppercase text-[#17222C]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Buka Pratinjau Galeri di Perangkat Ini</span>
              </a>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 py-10">
              <Loader2 className="h-10 w-10 animate-spin text-[#FFCC13]" />
              <p className="text-xs font-bold text-[#D8EEFF]">
                Menyimpan & menyiapkan galeri pribadimu...
              </p>
            </div>
          )}

          {/* 7-Day Expiry Notice */}
          <div className="w-full border-t border-white/15 pt-3 text-center">
            <p
              data-testid="complete-7day-warning"
              className="text-xs font-extrabold text-[#FFE673]"
            >
              Jangan lupa download semua hasil fotomu. Galeri akan dihapus otomatis setelah 7 hari.
            </p>
            {gallery?.expiresAt && (
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#CBE6FA]">
                <Clock className="h-3.5 w-3.5" />
                <span>Berlaku hingga {formatExpiryDateWib(gallery.expiresAt)}</span>
              </p>
            )}
          </div>

          {/* Primary Return Home Button */}
          <div className="w-full pt-1">
            <BrickButton
              testId="complete-return-home-btn"
              label={
                isMediaEncoding
                  ? 'Tunggu Live Photo Selesai...'
                  : 'Selesai & Kembali ke Beranda'
              }
              color="yellow"
              studCount={6}
              studRows={1}
              size="md"
              disabled={!canFinish}
              icon={
                isLiveVideoEncoding ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Home className="h-5 w-5" />
                )
              }
              onClick={() => void handleFinishAndReturnHome()}
              className="w-full"
            />
          </div>
        </div>
      </div>

      {/* Enlarged QR Modal */}
      {qrModalOpen && qrDataUrl && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="enlarged-qr-modal"
          onClick={() => setQrModalOpen(false)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-[#04121E]/90 p-6 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-col items-center gap-4 bg-white p-6 text-center text-[#17222C] shadow-2xl"
          >
            <div className="flex w-full items-center justify-between gap-4">
              <span className="font-display text-lg font-extrabold uppercase tracking-wider">
                Scan QR Galeri CekrekLabs
              </span>
              <button
                type="button"
                onClick={() => setQrModalOpen(false)}
                aria-label="Tutup QR besar"
                className="p-1 text-[#17222C] hover:bg-black/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <img
              src={qrDataUrl}
              alt="QR Galeri Pribadi Ukuran Besar"
              className="h-[340px] w-[340px] object-contain sm:h-[400px] sm:w-[400px]"
            />
            <p className="max-w-xs text-xs font-bold text-[#4B5563]">
              Arahkan kamera HP kamu ke kode QR untuk membuka dan mengunduh semua foto, Live Photo
              MP4, dan GIF.
            </p>
          </div>
        </div>
      )}
      {/* Final-Stage Overtime Payment Modal (QRIS + CASH + Bantuan Petugas) */}
      {isOvertimeUnpaid &&
        overtimeModalOpen &&
        selectedPackage?.orderId &&
        selectedPackage?.paidSessionToken && (
          <OvertimePaymentModal
            orderId={selectedPackage.orderId}
            paidSessionToken={selectedPackage.paidSessionToken}
            sessionId={sessionId}
            overtimeFee={selectedPackage.overtimeFee ?? OVERTIME_FEE_IDR}
            totalUsageSeconds={totalUsageSeconds}
            onClose={() => setOvertimeModalOpen(false)}
            onSettled={() => {
              setOvertimeModalOpen(false);
              if (sessionToken) {
                void handleRetryGallery();
              } else {
                // No booth session exists yet: Review deliberately withheld submission
                // while overtime was unpaid. Clear its optimistic `preparing` marker so
                // the auto-resume path is not mistaken for a duplicate print job.
                setPrintJob({
                  status: 'idle',
                  completionConfirmed: false,
                  error: null,
                  message: '',
                });
                navigate('/review', {
                  replace: true,
                  state: { resumePrintAfterOvertime: true },
                });
              }
            }}
          />
        )}
    </main>
  );
};

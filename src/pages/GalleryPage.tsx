import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Film,
  FolderArchive,
  Image as ImageIcon,
  Loader2,
  QrCode,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';

interface GalleryAssetItem {
  key: string;
  kind: 'framed_photo' | 'live_photo' | 'gif' | 'original_photo';
  badge: string | null;
  label: string;
  filename: string;
  mimeType: string;
  size: number;
  url: string;
  thumbnailUrl: string | null;
  downloadUrl: string;
}

interface GalleryPayload {
  sessionCode: string;
  frameName: string;
  createdAt: number;
  completedAt: number;
  expiresAt: number;
  uploadStatus: string;
  galleryStatus: string;
  assetCount: number;
  assets: GalleryAssetItem[];
  downloadAllUrl: string;
}

function formatWibDate(ts: number): string {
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

function formatShortDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleDateString('id-ID');
  }
}

/**
 * CekrekLabs Private Digital Gallery (`/gallery/:secureToken`).
 * Clean, minimalist, white/off-white mobile-first viewer inspired by fot.ooo:
 * - No LEGO background clutter — full focus on customer photos, MP4 Live Photo, and GIF.
 * - Asset order: 1. Final Framed Photo, 2. Framed Live Photo (LIVE), 3. Animated GIF (GIF), 4. All Originals.
 * - Supports individual download, Web Share API on iOS/Android, and full lossless ZIP download.
 */
export const GalleryPage: React.FC = () => {
  const { secureToken } = useParams<{ secureToken: string }>();
  const [gallery, setGallery] = useState<GalleryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loadedHdKeys, setLoadedHdKeys] = useState<Set<string>>(() => new Set());
  const [sharing, setSharing] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [accessQr, setAccessQr] = useState<string | null>(null);
  const [accessQrError, setAccessQrError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

  // Enforce noindex, nofollow on private unlisted gallery pages
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  useEffect(() => {
    if (!secureToken) {
      setLoading(false);
      setErrorMsg('Tautan galeri tidak valid.');
      return;
    }
    let active = true;
    setLoading(true);
    setExpired(false);
    setErrorMsg(null);

    void fetch(`/api/gallery/${encodeURIComponent(secureToken)}`, {
      method: 'GET',
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          gallery?: GalleryPayload;
          expired?: boolean;
          error?: string;
        };
        if (!active) return;
        if (res.status === 410 || data.expired) {
          setExpired(true);
          setErrorMsg(
            data.error ||
              'Masa penyimpanan foto telah berakhir. Galeri ini sudah tidak tersedia.',
          );
          return;
        }
        if (!res.ok || !data.gallery) {
          setErrorMsg(data.error || 'Galeri pribadi tidak ditemukan.');
          return;
        }
        setGallery(data.gallery);
        setActiveIndex(0);
      })
      .catch(() => {
        if (active) {
          setErrorMsg('Gagal memuat galeri. Periksa koneksi internet Anda.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [secureToken]);

  const assets = useMemo(() => gallery?.assets ?? [], [gallery?.assets]);
  const currentAsset = assets[activeIndex] ?? null;

  // Keep the main viewer HD. Once the active HD image has decoded, warm only
  // its immediate neighbours so swiping stays fast without downloading the
  // whole private gallery (especially GIF/MP4) up front.
  useEffect(() => {
    if (
      !currentAsset ||
      currentAsset.kind === 'live_photo' ||
      currentAsset.kind === 'gif' ||
      !loadedHdKeys.has(currentAsset.key)
    ) {
      return;
    }
    const neighbours = [assets[activeIndex - 1], assets[activeIndex + 1]];
    neighbours.forEach((asset) => {
      if (
        !asset ||
        asset.kind === 'live_photo' ||
        asset.kind === 'gif' ||
        loadedHdKeys.has(asset.key)
      ) {
        return;
      }
      const img = new Image();
      img.decoding = 'async';
      img.src = asset.url;
    });
  }, [activeIndex, assets, currentAsset, loadedHdKeys]);

  const goPrev = useCallback(() => {
    if (assets.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + assets.length) % assets.length);
  }, [assets.length]);

  const goNext = useCallback(() => {
    if (assets.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % assets.length);
  }, [assets.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') goPrev();
      if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev]);

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const galleryUrl =
    typeof window === 'undefined' ? '' : new URL(window.location.href, window.location.origin).href;

  const openGalleryAccess = async () => {
    setAccessOpen(true);
    setAccessQr(null);
    setAccessQrError(null);
    setLinkCopied(false);
    try {
      setAccessQr(
        await QRCode.toDataURL(galleryUrl, {
          width: 360,
          margin: 2,
          errorCorrectionLevel: 'M',
        }),
      );
    } catch {
      setAccessQrError('QR tidak dapat dibuat. Gunakan tombol Salin Link.');
    }
  };

  const copyGalleryLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(galleryUrl);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = galleryUrl;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        textarea.remove();
        if (!copied) throw new Error('copy failed');
      }
      setLinkCopied(true);
    } catch {
      setAccessQrError('Link gagal disalin otomatis. Tekan lama link di bawah lalu salin.');
    }
  };

  const handleShareCurrent = async () => {
    if (!currentAsset || !canShare || sharing) return;
    setSharing(true);
    try {
      const resp = await fetch(currentAsset.url);
      const blob = await resp.blob();
      const file = new File([blob], currentAsset.filename, { type: currentAsset.mimeType });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `CekrekLabs — ${currentAsset.label}`,
          files: [file],
        });
      } else {
        await navigator.share({
          title: `CekrekLabs — ${gallery?.sessionCode ?? 'Galeri Foto'}`,
          url: window.location.href,
        });
      }
    } catch {
      // User cancelled share sheet
    } finally {
      setSharing(false);
    }
  };

  if (loading) {
    return (
      <div
        data-testid="gallery-loading"
        className="flex min-h-[100dvh] w-full flex-col items-center justify-center bg-[#FAFAFA] p-6 text-[#17222C]"
      >
        <Loader2 className="h-9 w-9 animate-spin text-[#17222C]" />
        <p className="mt-3 text-sm font-semibold text-[#52606D]">Memuat galeri pribadi...</p>
      </div>
    );
  }

  if (expired || errorMsg || !gallery) {
    return (
      <div
        data-testid={expired ? 'gallery-expired-view' : 'gallery-error-view'}
        className="flex min-h-[100dvh] w-full flex-col items-center justify-center bg-[#FAFAFA] p-6 text-center text-[#17222C]"
      >
        <div className="max-w-md border border-[#E4E7EB] bg-white p-8 shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center bg-[#17222C] text-xs font-black tracking-widest text-[#FFCC13]">
            CL
          </div>
          <h1 className="text-lg font-extrabold tracking-tight text-[#17222C]">
            {expired ? 'Galeri Sudah Kedaluwarsa' : 'Galeri Tidak Tersedia'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#52606D]">
            {errorMsg || 'Masa penyimpanan foto telah berakhir. Galeri ini sudah tidak tersedia.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="private-gallery-page"
      className="flex min-h-[100dvh] w-full flex-col bg-[#FAFAFA] text-[#17222C]"
    >
      {/* Clean Minimalist Header */}
      <header className="sticky top-0 z-20 border-b border-[#E5E7EB] bg-white/95 px-4 py-3 backdrop-blur-sm sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/cekreklabs-logo.png"
              alt="CEKREKLABS"
              className="h-10 w-auto select-none object-contain"
              draggable={false}
            />
            <div className="flex flex-col">
              <span
                data-testid="gallery-session-code"
                className="font-mono text-xs font-bold text-[#17222C] sm:text-sm"
              >
                {gallery.sessionCode}
              </span>
              <span className="text-[11px] font-medium text-[#6B7280]">
                {formatShortDate(gallery.completedAt)} · {assets.length} file
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              data-testid="gallery-access-btn"
              onClick={() => void openGalleryAccess()}
              className="inline-flex items-center gap-2 border border-[#17222C] bg-white px-3 py-2 text-xs font-bold text-[#17222C] transition-colors hover:bg-[#F3F4F6] sm:text-sm"
            >
              <QrCode className="h-4 w-4" />
              <span>Link & QR</span>
            </button>
            <a
              href={gallery.downloadAllUrl}
              download="CekrekLabs-Session.zip"
              data-testid="gallery-download-all-btn"
              className="inline-flex items-center gap-2 bg-[#17222C] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#273847] sm:text-sm"
            >
              <FolderArchive className="h-4 w-4 text-[#FFCC13]" />
              <span>Download Semua</span>
            </a>
          </div>
        </div>

        {/* Clear 7-day expiry notice */}
        <div
          data-testid="gallery-expiry-notice"
          className="mx-auto mt-2 flex max-w-5xl items-center gap-1.5 text-[11px] font-medium text-[#6B7280]"
        >
          <Clock className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
          <span>
            Unduh sebelum <strong className="text-[#17222C]">{formatWibDate(gallery.expiresAt)}</strong>.
            Foto akan dihapus otomatis.
          </span>
        </div>
      </header>

      {/* Main Centered Photo / Video / GIF Viewer */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-4 py-4 sm:px-6 sm:py-6">
        {currentAsset ? (
          <div className="flex w-full flex-col items-center gap-4">
            {/* Viewer Stage with Previous / Next controls */}
            <div className="relative flex h-[54dvh] w-full items-center justify-center overflow-hidden border border-[#E5E7EB] bg-white p-3 shadow-xs sm:h-[60dvh] sm:p-5">
              {assets.length > 1 && (
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Foto sebelumnya"
                  data-testid="gallery-prev-btn"
                  className="absolute left-2 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center bg-white/90 text-[#17222C] shadow-md ring-1 ring-black/10 transition hover:bg-white sm:left-4"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}

              {currentAsset.kind === 'live_photo' ? (
                <video
                  key={currentAsset.key}
                  data-testid="gallery-main-video"
                  src={currentAsset.url}
                  controls
                  autoPlay
                  loop
                  muted
                  preload="metadata"
                  playsInline
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="relative flex h-full w-full items-center justify-center">
                  {currentAsset.thumbnailUrl && !loadedHdKeys.has(currentAsset.key) && (
                    <img
                      src={currentAsset.thumbnailUrl}
                      alt=""
                      aria-hidden="true"
                      className="absolute max-h-full max-w-full object-contain"
                    />
                  )}
                  <img
                    key={currentAsset.key}
                    data-testid="gallery-main-image"
                    src={currentAsset.url}
                    alt={currentAsset.label}
                    decoding="async"
                    onLoad={() =>
                      setLoadedHdKeys((current) => {
                        if (current.has(currentAsset.key)) return current;
                        const next = new Set(current);
                        next.add(currentAsset.key);
                        return next;
                      })
                    }
                    className={`max-h-full max-w-full object-contain transition-opacity duration-200 ${
                      currentAsset.thumbnailUrl && !loadedHdKeys.has(currentAsset.key)
                        ? 'opacity-0'
                        : 'opacity-100'
                    }`}
                  />
                </div>
              )}

              {assets.length > 1 && (
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Foto berikutnya"
                  data-testid="gallery-next-btn"
                  className="absolute right-2 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center bg-white/90 text-[#17222C] shadow-md ring-1 ring-black/10 transition hover:bg-white sm:right-4"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}

              {/* Asset Badge & Index Counter */}
              <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2">
                <span
                  data-testid="gallery-counter"
                  className="bg-[#17222C]/85 px-2.5 py-1 font-mono text-xs font-bold text-white"
                >
                  {activeIndex + 1}/{assets.length}
                </span>
                {currentAsset.badge && (
                  <span className="bg-[#E52420] px-2 py-1 text-[10px] font-extrabold uppercase tracking-wider text-white">
                    {currentAsset.badge}
                  </span>
                )}
              </div>
            </div>

            {/* Individual File Actions (Label + Download + Device Share) */}
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col">
                <span className="text-sm font-bold text-[#17222C]">{currentAsset.label}</span>
                <span className="font-mono text-[11px] text-[#6B7280]">
                  {currentAsset.filename}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {canShare && (
                  <button
                    type="button"
                    onClick={() => void handleShareCurrent()}
                    disabled={sharing}
                    data-testid="gallery-share-btn"
                    className="inline-flex items-center gap-1.5 border border-[#D1D5DB] bg-white px-3.5 py-2 text-xs font-bold text-[#17222C] transition hover:bg-[#F3F4F6] disabled:opacity-50"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>Bagikan</span>
                  </button>
                )}
                <a
                  href={currentAsset.downloadUrl}
                  download={currentAsset.filename}
                  data-testid="gallery-download-item-btn"
                  className="inline-flex items-center gap-1.5 bg-[#FFCC13] px-4 py-2 text-xs font-extrabold text-[#17222C] transition hover:brightness-95"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download</span>
                </a>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-[#6B7280]">Belum ada file pada galeri ini.</p>
        )}
      </main>

      {/* Bottom Horizontal Touch-Scrollable Thumbnail Strip */}
      {assets.length > 0 && (
        <nav
          aria-label="Daftar media galeri"
          data-testid="gallery-thumbnail-strip"
          className="sticky bottom-0 z-20 border-t border-[#E5E7EB] bg-white px-4 py-3"
        >
          <div className="mx-auto flex max-w-5xl items-center gap-2.5 overflow-x-auto pb-1">
            {assets.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  data-testid={`gallery-thumb-${item.key}`}
                  aria-current={isActive ? 'true' : undefined}
                  className={`relative flex h-16 w-16 shrink-0 flex-col items-center justify-center overflow-hidden border bg-[#F3F4F6] transition sm:h-20 sm:w-20 ${
                    isActive
                      ? 'border-[#17222C] ring-2 ring-[#17222C] ring-offset-1'
                      : 'border-[#E5E7EB] opacity-75 hover:opacity-100'
                  }`}
                >
                  {item.kind === 'live_photo' ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[#17222C] text-white">
                      <Film className="h-5 w-5 text-[#FFCC13]" />
                      <span className="text-[9px] font-extrabold uppercase tracking-wider">
                        LIVE
                      </span>
                    </div>
                  ) : item.thumbnailUrl ? (
                    <>
                      <img
                        src={item.thumbnailUrl}
                        alt={item.label}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                      {item.badge && (
                        <span className="absolute right-1 top-1 bg-[#17222C]/90 px-1 py-0.5 text-[8px] font-extrabold uppercase text-[#FFCC13]">
                          {item.badge}
                        </span>
                      )}
                      {item.kind === 'framed_photo' && (
                        <span className="absolute bottom-0 inset-x-0 bg-[#17222C]/80 py-0.5 text-center text-[8px] font-bold text-white">
                          FINAL
                        </span>
                      )}
                      {item.kind === 'original_photo' && !item.badge && (
                        <span className="sr-only">
                          <ImageIcon className="h-3 w-3" />
                        </span>
                      )}
                      {item.kind === 'gif' && !item.badge && (
                        <span className="sr-only">
                          <Sparkles className="h-3 w-3" />
                        </span>
                      )}
                    </>
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-[#17222C] text-[#FFF9EB]">
                      {item.kind === 'gif' ? (
                        <Film className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-5 w-5" aria-hidden="true" />
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {accessOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Link & QR Galeri"
          onClick={() => setAccessOpen(false)}
        >
          <div
            className="w-full max-w-sm border border-[#E5E7EB] bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-[#17222C]">Link & QR Galeri</h2>
                <p className="mt-1 text-xs text-[#6B7280]">
                  Simpan atau bagikan sebelum galeri kedaluwarsa.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup link dan QR"
                onClick={() => setAccessOpen(false)}
                className="p-1 text-[#52606D] hover:bg-[#F3F4F6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex min-h-48 items-center justify-center bg-[#F8FAFC] p-3">
              {accessQr ? (
                <img
                  data-testid="gallery-access-qr"
                  src={accessQr}
                  alt="QR link galeri pribadi"
                  className="h-48 w-48"
                />
              ) : accessQrError ? (
                <p className="text-center text-xs font-semibold text-[#B42318]">{accessQrError}</p>
              ) : (
                <Loader2 className="h-7 w-7 animate-spin text-[#17222C]" />
              )}
            </div>

            <p className="mt-3 break-all border border-[#E5E7EB] bg-[#FAFAFA] p-2 font-mono text-[10px] text-[#52606D]">
              {galleryUrl}
            </p>
            <button
              type="button"
              aria-label="Salin link galeri"
              onClick={() => void copyGalleryLink()}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 bg-[#FFCC13] px-4 py-2.5 text-sm font-extrabold text-[#17222C] hover:brightness-95"
            >
              <Copy className="h-4 w-4" />
              {linkCopied ? 'Link Tersalin' : 'Salin Link'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

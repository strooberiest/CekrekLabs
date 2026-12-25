import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  Camera,
  Check,
  Copy,
  ExternalLink,
  Printer,
  QrCode,
  RefreshCw,
  Save,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  adminApi,
  type AdminAppSettings,
  type AdminAuditLog,
  type AdminGalleryItem,
  type AdminRole,
  type AdminUser,
} from '../../features/admin/adminApi';
import { printGallerySheet } from '../../features/print/browserPrint';
import { BrowserPrintPanel } from './BrowserPrintPanel';
import { LaptopSetupPanel } from './LaptopSetupPanel';
import { UsbCameraPanel } from './UsbCameraPanel';

/* ======================== 1. GALLERIES PAGE ======================== */
function resolveGalleryShareUrl(item: AdminGalleryItem): string | null {
  if (item.galleryStatus === 'expired') return null;
  if (item.publicUrl && item.publicUrl.trim()) return item.publicUrl.trim();
  if (item.localPath && typeof window !== 'undefined') {
    return `${window.location.origin}${item.localPath}`;
  }
  return item.localPath ?? null;
}

export const AdminGalleriesPage: React.FC = () => {
  const { user } = useOutletContext<{ user: AdminUser }>();
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const [galleries, setGalleries] = useState<AdminGalleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [qrModalItem, setQrModalItem] = useState<AdminGalleryItem | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [printingHash, setPrintingHash] = useState<string | null>(null);
  const [printMsg, setPrintMsg] = useState<string | null>(null);
  const [deletingHash, setDeletingHash] = useState<string | null>(null);
  const [deleteMsg, setDeleteMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.listGalleries();
      setGalleries(res.galleries);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const qrModalUrl = qrModalItem ? resolveGalleryShareUrl(qrModalItem) : null;

  useEffect(() => {
    if (!qrModalUrl) {
      setQrDataUrl(null);
      setQrLoading(false);
      return;
    }
    let active = true;
    setQrLoading(true);
    setQrDataUrl(null);
    void QRCode.toDataURL(qrModalUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 260,
      color: { dark: '#0B2540', light: '#FFFFFF' },
    })
      .catch(async () => {
        const svg = await QRCode.toString(qrModalUrl, {
          type: 'svg',
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 260,
          color: { dark: '#0B2540', light: '#FFFFFF' },
        });
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      })
      .finally(() => {
        if (active) setQrLoading(false);
      });
    return () => {
      active = false;
    };
  }, [qrModalUrl]);

  const handlePrint = async (item: AdminGalleryItem) => {
    const token = item.localPath?.split('/').pop();
    if (!token || printingHash) return;
    if (!window.confirm(`Cetak 1 lembar foto 4R sesi ${item.sessionId}?`)) return;
    setPrintingHash(item.tokenHash);
    setPrintMsg(null);
    try {
      await printGallerySheet(token);
      setPrintMsg(`Foto sesi ${item.sessionId} dikirim ke printer. Cek baki printer.`);
    } catch (err) {
      setPrintMsg(`Cetak gagal: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPrintingHash(null);
    }
  };

  const handleDelete = async (item: AdminGalleryItem) => {
    if (deletingHash) return;
    if (!window.confirm(`Hapus permanen galeri & seluruh file sesi ${item.sessionId}?`)) return;
    setDeletingHash(item.tokenHash);
    setDeleteMsg(null);
    try {
      await adminApi.deleteGallery(item.tokenHash);
      await load();
      setDeleteMsg(`Galeri sesi ${item.sessionId} berhasil dihapus.`);
    } catch (err) {
      setDeleteMsg(`Hapus gagal: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDeletingHash(null);
    }
  };

  const handleCopyUrl = useCallback(async (tokenHash: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedHash(tokenHash);
      window.setTimeout(() => {
        setCopiedHash((cur) => (cur === tokenHash ? null : cur));
      }, 2000);
    } catch {
      window.prompt('Salin link galeri berikut:', url);
    }
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-black text-[#0B2540]">Manajemen Galeri Digital</h1>
          <p className="text-xs text-slate-500">
            Pemulihan link &amp; QR galeri pribadi pelanggan (penghapusan otomatis 7 hari)
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 bg-[#0B2540] px-3 py-1.5 text-xs font-bold text-white"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Segarkan
        </button>
      </div>

      {printMsg && (
        <p role="status" className="bg-blue-50 px-4 py-2.5 text-xs font-bold text-blue-900">
          {printMsg}
        </p>
      )}
      {deleteMsg && (
        <p
          role="status"
          className={`px-4 py-2.5 text-xs font-bold ${deleteMsg.startsWith('Hapus gagal:') ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800'}`}
        >
          {deleteMsg}
        </p>
      )}

      <div className="overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">ID Sesi</th>
              <th className="px-3 py-2.5">Tanggal Foto</th>
              <th className="px-3 py-2.5">Jumlah File</th>
              <th className="px-3 py-2.5">Ukuran</th>
              <th className="px-3 py-2.5">Upload</th>
              <th className="px-3 py-2.5">Kedaluwarsa (7 Hari)</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  Memuat galeri...
                </td>
              </tr>
            ) : galleries.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  Belum ada galeri digital aktif.
                </td>
              </tr>
            ) : (
              galleries.map((g) => {
                const shareUrl = resolveGalleryShareUrl(g);
                const isCopied = copiedHash === g.tokenHash;
                return (
                  <tr key={g.tokenHash} className="hover:bg-slate-50">
                    <td className="px-3 py-2">
                      <div className="font-mono font-bold text-[#0B2540]">{g.sessionId}</div>
                      {(g.sessionCode || g.frameName) && (
                        <div className="text-[10px] text-slate-500">
                          {[g.sessionCode, g.frameName].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">{new Date(g.createdAt).toLocaleString('id-ID')}</td>
                    <td className="px-3 py-2 font-mono">{g.fileCount} file</td>
                    <td className="px-3 py-2 font-mono">
                      {(g.totalBytes / (1024 * 1024)).toFixed(2)} MB
                    </td>
                    <td className="px-3 py-2 uppercase font-bold text-emerald-700">{g.uploadStatus}</td>
                    <td className="px-3 py-2">{new Date(g.expiresAt).toLocaleString('id-ID')}</td>
                    <td className="px-3 py-2 uppercase font-bold">{g.galleryStatus}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {shareUrl ? (
                          <>
                            <button
                              type="button"
                              data-testid={`gallery-copy-${g.sessionId}`}
                              onClick={() => void handleCopyUrl(g.tokenHash, shareUrl)}
                              className="inline-flex items-center gap-1 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-[#0B2540] hover:bg-sky-100"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-600" /> Tersalin
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" /> Salin Link
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              data-testid={`gallery-qr-${g.sessionId}`}
                              onClick={() => setQrModalItem(g)}
                              className="inline-flex items-center gap-1 bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-[#0B2540] hover:bg-amber-200"
                            >
                              <QrCode className="h-3 w-3" /> QR
                            </button>
                            {g.localPath && (
                              <button
                                type="button"
                                data-testid={`gallery-print-${g.sessionId}`}
                                disabled={printingHash !== null}
                                onClick={() => void handlePrint(g)}
                                className="inline-flex items-center gap-1 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                <Printer className="h-3 w-3" />{' '}
                                {printingHash === g.tokenHash ? 'Mengirim...' : 'Cetak'}
                              </button>
                            )}
                            <a
                              href={shareUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-200"
                              title="Buka halaman galeri di tab baru"
                            >
                              <ExternalLink className="h-3 w-3" /> Buka
                            </a>
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400">Tidak tersedia</span>
                        )}
                        {isSuperAdmin && (
                          <button
                            type="button"
                            disabled={deletingHash !== null}
                            onClick={() => void handleDelete(g)}
                            className="inline-flex items-center gap-1 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100 disabled:cursor-wait disabled:opacity-50"
                          >
                            <Trash2 className="h-3 w-3" />{' '}
                            {deletingHash === g.tokenHash ? 'Menghapus...' : 'Hapus'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Tampilan QR & Link Galeri untuk Pelanggan */}
      {qrModalItem && qrModalUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-gallery-qr-title"
          data-testid="admin-gallery-qr-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
          onClick={() => setQrModalItem(null)}
        >
          <div
            className="w-full max-w-md border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="admin-gallery-qr-title"
                  className="font-display text-lg font-black text-[#0B2540]"
                >
                  QR &amp; Link Galeri Pelanggan
                </h2>
                <p className="mt-0.5 font-mono text-xs text-slate-500">
                  {qrModalItem.sessionId}
                  {qrModalItem.sessionCode ? ` · ${qrModalItem.sessionCode}` : ''}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup modal QR galeri"
                onClick={() => setQrModalItem(null)}
                className="p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-col items-center gap-3">
              <div className="border border-slate-200 bg-white p-3 shadow-sm">
                {qrLoading ? (
                  <div className="flex h-[240px] w-[240px] items-center justify-center text-xs text-slate-400">
                    Membuat QR...
                  </div>
                ) : qrDataUrl ? (
                  <img
                    data-testid="admin-gallery-qr-image"
                    src={qrDataUrl}
                    alt={`QR Galeri ${qrModalItem.sessionId}`}
                    className="h-[240px] w-[240px] object-contain"
                  />
                ) : (
                  <div className="flex h-[240px] w-[240px] items-center justify-center text-xs text-red-600">
                    Gagal menampilkan QR. Gunakan link di bawah.
                  </div>
                )}
              </div>

              <div className="w-full space-y-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500">
                  Link Galeri Pribadi
                </label>
                <input
                  type="text"
                  readOnly
                  value={qrModalUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full border border-slate-300 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-[#0B2540]"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl(qrModalItem.tokenHash, qrModalUrl)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 bg-[#0B2540] px-3 py-2 text-xs font-bold text-white hover:bg-[#12385E]"
                  >
                    {copiedHash === qrModalItem.tokenHash ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" /> Link Tersalin
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Salin Link
                      </>
                    )}
                  </button>
                  <a
                    href={qrModalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-[#0B2540] hover:bg-slate-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Buka Galeri
                  </a>
                </div>
              </div>

              <p className="text-center text-[11px] text-slate-500">
                Berlaku hingga{' '}
                <strong>{new Date(qrModalItem.expiresAt).toLocaleString('id-ID')}</strong> (
                {qrModalItem.fileCount} file)
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ======================== 2. CAMERA SETTINGS PAGE ======================== */
export const AdminCameraPage: React.FC = () => {
  const [config, setConfig] = useState<AdminAppSettings['cameraConfig'] | null>(null);
  const [hardware, setHardware] = useState<{
    detectedCount: number;
    devices: Array<{ id: string; label: string; type: string; supportsManualExposure: boolean }>;
    canonBridgeSupported: boolean;
  } | null>(null);
  const [previewOn, setPreviewOn] = useState(false);
  const [testShotUrl, setTestShotUrl] = useState<string | null>(null);
  const [configUnavailable, setConfigUnavailable] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    adminApi
      .getCamera()
      .then((res) => {
        setConfig({ ...res.cameraConfig, mirrorPreview: true });
        setHardware(res.hardware);
      })
      .catch(() => setConfigUnavailable(true));
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const togglePreview = async () => {
    if (previewOn) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setPreviewOn(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false,
      });
      streamRef.current = stream;
      setPreviewOn(true);
      window.setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 50);
    } catch {
      window.alert('Tidak dapat mengakses kamera browser.');
    }
  };

  const takeTestCapture = () => {
    if (!videoRef.current || !config) return;
    const canvas = document.createElement('canvas');
    const vw = videoRef.current.videoWidth || 1280;
    const vh = videoRef.current.videoHeight || 720;
    canvas.width = vw;
    canvas.height = vh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(vw, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoRef.current, 0, 0, vw, vh);
    setTestShotUrl(canvas.toDataURL('image/jpeg', 0.94));
  };

  if (!config) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Pengaturan Kamera</h1>
        <LaptopSetupPanel />
        <UsbCameraPanel />
        <p className="text-xs text-slate-500">
          {configUnavailable
            ? 'Pengaturan webcam hanya tersedia di layanan booth lokal.'
            : 'Memuat pengaturan kamera...'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Pengaturan Kamera</h1>
        <p className="text-xs text-slate-500">
          Kontrol kamera lokal terautentikasi · Webcam internal/eksternal & deteksi perangkat
        </p>
      </div>

      <LaptopSetupPanel />
      <UsbCameraPanel />

      {savedMsg && <div className="bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800">{savedMsg}</div>}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-4 border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-bold text-slate-500">
            Perangkat Terdeteksi: {hardware?.detectedCount ?? 0} kamera
          </div>
          <div className="space-y-3 text-xs">
            <label className="block">
              <span className="font-bold text-slate-700">Sumber Kamera</span>
              <select
                value={config.sourceType}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    sourceType: e.target.value as 'webcam' | 'canon_eos_m10',
                  })
                }
                className="mt-1 w-full border border-slate-300 px-3 py-2"
              >
                <option value="webcam">Webcam Internal / Eksternal (WebRTC)</option>
                <option value="canon_eos_m10" disabled={!hardware?.canonBridgeSupported}>
                  Canon EOS M10 (Membutuhkan bridge gphoto2/EOS Utility)
                </option>
              </select>
            </label>
            <label className="block">
              <span className="font-bold text-slate-700">Resolusi Target</span>
              <select
                value={config.resolution}
                onChange={(e) => setConfig({ ...config, resolution: e.target.value })}
                className="mt-1 w-full border border-slate-300 px-3 py-2"
              >
                <option value="1280x720">1280 × 720 (HD 720p)</option>
                <option value="1920x1080">1920 × 1080 (Full HD 1080p)</option>
              </select>
            </label>
            <label className="block">
              <span className="font-bold text-slate-700">Target FPS</span>
              <input
                type="number"
                value={config.targetFps}
                onChange={(e) => setConfig({ ...config, targetFps: Number(e.target.value) || 30 })}
                className="mt-1 w-full border border-slate-300 px-3 py-2 font-mono"
              />
            </label>
          </div>
          <button
            type="button"
            onClick={async () => {
              await adminApi.updateCamera({ ...config, mirrorPreview: true });
              setSavedMsg('Pengaturan kamera berhasil disimpan.');
            }}
            className="inline-flex items-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540]"
          >
            <Save className="h-4 w-4" /> Simpan Pengaturan Kamera
          </button>
        </div>

        <div className="space-y-3 border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase text-[#0B2540]">Live Preview & Test Capture</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void togglePreview()}
                className="inline-flex items-center gap-1 bg-[#0B2540] px-3 py-1.5 text-xs font-bold text-white"
              >
                <Camera className="h-3.5 w-3.5" /> {previewOn ? 'Matikan Preview' : 'Mulai Preview'}
              </button>
              {previewOn && (
                <button
                  type="button"
                  onClick={takeTestCapture}
                  className="bg-[#F4C521] px-3 py-1.5 text-xs font-black text-[#0B2540]"
                >
                  Test Capture
                </button>
              )}
            </div>
          </div>
          {previewOn ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{ transform: 'scaleX(-1)' }}
              className="aspect-video w-full bg-black object-cover"
            />
          ) : (
            <div className="flex h-48 items-center justify-center bg-slate-100 text-xs text-slate-400">
              Klik "Mulai Preview" untuk menguji kamera lokal
            </div>
          )}
          {testShotUrl && (
            <div>
              <div className="mb-1 text-[11px] font-bold text-slate-600">Hasil Test Capture:</div>
              <img src={testShotUrl} alt="Test capture" className="max-h-40 border border-slate-200" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ======================== 3. PRINTER SETTINGS PAGE ======================== */
export const AdminPrinterPage: React.FC = () => {
  const [config, setConfig] = useState<AdminAppSettings['printerConfig'] | null>(null);
  const [printers, setPrinters] = useState<Array<{ name: string; status: string; online: boolean }>>([]);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    adminApi
      .getPrinter()
      .then((res) => {
        setConfig(res.printerConfig);
        setPrinters(res.detected.printers);
      })
      // Online there is no printer behind the server; the laptop's own panel still works.
      .catch(() => {});
  }, []);

  if (!config) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Pengaturan Printer</h1>
        <LaptopSetupPanel />
        <BrowserPrintPanel />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Pengaturan Printer</h1>
        <p className="text-xs text-slate-500">
          Konfigurasi silent printing lokal melalui CUPS · Endpoint cetak hanya dapat diakses oleh admin/sesi terautentikasi
        </p>
      </div>

      <LaptopSetupPanel />
      <BrowserPrintPanel />

      {msg && <div className="bg-blue-50 px-4 py-2.5 text-xs font-bold text-blue-900">{msg}</div>}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-3 border border-slate-200 bg-white p-5 text-xs shadow-sm">
          <label className="block">
            <span className="font-bold text-slate-700">Nama Printer</span>
            <input
              type="text"
              value={config.printerName}
              onChange={(e) => setConfig({ ...config, printerName: e.target.value })}
              className="mt-1 w-full border border-slate-300 px-3 py-2 font-mono"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="font-bold text-slate-700">Ukuran Kertas</span>
              <select
                value={config.paperSize}
                onChange={(e) => setConfig({ ...config, paperSize: e.target.value })}
                className="mt-1 w-full border border-slate-300 px-2.5 py-2"
              >
                <option value="4R (4x6 inch)">4R (4×6 inch)</option>
                <option value="2x6 Strip">2×6 inch Strip</option>
                <option value="A4">A4</option>
              </select>
            </label>
            <label className="block">
              <span className="font-bold text-slate-700">Orientasi</span>
              <select
                value={config.orientation}
                onChange={(e) =>
                  setConfig({ ...config, orientation: e.target.value as 'portrait' | 'landscape' })
                }
                className="mt-1 w-full border border-slate-300 px-2.5 py-2"
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>
            <label className="block">
              <span className="font-bold text-slate-700">Jumlah Salinan</span>
              <input
                type="number"
                min={1}
                max={10}
                value={config.copies}
                onChange={(e) => setConfig({ ...config, copies: Number(e.target.value) || 1 })}
                className="mt-1 w-full border border-slate-300 px-2.5 py-2 font-mono"
              />
            </label>
            <label className="block">
              <span className="font-bold text-slate-700">Margin (mm)</span>
              <input
                type="number"
                min={0}
                max={20}
                value={config.marginMm}
                onChange={(e) => setConfig({ ...config, marginMm: Number(e.target.value) || 0 })}
                className="mt-1 w-full border border-slate-300 px-2.5 py-2 font-mono"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={async () => {
                await adminApi.updatePrinter(config);
                setMsg('Pengaturan printer berhasil disimpan.');
              }}
              className="inline-flex items-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540]"
            >
              <Save className="h-4 w-4" /> Simpan
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await adminApi.testPrint();
                setMsg(res.message);
              }}
              className="inline-flex items-center gap-1.5 bg-[#0B2540] px-4 py-2 text-xs font-bold text-white"
            >
              <Printer className="h-4 w-4" /> Cek Status & Test Printer
            </button>
          </div>
        </div>

        <div className="border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-display text-sm font-extrabold text-[#0B2540]">
            Status Printer Terdeteksi (CUPS)
          </h2>
          <div className="space-y-2 text-xs">
            {printers.map((p) => (
              <div key={p.name} className="flex items-center justify-between border border-slate-100 p-2.5">
                <div>
                  <div className="font-mono font-bold text-[#0B2540]">{p.name}</div>
                  <div className="text-[11px] text-slate-500">{p.status}</div>
                </div>
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase ${
                    p.online ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {p.online ? 'ONLINE' : 'OFFLINE'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

/* ======================== 4. GENERAL SETTINGS PAGE (SUPER ADMIN) ======================== */
export const AdminSettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<AdminAppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    void adminApi.getSettings().then((res) => setSettings(res.settings));
  }, []);

  if (!settings) return <p className="text-xs text-slate-500">Memuat pengaturan umum...</p>;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      const res = await adminApi.updateSettings(settings);
      setSettings(res.settings);
      setSavedMsg('Pengaturan umum disimpan ke database SQLite (berlaku untuk sesi & transaksi baru).');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Pengaturan Umum</h1>
        <p className="text-xs text-slate-500">
          Database adalah sumber konfigurasi utama. Perubahan harga/durasi berlaku untuk transaksi & sesi baru.
        </p>
      </div>

      {savedMsg && (
        <div className="flex items-center gap-2 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
          <Check className="h-4 w-4" />
          <span>{savedMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 border border-slate-200 bg-white p-5 text-xs shadow-sm sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Nama Usaha">
          <input
            type="text"
            value={settings.businessName}
            onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
            className="w-full border border-slate-300 px-3 py-2"
          />
        </Field>
        <Field label="Harga Basic / Tanpa Filter (Rp)">
          <input
            type="number"
            value={settings.basicPrice}
            onChange={(e) => setSettings({ ...settings, basicPrice: Number(e.target.value) })}
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Harga Premium / Dengan Filter (Rp)">
          <input
            type="number"
            value={settings.premiumPrice}
            onChange={(e) => setSettings({ ...settings, premiumPrice: Number(e.target.value) })}
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Durasi Sesi (detik · default 600 = 10 mnt)">
          <input
            type="number"
            value={settings.sessionDurationSeconds}
            onChange={(e) =>
              setSettings({ ...settings, sessionDurationSeconds: Number(e.target.value) })
            }
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Countdown Kamera (detik)">
          <input
            type="number"
            value={settings.cameraCountdownSeconds}
            onChange={(e) =>
              setSettings({ ...settings, cameraCountdownSeconds: Number(e.target.value) })
            }
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Toleransi Overtime (detik · default 300 = 5 mnt)">
          <input
            type="number"
            value={settings.overtimeToleranceSeconds}
            onChange={(e) =>
              setSettings({ ...settings, overtimeToleranceSeconds: Number(e.target.value) })
            }
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Muncul Vignette Merah (detik · default 120 = -02:00)">
          <input
            type="number"
            value={settings.redVignetteSeconds}
            onChange={(e) =>
              setSettings({ ...settings, redVignetteSeconds: Number(e.target.value) })
            }
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Nominal Overtime (Rp)">
          <input
            type="number"
            value={settings.overtimeFee}
            onChange={(e) => setSettings({ ...settings, overtimeFee: Number(e.target.value) })}
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Masa Berlaku Kode CASH (menit)">
          <input
            type="number"
            value={settings.cashCodeExpiryMinutes}
            onChange={(e) =>
              setSettings({ ...settings, cashCodeExpiryMinutes: Number(e.target.value) })
            }
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Masa Penyimpanan Galeri (hari)">
          <input
            type="number"
            value={settings.galleryRetentionDays}
            onChange={(e) =>
              setSettings({ ...settings, galleryRetentionDays: Number(e.target.value) })
            }
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <Field label="Jumlah Cetakan Default">
          <input
            type="number"
            min={1}
            max={10}
            value={settings.printCopies}
            onChange={(e) => setSettings({ ...settings, printCopies: Number(e.target.value) })}
            className="w-full border border-slate-300 px-3 py-2 font-mono"
          />
        </Field>
        <div className="flex flex-col justify-center gap-2 pt-2">
          <label className="flex items-center gap-2 font-bold">
            <input
              type="checkbox"
              checked={settings.qrisEnabled}
              onChange={(e) => setSettings({ ...settings, qrisEnabled: e.target.checked })}
            />
            Aktifkan Pembayaran QRIS (Fintar)
          </label>
          <label className="flex items-center gap-2 font-bold">
            <input
              type="checkbox"
              checked={settings.cashEnabled}
              onChange={(e) => setSettings({ ...settings, cashEnabled: e.target.checked })}
            />
            Aktifkan Pembayaran Tunai (Kode CASH)
          </label>
          <label className="flex items-center gap-2 font-bold text-red-700">
            <input
              type="checkbox"
              checked={settings.maintenanceMode}
              onChange={(e) => setSettings({ ...settings, maintenanceMode: e.target.checked })}
            />
            Mode Maintenance
          </label>
        </div>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="inline-flex items-center gap-2 border-b-4 border-[#B88E00] bg-[#F4C521] px-6 py-2.5 font-display text-xs font-black uppercase text-[#0B2540]"
      >
        <Save className="h-4 w-4" />
        <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
      </button>
    </form>
  );
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block">
    <span className="mb-1 block font-bold text-slate-600">{label}</span>
    {children}
  </label>
);

/* ======================== 5. USERS MANAGEMENT PAGE (SUPER ADMIN) ======================== */
export const AdminUsersPage: React.FC = () => {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<AdminRole>('OPERATOR');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.listUsers();
    setUsers(res.users);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await adminApi.createUser({ username, password, displayName, role });
      setUsername('');
      setDisplayName('');
      setPassword('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat akun.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Manajemen Pengguna Admin</h1>
        <p className="text-xs text-slate-500">Kelola akun SUPER ADMIN dan OPERATOR (password di-hash bcrypt)</p>
      </div>

      {error && <div className="bg-red-50 px-4 py-2 text-xs font-bold text-red-700">{error}</div>}

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="grid grid-cols-1 gap-3 border border-slate-200 bg-white p-4 text-xs shadow-sm sm:grid-cols-5"
      >
        <input
          type="text"
          required
          placeholder="Username (cth: kasir1)"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="border border-slate-300 px-3 py-2"
        />
        <input
          type="text"
          required
          placeholder="Nama Lengkap"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          className="border border-slate-300 px-3 py-2"
        />
        <input
          type="password"
          required
          minLength={8}
          placeholder="Password (min 8 karakter)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="border border-slate-300 px-3 py-2"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as AdminRole)}
          className="border border-slate-300 px-3 py-2 font-bold"
        >
          <option value="OPERATOR">OPERATOR</option>
          <option value="SUPER_ADMIN">SUPER_ADMIN</option>
        </select>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 font-black text-[#0B2540]"
        >
          <UserPlus className="h-4 w-4" /> Tambah Akun
        </button>
      </form>

      <div className="overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Username</th>
              <th className="px-3 py-2.5">Nama</th>
              <th className="px-3 py-2.5">Role</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Login Terakhir</th>
              <th className="px-3 py-2.5">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-3 py-2 font-mono font-bold text-[#0B2540]">{u.username}</td>
                <td className="px-3 py-2">{u.displayName}</td>
                <td className="px-3 py-2 font-bold">{u.role}</td>
                <td className="px-3 py-2">
                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold uppercase ${
                      u.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {u.isActive ? 'Aktif' : 'Nonaktif'}
                  </span>
                </td>
                <td className="px-3 py-2 text-slate-500">
                  {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('id-ID') : 'Belum pernah'}
                </td>
                <td className="px-3 py-2">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await adminApi.updateUser(u.id, { isActive: !u.isActive });
                        await load();
                      }}
                      className="bg-slate-100 px-2 py-1 text-[11px] font-bold hover:bg-slate-200"
                    >
                      {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm(`Hapus akun ${u.username}?`)) return;
                        await adminApi.deleteUser(u.id);
                        await load();
                      }}
                      className="bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                    >
                      Hapus
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ======================== 6. AUDIT LOGS PAGE ======================== */
export const AdminAuditLogsPage: React.FC = () => {
  const [logs, setLogs] = useState<AdminAuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.listAuditLogs(200);
      setLogs(res.logs);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-black text-[#0B2540]">Audit Log Keamanan</h1>
          <p className="text-xs text-slate-500">
            Catatan seluruh tindakan login, pembuatan kode CASH, perubahan pengaturan, dan sesi petugas
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 bg-[#0B2540] px-3 py-1.5 text-xs font-bold text-white"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Segarkan
        </button>
      </div>

      <div className="overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Waktu</th>
              <th className="px-3 py-2.5">Aktor</th>
              <th className="px-3 py-2.5">Role</th>
              <th className="px-3 py-2.5">Aksi</th>
              <th className="px-3 py-2.5">Target</th>
              <th className="px-3 py-2.5">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  Memuat audit log...
                </td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  Belum ada catatan audit.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2 text-slate-500">
                    {new Date(l.createdAt).toLocaleString('id-ID')}
                  </td>
                  <td className="px-3 py-2 font-bold text-[#0B2540]">{l.actorUsername}</td>
                  <td className="px-3 py-2 text-[10px] font-bold uppercase">{l.actorRole}</td>
                  <td className="px-3 py-2 font-mono font-bold">{l.action}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                    {l.targetType} {l.targetId ? `(${l.targetId})` : ''}
                  </td>
                  <td className="px-3 py-2 font-mono text-[10px] text-slate-500">
                    {l.details ? JSON.stringify(l.details) : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

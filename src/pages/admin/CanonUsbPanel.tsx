import React, { useEffect, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import {
  findGrantedCanon,
  isWebUsbSupported,
  releaseCanon,
  requestCanon,
  shootCanon,
} from '../../features/camera/canonWebUsb';
import {
  getPreviewSource,
  hasWebcam,
  openCanonPreview,
  openWebcamPreview,
  setPreviewSource,
  type CameraPreview,
  type PreviewSource,
} from '../../features/camera/canonPreview';

const PREVIEW_SOURCES: { value: PreviewSource; label: string }[] = [
  { value: 'webcam', label: 'Webcam' },
  { value: 'canon', label: 'Canon langsung (tanpa webcam)' },
];

const sourceName = (source: PreviewSource) =>
  source === 'webcam' ? 'Preview webcam' : 'Preview Canon';

/** Grants this browser access to the Canon over USB and proves it with one real photo. */
export const CanonUsbPanel: React.FC = () => {
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [source, setSource] = useState<PreviewSource>(getPreviewSource);
  const [preview, setPreview] = useState<CameraPreview | null>(null);
  const [webcamFound, setWebcamFound] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!preview || !video) return;
    video.srcObject = preview.stream;
    void video.play().catch(() => {});
    const started = Date.now();
    const firstFrames = video.getVideoPlaybackQuality().totalVideoFrames;
    const timer = window.setInterval(() => {
      const frames = video.getVideoPlaybackQuality().totalVideoFrames - firstFrames;
      const fps = (frames * 1000) / (Date.now() - started);
      setMessage(
        `${sourceName(source)}: ${video.videoWidth}×${video.videoHeight}, ${fps.toFixed(0)} gambar/detik.`,
      );
    }, 1000);
    return () => {
      window.clearInterval(timer);
      preview.stop();
      void releaseCanon();
    };
  }, [preview, source]);

  const chooseSource = (next: PreviewSource) => {
    setPreviewSource(next);
    setSource(next);
    setPreview(null);
    setMessage(null);
  };

  const startPreview = async () => {
    setBusy(true);
    setMessage(`Membuka ${sourceName(source)}, tunggu sekitar 5 detik...`);
    try {
      setPreview(
        source === 'webcam'
          ? await openWebcamPreview()
          : await openCanonPreview(() => {
              setPreview(null);
              setMessage('Preview Canon terputus.');
            }),
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setMessage(`${sourceName(source)} gagal dibuka: ${reason}`);
      await releaseCanon();
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void findGrantedCanon().then((canon) => setConnected(Boolean(canon)));
    void hasWebcam().then(setWebcamFound);
  }, []);
  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl]);

  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (!(await findGrantedCanon())) await requestCanon();
      setConnected(true);
      const started = Date.now();
      const photo = await shootCanon();
      setPhotoUrl(URL.createObjectURL(photo));
      setMessage(
        `Berhasil: ${(photo.size / 1e6).toFixed(1)} MB dalam ${((Date.now() - started) / 1000).toFixed(1)} detik.`,
      );
    } catch (err) {
      const cancelled = err instanceof DOMException && err.name === 'NotFoundError';
      setMessage(
        cancelled
          ? 'Belum ada kamera yang dipilih.'
          : `Gagal: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      if (!preview) await releaseCanon(); // the booth tab needs the camera to itself
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-extrabold text-[#0B2540]">Canon EOS M10 lewat USB</h2>
      <p className="text-xs text-slate-600">
        Hubungkan sekali di laptop booth ini. Setelah itu booth memotret dengan Canon dan flash
        secara otomatis. Pakai mode foto M, fokus manual (MF), dan flash terbuka.
      </p>
      {isWebUsbSupported() ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run()}
            className="inline-flex items-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540] disabled:opacity-60"
          >
            <Camera className="h-4 w-4" />
            {connected ? 'Tes Jepret Canon' : 'Hubungkan Canon'}
          </button>
          {(connected || source === 'webcam') && (
            <button
              type="button"
              disabled={busy}
              onClick={() => (preview ? setPreview(null) : void startPreview())}
              className="bg-[#0B2540] px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
            >
              {preview ? 'Stop Preview' : `Tes ${sourceName(source)}`}
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs font-bold text-red-700">
          Browser ini tidak mendukung USB. Pakai Google Chrome di laptop.
        </p>
      )}
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-xs font-bold text-[#0B2540]">Sumber preview di booth</legend>
        {PREVIEW_SOURCES.map(({ value, label }) => (
          <label key={value} className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="radio"
              name="preview-source"
              value={value}
              checked={source === value}
              disabled={busy}
              onChange={() => chooseSource(value)}
            />
            {label}
          </label>
        ))}
        <p className="text-[11px] text-slate-500">Tersimpan di laptop ini.</p>
        {source === 'webcam' && !webcamFound && (
          <p role="alert" className="text-xs font-bold text-red-700">
            Webcam tidak terdeteksi di laptop ini, jadi booth memakai preview Canon.
          </p>
        )}
      </fieldset>
      {preview && (
        <video
          ref={videoRef}
          muted
          playsInline
          aria-label={sourceName(source)}
          className="max-h-72"
        />
      )}
      <p role="status" className="text-xs font-bold text-slate-700">
        {message}
      </p>
      {photoUrl && <img src={photoUrl} alt="Hasil tes jepret Canon" className="max-h-72" />}
    </section>
  );
};

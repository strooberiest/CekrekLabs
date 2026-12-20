import React, { useEffect, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import {
  openDevicePreview,
  openUsbPreview,
  type CameraPreview,
} from '../../features/camera/cameraPreview';
import {
  getCameraModel,
  getPreviewSource,
  setCameraModel,
  setPreviewSource,
  type CameraModel,
  type PreviewSource,
} from '../../features/camera/cameraSettings';
import {
  CAMERAS,
  findGrantedCamera,
  isWebUsbSupported,
  releaseCamera,
  requestCamera,
  shootCamera,
} from '../../features/camera/usbCamera';

const MODELS: CameraModel[] = ['canon', 'sony'];
const SOURCES: PreviewSource[] = ['camera', 'webcam'];
const SOURCE_LABELS: Record<CameraModel, Record<PreviewSource, string>> = {
  canon: { camera: 'Canon langsung (tanpa webcam)', webcam: 'Webcam' },
  sony: { camera: 'Sony lewat HDMI (capture card)', webcam: 'Webcam' },
};
const SETUP_HINTS: Record<CameraModel, string> = {
  canon: 'Pakai mode foto M, fokus manual (MF), dan flash terbuka.',
  sony: 'Pakai mode foto M, fokus manual (MF), Quality Fine, flash terbuka, dan USB Connection: PC Remote.',
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Chooses this laptop's photo camera and preview, and proves both with a real test. */
export const UsbCameraPanel: React.FC = () => {
  const [model, setModel] = useState<CameraModel>(getCameraModel);
  const [source, setSource] = useState<PreviewSource>(() => getPreviewSource());
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [preview, setPreview] = useState<CameraPreview | null>(null);
  const [webcamMissing, setWebcamMissing] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const cameraName = CAMERAS[model].name;
  const previewName = source === 'webcam' ? 'Preview webcam' : `Preview ${cameraName}`;

  useEffect(() => {
    let current = true;
    void findGrantedCamera().then((camera) => {
      if (current) setConnected(Boolean(camera));
    });
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then((devices) => {
        if (current) setWebcamMissing(!devices.some((device) => device.kind === 'videoinput'));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [model]);

  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl]);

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
        `${previewName}: ${video.videoWidth}×${video.videoHeight}, ${fps.toFixed(0)} gambar/detik.`,
      );
    }, 1000);
    return () => {
      window.clearInterval(timer);
      preview.stop();
      void releaseCamera();
    };
  }, [preview, previewName]);

  const chooseModel = (next: CameraModel) => {
    setCameraModel(next);
    setModel(next);
    setSource(getPreviewSource(next));
    setConnected(false);
    setPreview(null);
    setPhotoUrl(null);
    setMessage(null);
  };

  const chooseSource = (next: PreviewSource) => {
    setPreviewSource(model, next);
    setSource(next);
    setPreview(null);
    setMessage(null);
  };

  const startPreview = async () => {
    setBusy(true);
    setMessage(`Membuka ${previewName}, tunggu sekitar 5 detik...`);
    try {
      const overUsb = model === 'canon' && source === 'camera';
      setPreview(
        overUsb
          ? await openUsbPreview(() => {
              setPreview(null);
              setMessage(`${previewName} terputus.`);
            })
          : await openDevicePreview(),
      );
    } catch (err) {
      setMessage(`${previewName} gagal dibuka: ${errorText(err)}`);
      await releaseCamera();
    } finally {
      setBusy(false);
    }
  };

  const testShot = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (!(await findGrantedCamera())) await requestCamera();
      setConnected(true);
      const started = Date.now();
      const photo = await shootCamera();
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      setPhotoUrl(URL.createObjectURL(photo));
      setMessage(`Berhasil: ${(photo.size / 1e6).toFixed(1)} MB dalam ${seconds} detik.`);
    } catch (err) {
      const cancelled = err instanceof DOMException && err.name === 'NotFoundError';
      setMessage(cancelled ? 'Belum ada kamera yang dipilih.' : `Gagal: ${errorText(err)}`);
    } finally {
      if (!preview) await releaseCamera(); // the booth tab needs the camera to itself
      setBusy(false);
    }
  };

  const previewNeedsUsb = model === 'canon' && source === 'camera';

  return (
    <section className="space-y-3 border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-extrabold text-[#0B2540]">Kamera foto lewat USB</h2>
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-xs font-bold text-[#0B2540]">Kamera yang dipakai booth</legend>
        {MODELS.map((value) => (
          <label key={value} className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="radio"
              name="camera-model"
              value={value}
              checked={model === value}
              disabled={busy}
              onChange={() => chooseModel(value)}
            />
            {CAMERAS[value].name}
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-xs font-bold text-[#0B2540]">Sumber preview di booth</legend>
        {SOURCES.map((value) => (
          <label key={value} className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="radio"
              name="preview-source"
              value={value}
              checked={source === value}
              disabled={busy}
              onChange={() => chooseSource(value)}
            />
            {SOURCE_LABELS[model][value]}
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-slate-600">
        Pilihan tersimpan di laptop ini. Setiap kamera cukup dihubungkan sekali.{' '}
        {SETUP_HINTS[model]}
      </p>
      {webcamMissing && !previewNeedsUsb && (
        <p role="alert" className="text-xs font-bold text-red-700">
          {model === 'canon'
            ? 'Webcam tidak terdeteksi di laptop ini, jadi booth memakai preview Canon.'
            : 'Capture card atau webcam tidak terdeteksi di laptop ini.'}
        </p>
      )}
      {isWebUsbSupported() ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void testShot()}
            className="inline-flex items-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540] disabled:opacity-60"
          >
            <Camera className="h-4 w-4" />
            {connected ? `Tes Jepret ${cameraName}` : `Hubungkan ${cameraName}`}
          </button>
          {(connected || !previewNeedsUsb) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => (preview ? setPreview(null) : void startPreview())}
              className="bg-[#0B2540] px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
            >
              {preview ? 'Stop Preview' : `Tes ${previewName}`}
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs font-bold text-red-700">
          Browser ini tidak mendukung USB. Pakai Google Chrome di laptop.
        </p>
      )}
      {preview && (
        <video ref={videoRef} muted playsInline aria-label={previewName} className="max-h-72" />
      )}
      <p role="status" className="text-xs font-bold text-slate-700">
        {message}
      </p>
      {photoUrl && (
        <img src={photoUrl} alt={`Hasil tes jepret ${cameraName}`} className="max-h-72" />
      )}
    </section>
  );
};

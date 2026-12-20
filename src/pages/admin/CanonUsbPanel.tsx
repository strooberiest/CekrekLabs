import React, { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import {
  findGrantedCanon,
  isWebUsbSupported,
  releaseCanon,
  requestCanon,
  shootCanon,
} from '../../features/camera/canonWebUsb';

/** Grants this browser access to the Canon over USB and proves it with one real photo. */
export const CanonUsbPanel: React.FC = () => {
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    void findGrantedCanon().then((canon) => setConnected(Boolean(canon)));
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
      await releaseCanon(); // the booth tab needs the camera to itself
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-extrabold text-[#0B2540]">Canon EOS M10 lewat USB</h2>
      <p className="text-xs text-slate-600">
        Hubungkan sekali di laptop booth ini. Setelah itu booth memotret dengan Canon dan flash secara
        otomatis. Pakai mode foto M, fokus manual (MF), dan flash terbuka.
      </p>
      {isWebUsbSupported() ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run()}
          className="inline-flex items-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540] disabled:opacity-60"
        >
          <Camera className="h-4 w-4" />
          {busy ? 'Memotret...' : connected ? 'Tes Jepret Canon' : 'Hubungkan Canon'}
        </button>
      ) : (
        <p className="text-xs font-bold text-red-700">
          Browser ini tidak mendukung USB. Pakai Google Chrome di laptop.
        </p>
      )}
      <p role="status" className="text-xs font-bold text-slate-700">
        {message}
      </p>
      {photoUrl && <img src={photoUrl} alt="Hasil tes jepret Canon" className="max-h-72" />}
    </section>
  );
};

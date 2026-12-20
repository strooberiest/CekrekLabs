import React, { useState } from 'react';
import { Printer } from 'lucide-react';
import {
  getPrintCrop,
  getPrintTarget,
  MAX_CROP_MM,
  printSheet,
  setPrintCrop,
  setPrintTarget,
  type PrintCrop,
  type PrintTarget,
} from '../../features/print/browserPrint';
import { createTestSheet } from '../../features/print/testSheet';

const TARGETS: Array<{ value: PrintTarget; label: string }> = [
  { value: 'browser', label: 'Printer laptop ini (lewat Chrome)' },
  { value: 'server', label: 'Printer di server booth' },
];

const SIDES: Array<{ key: keyof PrintCrop; label: string }> = [
  { key: 'top', label: 'Atas' },
  { key: 'bottom', label: 'Bawah' },
  { key: 'left', label: 'Kiri' },
  { key: 'right', label: 'Kanan' },
];

/** Chooses where this laptop's photos are printed, and proves it with a real sheet. */
export const BrowserPrintPanel: React.FC = () => {
  const [target, setTarget] = useState<PrintTarget>(getPrintTarget);
  const [crop, setCrop] = useState<PrintCrop>(getPrintCrop);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const testPrint = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await printSheet(createTestSheet());
      setMessage('Lembar tes dikirim ke printer. Cek hasilnya di baki printer.');
    } catch (err) {
      setMessage(`Tes cetak gagal: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 border border-slate-200 bg-white p-5 text-xs text-slate-600 shadow-sm">
      <h2 className="font-display text-sm font-extrabold text-[#0B2540]">Cetak foto 4R</h2>
      <fieldset className="space-y-1.5">
        <legend className="mb-1 font-bold text-[#0B2540]">Printer yang dipakai booth</legend>
        {TARGETS.map(({ value, label }) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name="print-target"
              checked={target === value}
              onChange={() => {
                setPrintTarget(value);
                setTarget(value);
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <p>Pilihan tersimpan di laptop ini.</p>
      {target === 'browser' && (
        <>
          <p>
            Jadikan printer foto sebagai printer default Windows dengan kertas 4×6 inci. Supaya
            tercetak tanpa dialog, tutup semua jendela Chrome, tekan Windows + R, lalu jalankan:
          </p>
          <code className="block break-all bg-slate-100 p-2.5 font-mono text-[#0B2540]">
            chrome --kiosk-printing --use-system-default-printer {window.location.origin}
          </code>
          <fieldset>
            <legend className="mb-1 font-bold text-[#0B2540]">Tepi yang terpotong (mm)</legend>
            <p className="mb-2">
              Isi dengan angka terkecil yang masih terlihat di tiap sisi lembar tes. Foto pelanggan
              dikecilkan sebesar itu supaya bingkainya tetap utuh.
            </p>
            <div className="flex flex-wrap gap-3">
              {SIDES.map(({ key, label }) => (
                <label key={key} className="block">
                  <span className="font-bold text-slate-700">{label}</span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_CROP_MM}
                    step={0.5}
                    value={crop[key]}
                    onChange={(e) => {
                      const mm = Math.min(MAX_CROP_MM, Math.max(0, Number(e.target.value) || 0));
                      const next = { ...crop, [key]: mm };
                      setPrintCrop(next);
                      setCrop(next);
                    }}
                    className="mt-1 block w-20 border border-slate-300 px-2.5 py-2 font-mono"
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <button
            type="button"
            disabled={busy}
            onClick={() => void testPrint()}
            className="inline-flex items-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540] disabled:opacity-50"
          >
            <Printer className="h-4 w-4" /> Tes Cetak 4R
          </button>
        </>
      )}
      {message && (
        <p role="status" className="font-bold text-[#0B2540]">
          {message}
        </p>
      )}
    </section>
  );
};

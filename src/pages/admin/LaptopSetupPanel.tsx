import React from 'react';
import { Download } from 'lucide-react';

const isMac = () => /Mac/i.test(navigator.userAgent);

/** One-time setup of a booth laptop. Websites cannot install drivers themselves. */
export const LaptopSetupPanel: React.FC = () => (
  <section className="space-y-3 border border-slate-200 bg-white p-5 text-xs text-slate-600 shadow-sm">
    <h2 className="font-display text-sm font-extrabold text-[#0B2540]">Siapkan laptop booth</h2>
    {isMac() ? (
      <>
        <p>
          Di Mac, kamera tidak perlu driver tambahan. Jadikan printer foto sebagai printer default
          dengan kertas 4×6, lalu buka CekrekLabs dengan menempel perintah ini di Terminal:
        </p>
        <code className="block break-all bg-slate-100 p-2.5 font-mono text-[#0B2540]">
          {`open -na "Google Chrome" --args --kiosk-printing --use-system-default-printer --user-data-dir="$HOME/CekrekLabs-Chrome" "${window.location.origin}/?printer=laptop"`}
        </code>
      </>
    ) : (
      <>
        <p>
          Sambungkan printer, jalankan file ini sekali di setiap laptop Windows, lalu klik Yes.
          Driver kamera, izin Chrome, dan printer disiapkan otomatis. Setelah itu, selalu buka booth
          dari ikon CekrekLabs di desktop.
        </p>
        <a
          href="/setup/CekrekLabs-Setup.cmd"
          download
          className="inline-flex items-center gap-1.5 bg-[#0B2540] px-4 py-2 text-xs font-bold text-white"
        >
          <Download className="h-4 w-4" /> Unduh Pemasang Windows
        </a>
      </>
    )}
  </section>
);

import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import { id } from '../i18n';

/**
 * FlowStepper — penanda alur 5 langkah CekrekLabs, tampil di tiap halaman alur:
 *
 *   1 Pilih Bingkai (/frames) → 2 Foto Booth (/booth) → 3 Edit Foto (/review)
 *   → 4 Kirim Foto (/send-photo) → 5 Selesai (/thank-you)
 *
 * Beranda (/) adalah langkah 0: belum ada langkah yang aktif, langkah 1
 * adalah langkah berikutnya. Print bukan langkah sendiri — tombol
 * CETAK FOTO di /review langsung mencetak di background lalu lanjut ke
 * langkah 4, jadi tidak ada langkah Print / Result di sini.
 *
 * Aturan navigasi (sengaja konservatif, supaya tidak menabrak guard tiap
 * halaman): langkah yang sudah selesai dan langkah berikutnya bisa diketik
 * untuk kembali / maju satu langkah. Langkah yang masih jauh di depan
 * dinonaktifkan — guard halaman (mis. /review tanpa foto) tetap yang
 * memutuskan, stepper tidak pernah melompati alur.
 *
 * Visual mengikuti sistem v3: balok sudut 90° tajam (tanpa border-radius),
 * permukaan plastik satin, satu sumber cahaya kiri-atas. Selesai = hijau,
 * saat ini = kuning, berikutnya / belum = biru redup.
 */
const STEP_PATHS = ['/frames', '/booth', '/review', '/send-photo', '/thank-you'] as const;

function getCurrentStep(pathname: string): number {
  if (pathname === '/') return 0;
  const idx = STEP_PATHS.findIndex((p) => pathname === p || pathname.startsWith(`${p}/`));
  // Rute legacy yang di-redirect App.tsx: /print → /send-photo (4), /result → /thank-you (5)
  if (idx >= 0) return idx + 1;
  if (pathname.startsWith('/print')) return 4;
  if (pathname.startsWith('/result')) return 5;
  return 0;
}

export const FlowStepper: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const currentStep = getCurrentStep(location.pathname);
  const steps = id.flowStepper.steps;

  return (
    <nav
      aria-label={id.flowStepper.aria}
      data-testid="flow-stepper"
      className="relative z-10 w-full shrink-0 px-4 pt-2 sm:px-8"
    >
      <div className="mx-auto max-w-6xl">
        {/* Satu <p> saja (bukan dua) supaya teksnya unik di DOM; nama langkah
            saat ini hanya ditampilkan di layar kecil */}
        <p className="mb-1.5 text-center text-[11px] font-extrabold uppercase tracking-widest text-[#FFE673] drop-shadow-[0_1px_2px_rgba(4,28,52,0.5)]">
          {id.flowStepper.stepOf(currentStep, steps.length)}
          {currentStep > 0 ? (
            <span className="sm:hidden">: {steps[currentStep - 1]?.label}</span>
          ) : null}
        </p>

        <ol className="flex items-start justify-center">
          {steps.map((step, i) => {
            const n = i + 1;
            const isCompleted = currentStep > 0 && n < currentStep;
            const isCurrent = n === currentStep;
            const isNext = n === currentStep + 1;
            const clickable = isCompleted || isCurrent || isNext;
            const label = clickable
              ? isCompleted
                ? id.flowStepper.completedStep(step.label)
                : isCurrent
                  ? id.flowStepper.currentStep(step.label)
                  : id.flowStepper.nextStep(step.label)
              : id.flowStepper.upcomingStep(step.label);

            const bg = isCompleted
              ? '#219B20'
              : isCurrent
                ? '#FFCC13'
                : 'rgba(6, 94, 145, 0.85)';
            const fg = isCurrent ? '#17222C' : '#FFF9EB';

            return (
              <li key={step.label} className="flex min-w-0 flex-1 items-start sm:flex-none">
                <div className="flex min-w-0 flex-1 flex-col items-center gap-1 sm:w-28 sm:flex-none">
                  <button
                    type="button"
                    disabled={!clickable}
                    aria-label={label}
                    aria-current={isCurrent ? 'step' : undefined}
                    onClick={() => navigate(STEP_PATHS[i])}
                    style={{
                      backgroundColor: bg,
                      color: fg,
                      boxShadow: isCurrent
                        ? 'inset 2px 2px 0 rgba(255,244,184,0.85), inset -2px -3px 0 rgba(176,130,0,0.6), 0 6px 14px rgba(4,28,52,0.35)'
                        : 'inset 2px 2px 0 rgba(255,255,255,0.22), inset -2px -3px 0 rgba(3,46,78,0.55), 0 4px 10px rgba(4,28,52,0.28)',
                      opacity: clickable ? 1 : 0.75,
                    }}
                    className="plastic-grain flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center border-0 text-sm font-extrabold transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB] disabled:cursor-not-allowed disabled:hover:translate-y-0 sm:h-10 sm:w-10"
                  >
                    {isCompleted ? (
                      <Check className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <span aria-hidden="true">{n}</span>
                    )}
                  </button>
                  <span
                    aria-hidden="true"
                    className={`hidden truncate text-center text-[11px] font-extrabold uppercase tracking-wide sm:block ${
                      isCurrent ? 'text-[#FFE673]' : 'text-[#D8EEFF]'
                    }`}
                  >
                    {step.label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`truncate text-center text-[10px] font-extrabold uppercase tracking-wide sm:hidden ${
                      isCurrent ? 'text-[#FFE673]' : 'text-[#D8EEFF]'
                    }`}
                  >
                    {step.short}
                  </span>
                </div>

                {i < steps.length - 1 && (
                  <span
                    aria-hidden="true"
                    style={{
                      backgroundColor: n < currentStep ? '#219B20' : 'rgba(255,255,255,0.35)',
                    }}
                    className="mt-4 h-1 min-w-2 flex-1 sm:mt-[19px] sm:w-10 sm:flex-none"
                  />
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </nav>
  );
};

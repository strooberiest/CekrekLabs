import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FastForward } from 'lucide-react';
import { BrickPrinter3D } from '../scene/BrickPrinter';
import { BrickButton3D } from '../scene/BrickButton3D';
import { LegoBrickCard } from '../components/LegoBrickCard';
import { getFrameById } from '../features/frames/manifest';
import { useSessionStore } from '../state/session';
import { playPrintComplete } from '../utils/sound';
import { id } from '../i18n';

const PRINT_DURATION_MS = 3200;

export const PrintPage: React.FC = () => {
  const navigate = useNavigate();

  const selectedFrameId = useSessionStore((s) => s.selectedFrameId);
  const exportObjectUrl = useSessionStore((s) => s.exportObjectUrl);
  const reducedMotion = useSessionStore((s) => s.reducedMotion);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const setPhase = useSessionStore((s) => s.setPhase);

  const frame = useMemo(() => getFrameById(selectedFrameId), [selectedFrameId]);
  const [progress, setProgress] = useState(reducedMotion ? 1 : 0);
  const [completed, setCompleted] = useState(reducedMotion);

  useEffect(() => {
    if (!frame || !exportObjectUrl) {
      navigate('/frames', { replace: true });
      return;
    }
    setPhase('printing');

    if (reducedMotion) {
      setProgress(1);
      setCompleted(true);
      return;
    }

    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const p = Math.min(1, elapsed / PRINT_DURATION_MS);
      setProgress(p);
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setCompleted(true);
        playPrintComplete(soundEnabled);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [exportObjectUrl, frame, navigate, reducedMotion, setPhase, soundEnabled]);

  if (!frame || !exportObjectUrl) return null;

  return (
    <main className="relative z-10 mx-auto flex max-w-4xl flex-col items-center gap-5 px-4 pb-20 pt-6 sm:px-6">
      <LegoBrickCard color="blue" studs={8} className="w-full p-5 text-center">
        <p className="text-xs font-extrabold uppercase tracking-widest text-[#FFF099]">
          {id.legacy.printStep}
        </p>
        <h1 className="mt-1 font-display text-3xl font-bold text-white drop-shadow-[0_2px_0_#054E78] sm:text-4xl">
          {completed ? id.legacy.printReadyTitle : id.legacy.printingTitle}
        </h1>
        <p role="status" aria-live="polite" className="mt-1 text-sm font-semibold text-[#E8F6FF]">
          {completed
            ? id.legacy.printReadyDesc
            : id.legacy.printingProgress(frame.width, frame.height, Math.round(progress * 100))}
        </p>
      </LegoBrickCard>

      {/* Transparent 3D Stage so the 3D Brick Printer renders cleanly over the 3D Baseplate */}
      <div className="w-full rounded-3xl border-[3px] border-[#054E78]/40 bg-transparent">
        <BrickPrinter3D
          imageUrl={exportObjectUrl}
          aspectRatio={frame.width / frame.height}
          progress={progress}
          completed={completed}
        />
      </div>

      {/* Actions */}
      <LegoBrickCard color="cream" studs={6} className="flex flex-wrap items-center justify-center gap-4 p-4">
        {!completed && (
          <BrickButton3D
            label={id.legacy.skipAnimation}
            color="yellow"
            studsX={4}
            size="md"
            icon={<FastForward className="h-4 w-4" />}
            onClick={() => navigate('/result')}
          />
        )}
        <BrickButton3D
          label={id.legacy.viewDownload}
          color="green"
          studsX={5}
          size="lg"
          icon={<ArrowRight className="h-5 w-5" />}
          onClick={() => navigate('/result')}
        />
      </LegoBrickCard>
    </main>
  );
};

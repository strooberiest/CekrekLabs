import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  Home,
  Pencil,
  Printer,
  RotateCcw,
  Share2,
} from 'lucide-react';
import { BrickButton3D } from '../scene/BrickButton3D';
import { LegoBrickCard, LegoPhotoFrame } from '../components/LegoBrickCard';
import { getFrameById, isFrameCompatibleWithIdolOverlay } from '../features/frames/manifest';
import { composeFrameToBlob } from '../features/export/compositor';
import { useIdolStore } from '../features/idols/store/idolStore';
import { useSessionStore } from '../state/session';
import { id } from '../i18n';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const ResultPage: React.FC = () => {
  const navigate = useNavigate();

  const selectedFrameId = useSessionStore((s) => s.selectedFrameId);
  const photos = useSessionStore((s) => s.photos);
  const crops = useSessionStore((s) => s.crops);
  const filter = useSessionStore((s) => s.filter);
  const filterIntensity = useSessionStore((s) => s.filterIntensity);
  const filterSeed = useSessionStore((s) => s.filterSeed);
  const slotFilters = useSessionStore((s) => s.slotFilters);
  const adjustments = useSessionStore((s) => s.adjustments);
  const slotAdjustments = useSessionStore((s) => s.slotAdjustments);
  const stickers = useSessionStore((s) => s.stickers);
  const texts = useSessionStore((s) => s.texts);
  const exportBlob = useSessionStore((s) => s.exportBlob);
  const exportObjectUrl = useSessionStore((s) => s.exportObjectUrl);

  const setPhase = useSessionStore((s) => s.setPhase);
  const resetSession = useSessionStore((s) => s.resetSession);

  const slotOverlays = useIdolStore((s) => s.slotOverlays);
  const resetIdolSession = useIdolStore((s) => s.resetIdolSession);

  const frame = useMemo(() => getFrameById(selectedFrameId), [selectedFrameId]);
  const hasIdolOverlay = useMemo(
    () =>
      Boolean(frame && isFrameCompatibleWithIdolOverlay(frame)) &&
      Object.values(slotOverlays).some(Boolean),
    [frame, slotOverlays],
  );
  const [downloaded, setDownloaded] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyJpg, setBusyJpg] = useState(false);

  useEffect(() => {
    if (!frame || !exportObjectUrl || !exportBlob) {
      navigate('/frames', { replace: true });
      return;
    }
    setPhase('result');
  }, [exportBlob, exportObjectUrl, frame, navigate, setPhase]);

  if (!frame || !exportObjectUrl || !exportBlob) return null;

  const baseFileName = `blockphoto-${frame.id}-${new Date().toISOString().slice(0, 10)}`;

  const handleDownloadPng = () => {
    try {
      triggerDownload(exportBlob, `${baseFileName}.png`);
      setDownloaded(true);
      setFeedback(id.legacy.savedPng(frame.width, frame.height));
    } catch {
      setFeedback(id.legacy.downloadFailed);
    }
  };

  const handleDownloadJpg = async () => {
    setBusyJpg(true);
    try {
      const jpgBlob = await composeFrameToBlob(
        {
          frame,
          photos,
          crops,
          filter,
          filterIntensity,
          filterSeed,
          slotFilters,
          adjustments,
          slotAdjustments,
          stickers,
          texts,
          idolOverlays: hasIdolOverlay ? slotOverlays : undefined,
        },
        'image/jpeg',
        0.95,
      );
      triggerDownload(jpgBlob, `${baseFileName}.jpg`);
      setDownloaded(true);
      setFeedback(id.legacy.savedJpg(frame.width, frame.height));
    } catch {
      setFeedback(id.legacy.jpgFailed);
    } finally {
      setBusyJpg(false);
    }
  };

  const handleShare = async () => {
    try {
      const file = new File([exportBlob], `${baseFileName}.png`, { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: 'Foto blockphoto',
          text: 'Abadikan momenmu bersama blockphoto!',
          files: [file],
        });
        setFeedback(id.legacy.sharedSuccess);
      } else {
        handleDownloadPng();
        setFeedback(id.legacy.shareFallback);
      }
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') {
        setFeedback(id.legacy.shareCancelled);
      }
    }
  };

  const handleLeave = (target: '/' | '/frames') => {
    if (!downloaded) {
      const ok = window.confirm(id.legacy.leaveWithoutDownload);
      if (!ok) return;
    }
    resetSession();
    resetIdolSession();
    navigate(target);
  };

  return (
    <main className="relative z-10 mx-auto flex max-w-5xl flex-col gap-6 px-4 pb-24 pt-6 sm:px-6">
      {/* Dedicated print-only container: prints ONLY the final photostrip on 1 clean page */}
      <div className="print-photo-only hidden" aria-hidden="true">
        <img src={exportObjectUrl} alt={`Print ${frame.name}`} />
      </div>

      <LegoBrickCard color="yellow" studs={8} className="p-6 sm:p-8 print:hidden">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          {/* Final High-Resolution Result Preview inside Studded LEGO Picture Frame */}
          <div className="flex flex-col items-center lg:col-span-6">
            <LegoPhotoFrame color="red">
              <div
                className="flex items-center justify-center p-4"
                style={{
                  backgroundColor: '#FFFFFF',
                  backgroundImage:
                    'linear-gradient(45deg, #EAECEF 25%, transparent 25%), linear-gradient(-45deg, #EAECEF 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #EAECEF 75%), linear-gradient(-45deg, transparent 75%, #EAECEF 75%)',
                  backgroundSize: '20px 20px',
                  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
                }}
              >
                <img
                  src={exportObjectUrl}
                  alt={`Final composed ${frame.name}`}
                  className="max-h-[480px] w-auto rounded object-contain drop-shadow-md"
                />
              </div>
            </LegoPhotoFrame>
            <p className="mt-4 text-xs font-extrabold text-[#1A1A1A]">
              {id.legacy.localExportCaption}
            </p>
            {hasIdolOverlay && (
              <p className="mt-1 text-center text-[11px] font-bold text-[#1A1A1A]/75">
                {id.legacy.idolLocalCaption}
              </p>
            )}
          </div>

          {/* Actions Column */}
          <div className="flex flex-col gap-5 lg:col-span-6">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-lg border-2 border-[#16622E] bg-[#29994C] px-3 py-0.5 text-xs font-bold text-white">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {id.legacy.resultBadge}
            </span>
            <h1 className="mt-2 font-display text-3xl font-bold text-[#1A1A1A] sm:text-4xl">
              {id.legacy.resultTitle}
            </h1>
            <p className="mt-1 text-sm font-semibold text-[#2E2E2E]">
              {id.legacy.resultDesc}
            </p>
          </div>

          {feedback && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border-2 border-[#222222] bg-[#F4C521]/40 px-4 py-2 text-xs font-bold text-[#222222]"
            >
              {feedback}
            </div>
          )}

          <div className="flex flex-col gap-3">
            <BrickButton3D
              label={id.legacy.downloadPngHd}
              color="red"
              studsX={5}
              studsZ={2}
              size="lg"
              icon={<Download className="h-5 w-5" />}
              className="w-full"
              onClick={handleDownloadPng}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BrickButton3D
                label={busyJpg ? id.legacy.exporting : id.legacy.downloadJpg}
                color="blue"
                studsX={4}
                studsZ={2}
                size="md"
                disabled={busyJpg}
                icon={<Download className="h-4 w-4" />}
                onClick={() => void handleDownloadJpg()}
              />
              <BrickButton3D
                label={id.legacy.sharePhoto}
                color="yellow"
                studsX={4}
                studsZ={2}
                size="md"
                icon={<Share2 className="h-4 w-4" />}
                onClick={() => void handleShare()}
              />
            </div>

            <div className="mt-2 flex flex-wrap gap-2 border-t-2 border-[#222222]/15 pt-4">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#222222] bg-white px-3.5 py-2 text-xs font-bold shadow-[0_3px_0_#222222]"
              >
                <Printer className="h-4 w-4" />
                {id.legacy.printPhoto}
              </button>
              <button
                type="button"
                onClick={() => navigate('/review')}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#222222] bg-white px-3.5 py-2 text-xs font-bold shadow-[0_3px_0_#222222]"
              >
                <Pencil className="h-4 w-4" />
                {id.legacy.backToEditor}
              </button>
              <button
                type="button"
                onClick={() => handleLeave('/frames')}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#222222] bg-[#29994C] px-3.5 py-2 text-xs font-bold text-white shadow-[0_3px_0_#222222]"
              >
                <RotateCcw className="h-4 w-4" />
                {id.legacy.newSession}
              </button>
              <button
                type="button"
                onClick={() => handleLeave('/')}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#222222] bg-[#FFF9E8] px-3.5 py-2 text-xs font-bold text-[#222222] shadow-[0_3px_0_#222222]"
              >
                <Home className="h-4 w-4" />
                {id.legacy.backToHome}
              </button>
            </div>
          </div>
        </div>
        </div>
      </LegoBrickCard>
    </main>
  );
};

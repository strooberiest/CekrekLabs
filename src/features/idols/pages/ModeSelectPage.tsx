import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Camera, Sparkles } from 'lucide-react';
import { BaseplateBoard, BrickButton } from '../../../components/brick-system';
import { LegoBrickCard } from '../../../components/LegoBrickCard';
import { useIdolStore } from '../store/idolStore';
import { useSessionStore } from '../../../state/session';

export const ModeSelectPage: React.FC = () => {
  const navigate = useNavigate();
  const setMode = useIdolStore((s) => s.setMode);
  const resetIdolSession = useIdolStore((s) => s.resetIdolSession);
  const resetSession = useSessionStore((s) => s.resetSession);

  const handleClassic = () => {
    resetSession();
    resetIdolSession();
    setMode('classic');
    navigate('/frames');
  };

  const handleIdol = () => {
    resetSession();
    resetIdolSession();
    setMode('idol');
    navigate('/idols');
  };

  return (
    <BaseplateBoard maxWidth="5xl" className="gap-10">
      <div className="flex flex-wrap items-center gap-6">
        <BrickButton
          label="BACK"
          color="red"
          studCount={2}
          studRows={2}
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={() => navigate('/')}
        />
        <div>
          <p className="text-xs font-extrabold uppercase tracking-widest text-[#FFE673] drop-shadow-[0_1px_2px_rgba(4,28,52,0.45)]">
            Choose Photobox Experience
          </p>
          <h1 className="mt-0.5 text-2xl font-extrabold text-[#FFF9EB] drop-shadow-[0_2px_4px_rgba(4,28,52,0.45)] sm:text-3xl">
            How Do You Want to Snap Today?
          </h1>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-10 md:grid-cols-2">
        {/* Classic Photobox */}
        <LegoBrickCard color="yellow" studs={4} interactive className="flex flex-col justify-between gap-6 p-7 pt-10">
          <div className="flex flex-col gap-3">
            <span className="w-fit bg-[#17222C] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#FFF9EB]">
              Classic Mode
            </span>
            <h2 className="text-3xl font-extrabold text-[#17222C]">Classic Photobox</h2>
            <p className="text-sm font-semibold leading-relaxed text-[#2C3A47]">
              Pick from all 29 original frame templates, take automatic timer photos with live
              filters, customize in the editor, and download your HD transparent PNG strip.
            </p>
            <p className="mt-1 text-xs font-extrabold uppercase tracking-wider text-[#17222C]/75">
              Choose Frame → Camera → Review → Download
            </p>
          </div>
          <BrickButton
            label="START CLASSIC PHOTOBOX"
            color="red"
            studCount={4}
            studRows={2}
            size="lg"
            icon={<Camera className="h-5 w-5" />}
            className="w-full"
            onClick={handleClassic}
          />
        </LegoBrickCard>

        {/* Snap With Your Idol */}
        <LegoBrickCard color="purple" studs={4} interactive className="flex flex-col justify-between gap-6 p-7 pt-10">
          <div className="flex flex-col gap-3">
            <span className="w-fit bg-[#FFCC13] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#17222C]">
              New Virtual Booth
            </span>
            <h2 className="text-3xl font-extrabold text-[#FFF9EB]">Snap With Your Idol</h2>
            <p className="text-sm font-semibold leading-relaxed text-[#EFE6FA]">
              Choose your favorite idol group &amp; member, pair with any clean photobox frame,
              drag &amp; resize your idol live on webcam, and create a virtual photo composite!
            </p>
            <p className="mt-1 text-xs font-extrabold uppercase tracking-wider text-[#FFE673]">
              Group → Idol → Frame → Poses → Camera → Download
            </p>
          </div>
          <BrickButton
            label="SNAP WITH YOUR IDOL"
            color="green"
            studCount={4}
            studRows={2}
            size="lg"
            icon={<Sparkles className="h-5 w-5" />}
            className="w-full"
            onClick={handleIdol}
          />
        </LegoBrickCard>
      </div>
    </BaseplateBoard>
  );
};

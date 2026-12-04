import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera } from 'lucide-react';
import {
  BaseplateBoard,
  Brick,
  BrickButton,
  BrickCategoryButton,
  FrameCard,
  FrameDisplay,
} from '../components/brick-system';
import { FRAME_MANIFEST } from '../features/frames/manifest';

/**
 * Master Visual Quality Checkpoint Sample Board (/sample-board):
 * 1. Brick 2x4 Yellow
 * 2. Brick 2x4 Red
 * 3. Brick 2x4 Blue
 * 4. Small Category Brick (BrickCategoryButton)
 * 5. CTA Brick (BrickButton)
 * 6. FrameDisplay with soft elevated shadow
 * 7. FrameCard with generous spacing & zero outlines
 */
export const SampleBoardPage: React.FC = () => {
  const navigate = useNavigate();
  const [activeCat, setActiveCat] = useState<'Idol' | 'Character' | 'Polkadots'>('Idol');
  const [selectedCard, setSelectedCard] = useState(true);
  const sampleFrame = FRAME_MANIFEST[0];

  return (
    <BaseplateBoard>
      {/* Header Plate */}
      <div className="brick-plate flex flex-wrap items-center justify-between gap-6 p-6 sm:p-8">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-widest text-[#0872BE]">
            Uji Kualitas Visual · Sistem Balok Overhead 90°
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-[#17222C] sm:text-3xl">
            Papan Sampel Visual CekrekLabs
          </h1>
          <p className="mt-1.5 text-sm font-medium text-[#3B4652]">
            Stud 3 warna menyala dari dalam · volume balok tegas · tanpa garis tepi · jarak lega 40px+
          </p>
        </div>
        <BrickButton
          label="BUKA BERANDA"
          color="red"
          studCount={4}
          size="md"
          onClick={() => navigate('/')}
        />
      </div>

      {/* 1, 2, 3: Chunky 2x4 Bricks (Yellow, Red, Blue) */}
      <section className="flex flex-col gap-6">
        <div className="inline-block w-fit bg-[#FFF9EB] px-4 py-2 text-xs font-extrabold uppercase tracking-widest text-[#17222C] shadow-[0_6px_12px_rgba(4,28,52,0.2)]">
          1–3. Balok 2×4 Solid (Kuning · Merah · Biru)
        </div>
        <div className="flex flex-wrap items-center gap-8">
          <Brick color="yellow" studCount={4} studRows={2} size="lg" label="2×4 KUNING" className="w-60" />
          <Brick color="red" studCount={4} studRows={2} size="lg" label="2×4 MERAH" className="w-60" />
          <Brick color="blue" studCount={4} studRows={2} size="lg" label="2×4 BIRU" className="w-60" />
        </div>
      </section>

      {/* 4 & 5: Category Bricks + CTA Brick */}
      <section className="grid grid-cols-1 gap-10 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-6">
          <div className="inline-block w-fit bg-[#FFF9EB] px-4 py-2 text-xs font-extrabold uppercase tracking-widest text-[#17222C] shadow-[0_6px_12px_rgba(4,28,52,0.2)]">
            4. Balok Kategori Kecil
          </div>
          <div className="flex flex-wrap items-center gap-6">
            {([
              { name: 'Idol' as const, label: 'Idol', color: 'purple' as const },
              { name: 'Character' as const, label: 'Karakter', color: 'red' as const },
              { name: 'Polkadots' as const, label: 'Polkadot', color: 'orange' as const },
            ]).map((cat) => (
              <BrickCategoryButton
                key={cat.name}
                label={cat.label}
                active={activeCat === cat.name}
                color={cat.color}
                onClick={() => setActiveCat(cat.name)}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-6 lg:col-span-6">
          <div className="inline-block w-fit bg-[#FFF9EB] px-4 py-2 text-xs font-extrabold uppercase tracking-widest text-[#17222C] shadow-[0_6px_12px_rgba(4,28,52,0.2)]">
            5. Balok Tombol Interaktif
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <BrickButton
              label="MULAI FOTO"
              color="red"
              studCount={4}
              studRows={2}
              size="lg"
              icon={<Camera className="h-5 w-5" />}
              onClick={() => navigate('/frames')}
            />
          </div>
        </div>
      </section>

      {/* 6 & 7: FrameDisplay with Soft Shadow + FrameCard with Spacing */}
      {sampleFrame && (
        <section className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
          <div className="flex flex-col gap-6 lg:col-span-6">
            <div className="inline-block w-fit bg-[#FFF9EB] px-4 py-2 text-xs font-extrabold uppercase tracking-widest text-[#17222C] shadow-[0_6px_12px_rgba(4,28,52,0.2)]">
              6. Tampilan Bingkai (Dudukan Kuning)
            </div>
            <div className="max-w-[320px]">
              <FrameDisplay
                src={sampleFrame.src}
                alt={sampleFrame.name}
                mountColor="yellow"
                maxHeightClass="h-72"
              />
            </div>
          </div>

          <div className="flex flex-col gap-6 lg:col-span-6">
            <div className="inline-block w-fit bg-[#FFF9EB] px-4 py-2 text-xs font-extrabold uppercase tracking-widest text-[#17222C] shadow-[0_6px_12px_rgba(4,28,52,0.2)]">
              7. Kartu Bingkai
            </div>
            <div className="max-w-[340px]">
              <FrameCard
                frame={sampleFrame}
                selected={selectedCard}
                onSelect={() => setSelectedCard((v) => !v)}
              />
            </div>
          </div>
        </section>
      )}
    </BaseplateBoard>
  );
};

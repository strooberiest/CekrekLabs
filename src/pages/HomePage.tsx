import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Camera, ChevronLeft, ChevronRight, Layers, ShieldCheck } from 'lucide-react';
import {
  BaseplateBoard,
  BrickButton,
  FrameCard,
  FrameDisplay,
} from '../components/brick-system';
import { LegoBrickCard, type LegoBrickTone } from '../components/LegoBrickCard';
import { FRAME_MANIFEST } from '../features/frames/manifest';
import { useSessionStore } from '../state/session';
import { playBrickSnap } from '../utils/sound';
import { id } from '../i18n';

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const setPhase = useSessionStore((s) => s.setPhase);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const [heroIdx, setHeroIdx] = useState(0);

  useEffect(() => {
    setPhase('home');
  }, [setPhase]);

  const heroFrame = FRAME_MANIFEST[heroIdx % FRAME_MANIFEST.length];
  const featuredFrames = FRAME_MANIFEST.slice(0, 3);

  const cycleHero = (delta: number) => {
    playBrickSnap(soundEnabled);
    setHeroIdx((prev) => (prev + delta + FRAME_MANIFEST.length) % FRAME_MANIFEST.length);
  };

  return (
    <BaseplateBoard className="!gap-10 !pb-16 !pt-2 sm:!pt-3 lg:!gap-12">
      {/* 1. HERO SECTION — Balanced Left Large Visual Frame + Right Compact Sticky Action Card */}
      <section
        aria-labelledby="hero-heading"
        className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-10"
      >
        {/* LEFT: Prominent Elevated Yellow Chamfered Frame Preview (aligned cleanly with right card) */}
        <div className="flex flex-col items-center gap-4 lg:col-span-7">
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              playBrickSnap(soundEnabled);
              navigate(`/frames?highlight=${encodeURIComponent(heroFrame.id)}`);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                playBrickSnap(soundEnabled);
                navigate(`/frames?highlight=${encodeURIComponent(heroFrame.id)}`);
              }
            }}
            aria-label={id.home.previewFrameAria(heroFrame.name)}
            className="w-full max-w-[410px] cursor-pointer transition-transform duration-150 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB] sm:max-w-[455px]"
          >
            <FrameDisplay
              src={heroFrame.src}
              alt={heroFrame.name}
              mountColor="yellow"
              maxHeightClass="h-[385px] sm:h-[435px]"
            />
          </div>

          {/* Compact tactile frame preview switcher */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => cycleHero(-1)}
              aria-label={id.home.prevFrameAria}
              style={{ boxShadow: '2px 4px 8px rgba(5,32,56,0.28)' }}
              className="plastic-grain inline-flex h-10 w-10 items-center justify-center bg-[#FFCC13] text-[#17222C] transition-transform hover:-translate-y-0.5 active:translate-y-0.5"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span
              style={{ boxShadow: '2px 4px 8px rgba(5,32,56,0.26)' }}
              className="plastic-grain bg-[#065E91]/90 px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-[#FFF9EB]"
            >
              {heroFrame.name} · {heroIdx + 1}/{FRAME_MANIFEST.length}
            </span>
            <button
              type="button"
              onClick={() => cycleHero(1)}
              aria-label={id.home.nextFrameAria}
              style={{ boxShadow: '2px 4px 8px rgba(5,32,56,0.28)' }}
              className="plastic-grain inline-flex h-10 w-10 items-center justify-center bg-[#FFCC13] text-[#17222C] transition-transform hover:-translate-y-0.5 active:translate-y-0.5"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* RIGHT: Compact, Light, Baseplate-Harmonized Sticky Card (Headline + Clear CTA) */}
        <div className="flex flex-col items-start gap-3.5 lg:sticky lg:top-24 lg:col-span-5 lg:max-w-md">
          <span
            style={{ boxShadow: '2px 4px 8px rgba(5,32,56,0.26)' }}
            className="plastic-grain inline-flex items-center bg-[#FFCC13] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-widest text-[#17222C]"
          >
            {id.home.badge}
          </span>

          <div
            style={{
              backgroundColor: 'rgba(6, 94, 145, 0.86)',
              boxShadow:
                'inset 2px 2px 0 rgba(145, 212, 255, 0.30), inset -2px -3px 0 rgba(3, 46, 78, 0.58), 0 14px 28px rgba(4, 28, 52, 0.28)',
            }}
            className="plastic-grain w-full p-5 text-[#FFF9EB] backdrop-blur-[2px] sm:p-6"
          >
            <h1
              id="hero-heading"
              className="font-sans text-3xl font-extrabold leading-[1.08] tracking-tight text-[#FFF9EB] sm:text-4xl"
            >
              {id.home.heroTitle}
            </h1>
            <p className="mt-3 text-sm font-medium leading-relaxed text-[#E3F3FF] sm:text-[15px]">
              {id.home.heroDesc}
            </p>

            {/* Clear Primary & Secondary Brick CTAs */}
            <div className="mt-5 flex flex-wrap items-center gap-3.5">
              <BrickButton
                label={id.home.startCta}
                color="red"
                studCount={4}
                studRows={2}
                size="md"
                icon={<Camera className="h-5 w-5" />}
                onClick={() => navigate('/frames')}
              />
              <BrickButton
                label={id.home.exploreFramesCta}
                color="yellow"
                studCount={4}
                studRows={2}
                size="sm"
                icon={<Layers className="h-4 w-4" />}
                onClick={() => navigate('/frames')}
              />
            </div>

            <div className="mt-4 flex items-center gap-2 border-t border-[#FFF9EB]/15 pt-3 text-xs font-bold text-[#CBE6FA]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#63CE62]" />
              <span>{id.home.privacyNote}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. FEATURED FRAMES — Single Unified Warm Light-Yellow Rounded Container */}
      <section aria-labelledby="featured-heading">
        <div
          style={{
            backgroundColor: '#FDEFA8',
            boxShadow:
              'inset 2px 2px 0 rgba(255, 255, 255, 0.72), inset -2px -4px 0 rgba(196, 158, 42, 0.32), 0 18px 36px rgba(4, 28, 52, 0.28)',
          }}
          className="plastic-grain flex flex-col gap-7 rounded-[48px] px-6 py-8 sm:rounded-[84px] sm:px-10 sm:py-10 lg:rounded-[112px] lg:px-14 lg:py-12"
        >
          {/* Integrated Section Header + View All CTA */}
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div>
              <span className="inline-block bg-[#0872BE] px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-[#FFF9EB]">
                {id.home.featuredStepBadge}
              </span>
              <h2
                id="featured-heading"
                className="mt-2 text-2xl font-extrabold text-[#17222C] sm:text-3xl"
              >
                {id.home.featuredTitle}
              </h2>
              <p className="mt-1 text-sm font-semibold text-[#3C4956]">
                {id.home.featuredDesc(FRAME_MANIFEST.length)}
              </p>
            </div>
            <BrickButton
              label={id.home.viewAllFramesCta(FRAME_MANIFEST.length)}
              color="red"
              studCount={4}
              studRows={2}
              size="sm"
              icon={<ArrowRight className="h-4 w-4" />}
              onClick={() => navigate('/frames')}
            />
          </div>

          {/* Integrated Frame Grid inside the same visual container */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3 lg:gap-7">
            {featuredFrames.map((frame) => (
              <FrameCard
                key={frame.id}
                frame={frame}
                onSelect={() => {
                  playBrickSnap(soundEnabled);
                  navigate(`/frames?highlight=${encodeURIComponent(frame.id)}`);
                }}
              />
            ))}
          </div>
        </div>
      </section>

      {/* 3. HOW IT WORKS — Compact, Lightweight & Integrated (No heavy white panel) */}
      <section id="how-it-works" aria-labelledby="how-heading" className="scroll-mt-24">
        <div
          style={{
            backgroundColor: 'rgba(6, 94, 145, 0.68)',
            boxShadow:
              'inset 2px 2px 0 rgba(145, 212, 255, 0.24), inset -2px -3px 0 rgba(3, 46, 78, 0.52), 0 12px 24px rgba(4, 28, 52, 0.24)',
          }}
          className="plastic-grain px-6 py-6 text-[#FFF9EB] backdrop-blur-[2px] sm:px-8 sm:py-7"
        >
          <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#FFE673]">
                {id.home.howStepEyebrow}
              </p>
              <h2
                id="how-heading"
                className="mt-0.5 text-xl font-extrabold text-[#FFF9EB] sm:text-2xl"
              >
                {id.home.howTitle}
              </h2>
            </div>
            <BrickButton
              label={id.home.pickFrameCta}
              color="red"
              studCount={3}
              studRows={1}
              size="xs"
              icon={<ArrowRight className="h-3.5 w-3.5" />}
              onClick={() => navigate('/frames')}
            />
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {[
              {
                num: id.home.steps[0].num,
                tone: 'yellow' as LegoBrickTone,
                title: id.home.steps[0].title,
                desc: id.home.steps[0].desc(FRAME_MANIFEST.length),
              },
              {
                num: id.home.steps[1].num,
                tone: 'red' as LegoBrickTone,
                title: id.home.steps[1].title,
                desc: id.home.steps[1].desc,
              },
              {
                num: id.home.steps[2].num,
                tone: 'green' as LegoBrickTone,
                title: id.home.steps[2].title,
                desc: id.home.steps[2].desc,
              },
            ].map((step) => {
              const isLight = step.tone === 'yellow';
              return (
                <LegoBrickCard
                  key={step.num}
                  color={step.tone}
                  studs={4}
                  className="flex flex-col gap-2 p-4 pt-8"
                >
                  <span
                    className={`w-fit px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${
                      isLight ? 'bg-[#17222C] text-[#FFF9EB]' : 'bg-[#FFF9EB] text-[#17222C]'
                    }`}
                  >
                    {id.home.stepLabel(step.num)}
                  </span>
                  <h3 className="text-base font-extrabold sm:text-lg">{step.title}</h3>
                  <p
                    className={`text-xs font-medium leading-relaxed sm:text-sm ${
                      isLight ? 'text-[#2C3A47]' : 'text-[#FFF9EB]/90'
                    }`}
                  >
                    {step.desc}
                  </p>
                </LegoBrickCard>
              );
            })}
          </div>
        </div>
      </section>

      {/* Subtle centered copyright footer (homepage only; never intrudes on booth/editor) */}
      <footer
        aria-label="Hak cipta CekrekLabs"
        className="pt-2 text-center text-xs font-medium tracking-wide text-[#E6F4FF]/85"
      >
        <p data-testid="homepage-copyright">{id.meta.copyright()}</p>
      </footer>
    </BaseplateBoard>
  );
};

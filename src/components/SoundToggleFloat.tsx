import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { BrickStud, getBrickColorSpec } from './brick-system';
import { useSessionStore } from '../state/session';
import { playBrickSnap } from '../utils/sound';
import { id } from '../i18n';

/**
 * Compact floating physical LEGO speaker brick in the bottom-right corner
 * so sound settings stay accessible on every page after moving Sound off the navbar.
 */
export const SoundToggleFloat: React.FC = () => {
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const toggleSound = useSessionStore((s) => s.toggleSound);

  const p = getBrickColorSpec(soundEnabled ? 'green' : 'orange', soundEnabled ? 'vivid' : 'muted');

  return (
    <button
      type="button"
      onClick={() => {
        toggleSound();
        if (!soundEnabled) playBrickSnap(true);
      }}
      aria-pressed={soundEnabled}
      aria-label={soundEnabled ? id.common.muteSoundAria : id.common.enableSoundAria}
      title={soundEnabled ? id.common.soundOn : id.common.soundOff}
      style={{
        backgroundColor: p.main,
        color: p.text,
        boxShadow: `inset 2px 2px 0 ${p.rimLight}, inset -2px -3px 0 ${p.rimDark}, 0 8px 18px rgba(4,28,52,0.34)`,
      }}
      className="plastic-grain fixed bottom-5 right-5 z-30 inline-flex h-12 items-center gap-2 px-3.5 text-xs font-extrabold uppercase tracking-wider transition-all duration-[220ms] ease-out hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EB] print:hidden"
    >
      <BrickStud
        baseColor={p.main}
        highlightColor={p.highlight}
        shadowColor={p.shadow}
        size={16}
        elevation="low"
      />
      {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
      <span className="hidden sm:inline">
        {soundEnabled ? id.common.soundOn : id.common.soundOff}
      </span>
    </button>
  );
};

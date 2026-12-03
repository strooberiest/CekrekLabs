import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Search, Users } from 'lucide-react';
import {
  BaseplateBoard,
  BrickButton,
  BrickStud,
  getBrickColorSpec,
  type BrickTone,
} from '../../../components/brick-system';
import { useIdolManifest } from '../hooks/useIdolManifest';
import { useIdolStore } from '../store/idolStore';
import { IdolEmptyState } from '../components/IdolEmptyState';
import { playBrickSnap } from '../../../utils/sound';
import { useSessionStore } from '../../../state/session';

const GROUP_TONE_CYCLE: BrickTone[] = ['purple', 'red', 'yellow', 'green', 'orange', 'blue'];

export const ChooseGroupPage: React.FC = () => {
  const navigate = useNavigate();
  const { manifest, loaded, loading } = useIdolManifest();
  const setMode = useIdolStore((s) => s.setMode);
  const selectGroup = useIdolStore((s) => s.selectGroup);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);

  const [search, setSearch] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    setMode('idol');
  }, [setMode]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return manifest.groups;
    return manifest.groups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        g.members.some((m) => m.name.toLowerCase().includes(q)),
    );
  }, [manifest.groups, search]);

  return (
    <BaseplateBoard className="gap-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex flex-wrap items-center gap-6">
          <BrickButton
            label="BACK"
            color="red"
            studCount={2}
            studRows={2}
            size="sm"
            icon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => navigate('/mode')}
          />
          <div>
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#FFE673] drop-shadow-[0_1px_2px_rgba(4,28,52,0.45)]">
              Snap With Your Idol · Step 1 of 4
            </p>
            <h1 className="mt-0.5 text-2xl font-extrabold text-[#FFF9EB] drop-shadow-[0_2px_4px_rgba(4,28,52,0.45)] sm:text-3xl">
              Choose Idol Group
            </h1>
          </div>
        </div>

        {manifest.groups.length > 0 && (
          <label
            style={{
              backgroundColor: '#055B8C',
              boxShadow: 'inset 2px 2px 4px rgba(3,35,58,0.45), 0 6px 14px rgba(4,28,52,0.24)',
            }}
            className="plastic-grain relative flex w-full items-center sm:w-72"
          >
            <Search className="pointer-events-none absolute left-4 h-4 w-4 text-[#B9DCF4]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search group or idol..."
              aria-label="Search idol group"
              className="w-full border-0 bg-transparent py-3.5 pl-11 pr-4 text-sm font-bold text-[#FFF9EB] placeholder:text-[#A8D1EC] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
            />
          </label>
        )}
      </div>

      {loading && !loaded ? (
        <div className="py-12 text-center text-sm font-bold text-[#FFF9EB]">
          Loading idol groups...
        </div>
      ) : manifest.groups.length === 0 ? (
        <IdolEmptyState />
      ) : filteredGroups.length === 0 ? (
        <div
          style={{ backgroundColor: '#066296', boxShadow: '0 14px 28px rgba(4,28,52,0.32)' }}
          className="plastic-grain flex flex-col items-center gap-4 p-10 text-center text-[#FFF9EB]"
        >
          <p className="text-lg font-extrabold">No idol groups match &ldquo;{search}&rdquo;.</p>
          <BrickButton
            label="SHOW ALL GROUPS"
            color="yellow"
            studCount={4}
            size="sm"
            onClick={() => setSearch('')}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {filteredGroups.map((group, idx) => {
            const tone = GROUP_TONE_CYCLE[idx % GROUP_TONE_CYCLE.length];
            const isHovered = hoveredId === group.id;
            const palette = getBrickColorSpec(tone, isHovered ? 'vivid' : 'muted');

            return (
              <div
                key={group.id}
                onMouseEnter={() => setHoveredId(group.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  backgroundColor: palette.main,
                  color: palette.text,
                  boxShadow: `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, 0 14px 28px rgba(4,28,52,0.32)`,
                }}
                className="plastic-grain relative flex flex-col gap-4 p-5 pt-9 transition-all duration-[220ms] ease-out hover:-translate-y-1"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-5 right-5 top-1.5 flex items-center justify-between"
                >
                  {[0, 1, 2, 3].map((i) => (
                    <BrickStud
                      key={i}
                      baseColor={palette.main}
                      highlightColor={palette.highlight}
                      shadowColor={palette.shadow}
                      size={24}
                      elevation={isHovered ? 'high' : 'medium'}
                    />
                  ))}
                </div>

                <div className="flex h-56 w-full items-center justify-center bg-[#EFE8D8] p-4 shadow-[inset_0_2px_6px_rgba(4,28,52,0.16)]">
                  <img
                    src={group.thumbnail}
                    alt={group.name}
                    className="h-full w-auto object-contain drop-shadow-[0_8px_14px_rgba(4,28,52,0.24)]"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-extrabold">{group.name}</h2>
                    <p className="inline-flex items-center gap-1.5 text-xs font-bold opacity-85">
                      <Users className="h-3.5 w-3.5" />
                      <span>
                        {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
                      </span>
                    </p>
                  </div>
                </div>

                <BrickButton
                  label="SELECT GROUP"
                  color="yellow"
                  studCount={4}
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    playBrickSnap(soundEnabled);
                    selectGroup(group.id);
                    navigate(`/idols/${encodeURIComponent(group.id)}`);
                  }}
                />
              </div>
            );
          })}
        </div>
      )}
    </BaseplateBoard>
  );
};

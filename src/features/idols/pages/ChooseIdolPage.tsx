import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Heart, Search } from 'lucide-react';
import {
  BaseplateBoard,
  BrickButton,
  BrickStud,
  getBrickColorSpec,
  type BrickTone,
} from '../../../components/brick-system';
import { useIdolManifest } from '../hooks/useIdolManifest';
import { findGroupById } from '../services/idolManifest';
import { useIdolStore } from '../store/idolStore';
import { IdolEmptyState } from '../components/IdolEmptyState';
import { useSessionStore } from '../../../state/session';
import { playBrickSnap } from '../../../utils/sound';

const MEMBER_TONES: BrickTone[] = ['purple', 'red', 'yellow', 'green', 'orange', 'blue'];

export const ChooseIdolPage: React.FC = () => {
  const { groupId } = useParams<{ groupId: string }>();
  const navigate = useNavigate();
  const { manifest, loaded, loading } = useIdolManifest();

  const selectIdol = useIdolStore((s) => s.selectIdol);
  const favoriteIdolKeys = useIdolStore((s) => s.favoriteIdolKeys);
  const toggleFavoriteIdol = useIdolStore((s) => s.toggleFavoriteIdol);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);

  const [search, setSearch] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const group = useMemo(() => findGroupById(manifest, groupId ?? null), [manifest, groupId]);

  const filteredMembers = useMemo(() => {
    if (!group) return [];
    const q = search.trim().toLowerCase();
    if (!q) return group.members;
    return group.members.filter((m) => m.name.toLowerCase().includes(q));
  }, [group, search]);

  return (
    <BaseplateBoard className="gap-10">
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex flex-wrap items-center gap-6">
          <BrickButton
            label="GROUPS"
            color="red"
            studCount={3}
            studRows={2}
            size="sm"
            icon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => navigate('/idols')}
          />
          <div>
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#FFE673] drop-shadow-[0_1px_2px_rgba(4,28,52,0.45)]">
              Snap With Your Idol · Step 2 of 4 · {group?.name ?? 'Group'}
            </p>
            <h1 className="mt-0.5 text-2xl font-extrabold text-[#FFF9EB] drop-shadow-[0_2px_4px_rgba(4,28,52,0.45)] sm:text-3xl">
              Choose {group?.name ?? 'Your'} Idol
            </h1>
          </div>
        </div>

        {group && group.members.length > 0 && (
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
              placeholder="Search idol name..."
              aria-label="Search idol name"
              className="w-full border-0 bg-transparent py-3.5 pl-11 pr-4 text-sm font-bold text-[#FFF9EB] placeholder:text-[#A8D1EC] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
            />
          </label>
        )}
      </div>

      {loading && !loaded ? (
        <div className="py-12 text-center text-sm font-bold text-[#FFF9EB]">
          Loading idol members...
        </div>
      ) : !group ? (
        <IdolEmptyState />
      ) : (
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {filteredMembers.map((member, idx) => {
            const tone = MEMBER_TONES[idx % MEMBER_TONES.length];
            const isHovered = hoveredId === member.id;
            const isFav = favoriteIdolKeys.includes(`${group.id}:${member.id}`);
            const palette = getBrickColorSpec(tone, isHovered ? 'vivid' : 'muted');

            return (
              <div
                key={member.id}
                onMouseEnter={() => setHoveredId(member.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  backgroundColor: palette.main,
                  color: palette.text,
                  boxShadow: `inset 2px 2px 0 ${palette.rimLight}, inset -2px -3px 0 ${palette.rimDark}, 0 14px 28px rgba(4,28,52,0.34)`,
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

                {/* Favorite Mini Brick */}
                <button
                  type="button"
                  onClick={() => {
                    playBrickSnap(soundEnabled);
                    toggleFavoriteIdol(group.id, member.id);
                  }}
                  aria-label={isFav ? `Remove ${member.name} from favorites` : `Save ${member.name} to favorites`}
                  aria-pressed={isFav}
                  style={{
                    backgroundColor: isFav ? '#E52420' : '#C25B58',
                    boxShadow: '2px 3px 6px rgba(4,28,52,0.28)',
                  }}
                  className="absolute right-5 top-10 z-20 inline-flex h-10 w-10 items-center justify-center transition-all duration-[220ms] hover:-translate-y-0.5"
                >
                  <Heart className={`h-4 w-4 ${isFav ? 'fill-[#FFF9EB] text-[#FFF9EB]' : 'text-[#FFF9EB]'}`} />
                </button>

                {/* Transparent Idol PNG with natural shadow & object-contain */}
                <div className="flex h-64 w-full items-center justify-center bg-[#EFE8D8] p-4 shadow-[inset_0_2px_6px_rgba(4,28,52,0.16)]">
                  <img
                    src={member.poses[0]?.src ?? member.thumbnail}
                    alt={`${member.name} (${group.name})`}
                    className="h-full w-auto object-contain drop-shadow-[0_10px_16px_rgba(4,28,52,0.28)]"
                  />
                </div>

                <div>
                  <h2 className="text-xl font-extrabold">{member.name}</h2>
                  <p className="text-xs font-bold opacity-85">
                    {group.name} · {member.poses.length}{' '}
                    {member.poses.length === 1 ? 'pose' : 'poses'} available
                  </p>
                </div>

                <BrickButton
                  label={`SELECT ${member.name.toUpperCase()}`}
                  color="green"
                  studCount={4}
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    playBrickSnap(soundEnabled);
                    selectIdol(group.id, member.id);
                    navigate('/frames?mode=idol');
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

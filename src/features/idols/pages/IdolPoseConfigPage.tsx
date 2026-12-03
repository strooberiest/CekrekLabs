import React, { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Camera } from 'lucide-react';
import {
  BaseplateBoard,
  BrickButton,
  BrickCategoryButton,
  type BrickTone,
} from '../../../components/brick-system';
import { useIdolManifest } from '../hooks/useIdolManifest';
import { findMemberByIds } from '../services/idolManifest';
import { useIdolStore } from '../store/idolStore';
import { useSessionStore } from '../../../state/session';
import { getFrameById } from '../../frames/manifest';
import type { IdolPoseMode } from '../types/idol';

const MODE_OPTIONS: { id: IdolPoseMode; label: string; color: BrickTone; desc: string }[] = [
  { id: 'same', label: 'Same Pose', color: 'yellow', desc: 'Use one favorite pose for every photo slot.' },
  { id: 'sequential', label: 'Sequential', color: 'blue', desc: 'Cycle through poses in order across slots.' },
  { id: 'random', label: 'Random Poses', color: 'orange', desc: 'Automatically pick a random pose per slot.' },
  { id: 'custom', label: 'Custom Poses', color: 'purple', desc: 'Choose a specific pose for each slot below.' },
];

export const IdolPoseConfigPage: React.FC = () => {
  const navigate = useNavigate();
  const { manifest, loaded } = useIdolManifest();

  const selectedGroupId = useIdolStore((s) => s.selectedGroupId);
  const selectedIdolId = useIdolStore((s) => s.selectedIdolId);
  const poseMode = useIdolStore((s) => s.poseMode);
  const samePoseId = useIdolStore((s) => s.samePoseId);
  const slotOverlays = useIdolStore((s) => s.slotOverlays);

  const setPoseMode = useIdolStore((s) => s.setPoseMode);
  const setSamePoseId = useIdolStore((s) => s.setSamePoseId);
  const setSlotPose = useIdolStore((s) => s.setSlotPose);
  const initializeSlotsForFrame = useIdolStore((s) => s.initializeSlotsForFrame);

  const selectedFrameId = useSessionStore((s) => s.selectedFrameId);
  const frame = useMemo(() => getFrameById(selectedFrameId), [selectedFrameId]);
  const member = useMemo(
    () => findMemberByIds(manifest, selectedGroupId, selectedIdolId),
    [manifest, selectedGroupId, selectedIdolId],
  );

  // Route guard
  useEffect(() => {
    if (!loaded) return;
    if (!member) {
      navigate('/idols', { replace: true });
      return;
    }
    if (!frame) {
      navigate('/frames?mode=idol', { replace: true });
      return;
    }
    if (Object.keys(slotOverlays).length !== frame.slots.length) {
      initializeSlotsForFrame(member, frame.slots.length);
    }
  }, [loaded, member, frame, navigate, slotOverlays, initializeSlotsForFrame]);

  if (!member || !frame) return null;

  return (
    <BaseplateBoard className="gap-10">
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex flex-wrap items-center gap-6">
          <BrickButton
            label="FRAMES"
            color="red"
            studCount={3}
            studRows={2}
            size="sm"
            icon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => navigate('/frames?mode=idol')}
          />
          <div>
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#FFE673] drop-shadow-[0_1px_2px_rgba(4,28,52,0.45)]">
              Snap With Your Idol · Step 4 of 4 · {member.name} ({member.groupName})
            </p>
            <h1 className="mt-0.5 text-2xl font-extrabold text-[#FFF9EB] drop-shadow-[0_2px_4px_rgba(4,28,52,0.45)] sm:text-3xl">
              Configure {frame.slots.length} Idol Poses
            </h1>
          </div>
        </div>

        <BrickButton
          label="START CAMERA BOOTH"
          color="green"
          studCount={4}
          studRows={2}
          size="md"
          icon={<Camera className="h-5 w-5" />}
          onClick={() => navigate('/booth')}
        />
      </div>

      {/* Pose Mode Brick Selector */}
      <section className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-6">
          {MODE_OPTIONS.map((opt) => (
            <BrickCategoryButton
              key={opt.id}
              label={opt.label}
              color={opt.color}
              active={poseMode === opt.id}
              onClick={() => setPoseMode(opt.id, member, frame.slots.length)}
            />
          ))}
        </div>
        <p className="text-sm font-semibold text-[#CBE6FA]">
          {MODE_OPTIONS.find((m) => m.id === poseMode)?.desc}
          {member.poses.length < frame.slots.length &&
            ` (${member.poses.length} pose(s) automatically reused across ${frame.slots.length} slots.)`}
        </p>
      </section>

      {/* Same Pose Picker when Same Pose mode is active */}
      {poseMode === 'same' && (
        <section
          style={{ backgroundColor: '#066296', boxShadow: '0 14px 28px rgba(4,28,52,0.34)' }}
          className="plastic-grain flex flex-col gap-4 p-6 text-[#FFF9EB]"
        >
          <h2 className="text-sm font-extrabold uppercase tracking-widest text-[#FFE673]">
            Pick Pose for All {frame.slots.length} Slots
          </h2>
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            {member.poses.map((pose) => {
              const active = (samePoseId ?? member.poses[0]?.id) === pose.id;
              return (
                <button
                  key={pose.id}
                  type="button"
                  onClick={() => setSamePoseId(pose.id, member, frame.slots.length)}
                  style={{
                    backgroundColor: active ? '#FFCC13' : '#055B8C',
                    color: active ? '#17222C' : '#FFF9EB',
                    boxShadow: '0 8px 16px rgba(4,28,52,0.28)',
                  }}
                  className="plastic-grain flex cursor-pointer flex-col items-center gap-2 border-0 p-3 transition-all duration-[220ms] hover:-translate-y-1"
                >
                  <div className="flex h-36 w-full items-center justify-center bg-[#EFE8D8] p-2">
                    <img src={pose.src} alt={pose.name} className="h-full w-auto object-contain" />
                  </div>
                  <span className="text-xs font-extrabold uppercase">{pose.name}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Dynamic Per-Slot Pose Preview & Custom Override Cards */}
      <section className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
        {frame.slots.map((_, slotIdx) => {
          const overlay = slotOverlays[slotIdx];
          return (
            <div
              key={slotIdx}
              style={{
                backgroundColor: '#066296',
                boxShadow:
                  'inset 2px 2px 0 rgba(135,206,255,0.28), inset -2px -3px 0 rgba(3,48,82,0.6), 0 12px 24px rgba(4,28,52,0.32)',
              }}
              className="plastic-grain flex flex-col gap-3 p-4 text-[#FFF9EB]"
            >
              <div className="flex items-center justify-between">
                <span className="bg-[#FFCC13] px-2.5 py-0.5 text-xs font-extrabold uppercase text-[#17222C]">
                  Photo #{slotIdx + 1}
                </span>
                <span className="text-xs font-bold text-[#CBE6FA]">
                  {overlay?.poseName ?? 'Pose'}
                </span>
              </div>

              <div className="flex h-44 w-full items-center justify-center bg-[#EFE8D8] p-3">
                {overlay && (
                  <img
                    src={overlay.poseSrc}
                    alt={`${member.name} ${overlay.poseName}`}
                    className="h-full w-auto object-contain drop-shadow-[0_6px_10px_rgba(4,28,52,0.22)]"
                  />
                )}
              </div>

              {/* Per-slot pose selector */}
              {member.poses.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  {member.poses.map((pose) => {
                    const isCurrent = overlay?.poseId === pose.id;
                    return (
                      <button
                        key={pose.id}
                        type="button"
                        onClick={() => setSlotPose(slotIdx, member, pose)}
                        style={{
                          backgroundColor: isCurrent ? '#219B20' : '#055B8C',
                          color: '#FFF9EB',
                        }}
                        className="cursor-pointer border-0 px-2.5 py-1 text-[11px] font-extrabold transition-colors duration-150"
                      >
                        {pose.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </section>

      <div className="flex justify-end">
        <BrickButton
          label="OPEN CAMERA BOOTH"
          color="green"
          studCount={4}
          studRows={2}
          size="lg"
          icon={<Camera className="h-5 w-5" />}
          onClick={() => navigate('/booth')}
        />
      </div>
    </BaseplateBoard>
  );
};

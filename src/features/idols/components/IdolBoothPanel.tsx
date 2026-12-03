import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FlipHorizontal,
  Info,
  MoveLeft,
  MoveRight,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { BrickButton, BrickCategoryButton } from '../../../components/brick-system';
import {
  IDOL_OPACITY_MAX,
  IDOL_OPACITY_MIN,
  IDOL_POS_MAX,
  IDOL_POS_MIN,
  IDOL_ROTATION_MAX,
  IDOL_ROTATION_MIN,
  IDOL_SCALE_MAX,
  IDOL_SCALE_MIN,
} from '../utils/poseAssignment';
import { findMemberByIds } from '../services/idolManifest';
import { useIdolStore } from '../store/idolStore';
import type { IdolPoseMode, IdolSlotOverlay } from '../types/idol';
import { id } from '../../../i18n';

interface IdolBoothPanelProps {
  slotCount: number;
  activeSlotIdx: number;
  frameSupportsIdol: boolean;
  frameName?: string;
  disabled?: boolean;
  mobileCollapsible?: boolean;
  /** Render as a compact floating overlay panel inside the live camera */
  floating?: boolean;
  onIdolActivated?: () => void;
  onClose?: () => void;
}

const POSE_MODE_OPTIONS: { id: IdolPoseMode; label: string }[] = [
  { id: 'same', label: id.idol.poseModeSame },
  { id: 'sequential', label: id.idol.poseModeSequential },
  { id: 'random', label: id.idol.poseModeRandom },
];

export const IdolBoothPanel: React.FC<IdolBoothPanelProps> = ({
  slotCount,
  activeSlotIdx,
  frameSupportsIdol,
  frameName,
  disabled = false,
  mobileCollapsible = true,
  floating = false,
  onIdolActivated,
  onClose,
}) => {
  const manifest = useIdolStore((s) => s.manifest);
  const manifestLoaded = useIdolStore((s) => s.manifestLoaded);
  const selectedGroupId = useIdolStore((s) => s.selectedGroupId);
  const selectedIdolId = useIdolStore((s) => s.selectedIdolId);
  const poseMode = useIdolStore((s) => s.poseMode);
  const slotOverlays = useIdolStore((s) => s.slotOverlays);

  const selectMemberAndInit = useIdolStore((s) => s.selectMemberAndInit);
  const setSlotMember = useIdolStore((s) => s.setSlotMember);
  const clearIdol = useIdolStore((s) => s.clearIdol);
  const setPoseMode = useIdolStore((s) => s.setPoseMode);
  const setSlotPose = useIdolStore((s) => s.setSlotPose);
  const setSlotEnabled = useIdolStore((s) => s.setSlotEnabled);
  const updateSlotOverlay = useIdolStore((s) => s.updateSlotOverlay);
  const applySlotToAll = useIdolStore((s) => s.applySlotToAll);
  const resetSlotOverlay = useIdolStore((s) => s.resetSlotOverlay);
  const removeSlotOverlay = useIdolStore((s) => s.removeSlotOverlay);
  const restoreSlotOverlay = useIdolStore((s) => s.restoreSlotOverlay);

  const [searchQuery, setSearchQuery] = useState('');
  const [groupDropdownId, setGroupDropdownId] = useState<string>('');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [applyNotice, setApplyNotice] = useState<string | null>(null);

  const activeOverlay: IdolSlotOverlay | null = slotOverlays[activeSlotIdx] ?? null;

  const hasAnyConfiguredSlot = useMemo(
    () => Object.values(slotOverlays).some((v) => v !== null && v !== undefined),
    [slotOverlays],
  );

  // Resolve member for THIS slot first, falling back to global selected member for restore actions
  const slotMember = useMemo(() => {
    if (activeOverlay) {
      const fromSlot = findMemberByIds(manifest, activeOverlay.groupId, activeOverlay.idolId);
      if (fromSlot) return fromSlot;
    }
    return undefined;
  }, [activeOverlay, manifest]);

  const fallbackMember = useMemo(() => {
    if (slotMember) return slotMember;
    return findMemberByIds(manifest, selectedGroupId, selectedIdolId);
  }, [manifest, selectedGroupId, selectedIdolId, slotMember]);

  // Keep group dropdown synced when switching between slots that use different groups
  useEffect(() => {
    if (activeOverlay?.groupId) {
      setGroupDropdownId(activeOverlay.groupId);
    }
  }, [activeOverlay?.groupId, activeSlotIdx]);

  useEffect(() => {
    if (!applyNotice) return;
    const t = window.setTimeout(() => setApplyNotice(null), 2600);
    return () => window.clearTimeout(t);
  }, [applyNotice]);

  const activeGroupId =
    groupDropdownId || activeOverlay?.groupId || selectedGroupId || '';

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return manifest.groups;
    return manifest.groups
      .map((g) => {
        const groupMatches = g.name.toLowerCase().includes(q);
        const matchingMembers = groupMatches
          ? g.members
          : g.members.filter(
              (m) =>
                m.name.toLowerCase().includes(q) ||
                m.tags.some((t) => t.toLowerCase().includes(q)),
            );
        return { ...g, members: matchingMembers };
      })
      .filter((g) => g.members.length > 0);
  }, [manifest.groups, searchQuery]);

  const currentGroup = useMemo(() => {
    if (filteredGroups.length === 0) return undefined;
    return (
      filteredGroups.find((g) => g.id === activeGroupId) ??
      (searchQuery.trim() ? filteredGroups[0] : undefined)
    );
  }, [activeGroupId, filteredGroups, searchQuery]);

  const membersForGroup = useMemo(() => {
    if (currentGroup) return currentGroup.members;
    if (searchQuery.trim()) {
      return filteredGroups.flatMap((g) => g.members);
    }
    return [];
  }, [currentGroup, filteredGroups, searchQuery]);

  const zoomPercent = activeOverlay ? Math.round(activeOverlay.scale * 100) : 100;
  const posXPercent = activeOverlay ? Math.round(activeOverlay.x * 100) : 74;
  const posYPercent = activeOverlay ? Math.round(activeOverlay.y * 100) : 58;
  const rotationDeg = activeOverlay ? Math.round(activeOverlay.rotation ?? 0) : 0;
  const opacityPercent = activeOverlay ? Math.round((activeOverlay.opacity ?? 1) * 100) : 100;
  const isSlotEnabled = activeOverlay ? activeOverlay.enabled !== false : false;

  const setZoomPercent = (pct: number) => {
    if (!activeOverlay) return;
    const clamped = Math.min(IDOL_SCALE_MAX * 100, Math.max(IDOL_SCALE_MIN * 100, pct));
    updateSlotOverlay(activeSlotIdx, { scale: Number((clamped / 100).toFixed(2)) });
  };

  const setPosXPercent = (pct: number) => {
    if (!activeOverlay) return;
    const clamped = Math.min(IDOL_POS_MAX * 100, Math.max(IDOL_POS_MIN * 100, pct));
    updateSlotOverlay(activeSlotIdx, { x: Number((clamped / 100).toFixed(3)) });
  };

  const setPosYPercent = (pct: number) => {
    if (!activeOverlay) return;
    const clamped = Math.min(IDOL_POS_MAX * 100, Math.max(IDOL_POS_MIN * 100, pct));
    updateSlotOverlay(activeSlotIdx, { y: Number((clamped / 100).toFixed(3)) });
  };

  const setRotationValue = (deg: number) => {
    if (!activeOverlay) return;
    const clamped = Math.min(IDOL_ROTATION_MAX, Math.max(IDOL_ROTATION_MIN, deg));
    updateSlotOverlay(activeSlotIdx, { rotation: Math.round(clamped) });
  };

  const setOpacityPercent = (pct: number) => {
    if (!activeOverlay) return;
    const clamped = Math.min(IDOL_OPACITY_MAX * 100, Math.max(IDOL_OPACITY_MIN * 100, pct));
    updateSlotOverlay(activeSlotIdx, { opacity: Number((clamped / 100).toFixed(2)) });
  };

  const handleChooseMember = (memId: string) => {
    if (!memId) {
      removeSlotOverlay(activeSlotIdx);
      return;
    }
    const mem = membersForGroup.find((m) => m.id === memId);
    if (!mem) return;
    if (!hasAnyConfiguredSlot) {
      selectMemberAndInit(mem, slotCount);
    } else {
      setSlotMember(activeSlotIdx, mem);
    }
    onIdolActivated?.();
  };

  const panelContent = (
    <div className="flex flex-col gap-3">
      {/* Frame Compatibility Guard */}
      {!frameSupportsIdol ? (
        <div className="flex items-start gap-2.5 bg-[#054E78] p-3 text-xs font-bold text-[#FFE673]">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-extrabold uppercase tracking-wide text-[#FFF9EB]">
              {id.idol.builtInTitle}
            </p>
            <p className="mt-1 font-semibold leading-relaxed text-[#CBE6FA]">
              {id.idol.builtInDesc(frameName)}
            </p>
          </div>
        </div>
      ) : manifestLoaded && manifest.groups.length === 0 ? (
        <div className="flex flex-col gap-2 bg-[#054E78] p-3 text-xs text-[#CBE6FA]">
          <p className="font-extrabold text-[#FFF9EB]">{id.idol.emptyTitle}</p>
          <p className="font-semibold leading-relaxed">
            {id.idol.emptyDesc}
            <code className="bg-[#033A5C] px-1 py-0.5 text-[#FFE673]">assets/raw-idols/</code>.
          </p>
        </div>
      ) : (
        <>
          {/* Current Editing Slot Context Banner */}
          <div className="flex items-center justify-between gap-2 bg-[#054E78] px-2.5 py-1.5 text-[11px] font-extrabold">
            <span className="text-[#FFE673]">
              {id.idol.editingSlotHeader(activeSlotIdx + 1, slotCount)}
            </span>
            <span className="text-[10px] font-semibold text-[#CBE6FA]">
              {id.idol.slotOnlyHint(activeSlotIdx + 1)}
            </span>
          </div>

          {/* Search Idol */}
          <label
            style={{
              backgroundColor: '#054E78',
              boxShadow: 'inset 2px 2px 4px rgba(3,35,58,0.45)',
            }}
            className="relative flex items-center"
          >
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#B9DCF4]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={id.idol.searchPlaceholder}
              aria-label={id.idol.searchAria}
              disabled={disabled}
              className="w-full border-0 bg-transparent py-1.5 pl-8 pr-3 text-xs font-bold text-[#FFF9EB] placeholder:text-[#A8D1EC] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
            />
          </label>

          {/* Choose Group + Choose Member compact brick selectors */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <label className="flex flex-col gap-1 text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673]">
              <span>{id.idol.chooseGroup}</span>
              <select
                aria-label={id.idol.chooseGroup}
                value={currentGroup?.id ?? ''}
                disabled={disabled}
                onChange={(e) => {
                  const gid = e.target.value;
                  setGroupDropdownId(gid);
                  const grp = manifest.groups.find((g) => g.id === gid);
                  if (grp && grp.members.length === 1) {
                    if (!hasAnyConfiguredSlot) {
                      selectMemberAndInit(grp.members[0], slotCount);
                    } else {
                      setSlotMember(activeSlotIdx, grp.members[0]);
                    }
                    onIdolActivated?.();
                  }
                }}
                className="border-0 bg-[#054E78] px-2.5 py-2 text-xs font-extrabold text-[#FFF9EB] shadow-[inset_2px_2px_0_rgba(3,35,58,0.45)] focus:outline-none focus:ring-2 focus:ring-[#FFCC13]"
              >
                <option value="">{id.idol.selectGroupOption}</option>
                {filteredGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.members.length})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673]">
              <span>{id.idol.chooseMember}</span>
              <select
                aria-label={id.idol.chooseMember}
                value={slotMember?.id ?? ''}
                disabled={disabled || membersForGroup.length === 0}
                onChange={(e) => handleChooseMember(e.target.value)}
                className="border-0 bg-[#054E78] px-2.5 py-2 text-xs font-extrabold text-[#FFF9EB] shadow-[inset_2px_2px_0_rgba(3,35,58,0.45)] focus:outline-none focus:ring-2 focus:ring-[#FFCC13] disabled:opacity-50"
              >
                <option value="">
                  {membersForGroup.length === 0
                    ? id.idol.pickGroupFirstOption
                    : id.idol.selectMemberOption}
                </option>
                {membersForGroup.map((m) => (
                  <option key={`${m.groupId}:${m.id}`} value={m.id}>
                    {m.name} ({id.idol.posesCount(m.poses.length)})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Per-Slot Controls when this slot has an Idol Overlay */}
          {slotMember && activeOverlay ? (
            <>
              {/* Pose Thumbnail Strip for THIS slot */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673]">
                  <span>{id.idol.choosePose(slotMember.name)}</span>
                  <span className="text-[#CBE6FA]">{id.idol.slotBadge(activeSlotIdx + 1)}</span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {slotMember.poses.map((pose) => {
                    const isPoseActive = activeOverlay.poseId === pose.id;
                    return (
                      <button
                        key={pose.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          setSlotPose(activeSlotIdx, slotMember, pose);
                          onIdolActivated?.();
                        }}
                        className={`flex flex-col items-center p-1 transition-all ${
                          isPoseActive
                            ? 'bg-[#FFCC13] text-[#17222C] shadow-[0_4px_8px_rgba(4,28,52,0.34)]'
                            : 'bg-[#054E78] text-[#FFF9EB] hover:bg-[#086296]'
                        }`}
                      >
                        <img
                          src={pose.src}
                          alt={pose.name}
                          className="h-12 w-full object-contain"
                          draggable={false}
                        />
                        <span className="mt-0.5 line-clamp-1 text-[9px] font-extrabold uppercase">
                          {pose.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pose Mode (Same / Sequential / Random) */}
              {slotMember.poses.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[10px] font-extrabold uppercase tracking-wider text-[#CBE6FA]">
                    {id.idol.poseModeLabel}
                  </span>
                  {POSE_MODE_OPTIONS.map((opt) => (
                    <BrickCategoryButton
                      key={opt.id}
                      label={opt.label}
                      color="yellow"
                      size="xs"
                      studCount={2}
                      active={poseMode === opt.id}
                      disabled={disabled}
                      onClick={() => setPoseMode(opt.id, slotMember, slotCount)}
                    />
                  ))}
                </div>
              )}

              {/* Per-Slot Enable / Disable Toggle */}
              <div className="flex items-center justify-between gap-2 bg-[#054E78] px-2.5 py-2">
                <span className="text-xs font-extrabold text-[#FFF9EB]">
                  {isSlotEnabled
                    ? id.idol.enabledInSlot(activeSlotIdx + 1)
                    : id.idol.disabledInSlot(activeSlotIdx + 1)}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isSlotEnabled}
                  aria-label={id.idol.toggleEnabledAria(activeSlotIdx + 1)}
                  disabled={disabled}
                  onClick={() => {
                    const nextEnabled = !isSlotEnabled;
                    setSlotEnabled(activeSlotIdx, nextEnabled);
                    if (nextEnabled) onIdolActivated?.();
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider transition-colors ${
                    isSlotEnabled
                      ? 'bg-[#219B20] text-[#FFF9EB]'
                      : 'bg-[#3A4D5E] text-[#D7E4F0]'
                  }`}
                >
                  {isSlotEnabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  <span>{isSlotEnabled ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              {/* Precise Transform Controls for THIS slot */}
              <div className="flex flex-col gap-2 border-t border-[#FFF9EB]/15 pt-2.5">
                {/* Zoom 25–250% */}
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-[11px] font-extrabold uppercase text-[#FFE673]">
                    {id.idol.zoom}
                  </span>
                  <input
                    type="range"
                    min={25}
                    max={250}
                    step={1}
                    disabled={disabled}
                    value={zoomPercent}
                    onChange={(e) => setZoomPercent(Number(e.target.value))}
                    aria-label={id.idol.zoomAria}
                    className="min-w-0 flex-1 accent-[#FFCC13]"
                  />
                  <div className="flex items-center bg-[#054E78] px-1">
                    <input
                      type="number"
                      min={25}
                      max={250}
                      step={1}
                      disabled={disabled}
                      value={zoomPercent}
                      onChange={(e) => setZoomPercent(Number(e.target.value) || 100)}
                      aria-label={id.idol.zoomInputAria}
                      className="w-11 border-0 bg-transparent py-0.5 text-center font-mono text-xs font-extrabold text-[#FFF9EB]"
                    />
                    <span className="pr-1 text-[10px] font-bold text-[#CBE6FA]">%</span>
                  </div>
                </div>

                {/* Position X */}
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-[11px] font-extrabold uppercase text-[#FFE673]">
                    {id.idol.posX}
                  </span>
                  <input
                    type="range"
                    min={-35}
                    max={135}
                    step={1}
                    disabled={disabled}
                    value={posXPercent}
                    onChange={(e) => setPosXPercent(Number(e.target.value))}
                    aria-label={id.idol.posXAria}
                    className="min-w-0 flex-1 accent-[#FFCC13]"
                  />
                  <div className="flex items-center bg-[#054E78] px-1">
                    <input
                      type="number"
                      min={-35}
                      max={135}
                      step={1}
                      disabled={disabled}
                      value={posXPercent}
                      onChange={(e) => setPosXPercent(Number(e.target.value) || 0)}
                      aria-label={id.idol.posXInputAria}
                      className="w-11 border-0 bg-transparent py-0.5 text-center font-mono text-xs font-extrabold text-[#FFF9EB]"
                    />
                    <span className="pr-1 text-[10px] font-bold text-[#CBE6FA]">%</span>
                  </div>
                </div>

                {/* Position Y */}
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-[11px] font-extrabold uppercase text-[#FFE673]">
                    {id.idol.posY}
                  </span>
                  <input
                    type="range"
                    min={-35}
                    max={135}
                    step={1}
                    disabled={disabled}
                    value={posYPercent}
                    onChange={(e) => setPosYPercent(Number(e.target.value))}
                    aria-label={id.idol.posYAria}
                    className="min-w-0 flex-1 accent-[#FFCC13]"
                  />
                  <div className="flex items-center bg-[#054E78] px-1">
                    <input
                      type="number"
                      min={-35}
                      max={135}
                      step={1}
                      disabled={disabled}
                      value={posYPercent}
                      onChange={(e) => setPosYPercent(Number(e.target.value) || 0)}
                      aria-label={id.idol.posYInputAria}
                      className="w-11 border-0 bg-transparent py-0.5 text-center font-mono text-xs font-extrabold text-[#FFF9EB]"
                    />
                    <span className="pr-1 text-[10px] font-bold text-[#CBE6FA]">%</span>
                  </div>
                </div>

                {/* Rotation -180°..180° */}
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-[11px] font-extrabold uppercase text-[#FFE673]">
                    {id.idol.rotation}
                  </span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    disabled={disabled}
                    value={rotationDeg}
                    onChange={(e) => setRotationValue(Number(e.target.value))}
                    aria-label={id.idol.rotationAria}
                    className="min-w-0 flex-1 accent-[#FFCC13]"
                  />
                  <div className="flex items-center bg-[#054E78] px-1">
                    <input
                      type="number"
                      min={-180}
                      max={180}
                      step={1}
                      disabled={disabled}
                      value={rotationDeg}
                      onChange={(e) => setRotationValue(Number(e.target.value) || 0)}
                      aria-label={id.idol.rotationInputAria}
                      className="w-11 border-0 bg-transparent py-0.5 text-center font-mono text-xs font-extrabold text-[#FFF9EB]"
                    />
                    <span className="pr-1 text-[10px] font-bold text-[#CBE6FA]">°</span>
                  </div>
                </div>

                {/* Opacity 10%..100% */}
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-[11px] font-extrabold uppercase text-[#FFE673]">
                    {id.idol.opacity}
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={1}
                    disabled={disabled}
                    value={opacityPercent}
                    onChange={(e) => setOpacityPercent(Number(e.target.value))}
                    aria-label={id.idol.opacityAria}
                    className="min-w-0 flex-1 accent-[#FFCC13]"
                  />
                  <div className="flex items-center bg-[#054E78] px-1">
                    <input
                      type="number"
                      min={10}
                      max={100}
                      step={1}
                      disabled={disabled}
                      value={opacityPercent}
                      onChange={(e) => setOpacityPercent(Number(e.target.value) || 100)}
                      aria-label={id.idol.opacityInputAria}
                      className="w-11 border-0 bg-transparent py-0.5 text-center font-mono text-xs font-extrabold text-[#FFF9EB]"
                    />
                    <span className="pr-1 text-[10px] font-bold text-[#CBE6FA]">%</span>
                  </div>
                </div>

                {/* Brick Action Row */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <BrickButton
                    label={id.idol.left}
                    color="blue"
                    studCount={2}
                    studRows={1}
                    size="xs"
                    disabled={disabled}
                    icon={<MoveLeft className="h-3.5 w-3.5" />}
                    onClick={() => updateSlotOverlay(activeSlotIdx, { x: activeOverlay.x - 0.04 })}
                  />
                  <BrickButton
                    label={id.idol.right}
                    color="blue"
                    studCount={2}
                    studRows={1}
                    size="xs"
                    disabled={disabled}
                    icon={<MoveRight className="h-3.5 w-3.5" />}
                    onClick={() => updateSlotOverlay(activeSlotIdx, { x: activeOverlay.x + 0.04 })}
                  />
                  <BrickButton
                    label={id.idol.flip}
                    color="purple"
                    selectable
                    selected={activeOverlay.flipped}
                    studCount={2}
                    studRows={1}
                    size="xs"
                    disabled={disabled}
                    icon={<FlipHorizontal className="h-3.5 w-3.5" />}
                    onClick={() =>
                      updateSlotOverlay(activeSlotIdx, { flipped: !activeOverlay.flipped })
                    }
                  />
                  <BrickButton
                    label={id.idol.reset}
                    color="yellow"
                    studCount={2}
                    studRows={1}
                    size="xs"
                    disabled={disabled}
                    icon={<RotateCcw className="h-3.5 w-3.5" />}
                    onClick={() => resetSlotOverlay(activeSlotIdx, slotMember)}
                  />
                  <BrickButton
                    label={id.idol.applyToAll}
                    color="green"
                    studCount={2}
                    studRows={1}
                    size="xs"
                    disabled={disabled}
                    icon={<Copy className="h-3.5 w-3.5" />}
                    onClick={() => {
                      applySlotToAll(activeSlotIdx, slotCount);
                      setApplyNotice(id.idol.appliedToAll(activeSlotIdx + 1));
                    }}
                  />
                  <BrickButton
                    label={id.idol.removeFromSlot}
                    color="orange"
                    studCount={2}
                    studRows={1}
                    size="xs"
                    disabled={disabled}
                    onClick={() => removeSlotOverlay(activeSlotIdx)}
                  />
                  <BrickButton
                    label={id.idol.removeIdol}
                    color="red"
                    studCount={2}
                    studRows={1}
                    size="xs"
                    disabled={disabled}
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={clearIdol}
                  />
                </div>

                {applyNotice && (
                  <p
                    role="status"
                    className="bg-[#219B20] px-2.5 py-1.5 text-[11px] font-extrabold text-[#FFF9EB]"
                  >
                    {applyNotice}
                  </p>
                )}
              </div>
            </>
          ) : fallbackMember ? (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#054E78] p-2.5 text-xs font-bold text-[#CBE6FA]">
              <span>{id.idol.hiddenInSlot(activeSlotIdx + 1)}</span>
              <div className="flex items-center gap-2">
                <BrickButton
                  label={id.idol.restoreSlot}
                  color="green"
                  studCount={2}
                  studRows={1}
                  size="xs"
                  disabled={disabled}
                  onClick={() => {
                    restoreSlotOverlay(activeSlotIdx, fallbackMember);
                    onIdolActivated?.();
                  }}
                />
                <BrickButton
                  label={id.idol.removeIdol}
                  color="red"
                  studCount={1}
                  studRows={1}
                  size="xs"
                  disabled={disabled}
                  icon={<Trash2 className="h-3 w-3" />}
                  onClick={clearIdol}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 bg-[#054E78] px-3 py-2 text-xs font-bold text-[#CBE6FA]">
              <span>{id.idol.noIdolHint}</span>
              <Sparkles className="h-4 w-4 shrink-0 text-[#FFCC13]" />
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <aside
      aria-label={id.idol.panelAria}
      style={{
        backgroundColor: floating ? 'rgba(6, 98, 150, 0.95)' : '#066296',
        boxShadow:
          'inset 2px 2px 0 rgba(135,206,255,0.28), inset -2px -3px 0 rgba(3,48,82,0.62), 0 14px 30px rgba(4,28,52,0.48)',
      }}
      className={`plastic-grain flex flex-col gap-3 text-[#FFF9EB] ${
        floating ? 'p-3.5 backdrop-blur-sm' : 'p-4'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <UserRound className="h-4 w-4 text-[#FFCC13]" />
          <h2 className="font-display text-sm font-bold text-[#FFF9EB] sm:text-base">
            {id.idol.panelTitle}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
              !frameSupportsIdol
                ? 'bg-[#7D3AC1] text-[#FFF9EB]'
                : slotMember && isSlotEnabled
                  ? 'bg-[#219B20] text-[#FFF9EB]'
                  : 'bg-[#054E78] text-[#FFE673]'
            }`}
          >
            {!frameSupportsIdol
              ? id.idol.builtInBadge
              : slotMember && isSlotEnabled
                ? slotMember.name
                : id.idol.noIdolBadge}
          </span>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={id.idol.closePanelAria}
              title={id.idol.closePanelTitle}
              className="inline-flex h-7 w-7 items-center justify-center bg-[#E52420] text-[#FFF9EB] transition-transform hover:-translate-y-0.5"
            >
              <X className="h-4 w-4" />
            </button>
          )}

          {!floating && mobileCollapsible && (
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-expanded={mobileOpen}
              aria-label={id.idol.togglePanelAria}
              className="inline-flex h-7 w-7 items-center justify-center bg-[#054E78] text-[#FFE673] md:hidden"
            >
              {mobileOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      {/* On mobile non-floating, collapsible drawer; when floating always expanded */}
      <div className={!floating && mobileCollapsible && !mobileOpen ? 'hidden md:block' : 'block'}>
        {panelContent}
      </div>
    </aside>
  );
};

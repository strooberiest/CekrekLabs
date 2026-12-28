import { describe, expect, it } from 'vitest';
import {
  FRAME_MANIFEST,
  isFrameCompatibleWithIdolOverlay,
} from '../features/frames/manifest';
import {
  findGroupById,
  findMemberByIds,
  validateIdolManifest,
} from '../features/idols/services/idolManifest';
import {
  mergeAdminIdolPackages,
  parseAdminIdolPoseName,
} from '../features/idols/services/adminIdolPackages';
import {
  assignPosesForSlots,
  clampIdolOverlay,
  DEFAULT_IDOL_POSITION,
  IDOL_POS_MAX,
  IDOL_POS_MIN,
  IDOL_SCALE_MAX,
  IDOL_SCALE_MIN,
} from '../features/idols/utils/poseAssignment';
import { useIdolStore } from '../features/idols/store/idolStore';
import type { IdolManifest, IdolMember } from '../features/idols/types/idol';

const SAMPLE_MEMBER: IdolMember = {
  id: 'winter',
  name: 'Winter',
  groupId: 'aespa',
  groupName: 'aespa',
  thumbnail: '/idols/thumbnails/aespa-winter-pose-1.webp',
  defaultPosition: { ...DEFAULT_IDOL_POSITION },
  tags: ['aespa', 'winter'],
  poses: [
    {
      id: 'pose-1',
      name: 'Pose 1',
      src: '/idols/aespa/winter/pose-1.png',
      width: 900,
      height: 1200,
    },
    {
      id: 'pose-2',
      name: 'Pose 2',
      src: '/idols/aespa/winter/pose-2.png',
      width: 900,
      height: 1200,
    },
  ],
};

const SAMPLE_MANIFEST: IdolManifest = {
  version: 1,
  generatedAt: '2026-11-26T00:00:00Z',
  groups: [
    {
      id: 'aespa',
      name: 'aespa',
      category: 'K-Pop',
      thumbnail: '/idols/thumbnails/aespa-winter-pose-1.webp',
      memberCount: 1,
      members: [SAMPLE_MEMBER],
    },
  ],
};

describe('Idol manifest validation', () => {
  it('handles empty manifest safely without fake idols', () => {
    const empty = validateIdolManifest({ version: 1, generatedAt: '', groups: [] });
    expect(empty.groups).toEqual([]);
  });

  it('filters out groups and members with zero valid poses', () => {
    const cleaned = validateIdolManifest({
      version: 1,
      generatedAt: '2026-11-26T00:00:00Z',
      groups: [
        {
          id: 'empty-group',
          name: 'Empty Group',
          category: 'K-Pop',
          thumbnail: '',
          memberCount: 1,
          members: [
            {
              id: 'ghost',
              name: 'Ghost',
              groupId: 'empty-group',
              groupName: 'Empty Group',
              thumbnail: '',
              defaultPosition: { ...DEFAULT_IDOL_POSITION },
              tags: [],
              poses: [],
            },
          ],
        },
        SAMPLE_MANIFEST.groups[0],
      ],
    });
    expect(cleaned.groups).toHaveLength(1);
    expect(cleaned.groups[0].id).toBe('aespa');
    expect(cleaned.groups[0].members[0].poses).toHaveLength(2);
  });

  it('finds groups and members dynamically by id', () => {
    expect(findGroupById(SAMPLE_MANIFEST, 'aespa')?.name).toBe('aespa');
    expect(findMemberByIds(SAMPLE_MANIFEST, 'aespa', 'winter')?.name).toBe('Winter');
    expect(findMemberByIds(SAMPLE_MANIFEST, 'aespa', 'unknown')).toBeUndefined();
  });
});

describe('Admin idol pose packages', () => {
  const adminPose = (id: string, name: string, groupName = 'CORTIS', sortOrder = 0) => ({
    id,
    name,
    groupName,
    publicUrl: `/api/admin/uploads/idols/${id}.png`,
    defaultScale: 0.72,
    defaultX: 0.72,
    defaultY: 0.56,
    sortOrder,
  });

  it('recognizes plain and dash-separated numeric pose suffixes without splitting hyphenated names', () => {
    expect(parseAdminIdolPoseName('Seonghyeon Pose 3')).toEqual({
      memberName: 'Seonghyeon',
      poseNumber: 3,
    });
    expect(parseAdminIdolPoseName('Kim Ji Won — Pose 1')).toEqual({
      memberName: 'Kim Ji Won',
      poseNumber: 1,
    });
    expect(parseAdminIdolPoseName('Ye-on Pose 2')).toEqual({
      memberName: 'Ye-on',
      poseNumber: 2,
    });
  });

  it('turns one Admin row per pose into one member package and fills a four-slot frame atomically', () => {
    const merged = mergeAdminIdolPackages(
      { version: 1, generatedAt: '', groups: [] },
      [
        adminPose('seong-3', 'Seonghyeon Pose 3'),
        adminPose('martin-2', 'Martin Pose 2'),
        adminPose('seong-1', 'Seonghyeon Pose 1'),
        adminPose('martin-1', 'Martin Pose 1'),
        adminPose('seong-2', 'Seonghyeon Pose 2'),
      ],
    );
    const group = merged.groups[0];
    expect(group.name).toBe('CORTIS');
    expect(group.memberCount).toBe(2);
    expect(group.members.map((member) => member.name).sort()).toEqual(['Martin', 'Seonghyeon']);

    const seonghyeon = group.members.find((member) => member.name === 'Seonghyeon');
    expect(seonghyeon?.poses.map((pose) => pose.name)).toEqual(['Pose 1', 'Pose 2', 'Pose 3']);
    useIdolStore.getState().resetIdolSession();
    useIdolStore.getState().selectMemberAndInit(seonghyeon!, 4);
    expect([0, 1, 2, 3].map((slot) => useIdolStore.getState().slotOverlays[slot]?.poseId)).toEqual([
      'seong-1',
      'seong-2',
      'seong-3',
      'seong-1',
    ]);
  });

  it('deduplicates matching pose numbers and prefers an explicit custom upload over managed built-in data', () => {
    const merged = mergeAdminIdolPackages(
      { version: 1, generatedAt: '', groups: [] },
      [
        adminPose('builtin-idol-kim-1', 'Kim Ji Won — Pose 1', 'Kim Ji Won', 100),
        adminPose('custom-kim-1', 'Kim Ji Won Pose 1', 'Kim Ji Won', 0),
        adminPose('builtin-idol-kim-2', 'Kim Ji Won — Pose 2', 'Kim Ji Won', 101),
        adminPose('builtin-idol-kim-3', 'Kim Ji Won — Pose 3', 'Kim Ji Won', 102),
        adminPose('builtin-idol-kim-4', 'Kim Ji Won — Pose 4', 'Kim Ji Won', 103),
      ],
    );
    const member = merged.groups[0].members[0];
    expect(member.name).toBe('Kim Ji Won');
    expect(member.poses).toHaveLength(4);
    expect(member.poses.map((pose) => pose.id)).toEqual([
      'custom-kim-1',
      'builtin-idol-kim-2',
      'builtin-idol-kim-3',
      'builtin-idol-kim-4',
    ]);
  });
});

describe('Idol pose assignment & clamping', () => {
  it('assigns same pose to every slot regardless of dynamic slot count', () => {
    const slots = assignPosesForSlots(SAMPLE_MEMBER, 5, 'same', {}, 'pose-2');
    expect(Object.keys(slots)).toHaveLength(5);
    for (let i = 0; i < 5; i++) {
      expect(slots[i]?.poseId).toBe('pose-2');
    }
  });

  it('assigns sequential poses and cleanly reuses poses when poses < slotCount', () => {
    const slots = assignPosesForSlots(SAMPLE_MEMBER, 4, 'sequential');
    expect(slots[0]?.poseId).toBe('pose-1');
    expect(slots[1]?.poseId).toBe('pose-2');
    expect(slots[2]?.poseId).toBe('pose-1');
    expect(slots[3]?.poseId).toBe('pose-2');
  });

  it('assigns random poses for all slots using available poses', () => {
    const slots = assignPosesForSlots(SAMPLE_MEMBER, 3, 'random');
    for (let i = 0; i < 3; i++) {
      expect(['pose-1', 'pose-2']).toContain(slots[i]?.poseId);
    }
  });

  it('clamps overlay coordinates and scale within normalized 25%-250% and edge-bleed bounds', () => {
    const clamped = clampIdolOverlay({
      idolId: 'winter',
      groupId: 'aespa',
      poseId: 'pose-1',
      poseName: 'Pose 1',
      poseSrc: '/idols/aespa/winter/pose-1.png',
      x: 1.8,
      y: -0.5,
      scale: 4.0,
      flipped: false,
    });
    expect(clamped.x).toBe(IDOL_POS_MAX);
    expect(clamped.y).toBe(IDOL_POS_MIN);
    expect(clamped.scale).toBe(IDOL_SCALE_MAX);
    expect(
      clampIdolOverlay({ ...clamped, scale: 0.05 }).scale,
    ).toBe(IDOL_SCALE_MIN);
    expect(DEFAULT_IDOL_POSITION.scale).toBe(1.0);
  });
});

describe('Frame compatibility with optional idol overlay', () => {
  it('marks frames with permanent K-Pop/Idol artwork as incompatible while keeping general frames compatible', () => {
    const compatible = FRAME_MANIFEST.filter(isFrameCompatibleWithIdolOverlay);
    expect(compatible.length).toBe(FRAME_MANIFEST.length);
    for (const f of compatible) {
      expect(f.category.toLowerCase()).not.toBe('k-pop');
      expect(f.category.toLowerCase()).not.toBe('idol');
      expect(f.hasPermanentIdol).not.toBe(true);
    }

    const baseFrame = FRAME_MANIFEST[0];
    expect(
      isFrameCompatibleWithIdolOverlay({ ...baseFrame, hasPermanentIdol: true }),
    ).toBe(false);
    expect(
      isFrameCompatibleWithIdolOverlay({ ...baseFrame, supportsIdolOverlay: false }),
    ).toBe(false);
    expect(
      isFrameCompatibleWithIdolOverlay({ ...baseFrame, category: 'K-Pop' }),
    ).toBe(false);
  });
});

describe('useIdolStore overlay actions', () => {
  it('treats one member click as a sequential pose package for every frame slot', () => {
    const jiwon: IdolMember = {
      ...SAMPLE_MEMBER,
      id: 'kim-ji-won',
      name: 'Kim Ji Won',
      groupId: 'kim-ji-won',
      groupName: 'Kim Ji Won',
      poses: [1, 2, 3, 4].map((number) => ({
        id: String(number),
        name: `Pose ${number}`,
        src: `/idols/kim-ji-won/kim-ji-won/${number}.png`,
        thumbnail: `/idols/thumbnails/poses/kim-ji-won-${number}.webp`,
        width: 1080,
        height: 1350,
      })),
    };
    const store = useIdolStore.getState();
    store.resetIdolSession();
    store.setPoseMode('same', SAMPLE_MEMBER, 4);
    store.selectMemberAndInit(jiwon, 4);

    const state = useIdolStore.getState();
    expect(state.poseMode).toBe('sequential');
    expect([0, 1, 2, 3].map((slot) => state.slotOverlays[slot]?.poseId)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(state.slotOverlays[3]?.poseSrc).toBe('/idols/kim-ji-won/kim-ji-won/4.png');
  });

  it('supports inline selection, updating, removing, restoring, clearing, and swapping slot overlays', () => {
    const store = useIdolStore.getState();
    store.resetIdolSession();
    store.selectMemberAndInit(SAMPLE_MEMBER, 3);
    expect(useIdolStore.getState().selectedIdolId).toBe('winter');
    expect(Object.keys(useIdolStore.getState().slotOverlays)).toHaveLength(3);

    store.updateSlotOverlay(0, { x: 0.35, flipped: true });
    expect(useIdolStore.getState().slotOverlays[0]?.x).toBeCloseTo(0.35);
    expect(useIdolStore.getState().slotOverlays[0]?.flipped).toBe(true);

    store.swapSlotOverlays(0, 1);
    expect(useIdolStore.getState().slotOverlays[1]?.flipped).toBe(true);
    expect(useIdolStore.getState().slotOverlays[0]?.flipped).toBe(false);

    store.removeSlotOverlay(0);
    expect(useIdolStore.getState().slotOverlays[0]).toBeNull();

    store.restoreSlotOverlay(0, SAMPLE_MEMBER);
    expect(useIdolStore.getState().slotOverlays[0]?.idolId).toBe('winter');

    store.clearIdol();
    expect(useIdolStore.getState().selectedIdolId).toBeNull();
    expect(useIdolStore.getState().slotOverlays).toEqual({});
  });
});

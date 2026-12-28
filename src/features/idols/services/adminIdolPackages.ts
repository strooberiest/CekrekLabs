import type { SyncedCustomIdol } from '../../catalog/catalogSync';
import type { IdolGroup, IdolManifest, IdolMember, IdolPose } from '../types/idol';

interface ParsedPoseName {
  memberName: string;
  poseNumber: number | null;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom';
}

/**
 * Admin currently stores one transparent PNG per row. Names such as
 * "Seonghyeon Pose 3" and "Kim Ji Won — Pose 1" identify rows belonging to
 * one member package. Keep the member name as the primary choice and the
 * numeric suffix only as ordered pose metadata.
 */
export function parseAdminIdolPoseName(name: string): ParsedPoseName {
  const trimmed = name.trim();
  const match = trimmed.match(/^(.*?)\s*(?:[—–-]\s*)?pose\s*#?\s*(\d+)\s*$/i);
  if (!match) return { memberName: trimmed || 'Custom Idol', poseNumber: null };

  const memberName = match[1].trim().replace(/[—–-]+\s*$/, '').trim();
  const poseNumber = Number.parseInt(match[2], 10);
  return {
    memberName: memberName || trimmed || 'Custom Idol',
    poseNumber: Number.isFinite(poseNumber) ? poseNumber : null,
  };
}

function packageKey(groupName: string, memberName: string): string {
  return `${slugify(groupName)}:${slugify(memberName)}`;
}

interface PackageAccumulator {
  groupId: string;
  groupName: string;
  memberName: string;
  rows: Array<{ item: SyncedCustomIdol; poseNumber: number | null }>;
}

function rowPriority(item: SyncedCustomIdol): number {
  // If Admin contains both a managed built-in row and a custom replacement for
  // the same numbered pose, prefer the explicit custom upload.
  return item.id.startsWith('builtin-idol-') ? 1 : 0;
}

function buildMember(pkg: PackageAccumulator): IdolMember | null {
  const sorted = [...pkg.rows].sort((a, b) => {
    const poseA = a.poseNumber ?? Number.MAX_SAFE_INTEGER;
    const poseB = b.poseNumber ?? Number.MAX_SAFE_INTEGER;
    return (
      poseA - poseB ||
      rowPriority(a.item) - rowPriority(b.item) ||
      a.item.sortOrder - b.item.sortOrder ||
      a.item.name.localeCompare(b.item.name)
    );
  });

  const poses: IdolPose[] = [];
  const numberedPoses = new Set<number>();
  for (const row of sorted) {
    if (!row.item.publicUrl) continue;
    if (row.poseNumber !== null) {
      if (numberedPoses.has(row.poseNumber)) continue;
      numberedPoses.add(row.poseNumber);
    }
    poses.push({
      id: row.item.id,
      name: row.poseNumber === null ? row.item.name : `Pose ${row.poseNumber}`,
      src: row.item.publicUrl,
      width: 800,
      height: 1200,
    });
  }
  if (poses.length === 0) return null;

  const first = sorted.find((row) => row.item.publicUrl)?.item;
  if (!first) return null;

  return {
    id: `admin-member-${slugify(pkg.groupName)}-${slugify(pkg.memberName)}`,
    name: pkg.memberName,
    groupId: pkg.groupId,
    groupName: pkg.groupName,
    thumbnail: first.publicUrl,
    tags: [pkg.memberName.toLowerCase(), pkg.groupName.toLowerCase(), 'admin', 'paket'],
    defaultPosition: {
      x: first.defaultX ?? 0.72,
      y: first.defaultY ?? 0.56,
      scale: first.defaultScale || 0.72,
      flipped: false,
      rotation: 0,
      opacity: 1,
      enabled: true,
    },
    poses,
  };
}

/** Merge one-row-per-pose Admin data into one selectable member package. */
export function mergeAdminIdolPackages(
  baseManifest: IdolManifest,
  customIdols: SyncedCustomIdol[],
): IdolManifest {
  if (customIdols.length === 0) return baseManifest;

  const groupsById = new Map<string, IdolGroup>(
    baseManifest.groups.map((group) => [
      group.id,
      { ...group, members: [...group.members] },
    ]),
  );
  const packages = new Map<string, PackageAccumulator>();

  for (const item of customIdols) {
    const groupName = item.groupName.trim() || 'Custom Idol';
    const groupId = `admin-${slugify(groupName)}`;
    const parsed = parseAdminIdolPoseName(item.name);
    const key = packageKey(groupName, parsed.memberName);
    const existing = packages.get(key);
    if (existing) {
      existing.rows.push({ item, poseNumber: parsed.poseNumber });
    } else {
      packages.set(key, {
        groupId,
        groupName,
        memberName: parsed.memberName,
        rows: [{ item, poseNumber: parsed.poseNumber }],
      });
    }
  }

  for (const pkg of packages.values()) {
    const member = buildMember(pkg);
    if (!member) continue;
    const existing = groupsById.get(pkg.groupId);
    const group: IdolGroup = existing ?? {
      id: pkg.groupId,
      name: pkg.groupName,
      category: 'Custom',
      thumbnail: member.thumbnail,
      memberCount: 0,
      members: [],
    };
    if (!existing) groupsById.set(pkg.groupId, group);
    group.members.push(member);
    group.memberCount = group.members.length;
  }

  return { ...baseManifest, groups: Array.from(groupsById.values()) };
}

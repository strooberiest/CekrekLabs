import type { IdolGroup, IdolManifest, IdolMember } from '../types/idol';

export function validateIdolManifest(raw: unknown): IdolManifest {
  if (!raw || typeof raw !== 'object') {
    return { version: 1, generatedAt: '', groups: [] };
  }
  const data = raw as Partial<IdolManifest>;
  const rawGroups = Array.isArray(data.groups) ? data.groups : [];

  const validGroups: IdolGroup[] = [];

  for (const g of rawGroups) {
    if (!g || typeof g !== 'object' || !g.id || !g.name || !Array.isArray(g.members)) continue;

    const validMembers: IdolMember[] = [];
    for (const m of g.members) {
      if (!m || typeof m !== 'object' || !m.id || !m.name || !Array.isArray(m.poses)) continue;
      const validPoses = m.poses.filter(
        (p) =>
          p &&
          typeof p.id === 'string' &&
          typeof p.src === 'string' &&
          p.src.length > 0 &&
          typeof p.width === 'number' &&
          p.width > 0 &&
          typeof p.height === 'number' &&
          p.height > 0,
      );
      if (validPoses.length === 0) continue;

      validMembers.push({
        id: m.id,
        groupId: g.id,
        groupName: g.name,
        name: m.name,
        thumbnail: m.thumbnail || validPoses[0].src,
        defaultPosition: m.defaultPosition ?? { x: 0.74, y: 0.58, scale: 1.0, flipped: false },
        tags: Array.isArray(m.tags) ? m.tags : [g.id, m.id],
        poses: validPoses,
      });
    }

    if (validMembers.length === 0) continue;

    validGroups.push({
      id: g.id,
      name: g.name,
      category: g.category || 'K-Pop',
      thumbnail: g.thumbnail || validMembers[0].thumbnail,
      memberCount: validMembers.length,
      members: validMembers,
    });
  }

  return {
    version: typeof data.version === 'number' ? data.version : 1,
    generatedAt: typeof data.generatedAt === 'string' ? data.generatedAt : '',
    groups: validGroups,
  };
}

export async function fetchIdolManifest(): Promise<IdolManifest> {
  try {
    const res = await fetch('/idols/manifest.json?v=packages-v2', { cache: 'no-cache' });
    if (!res.ok) {
      return { version: 1, generatedAt: '', groups: [] };
    }
    const json: unknown = await res.json();
    return validateIdolManifest(json);
  } catch {
    return { version: 1, generatedAt: '', groups: [] };
  }
}

export function findGroupById(manifest: IdolManifest, groupId: string | null): IdolGroup | undefined {
  if (!groupId) return undefined;
  return manifest.groups.find((g) => g.id === groupId);
}

export function findMemberByIds(
  manifest: IdolManifest,
  groupId: string | null,
  memberId: string | null,
): IdolMember | undefined {
  if (!memberId) return undefined;
  if (groupId) {
    const group = findGroupById(manifest, groupId);
    const match = group?.members.find((m) => m.id === memberId);
    if (match) return match;
  }
  for (const g of manifest.groups) {
    const m = g.members.find((x) => x.id === memberId);
    if (m) return m;
  }
  return undefined;
}

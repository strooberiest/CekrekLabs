import { useEffect } from 'react';
import { fetchIdolManifest } from '../services/idolManifest';
import { useIdolStore } from '../store/idolStore';
import type { IdolGroup, IdolManifest } from '../types/idol';
import { fetchCatalogSync } from '../../catalog/catalogSync';

let inFlightPromise: Promise<IdolManifest> | null = null;

export function useIdolManifest() {
  const manifest = useIdolStore((s) => s.manifest);
  const loaded = useIdolStore((s) => s.manifestLoaded);
  const loading = useIdolStore((s) => s.manifestLoading);
  const setManifest = useIdolStore((s) => s.setManifest);
  const setManifestLoading = useIdolStore((s) => s.setManifestLoading);

  useEffect(() => {
    if (loaded) return;

    if (!inFlightPromise) {
      setManifestLoading(true);
      inFlightPromise = Promise.all([
        fetchIdolManifest().catch(
          (): IdolManifest => ({ version: 1, generatedAt: '', groups: [] }),
        ),
        fetchCatalogSync().catch(() => null),
      ])
        .then(([data, synced]) => {
          if (synced?.customIdols?.length) {
            const groupsById = new Map<string, IdolGroup>(
              data.groups.map((g) => [g.id, { ...g, members: [...g.members] }]),
            );
            for (const ci of synced.customIdols) {
              const gId = `admin-${ci.groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'custom'}`;
              const existingGrp = groupsById.get(gId);
              const grp: IdolGroup = existingGrp ?? {
                id: gId,
                name: ci.groupName || 'Custom Idol',
                category: 'Custom',
                thumbnail: ci.publicUrl,
                memberCount: 0,
                members: [],
              };
              if (!existingGrp) {
                groupsById.set(gId, grp);
              }
              grp.members.push({
                id: ci.id,
                name: ci.name,
                groupId: gId,
                groupName: grp.name,
                thumbnail: ci.publicUrl,
                tags: [ci.name.toLowerCase(), grp.name.toLowerCase(), 'admin'],
                defaultPosition: {
                  x: ci.defaultX ?? 0.72,
                  y: ci.defaultY ?? 0.56,
                  scale: ci.defaultScale || 0.72,
                  flipped: false,
                  rotation: 0,
                  opacity: 1,
                  enabled: true,
                },
                poses: [
                  {
                    id: `${ci.id}-pose-1`,
                    name: ci.name,
                    src: ci.publicUrl,
                    width: 800,
                    height: 1200,
                  },
                ],
              });
              grp.memberCount = grp.members.length;
            }
            const merged: IdolManifest = {
              ...data,
              groups: Array.from(groupsById.values()),
            };
            setManifest(merged);
            return merged;
          }
          setManifest(data);
          return data;
        })
        .finally(() => {
          inFlightPromise = null;
        });
    }
  }, [loaded, setManifest, setManifestLoading]);

  return { manifest, loaded, loading };
}

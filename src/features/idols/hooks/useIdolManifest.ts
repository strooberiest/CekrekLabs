import { useEffect } from 'react';
import { fetchIdolManifest } from '../services/idolManifest';
import { useIdolStore } from '../store/idolStore';
import type { IdolManifest } from '../types/idol';
import { fetchCatalogSync } from '../../catalog/catalogSync';
import { mergeAdminIdolPackages } from '../services/adminIdolPackages';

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
            const merged = mergeAdminIdolPackages(data, synced.customIdols);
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

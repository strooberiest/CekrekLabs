import { useEffect } from 'react';
import { fetchIdolManifest } from '../services/idolManifest';
import { useIdolStore } from '../store/idolStore';
import type { IdolManifest } from '../types/idol';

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
      inFlightPromise = fetchIdolManifest()
        .then((data) => {
          setManifest(data);
          return data;
        })
        .catch(() => {
          const empty: IdolManifest = { version: 1, generatedAt: '', groups: [] };
          setManifest(empty);
          return empty;
        })
        .finally(() => {
          inFlightPromise = null;
        });
    }
  }, [loaded, setManifest, setManifestLoading]);

  return { manifest, loaded, loading };
}

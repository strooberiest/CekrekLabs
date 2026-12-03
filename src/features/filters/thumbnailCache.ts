import { applyFilterToCanvas } from './engine';
import { loadExampleSourceCanvas } from './exampleImage';
import { getFilterById } from './registry';
import type { PhotoFilterId } from './types';

const THUMB_SEED = 1337;
const thumbnailCache = new Map<PhotoFilterId, string>();
const pendingQueue: Array<{
  filterId: PhotoFilterId;
  listeners: Set<(url: string, isPlaceholder: boolean) => void>;
}> = [];
const queuedIds = new Set<PhotoFilterId>();

let rafScheduled = false;
let resolvedPlaceholderState = false;

function processQueueFrame() {
  rafScheduled = false;
  const start = performance.now();

  void loadExampleSourceCanvas().then(({ canvas: srcCanvas, isPlaceholder }) => {
    resolvedPlaceholderState = isPlaceholder;

    while (pendingQueue.length > 0) {
      const task = pendingQueue.shift();
      if (!task) break;
      queuedIds.delete(task.filterId);

      let dataUrl = thumbnailCache.get(task.filterId);
      if (!dataUrl) {
        const entry = getFilterById(task.filterId);
        const work = document.createElement('canvas');
        work.width = srcCanvas.width;
        work.height = srcCanvas.height;
        const wCtx = work.getContext('2d');
        if (wCtx) {
          wCtx.drawImage(srcCanvas, 0, 0);
          if (entry.id !== 'normal') {
            applyFilterToCanvas(work, {
              filterId: entry.id,
              intensity: entry.defaultIntensity || 100,
              seed: THUMB_SEED,
            });
          }
          dataUrl = work.toDataURL('image/jpeg', 0.85);
          thumbnailCache.set(task.filterId, dataUrl);
        }
      }

      if (dataUrl) {
        task.listeners.forEach((cb) => cb(dataUrl, isPlaceholder));
      }

      // Yield after ~8ms per frame so live webcam stays smooth
      if (pendingQueue.length > 0 && performance.now() - start > 8) {
        scheduleQueue();
        break;
      }
    }
  });
}

function scheduleQueue() {
  if (rafScheduled || typeof requestAnimationFrame === 'undefined') return;
  rafScheduled = true;
  requestAnimationFrame(processQueueFrame);
}

export function getCachedFilterThumbnail(filterId: PhotoFilterId): string | null {
  return thumbnailCache.get(filterId) ?? null;
}

export function requestFilterThumbnail(
  filterId: PhotoFilterId,
  onReady: (url: string, isPlaceholder: boolean) => void,
): () => void {
  const existing = thumbnailCache.get(filterId);
  if (existing) {
    onReady(existing, resolvedPlaceholderState);
    return () => undefined;
  }

  let item = pendingQueue.find((t) => t.filterId === filterId);
  if (!item) {
    item = { filterId, listeners: new Set() };
    pendingQueue.push(item);
    queuedIds.add(filterId);
  }
  item.listeners.add(onReady);
  scheduleQueue();

  return () => {
    item?.listeners.delete(onReady);
  };
}

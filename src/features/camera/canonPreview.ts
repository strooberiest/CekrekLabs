import { streamCanonFrames } from './canonWebUsb';

export type PreviewSource = 'webcam' | 'canon';

const STORAGE_KEY = 'cekreklabs-preview-source';

/** Which camera shows the live preview on this laptop, chosen in Admin → Kamera. */
export function getPreviewSource(): PreviewSource {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'canon' ? 'canon' : 'webcam';
  } catch {
    return 'webcam';
  }
}

export function setPreviewSource(source: PreviewSource) {
  window.localStorage.setItem(STORAGE_KEY, source);
}

export interface CanonPreview {
  stream: MediaStream;
  stop: () => void;
}

/**
 * The Canon's own live view as a MediaStream, so it can stand in for a webcam everywhere.
 * Resolves on the first picture. `onLost` runs if the camera later stops sending pictures.
 */
export function openCanonPreview(onLost: () => void): Promise<CanonPreview> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas tidak tersedia.'));
      return;
    }
    let opened = false;
    const stopFrames = streamCanonFrames(
      async (jpeg) => {
        const image = await createImageBitmap(jpeg);
        if (canvas.width !== image.width) canvas.width = image.width;
        if (canvas.height !== image.height) canvas.height = image.height;
        if (!opened) {
          opened = true;
          const stream = canvas.captureStream();
          resolve({
            stream,
            stop: () => {
              stopFrames();
              stream.getTracks().forEach((track) => track.stop());
            },
          });
        }
        ctx.drawImage(image, 0, 0);
        image.close();
      },
      (error) => {
        if (opened) onLost();
        else reject(error);
      },
    );
  });
}

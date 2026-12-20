/** Choices the operator makes per laptop in Admin → Kamera. */
export type CameraModel = 'canon' | 'sony';
/** `camera`: the photo camera's own picture (Canon over USB, Sony over HDMI). */
export type PreviewSource = 'webcam' | 'camera';

const MODEL_KEY = 'cekreklabs-camera-model';
const PREVIEW_KEYS: Record<CameraModel, string> = {
  canon: 'cekreklabs-preview-source',
  sony: 'cekreklabs-preview-source-sony',
};
const DEFAULT_PREVIEW: Record<CameraModel, PreviewSource> = { canon: 'webcam', sony: 'camera' };

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function getCameraModel(): CameraModel {
  return read(MODEL_KEY) === 'sony' ? 'sony' : 'canon';
}

export function setCameraModel(model: CameraModel) {
  window.localStorage.setItem(MODEL_KEY, model);
}

export function getPreviewSource(model = getCameraModel()): PreviewSource {
  const stored = read(PREVIEW_KEYS[model]);
  if (stored === 'webcam') return 'webcam';
  // Laptops set up before the Sony was supported stored 'canon'.
  if (stored === 'camera' || stored === 'canon') return 'camera';
  return DEFAULT_PREVIEW[model];
}

export function setPreviewSource(model: CameraModel, source: PreviewSource) {
  window.localStorage.setItem(PREVIEW_KEYS[model], source);
}

const exampleModules = import.meta.glob('/assets/example.{jpeg,jpg,png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

export interface ExampleSourceResult {
  canvas: HTMLCanvasElement;
  isPlaceholder: boolean;
}

const THUMB_W = 180;
const THUMB_H = 135;

let cachedPromise: Promise<ExampleSourceResult> | null = null;

/**
 * Builds one clean, deterministic labeled fallback canvas when `assets/example.png`
 * has not been placed yet so filter thumbnails still demonstrate real effects
 * without ever rendering broken images.
 */
function buildLabeledPlaceholderCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Sky-to-studio gradient backdrop
  const bg = ctx.createLinearGradient(0, 0, THUMB_W, THUMB_H);
  bg.addColorStop(0, '#5FA8E8');
  bg.addColorStop(0.55, '#F5C487');
  bg.addColorStop(1, '#E06C75');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);

  // Subtle greenery & warm foreground blocks for color-temperature testing
  ctx.fillStyle = '#3B8F56';
  ctx.fillRect(0, 95, THUMB_W, 40);
  ctx.fillStyle = '#2B4C7E';
  ctx.fillRect(16, 86, 44, 49);
  ctx.fillStyle = '#E8A838';
  ctx.fillRect(122, 82, 42, 53);

  // Studio portrait silhouette in center
  ctx.fillStyle = '#FFE0C8';
  ctx.beginPath();
  ctx.arc(90, 52, 22, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#243447';
  ctx.beginPath();
  ctx.arc(90, 44, 22, Math.PI, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#E5484D';
  ctx.fillRect(62, 74, 56, 46);

  // Crisp label badge
  ctx.fillStyle = 'rgba(23, 34, 44, 0.82)';
  ctx.fillRect(10, 8, 92, 18);
  ctx.fillStyle = '#FFF9EB';
  ctx.font = '700 10px sans-serif';
  ctx.fillText('example.png', 16, 20);

  return canvas;
}

export function getExampleImageUrl(): string | null {
  const priority = [
    '/assets/example.jpeg',
    '/assets/example.jpg',
    '/assets/example.png',
    '/assets/example.webp',
  ];
  for (const key of priority) {
    if (exampleModules[key]) return exampleModules[key];
  }
  const entries = Object.values(exampleModules);
  return entries.length > 0 ? entries[0] : null;
}

export function loadExampleSourceCanvas(): Promise<ExampleSourceResult> {
  if (cachedPromise) return cachedPromise;

  const url = getExampleImageUrl();
  if (!url) {
    cachedPromise = Promise.resolve({
      canvas: buildLabeledPlaceholderCanvas(),
      isPlaceholder: true,
    });
    return cachedPromise;
  }

  cachedPromise = new Promise<ExampleSourceResult>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = THUMB_W;
      canvas.height = THUMB_H;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // Cover-fit example.png into 4:3 thumbnail canvas
        const scale = Math.max(THUMB_W / img.naturalWidth, THUMB_H / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.drawImage(img, (THUMB_W - dw) / 2, (THUMB_H - dh) / 2, dw, dh);
      }
      resolve({ canvas, isPlaceholder: false });
    };
    img.onerror = () => {
      resolve({
        canvas: buildLabeledPlaceholderCanvas(),
        isPlaceholder: true,
      });
    };
    img.src = url;
  });

  return cachedPromise;
}

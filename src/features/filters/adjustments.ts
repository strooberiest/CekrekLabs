import type { PhotoAdjustments } from '../../types/frame';
import { mulberry32 } from './engine';

export const DEFAULT_ADJUSTMENTS: PhotoAdjustments = {
  brightness: 0,
  exposure: 0,
  contrast: 0,
  saturation: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  sharpness: 0,
  noiseReduction: 0,
  filmGrain: 0,
};

export function clampAdjustments(partial: Partial<PhotoAdjustments>, base: PhotoAdjustments = DEFAULT_ADJUSTMENTS): PhotoAdjustments {
  const clampSigned = (v: number) => Math.min(100, Math.max(-100, Math.round(v)));
  const clampUnsigned = (v: number) => Math.min(100, Math.max(0, Math.round(v)));

  return {
    brightness: clampSigned(partial.brightness ?? base.brightness),
    exposure: clampSigned(partial.exposure ?? base.exposure),
    contrast: clampSigned(partial.contrast ?? base.contrast),
    saturation: clampSigned(partial.saturation ?? base.saturation),
    highlights: clampSigned(partial.highlights ?? base.highlights),
    shadows: clampSigned(partial.shadows ?? base.shadows),
    temperature: clampSigned(partial.temperature ?? base.temperature),
    sharpness: clampUnsigned(partial.sharpness ?? base.sharpness),
    noiseReduction: clampUnsigned(partial.noiseReduction ?? base.noiseReduction),
    filmGrain: clampUnsigned(partial.filmGrain ?? base.filmGrain),
  };
}

export function hasActiveAdjustments(adj?: PhotoAdjustments | null): boolean {
  if (!adj) return false;
  return (
    adj.brightness !== 0 ||
    adj.exposure !== 0 ||
    adj.contrast !== 0 ||
    adj.saturation !== 0 ||
    adj.highlights !== 0 ||
    adj.shadows !== 0 ||
    adj.temperature !== 0 ||
    adj.sharpness > 0 ||
    adj.noiseReduction > 0 ||
    adj.filmGrain > 0
  );
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Edge-preserving Bilateral Filter for Noise Reduction.
 * Smooths sensor noise in flat regions (skin, walls, low-light shadows) while
 * preserving strong luminance/color edges (eyes, hair, facial contours).
 */
function applyBilateralDenoise(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number, // 0..1
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const radius = width * height > 650_000 ? 1 : 2;
  const sigmaSpatial = 1.1 + amount * 1.4;
  const sigmaRange = 14 + amount * 34; // preserves edges whose delta exceeds range sigma
  const twoSigmaS2 = 2 * sigmaSpatial * sigmaSpatial;
  const twoSigmaR2 = 2 * sigmaRange * sigmaRange;

  // Precompute spatial Gaussian kernel weights
  const kernelSize = radius * 2 + 1;
  const spatialWeights = new Float32Array(kernelSize * kernelSize);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const idx = (dy + radius) * kernelSize + (dx + radius);
      spatialWeights[idx] = Math.exp(-(dx * dx + dy * dy) / twoSigmaS2);
    }
  }

  // Blend factor so low slider values remain subtle and natural
  const mix = Math.min(0.92, 0.25 + amount * 0.67);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ci = (y * width + x) * 4;
      const ca = src[ci + 3];
      if (ca === 0) {
        out[ci] = src[ci];
        out[ci + 1] = src[ci + 1];
        out[ci + 2] = src[ci + 2];
        out[ci + 3] = 0;
        continue;
      }

      const cr = src[ci];
      const cg = src[ci + 1];
      const cb = src[ci + 2];

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumW = 0;

      for (let dy = -radius; dy <= radius; dy++) {
        const ny = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
        const rowOff = ny * width;
        const kRow = (dy + radius) * kernelSize;
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          const ni = (rowOff + nx) * 4;
          const nr = src[ni];
          const ng = src[ni + 1];
          const nb = src[ni + 2];

          const dr = nr - cr;
          const dg = ng - cg;
          const db = nb - cb;
          const dist2 = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
          const w = spatialWeights[kRow + (dx + radius)] * Math.exp(-dist2 / twoSigmaR2);

          sumR += nr * w;
          sumG += ng * w;
          sumB += nb * w;
          sumW += w;
        }
      }

      const invW = sumW > 0 ? 1 / sumW : 1;
      const fr = sumR * invW;
      const fg = sumG * invW;
      const fb = sumB * invW;

      out[ci] = clamp255(cr + (fr - cr) * mix);
      out[ci + 1] = clamp255(cg + (fg - cg) * mix);
      out[ci + 2] = clamp255(cb + (fb - cb) * mix);
      out[ci + 3] = ca;
    }
  }

  return out;
}

/**
 * Unsharp Mask sharpening with subtle micro-threshold to enhance facial clarity
 * without exaggerating flat-area sensor noise.
 */
function applyUnsharpMask(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number, // 0..1
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const strength = amount * 1.35;
  const threshold = 4;

  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;
      const ci = (y * width + x) * 4;
      const ca = src[ci + 3];
      if (ca === 0) {
        out[ci + 3] = 0;
        continue;
      }

      const iUp = (ym * width + x) * 4;
      const iDn = (yp * width + x) * 4;
      const iLt = (y * width + xm) * 4;
      const iRt = (y * width + xp) * 4;
      const iUL = (ym * width + xm) * 4;
      const iUR = (ym * width + xp) * 4;
      const iDL = (yp * width + xm) * 4;
      const iDR = (yp * width + xp) * 4;

      for (let c = 0; c < 3; c++) {
        const center = src[ci + c];
        const blur =
          (center * 4 +
            (src[iUp + c] + src[iDn + c] + src[iLt + c] + src[iRt + c]) * 2 +
            (src[iUL + c] + src[iUR + c] + src[iDL + c] + src[iDR + c])) /
          16;
        const diff = center - blur;
        if (Math.abs(diff) > threshold) {
          out[ci + c] = clamp255(center + diff * strength);
        } else {
          out[ci + c] = center;
        }
      }
      out[ci + 3] = ca;
    }
  }

  return out;
}

/**
 * Pure ImageData adjustment pipeline shared across live preview, HD export, and unit tests.
 * Processing order:
 * 1) Edge-preserving bilateral Noise Reduction (clean signal first)
 * 2) Basic Tone & Color (Exposure, Brightness, Highlights, Shadows, Contrast, Temperature, Saturation)
 * 3) Detail Sharpness (Unsharp Mask)
 * 4) Deterministic Film Grain
 */
export function applyAdjustmentsToImageData(
  imageData: ImageData,
  adjustments: PhotoAdjustments,
  seed = 1337,
): ImageData {
  if (!hasActiveAdjustments(adjustments)) return imageData;

  const { width, height, data } = imageData;
  let working: Uint8ClampedArray = new Uint8ClampedArray(data);

  // 1) Bilateral Noise Reduction
  if (adjustments.noiseReduction > 0) {
    working = applyBilateralDenoise(working, width, height, adjustments.noiseReduction / 100);
  }

  // 2) Basic tone & color grading
  const hasBasic =
    adjustments.brightness !== 0 ||
    adjustments.exposure !== 0 ||
    adjustments.contrast !== 0 ||
    adjustments.saturation !== 0 ||
    adjustments.highlights !== 0 ||
    adjustments.shadows !== 0 ||
    adjustments.temperature !== 0;

  if (hasBasic) {
    const exposureMul = Math.pow(2, (adjustments.exposure / 100) * 1.45);
    const brightnessOffset = (adjustments.brightness / 100) * 68;
    const contrastFactor =
      adjustments.contrast >= 0
        ? 1 + (adjustments.contrast / 100) * 0.95
        : 1 + (adjustments.contrast / 100) * 0.65;
    const satFactor = 1 + adjustments.saturation / 100;
    const highlightsShift = (adjustments.highlights / 100) * 62;
    const shadowsShift = (adjustments.shadows / 100) * 68;
    const tempShift = (adjustments.temperature / 100) * 34;

    for (let i = 0; i < working.length; i += 4) {
      if (working[i + 3] === 0) continue;

      let r = working[i] * exposureMul + brightnessOffset;
      let g = working[i + 1] * exposureMul + brightnessOffset;
      let b = working[i + 2] * exposureMul + brightnessOffset;

      // Highlights & Shadows selective tonal recovery/boost
      if (highlightsShift !== 0 || shadowsShift !== 0) {
        const lumNorm = (clamp255(r) * 0.299 + clamp255(g) * 0.587 + clamp255(b) * 0.114) / 255;
        let tonalDelta = 0;
        if (highlightsShift !== 0) {
          tonalDelta += smoothstep(0.42, 0.98, lumNorm) * highlightsShift;
        }
        if (shadowsShift !== 0) {
          tonalDelta += (1 - smoothstep(0.02, 0.58, lumNorm)) * shadowsShift;
        }
        r += tonalDelta;
        g += tonalDelta;
        b += tonalDelta;
      }

      // Temperature (warm amber vs cool blue)
      if (tempShift !== 0) {
        r += tempShift;
        g += tempShift * 0.14;
        b -= tempShift;
      }

      // Contrast around mid-gray
      if (contrastFactor !== 1) {
        r = (r - 128) * contrastFactor + 128;
        g = (g - 128) * contrastFactor + 128;
        b = (b - 128) * contrastFactor + 128;
      }

      // Saturation
      if (satFactor !== 1) {
        const luma = clamp255(r) * 0.299 + clamp255(g) * 0.587 + clamp255(b) * 0.114;
        r = luma + (r - luma) * satFactor;
        g = luma + (g - luma) * satFactor;
        b = luma + (b - luma) * satFactor;
      }

      working[i] = clamp255(r);
      working[i + 1] = clamp255(g);
      working[i + 2] = clamp255(b);
    }
  }

  // 3) Unsharp Mask Sharpness
  if (adjustments.sharpness > 0) {
    working = applyUnsharpMask(working, width, height, adjustments.sharpness / 100);
  }

  // 4) Seeded Organic Film Grain
  if (adjustments.filmGrain > 0) {
    const rng = mulberry32(seed ^ 0x4f1bbcdc);
    const amp = (adjustments.filmGrain / 100) * 56;
    for (let i = 0; i < working.length; i += 4) {
      if (working[i + 3] === 0) continue;
      // Triangular distribution mimics real photographic silver-halide grain
      const g = (rng() + rng() - 1) * amp;
      working[i] = clamp255(working[i] + g);
      working[i + 1] = clamp255(working[i + 1] + g);
      working[i + 2] = clamp255(working[i + 2] + g);
    }
  }

  data.set(working);
  return imageData;
}

export function applyAdjustmentsToCanvas(
  canvas: HTMLCanvasElement,
  adjustments?: PhotoAdjustments | null,
  seed = 1337,
): void {
  if (!adjustments || !hasActiveAdjustments(adjustments)) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) return;
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyAdjustmentsToImageData(imageData, adjustments, seed);
  ctx.putImageData(imageData, 0, 0);
}

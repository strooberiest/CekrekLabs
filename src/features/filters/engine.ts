import { getFilterById } from './registry';
import type { FilterColorGrade, FilterSpecialEffect, SlotFilterConfig } from './types';

/**
 * Deterministic 32-bit PRNG (Mulberry32) so grain, noise, scratches, and glitch
 * stay 100% consistent between live preview, review editor, and final HD export.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Reusable scratch canvas pool to prevent GC thrashing during live camera frames
const scratchPool: HTMLCanvasElement[] = [];

function getScratchCanvas(width: number, height: number): HTMLCanvasElement {
  const c = scratchPool.pop() ?? document.createElement('canvas');
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  return c;
}

function releaseScratchCanvas(c: HTMLCanvasElement): void {
  if (scratchPool.length < 6) {
    scratchPool.push(c);
  }
}

/**
 * Applies color grading (exposure, temperature, tint, contrast, saturation, fade,
 * matte crush, sepia, grayscale, duotone/tritone, cross-process, vignette, grain)
 * directly to an RGBA buffer in-place or blended at `strength` (0..1).
 */
function applyColorGradeToBuffer(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  grade: FilterColorGrade,
  strength: number,
  seed: number,
): void {
  const monoW = grade.monoWeights ?? [0.299, 0.587, 0.114];
  const contrast = grade.contrast ?? 1;
  const brightness = grade.brightness ?? 1;
  const exposureMul = grade.exposure ? Math.pow(2, grade.exposure) : 1;
  const sat = grade.saturation ?? 1;
  const temp = (grade.temperature ?? 0) * 42;
  const tint = (grade.tint ?? 0) * 28;
  const fade = (grade.fade ?? 0) * 255;
  const matteCeiling = 255 - (grade.matteCrush ?? 0) * 255;
  const sepiaAmt = grade.sepiaAmount ?? 0;
  const grayAmt = grade.grayscale ?? 0;
  const rGain = grade.redGain ?? 1;
  const gGain = grade.greenGain ?? 1;
  const bGain = grade.blueGain ?? 1;
  const cross = grade.crossProcess ?? 0;
  const vignetteStrength = grade.vignette ?? 0;
  const grainAmount = grade.grainAmount ?? 0;
  const rng = grainAmount > 0 ? mulberry32(seed ^ 0x9e3779b9) : null;

  const invW = 1 / Math.max(1, width - 1);
  const invH = 1 / Math.max(1, height - 1);

  for (let y = 0; y < height; y++) {
    const ny = y * invH * 2 - 1;
    const ny2 = ny * ny;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r0 = src[i];
      const g0 = src[i + 1];
      const b0 = src[i + 2];
      const a0 = src[i + 3];

      if (a0 === 0) {
        dst[i] = r0;
        dst[i + 1] = g0;
        dst[i + 2] = b0;
        dst[i + 3] = 0;
        continue;
      }

      let r = r0 * exposureMul * brightness * rGain;
      let g = g0 * exposureMul * brightness * gGain;
      let b = b0 * exposureMul * brightness * bGain;

      // Temperature & Tint
      r += temp + tint * 0.45;
      g -= tint * 0.7;
      b -= temp - tint * 0.45;

      // Contrast around mid-grey
      if (contrast !== 1) {
        r = (r - 128) * contrast + 128;
        g = (g - 128) * contrast + 128;
        b = (b - 128) * contrast + 128;
      }

      // Cross-process S-curve + split channel shift
      if (cross > 0) {
        const rn = clamp255(r) / 255;
        const gn = clamp255(g) / 255;
        const bn = clamp255(b) / 255;
        const cr = (3 * rn * rn - 2 * rn * rn * rn) * 255;
        const cg = (Math.pow(gn, 0.88) * 238 + 12) ;
        const cb = (bn < 0.5 ? bn * 0.75 + 0.14 : bn * 0.88) * 255;
        r = lerp(r, cr, cross);
        g = lerp(g, cg, cross);
        b = lerp(b, cb, cross);
      }

      // Saturation
      const luma = clamp255(r) * monoW[0] + clamp255(g) * monoW[1] + clamp255(b) * monoW[2];
      if (sat !== 1) {
        r = luma + (r - luma) * sat;
        g = luma + (g - luma) * sat;
        b = luma + (b - luma) * sat;
      }

      // Sepia matrix
      if (sepiaAmt > 0) {
        const sr = r * 0.393 + g * 0.769 + b * 0.189;
        const sg = r * 0.349 + g * 0.686 + b * 0.168;
        const sb = r * 0.272 + g * 0.534 + b * 0.131;
        r = lerp(r, sr, sepiaAmt);
        g = lerp(g, sg, sepiaAmt);
        b = lerp(b, sb, sepiaAmt);
      }

      // Grayscale
      if (grayAmt > 0) {
        const mono = clamp255(r) * monoW[0] + clamp255(g) * monoW[1] + clamp255(b) * monoW[2];
        r = lerp(r, mono, grayAmt);
        g = lerp(g, mono, grayAmt);
        b = lerp(b, mono, grayAmt);
      }

      // Duotone / Tritone gradient map
      if (grade.duotoneColors) {
        const t = clamp255(luma) / 255;
        const [c0, c1] = grade.duotoneColors;
        r = lerp(c0[0], c1[0], t);
        g = lerp(c0[1], c1[1], t);
        b = lerp(c0[2], c1[2], t);
      } else if (grade.tritoneColors) {
        const t = clamp255(luma) / 255;
        const [c0, c1, c2] = grade.tritoneColors;
        if (t < 0.5) {
          const u = t * 2;
          r = lerp(c0[0], c1[0], u);
          g = lerp(c0[1], c1[1], u);
          b = lerp(c0[2], c1[2], u);
        } else {
          const u = (t - 0.5) * 2;
          r = lerp(c1[0], c2[0], u);
          g = lerp(c1[1], c2[1], u);
          b = lerp(c1[2], c2[2], u);
        }
      }

      // Split toning (shadows / highlights)
      const normLuma = clamp255(luma) / 255;
      if (grade.shadowTint) {
        const sw = Math.pow(1 - normLuma, 1.8) * 0.42;
        r = lerp(r, grade.shadowTint[0], sw);
        g = lerp(g, grade.shadowTint[1], sw);
        b = lerp(b, grade.shadowTint[2], sw);
      }
      if (grade.highlightTint) {
        const hw = Math.pow(normLuma, 1.8) * 0.36;
        r = lerp(r, grade.highlightTint[0], hw);
        g = lerp(g, grade.highlightTint[1], hw);
        b = lerp(b, grade.highlightTint[2], hw);
      }

      // Fade (lifted blacks) & Matte Crush (compressed whites)
      if (fade > 0 || matteCeiling < 255) {
        const span = Math.max(40, matteCeiling - fade) / 255;
        r = clamp255(r) * span + fade;
        g = clamp255(g) * span + fade;
        b = clamp255(b) * span + fade;
      }

      // Vignette
      if (vignetteStrength > 0) {
        const nx = x * invW * 2 - 1;
        const dist2 = Math.min(1.6, nx * nx + ny2);
        const vig = Math.max(0.18, 1 - Math.max(0, dist2 - 0.3) * 0.65 * vignetteStrength);
        r *= vig;
        g *= vig;
        b *= vig;
      }

      // Organic seeded grain
      if (rng) {
        const gVal = (rng() - 0.5) * 64 * grainAmount;
        r += gVal;
        g += gVal;
        b += gVal;
      }

      dst[i] = clamp255(lerp(r0, clamp255(r), strength));
      dst[i + 1] = clamp255(lerp(g0, clamp255(g), strength));
      dst[i + 2] = clamp255(lerp(b0, clamp255(b), strength));
      dst[i + 3] = a0;
    }
  }
}

/**
 * Fast separable box blur on RGBA buffer (radius scaled to image dimensions).
 */
function boxBlurRGBA(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): Uint8ClampedArray {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Uint8ClampedArray(src.length);
  const out = new Uint8ClampedArray(src.length);
  const win = r * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    let rs = 0,
      gs = 0,
      bs = 0,
      as = 0;
    const rowOff = y * width;
    for (let k = -r; k <= r; k++) {
      const x = Math.min(width - 1, Math.max(0, k));
      const idx = (rowOff + x) * 4;
      rs += src[idx];
      gs += src[idx + 1];
      bs += src[idx + 2];
      as += src[idx + 3];
    }
    for (let x = 0; x < width; x++) {
      const idx = (rowOff + x) * 4;
      tmp[idx] = rs / win;
      tmp[idx + 1] = gs / win;
      tmp[idx + 2] = bs / win;
      tmp[idx + 3] = as / win;

      const xAdd = Math.min(width - 1, x + r + 1);
      const xRem = Math.max(0, x - r);
      const iAdd = (rowOff + xAdd) * 4;
      const iRem = (rowOff + xRem) * 4;
      rs += src[iAdd] - src[iRem];
      gs += src[iAdd + 1] - src[iRem + 1];
      bs += src[iAdd + 2] - src[iRem + 2];
      as += src[iAdd + 3] - src[iRem + 3];
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    let rs = 0,
      gs = 0,
      bs = 0,
      as = 0;
    for (let k = -r; k <= r; k++) {
      const y = Math.min(height - 1, Math.max(0, k));
      const idx = (y * width + x) * 4;
      rs += tmp[idx];
      gs += tmp[idx + 1];
      bs += tmp[idx + 2];
      as += tmp[idx + 3];
    }
    for (let y = 0; y < height; y++) {
      const idx = (y * width + x) * 4;
      out[idx] = rs / win;
      out[idx + 1] = gs / win;
      out[idx + 2] = bs / win;
      out[idx + 3] = as / win;

      const yAdd = Math.min(height - 1, y + r + 1);
      const yRem = Math.max(0, y - r);
      const iAdd = (yAdd * width + x) * 4;
      const iRem = (yRem * width + x) * 4;
      rs += tmp[iAdd] - tmp[iRem];
      gs += tmp[iAdd + 1] - tmp[iRem + 1];
      bs += tmp[iAdd + 2] - tmp[iRem + 2];
      as += tmp[iAdd + 3] - tmp[iRem + 3];
    }
  }

  return out;
}

function applyPixelEffect(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  effect: FilterSpecialEffect,
  strength: number,
  seed: number,
): void {
  const minDim = Math.max(16, Math.min(width, height));
  const rng = mulberry32(seed ^ 0x85ebca6b);

  if (effect === 'invert') {
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] === 0) continue;
      dst[i] = clamp255(lerp(src[i], 255 - src[i], strength));
      dst[i + 1] = clamp255(lerp(src[i + 1], 255 - src[i + 1], strength));
      dst[i + 2] = clamp255(lerp(src[i + 2], 255 - src[i + 2], strength));
    }
    return;
  }

  if (effect === 'solarize') {
    const thresh = 128;
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] === 0) continue;
      const sr = src[i] > thresh ? 255 - src[i] : src[i];
      const sg = src[i + 1] > thresh ? 255 - src[i + 1] : src[i + 1];
      const sb = src[i + 2] > thresh ? 255 - src[i + 2] : src[i + 2];
      dst[i] = clamp255(lerp(src[i], sr * 1.15, strength));
      dst[i + 1] = clamp255(lerp(src[i + 1], sg * 1.15, strength));
      dst[i + 2] = clamp255(lerp(src[i + 2], sb * 1.15, strength));
    }
    return;
  }

  if (effect === 'posterize') {
    const levels = Math.max(3, Math.round(lerp(10, 4, strength)));
    const step = 255 / (levels - 1);
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] === 0) continue;
      const pr = Math.round(src[i] / step) * step;
      const pg = Math.round(src[i + 1] / step) * step;
      const pb = Math.round(src[i + 2] / step) * step;
      dst[i] = clamp255(lerp(src[i], pr, strength));
      dst[i + 1] = clamp255(lerp(src[i + 1], pg, strength));
      dst[i + 2] = clamp255(lerp(src[i + 2], pb, strength));
    }
    return;
  }

  if (effect === 'pixelate') {
    const block = Math.max(2, Math.round((minDim / 28) * strength));
    for (let by = 0; by < height; by += block) {
      for (let bx = 0; bx < width; bx += block) {
        const sx = Math.min(width - 1, bx + Math.floor(block / 2));
        const sy = Math.min(height - 1, by + Math.floor(block / 2));
        const sIdx = (sy * width + sx) * 4;
        const r = src[sIdx],
          g = src[sIdx + 1],
          b = src[sIdx + 2];
        for (let y = by; y < Math.min(height, by + block); y++) {
          for (let x = bx; x < Math.min(width, bx + block); x++) {
            const idx = (y * width + x) * 4;
            dst[idx] = clamp255(lerp(src[idx], r, strength));
            dst[idx + 1] = clamp255(lerp(src[idx + 1], g, strength));
            dst[idx + 2] = clamp255(lerp(src[idx + 2], b, strength));
          }
        }
      }
    }
    return;
  }

  if (effect === 'halftone') {
    const cell = Math.max(4, Math.round(minDim / 36));
    const half = cell / 2;
    for (let cy = 0; cy < height; cy += cell) {
      for (let cx = 0; cx < width; cx += cell) {
        const sx = Math.min(width - 1, Math.floor(cx + half));
        const sy = Math.min(height - 1, Math.floor(cy + half));
        const sIdx = (sy * width + sx) * 4;
        const lum = (src[sIdx] * 0.3 + src[sIdx + 1] * 0.59 + src[sIdx + 2] * 0.11) / 255;
        const dotR = half * 1.18 * (1 - lum);

        for (let y = cy; y < Math.min(height, cy + cell); y++) {
          for (let x = cx; x < Math.min(width, cx + cell); x++) {
            const idx = (y * width + x) * 4;
            const dx = x - (cx + half);
            const dy = y - (cy + half);
            const ink = Math.hypot(dx, dy) <= dotR ? 24 : 246;
            dst[idx] = clamp255(lerp(src[idx], ink, strength));
            dst[idx + 1] = clamp255(lerp(src[idx + 1], ink, strength));
            dst[idx + 2] = clamp255(lerp(src[idx + 2], ink - 6, strength));
          }
        }
      }
    }
    return;
  }

  if (effect === 'grain') {
    const amp = 74 * strength;
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] === 0) continue;
      const g = (rng() + rng() - 1) * amp;
      dst[i] = clamp255(src[i] + g);
      dst[i + 1] = clamp255(src[i + 1] + g);
      dst[i + 2] = clamp255(src[i + 2] + g);
    }
    return;
  }

  if (effect === 'noise') {
    const amp = 92 * strength;
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] === 0) continue;
      dst[i] = clamp255(src[i] + (rng() - 0.5) * amp);
      dst[i + 1] = clamp255(src[i + 1] + (rng() - 0.5) * amp);
      dst[i + 2] = clamp255(src[i + 2] + (rng() - 0.5) * amp);
    }
    return;
  }

  if (effect === 'dust-scratches') {
    // Subtle seeded dust specks & vertical emulsion hairlines
    const speckCount = Math.max(12, Math.round((width * height) / 2800));
    const lineCount = Math.max(2, Math.round(width / 120));
    for (let s = 0; s < speckCount; s++) {
      const px = Math.floor(rng() * width);
      const py = Math.floor(rng() * height);
      const rad = rng() > 0.7 ? 2 : 1;
      const bright = rng() > 0.35 ? 245 : 32;
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const xx = px + dx,
            yy = py + dy;
          if (xx >= 0 && xx < width && yy >= 0 && yy < height) {
            const idx = (yy * width + xx) * 4;
            dst[idx] = clamp255(lerp(src[idx], bright, 0.72 * strength));
            dst[idx + 1] = clamp255(lerp(src[idx + 1], bright - 6, 0.72 * strength));
            dst[idx + 2] = clamp255(lerp(src[idx + 2], bright - 14, 0.72 * strength));
          }
        }
      }
    }
    for (let l = 0; l < lineCount; l++) {
      const lx = Math.floor(rng() * width);
      const yStart = Math.floor(rng() * height * 0.5);
      const yEnd = Math.min(height, yStart + Math.floor(height * (0.25 + rng() * 0.55)));
      const bright = rng() > 0.4 ? 235 : 42;
      for (let y = yStart; y < yEnd; y++) {
        const jitterX = Math.min(width - 1, Math.max(0, lx + (rng() > 0.85 ? 1 : 0)));
        const idx = (y * width + jitterX) * 4;
        dst[idx] = clamp255(lerp(src[idx], bright, 0.52 * strength));
        dst[idx + 1] = clamp255(lerp(src[idx + 1], bright, 0.52 * strength));
        dst[idx + 2] = clamp255(lerp(src[idx + 2], bright, 0.52 * strength));
      }
    }
    return;
  }

  if (effect === 'chromatic-aberration' || effect === 'prism') {
    const shift = Math.max(2, Math.round((minDim / 48) * strength));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const rx = Math.min(width - 1, Math.max(0, x - shift));
        const bx = Math.min(width - 1, Math.max(0, x + shift));
        const rIdx = (y * width + rx) * 4;
        const bIdx = (y * width + bx) * 4;

        let r = src[rIdx];
        let g = src[idx + 1];
        let b = src[bIdx + 2];

        if (effect === 'prism') {
          const gy = Math.min(height - 1, Math.max(0, y - Math.round(shift * 0.6)));
          const gIdx = (gy * width + x) * 4;
          g = src[gIdx + 1];
          const band = Math.sin((x / width) * Math.PI * 3 + (y / height) * Math.PI * 2);
          r = clamp255(r + band * 26 * strength);
          b = clamp255(b - band * 26 * strength);
        }

        dst[idx] = clamp255(lerp(src[idx], r, strength));
        dst[idx + 1] = clamp255(lerp(src[idx + 1], g, strength));
        dst[idx + 2] = clamp255(lerp(src[idx + 2], b, strength));
      }
    }
    return;
  }

  if (effect === 'glitch' || effect === 'vhs') {
    const sliceCount = effect === 'glitch' ? 14 : 8;
    const maxShift = Math.max(3, Math.round((width / (effect === 'glitch' ? 12 : 45)) * strength));
    const rowShifts = new Int32Array(height);
    for (let s = 0; s < sliceCount; s++) {
      const sy = Math.floor(rng() * height);
      const sh = Math.max(2, Math.floor(rng() * (height * (effect === 'glitch' ? 0.08 : 0.03))));
      const offset = Math.round((rng() - 0.5) * 2 * maxShift);
      for (let y = sy; y < Math.min(height, sy + sh); y++) {
        rowShifts[y] = offset;
      }
    }
    const rgbOff = Math.max(1, Math.round((minDim / 95) * strength));
    for (let y = 0; y < height; y++) {
      const shift = rowShifts[y];
      const scanDark = effect === 'vhs' && y % 3 === 0 ? 0.86 : 1;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const sx = Math.min(width - 1, Math.max(0, x + shift));
        const rx = Math.min(width - 1, Math.max(0, sx - rgbOff));
        const bx = Math.min(width - 1, Math.max(0, sx + rgbOff));
        const r = src[(y * width + rx) * 4] * scanDark;
        const g = src[(y * width + sx) * 4 + 1] * scanDark;
        const b = src[(y * width + bx) * 4 + 2] * scanDark;
        dst[idx] = clamp255(lerp(src[idx], r, strength));
        dst[idx + 1] = clamp255(lerp(src[idx + 1], g, strength));
        dst[idx + 2] = clamp255(lerp(src[idx + 2], b, strength));
      }
    }
    return;
  }

  if (effect === 'fisheye') {
    const cx = width / 2;
    const cy = height / 2;
    const maxR = Math.hypot(cx, cy);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / maxR;
        const dy = (y - cy) / maxR;
        const r = Math.hypot(dx, dy);
        const factor = r < 0.0001 ? 1 : Math.pow(r, 0.55) / r;
        const sx = Math.min(width - 1, Math.max(0, Math.round(cx + dx * factor * maxR * 0.72)));
        const sy = Math.min(height - 1, Math.max(0, Math.round(cy + dy * factor * maxR * 0.72)));
        const idx = (y * width + x) * 4;
        const sIdx = (sy * width + sx) * 4;
        dst[idx] = clamp255(lerp(src[idx], src[sIdx], strength));
        dst[idx + 1] = clamp255(lerp(src[idx + 1], src[sIdx + 1], strength));
        dst[idx + 2] = clamp255(lerp(src[idx + 2], src[sIdx + 2], strength));
      }
    }
    return;
  }

  if (effect === 'kaleidoscope') {
    const halfW = Math.floor(width / 2);
    const halfH = Math.floor(height / 2);
    for (let y = 0; y < height; y++) {
      const sy = y < halfH ? y : height - 1 - y;
      for (let x = 0; x < width; x++) {
        const sx = x < halfW ? x : width - 1 - x;
        const idx = (y * width + x) * 4;
        const sIdx = (sy * width + sx) * 4;
        dst[idx] = clamp255(lerp(src[idx], src[sIdx], strength));
        dst[idx + 1] = clamp255(lerp(src[idx + 1], src[sIdx + 1], strength));
        dst[idx + 2] = clamp255(lerp(src[idx + 2], src[sIdx + 2], strength));
      }
    }
    return;
  }

  if (effect === 'blur' || effect === 'gaussian-blur' || effect === 'soft-glow' || effect === 'hdr-tone') {
    const baseRadius =
      effect === 'gaussian-blur'
        ? minDim * 0.022
        : effect === 'blur'
          ? minDim * 0.015
          : effect === 'soft-glow'
            ? minDim * 0.024
            : minDim * 0.03;
    const radius = Math.max(1, Math.round(baseRadius * strength));
    let blurred = boxBlurRGBA(src, width, height, radius);
    if (effect === 'gaussian-blur') {
      blurred = boxBlurRGBA(blurred, width, height, Math.max(1, Math.round(radius * 0.7)));
    }

    if (effect === 'soft-glow') {
      // Orton-style soft bloom
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        dst[i] = clamp255(lerp(src[i], 255 - ((255 - src[i]) * (255 - blurred[i])) / 255, 0.45 * strength));
        dst[i + 1] = clamp255(lerp(src[i + 1], 255 - ((255 - src[i + 1]) * (255 - blurred[i + 1])) / 255, 0.45 * strength));
        dst[i + 2] = clamp255(lerp(src[i + 2], 255 - ((255 - src[i + 2]) * (255 - blurred[i + 2])) / 255, 0.45 * strength));
      }
    } else if (effect === 'hdr-tone') {
      // Local micro-contrast tone mapping (unsharp detail + highlight recovery)
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const dr = src[i] + (src[i] - blurred[i]) * 0.72;
        const dg = src[i + 1] + (src[i + 1] - blurred[i + 1]) * 0.72;
        const db = src[i + 2] + (src[i + 2] - blurred[i + 2]) * 0.72;
        dst[i] = clamp255(lerp(src[i], dr, strength));
        dst[i + 1] = clamp255(lerp(src[i + 1], dg, strength));
        dst[i + 2] = clamp255(lerp(src[i + 2], db, strength));
      }
    } else {
      for (let i = 0; i < src.length; i += 4) {
        dst[i] = clamp255(lerp(src[i], blurred[i], strength));
        dst[i + 1] = clamp255(lerp(src[i + 1], blurred[i + 1], strength));
        dst[i + 2] = clamp255(lerp(src[i + 2], blurred[i + 2], strength));
      }
    }
    return;
  }

  if (effect === 'motion-blur') {
    const span = Math.max(2, Math.round((minDim / 26) * strength));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let rs = 0,
          gs = 0,
          bs = 0,
          count = 0;
        for (let k = -span; k <= span; k += Math.max(1, Math.floor(span / 4))) {
          const sx = Math.min(width - 1, Math.max(0, x + k));
          const sIdx = (y * width + sx) * 4;
          rs += src[sIdx];
          gs += src[sIdx + 1];
          bs += src[sIdx + 2];
          count += 1;
        }
        const idx = (y * width + x) * 4;
        dst[idx] = clamp255(lerp(src[idx], rs / count, strength));
        dst[idx + 1] = clamp255(lerp(src[idx + 1], gs / count, strength));
        dst[idx + 2] = clamp255(lerp(src[idx + 2], bs / count, strength));
      }
    }
    return;
  }

  if (effect === 'radial-blur' || effect === 'bokeh') {
    const cx = width / 2;
    const cy = height / 2;
    const maxR = Math.hypot(cx, cy);
    const blurred = boxBlurRGBA(src, width, height, Math.max(2, Math.round(minDim * 0.022 * strength)));

    if (effect === 'bokeh') {
      // Simulated radial lens blur around edges while keeping center sharper
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const dist = Math.hypot(x - cx, y - cy) / maxR;
          const edgeBlend = Math.min(1, Math.max(0, (dist - 0.24) / 0.56)) * strength;
          const idx = (y * width + x) * 4;
          dst[idx] = clamp255(lerp(src[idx], blurred[idx], edgeBlend));
          dst[idx + 1] = clamp255(lerp(src[idx + 1], blurred[idx + 1], edgeBlend));
          dst[idx + 2] = clamp255(lerp(src[idx + 2], blurred[idx + 2], edgeBlend));
        }
      }
      return;
    }

    // Radial zoom blur
    const samples = 5;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = x - cx;
        const dy = y - cy;
        let rs = 0,
          gs = 0,
          bs = 0;
        for (let s = 0; s < samples; s++) {
          const scale = 1 - (s / samples) * 0.14 * strength;
          const sx = Math.min(width - 1, Math.max(0, Math.round(cx + dx * scale)));
          const sy = Math.min(height - 1, Math.max(0, Math.round(cy + dy * scale)));
          const sIdx = (sy * width + sx) * 4;
          rs += src[sIdx];
          gs += src[sIdx + 1];
          bs += src[sIdx + 2];
        }
        const idx = (y * width + x) * 4;
        dst[idx] = clamp255(lerp(src[idx], rs / samples, strength));
        dst[idx + 1] = clamp255(lerp(src[idx + 1], gs / samples, strength));
        dst[idx + 2] = clamp255(lerp(src[idx + 2], bs / samples, strength));
      }
    }
  }
}

/**
 * Pure ImageData filter pipeline (also usable directly in headless Vitest tests).
 */
export function applyFilterToImageData(
  imageData: ImageData,
  config: SlotFilterConfig,
): ImageData {
  const entry = getFilterById(config.filterId);
  if (entry.id === 'normal' || config.intensity <= 0) {
    return imageData;
  }

  const strength = Math.min(1, Math.max(0, config.intensity / 100));
  const { width, height, data } = imageData;
  const working = new Uint8ClampedArray(data);

  if (entry.recipe.grade) {
    applyColorGradeToBuffer(
      data,
      working,
      width,
      height,
      entry.recipe.grade,
      strength,
      config.seed,
    );
  }

  if (entry.recipe.effect && entry.recipe.effect !== 'none') {
    const afterGrade = new Uint8ClampedArray(working);
    applyPixelEffect(
      afterGrade,
      working,
      width,
      height,
      entry.recipe.effect,
      strength * (entry.recipe.effectAmount ?? 1),
      config.seed,
    );
  }

  data.set(working);
  return imageData;
}

function drawOpticalCanvasOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: FilterSpecialEffect,
  strength: number,
  seed: number,
): void {
  if (effect === 'light-leak') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const g1 = ctx.createRadialGradient(0, height * 0.2, 0, 0, height * 0.2, width * 0.85);
    g1.addColorStop(0, `rgba(255, 118, 42, ${0.72 * strength})`);
    g1.addColorStop(0.45, `rgba(255, 58, 92, ${0.34 * strength})`);
    g1.addColorStop(1, 'rgba(255, 118, 42, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, width, height);

    const g2 = ctx.createRadialGradient(width, height * 0.88, 0, width, height * 0.88, width * 0.6);
    g2.addColorStop(0, `rgba(255, 206, 78, ${0.46 * strength})`);
    g2.addColorStop(1, 'rgba(255, 206, 78, 0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    return;
  }

  if (effect === 'sun-flare') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const fx = width * 0.82;
    const fy = height * 0.16;
    const r = Math.max(width, height) * 0.8;
    const grad = ctx.createRadialGradient(fx, fy, 0, fx, fy, r);
    grad.addColorStop(0, `rgba(255, 252, 224, ${0.88 * strength})`);
    grad.addColorStop(0.18, `rgba(255, 214, 112, ${0.55 * strength})`);
    grad.addColorStop(0.5, `rgba(255, 152, 68, ${0.22 * strength})`);
    grad.addColorStop(1, 'rgba(255, 152, 68, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Secondary lens flare rings
    const orbs = [
      { t: 0.38, r: width * 0.09, color: `rgba(255, 196, 112, ${0.24 * strength})` },
      { t: 0.62, r: width * 0.055, color: `rgba(130, 218, 255, ${0.22 * strength})` },
      { t: 0.84, r: width * 0.12, color: `rgba(255, 148, 92, ${0.18 * strength})` },
    ];
    for (const orb of orbs) {
      const ox = lerp(fx, width * 0.18, orb.t);
      const oy = lerp(fy, height * 0.82, orb.t);
      ctx.fillStyle = orb.color;
      ctx.beginPath();
      ctx.arc(ox, oy, orb.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (effect === 'bokeh') {
    const rng = mulberry32(seed ^ 0x27d4eb2d);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const count = 14;
    for (let i = 0; i < count; i++) {
      const angle = rng() * Math.PI * 2;
      const dist = 0.34 + rng() * 0.28;
      const ox = width * 0.5 + Math.cos(angle) * width * dist;
      const oy = height * 0.5 + Math.sin(angle) * height * dist;
      const rad = Math.min(width, height) * (0.045 + rng() * 0.065);
      const warm = rng() > 0.45;
      ctx.fillStyle = warm
        ? `rgba(255, 224, 152, ${0.26 * strength})`
        : `rgba(182, 226, 255, ${0.24 * strength})`;
      ctx.beginPath();
      ctx.arc(ox, oy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Applies the unified filter pipeline in-place on any HTMLCanvasElement
 * (thumbnails, live camera composite, review preview, and full-res export).
 */
export function applyFilterToCanvas(
  canvas: HTMLCanvasElement,
  config: SlotFilterConfig,
): void {
  const entry = getFilterById(config.filterId);
  if (entry.id === 'normal' || config.intensity <= 0) return;

  const ctx = canvas.getContext('2d');
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) return;

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyFilterToImageData(imgData, config);
  ctx.putImageData(imgData, 0, 0);

  if (entry.recipe.effect) {
    const strength = Math.min(1, Math.max(0, config.intensity / 100));
    drawOpticalCanvasOverlay(
      ctx,
      canvas.width,
      canvas.height,
      entry.recipe.effect,
      strength,
      config.seed,
    );
  }
}

export function renderFilteredSampleCanvas(
  sourceCanvas: HTMLCanvasElement,
  config: SlotFilterConfig,
): HTMLCanvasElement {
  const out = getScratchCanvas(sourceCanvas.width, sourceCanvas.height);
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, out.width, out.height);
    ctx.drawImage(sourceCanvas, 0, 0);
    applyFilterToCanvas(out, config);
  }
  return out;
}

export { getScratchCanvas, releaseScratchCanvas };

/** Strength of the correction; higher values draw visible halos around edges. */
const AMOUNT = 0.7;
/** Differences up to this many levels are noise or skin texture, and stay as they are. */
const THRESHOLD = 2;

/** Unsharp mask on brightness only, so edges get crisper without coloured fringes. */
export function sharpenPixels(data: Uint8ClampedArray, width: number, height: number): void {
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  // Gaussian blur of about 1 px: 1-4-6-4-1, horizontally then vertically.
  const blur = (source: Float32Array, length: number, step: number, at: (i: number) => number) => {
    const out = new Float32Array(source.length);
    for (let i = 0; i < source.length; i++) {
      const pos = at(i);
      const pick = (offset: number) =>
        source[i + (Math.min(length - 1, Math.max(0, pos + offset)) - pos) * step];
      out[i] = (pick(-2) + pick(2) + 4 * (pick(-1) + pick(1)) + 6 * source[i]) / 16;
    }
    return out;
  };
  const rows = blur(luma, width, 1, (i) => i % width);
  const blurred = blur(rows, height, width, (i) => Math.floor(i / width));

  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    const detail = luma[i] - blurred[i];
    if (Math.abs(detail) <= THRESHOLD) continue;
    const boost = detail * AMOUNT;
    data[p] += boost;
    data[p + 1] += boost;
    data[p + 2] += boost;
  }
}

export function sharpenCanvas(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const image = ctx.getImageData(0, 0, width, height);
  sharpenPixels(image.data, width, height);
  ctx.putImageData(image, 0, 0);
}

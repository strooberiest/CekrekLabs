export interface PreviewSourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Draws the lightweight confirmation preview in its final visual orientation.
 * The untouched original remains unmirrored and the compositor uses metadata to
 * apply the same orientation once for HD gallery/export output.
 */
export function drawOrientedPreview(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceRect: PreviewSourceRect,
  outputWidth: number,
  outputHeight: number,
  mirrored: boolean,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, outputWidth, outputHeight);
  if (mirrored) {
    ctx.translate(outputWidth, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(
    source,
    sourceRect.sx,
    sourceRect.sy,
    sourceRect.sw,
    sourceRect.sh,
    0,
    0,
    outputWidth,
    outputHeight,
  );
  ctx.restore();
}

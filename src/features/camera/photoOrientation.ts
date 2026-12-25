export interface PreviewSourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/** Draws the camera preview in its original, non-mirrored orientation. */
export function drawCameraPreview(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceRect: PreviewSourceRect,
  outputWidth: number,
  outputHeight: number,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, outputWidth, outputHeight);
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

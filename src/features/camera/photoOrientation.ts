export interface PreviewSourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/** Draws the customer-facing camera preview in a fixed mirror orientation. */
export function drawMirroredCameraPreview(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceRect: PreviewSourceRect,
  outputWidth: number,
  outputHeight: number,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, outputWidth, outputHeight);
  ctx.translate(outputWidth, 0);
  ctx.scale(-1, 1);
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

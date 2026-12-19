/**
 * SUN Crack 'N Share 4R Dual-Strip Print Sheet Composer
 *
 * Physical paper: 4R = 4 × 6 inches (pre-perforated vertically down the middle
 * into two identical 2 × 6 inch photo strips).
 * Native 300 DPI canvas: 1200 × 1800 px.
 *
 * This 4R dual-strip layout is used for BOTH silent printing to Epson L3110
 * and the final digital framed photo (`Framed-Photo.png`) in the Private QR Gallery.
 */

export const SHEET_4R_WIDTH = 1200;
export const SHEET_4R_HEIGHT = 1800;

export interface StripPlacementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DualStrip4RLayout {
  sheetWidth: number;
  sheetHeight: number;
  leftStrip: StripPlacementRect;
  rightStrip: StripPlacementRect;
}

/**
 * Pure placement geometry placing two identical copies of the final photostrip
 * cleanly inside the left (0..600) and right (600..1200) halves of a 4R sheet.
 * Preserves exact original strip aspect ratio without stretching or clipping.
 */
export function computeDualStrip4RLayout(
  stripWidth: number,
  stripHeight: number,
  sheetWidth = SHEET_4R_WIDTH,
  sheetHeight = SHEET_4R_HEIGHT,
): DualStrip4RLayout {
  const safeW = Math.max(1, stripWidth);
  const safeH = Math.max(1, stripHeight);
  const halfW = sheetWidth / 2;

  // Small safe margin for clean crack-'n-share perforation & Epson L3110 edge tolerances
  const padX = Math.round(halfW * 0.015); // ~9px per side
  const padY = Math.round(sheetHeight * 0.01); // ~18px top/bottom
  const availW = halfW - padX * 2;
  const availH = sheetHeight - padY * 2;

  const scale = Math.min(availW / safeW, availH / safeH);
  const drawW = Math.round(safeW * scale);
  const drawH = Math.round(safeH * scale);

  const offsetX = Math.round((halfW - drawW) / 2);
  const offsetY = Math.round((sheetHeight - drawH) / 2);

  return {
    sheetWidth,
    sheetHeight,
    leftStrip: {
      x: offsetX,
      y: offsetY,
      width: drawW,
      height: drawH,
    },
    rightStrip: {
      x: halfW + offsetX,
      y: offsetY,
      width: drawW,
      height: drawH,
    },
  };
}

/**
 * Returns the exact pixel dimensions available to one strip on the final 4R sheet.
 * Final compositing must render directly at this size instead of first rendering at
 * a low-resolution frame asset size and enlarging the flattened result afterwards.
 */
export function computePrintStripRenderSize(
  stripWidth: number,
  stripHeight: number,
): { width: number; height: number } {
  const { leftStrip } = computeDualStrip4RLayout(stripWidth, stripHeight);
  return { width: leftStrip.width, height: leftStrip.height };
}

/**
 * Composes two identical HD copies of `stripCanvas` onto a 1200×1800px 4R sheet.
 */
export function composeDualStrip4RCanvas(stripCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const layout = computeDualStrip4RLayout(stripCanvas.width, stripCanvas.height);

  const sheet = document.createElement('canvas');
  sheet.width = layout.sheetWidth;
  sheet.height = layout.sheetHeight;

  const ctx = sheet.getContext('2d');
  if (!ctx) {
    throw new Error('2D Canvas context unavailable for 4R print sheet layout.');
  }

  // Crisp white glossy photo paper base
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const { leftStrip, rightStrip } = layout;
  ctx.drawImage(stripCanvas, leftStrip.x, leftStrip.y, leftStrip.width, leftStrip.height);
  ctx.drawImage(stripCanvas, rightStrip.x, rightStrip.y, rightStrip.width, rightStrip.height);

  return sheet;
}

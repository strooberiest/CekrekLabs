import { SHEET_4R_HEIGHT, SHEET_4R_WIDTH } from './layout4R';

const PX_PER_MM = 300 / 25.4;

/** A 4R sheet that shows how many millimetres the printer cuts off, its scale and its colours. */
export function createTestSheet(): string {
  const canvas = document.createElement('canvas');
  canvas.width = SHEET_4R_WIDTH;
  canvas.height = SHEET_4R_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Lembar tes tidak bisa dibuat.');
  const half = SHEET_4R_WIDTH / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#0A7CC4';
  ctx.fillRect(0, 0, half, SHEET_4R_HEIGHT);
  ctx.fillStyle = '#E52420';
  ctx.fillRect(half, 0, half, SHEET_4R_HEIGHT);

  // One line per millimetre: the lowest number still on the paper is the crop.
  ctx.font = 'bold 26px sans-serif';
  ctx.lineWidth = 2;
  for (let mm = 1; mm <= 8; mm += 1) {
    const inset = mm * PX_PER_MM;
    ctx.strokeStyle = '#FFFFFF';
    ctx.strokeRect(inset, inset, SHEET_4R_WIDTH - 2 * inset, SHEET_4R_HEIGHT - 2 * inset);
  }
  for (let mm = 1; mm <= 8; mm += 1) {
    const inset = mm * PX_PER_MM;
    const along = 150 + mm * 40;
    const spots = [
      [along, inset],
      [along, SHEET_4R_HEIGHT - inset],
      [inset, along + 150],
      [SHEET_4R_WIDTH - inset, along + 150],
    ];
    for (const [x, y] of spots) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(x - 13, y - 13, 26, 26);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(String(mm), x, y);
    }
  }

  const square = 40 * PX_PER_MM;
  ctx.fillRect(half / 2 - square / 2, 900, square, square);
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText('40 mm', half / 2, 900 + square / 2);

  ['#000000', '#555555', '#AAAAAA', '#FFFFFF'].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(660 + i * 110, 900, 110, 200);
  });
  ['#F5C9A6', '#C68642', '#8D5524', '#219B20'].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(660 + i * 110, 1150, 110, 200);
  });
  return canvas.toDataURL('image/png');
}

/**
 * Generates clearly labeled transparent RGBA PNG development placeholder frames
 * in public/frames/ using only Node.js built-in zlib (zero external deps).
 *
 * Replace these with the project owner's original PNG files and update
 * src/data/frames.json accordingly.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.resolve(process.cwd(), 'public/frames');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Minimal 5x7 pixel font for crisp "DEV PLACEHOLDER" watermark in bottom bar
const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10001', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10001', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['10010', '10010', '10010', '11111', '00010', '00010', '00010'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawText(rgba, width, height, text, centerX, startY, scale, color) {
  const upper = text.toUpperCase();
  const charW = 6 * scale;
  const totalW = upper.length * charW - scale;
  let cursorX = Math.round(centerX - totalW / 2);

  for (const ch of upper) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = cursorX + gx * scale + sx;
            const py = startY + gy * scale + sy;
            if (px < 0 || py < 0 || px >= width || py >= height) continue;
            const idx = (py * width + px) * 4;
            rgba[idx] = color[0];
            rgba[idx + 1] = color[1];
            rgba[idx + 2] = color[2];
            rgba[idx + 3] = 255;
          }
        }
      }
    }
    cursorX += charW;
  }
}

function generateFrame(spec) {
  const { file, width, height, bg, accent, textColor, label, slots } = spec;
  const rgba = Buffer.alloc(width * height * 4);

  // Fill solid background
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = bg[0];
    rgba[i * 4 + 1] = bg[1];
    rgba[i * 4 + 2] = bg[2];
    rgba[i * 4 + 3] = 255;
  }

  // Subtle top & bottom accent stripe
  const barH = 14;
  for (let y = 0; y < barH; y++) {
    for (let x = 0; x < width; x++) {
      const topIdx = (y * width + x) * 4;
      const botIdx = ((height - 1 - y) * width + x) * 4;
      for (const idx of [topIdx, botIdx]) {
        rgba[idx] = accent[0];
        rgba[idx + 1] = accent[1];
        rgba[idx + 2] = accent[2];
        rgba[idx + 3] = 255;
      }
    }
  }

  // Cut out transparent photo slots + 4px crisp border around each slot
  for (const s of slots) {
    const border = 4;
    for (let y = s.y - border; y < s.y + s.height + border; y++) {
      for (let x = s.x - border; x < s.x + s.width + border; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const idx = (y * width + x) * 4;
        const inside = x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height;
        if (inside) {
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 0;
        } else {
          rgba[idx] = accent[0];
          rgba[idx + 1] = accent[1];
          rgba[idx + 2] = accent[2];
          rgba[idx + 3] = 255;
        }
      }
    }
  }

  // Stamp clear DEV PLACEHOLDER label in the bottom footer area
  const maxSlotBottom = Math.max(...slots.map((s) => s.y + s.height));
  const footerCenterY = Math.round(maxSlotBottom + (height - barH - maxSlotBottom) / 2);
  const scale = width >= 1000 ? 4 : 3;
  drawText(rgba, width, height, label, width / 2, footerCenterY - 14 * (scale / 3), scale, textColor);
  drawText(
    rgba,
    width,
    height,
    'DEV PLACEHOLDER',
    width / 2,
    footerCenterY + 12 * (scale / 3),
    Math.max(2, scale - 1),
    accent,
  );

  const png = encodePNG(width, height, rgba);
  const outPath = path.join(OUT_DIR, file);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${width}x${height}, ${slots.length} slots)`);
}

const FIXTURES = [
  {
    file: 'classic-4-strip-dev.png',
    width: 600,
    height: 1800,
    bg: [255, 249, 232], // Cream
    accent: [230, 56, 50], // Brick Red
    textColor: [34, 34, 34],
    label: 'CLASSIC 4-STRIP',
    slots: [
      { x: 40, y: 40, width: 520, height: 380 },
      { x: 40, y: 450, width: 520, height: 380 },
      { x: 40, y: 860, width: 520, height: 380 },
      { x: 40, y: 1270, width: 520, height: 380 },
    ],
  },
  {
    file: 'trio-3-strip-dev.png',
    width: 600,
    height: 1420,
    bg: [255, 249, 232],
    accent: [8, 123, 184], // Brick Blue
    textColor: [34, 34, 34],
    label: 'TRIO 3-STRIP',
    slots: [
      { x: 40, y: 40, width: 520, height: 390 },
      { x: 40, y: 460, width: 520, height: 390 },
      { x: 40, y: 880, width: 520, height: 390 },
    ],
  },
  {
    file: 'duo-2-strip-dev.png',
    width: 600,
    height: 1040,
    bg: [255, 249, 232],
    accent: [41, 153, 76], // Brick Green
    textColor: [34, 34, 34],
    label: 'DUO 2-STRIP',
    slots: [
      { x: 40, y: 40, width: 520, height: 420 },
      { x: 40, y: 490, width: 520, height: 420 },
    ],
  },
  {
    file: 'grid-2x2-dev.png',
    width: 1200,
    height: 1500,
    bg: [34, 34, 34], // Matte Black
    accent: [244, 197, 33], // Brick Yellow
    textColor: [255, 249, 232],
    label: 'STUDIO 2X2 GRID',
    slots: [
      { x: 50, y: 50, width: 530, height: 610 },
      { x: 620, y: 50, width: 530, height: 610 },
      { x: 50, y: 700, width: 530, height: 610 },
      { x: 620, y: 700, width: 530, height: 610 },
    ],
  },
  {
    file: 'wide-2-duo-dev.png',
    width: 1200,
    height: 900,
    bg: [244, 197, 33], // Brick Yellow
    accent: [34, 34, 34],
    textColor: [34, 34, 34],
    label: 'WIDE DUO 2-SHOT',
    slots: [
      { x: 50, y: 50, width: 530, height: 700 },
      { x: 620, y: 50, width: 530, height: 700 },
    ],
  },
];

for (const fixture of FIXTURES) {
  generateFrame(fixture);
}

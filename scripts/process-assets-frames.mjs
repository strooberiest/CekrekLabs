/**
 * Processes all original PNG frames in assets/bingkai/ without modifying source files:
 * - Reads exact native dimensions & detects Canva sky/cloud/hill or solid-black photo slots
 * - Removes ONLY placeholder pixels inside each slot to alpha = 0
 *   while preserving characters, stickers, dividers, and frame borders 100% intact
 * - Writes processed transparent-slot PNGs to public/frames/
 * - Generates validated src/data/frames.json manifest with categories, subcategories & tags
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const argSrcIdx = process.argv.indexOf('--src');
const SRC_DIR = path.resolve(
  process.cwd(),
  argSrcIdx >= 0 && process.argv[argSrcIdx + 1] ? process.argv[argSrcIdx + 1] : 'assets/bingkai-v2',
);
const OUT_DIR = path.resolve(process.cwd(), 'public/frames');
const MANIFEST_PATH = path.resolve(process.cwd(), 'src/data/frames.json');

fs.mkdirSync(OUT_DIR, { recursive: true });

// Clear previous public/frames/*.png so only assets/bingkai/ frames are active
for (const f of fs.readdirSync(OUT_DIR)) {
  if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT_DIR, f));
}

function readPNG(filePath) {
  const buf = fs.readFileSync(filePath);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let palette = null;
  let trns = null;
  const idats = [];

  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idats.push(data);
    }
    offset += 12 + len;
  }

  if (bitDepth !== 8) {
    throw new Error(`Unsupported bitDepth ${bitDepth} in ${filePath}`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idats));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = width * bpp;
  const pixels = Buffer.alloc(height * stride);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const rowStart = y * stride;
    const rawRow = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const v = raw[rawRow + x];
      const a = x >= bpp ? pixels[rowStart + x - bpp] : 0;
      const b = y > 0 ? pixels[rowStart - stride + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[rowStart - stride + x - bpp] : 0;
      let out = v;
      if (f === 1) out = (v + a) & 255;
      else if (f === 2) out = (v + b) & 255;
      else if (f === 3) out = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) out = (v + paeth(a, b, c)) & 255;
      pixels[rowStart + x] = out;
    }
  }

  // Convert to unified RGBA
  const rgba = Buffer.alloc(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    if (colorType === 6) {
      rgba[p * 4] = pixels[p * 4];
      rgba[p * 4 + 1] = pixels[p * 4 + 1];
      rgba[p * 4 + 2] = pixels[p * 4 + 2];
      rgba[p * 4 + 3] = pixels[p * 4 + 3];
    } else if (colorType === 2) {
      rgba[p * 4] = pixels[p * 3];
      rgba[p * 4 + 1] = pixels[p * 3 + 1];
      rgba[p * 4 + 2] = pixels[p * 3 + 2];
      rgba[p * 4 + 3] = 255;
    } else if (colorType === 3 && palette) {
      const idx = pixels[p];
      rgba[p * 4] = palette[idx * 3];
      rgba[p * 4 + 1] = palette[idx * 3 + 1];
      rgba[p * 4 + 2] = palette[idx * 3 + 2];
      rgba[p * 4 + 3] = trns && idx < trns.length ? trns[idx] : 255;
    } else {
      const g = pixels[p * bpp];
      rgba[p * 4] = g;
      rgba[p * 4 + 1] = g;
      rgba[p * 4 + 2] = g;
      rgba[p * 4 + 3] = bpp === 2 ? pixels[p * bpp + 1] : 255;
    }
  }

  return { width, height, rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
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
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Strict detector for Canva placeholder sky-blue gradient + light/dark green hills.
// For 664x1992 frames, keep strict bounds (never eats pale-blue frame borders like 185,240,252).
// For 213x638 strips, tolerate subtle Canva template color grading & brighter cyan sky.
function isCanvaSkyOrHill(r, g, b, a, relaxedSmallStrip = false) {
  if (a < 200) return false;
  if (relaxedSmallStrip) {
    const isSky = b >= 220 && g >= 200 && r >= 120 && r <= 248 && b - r >= 8 && b >= g - 2;
    const isLightHill = g >= 150 && r >= 100 && r <= 220 && b >= 45 && b <= 165 && g - b >= 40 && g >= r + 6;
    const isDarkHill = g >= 95 && g <= 195 && r >= 65 && r <= 165 && b <= 90 && g - r >= 12 && g - b >= 50;
    return isSky || isLightHill || isDarkHill;
  }
  const isSky = b >= 253 && g >= 230 && r >= 194 && r <= 246 && b - r >= 9 && b >= g;
  const isLightHill = g >= 170 && r >= 140 && r <= 218 && b >= 60 && b <= 165 && g - b >= 55 && g >= r + 10;
  const isDarkHill = g >= 110 && g <= 190 && r >= 80 && r <= 160 && b <= 70 && g - r >= 14 && g - b >= 75;
  return isSky || isLightHill || isDarkHill;
}

// Includes pure white clouds & ultra-pale sky horizon ONLY during flood-fill inside a slot
function isCanvaCloud(r, g, b, a) {
  if (a < 200) return false;
  const isWhiteCloud = r >= 242 && g >= 242 && b >= 242 && Math.abs(r - b) <= 10;
  const isPaleHorizon = b >= 252 && g >= 240 && r >= 225 && b - r >= 4;
  return isWhiteCloud || isPaleHorizon;
}

function detectAndProcessSlots(width, height, rgba) {
  // 1) Find Canva sky+hill connected components (adaptive step for 213x638 vs 664x1992 frames)
  const relaxedSmallStrip = width <= 320;
  const step = relaxedSmallStrip ? 1 : 2;
  const gw = Math.ceil(width / step);
  const gh = Math.ceil(height / step);
  const minGridCount = Math.max(250, Math.floor(gw * gh * 0.014));
  const mask = new Uint8Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const y = Math.min(height - 1, gy * step);
    for (let gx = 0; gx < gw; gx++) {
      const x = Math.min(width - 1, gx * step);
      const p = (y * width + x) * 4;
      if (isCanvaSkyOrHill(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3], relaxedSmallStrip)) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  const visited = new Uint8Array(gw * gh);
  const rawSlots = [];
  const queue = new Int32Array(gw * gh);

  for (let i = 0; i < gw * gh; i++) {
    if (!mask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let minX = gw;
    let maxX = 0;
    let minY = gh;
    let maxY = 0;
    let count = 0;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % gw;
      const cy = (cur / gw) | 0;
      count++;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      for (const nb of [cur - 1, cur + 1, cur - gw, cur + gw]) {
        if (nb < 0 || nb >= gw * gh || visited[nb] || !mask[nb]) continue;
        if (Math.abs((nb % gw) - cx) > 1) continue;
        visited[nb] = 1;
        queue[tail++] = nb;
      }
    }

    const w = (maxX - minX + 1) * step;
    const h = (maxY - minY + 1) * step;
    if (w >= width * 0.25 && h >= height * 0.09 && count >= minGridCount) {
      rawSlots.push({
        x: Math.max(0, minX * step - 2),
        y: Math.max(0, minY * step - 2),
        width: Math.min(width - Math.max(0, minX * step - 2), w + 4),
        height: Math.min(height - Math.max(0, minY * step - 2), h + 4),
      });
    }
  }

  // Merge components that belong to the same slot (e.g., if an idol splits a slot in two)
  const merged = [];
  rawSlots.sort((a, b) => (Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x));
  for (const s of rawSlots) {
    const overlap = merged.find((m) => {
      const yOverlap = Math.min(m.y + m.height, s.y + s.height) - Math.max(m.y, s.y);
      const xDist = Math.max(0, Math.max(m.x, s.x) - Math.min(m.x + m.width, s.x + s.width));
      return yOverlap > Math.min(m.height, s.height) * 0.5 && xDist < width * 0.35;
    });
    if (overlap) {
      const nx = Math.min(overlap.x, s.x);
      const ny = Math.min(overlap.y, s.y);
      const nx2 = Math.max(overlap.x + overlap.width, s.x + s.width);
      const ny2 = Math.max(overlap.y + overlap.height, s.y + s.height);
      overlap.x = nx;
      overlap.y = ny;
      overlap.width = nx2 - nx;
      overlap.height = ny2 - ny;
    } else {
      merged.push({ ...s });
    }
  }

  // If no Canva sky/hill slots found, check for solid-black slots (e.g. POLKADOTS 4) or transparent alpha openings
  if (merged.length === 0) {
    const findByMask = (predicate, cutToTransparent) => {
      const tMask = new Uint8Array(gw * gh);
      for (let gy = 0; gy < gh; gy++) {
        const y = Math.min(height - 1, gy * step);
        for (let gx = 0; gx < gw; gx++) {
          const x = Math.min(width - 1, gx * step);
          const p = (y * width + x) * 4;
          if (predicate(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3])) tMask[gy * gw + gx] = 1;
        }
      }
      const tVis = new Uint8Array(gw * gh);
      const found = [];
      for (let i = 0; i < gw * gh; i++) {
        if (!tMask[i] || tVis[i]) continue;
        let head = 0;
        let tail = 0;
        queue[tail++] = i;
        tVis[i] = 1;
        let minX = gw;
        let maxX = 0;
        let minY = gh;
        let maxY = 0;
        let count = 0;
        let touchesEdge = false;
        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % gw;
          const cy = (cur / gw) | 0;
          count++;
          if (cx === 0 || cy === 0 || cx === gw - 1 || cy === gh - 1) touchesEdge = true;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
          for (const nb of [cur - 1, cur + 1, cur - gw, cur + gw]) {
            if (nb < 0 || nb >= gw * gh || tVis[nb] || !tMask[nb]) continue;
            if (Math.abs((nb % gw) - cx) > 1) continue;
            tVis[nb] = 1;
            queue[tail++] = nb;
          }
        }
        const w = (maxX - minX + 1) * step;
        const h = (maxY - minY + 1) * step;
        if (!touchesEdge && w >= width * 0.25 && h >= height * 0.09 && count >= minGridCount) {
          const boxX = minX * step;
          const boxY = minY * step;
          // Split vertically if a horizontal light/dashed divider separates stacked slots (e.g. POLKADOTS 4)
          const subRanges = [];
          let segStart = -1;
          for (let y = boxY; y < boxY + h; y++) {
            let matchRow = 0;
            for (let x = boxX; x < boxX + w; x++) {
              const p = (y * width + x) * 4;
              if (predicate(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3])) matchRow++;
            }
            const ratio = matchRow / Math.max(1, w);
            if (ratio >= 0.72) {
              if (segStart === -1) segStart = y;
            } else if (segStart !== -1) {
              if (y - segStart >= height * 0.08) {
                subRanges.push({ y0: segStart, y1: y });
              }
              segStart = -1;
            }
          }
          if (segStart !== -1 && boxY + h - segStart >= height * 0.08) {
            subRanges.push({ y0: segStart, y1: boxY + h });
          }

          if (subRanges.length > 1) {
            for (const sr of subRanges) {
              found.push({ x: boxX, y: sr.y0, width: w, height: sr.y1 - sr.y0 });
            }
          } else {
            found.push({ x: boxX, y: boxY, width: w, height: h });
          }
        }
      }
      if (cutToTransparent && found.length > 0) {
        for (const s of found) {
          for (let y = s.y; y < s.y + s.height; y++) {
            for (let x = s.x; x < s.x + s.width; x++) {
              const p = (y * width + x) * 4;
              if (predicate(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3])) {
                rgba[p + 3] = 0;
              }
            }
          }
        }
      }
      found.sort((a, b) => (Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x));
      return found;
    };

    // Try transparent slots first, then solid-black slots
    let fallback = findByMask((_r, _g, _b, a) => a < 40, false);
    if (fallback.length === 0) {
      fallback = findByMask((r, g, b, a) => a > 200 && r < 22 && g < 22 && b < 22, true);
    }
    return { slots: fallback, processedCanva: fallback.length > 0 };
  }

  // Split vertically touching Canva slots (e.g. y2k.png where green hill directly touches next slot's blue sky)
  const splitMerged = [];
  for (const s of merged) {
    if (s.height > s.width * 1.35) {
      const cuts = [s.y];
      const minBandH = Math.max(40, Math.floor(height * 0.12));
      for (let y = s.y + minBandH; y < s.y + s.height - minBandH; y++) {
        let prevGreen = 0;
        let nextBlue = 0;
        const sampleW = Math.max(1, Math.floor(s.width / 2));
        for (let lx = 0; lx < s.width; lx += 2) {
          const pPrev = ((y - 2) * width + (s.x + lx)) * 4;
          const pNext = ((y + 2) * width + (s.x + lx)) * 4;
          if (rgba[pPrev + 1] > rgba[pPrev + 2] + 40 && rgba[pPrev + 1] >= rgba[pPrev] + 8) prevGreen++;
          if (rgba[pNext + 2] >= 220 && rgba[pNext + 2] > rgba[pNext] + 8) nextBlue++;
        }
        if (prevGreen / sampleW > 0.55 && nextBlue / sampleW > 0.55) {
          if (y - cuts[cuts.length - 1] >= minBandH) {
            cuts.push(y);
          }
        }
      }
      cuts.push(s.y + s.height);
      if (cuts.length > 2) {
        for (let i = 0; i < cuts.length - 1; i++) {
          splitMerged.push({
            x: s.x,
            y: cuts[i],
            width: s.width,
            height: cuts[i + 1] - cuts[i],
          });
        }
        continue;
      }
    }
    splitMerged.push(s);
  }
  merged.length = 0;
  merged.push(...splitMerged);

  // Normalize all slots in a vertical strip to the widest slot's X/width if they are aligned
  if (merged.length >= 2) {
    const xs = merged.map((s) => s.x);
    const x2s = merged.map((s) => s.x + s.width);
    const spreadX = Math.max(...xs) - Math.min(...xs);
    const spreadX2 = Math.max(...x2s) - Math.min(...x2s);
    if (spreadX < 24 && spreadX2 < 24) {
      const commonX = Math.min(...xs);
      const commonX2 = Math.max(...x2s);
      for (const s of merged) {
        s.x = commonX;
        s.width = commonX2 - commonX;
      }
    }
  }

  // 2) Surgically remove Canva sky/cloud/hill pixels inside each slot to alpha = 0
  for (const s of merged) {
    const sw = s.width;
    const sh = s.height;
    const vis = new Uint8Array(sw * sh);
    const rem = new Uint8Array(sw * sh);
    const q = new Int32Array(sw * sh);
    let head = 0;
    let tail = 0;

    // Seed with unmistakable Canva sky/hill pixels inside the slot
    for (let ly = 0; ly < sh; ly++) {
      for (let lx = 0; lx < sw; lx++) {
        const idx = ly * sw + lx;
        const p = ((s.y + ly) * width + (s.x + lx)) * 4;
        if (isCanvaSkyOrHill(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3], relaxedSmallStrip)) {
          vis[idx] = 1;
          q[tail++] = idx;
        }
      }
    }

    // Flood-fill into connected white clouds & soft sky edges
    while (head < tail) {
      const cur = q[head++];
      rem[cur] = 1;
      const lx = cur % sw;
      const ly = (cur / sw) | 0;
      const nbs = [];
      if (lx > 0) nbs.push(cur - 1);
      if (lx < sw - 1) nbs.push(cur + 1);
      if (ly > 0) nbs.push(cur - sw);
      if (ly < sh - 1) nbs.push(cur + sw);
      for (const nb of nbs) {
        if (vis[nb]) continue;
        const nx = nb % sw;
        const ny = (nb / sw) | 0;
        const p = ((s.y + ny) * width + (s.x + nx)) * 4;
        if (
          isCanvaSkyOrHill(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3], relaxedSmallStrip) ||
          isCanvaCloud(rgba[p], rgba[p + 1], rgba[p + 2], rgba[p + 3])
        ) {
          vis[nb] = 1;
          q[tail++] = nb;
        }
      }
    }

    for (let ly = 0; ly < sh; ly++) {
      for (let lx = 0; lx < sw; lx++) {
        if (rem[ly * sw + lx]) {
          rgba[((s.y + ly) * width + (s.x + lx)) * 4 + 3] = 0;
        }
      }
    }

    // 2-pass cleanup of isolated 1px green/blue hill-sky transition fringe lines
    for (let pass = 0; pass < 2; pass++) {
      const toClear = [];
      for (let ly = 0; ly < sh; ly++) {
        for (let lx = 0; lx < sw; lx++) {
          const p = ((s.y + ly) * width + (s.x + lx)) * 4;
          if (rgba[p + 3] === 0) continue;
          let trans = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = lx + dx;
              const ny = ly + dy;
              if (nx >= 0 && nx < sw && ny >= 0 && ny < sh) {
                if (rgba[((s.y + ny) * width + (s.x + nx)) * 4 + 3] === 0) trans++;
              }
            }
          }
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          const isGreenOrSkyFringe = (g > b + 20 && g > r - 5) || (b > r + 10 && b > 190);
          if (trans >= 6 || (trans >= 4 && isGreenOrSkyFringe)) {
            toClear.push(p);
          }
        }
      }
      for (const p of toClear) rgba[p + 3] = 0;
    }
  }

  merged.sort((a, b) => (Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x));
  return { slots: merged, processedCanva: true };
}

function classifyFrame(filename) {
  const base = filename.replace(/\.png$/i, '');
  const lower = base.toLowerCase();

  let category = 'Basic';
  let subcategory = 'Classic';
  let brickColor = 'blue';
  let tags = [];

  if (
    lower.includes('unmuh') ||
    lower.includes('ilkom') ||
    lower.includes('hukum') ||
    lower.includes('ksda') ||
    lower.includes('kriminologi') ||
    lower.includes('manajemen') ||
    lower.includes('matematika') ||
    lower.includes('pgsd') ||
    lower.includes('pjkr') ||
    lower.includes('pendidikan jasmani') ||
    lower.includes('english') ||
    lower.includes('wirausaha') ||
    lower.includes('startup')
  ) {
    category = 'Campus';
    if (lower.includes('unmuh')) subcategory = 'UNMUH Babel';
    else if (lower.includes('ilkom')) subcategory = 'Ilmu Komputer';
    else if (lower.includes('hukum')) subcategory = 'Hukum Bisnis';
    else if (lower.includes('manajemen') || lower.includes('wirausaha') || lower.includes('startup'))
      subcategory = 'Bisnis & Manajemen';
    else if (lower.includes('pjkr') || lower.includes('pendidikan jasmani') || lower.includes('pgsd'))
      subcategory = 'Pendidikan';
    else subcategory = 'Prodi';

    brickColor = lower.includes('red') || lower.includes('hukum')
      ? 'red'
      : lower.includes('yellow') || lower.includes('wirausaha')
        ? 'yellow'
        : lower.includes('green') || lower.includes('ksda')
          ? 'green'
          : 'blue';
    tags = ['campus', 'unmuh', 'prodi', 'photostrip'];
  } else if (lower.includes('graduation')) {
    category = 'Graduation';
    subcategory = lower.includes('blue') ? 'Blue Edition' : 'Celebration';
    brickColor = lower.includes('red')
      ? 'red'
      : lower.includes('yellow')
        ? 'yellow'
        : 'blue';
    tags = ['graduation', 'celebration', 'happy graduation'];
  } else if (lower.includes('minion') || lower.includes('toy story') || lower.includes('manga')) {
    category = 'Character';
    if (lower.includes('minion')) {
      subcategory = 'Minions';
      brickColor = lower.includes('blue') ? 'blue' : 'yellow';
      tags = ['minions', 'character', 'cute'];
    } else if (lower.includes('manga')) {
      subcategory = 'Manga';
      brickColor = 'red';
      tags = ['manga', 'anime', 'comic', 'character'];
    } else {
      subcategory = 'Toy Story';
      brickColor = 'red';
      tags = ['toy story', 'pixar', 'disney', 'character'];
    }
  } else if (lower.includes('polkadot')) {
    category = 'Polkadots';
    if (lower.includes('pastel')) subcategory = 'Pastel';
    else if (lower.includes('red')) subcategory = 'Red';
    else if (lower.includes('yellow')) subcategory = 'Yellow';
    else if (lower.includes('pink')) subcategory = 'Pink';
    else subcategory = 'Blue';

    brickColor = lower.includes('red')
      ? 'red'
      : lower.includes('yellow')
        ? 'yellow'
        : lower.includes('blue') && !lower.includes('pink')
          ? 'blue'
          : 'orange';
    tags = ['polkadots', 'dots', 'cute', 'pattern'];
  } else if (
    lower.includes('y2k') ||
    lower.includes('35mm') ||
    lower.includes('film') ||
    lower.includes('besties') ||
    lower.includes('birthday') ||
    lower.includes('coquette') ||
    lower.includes('date night') ||
    lower.includes('ivory') ||
    lower.includes('photocard') ||
    lower.includes('travel') ||
    lower.includes('tropical') ||
    lower.includes('vintage') ||
    lower.includes('garden') ||
    lower.includes('photobooth photostrip')
  ) {
    category = 'Aesthetic';
    if (lower.includes('y2k')) subcategory = 'Y2K';
    else if (lower.includes('35mm') || lower.includes('vintage')) subcategory = 'Retro & Film';
    else if (lower.includes('travel') || lower.includes('tropical') || lower.includes('garden'))
      subcategory = 'Travel & Nature';
    else if (lower.includes('birthday') || lower.includes('besties') || lower.includes('date night'))
      subcategory = 'Moments';
    else subcategory = 'Deco & Cute';

    brickColor = lower.includes('y2k')
      ? 'blue'
      : lower.includes('coquette') || lower.includes('birthday')
        ? 'orange'
        : lower.includes('garden') || lower.includes('tropical')
          ? 'green'
          : 'yellow';
    tags = ['aesthetic', 'theme', 'photostrip', lower.split(/\s+/)[0]];
  } else {
    category = 'Basic';
    subcategory =
      lower.includes('black') || lower.includes('white') || lower.includes('brown')
        ? 'Monochrome & Neutral'
        : 'Color';
    brickColor = lower.includes('red')
      ? 'red'
      : lower.includes('yellow')
        ? 'yellow'
        : lower.includes('blue')
          ? 'blue'
          : lower.includes('pink')
            ? 'orange'
            : 'green';
    tags = ['basic', 'minimal', 'solid', lower.split(/\s+/)[0]];
  }

  // Preserve known acronyms in uppercase while title-casing the rest
  const ACRONYMS = new Set(['UNMUH', 'BABEL', 'ILKOM', 'KSDA', 'PGSD', 'PJKR', 'Y2K', '35MM', 'MANGA']);
  const name = base
    .replace(/\s*\((\d+)\)\s*/g, ' #$1')
    .split(/\s+/)
    .map((w) => {
      if (!w) return '';
      const up = w.toUpperCase();
      if (ACRONYMS.has(up)) return up;
      return w[0].toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');

  const id = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return { id, name, category, subcategory, brickColor, tags };
}

const files = fs
  .readdirSync(SRC_DIR)
  .filter((f) => f.toLowerCase().endsWith('.png'))
  .sort((a, b) => a.localeCompare(b));

const manifest = [];
const skipped = [];

// Featured frames shown at the very top of each related category.
// Campus: 1 UNMUH Babel + strictly 1 per Prodi.
const FEATURED_FRAME_IDS = new Set([
  // Campus — Universitas Muhammadiyah (1) + 1 per Prodi (10)
  'unmuh-babel-photostrip',
  'ilkom-photostrip',
  'english-photobooth-photostrip',
  'hukum-bisnis-photostrip',
  'kriminologi-photostrip',
  'ksda-photostrip',
  'manajemen-photostrip',
  'matematika-photostrip',
  'pgsd-photostrip',
  'pjkr-varsity-photostrip',
  'wirausaha-photostrip',
  // Graduation
  'graduation-photostrip',
  'happy-graduation-blue',
  // Character
  'toy-story',
  'minions-4',
  'manga-photostrip',
  // Aesthetic
  '35mm-film-photostrip',
  'coquette-photostrip',
  'y2k-digicam-photostrip',
  'besties-forever-photostrip',
  // Polkadots
  'pastel-cute-polkadot-frame',
  'polkadots-red',
  // Basic
  'white-basic',
  'blue-basic',
  'black-basic',
]);

// Order: Campus -> Graduation -> Character -> Aesthetic -> Polkadots -> Basic
const CATEGORY_ORDER = {
  Campus: 0,
  Graduation: 1,
  Character: 2,
  Aesthetic: 3,
  Polkadots: 4,
  Basic: 5,
};

for (const file of files) {
  const fullPath = path.join(SRC_DIR, file);
  const { width, height, rgba } = readPNG(fullPath);
  const { slots, processedCanva } = detectAndProcessSlots(width, height, rgba);
  const meta = classifyFrame(file);

  if (slots.length === 0) {
    skipped.push({ file, width, height });
    continue;
  }

  const outFile = `${meta.id}.png`;
  const outPath = path.join(OUT_DIR, outFile);
  fs.writeFileSync(outPath, encodePNG(width, height, rgba));

  manifest.push({
    id: meta.id,
    name: meta.name,
    category: meta.category,
    subcategory: meta.subcategory,
    src: `/frames/${outFile}`,
    thumbnail: `/frames/${outFile}`,
    width,
    height,
    slotRenderMode: 'underlay',
    brickColor: meta.brickColor,
    hasPermanentIdol: false,
    supportsIdolOverlay: true,
    isFeatured: FEATURED_FRAME_IDS.has(meta.id),
    description: `${slots.length}-shot ${meta.category.toLowerCase()} photobooth frame (${width}×${height}px).`,
    tags: meta.tags,
    slotCount: slots.length,
    slots,
  });

  console.log(
    `[OK] ${file} -> ${outFile} (${width}x${height}, ${slots.length} slots, cat=${meta.category}/${meta.subcategory}, cut=${processedCanva})`,
  );
}

manifest.sort((a, b) => {
  const ca = CATEGORY_ORDER[a.category] ?? 99;
  const cb = CATEGORY_ORDER[b.category] ?? 99;
  if (ca !== cb) return ca - cb;
  const fa = a.isFeatured ? 0 : 1;
  const fb = b.isFeatured ? 0 : 1;
  if (fa !== fb) return fa - fb;
  // Keep UNMUH Babel first inside Campus featured frames
  if (a.id === 'unmuh-babel-photostrip') return -1;
  if (b.id === 'unmuh-babel-photostrip') return 1;
  return a.name.localeCompare(b.name);
});

fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\nWrote ${manifest.length} frames to ${MANIFEST_PATH}`);
if (skipped.length > 0) {
  console.log('SKIPPED (0 slots detected):', JSON.stringify(skipped));
}

// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import {
  DEFAULT_EMAIL_SUBJECT,
  FRAMED_ATTACHMENT_FILENAME,
  LIVE_FRAMED_MP4_ATTACHMENT_FILENAME,
  LIVE_RAW_MP4_ATTACHMENT_FILENAME,
  assertEmailBatchIntegrity,
  checkAndRecordRateLimit,
  compileEmailBatchToRawMime,
  detectImageMimeFromBuffer,
  estimateMimeMessageBytes,
  getSmtpConfig,
  planEmailBatches,
  readImageDimensions,
  resetEmailRateLimiter,
} from '../../server/emailService.mjs';

function makeValidMp4Buffer(byteLength = 4096) {
  const buf = Buffer.alloc(Math.max(64, byteLength), 0x22);
  buf.writeUInt32BE(24, 0);
  buf.write('ftypisom', 4, 'ascii');
  return buf;
}

function makeValidPng(width = 32, height = 64) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const off = y * (stride + 1) + 1 + x * 4;
      raw[off] = 8;
      raw[off + 1] = 114;
      raw[off + 2] = 190;
      raw[off + 3] = 255;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeValidJpegWithDimensions(width = 320, height = 240, payloadSize = 128) {
  const soiApp0 = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00,
  ]);
  // Valid SOF0 marker containing exact pixel width & height
  const sof0 = Buffer.alloc(19);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(17, 2); // length
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // components
  sof0[10] = 1; sof0[11] = 0x11; sof0[12] = 0;
  sof0[13] = 2; sof0[14] = 0x11; sof0[15] = 1;
  sof0[16] = 3; sof0[17] = 0x11; sof0[18] = 1;
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  const body = Buffer.alloc(Math.max(32, payloadSize), 0x42);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soiApp0, sof0, sos, body, eoi]);
}

/**
 * Lightweight RFC 2045 recursive MIME parser for auditing compiled .eml messages.
 */
function parseMimeParts(rawText) {
  const normalized = rawText.replace(/\r\n/g, '\n');
  const sepIdx = normalized.indexOf('\n\n');
  const headerBlock = sepIdx >= 0 ? normalized.slice(0, sepIdx) : normalized;
  const body = sepIdx >= 0 ? normalized.slice(sepIdx + 2) : '';

  // Unfold folded headers
  const unfolded = headerBlock.replace(/\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of unfolded.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    headers[key] = line.slice(colon + 1).trim();
  }

  const ct = headers['content-type'] || 'text/plain';
  const boundaryMatch = /boundary="([^"]+)"|boundary=([^\s;]+)/i.exec(ct);
  if (boundaryMatch && /^multipart\//i.test(ct)) {
    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const delim = `--${boundary}`;
    const chunks = body.split(delim);
    const children = [];
    for (let i = 1; i < chunks.length; i++) {
      let chunk = chunks[i];
      if (chunk.startsWith('--')) break;
      if (chunk.startsWith('\n')) chunk = chunk.slice(1);
      if (chunk.endsWith('\n')) chunk = chunk.slice(0, -1);
      if (!chunk.trim()) continue;
      children.push(parseMimeParts(chunk));
    }
    return { contentType: ct.split(';')[0].trim().toLowerCase(), headers, children };
  }

  const cte = (headers['content-transfer-encoding'] || '').toLowerCase();
  const decodedBuffer =
    cte === 'base64'
      ? Buffer.from(body.replace(/\s+/g, ''), 'base64')
      : cte === 'quoted-printable'
        ? Buffer.from(
            body
              .replace(/=\n/g, '')
              .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
            'latin1',
          )
        : Buffer.from(body, 'utf8');

  return {
    contentType: ct.split(';')[0].trim().toLowerCase(),
    headers,
    decodedBuffer,
    children: [],
  };
}

function flattenLeafParts(node, out = []) {
  if (node.children.length === 0) out.push(node);
  for (const c of node.children) flattenLeafParts(c, out);
  return out;
}

describe('CekrekLabs Email Pipeline, Native CID MIME, Responsive Mobile HTML & Safeguards', () => {
  beforeEach(() => {
    resetEmailRateLimiter();
  });

  it('produces a valid EML with CekrekLabs sender, 4 inline CID previews, 4 downloadable HD attachments, exact binary dimensions, and mobile-responsive HTML for a 3-shot session', async () => {
    const framedHd = makeValidPng(600, 1800);
    const framedThumb = makeValidJpegWithDimensions(360, 1080, 180);
    const orig1Jpg = makeValidJpegWithDimensions(1280, 960, 240);
    const orig2Jpg = makeValidJpegWithDimensions(1280, 960, 260);
    const orig3Jpg = makeValidJpegWithDimensions(1280, 960, 250);
    const thumb1 = makeValidJpegWithDimensions(480, 360, 96);
    const thumb2 = makeValidJpegWithDimensions(480, 360, 96);
    const thumb3 = makeValidJpegWithDimensions(480, 360, 96);

    const cfg = getSmtpConfig();
    expect(cfg.fromName).toBe('CekrekLabs');
    expect(cfg.fromEmail).toBe('cekreklabs@gmail.com');

    const batches = planEmailBatches({
      pngBuffer: framedHd,
      framedPreview: { buffer: framedThumb, width: 360, height: 1080 },
      originals: [
        { index: 1, buffer: orig1Jpg, previewBuffer: thumb1 },
        { index: 2, buffer: orig2Jpg, previewBuffer: thumb2 },
        { index: 3, buffer: orig3Jpg, previewBuffer: thumb3 },
      ],
      frameName: 'Blue Basic',
      sessionId: 'bp-synthetic-test-001',
    });

    expect(batches).toHaveLength(1);
    const batch = batches[0];
    expect(batch.subject).toBe(DEFAULT_EMAIL_SUBJECT);
    expect(DEFAULT_EMAIL_SUBJECT).toBe('Hasil fotomu dari CekrekLabs sudah siap!');
    expect(FRAMED_ATTACHMENT_FILENAME).toBe('cekreklabs-framed.png');

    // Compile raw EML through Nodemailer streamTransport and parse full MIME tree
    const rawEml = await compileEmailBatchToRawMime({
      to: 'pelanggan@gmail.com',
      batch,
    });
    const parsed = parseMimeParts(rawEml);

    expect(parsed.headers['from']).toBe('CekrekLabs <cekreklabs@gmail.com>');
    expect(parsed.headers['reply-to']).toBe('CekrekLabs <cekreklabs@gmail.com>');
    expect(parsed.contentType).toBe('multipart/mixed');

    // Verify nested multipart/alternative -> (text/plain, multipart/related)
    const altNode = parsed.children.find((c) => c.contentType === 'multipart/alternative');
    expect(altNode).toBeDefined();
    const relatedNode = altNode?.children.find((c) => c.contentType === 'multipart/related');
    expect(relatedNode).toBeDefined();

    const leaves = flattenLeafParts(parsed);
    const htmlLeaf = leaves.find((l) => l.contentType === 'text/html');
    const textLeaf = leaves.find((l) => l.contentType === 'text/plain');
    expect(htmlLeaf).toBeDefined();
    expect(textLeaf).toBeDefined();

    const htmlDecoded = htmlLeaf.decodedBuffer.toString('utf8');
    const textDecoded = textLeaf.decodedBuffer.toString('utf8');

    // Exactly 4 inline images inside multipart/related and 4 downloadable attachments in multipart/mixed
    const inlineLeaves = relatedNode.children.filter((c) =>
      (c.headers['content-disposition'] || '').startsWith('inline'),
    );
    const attachmentLeaves = parsed.children.filter((c) =>
      (c.headers['content-disposition'] || '').startsWith('attachment'),
    );
    expect(inlineLeaves).toHaveLength(4);
    expect(attachmentLeaves).toHaveLength(4);

    // Every HTML src="cid:..." must match an inline Content-ID and X-Attachment-Id 1:1
    const htmlCidRefs = [...htmlDecoded.matchAll(/src="cid:([^"]+)"/g)].map((m) => m[1]);
    expect(htmlCidRefs).toHaveLength(4);
    const inlineCids = inlineLeaves.map((p) => (p.headers['content-id'] || '').replace(/^<|>$/g, ''));
    expect(new Set(inlineCids).size).toBe(4);
    expect(inlineCids).toEqual(htmlCidRefs);

    for (const part of inlineLeaves) {
      const cid = (part.headers['content-id'] || '').replace(/^<|>$/g, '');
      expect(part.headers['x-attachment-id']).toBe(cid);
      expect(detectImageMimeFromBuffer(part.decodedBuffer)).toBe('image/jpeg');
      const dims = readImageDimensions(part.decodedBuffer);
      expect(dims).not.toBeNull();
      expect(dims.width).toBeGreaterThan(0);
      expect(dims.height).toBeGreaterThan(0);
      expect(rawEml).toContain(`src=3D"cid:${cid}"`);
    }

    // Verify all 4 downloadable HD attachments keep exact filenames, untouched bytes, and valid dimensions
    const attFilenames = attachmentLeaves.map((p) => {
      const m = /filename="?([^";\s]+)"?/i.exec(p.headers['content-disposition'] || '');
      return m ? m[1] : '';
    });
    expect(attFilenames).toEqual([
      'cekreklabs-framed.png',
      'cekreklabs-raw-01.jpg',
      'cekreklabs-raw-02.jpg',
      'cekreklabs-raw-03.jpg',
    ]);
    expect(attachmentLeaves[0].decodedBuffer.equals(framedHd)).toBe(true);
    expect(readImageDimensions(attachmentLeaves[0].decodedBuffer)).toEqual({
      width: 600,
      height: 1800,
      mime: 'image/png',
    });
    expect(attachmentLeaves[1].decodedBuffer.equals(orig1Jpg)).toBe(true);
    expect(readImageDimensions(attachmentLeaves[1].decodedBuffer)).toEqual({
      width: 1280,
      height: 960,
      mime: 'image/jpeg',
    });

    // Responsive mobile HTML & Dark Mode hygiene (no fixed img widths that overflow Gmail Android)
    expect(htmlDecoded).toContain('color-scheme');
    expect(htmlDecoded).toContain('table-layout:fixed');
    expect(htmlDecoded).toContain('max-width:600px');
    expect(htmlDecoded).toContain('max-width:100%');
    expect(htmlDecoded).toContain('height:auto');
    expect(htmlDecoded).not.toMatch(/<img[^>]+width="\d+"/i);
    expect(htmlDecoded).not.toMatch(/<img[^>]+width:\s*\d+px/i);
    expect(htmlDecoded).not.toMatch(/display:\s*grid/i);
    expect(htmlDecoded).not.toMatch(/<script|<iframe|<link\b|localhost|blob:|data:image\//i);

    // Indonesian copy & CekrekLabs + Chalisa Riani Putri copyright footer in both HTML & plain text
    const year = String(new Date().getFullYear());
    expect(htmlDecoded).toContain('CEKREKLABS');
    expect(htmlDecoded).not.toMatch(/blockphoto|photoblock/i);
    expect(htmlDecoded).toContain('Kenanganmu sudah siap!');
    expect(htmlDecoded).toContain('Hasil Fotomu dengan Bingkai');
    expect(htmlDecoded).toContain('Versi Asli / Raw');
    expect(htmlDecoded).toContain('Terima kasih sudah mengabadikan momen bersama CekrekLabs.');
    expect(htmlDecoded).toContain(`&copy; ${year} Chalisa Riani Putri &mdash; CekrekLabs.`);
    expect(textDecoded).toContain('Kenanganmu sudah siap!');
    expect(textDecoded).toContain('cekreklabs-framed.png');
    expect(textDecoded).toContain('cekreklabs-raw-03.jpg');
    expect(textDecoded).toContain('Terima kasih sudah mengabadikan momen bersama CekrekLabs.');
    expect(textDecoded).toContain(`© ${year} Chalisa Riani Putri — CekrekLabs.`);
    expect(textDecoded).not.toMatch(/blockphoto|photoblock/i);
  });

  it('fails loudly if HTML references a CID that is missing from inline attachments', () => {
    const framedHd = makeValidPng(64, 128);
    const framedThumb = makeValidJpegWithDimensions(64, 128, 64);
    const [batch] = planEmailBatches({
      pngBuffer: framedHd,
      framedPreview: { buffer: framedThumb, width: 64, height: 128 },
      originals: [],
      frameName: 'Test Strip',
      sessionId: 'bp-missing-cid-test',
    });

    const brokenBatch = {
      ...batch,
      html: batch.html.replace(/src="cid:[^"]+"/, 'src="cid:nonexistent-cid@cekreklabs.id"'),
    };
    expect(() => assertEmailBatchIntegrity(brokenBatch)).toThrow(/missing CID/i);

    const strippedInlineBatch = {
      ...batch,
      attachments: batch.attachmentParts,
    };
    expect(() => assertEmailBatchIntegrity(strippedInlineBatch)).toThrow(/missing CID/i);
  });

  it('splits into sequential emails when total MIME + base64 size exceeds budget without dropping any original photo', () => {
    const framedHd = makeValidPng(32, 32);
    const framedThumb = makeValidJpegWithDimensions(32, 32, 48);
    const originals = [1, 2, 3, 4].map((idx) => ({
      index: idx,
      buffer: makeValidJpegWithDimensions(800, 600, 200 * 1024),
      previewBuffer: makeValidJpegWithDimensions(320, 240, 64),
    }));

    const budget = 600 * 1024;
    const batches = planEmailBatches({
      pngBuffer: framedHd,
      framedPreview: { buffer: framedThumb, width: 32, height: 32 },
      originals,
      frameName: 'Polkadots Blue',
      sessionId: 'bp-split-test-001',
      maxMimeBytes: budget,
    });

    expect(batches.length).toBeGreaterThan(1);
    expect(batches[0].subject).toBe(`${DEFAULT_EMAIL_SUBJECT} (1/${batches.length})`);
    expect(batches[1].subject).toBe(`${DEFAULT_EMAIL_SUBJECT} (2/${batches.length})`);

    for (const b of batches) {
      expect(estimateMimeMessageBytes(b)).toBeLessThanOrEqual(budget);
    }

    const allAttached = batches.flatMap((b) => b.attachmentParts.map((a) => a.filename));
    expect(allAttached).toEqual([
      'cekreklabs-framed.png',
      'cekreklabs-raw-01.jpg',
      'cekreklabs-raw-02.jpg',
      'cekreklabs-raw-03.jpg',
      'cekreklabs-raw-04.jpg',
    ]);
  });

  it('enforces per-recipient burst cooldown and sliding-window rate limiting with HTTP 429 metadata', () => {
    const baseNow = 1_800_000_000_000;
    checkAndRecordRateLimit('customer@example.com', { record: true, now: baseNow });
    expect(() =>
      checkAndRecordRateLimit('customer@example.com', { record: true, now: baseNow + 5000 }),
    ).toThrow(/just sent/i);

    checkAndRecordRateLimit('customer@example.com', { record: true, now: baseNow + 30_000 });
    checkAndRecordRateLimit('customer@example.com', { record: true, now: baseNow + 60_000 });
    expect(() =>
      checkAndRecordRateLimit('customer@example.com', { record: true, now: baseNow + 90_000 }),
    ).toThrow(/too many emails/i);
  });

  it('attaches BOTH HD MP4 Live Photo videos (cekreklabs-live-framed.mp4 & cekreklabs-live-raw.mp4) as video/mp4 with still thumbnails inline and ZERO GIFs or <video> tags', async () => {
    const framedHd = makeValidPng(591, 1772);
    const framedThumb = makeValidJpegWithDimensions(360, 1080, 180);
    const framedMp4 = makeValidMp4Buffer(8192);
    const rawMp4 = makeValidMp4Buffer(12288);
    const origs = [1, 2, 3, 4].map((index) => ({
      index,
      buffer: makeValidJpegWithDimensions(1280, 960, 220),
      previewBuffer: makeValidJpegWithDimensions(480, 360, 96),
    }));

    const batches = planEmailBatches({
      pngBuffer: framedHd,
      framedPreview: { buffer: framedThumb, width: 360, height: 1080 },
      framedMp4: { buffer: framedMp4 },
      rawMp4: { buffer: rawMp4 },
      originals: origs,
      frameName: 'Blue Toy Story',
      sessionId: 'bp-live-mp4-email-01',
    });

    expect(batches).toHaveLength(1);
    const batch = batches[0];
    expect(LIVE_FRAMED_MP4_ATTACHMENT_FILENAME).toBe('cekreklabs-live-framed.mp4');
    expect(LIVE_RAW_MP4_ATTACHMENT_FILENAME).toBe('cekreklabs-live-raw.mp4');

    const rawEml = await compileEmailBatchToRawMime({
      to: 'pelanggan@gmail.com',
      batch,
    });
    const parsed = parseMimeParts(rawEml);
    expect(parsed.headers['from']).toBe('CekrekLabs <cekreklabs@gmail.com>');

    const altNode = parsed.children.find((c) => c.contentType === 'multipart/alternative');
    const relatedNode = altNode?.children.find((c) => c.contentType === 'multipart/related');
    const leaves = flattenLeafParts(parsed);
    const htmlLeaf = leaves.find((l) => l.contentType === 'text/html');
    const textLeaf = leaves.find((l) => l.contentType === 'text/plain');
    const htmlDecoded = htmlLeaf.decodedBuffer.toString('utf8');
    const textDecoded = textLeaf.decodedBuffer.toString('utf8');

    // Clear Indonesian sections + NO <video> player forced in email body + NO GIF references
    expect(htmlDecoded).toContain('Hasil Fotomu dengan Bingkai');
    expect(htmlDecoded).toContain('Video Live Photo HD (MP4)');
    expect(htmlDecoded).toContain('cekreklabs-live-framed.mp4');
    expect(htmlDecoded).toContain('cekreklabs-live-raw.mp4');
    expect(htmlDecoded).toContain('Versi Asli / Raw');
    expect(htmlDecoded).not.toMatch(/<video\b/i);
    expect(htmlDecoded).not.toMatch(/\.gif\b/i);
    expect(textDecoded).toContain('Video Live Photo HD (MP4)');
    expect(textDecoded).toContain('cekreklabs-live-framed.mp4');
    expect(textDecoded).toContain('cekreklabs-live-raw.mp4');

    // 5 inline CIDs: framed thumbnail + 4 original thumbnails ONLY (ZERO GIF inline parts!)
    const inlineLeaves = relatedNode.children.filter((c) =>
      (c.headers['content-disposition'] || '').startsWith('inline'),
    );
    expect(inlineLeaves).toHaveLength(5);
    expect(inlineLeaves.some((p) => p.contentType === 'image/gif')).toBe(false);

    // 7 downloadable attachments: final PNG + framed MP4 + raw MP4 + 4 raw JPGs
    const attachmentLeaves = parsed.children.filter((c) =>
      (c.headers['content-disposition'] || '').startsWith('attachment'),
    );
    const attFilenames = attachmentLeaves.map((p) => {
      const m = /filename="?([^";\s]+)"?/i.exec(p.headers['content-disposition'] || '');
      return m ? m[1] : '';
    });
    expect(attFilenames).toEqual([
      'cekreklabs-framed.png',
      'cekreklabs-live-framed.mp4',
      'cekreklabs-live-raw.mp4',
      'cekreklabs-raw-01.jpg',
      'cekreklabs-raw-02.jpg',
      'cekreklabs-raw-03.jpg',
      'cekreklabs-raw-04.jpg',
    ]);

    expect(attachmentLeaves[1].contentType).toBe('video/mp4');
    expect(attachmentLeaves[1].decodedBuffer.equals(framedMp4)).toBe(true);
    expect(attachmentLeaves[2].contentType).toBe('video/mp4');
    expect(attachmentLeaves[2].decodedBuffer.equals(rawMp4)).toBe(true);
  });

  it('splits HD MP4 videos and originals across sequential emails when MIME budget is tight without degrading or dropping any file', () => {
    const framedHd = makeValidPng(64, 192);
    const framedThumb = makeValidJpegWithDimensions(64, 192, 64);
    const framedMp4 = makeValidMp4Buffer(120 * 1024);
    const rawMp4 = makeValidMp4Buffer(140 * 1024);
    const originals = [1, 2, 3].map((idx) => ({
      index: idx,
      buffer: makeValidJpegWithDimensions(800, 600, 120 * 1024),
      previewBuffer: makeValidJpegWithDimensions(320, 240, 48),
    }));

    const budget = 320 * 1024;
    const batches = planEmailBatches({
      pngBuffer: framedHd,
      framedPreview: { buffer: framedThumb, width: 64, height: 192 },
      framedMp4: { buffer: framedMp4 },
      rawMp4: { buffer: rawMp4 },
      originals,
      frameName: 'Blue Toy Story',
      sessionId: 'bp-live-mp4-split-01',
      maxMimeBytes: budget,
    });

    expect(batches.length).toBeGreaterThan(1);
    for (const b of batches) {
      expect(estimateMimeMessageBytes(b)).toBeLessThanOrEqual(budget);
    }

    const allAttached = batches.flatMap((b) => b.attachmentParts.map((a) => a.filename));
    expect(allAttached).toContain('cekreklabs-framed.png');
    expect(allAttached).toContain('cekreklabs-live-framed.mp4');
    expect(allAttached).toContain('cekreklabs-live-raw.mp4');
    expect(allAttached).toContain('cekreklabs-raw-01.jpg');
    expect(allAttached).toContain('cekreklabs-raw-02.jpg');
    expect(allAttached).toContain('cekreklabs-raw-03.jpg');
    expect(allAttached).toHaveLength(6);
  });
});

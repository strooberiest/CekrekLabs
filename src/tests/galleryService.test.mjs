// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { handleBoothApiRequest } from '../../server/boothService.mjs';
import {
  cleanupExpiredGalleries,
  createOrRefreshGalleryForSession,
  findGalleryBySessionId,
  generateAnimatedGifForSession,
} from '../../server/galleryService.mjs';
import { createPublicGalleryServer } from '../../server/galleryPublicServer.mjs';

const createdSessions = [];

function makeTinyPng(r = 255, g = 204, b = 19) {
  const width = 16;
  const height = 16;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const off = row + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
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

async function invokeApi(method, url, body = null, headers = {}) {
  const payload = body ? JSON.stringify(body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', ...headers };

  let statusCode = 200;
  const chunks = [];
  const resHeaders = {};
  let resolveDone;
  const donePromise = new Promise((r) => {
    resolveDone = r;
  });

  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(v) {
      statusCode = v;
    },
    setHeader(k, v) {
      resHeaders[k.toLowerCase()] = v;
    },
    write(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      resolveDone();
    },
    on() {},
    once() {},
    emit() {},
  };

  await handleBoothApiRequest(req, res);
  await donePromise;
  const buf = Buffer.concat(chunks);
  let json = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    json = null;
  }
  return { statusCode, headers: resHeaders, buf, json };
}

describe('Private QR Gallery, Animated GIF, Lossless ZIP, 7-Day Physical Deletion & Public Boundary', () => {
  afterAll(() => {
    const runtimeDir = path.resolve(process.cwd(), '.booth-runtime');
    for (const sid of createdSessions) {
      const rec = findGalleryBySessionId(sid);
      if (rec?.tokenHash) {
        fs.rmSync(path.join(runtimeDir, 'galleries', `${rec.tokenHash}.json`), { force: true });
      }
      fs.rmSync(path.join(runtimeDir, 'sessions', sid), { recursive: true, force: true });
    }
  });

  it('creates 256-bit token private gallery with GIF, lossless ZIP (including rejected/retaken originals), enforces token isolation, disables Gmail (410), and physically deletes files after 7 days', async () => {
    // 1) Legacy /api/booth/email MUST return 410 Gone
    const emailRes = await invokeApi('POST', '/api/booth/email', {
      sessionId: 'bp-legacy-email',
      email: 'test@example.com',
    });
    expect(emailRes.statusCode).toBe(410);

    // 2) Create isolated session with Framed Photo + accepted + rejected original photos
    const sid = `bp-gal-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    createdSessions.push(sid);
    const sessionDir = path.resolve(process.cwd(), '.booth-runtime', 'sessions', sid);
    const origDir = path.join(sessionDir, 'originals');
    fs.mkdirSync(origDir, { recursive: true });

    const png1 = makeTinyPng(255, 204, 19);
    const png2 = makeTinyPng(229, 36, 32);
    const png3 = makeTinyPng(10, 126, 201);
    fs.writeFileSync(path.join(sessionDir, 'digital.png'), png1);
    fs.writeFileSync(path.join(origDir, 'photo-001.png'), png1); // rejected retake
    fs.writeFileSync(path.join(origDir, 'photo-002.png'), png2); // accepted
    fs.writeFileSync(path.join(origDir, 'photo-003.png'), png3); // accepted

    // Generate Animated GIF via FFmpeg from accepted poses
    const gifPath = await generateAnimatedGifForSession(sid, [
      path.join(origDir, 'photo-002.png'),
      path.join(origDir, 'photo-003.png'),
    ]);
    expect(gifPath).toBeTruthy();
    expect(fs.existsSync(gifPath)).toBe(true);

    // Issue 256-bit private gallery
    const issued = createOrRefreshGalleryForSession({
      sessionId: sid,
      frameName: 'Classic Blue',
    });
    expect(issued.ok).toBe(true);
    const token = issued.gallery.galleryToken;
    expect(token.length).toBeGreaterThanOrEqual(40); // 256-bit base64url = 43 chars

    // 3) Invalid / guessed token MUST return 404
    const badRes = await invokeApi('GET', '/api/gallery/InvalidGuessedToken000000000000000');
    expect(badRes.statusCode).toBe(404);

    // 4) Valid token returns ordered assets: 1. Framed-Photo.png, 2. Animated-Photo.gif, 3..5 Originals
    const galRes = await invokeApi('GET', `/api/gallery/${token}`);
    expect(galRes.statusCode).toBe(200);
    expect(galRes.headers['x-robots-tag']).toContain('noindex');
    const filenames = galRes.json.gallery.assets.map((a) => a.filename);
    expect(filenames[0]).toBe('Framed-Photo.png');
    expect(filenames).toContain('Animated-Photo.gif');
    expect(filenames).toContain('Photo-001.png');
    expect(filenames).toContain('Photo-002.png');
    expect(filenames).toContain('Photo-003.png');

    // 5) Download All produces valid lossless ZIP containing CekrekLabs-Session/Framed-Photo.png, Animated-Photo.gif, and Original-Photos/Photo-001..003
    const zipRes = await invokeApi('GET', `/api/gallery/${token}/download-all`);
    expect(zipRes.statusCode).toBe(200);
    expect(zipRes.headers['content-type']).toBe('application/zip');
    expect(zipRes.buf.subarray(0, 2).toString('ascii')).toBe('PK');
    const zipText = zipRes.buf.toString('latin1');
    expect(zipText).toContain('CekrekLabs-Session/Framed-Photo.png');
    expect(zipText).toContain('CekrekLabs-Session/Animated-Photo.gif');
    expect(zipText).toContain('CekrekLabs-Session/Original-Photos/Photo-001.png');
    expect(zipText).toContain('CekrekLabs-Session/Original-Photos/Photo-003.png');

    // 6) Isolated public gallery server blocks /, /booth, /api/booth/*, /api/payments/* with 404
    const pubServer = createPublicGalleryServer();
    const invokePub = (url) =>
      new Promise((resolve) => {
        const req = Readable.from([]);
        req.method = 'GET';
        req.url = url;
        req.headers = {};
        let code = 200;
        const res = {
          get statusCode() {
            return code;
          },
          set statusCode(v) {
            code = v;
          },
          setHeader() {},
          end() {
            resolve(code);
          },
        };
        pubServer.emit('request', req, res);
      });
    expect(await invokePub('/healthz')).toBe(200);
    expect(await invokePub('/')).toBe(404);
    expect(await invokePub('/booth')).toBe(404);
    expect(await invokePub('/api/booth/health')).toBe(404);
    expect(await invokePub('/api/payments/config')).toBe(404);

    // 7) Simulate 7 days elapsed -> cleanupExpiredGalleries() PHYSICALLY deletes all media files & API returns 410 Gone
    const rec = findGalleryBySessionId(sid);
    const recPath = path.resolve(
      process.cwd(),
      '.booth-runtime',
      'galleries',
      `${rec.tokenHash}.json`,
    );
    rec.expiresAt = Date.now() - 1000;
    fs.writeFileSync(recPath, JSON.stringify(rec, null, 2));

    const cleanStats = cleanupExpiredGalleries();
    expect(cleanStats.cleaned).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(sessionDir)).toBe(false);

    const expiredRes = await invokeApi('GET', `/api/gallery/${token}`);
    expect(expiredRes.statusCode).toBe(410);
    expect(expiredRes.json.expired).toBe(true);
  });
});

// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { handleBoothApiRequest } from '../../server/boothService.mjs';
import {
  analyzeVideoMotionQuality,
  checkFfmpegAvailable,
  encodeRawSessionMp4,
  getFfmpegBin,
  probeMediaFile,
} from '../../server/ffmpegService.mjs';

const execFileAsync = promisify(execFile);
const createdSessionIds = [];

function makeTinyPng(width = 16, height = 16) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const off = y * (stride + 1) + 1 + x * 4;
      raw[off] = 20;
      raw[off + 1] = 120;
      raw[off + 2] = 200;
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

async function invokeBoothApi(method, url, bodyObj, headers = {}) {
  const payload = bodyObj ? JSON.stringify(bodyObj) : '';
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', ...headers };

  let statusCode = 200;
  let responseBody = '';
  const resHeaders = {};
  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code) {
      statusCode = code;
    },
    setHeader(k, v) {
      resHeaders[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) responseBody += String(chunk);
    },
  };

  await handleBoothApiRequest(req, res);
  return {
    statusCode,
    headers: resHeaders,
    json: responseBody ? JSON.parse(responseBody) : null,
  };
}

describe('Booth Service HD MP4 Live Photo Endpoints & Session Isolation', () => {
  afterAll(() => {
    for (const sid of createdSessionIds) {
      const dir = path.resolve(process.cwd(), '.booth-runtime', 'sessions', sid);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts original photos one by one after printing and then completes the gallery', async () => {
    process.env.BOOTH_PRINT_MODE = 'simulate';
    const sessionId = `bp-originals-${Date.now()}`;
    createdSessionIds.push(sessionId);
    const pngB64 = `data:image/png;base64,${makeTinyPng(64, 64).toString('base64')}`;
    const url = `/api/booth/session/${sessionId}/originals`;
    const printRes = await invokeBoothApi('POST', '/api/booth/print', {
      sessionId,
      frameName: 'Originals Test',
      digitalPng: pngB64,
      printSheet4RPng: pngB64,
      originalsFollow: true,
    });
    expect(printRes.statusCode).toBe(202);
    expect(printRes.json.session.gifStatus).toBe('encoding');
    const auth = { 'x-booth-session-token': printRes.json.sessionToken };
    const photo = { dataUrl: pngB64, previewDataUrl: pngB64, status: 'accepted', slotIndex: 0 };

    const denied = await invokeBoothApi('POST', url, { index: 1, photo }, {
      'x-booth-session-token': 'wrong-customer-token',
    });
    expect(denied.statusCode).toBe(401);
    for (const index of [0, 17, '../1']) {
      expect((await invokeBoothApi('POST', url, { index, photo }, auth)).statusCode).toBe(400);
    }
    const notImage = { dataUrl: 'data:image/png;base64,AAAA' };
    expect((await invokeBoothApi('POST', url, { index: 1, photo: notImage }, auth)).statusCode).toBe(400);

    // Photo 1 is sent twice, as after a dropped connection.
    for (const index of [1, 2, 1]) {
      expect((await invokeBoothApi('POST', url, { index, photo }, auth)).statusCode).toBe(200);
    }
    expect((await invokeBoothApi('POST', url, { done: true }, auth)).statusCode).toBe(200);

    const originalsDir = path.resolve('.booth-runtime', 'sessions', sessionId, 'originals');
    expect(fs.readdirSync(originalsDir)).toHaveLength(2);
    const status = await invokeBoothApi('GET', `/api/booth/session/${sessionId}`, null, auth);
    // The framed sheet and both originals; the GIF joins once it is encoded.
    expect(status.json.session.gallery.assetCount).toBeGreaterThanOrEqual(3);
    await expect
      .poll(
        async () =>
          (await invokeBoothApi('GET', `/api/booth/session/${sessionId}`, null, auth)).json.session
            .gifStatus,
        { timeout: 15000 },
      )
      .not.toBe('encoding');
  }, 20000);

  it('enforces session token isolation, rejects legacy /gif endpoint with 404, and encodes BOTH cekreklabs-live-raw.mp4 and cekreklabs-live-framed.mp4 via local FFmpeg', async () => {
    const ffmpeg = await checkFfmpegAvailable();
    if (!ffmpeg.available) return;

    process.env.BOOTH_PRINT_MODE = 'simulate';
    const sessionId = `bp-mp4-e2e-${Date.now()}`;
    createdSessionIds.push(sessionId);

    const pngB64 = `data:image/png;base64,${makeTinyPng().toString('base64')}`;
    const printRes = await invokeBoothApi('POST', '/api/booth/print', {
      sessionId,
      frameName: 'MP4 Test Strip',
      digitalPng: pngB64,
      printSheet4RPng: pngB64,
    });
    expect(printRes.statusCode).toBe(202);
    const token = printRes.json.sessionToken;
    expect(token).toBeTruthy();

    // Legacy GIF endpoint MUST be removed (404)
    const legacyGifRes = await invokeBoothApi(
      'POST',
      `/api/booth/session/${sessionId}/gif`,
      { gifBase64: 'AAAA' },
      { 'x-booth-session-token': token },
    );
    expect(legacyGifRes.statusCode).toBe(404);

    // Cross-session unauthorized token MUST be rejected with 401
    const unauthRes = await invokeBoothApi(
      'POST',
      `/api/booth/session/${sessionId}/raw-video`,
      { videoBase64: 'A'.repeat(256) },
      { 'x-booth-session-token': 'wrong-customer-token' },
    );
    expect(unauthRes.statusCode).toBe(401);

    // Generate a real 1.5-second 1280x720@30fps moving test video with FFmpeg
    const sessionDir = path.resolve(process.cwd(), '.booth-runtime', 'sessions', sessionId);
    const sampleMp4 = path.join(sessionDir, 'test-input.mp4');
    await execFileAsync(getFfmpegBin(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=1.5',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-an',
      sampleMp4,
    ]);
    const videoBase64 = fs.readFileSync(sampleMp4).toString('base64');
    fs.rmSync(sampleMp4, { force: true });

    const rawRes = await invokeBoothApi(
      'POST',
      `/api/booth/session/${sessionId}/raw-video`,
      {
        videoBase64,
        videoMimeType: 'video/mp4',
        mirrored: false,
        durationMs: 1500,
        cameraWidth: 1280,
        cameraHeight: 720,
        cameraFps: 30,
        slotWindows: [{ slotId: 0, startTimeMs: 0, endTimeMs: 1500 }],
      },
      { 'x-booth-session-token': token },
    );
    expect(rawRes.statusCode).toBe(200);
    expect(rawRes.json.ffmpegAvailable).toBe(true);
    expect(rawRes.json.sourceFps).toBe(30);
    expect(rawRes.json.slotFrames[0].length).toBeGreaterThanOrEqual(40);

    // Submit 30 extracted frames as 30 FPS framed sequence
    const slotDir = path.join(sessionDir, 'work', 'slot-0');
    const frameFiles = rawRes.json.slotFrames[0].slice(0, 30);
    const framesBase64 = frameFiles.map((f) => fs.readFileSync(path.join(slotDir, f)).toString('base64'));

    const framedRes = await invokeBoothApi(
      'POST',
      `/api/booth/session/${sessionId}/framed-frames`,
      {
        framesBase64,
        fps: 30,
        width: 590,
        height: 1770,
      },
      { 'x-booth-session-token': token },
    );
    expect(framedRes.statusCode).toBe(200);
    expect(framedRes.json.session.liveVideoJob.status).toBe('ready');

    // Verify BOTH MP4 files exist in isolated session dir and pass real ffprobe + faststart checks!
    const rawMp4Probe = await probeMediaFile(path.join(sessionDir, 'cekreklabs-live-raw.mp4'));
    const framedMp4Probe = await probeMediaFile(path.join(sessionDir, 'cekreklabs-live-framed.mp4'));

    expect(rawMp4Probe.width).toBe(1280);
    expect(rawMp4Probe.height).toBe(720);
    expect(rawMp4Probe.codec).toBe('h264');
    expect(rawMp4Probe.pixFmt).toBe('yuv420p');
    expect(rawMp4Probe.audioStreams).toBe(0);
    expect(rawMp4Probe.hasFastStart).toBe(true);
    expect(rawMp4Probe.effectiveFps).toBeGreaterThanOrEqual(28);

    expect(framedMp4Probe.codec).toBe('h264');
    expect(framedMp4Probe.pixFmt).toBe('yuv420p');
    expect(framedMp4Probe.audioStreams).toBe(0);
    expect(framedMp4Probe.hasFastStart).toBe(true);
    expect(framedMp4Probe.frameCount).toBe(30);
    expect(framedMp4Probe.effectiveFps).toBeGreaterThanOrEqual(28);

    // ZERO GIF files created anywhere & temporary work/ folder cleaned up!
    const sessionFiles = fs.readdirSync(sessionDir);
    expect(sessionFiles.some((f) => f.endsWith('.gif'))).toBe(false);
    expect(fs.existsSync(path.join(sessionDir, 'work'))).toBe(false);
  }, 60_000);

  it('never fabricates 30 FPS by duplicating frames on low-FPS headerless WebM sources and objectively detects fake duplicated 30 FPS videos', async () => {
    const ffmpeg = await checkFfmpegAvailable();
    if (!ffmpeg.available) return;

    const sessionId = `bp-mp4-motion-${Date.now()}`;
    createdSessionIds.push(sessionId);
    const dir = path.resolve(process.cwd(), '.booth-runtime', 'sessions', sessionId);
    fs.mkdirSync(dir, { recursive: true });

    // 1) Create a 2-second 15 FPS moving WebM (simulates Chromium MediaRecorder in low-light mode with missing duration header)
    const raw15Webm = path.join(dir, 'src-15fps.webm');
    const out15Mp4 = path.join(dir, 'out-15fps.mp4');
    await execFileAsync(getFfmpegBin(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=15:duration=2',
      '-c:v',
      'libvpx',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-live',
      '1',
      '-an',
      raw15Webm,
    ]);

    await encodeRawSessionMp4({ inputPath: raw15Webm, outputPath: out15Mp4, mirrored: false });
    const real15Metrics = await analyzeVideoMotionQuality(out15Mp4);
    expect(real15Metrics.frameCount).toBeGreaterThanOrEqual(28);
    expect(real15Metrics.frameCount).toBeLessThanOrEqual(32); // MUST stay ~30 frames (15fps*2s), NEVER duplicated to 60!
    expect(real15Metrics.avgFps).toBeGreaterThanOrEqual(13.5);
    expect(real15Metrics.avgFps).toBeLessThanOrEqual(16.5);
    expect(real15Metrics.duplicateFrameRatio).toBeLessThan(0.05);
    expect(real15Metrics.hasFastStart).toBe(true);

    // 2) Negative control: deliberately duplicate 15fps -> 30fps and verify analyzer catches fake 30fps!
    const fake30Mp4 = path.join(dir, 'fake-30fps.mp4');
    await execFileAsync(getFfmpegBin(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=15:duration=2',
      '-vf',
      'fps=30',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-an',
      fake30Mp4,
    ]);
    const fake30Metrics = await analyzeVideoMotionQuality(fake30Mp4);
    expect(fake30Metrics.avgFps).toBeGreaterThanOrEqual(28);
    expect(fake30Metrics.duplicateFrameRatio).toBeGreaterThan(0.35);

    // 3) Verify /api/booth/diagnostics/analyze endpoint returns accurate source & MP4 telemetry
    const diagRes = await invokeBoothApi('POST', '/api/booth/diagnostics/analyze', {
      videoBase64: fs.readFileSync(raw15Webm).toString('base64'),
      videoMimeType: 'video/webm',
      mirrored: false,
    });
    expect(diagRes.statusCode).toBe(200);
    expect(diagRes.json.ok).toBe(true);
    expect(diagRes.json.source.frameCount).toBeGreaterThanOrEqual(28);
    expect(diagRes.json.transcodedMp4.duplicateFrameRatio).toBeLessThan(0.05);
  }, 60_000);
});

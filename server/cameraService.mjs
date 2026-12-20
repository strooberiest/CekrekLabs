/**
 * CekrekLabs Local gPhoto2 DSLR/Mirrorless Persistent Virtual Camera & Full-Res Shutter Bridge
 *
 * Key design for ZERO camera disconnects between shots:
 * - Keeps ONE persistent `ffmpeg -> /dev/video10` writer process open continuously so Linux
 *   `v4l2loopback` NEVER sends EOF to the browser's `getUserMedia` stream.
 * - Parses complete MJPEG frames (FF D8 FF .. FF D9) from `gphoto2 --stdout --capture-movie`
 *   and forwards them into `ffmpeg.stdin`.
 * - During a full-resolution shutter capture (`POST /api/booth/camera/capture`):
 *     1. Keeps `ffmpeg.stdin` alive by repeating the last live-view frame (freeze-frame) so the
 *        browser camera track stays `live` and never disconnects.
 *     2. Cleanly stops ONLY `gphoto2 --capture-movie` to release USB.
 *     3. Fires `gphoto2 --capture-image-and-download` to capture full-resolution 15–18 MP photo
 *        (supporting both native JPEG and Canon RAW `.CR2` embedded full-res JPEG).
 *     4. Immediately restarts `gphoto2 --capture-movie` (with GVFS unmount & auto-retry) back
 *        into the exact same persistent `ffmpeg` process.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { getFfmpegBin } from './ffmpegService.mjs';

const execFileAsync = promisify(execFile);

const VIDEO_DEV = process.env.CANON_VIDEO_DEV || '/dev/video10';
const SOI = Buffer.from([0xff, 0xd8, 0xff]);
const EOI = Buffer.from([0xff, 0xd9]);

let liveGphotoProc = null;
let liveFfmpegProc = null;
let liveWantRunning = false;
let isCapturing = false;
let lastJpegFrame = null;
let lastFrameAt = 0;
let keepaliveTimer = null;
let restartTimer = null;
let captureLock = Promise.resolve();
/** Settles once the last shutter process has closed its USB session (it outlives the photo by ~3.5s). */
let captureExited = Promise.resolve();
let cleanupRegistered = false;
let cachedCamera = { installed: false, available: false, model: null, port: null, checkedAt: 0 };

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function detectGphotoCamera(useCache = false) {
  if (process.platform === 'win32') {
    return { installed: false, available: false, model: null, port: null };
  }
  if (useCache && cachedCamera.available && Date.now() - cachedCamera.checkedAt < 15000) {
    return cachedCamera;
  }
  try {
    const { stdout } = await execFileAsync('gphoto2', ['--auto-detect'], { timeout: 4000 });
    const lines = stdout.split(/\r?\n/);
    for (const line of lines) {
      const m = /^(.+?)\s+(usb:\d+,\d+)\s*$/.exec(line.trim());
      if (m) {
        cachedCamera = {
          installed: true,
          available: true,
          model: m[1].trim(),
          port: m[2].trim(),
          checkedAt: Date.now(),
        };
        return cachedCamera;
      }
    }
    cachedCamera = { installed: true, available: false, model: null, port: null, checkedAt: Date.now() };
    return cachedCamera;
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : null;
    cachedCamera = {
      installed: code !== 'ENOENT',
      available: false,
      model: null,
      port: null,
      checkedAt: Date.now(),
    };
    return cachedCamera;
  }
}

async function releaseGvfsMount() {
  try {
    await execFileAsync('gio', ['mount', '-s', 'gphoto2'], { timeout: 2500 });
  } catch {
    // Best-effort only
  }
}

async function stopExternalGphotoMovieProcesses() {
  try {
    const { stdout } = await execFileAsync('pgrep', ['-f', 'gphoto2.*--capture-movie'], {
      timeout: 2000,
    });
    const managedPid = liveGphotoProc?.pid ?? -1;
    const pids = stdout
      .split(/\r?\n/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 1 && n !== process.pid && n !== managedPid);

    if (pids.length === 0) return false;

    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGINT');
      } catch {
        // ignore
      }
    }

    const deadline = Date.now() + 1800;
    while (Date.now() < deadline) {
      let anyAlive = false;
      for (const pid of pids) {
        try {
          process.kill(pid, 0);
          anyAlive = true;
        } catch {
          // exited
        }
      }
      if (!anyAlive) break;
      await sleep(70);
    }

    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function stopOnlyGphotoMovie() {
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  const gProc = liveGphotoProc;
  liveGphotoProc = null;

  if (!gProc || gProc.exitCode !== null) return false;

  try {
    gProc.kill('SIGINT');
  } catch {
    // ignore
  }

  const deadline = Date.now() + 3500;
  while (Date.now() < deadline) {
    if (gProc.exitCode !== null) break;
    await sleep(60);
  }

  if (gProc.exitCode === null) {
    try {
      gProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    await sleep(400);
  }
  if (gProc.exitCode === null) {
    try {
      gProc.kill('SIGKILL');
    } catch {
      // ignore
    }
    await sleep(250);
  }
  return true;
}

function registerExitCleanup() {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  const cleanup = () => {
    liveWantRunning = false;
    if (keepaliveTimer) clearInterval(keepaliveTimer);
    if (restartTimer) clearTimeout(restartTimer);
    if (liveGphotoProc && liveGphotoProc.exitCode === null) {
      try {
        liveGphotoProc.kill('SIGINT');
      } catch {
        // ignore
      }
    }
    if (liveFfmpegProc && liveFfmpegProc.exitCode === null) {
      try {
        liveFfmpegProc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  };
  process.once('exit', cleanup);
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
}

function writeFrameToFfmpeg(jpegBuf) {
  if (!liveFfmpegProc || liveFfmpegProc.exitCode !== null || !liveFfmpegProc.stdin.writable) {
    return;
  }
  // Drop frame if ffmpeg stdin is backpressured rather than buffering stale latency
  if (liveFfmpegProc.stdin.writableLength > 512 * 1024) {
    return;
  }
  try {
    liveFfmpegProc.stdin.write(jpegBuf);
  } catch {
    // Ignore transient EPIPE if ffmpeg is restarting
  }
}

function ensureKeepaliveTimer() {
  if (keepaliveTimer) return;
  // Whenever gphoto2 is paused (shutter capture or brief reconnect), keep feeding the
  // last live-view frame at ~10 fps so `/dev/video10` NEVER stalls or closes in Chrome!
  keepaliveTimer = setInterval(() => {
    if (!liveFfmpegProc || liveFfmpegProc.exitCode !== null) return;
    if (!lastJpegFrame) return;
    const staleMs = Date.now() - lastFrameAt;
    if (isCapturing || staleMs > 250) {
      writeFrameToFfmpeg(lastJpegFrame);
    }
  }, 100);
}

function ensurePersistentFfmpeg() {
  if (!fs.existsSync(VIDEO_DEV)) {
    return false;
  }
  if (liveFfmpegProc && liveFfmpegProc.exitCode === null) {
    return true;
  }

  registerExitCleanup();

  const ffmpeg = spawn(
    getFfmpegBin(),
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      '-err_detect',
      'ignore_err',
      '-probesize',
      '32768',
      '-analyzeduration',
      '0',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-i',
      'pipe:0',
      '-vcodec',
      'rawvideo',
      '-pix_fmt',
      'yuv420p',
      '-threads',
      '2',
      '-f',
      'v4l2',
      VIDEO_DEV,
    ],
    {
      stdio: ['pipe', 'ignore', 'pipe'],
    },
  );

  ffmpeg.stderr?.on('data', (chunk) => {
    const text = chunk.toString('utf8').trim();
    if (text) {
      console.warn(`[cameraService/ffmpeg] ${text}`);
    }
  });

  ffmpeg.stdin.on('error', () => {
    // Prevent unhandled EPIPE crash
  });
  ffmpeg.on('error', () => {
    if (liveFfmpegProc === ffmpeg) liveFfmpegProc = null;
  });
  ffmpeg.on('exit', () => {
    if (liveFfmpegProc === ffmpeg) liveFfmpegProc = null;
  });

  liveFfmpegProc = ffmpeg;
  ensureKeepaliveTimer();
  return true;
}

function scheduleGphotoRestart(delayMs = 1500) {
  if (!liveWantRunning || isCapturing || restartTimer) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    if (liveWantRunning && !isCapturing) {
      void startGphotoMoviePump();
    }
  }, delayMs);
}

async function startGphotoMoviePump() {
  if (!liveWantRunning || isCapturing) return false;
  if (!fs.existsSync(VIDEO_DEV)) return false;
  if (liveGphotoProc && liveGphotoProc.exitCode === null) return true;

  await stopExternalGphotoMovieProcesses();
  await releaseGvfsMount();

  if (!liveWantRunning || isCapturing) return false;
  if (!ensurePersistentFfmpeg()) return false;

  const gphoto = spawn('gphoto2', ['--stdout', '--capture-movie'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  liveGphotoProc = gphoto;

  let pendingBuf = Buffer.alloc(0);
  let sawErrorText = '';

  gphoto.stdout.on('data', (chunk) => {
    pendingBuf = pendingBuf.length === 0 ? chunk : Buffer.concat([pendingBuf, chunk]);

    // Extract every complete JPEG frame (FF D8 FF ... FF D9)
    while (pendingBuf.length >= 5) {
      const start = pendingBuf.indexOf(SOI);
      if (start === -1) {
        // Keep trailing 2 bytes in case SOI splits across chunks
        pendingBuf = pendingBuf.subarray(Math.max(0, pendingBuf.length - 2));
        break;
      }
      if (start > 0) {
        pendingBuf = pendingBuf.subarray(start);
      }
      const end = pendingBuf.indexOf(EOI, 3);
      if (end === -1) {
        // Wait for more chunks; cap runaway buffer at 4 MB
        if (pendingBuf.length > 4 * 1024 * 1024) {
          pendingBuf = Buffer.alloc(0);
        }
        break;
      }
      const frame = Buffer.from(pendingBuf.subarray(0, end + 2));
      pendingBuf = pendingBuf.subarray(end + 2);

      lastJpegFrame = frame;
      lastFrameAt = Date.now();
      if (!isCapturing) {
        writeFrameToFfmpeg(frame);
      }
    }
  });

  gphoto.stderr.on('data', (chunk) => {
    if (sawErrorText.length < 1024) {
      sawErrorText += chunk.toString('utf8');
    }
  });

  gphoto.on('error', () => {
    if (liveGphotoProc === gphoto) liveGphotoProc = null;
    scheduleGphotoRestart(2000);
  });

  gphoto.on('exit', (code, signal) => {
    if (liveGphotoProc === gphoto) liveGphotoProc = null;
    if (sawErrorText.trim()) {
      console.warn(`[cameraService/gphoto2 exit code=${code} sig=${signal}] ${sawErrorText.trim()}`);
    }
    if (!liveWantRunning || isCapturing) return;

    // If Canon hit PTP Timeout, do a careful USB reset + GVFS unmount before reconnecting
    if (/PTP Timeout|Timeout reading/i.test(sawErrorText)) {
      void (async () => {
        await execFileAsync('gphoto2', ['--reset'], { timeout: 4000 }).catch(() => {});
        await sleep(900);
        await releaseGvfsMount();
        scheduleGphotoRestart(400);
      })();
    } else {
      scheduleGphotoRestart(1500);
    }
  });

  return true;
}

export async function ensurePersistentLiveView() {
  if (!fs.existsSync(VIDEO_DEV)) return false;
  const status = await detectGphotoCamera();
  if (!status.available) return false;
  liveWantRunning = true;
  ensurePersistentFfmpeg();
  if (!isCapturing && (!liveGphotoProc || liveGphotoProc.exitCode !== null)) {
    await startGphotoMoviePump();
  }
  return true;
}

function extractEmbeddedJpegFromCr2(buf) {
  // Canon CR2 is a little-endian TIFF container ("II", 42) whose IFD0
  // holds a full-resolution camera-processed JPEG (tags 0x0111 StripOffsets & 0x0117 StripByteCounts).
  if (buf.length < 16 || buf[0] !== 0x49 || buf[1] !== 0x49 || buf.readUInt16LE(2) !== 42) {
    return null;
  }
  const ifd0 = buf.readUInt32LE(4);
  if (ifd0 + 2 > buf.length) return null;
  const numEntries = buf.readUInt16LE(ifd0);
  let stripOffset = 0;
  let stripLength = 0;
  for (let i = 0; i < numEntries; i++) {
    const pos = ifd0 + 2 + i * 12;
    if (pos + 12 > buf.length) break;
    const tag = buf.readUInt16LE(pos);
    const val = buf.readUInt32LE(pos + 8);
    if (tag === 0x0111) stripOffset = val;
    else if (tag === 0x0117) stripLength = val;
  }
  if (
    stripOffset > 0 &&
    stripLength > 1024 &&
    stripOffset + stripLength <= buf.length &&
    buf[stripOffset] === 0xff &&
    buf[stripOffset + 1] === 0xd8 &&
    buf[stripOffset + 2] === 0xff
  ) {
    return buf.subarray(stripOffset, stripOffset + stripLength);
  }
  return null;
}

function endsWithJpegEoi(filePath) {
  try {
    const { size } = fs.statSync(filePath);
    if (size < 4) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const tail = Buffer.alloc(2);
      fs.readSync(fd, tail, 0, 2, size - 2);
      return tail.equals(EOI);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/**
 * Fires the shutter and resolves as soon as the photo is completely on disk. gphoto2 keeps draining
 * camera events for ~3.5s after that, so waiting for its exit would double the customer's wait;
 * `captureExited` lets the next capture wait for the USB session to be free instead.
 */
function shootToDir(tmpDir, timeoutMs = 15000) {
  const listFiles = () => fs.readdirSync(tmpDir).map((name) => path.join(tmpDir, name));
  const proc = spawn(
    'gphoto2',
    [
      '--capture-image-and-download',
      '--filename',
      path.join(tmpDir, 'shot.%C'),
      '--force-overwrite',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } },
  );
  let output = '';
  const collect = (chunk) => {
    output = (output + chunk.toString()).slice(-4000);
  };
  proc.stdout.on('data', collect);
  proc.stderr.on('data', collect);

  captureExited = new Promise((resolve) => {
    proc.once('close', resolve);
    proc.once('error', resolve);
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      fn(value);
    };
    const poll = setInterval(() => {
      const files = /Saving file as/i.test(output) ? listFiles() : [];
      if (files.length > 0 && files.every(endsWithJpegEoi)) settle(resolve, files);
    }, 40);
    const killer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    proc.once('error', (err) => {
      clearTimeout(killer);
      settle(reject, err);
    });
    proc.once('close', () => {
      clearTimeout(killer);
      if (settled) return;
      const files = listFiles();
      if (files.length > 0) settle(resolve, files);
      else {
        const detail = output.trim().slice(-200) || 'no output';
        settle(reject, new Error(`Shutter tidak menghasilkan file (${detail})`));
      }
    });
  });
}

async function captureFullResJpegInternal() {
  await captureExited;
  const liveWasActive = Boolean(liveGphotoProc && liveGphotoProc.exitCode === null);
  const status = await detectGphotoCamera(false);
  if (!status.available) {
    throw new Error('Kamera gPhoto2 tidak terdeteksi.');
  }

  isCapturing = true;
  const hadManaged = Boolean(liveWantRunning || liveWasActive);
  await stopOnlyGphotoMovie();
  const hadExternal = liveWasActive ? false : await stopExternalGphotoMovieProcesses();
  const shouldResumeLiveView = (hadManaged || hadExternal) && fs.existsSync(VIDEO_DEV);
  if (shouldResumeLiveView) {
    liveWantRunning = true;
    // Keep persistent ffmpeg open & alive on /dev/video10 throughout shutter capture!
    ensurePersistentFfmpeg();
  }

  await releaseGvfsMount();
  if (hadManaged || hadExternal) {
    await sleep(350);
  }

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cekreklabs-gphoto-'));

  try {
    let files;
    try {
      files = await shootToDir(tmpDir);
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      console.warn(`[cameraService/capture] Percobaan 1 gagal, retry: ${msg}`);
      if (/PTP Timeout|Timeout reading|Could not claim/i.test(msg)) {
        await execFileAsync('gphoto2', ['--reset'], { timeout: 4000 }).catch(() => {});
        await sleep(850);
      } else {
        await sleep(450);
      }
      await releaseGvfsMount();
      files = await shootToDir(tmpDir);
    }

    // 1. Prefer native JPEG file (magic bytes FF D8 FF)
    let jpegBuffer = null;
    const loadedFiles = [];
    for (const filePath of files) {
      const buf = await fs.promises.readFile(filePath);
      loadedFiles.push({ filePath, buf });
      if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        jpegBuffer = buf;
        break;
      }
    }

    // 2. If camera is set to RAW (.CR2), extract embedded full-res JPEG from IFD0
    if (!jpegBuffer) {
      for (const { buf } of loadedFiles) {
        const embedded = extractEmbeddedJpegFromCr2(buf);
        if (embedded) {
          jpegBuffer = embedded;
          break;
        }
      }
    }

    // 3. Final fallback via FFmpeg
    if (!jpegBuffer) {
      const convertedPath = path.join(tmpDir, 'converted.jpg');
      await execFileAsync(
        getFfmpegBin(),
        ['-hide_banner', '-loglevel', 'error', '-y', '-i', files[0], '-q:v', '2', convertedPath],
        { timeout: 15000 },
      );
      jpegBuffer = await fs.promises.readFile(convertedPath);
    }

    console.info(
      `[cameraService/capture] OK (${status.model || 'Canon EOS'}, ${(jpegBuffer.length / (1024 * 1024)).toFixed(2)} MB)`,
    );

    return {
      buffer: jpegBuffer,
      model: status.model || 'Canon EOS',
      port: status.port,
    };
  } finally {
    fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    void captureExited.then(() => {
      isCapturing = false;
      if (shouldResumeLiveView) {
        // Resume gphoto2 live-view cleanly into the EXACT SAME persistent ffmpeg process
        scheduleGphotoRestart(350);
      }
    });
  }
}

export async function handleCameraApiRequest(req, res, pathname) {
  // GET /api/booth/camera/status
  if (req.method === 'GET' && pathname === '/api/booth/camera/status') {
    const status = await detectGphotoCamera(false);
    const videoDevExists = fs.existsSync(VIDEO_DEV);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(
      JSON.stringify({
        ok: true,
        ...status,
        videoDevice: videoDevExists ? VIDEO_DEV : null,
        streamManaged: Boolean(liveFfmpegProc && liveFfmpegProc.exitCode === null),
        livePumpActive: Boolean(liveGphotoProc && liveGphotoProc.exitCode === null),
      }),
    );
    return true;
  }

  // POST /api/booth/camera/start-live — Explicitly start/resume persistent live-view bridge
  if (req.method === 'POST' && pathname === '/api/booth/camera/start-live') {
    const started = await ensurePersistentLiveView();
    res.statusCode = started ? 200 : 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(
      JSON.stringify({
        ok: started,
        videoDevice: fs.existsSync(VIDEO_DEV) ? VIDEO_DEV : null,
        streamManaged: Boolean(liveFfmpegProc && liveFfmpegProc.exitCode === null),
        livePumpActive: Boolean(liveGphotoProc && liveGphotoProc.exitCode === null),
      }),
    );
    return true;
  }

  // POST /api/booth/camera/capture — Trigger physical shutter & return full-res JPEG
  if (req.method === 'POST' && pathname === '/api/booth/camera/capture') {
    const run = captureLock.then(() => captureFullResJpegInternal());
    captureLock = run.catch(() => {});

    try {
      const result = await run;
      res.statusCode = 200;
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Camera-Model', result.model);
      res.setHeader('Content-Length', String(result.buffer.length));
      res.end(result.buffer);
    } catch (err) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : 'Gagal memicu shutter kamera.',
        }),
      );
    }
    return true;
  }

  return false;
}

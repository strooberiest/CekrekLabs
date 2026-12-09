/**
 * CekrekLabs Local Backend FFmpeg HD MP4 Media Processing & Motion-Quality Service
 *
 * Pure MP4 (H.264) pipeline — ZERO GIF generation, ZERO fake frame duplication:
 * - `cekreklabs-live-raw.mp4`: full-session chronological recording (H.264 High@L4.1, yuv420p,
 *   CRF 21, +faststart, no audio, 720p HD when supported, true native timestamps preserved via
 *   `-fps_mode passthrough` + 90 kHz timescale — NEVER upscales or duplicates frames!)
 * - `cekreklabs-live-framed.mp4`: edited multi-slot photobox video preserving frame, per-slot idol,
 *   filters, adjustments, crop, zoom, mirror, and stickers (H.264 High@L4.1, yuv420p, CRF 21, +faststart, no audio)
 * - Accurate timestamp probing (handles Chromium WebM files with missing container `Duration` header
 *   and `1000/1` timebase without misdetecting FPS!)
 * - Motion-quality diagnostics: per-frame PTS gap/drop analysis + `mpdecimate` visual duplicate & frozen-frame detector.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const FFMPEG_CANDIDATES = [
  process.env.FFMPEG_PATH,
  '/usr/local/bin/ffmpeg',
  '/opt/homebrew/bin/ffmpeg',
  'ffmpeg',
].filter(Boolean);

const FFPROBE_CANDIDATES = [
  process.env.FFPROBE_PATH,
  '/usr/local/bin/ffprobe',
  '/opt/homebrew/bin/ffprobe',
  'ffprobe',
].filter(Boolean);

let resolvedFfmpegPath = null;
let resolvedFfprobePath = null;

function findExecutable(candidates) {
  for (const bin of candidates) {
    if (bin.includes('/') && fs.existsSync(bin)) {
      return bin;
    }
  }
  return candidates[candidates.length - 1];
}

export function resolveFfmpegBinary() {
  if (!resolvedFfmpegPath) {
    resolvedFfmpegPath = findExecutable(FFMPEG_CANDIDATES);
  }
  return resolvedFfmpegPath;
}

export function getFfmpegBin() {
  if (!resolvedFfmpegPath) {
    resolvedFfmpegPath = findExecutable(FFMPEG_CANDIDATES);
  }
  return resolvedFfmpegPath;
}

export function getFfprobeBin() {
  if (!resolvedFfprobePath) {
    resolvedFfprobePath = findExecutable(FFPROBE_CANDIDATES);
  }
  return resolvedFfprobePath;
}

export async function checkFfmpegAvailable() {
  try {
    const { stdout } = await execFileAsync(getFfmpegBin(), ['-version'], { timeout: 5000 });
    const firstLine = stdout.split(/\r?\n/)[0] || '';
    return { available: true, version: firstLine, bin: getFfmpegBin() };
  } catch {
    return { available: false, version: null, bin: getFfmpegBin() };
  }
}

function parseFraction(raw) {
  if (!raw || typeof raw !== 'string') return 0;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    return den > 0 ? num / den : 0;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function computeMedian(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Inspects top-level ISO BMFF atoms in an MP4 file to verify `-movflags +faststart`
 * placed the `moov` atom before `mdat` (required for instant streaming/playback on iPhone & Android).
 */
export function checkMp4FastStart(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const stat = fs.fstatSync(fd);
      let pos = 0;
      const header = Buffer.alloc(16);
      let moovOffset = -1;
      let mdatOffset = -1;

      while (pos + 8 <= stat.size) {
        const bytesRead = fs.readSync(fd, header, 0, 16, pos);
        if (bytesRead < 8) break;
        let boxSize = header.readUInt32BE(0);
        const boxType = header.subarray(4, 8).toString('ascii');
        if (boxSize === 1 && bytesRead >= 16) {
          boxSize = Number(header.readBigUInt64BE(8));
        } else if (boxSize === 0) {
          boxSize = stat.size - pos;
        }
        if (boxSize < 8) break;

        if (boxType === 'moov' && moovOffset < 0) moovOffset = pos;
        if (boxType === 'mdat' && mdatOffset < 0) mdatOffset = pos;
        if (moovOffset >= 0 && mdatOffset >= 0) break;
        pos += boxSize;
      }

      return moovOffset >= 0 && (mdatOffset < 0 || moovOffset < mdatOffset);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/**
 * Fast packet-level PTS timestamp inspection (zero pixel decoding!).
 * Critical for Chromium MediaRecorder WebM files which omit the container `Duration` header
 * and report bogus `avg_frame_rate = 1000/1` or `0/0`.
 */
export async function readPacketTimestamps(filePath) {
  const { stdout } = await execFileAsync(
    getFfprobeBin(),
    [
      '-v',
      'quiet',
      '-select_streams',
      'v:0',
      '-show_entries',
      'packet=pts_time,dts_time,duration_time',
      '-print_format',
      'json',
      filePath,
    ],
    { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
  );

  const parsed = JSON.parse(stdout || '{}');
  const packets = Array.isArray(parsed.packets) ? parsed.packets : [];
  const ptsList = [];
  let lastDuration = 0;

  for (const pkt of packets) {
    const t = Number(pkt.pts_time ?? pkt.dts_time);
    if (Number.isFinite(t)) {
      ptsList.push(t);
    }
    const d = Number(pkt.duration_time);
    if (Number.isFinite(d) && d > 0) {
      lastDuration = d;
    }
  }

  ptsList.sort((a, b) => a - b);
  const deltasSec = [];
  for (let i = 1; i < ptsList.length; i++) {
    const dt = ptsList[i] - ptsList[i - 1];
    if (dt > 0.0005) deltasSec.push(dt);
  }

  const medianDeltaSec = computeMedian(deltasSec) || lastDuration || 1 / 30;
  const maxDeltaSec = deltasSec.length ? Math.max(...deltasSec) : medianDeltaSec;
  const minDeltaSec = deltasSec.length ? Math.min(...deltasSec) : medianDeltaSec;
  const trueDurationSec =
    ptsList.length >= 2
      ? Math.max(0.05, ptsList[ptsList.length - 1] - ptsList[0] + medianDeltaSec)
      : ptsList.length === 1
        ? medianDeltaSec
        : 0;

  // Count frame gaps exceeding 1.75x the median frame interval (true dropped frames!)
  let droppedFrames = 0;
  for (const dt of deltasSec) {
    if (dt > medianDeltaSec * 1.75) {
      droppedFrames += Math.max(1, Math.round(dt / medianDeltaSec) - 1);
    }
  }

  return {
    packetCount: packets.length,
    ptsCount: ptsList.length,
    firstPtsSec: ptsList[0] ?? 0,
    lastPtsSec: ptsList[ptsList.length - 1] ?? 0,
    trueDurationSec: Math.round(trueDurationSec * 1000) / 1000,
    medianDeltaMs: Math.round(medianDeltaSec * 10000) / 10,
    minDeltaMs: Math.round(minDeltaSec * 10000) / 10,
    maxDeltaMs: Math.round(maxDeltaSec * 10000) / 10,
    droppedFrames,
  };
}

/**
 * Probes any video file using `ffprobe` to report exact resolution, frame count,
 * TRUE duration (even for headerless Chromium WebM recordings), true effective FPS,
 * codec, profile, pixel format, audio stream count, faststart, and file size.
 */
export async function probeMediaFile(filePath) {
  const stat = fs.statSync(filePath);
  const { stdout } = await execFileAsync(
    getFfprobeBin(),
    [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      '-count_frames',
      filePath,
    ],
    { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
  );

  const parsed = JSON.parse(stdout || '{}');
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video') || streams[0] || null;
  const audioStreams = streams.filter((s) => s.codec_type === 'audio').length;
  const format = parsed.format || {};

  const width = Number(videoStream?.width) || 0;
  const height = Number(videoStream?.height) || 0;
  let frameCount =
    Number(videoStream?.nb_read_frames) || Number(videoStream?.nb_frames) || 0;
  let durationSec = Number(format.duration) || Number(videoStream?.duration) || 0;
  const avgFrameRate = parseFraction(videoStream?.avg_frame_rate);

  // Guard against Chromium MediaRecorder WebM files where `format.duration` is missing/NaN
  // or `avg_frame_rate` reports container timebase (`1000/1` or `0/0`)!
  let packetTiming = null;
  if (
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    frameCount <= 0 ||
    avgFrameRate > 120 ||
    avgFrameRate <= 0
  ) {
    packetTiming = await readPacketTimestamps(filePath).catch(() => null);
    if (packetTiming) {
      if ((!Number.isFinite(durationSec) || durationSec <= 0) && packetTiming.trueDurationSec > 0) {
        durationSec = packetTiming.trueDurationSec;
      }
      if (frameCount <= 0 && packetTiming.packetCount > 0) {
        frameCount = packetTiming.packetCount;
      }
    }
  }

  const durationMs = Math.round(Math.max(0, durationSec) * 1000);
  const computedFps =
    durationSec > 0 && frameCount > 0
      ? frameCount / durationSec
      : avgFrameRate > 0 && avgFrameRate <= 120
        ? avgFrameRate
        : 0;
  const effectiveFps = Math.round(computedFps * 100) / 100;
  const avgDelayMs =
    frameCount > 0 && durationMs > 0 ? Math.round((durationMs / frameCount) * 10) / 10 : 0;

  return {
    width,
    height,
    frameCount,
    durationSec: Math.round(durationSec * 100) / 100,
    durationMs,
    effectiveFps,
    avgDelayMs,
    codec: videoStream?.codec_name || 'unknown',
    profile: videoStream?.profile || 'unknown',
    level: Number(videoStream?.level) || 0,
    pixFmt: videoStream?.pix_fmt || 'unknown',
    audioStreams,
    hasFastStart: filePath.toLowerCase().endsWith('.mp4') ? checkMp4FastStart(filePath) : false,
    sizeBytes: stat.size,
    ...(packetTiming ? { packetTiming } : {}),
  };
}

/**
 * Full Motion-Quality Diagnostic Analyzer:
 * Combines packet/frame PTS timing with FFmpeg `mpdecimate` visual duplicate detection
 * so fake-30fps duplicated or frozen videos are caught objectively (never trusting metadata FPS alone).
 */
export async function analyzeVideoMotionQuality(filePath) {
  const probe = await probeMediaFile(filePath);
  const timing = probe.packetTiming ?? (await readPacketTimestamps(filePath));

  // Run FFmpeg `mpdecimate` in debug mode to detect visually duplicate consecutive frames
  // (thresholds tuned to catch exact/near-identical codec-duplicated frames without false-triggering on subtle motion)
  const { stderr } = await execFileAsync(
    getFfmpegBin(),
    [
      '-hide_banner',
      '-i',
      filePath,
      '-vf',
      'mpdecimate=hi=64*6:lo=64*2:frac=0.25',
      '-loglevel',
      'debug',
      '-f',
      'null',
      '-',
    ],
    { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 },
  ).catch((err) => ({ stderr: err?.stderr || '' }));

  let duplicateFrames = 0;
  let currentDupRun = 0;
  let maxDupRun = 0;

  for (const line of String(stderr || '').split(/\r?\n/)) {
    if (!line.includes('Parsed_mpdecimate')) continue;
    if (line.includes('drop pts:')) {
      duplicateFrames += 1;
      currentDupRun += 1;
      if (currentDupRun > maxDupRun) maxDupRun = currentDupRun;
    } else if (line.includes('keep pts:')) {
      currentDupRun = 0;
    }
  }

  const totalFrames = Math.max(probe.frameCount, timing.packetCount, 1);
  const duplicateFrameRatio = Math.round((duplicateFrames / totalFrames) * 10000) / 10000;
  const dupRunFrozenMs = Math.round((maxDupRun + 1) * timing.medianDeltaMs);
  const frozenFrameDurationMs = Math.round(
    Math.max(timing.maxDeltaMs, maxDupRun > 0 ? dupRunFrozenMs : 0),
  );

  return {
    width: probe.width,
    height: probe.height,
    codec: probe.codec,
    profile: probe.profile,
    pixFmt: probe.pixFmt,
    audioStreams: probe.audioStreams,
    hasFastStart: probe.hasFastStart,
    sizeBytes: probe.sizeBytes,
    durationSec: probe.durationSec,
    durationMs: probe.durationMs,
    frameCount: probe.frameCount,
    avgFps: probe.effectiveFps,
    medianFrameDeltaMs: timing.medianDeltaMs,
    minFrameDeltaMs: timing.minDeltaMs,
    maxFrameDeltaMs: timing.maxDeltaMs,
    droppedFrames: timing.droppedFrames,
    duplicateFrames,
    duplicateFrameRatio,
    maxConsecutiveDuplicateFrames: maxDupRun,
    frozenFrameDurationMs,
  };
}

/**
 * Encodes full-session raw camera recording into universal HD H.264 MP4 (`cekreklabs-live-raw.mp4`):
 * - H.264 High@L4.1 (`libx264`), `yuv420p`, CRF 21 (20-23 range), `-movflags +faststart`, `-an` (no audio)
 * - Caps at 720p HD by default when camera supports 720p+ (NEVER upscales lower sources!)
 * - Preserves TRUE source frame timestamps via `-fps_mode passthrough` + 90 kHz timescale
 *   (NEVER duplicates frames to fake 30 FPS! Only caps via `fps=30` if true measured FPS > 31).
 */
export async function encodeRawSessionMp4({
  inputPath,
  outputPath,
  mirrored = false,
  maxHeight = 720,
  crf = 21,
}) {
  const startedAt = Date.now();
  const sourceProbe = await probeMediaFile(inputPath).catch(() => null);

  const filters = [];
  if (mirrored) filters.push('hflip');
  // Preserve native aspect ratio, never upscale above source height, cap cleanly at maxHeight (720p), TV-range yuv420p
  filters.push(`scale=-2:'min(${maxHeight},ih)':flags=lanczos:out_range=tv`);

  // CRITICAL: Only cap FPS if true measured FPS (from packet PTS / duration, NOT WebM 1000/1 timebase!) is genuinely > 31 FPS
  const trueSourceFps =
    sourceProbe && sourceProbe.effectiveFps > 0 && sourceProbe.effectiveFps <= 240
      ? sourceProbe.effectiveFps
      : 0;
  const needsFpsCap = trueSourceFps > 31;
  if (needsFpsCap) {
    filters.push('fps=30');
  }
  filters.push('format=yuv420p');

  const args = [
    '-y',
    '-i',
    inputPath,
    '-vf',
    filters.join(','),
    '-fps_mode',
    needsFpsCap ? 'cfr' : 'passthrough',
    '-video_track_timescale',
    '90000',
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level',
    '4.1',
    '-preset',
    'veryfast',
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-color_range',
    'tv',
    '-movflags',
    '+faststart',
    '-an',
    outputPath,
  ];

  await execFileAsync(getFfmpegBin(), args, { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
  const probe = await probeMediaFile(outputPath);

  return {
    ...probe,
    sourceProbe,
    encodingMs: Date.now() - startedAt,
  };
}

/**
 * Extracts crisp, frame-accurate per-slot frames from `[startMs, endMs]` using post-input `trim`
 * and `-fps_mode passthrough` (ZERO keyframe-seek drift, ZERO fake frame duplication!).
 * Only caps FPS via `fps=30` if source genuinely exceeds 31 FPS.
 */
export async function extractSlotFramesWithFfmpeg({
  videoPath,
  outDir,
  startMs,
  endMs,
  targetMaxFps = 30,
  sourceFps = 0,
  maxFrames = 180,
  maxLongSide = 960,
}) {
  fs.mkdirSync(outDir, { recursive: true });
  const startSec = Math.max(0, startMs / 1000);
  const endSec = Math.max(startSec + 0.25, endMs / 1000);
  const durationSec = endSec - startSec;

  let effectiveSourceFps = sourceFps;
  if (!effectiveSourceFps || effectiveSourceFps <= 0 || effectiveSourceFps > 120) {
    const p = await probeMediaFile(videoPath).catch(() => null);
    effectiveSourceFps =
      p && p.effectiveFps > 0 && p.effectiveFps <= 120 ? p.effectiveFps : targetMaxFps;
  }

  const scaleExpr = `scale='if(gte(iw,ih),min(${maxLongSide},iw),-2)':'if(gte(iw,ih),-2,min(${maxLongSide},ih))':flags=lanczos`;
  const needsFpsCap = effectiveSourceFps > targetMaxFps + 1;
  const vfParts = [
    `trim=start=${startSec.toFixed(3)}:end=${endSec.toFixed(3)}`,
    'setpts=PTS-STARTPTS',
  ];
  if (needsFpsCap) {
    vfParts.push(`fps=${targetMaxFps}`);
  }
  vfParts.push(scaleExpr);

  // Coarse fast seek slightly before startSec (if > 1.5s in) to speed up long videos while keeping post-input trim frame-accurate
  const fastSeekSec = startSec > 1.5 ? Math.max(0, startSec - 1.5) : 0;
  const relativeStart = startSec - fastSeekSec;
  const relativeEnd = endSec - fastSeekSec;
  vfParts[0] = `trim=start=${relativeStart.toFixed(3)}:end=${relativeEnd.toFixed(3)}`;

  const args = ['-y'];
  if (fastSeekSec > 0) {
    args.push('-ss', fastSeekSec.toFixed(3));
  }
  args.push(
    '-i',
    videoPath,
    '-vf',
    vfParts.join(','),
    '-fps_mode',
    needsFpsCap ? 'cfr' : 'passthrough',
    '-frames:v',
    String(maxFrames),
    '-q:v',
    '2',
    '-an',
    path.join(outDir, 'frame-%04d.jpg'),
  );

  await execFileAsync(getFfmpegBin(), args, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });

  const files = fs
    .readdirSync(outDir)
    .filter((f) => /^frame-\d+\.jpg$/i.test(f))
    .sort();

  const actualWindowFps =
    files.length >= 2 && durationSec > 0
      ? Math.round(Math.min(targetMaxFps, files.length / durationSec) * 100) / 100
      : Math.round(Math.min(targetMaxFps, effectiveSourceFps) * 100) / 100;

  return {
    files,
    fps: Math.max(5, Math.min(targetMaxFps, actualWindowFps || effectiveSourceFps)),
    durationSec: Math.round(durationSec * 1000) / 1000,
  };
}

/**
 * Encodes a composited sequence of HD framed strip images (`frame-0001.jpg..`) at exact source-matched FPS
 * into universal HD H.264 MP4 (`cekreklabs-live-framed.mp4`) playable on Android, iPhone, Windows, and macOS.
 */
export async function encodeFramedSequenceToMp4({
  framesDir,
  outputPath,
  fps = 30,
  crf = 21,
}) {
  const startedAt = Date.now();
  // Preserve exact fractional source FPS (e.g. 24.0, 29.97, 30.0) without distorting playback speed
  const clampedFps = Math.max(5, Math.min(30, Number(fps) || 30));
  const fpsArg = (Math.round(clampedFps * 100) / 100).toString();
  const sampleFile = fs
    .readdirSync(framesDir)
    .find((f) => /^frame-\d+\.jpg$/i.test(f));
  const padWidth = sampleFile ? (sampleFile.match(/\d+/)?.[0]?.length ?? 4) : 4;
  const inputPattern = path.join(framesDir, `frame-%0${padWidth}d.jpg`);

  await execFileAsync(
    getFfmpegBin(),
    [
      '-y',
      '-framerate',
      fpsArg,
      '-i',
      inputPattern,
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=full:out_range=tv,format=yuv420p',
      '-c:v',
      'libx264',
      '-profile:v',
      'high',
      '-level',
      '4.1',
      '-preset',
      'veryfast',
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-color_range',
      'tv',
      '-movflags',
      '+faststart',
      '-an',
      outputPath,
    ],
    { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 },
  );

  const probe = await probeMediaFile(outputPath);

  return {
    ...probe,
    encodingMs: Date.now() - startedAt,
  };
}

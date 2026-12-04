/**
 * CekrekLabs Local Backend FFmpeg HD MP4 Media Processing Service
 *
 * Pure MP4 (H.264) pipeline — ZERO GIF generation:
 * - `cekreklabs-live-raw.mp4`: full-session chronological recording (H.264 High@L4.1, yuv420p,
 *   CRF 21, +faststart, no audio, up to 1080p native resolution, native FPS up to 30 — never upscales or duplicates frames)
 * - `cekreklabs-live-framed.mp4`: edited multi-slot photobox video preserving frame, per-slot idol,
 *   filters, adjustments, crop, zoom, mirror, and stickers (H.264 High@L4.1, yuv420p, CRF 21, +faststart, no audio)
 * - Universal playback compatibility: Android, iPhone (iOS Photos/Safari), Windows, and macOS
 * - Inspects actual output metadata via `ffprobe` + ISO BMFF box check (`moov` before `mdat`)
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
 * Probes any video file using `ffprobe` to report exact resolution, frame count,
 * duration, effective FPS, codec, profile, pixel format, audio stream count, faststart, and file size.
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
  const frameCount =
    Number(videoStream?.nb_read_frames) || Number(videoStream?.nb_frames) || 0;
  const durationSec =
    Number(format.duration) || Number(videoStream?.duration) || 0;
  const durationMs = Math.round(durationSec * 1000);
  const avgFrameRate = parseFraction(videoStream?.avg_frame_rate);
  const effectiveFps =
    durationSec > 0 && frameCount > 0
      ? Math.round((frameCount / durationSec) * 100) / 100
      : Math.round(avgFrameRate * 100) / 100;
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
  };
}

/**
 * Encodes full-session raw camera recording into universal HD H.264 MP4 (`cekreklabs-live-raw.mp4`):
 * - H.264 High@L4.1 (`libx264`), `yuv420p`, CRF 21, `-movflags +faststart`, `-an` (no audio)
 * - Preserves native camera aspect ratio & resolution up to 1080p (NEVER upscales 720p to 1080p!)
 * - Preserves native camera FPS up to 30 FPS (`-fps_mode passthrough`, NEVER duplicates frames!)
 */
export async function encodeRawSessionMp4({
  inputPath,
  outputPath,
  mirrored = false,
  maxHeight = 1080,
  crf = 21,
}) {
  const startedAt = Date.now();
  const sourceProbe = await probeMediaFile(inputPath).catch(() => null);

  const filters = [];
  if (mirrored) filters.push('hflip');
  // Preserve native aspect ratio, never upscale above source height, cap at maxHeight (1080p), true TV-range yuv420p
  filters.push(`scale=-2:'min(${maxHeight},ih)':flags=lanczos:out_range=tv`);
  const needsFpsCap = Boolean(sourceProbe && sourceProbe.effectiveFps > 31);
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
 * Extracts crisp per-slot frames from a slot's non-overlapping timestamp window
 * at the source recording's actual FPS (capped at 30 FPS — never duplicates frames to fake higher FPS).
 */
export async function extractSlotFramesWithFfmpeg({
  videoPath,
  outDir,
  startMs,
  endMs,
  targetMaxFps = 30,
  sourceFps = 0,
  maxFrames = 90,
  maxLongSide = 960,
}) {
  fs.mkdirSync(outDir, { recursive: true });
  const startSec = Math.max(0, startMs / 1000);
  const durationSec = Math.max(0.25, (endMs - startMs) / 1000);

  let effectiveSourceFps = sourceFps;
  if (!effectiveSourceFps || effectiveSourceFps <= 0) {
    const p = await probeMediaFile(videoPath).catch(() => null);
    effectiveSourceFps = p?.effectiveFps || targetMaxFps;
  }
  // Never invent/duplicate frames beyond source camera FPS
  const extractFps = Math.max(10, Math.min(targetMaxFps, Math.round(effectiveSourceFps)));
  const computedMaxFrames = Math.min(maxFrames, Math.max(2, Math.ceil(durationSec * extractFps)));

  const scaleExpr = `scale='if(gte(iw,ih),min(${maxLongSide},iw),-2)':'if(gte(iw,ih),-2,min(${maxLongSide},ih))':flags=lanczos`;

  await execFileAsync(
    getFfmpegBin(),
    [
      '-y',
      '-ss',
      startSec.toFixed(3),
      '-t',
      durationSec.toFixed(3),
      '-i',
      videoPath,
      '-vf',
      `fps=${extractFps},${scaleExpr}`,
      '-frames:v',
      String(computedMaxFrames),
      '-q:v',
      '2',
      '-an',
      path.join(outDir, 'frame-%03d.jpg'),
    ],
    { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
  );

  const files = fs
    .readdirSync(outDir)
    .filter((f) => /^frame-\d+\.jpg$/i.test(f))
    .sort();

  return { files, fps: extractFps };
}

/**
 * Encodes a composited sequence of HD framed strip images (`frame-001.jpg..`) at exact source-matched FPS
 * into universal HD H.264 MP4 (`cekreklabs-live-framed.mp4`) playable on Android, iPhone, Windows, and macOS.
 */
export async function encodeFramedSequenceToMp4({
  framesDir,
  outputPath,
  fps = 30,
  crf = 21,
}) {
  const startedAt = Date.now();
  const safeFps = Math.max(10, Math.min(30, Math.round(fps || 30)));
  const inputPattern = path.join(framesDir, 'frame-%03d.jpg');

  await execFileAsync(
    getFfmpegBin(),
    [
      '-y',
      '-framerate',
      String(safeFps),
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

#!/usr/bin/env node
/**
 * CekrekLabs MP4 Live Photo Diagnostic Benchmark (TEST A / TEST B / TEST C / TEST D)
 *
 * Benchmarks the full recording & FFmpeg MP4 pipeline on the host machine using a
 * real 15-second moving-subject 1280x720 @ 30 FPS source (~450 distinct moving frames)
 * AND verifies:
 * - TEST A: Direct clean MediaRecorder-style source recording (1280x720 @ 30 FPS H.264 / WebM)
 * - TEST B: Full photobox session RAW recording (15s continuous Chromium-style VFR WebM without Duration header)
 * - TEST C: Transcoded RAW MP4 (`cekreklabs-live-raw.mp4`) via `encodeRawSessionMp4()`
 * - TEST D: Composited Framed MP4 (`cekreklabs-live-framed.mp4`) via slot extraction + multi-slot compositing + `encodeFramedSequenceToMp4()`
 * - CONTROL: Deliberately duplicated 15fps->30fps video to prove `analyzeVideoMotionQuality()` catches fake 30 FPS!
 *
 * Reports exact ffprobe PTS timestamps, duplicate frame ratio, dropped frames, frozen frame duration,
 * encoding time, CPU usage, memory usage, and file size.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  analyzeVideoMotionQuality,
  checkFfmpegAvailable,
  encodeFramedSequenceToMp4,
  encodeRawSessionMp4,
  extractSlotFramesWithFfmpeg,
  getFfmpegBin,
} from '../server/ffmpegService.mjs';

const execFileAsync = promisify(execFile);

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function snapshotProcessUsage() {
  const mem = process.memoryUsage();
  const cpu = process.cpuUsage();
  const load = os.loadavg();
  return {
    rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    cpuUserMs: Math.round(cpu.user / 1000),
    cpuSystemMs: Math.round(cpu.system / 1000),
    load1m: Math.round(load[0] * 100) / 100,
    freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
  };
}

async function runBenchmark() {
  const ffmpegInfo = await checkFfmpegAvailable();
  if (!ffmpegInfo.available) {
    console.error('FFmpeg tidak tersedia!');
    process.exit(1);
  }

  const tmpDir = path.resolve(process.cwd(), '.booth-runtime', 'diagnostics', `bench-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const cpuInfo = os.cpus();
  console.log('========================================================================');
  console.log('CEKREKLABS — MP4 STUTTERING & RECORDING PERFORMANCE DIAGNOSTIC REPORT');
  console.log('========================================================================');
  console.log(`Host CPU       : ${cpuInfo[0]?.model || 'Unknown'} (${cpuInfo.length} logical cores)`);
  console.log(`Host RAM       : ${(os.totalmem() / (1024 ** 3)).toFixed(1)} GB`);
  console.log(`FFmpeg         : ${ffmpegInfo.version}`);
  console.log('------------------------------------------------------------------------\n');

  try {
    // ----------------------------------------------------------------------
    // TEST A: 15-second 1280x720 @ 30 FPS continuous moving-subject recording
    // Simulates direct hardware-accelerated H.264 MediaRecorder capture (450 distinct moving frames)
    // ----------------------------------------------------------------------
    const testAPath = path.join(tmpDir, 'test-a-direct-h264.mp4');
    const tA0 = Date.now();
    await execFileAsync(getFfmpegBin(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=15',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-b:v',
      '5000k',
      '-pix_fmt',
      'yuv420p',
      '-an',
      testAPath,
    ]);
    const testAGenMs = Date.now() - tA0;
    const testAMetrics = await analyzeVideoMotionQuality(testAPath);

    // ----------------------------------------------------------------------
    // TEST B: 15-second Chromium-style MediaRecorder WebM (VP8, NO container Duration header, 1000Hz timebase)
    // Reproduces the exact Chromium MediaRecorder output format during a 3-shot photobox session!
    // ----------------------------------------------------------------------
    const testBPath = path.join(tmpDir, 'test-b-session-raw.webm');
    const tB0 = Date.now();
    await execFileAsync(getFfmpegBin(), [
      '-y',
      '-i',
      testAPath,
      '-c:v',
      'libvpx',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-b:v',
      '5000k',
      '-live',
      '1',
      '-an',
      testBPath,
    ]);
    const testBGenMs = Date.now() - tB0;
    const testBMetrics = await analyzeVideoMotionQuality(testBPath);

    // ----------------------------------------------------------------------
    // TEST C: Transcoded RAW MP4 (`cekreklabs-live-raw.mp4`) from TEST B Chromium-style WebM
    // Verifies our fixed encodeRawSessionMp4() preserves all ~450 distinct frames with ZERO duplication!
    // ----------------------------------------------------------------------
    const testCPath = path.join(tmpDir, 'cekreklabs-live-raw.mp4');
    const cpuBeforeC = process.cpuUsage();
    const tC0 = Date.now();
    const rawEncodeRes = await encodeRawSessionMp4({
      inputPath: testBPath,
      outputPath: testCPath,
      mirrored: true,
      maxHeight: 720,
      crf: 21,
    });
    const testCEncodeMs = Date.now() - tC0;
    const cpuAfterC = process.cpuUsage(cpuBeforeC);
    const testCMetrics = await analyzeVideoMotionQuality(testCPath);

    // ----------------------------------------------------------------------
    // TEST D: Framed MP4 (`cekreklabs-live-framed.mp4`)
    // Extracts 3 non-overlapping 3-second slot windows (around t=4s, t=9s, t=13.5s) from TEST C
    // using our frame-accurate trim extractor, composites a 3-slot vertical 590x1770 strip,
    // and encodes cekreklabs-live-framed.mp4 at exact source FPS!
    // ----------------------------------------------------------------------
    const slotWindows = [
      { slotId: 0, startMs: 2500, endMs: 5500 },
      { slotId: 1, startMs: 7500, endMs: 10500 },
      { slotId: 2, startMs: 12000, endMs: 15000 },
    ];
    const tD0 = Date.now();
    const extractedSlots = [];
    for (const w of slotWindows) {
      const slotDir = path.join(tmpDir, `slot-${w.slotId}`);
      const res = await extractSlotFramesWithFfmpeg({
        videoPath: testCPath,
        outDir: slotDir,
        startMs: w.startMs,
        endMs: w.endMs,
        targetMaxFps: 30,
        sourceFps: rawEncodeRes.effectiveFps,
        maxFrames: 180,
        maxLongSide: 960,
      });
      extractedSlots.push({ ...w, dir: slotDir, ...res });
    }

    // Composite 3 moving slots simultaneously into 590x1770 framed strip frames (matching 1:3 photobox strip)
    const minSlotFrames = Math.min(...extractedSlots.map((s) => s.files.length));
    const framedFramesDir = path.join(tmpDir, 'framed-frames');
    fs.mkdirSync(framedFramesDir, { recursive: true });

    // Use FFmpeg filter_complex vstack on the extracted slot sequences to generate true 3-slot simultaneous strip frames
    await execFileAsync(getFfmpegBin(), [
      '-y',
      '-framerate',
      String(rawEncodeRes.effectiveFps),
      '-i',
      path.join(extractedSlots[0].dir, 'frame-%04d.jpg'),
      '-framerate',
      String(rawEncodeRes.effectiveFps),
      '-i',
      path.join(extractedSlots[1].dir, 'frame-%04d.jpg'),
      '-framerate',
      String(rawEncodeRes.effectiveFps),
      '-i',
      path.join(extractedSlots[2].dir, 'frame-%04d.jpg'),
      '-filter_complex',
      '[0:v]scale=590:590:force_original_aspect_ratio=increase,crop=590:590[v0];' +
        '[1:v]scale=590:590:force_original_aspect_ratio=increase,crop=590:590[v1];' +
        '[2:v]scale=590:590:force_original_aspect_ratio=increase,crop=590:590[v2];' +
        '[v0][v1][v2]vstack=inputs=3[out]',
      '-map',
      '[out]',
      '-frames:v',
      String(minSlotFrames),
      '-q:v',
      '2',
      path.join(framedFramesDir, 'frame-%04d.jpg'),
    ]);

    const testDPath = path.join(tmpDir, 'cekreklabs-live-framed.mp4');
    const framedEncodeRes = await encodeFramedSequenceToMp4({
      framesDir: framedFramesDir,
      outputPath: testDPath,
      fps: rawEncodeRes.effectiveFps,
      crf: 21,
    });
    const testDTotalMs = Date.now() - tD0;
    const testDMetrics = await analyzeVideoMotionQuality(testDPath);

    // ----------------------------------------------------------------------
    // NEGATIVE CONTROL: Deliberately duplicated 15fps -> 30fps video
    // Proves our duplicate-frame & frozen-frame detector catches fake 30 FPS!
    // ----------------------------------------------------------------------
    const controlFake30Path = path.join(tmpDir, 'control-fake-30fps.mp4');
    await execFileAsync(getFfmpegBin(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=15:duration=5',
      '-vf',
      'fps=30',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-an',
      controlFake30Path,
    ]);
    const controlMetrics = await analyzeVideoMotionQuality(controlFake30Path);

    const usage = snapshotProcessUsage();

    const report = {
      host: {
        cpuModel: cpuInfo[0]?.model || 'Unknown',
        logicalCores: cpuInfo.length,
        totalRamGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
        load1m: usage.load1m,
        nodeRssMb: usage.rssMb,
        nodeHeapUsedMb: usage.heapUsedMb,
        freeMemMb: usage.freeMemMb,
      },
      testA_directRecording: {
        requestedFps: 30,
        generationMs: testAGenMs,
        ...testAMetrics,
      },
      testB_sessionRawWebm: {
        requestedFps: 30,
        generationMs: testBGenMs,
        ...testBMetrics,
      },
      testC_transcodedRawMp4: {
        encodingMs: testCEncodeMs,
        nodeCpuMs: Math.round((cpuAfterC.user + cpuAfterC.system) / 1000),
        ...testCMetrics,
      },
      testD_compositedFramedMp4: {
        slotFrameCounts: extractedSlots.map((s) => s.files.length),
        slotExtractedFps: extractedSlots.map((s) => s.fps),
        totalPipelineMs: testDTotalMs,
        encodingMs: framedEncodeRes.encodingMs,
        ...testDMetrics,
      },
      negativeControl_fake30fpsDuplicated: controlMetrics,
    };

    const printRow = (label, m, extra = '') => {
      console.log(`[${label}]`);
      console.log(`  Resolution           : ${m.width}x${m.height} (${m.codec}/${m.profile}, ${m.pixFmt}, audio=${m.audioStreams}, faststart=${m.hasFastStart})`);
      console.log(`  Duration / Frames    : ${m.durationSec}s | ${m.frameCount} frames`);
      console.log(`  Average FPS          : ${m.avgFps} fps (median delta ${m.medianFrameDeltaMs} ms, max delta ${m.maxFrameDeltaMs} ms)`);
      console.log(`  Duplicate Frames     : ${m.duplicateFrames} (${(m.duplicateFrameRatio * 100).toFixed(2)}%)`);
      console.log(`  Dropped Frames       : ${m.droppedFrames}`);
      console.log(`  Frozen Frame Dur.    : ${m.frozenFrameDurationMs} ms`);
      console.log(`  File Size            : ${formatBytes(m.sizeBytes)}${extra ? ` | ${extra}` : ''}`);
      console.log('');
    };

    printRow('TEST A — Direct Clean 720p30 Source', testAMetrics, `gen=${testAGenMs}ms`);
    printRow('TEST B — Full Session Raw WebM (VP8, No Duration Header)', testBMetrics, `gen=${testBGenMs}ms`);
    printRow('TEST C — Transcoded RAW MP4 (cekreklabs-live-raw.mp4)', testCMetrics, `encode=${testCEncodeMs}ms`);
    printRow(
      'TEST D — Composited Framed MP4 (cekreklabs-live-framed.mp4)',
      testDMetrics,
      `slots=[${extractedSlots.map((s) => s.files.length).join(',')}] | encode=${framedEncodeRes.encodingMs}ms | total=${testDTotalMs}ms`,
    );
    printRow(
      'CONTROL — Fake 30 FPS (15 FPS Duplicated to 30 FPS)',
      controlMetrics,
      'proves detector catches duplicate frames',
    );

    console.log('System Snapshot:', JSON.stringify(report.host));
    console.log('\nJSON_REPORT_BEGIN');
    console.log(JSON.stringify(report, null, 2));
    console.log('JSON_REPORT_END');

    // Sanity assertions
    if (testCMetrics.frameCount < 440 || testCMetrics.duplicateFrameRatio > 0.02) {
      throw new Error(
        `TEST C failed motion quality gate: frames=${testCMetrics.frameCount}, dupRatio=${testCMetrics.duplicateFrameRatio}`,
      );
    }
    if (testDMetrics.frameCount < 85 || testDMetrics.duplicateFrameRatio > 0.02) {
      throw new Error(
        `TEST D failed motion quality gate: frames=${testDMetrics.frameCount}, dupRatio=${testDMetrics.duplicateFrameRatio}`,
      );
    }
    if (controlMetrics.duplicateFrameRatio < 0.4) {
      throw new Error(
        `Control duplicate detector did not catch fake 30fps: dupRatio=${controlMetrics.duplicateFrameRatio}`,
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runBenchmark().catch((err) => {
  console.error('Diagnostic benchmark failed:', err);
  process.exit(1);
});

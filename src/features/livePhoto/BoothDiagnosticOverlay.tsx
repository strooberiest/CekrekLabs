import React, { useEffect, useState } from 'react';
import type { CameraLiveFpsSnapshot, CameraTrackSettings } from '../camera/useCamera';
import {
  computeAdaptiveRecordingBitrate,
  selectSupportedVideoMimeType,
} from './useLivePhotoRecorder';

interface MotionMetrics {
  width: number;
  height: number;
  codec: string;
  pixFmt: string;
  audioStreams: number;
  hasFastStart: boolean;
  sizeBytes: number;
  durationSec: number;
  frameCount: number;
  avgFps: number;
  medianFrameDeltaMs: number;
  maxFrameDeltaMs: number;
  droppedFrames: number;
  duplicateFrames: number;
  duplicateFrameRatio: number;
  frozenFrameDurationMs: number;
  encodingMs?: number;
}

interface DiagnosticAnalysisResult {
  testLabel: string;
  requestedFps: number;
  settingsFps: number;
  measuredCameraFps: number;
  mimeType: string;
  bitrateBps: number;
  source: MotionMetrics;
  transcodedMp4: MotionMetrics;
}

interface BoothDiagnosticOverlayProps {
  streamRef: React.RefObject<MediaStream | null>;
  cameraSettings: CameraTrackSettings | null;
  getLiveFpsSnapshot: () => CameraLiveFpsSnapshot;
  mirror: boolean;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error('Gagal membaca rekaman diagnostik.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Opt-in Operator Diagnostic Overlay (ONLY mounted when `/booth?diag=1` is visited).
 * Lets the operator run TEST A (direct raw camera MediaRecorder, zero overlays) on the live
 * MacBook webcam and inspect real `requestVideoFrameCallback` FPS + backend `ffprobe`/`mpdecimate`
 * duplicate & frozen-frame telemetry. Never shown during normal customer sessions.
 */
export const BoothDiagnosticOverlay: React.FC<BoothDiagnosticOverlayProps> = ({
  streamRef,
  cameraSettings,
  getLiveFpsSnapshot,
  mirror,
}) => {
  const [liveFps, setLiveFps] = useState<CameraLiveFpsSnapshot>(() => getLiveFpsSnapshot());
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string>('Siap (buka ?diag=1 untuk mode diagnostik)');
  const [result, setResult] = useState<DiagnosticAnalysisResult | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setLiveFps(getLiveFpsSnapshot());
    }, 1000);
    return () => window.clearInterval(id);
  }, [getLiveFpsSnapshot]);

  const runDirectTestA = async (durationSec: number) => {
    const stream = streamRef.current;
    if (!stream || running) return;
    const track = stream.getVideoTracks()[0];
    if (!track) return;

    setRunning(true);
    setResult(null);
    setStatus(`TEST A: Merekam ${durationSec} detik langsung dari MediaStream kamera...`);

    try {
      const videoOnly = new MediaStream([track]);
      const mimeType = selectSupportedVideoMimeType();
      const bitrateBps = computeAdaptiveRecordingBitrate(cameraSettings?.height || 720);
      const recorder = new MediaRecorder(videoOnly, {
        videoBitsPerSecond: bitrateBps,
        ...(mimeType ? { mimeType } : {}),
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const fpsBefore = getLiveFpsSnapshot();
      recorder.start(1000);
      await new Promise((r) => window.setTimeout(r, durationSec * 1000));
      const fpsDuring = getLiveFpsSnapshot();

      await new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 4000);
        recorder.onstop = () => {
          window.clearTimeout(t);
          resolve();
        };
        recorder.stop();
      });

      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'video/webm' });
      setStatus(`Menganalisis ${(blob.size / (1024 * 1024)).toFixed(2)} MB via ffprobe + mpdecimate...`);

      const videoBase64 = await blobToBase64(blob);
      const res = await fetch('/api/booth/diagnostics/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoBase64,
          videoMimeType: blob.type || mimeType || 'video/webm',
          mirrored: mirror,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        source?: MotionMetrics;
        transcodedMp4?: MotionMetrics;
      };
      if (!res.ok || !data.source || !data.transcodedMp4) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      setResult({
        testLabel: `TEST A (${durationSec}s Direct Camera)`,
        requestedFps: fpsDuring.requestedFps || fpsBefore.requestedFps || 30,
        settingsFps: fpsDuring.settingsFps || cameraSettings?.frameRate || 30,
        measuredCameraFps: fpsDuring.measuredFps || fpsBefore.measuredFps || 0,
        mimeType: blob.type || mimeType || 'unknown',
        bitrateBps,
        source: data.source,
        transcodedMp4: data.transcodedMp4,
      });
      setStatus('Analisis selesai.');
    } catch (err) {
      setStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      data-testid="booth-diagnostic-overlay"
      className="fixed bottom-3 right-3 z-50 w-[340px] max-w-[calc(100vw-24px)] bg-[#071829]/95 p-3 font-mono text-[11px] text-[#E3F3FF] shadow-2xl"
    >
      <div className="mb-1.5 flex items-center justify-between border-b border-white/15 pb-1">
        <span className="font-bold text-[#FFCC13]">DIAGNOSTIC MODE (?diag=1)</span>
        <span>{cameraSettings ? `${cameraSettings.width}x${cameraSettings.height}` : '--'}</span>
      </div>
      <div className="space-y-0.5 text-[10px]">
        <div>Requested FPS: {liveFps.requestedFps} | Settings FPS: {liveFps.settingsFps}</div>
        <div>Measured Camera FPS (rVFC): <strong className="text-[#63CE62]">{liveFps.measuredFps || 'measuring...'}</strong></div>
        <div>Preferred Codec: {selectSupportedVideoMimeType() || 'default'}</div>
      </div>
      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          disabled={running}
          onClick={() => void runDirectTestA(5)}
          className="bg-[#0872BE] px-2 py-1 text-[10px] font-bold text-white disabled:opacity-50"
        >
          Run TEST A (5s)
        </button>
        <button
          type="button"
          disabled={running}
          onClick={() => void runDirectTestA(15)}
          className="bg-[#219B20] px-2 py-1 text-[10px] font-bold text-white disabled:opacity-50"
        >
          Run TEST A (15s)
        </button>
      </div>
      <div className="mt-1.5 text-[10px] text-[#FFE673]">{status}</div>
      {result && (
        <div className="mt-2 space-y-1 border-t border-white/15 pt-1.5 text-[10px]">
          <div className="font-bold text-white">{result.testLabel} ({result.mimeType})</div>
          <div>
            Source: {result.source.width}x{result.source.height} | {result.source.frameCount}f / {result.source.durationSec}s = <strong>{result.source.avgFps} fps</strong>
          </div>
          <div>
            Src Dup: {(result.source.duplicateFrameRatio * 100).toFixed(1)}% | Drop: {result.source.droppedFrames} | Frozen: {result.source.frozenFrameDurationMs}ms
          </div>
          <div>
            MP4: {result.transcodedMp4.width}x{result.transcodedMp4.height} | {result.transcodedMp4.frameCount}f = <strong>{result.transcodedMp4.avgFps} fps</strong> ({result.transcodedMp4.encodingMs}ms)
          </div>
          <div>
            MP4 Dup: {(result.transcodedMp4.duplicateFrameRatio * 100).toFixed(1)}% | Drop: {result.transcodedMp4.droppedFrames} | Frozen: {result.transcodedMp4.frozenFrameDurationMs}ms | {(result.transcodedMp4.sizeBytes / (1024 * 1024)).toFixed(2)} MB
          </div>
        </div>
      )}
    </div>
  );
};

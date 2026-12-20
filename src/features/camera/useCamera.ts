import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchGphotoCameraStatus, NO_USB_CAMERA, pickPreviewDevice } from './gphotoCapture';
import { getCameraModel, getPreviewSource } from './cameraSettings';
import { openUsbPreview } from './cameraPreview';
import { findGrantedCamera } from './usbCamera';
import type { CapturedPhoto } from '../../types/frame';
import { id } from '../../i18n';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export interface CameraTrackSettings {
  width: number;
  height: number;
  /** Frame rate reported by MediaStreamTrack.getSettings() */
  frameRate: number;
  /** Target FPS requested via getUserMedia constraints */
  requestedFps: number;
  /** Actual measured frame rate delivered by camera via requestVideoFrameCallback (0 if unavailable) */
  measuredFps: number;
  deviceId?: string;
}

export interface CameraLiveFpsSnapshot {
  requestedFps: number;
  settingsFps: number;
  measuredFps: number;
  sampleCount: number;
}

export interface UseCameraResult {
  videoRef: React.RefObject<HTMLVideoElement>;
  streamRef: React.RefObject<MediaStream | null>;
  cameraSettings: CameraTrackSettings | null;
  getLiveFpsSnapshot: () => CameraLiveFpsSnapshot;
  isReady: boolean;
  isLoading: boolean;
  error: string | null;
  devices: CameraDeviceInfo[];
  facingMode: 'user' | 'environment';
  enableCamera: (deviceId?: string, overrideFacing?: 'user' | 'environment') => Promise<boolean>;
  stopCamera: () => void;
  switchCamera: () => Promise<void>;
  capturePhoto: (mirrored: boolean, cropAspect?: number) => CapturedPhoto | null;
}

const REQUESTED_CAMERA_WIDTH = 1920;
const REQUESTED_CAMERA_HEIGHT = 1080;
const REQUESTED_CAMERA_FPS = 30;

export function useCamera(): UseCameraResult {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopCanonPreviewRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  // Zero-re-render refs for real camera FPS measurement (requestVideoFrameCallback) and canvas reuse
  const rvfcHandleRef = useRef<number | null>(null);
  const frameTimestampsRef = useRef<number[]>([]);
  const measuredFpsRef = useRef<number>(0);
  const settingsFpsRef = useRef<number>(0);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [cameraSettings, setCameraSettings] = useState<CameraTrackSettings | null>(null);

  const stopFpsMonitor = useCallback(() => {
    const video = videoRef.current;
    if (
      rvfcHandleRef.current !== null &&
      video &&
      typeof video.cancelVideoFrameCallback === 'function'
    ) {
      try {
        video.cancelVideoFrameCallback(rvfcHandleRef.current);
      } catch {
        // Ignore
      }
    }
    rvfcHandleRef.current = null;
    frameTimestampsRef.current = [];
    measuredFpsRef.current = 0;
  }, []);

  const startFpsMonitor = useCallback(() => {
    stopFpsMonitor();
    const video = videoRef.current;
    if (!video || typeof video.requestVideoFrameCallback !== 'function') return;

    const onFrame = (now: DOMHighResTimeStamp) => {
      if (!mountedRef.current || !streamRef.current) {
        rvfcHandleRef.current = null;
        return;
      }
      const stamps = frameTimestampsRef.current;
      stamps.push(now);
      // Keep sliding 2-second window for accurate real delivered FPS without ever triggering React re-renders
      const cutoff = now - 2000;
      while (stamps.length > 2 && stamps[0] < cutoff) {
        stamps.shift();
      }
      if (stamps.length >= 6) {
        const spanSec = (stamps[stamps.length - 1] - stamps[0]) / 1000;
        if (spanSec > 0.2) {
          measuredFpsRef.current = Math.round(((stamps.length - 1) / spanSec) * 100) / 100;
        }
      }
      rvfcHandleRef.current = video.requestVideoFrameCallback(onFrame);
    };

    rvfcHandleRef.current = video.requestVideoFrameCallback(onFrame);
  }, [stopFpsMonitor]);

  const getLiveFpsSnapshot = useCallback((): CameraLiveFpsSnapshot => {
    return {
      requestedFps: REQUESTED_CAMERA_FPS,
      settingsFps: settingsFpsRef.current,
      measuredFps: measuredFpsRef.current,
      sampleCount: frameTimestampsRef.current.length,
    };
  }, []);

  const stopCamera = useCallback(() => {
    stopFpsMonitor();
    stopCanonPreviewRef.current?.();
    stopCanonPreviewRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    settingsFpsRef.current = 0;
    if (mountedRef.current) {
      setIsReady(false);
      setIsLoading(false);
      setCameraSettings(null);
    }
  }, [stopFpsMonitor]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }));
      if (mountedRef.current) {
        setDevices(videoInputs);
      }
    } catch {
      // Ignore enumeration errors
    }
  }, []);

  const enableCamera = useCallback(
    async (deviceId?: string, overrideFacing?: 'user' | 'environment'): Promise<boolean> => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const msg =
          typeof window !== 'undefined' && !window.isSecureContext
            ? id.camera.requireHttps
            : id.camera.unsupported;
        setError(msg);
        return false;
      }

      setIsLoading(true);
      setError(null);

      // Always release previous tracks before requesting a new stream
      stopCamera();

      const targetFacing = overrideFacing ?? facingMode;
      const videoConstraints: MediaTrackConstraints = deviceId
        ? {
            deviceId: { exact: deviceId },
            width: { ideal: REQUESTED_CAMERA_WIDTH },
            height: { ideal: REQUESTED_CAMERA_HEIGHT },
            frameRate: { ideal: REQUESTED_CAMERA_FPS },
          }
        : {
            facingMode: { ideal: targetFacing },
            width: { ideal: REQUESTED_CAMERA_WIDTH },
            height: { ideal: REQUESTED_CAMERA_HEIGHT },
            frameRate: { ideal: REQUESTED_CAMERA_FPS },
          };

      try {
        // On initial auto-open (no explicit device or facing) choose the best preview camera.
        const findPreferred = async (): Promise<MediaDeviceInfo | undefined> => {
          if (deviceId || overrideFacing || !navigator.mediaDevices?.enumerateDevices) {
            return undefined;
          }
          try {
            const usbCamera =
              import.meta.env.MODE === 'test'
                ? NO_USB_CAMERA
                : await fetchGphotoCameraStatus();
            return pickPreviewDevice(
              await navigator.mediaDevices.enumerateDevices(),
              usbCamera.available ? usbCamera.model : null,
              usbCamera.available ? getPreviewSource() : undefined,
            );
          } catch {
            return undefined;
          }
        };
        const openPreferred = (device: MediaDeviceInfo) =>
          navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: { exact: device.deviceId },
              width: { ideal: REQUESTED_CAMERA_WIDTH },
              height: { ideal: REQUESTED_CAMERA_HEIGHT },
              frameRate: { ideal: REQUESTED_CAMERA_FPS },
            },
            audio: false,
          });

        const openWebcam = async (): Promise<MediaStream> => {
          const preferred = await findPreferred();
          if (preferred) return openPreferred(preferred);
          const stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });
          // Device names stay hidden until the first permission grant: choose again once visible.
          const revealed = await findPreferred();
          const openId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
          if (!revealed || revealed.deviceId === openId) return stream;
          stream.getTracks().forEach((t) => t.stop());
          return openPreferred(revealed);
        };
        const openCanon = async (): Promise<MediaStream | null> => {
          if (getCameraModel() !== 'canon' || !(await findGrantedCamera())) return null;
          try {
            const preview = await openUsbPreview(() => {
              if (!mountedRef.current || stopCanonPreviewRef.current !== preview.stop) return;
              setIsReady(false);
              setError(id.camera.disconnected);
            });
            stopCanonPreviewRef.current?.();
            stopCanonPreviewRef.current = preview.stop;
            return preview.stream;
          } catch (err) {
            console.warn('[camera] Preview Canon gagal:', err);
            return null;
          }
        };

        // The chosen source is used whenever it exists. The Canon only replaces a missing webcam:
        // a webcam that is busy or blocked is reported, so it can be fixed.
        const canonFirst = !deviceId && !overrideFacing && getPreviewSource() === 'camera';
        let stream = canonFirst ? await openCanon() : null;
        if (!stream) {
          try {
            stream = await openWebcam();
          } catch (err) {
            const noWebcam = (err as DOMException)?.name === 'NotFoundError';
            stream = noWebcam && !canonFirst ? await openCanon() : null;
            if (!stream) throw err;
          }
        }

        if (!mountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          stopCanonPreviewRef.current?.();
          stopCanonPreviewRef.current = null;
          return false;
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        if (track) {
          setActiveDeviceId(track.getSettings().deviceId ?? null);
          track.onended = () => {
            if (mountedRef.current) {
              setIsReady(false);
              setError(id.camera.disconnected);
            }
          };
        }

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await new Promise<void>((resolve, reject) => {
            const onLoaded = () => {
              video.removeEventListener('loadedmetadata', onLoaded);
              video.removeEventListener('error', onErr);
              resolve();
            };
            const onErr = () => {
              video.removeEventListener('loadedmetadata', onLoaded);
              video.removeEventListener('error', onErr);
              reject(new Error(id.camera.metadataFailed));
            };
            if (video.readyState >= 1 && video.videoWidth > 0) {
              resolve();
            } else {
              video.addEventListener('loadedmetadata', onLoaded);
              video.addEventListener('error', onErr);
            }
          });
          await video.play();
        }

        if (mountedRef.current) {
          const settings = track?.getSettings?.();
          const actualW = settings?.width || video?.videoWidth || REQUESTED_CAMERA_WIDTH;
          const actualH = settings?.height || video?.videoHeight || REQUESTED_CAMERA_HEIGHT;
          const actualFps =
            typeof settings?.frameRate === 'number' && settings.frameRate > 0
              ? Math.round(settings.frameRate * 100) / 100
              : REQUESTED_CAMERA_FPS;
          settingsFpsRef.current = actualFps;
          setCameraSettings({
            width: actualW,
            height: actualH,
            frameRate: actualFps,
            requestedFps: REQUESTED_CAMERA_FPS,
            measuredFps: 0,
            deviceId: settings?.deviceId,
          });
          startFpsMonitor();
          setIsReady(true);
          setIsLoading(false);
          setFacingMode(targetFacing);
          void refreshDevices();
        }
        return true;
      } catch (err) {
        if (!mountedRef.current) return false;
        const e = err as DOMException;
        let message: string = id.camera.genericError;
        if (e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError') {
          message = id.camera.permissionDenied;
        } else if (e?.name === 'NotFoundError' || e?.name === 'DevicesNotFoundError') {
          message = id.camera.notFound;
        } else if (e?.name === 'NotReadableError' || e?.name === 'TrackStartError') {
          message = id.camera.busy;
        }
        setError(message);
        setIsReady(false);
        setIsLoading(false);
        return false;
      }
    },
    [facingMode, refreshDevices, startFpsMonitor, stopCamera],
  );

  const switchCamera = useCallback(async () => {
    if (devices.length > 1 && activeDeviceId) {
      const idx = devices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextDevice = devices[(idx + 1) % devices.length];
      await enableCamera(nextDevice.deviceId);
      return;
    }
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    await enableCamera(undefined, nextFacing);
  }, [activeDeviceId, devices, enableCamera, facingMode]);

  const capturePhoto = useCallback(
    (mirrored: boolean, cropAspect?: number): CapturedPhoto | null => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
        return null;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;

      // Match object-fit: cover framing cleanly when live viewport aspect differs from raw stream
      if (cropAspect && Number.isFinite(cropAspect) && cropAspect > 0) {
        const videoAspect = vw / vh;
        if (videoAspect > cropAspect) {
          sh = vh;
          sw = Math.max(1, Math.round(vh * cropAspect));
          sx = Math.round((vw - sw) / 2);
        } else if (videoAspect < cropAspect) {
          sw = vw;
          sh = Math.max(1, Math.round(vw / cropAspect));
          sy = Math.round((vh - sh) / 2);
        }
      }

      const canvas = captureCanvasRef.current ?? document.createElement('canvas');
      captureCanvasRef.current = canvas;
      if (canvas.width !== sw) canvas.width = sw;
      if (canvas.height !== sh) canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      // Keep raw un-filtered capture so filters & adjustments stay non-destructive in Review/Editor
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
      const viewportDataUrl = canvas.toDataURL('image/jpeg', 0.94);

      // Preserve full-frame uncropped raw original capture directly from the video stream
      // (single encode, BEFORE any editor crop, filter, adjustment, frame, idol, or sticker).
      let originalDataUrl = viewportDataUrl;
      if (sx !== 0 || sy !== 0 || sw !== vw || sh !== vh || mirrored) {
        const rawCanvas = rawCanvasRef.current ?? document.createElement('canvas');
        rawCanvasRef.current = rawCanvas;
        if (rawCanvas.width !== vw) rawCanvas.width = vw;
        if (rawCanvas.height !== vh) rawCanvas.height = vh;
        const rawCtx = rawCanvas.getContext('2d');
        if (rawCtx) {
          rawCtx.setTransform(1, 0, 0, 1, 0, 0);
          if (mirrored) {
            rawCtx.translate(vw, 0);
            rawCtx.scale(-1, 1);
          }
          rawCtx.drawImage(video, 0, 0, vw, vh);
          originalDataUrl = rawCanvas.toDataURL('image/jpeg', 0.94);
        }
      }

      return {
        id: `cam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        dataUrl: viewportDataUrl,
        originalDataUrl,
        originalMimeType: 'image/jpeg',
        originalWidth: vw,
        originalHeight: vh,
        width: sw,
        height: sh,
        mirrored,
        source: 'camera',
        capturedAt: Date.now(),
      };
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  return {
    videoRef,
    streamRef,
    cameraSettings,
    getLiveFpsSnapshot,
    isReady,
    isLoading,
    error,
    devices,
    facingMode,
    enableCamera,
    stopCamera,
    switchCamera,
    capturePhoto,
  };
}

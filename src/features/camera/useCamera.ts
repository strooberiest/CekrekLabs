import { useCallback, useEffect, useRef, useState } from 'react';
import type { CapturedPhoto } from '../../types/frame';
import { id } from '../../i18n';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export interface CameraTrackSettings {
  width: number;
  height: number;
  frameRate: number;
  deviceId?: string;
}

export interface UseCameraResult {
  videoRef: React.RefObject<HTMLVideoElement>;
  streamRef: React.RefObject<MediaStream | null>;
  cameraSettings: CameraTrackSettings | null;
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

export function useCamera(): UseCameraResult {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(true);

  const [isReady, setIsReady] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [cameraSettings, setCameraSettings] = useState<CameraTrackSettings | null>(null);

  const stopCamera = useCallback(() => {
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
    if (mountedRef.current) {
      setIsReady(false);
      setIsLoading(false);
      setCameraSettings(null);
    }
  }, []);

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
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          }
        : {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (!mountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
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
          const actualW = settings?.width || video?.videoWidth || 1280;
          const actualH = settings?.height || video?.videoHeight || 720;
          const actualFps =
            typeof settings?.frameRate === 'number' && settings.frameRate > 0
              ? Math.round(settings.frameRate * 100) / 100
              : 30;
          setCameraSettings({
            width: actualW,
            height: actualH,
            frameRate: actualFps,
            deviceId: settings?.deviceId,
          });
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
    [facingMode, refreshDevices, stopCamera],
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

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      // Keep raw un-filtered capture so filters & adjustments stay non-destructive in Review/Editor
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
      const viewportDataUrl = canvas.toDataURL('image/jpeg', 0.94);

      // Preserve full-frame uncropped raw original capture directly from the video stream
      // (single encode, BEFORE any editor crop, filter, adjustment, frame, idol, or sticker).
      let originalDataUrl = viewportDataUrl;
      if (sx !== 0 || sy !== 0 || sw !== vw || sh !== vh || mirrored) {
        const rawCanvas = document.createElement('canvas');
        rawCanvas.width = vw;
        rawCanvas.height = vh;
        const rawCtx = rawCanvas.getContext('2d');
        if (rawCtx) {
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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  Clock,
  FlipHorizontal,
  Pause,
  Play,
  RefreshCw,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { Countdown3D } from '../scene/Countdown3D';
import { ComposedFramePreview } from '../components/ComposedFramePreview';
import { BrickButton } from '../components/brick-system';
import {
  getFrameById,
  getSlotAspectRatio,
  isFrameCompatibleWithIdolOverlay,
} from '../features/frames/manifest';
import { useCamera } from '../features/camera/useCamera';
import { IdolBoothPanel } from '../features/idols/components/IdolBoothPanel';
import { LiveIdolOverlay } from '../features/idols/components/LiveIdolOverlay';
import { useIdolManifest } from '../features/idols/hooks/useIdolManifest';
import { findMemberByIds } from '../features/idols/services/idolManifest';
import { useIdolStore } from '../features/idols/store/idolStore';
import { isIdolOverlayActive } from '../features/idols/utils/poseAssignment';
import { areAllSlotsFilled, useSessionStore } from '../state/session';
import { playBrickSnap, playCountdownTick, playShutterSound } from '../utils/sound';
import type { CapturedPhoto, TimerSeconds } from '../types/frame';
import { id } from '../i18n';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const TIMER_OPTIONS: TimerSeconds[] = [3, 5, 10];

function readFileAsPhoto(file: File): Promise<CapturedPhoto> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error(id.booth.invalidImageFile(file.name)));
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      reject(new Error(id.booth.fileTooLarge(file.name)));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        resolve({
          id: `upl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl,
          originalDataUrl: dataUrl,
          originalMimeType: file.type || 'image/jpeg',
          originalWidth: img.naturalWidth,
          originalHeight: img.naturalHeight,
          width: img.naturalWidth,
          height: img.naturalHeight,
          mirrored: false,
          source: 'upload',
          capturedAt: Date.now(),
        });
      };
      img.onerror = () => reject(new Error(id.booth.decodeFailed(file.name)));
      img.src = dataUrl;
    };
    reader.onerror = () => reject(new Error(id.booth.readFailed(file.name)));
    reader.readAsDataURL(file);
  });
}

export const BoothPage: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraStageRef = useRef<HTMLDivElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const timerDropdownRef = useRef<HTMLDivElement | null>(null);
  const autoAttemptedRef = useRef(false);

  useIdolManifest();

  const selectedFrameId = useSessionStore((s) => s.selectedFrameId);
  const photos = useSessionStore((s) => s.photos);
  const crops = useSessionStore((s) => s.crops);
  const timerSeconds = useSessionStore((s) => s.timerSeconds);
  const mirror = useSessionStore((s) => s.mirror);
  const soundEnabled = useSessionStore((s) => s.soundEnabled);
  const retakeSlot = useSessionStore((s) => s.retakeSlot);
  const countdownValue = useSessionStore((s) => s.countdownValue);

  const setPhase = useSessionStore((s) => s.setPhase);
  const setTimerSeconds = useSessionStore((s) => s.setTimerSeconds);
  const setMirror = useSessionStore((s) => s.setMirror);
  const setCountdownValue = useSessionStore((s) => s.setCountdownValue);
  const setPhotoForSlot = useSessionStore((s) => s.setPhotoForSlot);
  const setRetakeSlot = useSessionStore((s) => s.setRetakeSlot);
  const clearPhotos = useSessionStore((s) => s.clearPhotos);

  const frame = useMemo(() => getFrameById(selectedFrameId), [selectedFrameId]);
  const frameSupportsIdol = useMemo(
    () => (frame ? isFrameCompatibleWithIdolOverlay(frame) : true),
    [frame],
  );

  const idolManifest = useIdolStore((s) => s.manifest);
  const selectedGroupId = useIdolStore((s) => s.selectedGroupId);
  const selectedIdolId = useIdolStore((s) => s.selectedIdolId);
  const slotOverlays = useIdolStore((s) => s.slotOverlays);
  const showPositionGuide = useIdolStore((s) => s.showPositionGuide);
  const updateSlotOverlay = useIdolStore((s) => s.updateSlotOverlay);
  const clearIdol = useIdolStore((s) => s.clearIdol);

  const idolMember = useMemo(
    () =>
      frameSupportsIdol
        ? findMemberByIds(idolManifest, selectedGroupId, selectedIdolId)
        : undefined,
    [frameSupportsIdol, idolManifest, selectedGroupId, selectedIdolId],
  );

  // Disable optional idol overlay if frame already has a permanent idol baked in
  useEffect(() => {
    if (frame && !frameSupportsIdol && (selectedIdolId || Object.keys(slotOverlays).length > 0)) {
      clearIdol();
    }
  }, [clearIdol, frame, frameSupportsIdol, selectedIdolId, slotOverlays]);

  const {
    videoRef,
    isReady,
    isLoading,
    error: cameraError,
    devices,
    enableCamera,
    stopCamera,
    switchCamera,
    capturePhoto,
  } = useCamera();

  const [sessionRunning, setSessionRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [timerMenuOpen, setTimerMenuOpen] = useState(false);
  const [idolPanelOpen, setIdolPanelOpen] = useState(false);
  const [editingSlotIdx, setEditingSlotIdx] = useState<number>(0);
  const [capturingSlotIdx, setCapturingSlotIdx] = useState<number | null>(null);
  const [idolSelected, setIdolSelected] = useState<boolean>(false);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [previewBox, setPreviewBox] = useState<{ w: number; h: number }>({ w: 260, h: 520 });

  const timerRef = useRef<number | null>(null);
  const betweenTimerRef = useRef<number | null>(null);
  const capturingLockRef = useRef(false);
  const startCountdownRef = useRef<(slotIndex: number) => void>(() => undefined);

  useEffect(() => {
    if (!frame) {
      navigate('/frames', { replace: true });
      return;
    }
    setPhase(isReady ? 'ready' : 'setup');
  }, [frame, isReady, navigate, setPhase]);

  // Auto-attempt camera activation upon entering /booth
  useEffect(() => {
    if (!frame || autoAttemptedRef.current) return;
    autoAttemptedRef.current = true;
    if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
      void enableCamera();
    }
  }, [enableCamera, frame]);

  // Close timer dropdown on outside click or Escape
  useEffect(() => {
    if (!timerMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (timerDropdownRef.current && !timerDropdownRef.current.contains(e.target as Node)) {
        setTimerMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTimerMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [timerMenuOpen]);

  // Measure right preview panel so live frame fills maximum height/width cleanly without distortion
  useEffect(() => {
    const el = previewContainerRef.current;
    if (!el || !frame) return;

    const computeFit = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const frameAspect = frame.width / Math.max(1, frame.height);
      const boxAspect = rect.width / rect.height;
      if (boxAspect > frameAspect) {
        const h = Math.floor(rect.height);
        const w = Math.floor(h * frameAspect);
        setPreviewBox({ w, h });
      } else {
        const w = Math.floor(rect.width);
        const h = Math.floor(w / frameAspect);
        setPreviewBox({ w, h });
      }
    };

    computeFit();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', computeFit);
      return () => window.removeEventListener('resize', computeFit);
    }
    const ro = new ResizeObserver(computeFit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [frame]);

  // Measure live camera stage so the frame-aware slot framing guide & idol overlay match compositor.ts 1:1
  useEffect(() => {
    const el = cameraStageRef.current;
    if (!el) return;
    const measureStage = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    measureStage();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measureStage);
      return () => window.removeEventListener('resize', measureStage);
    }
    const ro = new ResizeObserver(measureStage);
    ro.observe(el);
    return () => ro.disconnect();
  }, [frame]);

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (betweenTimerRef.current !== null) {
      window.clearTimeout(betweenTimerRef.current);
      betweenTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTimers();
      setCountdownValue(null);
      stopCamera();
    };
  }, [clearTimers, setCountdownValue, stopCamera]);

  useEffect(() => {
    const handleVis = () => {
      if (document.hidden && sessionRunning) {
        clearTimers();
        setPaused(true);
      }
    };
    document.addEventListener('visibilitychange', handleVis);
    return () => document.removeEventListener('visibilitychange', handleVis);
  }, [clearTimers, sessionRunning]);

  const totalSlots = frame?.slots.length ?? 0;

  // Keep editingSlotIdx strictly within current frame bounds (or locked to retakeSlot)
  useEffect(() => {
    if (retakeSlot !== null) {
      setEditingSlotIdx(retakeSlot);
    } else if (totalSlots > 0 && editingSlotIdx >= totalSlots) {
      setEditingSlotIdx(0);
    }
  }, [editingSlotIdx, retakeSlot, totalSlots]);

  const nextEmptySlot = useMemo(() => {
    if (!frame) return 0;
    if (retakeSlot !== null) return retakeSlot;
    for (let i = 0; i < frame.slots.length; i++) {
      if (!photos[i]) return i;
    }
    return frame.slots.length;
  }, [frame, photos, retakeSlot]);

  const filledCount = useMemo(() => {
    if (!frame) return 0;
    return frame.slots.reduce((acc, _, idx) => (photos[idx] ? acc + 1 : acc), 0);
  }, [frame, photos]);

  // Separate state: editingSlotIdx (user manual preview navigation) vs capturingSlotIdx (automatic capture sequence)
  const safeEditingSlotIdx =
    retakeSlot !== null
      ? retakeSlot
      : Math.min(editingSlotIdx, Math.max(0, totalSlots - 1));

  const displayedSlotIdx =
    sessionRunning && capturingSlotIdx !== null ? capturingSlotIdx : safeEditingSlotIdx;

  const activeSlotSpec = frame?.slots[displayedSlotIdx];
  const slotAspect = activeSlotSpec ? getSlotAspectRatio(activeSlotSpec) : 4 / 3;
  const activeIdolOverlay = frameSupportsIdol ? (slotOverlays[displayedSlotIdx] ?? null) : null;
  const activeIdolVisible = isIdolOverlayActive(activeIdolOverlay);

  const anySlotHasIdol = useMemo(() => {
    if (!frame || !frameSupportsIdol) return false;
    return frame.slots.some((_, idx) => Boolean(slotOverlays[idx]));
  }, [frame, frameSupportsIdol, slotOverlays]);

  const activeSlotMember = useMemo(() => {
    if (!frameSupportsIdol) return undefined;
    if (activeIdolOverlay) {
      const fromSlot = findMemberByIds(
        idolManifest,
        activeIdolOverlay.groupId,
        activeIdolOverlay.idolId,
      );
      if (fromSlot) return fromSlot;
    }
    return idolMember;
  }, [activeIdolOverlay, frameSupportsIdol, idolManifest, idolMember]);

  const activePoseDimensions = useMemo(() => {
    if (!activeSlotMember || !activeIdolOverlay) return { width: 900, height: 1200 };
    const pose = activeSlotMember.poses.find((p) => p.id === activeIdolOverlay.poseId);
    return {
      width: pose?.width ?? 900,
      height: pose?.height ?? 1200,
    };
  }, [activeIdolOverlay, activeSlotMember]);

  // Exact contain-fitted slot crop area inside the live camera viewport (matches computeCoverCropRect 1:1)
  const slotGuideRect = useMemo(() => {
    if (stageSize.w <= 0 || stageSize.h <= 0) return null;
    const stageAspect = stageSize.w / stageSize.h;
    if (stageAspect >= slotAspect) {
      const h = stageSize.h;
      const w = h * slotAspect;
      return { w, h };
    }
    const w = stageSize.w;
    const h = w / slotAspect;
    return { w, h };
  }, [slotAspect, stageSize.h, stageSize.w]);

  const handleSelectEditingSlot = useCallback(
    (slotIndex: number) => {
      if (sessionRunning || retakeSlot !== null) return;
      if (slotIndex < 0 || slotIndex >= totalSlots) return;
      playBrickSnap(soundEnabled);
      setEditingSlotIdx(slotIndex);
      setIdolSelected(isIdolOverlayActive(slotOverlays[slotIndex]));
    },
    [retakeSlot, sessionRunning, slotOverlays, soundEnabled, totalSlots],
  );

  const triggerFlash = useCallback(() => {
    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 180);
  }, []);

  const performSingleCapture = useCallback(
    (slotIndex: number) => {
      if (!frame || capturingLockRef.current) return;
      capturingLockRef.current = true;
      setPhase('capturing');

      // Match exact object-fit: cover framing visible inside camera viewport
      const slotSpec = frame.slots[slotIndex];
      const fallbackAspect = slotSpec ? getSlotAspectRatio(slotSpec) : slotAspect;
      const stageRect = cameraStageRef.current?.getBoundingClientRect();
      const displayAspect =
        stageRect && stageRect.width > 0 && stageRect.height > 0
          ? stageRect.width / stageRect.height
          : fallbackAspect;

      const shot = capturePhoto(mirror, displayAspect);
      if (!shot) {
        capturingLockRef.current = false;
        setSessionRunning(false);
        setCapturingSlotIdx(null);
        return;
      }

      triggerFlash();
      playShutterSound(soundEnabled);
      setPhotoForSlot(slotIndex, shot);
      setCountdownValue(null);

      if (retakeSlot !== null) {
        setRetakeSlot(null);
        setSessionRunning(false);
        setCapturingSlotIdx(null);
        capturingLockRef.current = false;
        stopCamera();
        navigate('/review');
        return;
      }

      const updatedPhotos = { ...useSessionStore.getState().photos, [slotIndex]: shot };
      if (areAllSlotsFilled(frame.id, updatedPhotos)) {
        setSessionRunning(false);
        setCapturingSlotIdx(null);
        capturingLockRef.current = false;
        betweenTimerRef.current = window.setTimeout(() => {
          stopCamera();
          navigate('/review');
        }, 650);
        return;
      }

      setPhase('betweenShots');
      betweenTimerRef.current = window.setTimeout(() => {
        capturingLockRef.current = false;
        startCountdownRef.current(slotIndex + 1);
      }, 550);
    },
    [
      capturePhoto,
      frame,
      mirror,
      navigate,
      retakeSlot,
      setCountdownValue,
      setPhase,
      setPhotoForSlot,
      setRetakeSlot,
      slotAspect,
      soundEnabled,
      stopCamera,
      triggerFlash,
    ],
  );

  const startCountdownForSlot = useCallback(
    (slotIndex: number) => {
      if (!frame || !videoRef.current?.srcObject) return;
      clearTimers();
      setTimerMenuOpen(false);
      setIdolPanelOpen(false);
      setIdolSelected(false);
      setCapturingSlotIdx(slotIndex);
      setSessionRunning(true);
      setPaused(false);
      setPhase('countdown');

      let remaining: number = timerSeconds;
      setCountdownValue(remaining);
      playCountdownTick(soundEnabled, remaining === 1);

      timerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining > 0) {
          setCountdownValue(remaining);
          playCountdownTick(soundEnabled, remaining === 1);
        } else {
          clearTimers();
          performSingleCapture(slotIndex);
        }
      }, 1000);
    },
    [
      clearTimers,
      frame,
      performSingleCapture,
      setCountdownValue,
      setPhase,
      soundEnabled,
      timerSeconds,
      videoRef,
    ],
  );

  useEffect(() => {
    startCountdownRef.current = startCountdownForSlot;
  }, [startCountdownForSlot]);

  const handleShutterClick = () => {
    if (!frame || !isReady || sessionRunning || capturingLockRef.current) return;
    playBrickSnap(soundEnabled);
    // Always start automatic capture sequence at Slot #1 (or next empty slot / retakeSlot),
    // completely independent of whichever slot the user last edited.
    const targetSlot = retakeSlot !== null ? retakeSlot : nextEmptySlot;
    if (targetSlot >= frame.slots.length) {
      stopCamera();
      navigate('/review');
      return;
    }
    startCountdownForSlot(targetSlot);
  };

  const handlePauseToggle = () => {
    if (!sessionRunning) return;
    playBrickSnap(soundEnabled);
    if (paused) {
      const targetSlot =
        capturingSlotIdx !== null
          ? capturingSlotIdx
          : retakeSlot !== null
            ? retakeSlot
            : nextEmptySlot;
      startCountdownForSlot(targetSlot);
    } else {
      clearTimers();
      setCountdownValue(null);
      setPaused(true);
    }
  };

  const handleCancelSession = () => {
    if (filledCount > 0 && retakeSlot === null) {
      const ok = window.confirm(id.booth.resetConfirm);
      if (!ok) return;
    }
    clearTimers();
    setSessionRunning(false);
    setCapturingSlotIdx(null);
    setPaused(false);
    setCountdownValue(null);
    capturingLockRef.current = false;
    if (retakeSlot !== null) {
      setRetakeSlot(null);
      stopCamera();
      navigate('/review');
    } else {
      clearPhotos();
    }
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !frame) return;
    setUploadError(null);

    try {
      const list = Array.from(files);
      if (retakeSlot !== null) {
        const photo = await readFileAsPhoto(list[0]);
        setPhotoForSlot(retakeSlot, photo);
        setRetakeSlot(null);
        stopCamera();
        navigate('/review');
        return;
      }

      let cursor = nextEmptySlot;
      for (const file of list) {
        if (cursor >= frame.slots.length) break;
        const photo = await readFileAsPhoto(file);
        setPhotoForSlot(cursor, photo);
        cursor += 1;
      }

      const updated = useSessionStore.getState().photos;
      if (areAllSlotsFilled(frame.id, updated)) {
        stopCamera();
        navigate('/review');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : id.booth.uploadFailed);
    } finally {
      e.target.value = '';
    }
  };

  const handleBack = () => {
    playBrickSnap(soundEnabled);
    clearTimers();
    stopCamera();
    if (retakeSlot !== null) {
      setRetakeSlot(null);
      navigate('/review');
    } else {
      navigate('/frames');
    }
  };

  if (!frame) return null;

  const isCapturingUi = sessionRunning || countdownValue !== null;
  const captureProgressCurrent =
    capturingSlotIdx !== null
      ? capturingSlotIdx + 1
      : retakeSlot !== null
        ? retakeSlot + 1
        : Math.min(filledCount + 1, totalSlots);

  const editingIndicatorText = !activeIdolOverlay
    ? id.booth.editingSlotNoIdol(safeEditingSlotIdx + 1, totalSlots)
    : activeIdolOverlay.enabled === false
      ? id.booth.editingSlotDisabledIdol(safeEditingSlotIdx + 1, totalSlots)
      : id.booth.editingIdolSlot(safeEditingSlotIdx + 1, totalSlots);

  const showEditingIndicator = !isCapturingUi && frameSupportsIdol;

  return (
    <main className="relative z-10 flex min-h-[100dvh] w-full flex-col p-4 lg:h-[100dvh] lg:overflow-hidden lg:p-5">
      {/* Hidden upload input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple={retakeSlot === null}
        onChange={(e) => void handleUploadFiles(e)}
        className="sr-only"
        aria-label={id.booth.uploadInputAria}
      />

      {/* Fullscreen 2-Column Photobooth Stage: Left 75% Live Camera | Right 25% Live Frame Preview */}
      <div className="grid min-h-0 flex-1 grid-cols-1 items-stretch gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(240px,1fr)] lg:gap-5">
        {/* LEFT COLUMN (~75%): Immersive Full-Height Live Camera */}
        <section
          aria-label={id.booth.liveBoothAria}
          style={{
            backgroundColor: '#0A131C',
            boxShadow:
              'inset 2px 2px 0 rgba(135,206,255,0.22), inset -2px -3px 0 rgba(3,28,48,0.68), 0 16px 34px rgba(4,24,44,0.45)',
          }}
          className="relative flex min-h-[62dvh] min-w-0 flex-1 flex-col overflow-hidden bg-[#0A131C] p-1.5 lg:min-h-0"
        >
          <div
            ref={cameraStageRef}
            data-testid="camera-stage"
            onPointerDown={(e) => {
              const target = e.target as HTMLElement | null;
              if (!target?.closest('[data-idol-interactive="true"], [data-idol-panel="true"]')) {
                setIdolSelected(false);
              }
            }}
            className="relative h-full w-full flex-1 overflow-hidden bg-[#101822]"
          >
            {/* Native 60fps Hardware-Accelerated Live Video Feed (no canvas/filter lag) */}
            <video
              ref={videoRef}
              playsInline
              muted
              aria-label={id.booth.liveVideoAria}
              style={{ transform: mirror ? 'scaleX(-1)' : undefined }}
              className={`h-full w-full object-cover transition-opacity duration-200 ${isReady ? 'opacity-100' : 'opacity-0'
                }`}
            />

            {/* Frame-Aware Slot Framing Guide + Live Idol Overlay (exact 1:1 coordinate match with compositor.ts) */}
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden">
              <div
                data-testid="slot-framing-guide"
                data-slot-index={displayedSlotIdx}
                data-slot-aspect={slotAspect.toFixed(4)}
                style={
                  slotGuideRect
                    ? {
                      width: `${slotGuideRect.w}px`,
                      height: `${slotGuideRect.h}px`,
                      boxShadow: '0 0 0 9999px rgba(6, 16, 26, 0.34)',
                    }
                    : {
                      aspectRatio: `${slotAspect}`,
                      height: slotAspect <= 1 ? '100%' : 'auto',
                      width: slotAspect > 1 ? '100%' : 'auto',
                      maxHeight: '100%',
                      maxWidth: '100%',
                    }
                }
                className="relative border border-white/40 transition-[width,height] duration-150"
              >
                {/* Thin corner framing ticks showing exact photo crop boundary for the selected slot */}
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -left-px -top-px h-4 w-4 border-l-2 border-t-2 ${isCapturingUi ? 'border-white/55' : 'border-[#FFCC13]/90'
                    }`}
                />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -right-px -top-px h-4 w-4 border-r-2 border-t-2 ${isCapturingUi ? 'border-white/55' : 'border-[#FFCC13]/90'
                    }`}
                />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -bottom-px -left-px h-4 w-4 border-b-2 border-l-2 ${isCapturingUi ? 'border-white/55' : 'border-[#FFCC13]/90'
                    }`}
                />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -bottom-px -right-px h-4 w-4 border-b-2 border-r-2 ${isCapturingUi ? 'border-white/55' : 'border-[#FFCC13]/90'
                    }`}
                />

                {/* Optional Live Idol Overlay for the currently displayed slot */}
                {activeIdolOverlay && activeIdolVisible && (
                  <LiveIdolOverlay
                    key={`${displayedSlotIdx}:${activeIdolOverlay.poseId}`}
                    overlay={activeIdolOverlay}
                    poseWidth={activePoseDimensions.width}
                    poseHeight={activePoseDimensions.height}
                    showGuide={showPositionGuide && !isCapturingUi}
                    selected={idolSelected}
                    onSelect={() => setIdolSelected(true)}
                    disabled={isCapturingUi}
                    renderImage
                    onChangeTransform={(partial) => updateSlotOverlay(displayedSlotIdx, partial)}
                  />
                )}
              </div>
            </div>

            {/* Compact Non-Intrusive Editing Slot Indicator (auto-hidden during countdown/capture) */}
            {showEditingIndicator && (
              <div
                data-testid="editing-slot-indicator"
                className="pointer-events-none absolute left-1/2 top-[62px] z-20 -translate-x-1/2"
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap bg-[#071829]/82 px-3 py-1 text-[11px] font-extrabold tracking-wide text-[#FFE673] shadow-[0_6px_14px_rgba(0,0,0,0.38)] backdrop-blur-md">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${activeIdolVisible ? 'bg-[#63CE62]' : 'bg-[#94B8D4]'
                      }`}
                  />
                  <span>{editingIndicatorText}</span>
                </span>
              </div>
            )}

            {/* TOP-LEFT OVERLAY: Small Back Brick Button */}
            <div className="absolute left-3.5 top-3.5 z-30">
              <BrickButton
                label={id.common.back}
                ariaLabel={retakeSlot !== null ? id.booth.backToEditorAria : id.booth.backToFramesAria}
                color="yellow"
                studCount={2}
                studRows={1}
                size="xs"
                icon={<ArrowLeft className="h-3.5 w-3.5" />}
                onClick={handleBack}
              />
            </div>

            {/* TOP-CENTER OVERLAY TOOLBAR: Timer | Mirror | Foto Bareng Idol */}
            {!sessionRunning && (
              <div
                aria-label={id.booth.overlayControlsAria}
                className="absolute left-1/2 top-3.5 z-30 flex -translate-x-1/2 items-center gap-2 bg-[#071829]/82 p-1.5 shadow-[0_8px_20px_rgba(0,0,0,0.42)] backdrop-blur-md"
              >
                {/* 1. Timer Dropdown Button */}
                <div ref={timerDropdownRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      playBrickSnap(soundEnabled);
                      setTimerMenuOpen((v) => !v);
                      setIdolPanelOpen(false);
                    }}
                    aria-haspopup="menu"
                    aria-expanded={timerMenuOpen}
                    aria-label={id.booth.timerAria(timerSeconds)}
                    className={`plastic-grain inline-flex h-9 items-center gap-1.5 px-3 text-xs font-extrabold uppercase tracking-wider transition-colors ${timerMenuOpen
                      ? 'bg-[#FFCC13] text-[#17222C]'
                      : 'bg-[#0872BE] text-[#FFF9EB] hover:bg-[#0B84D8]'
                      }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>{id.booth.timerUnit(timerSeconds)}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${timerMenuOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {timerMenuOpen && (
                    <div
                      role="menu"
                      aria-label={id.booth.timerMenuAria}
                      className="absolute left-0 top-full z-40 mt-2 flex min-w-[124px] flex-col gap-1 bg-[#065280]/95 p-1.5 shadow-[0_12px_24px_rgba(0,0,0,0.45)] backdrop-blur-md"
                    >
                      {TIMER_OPTIONS.map((sec) => {
                        const active = timerSeconds === sec;
                        return (
                          <button
                            key={sec}
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            onClick={() => {
                              playBrickSnap(soundEnabled);
                              setTimerSeconds(sec);
                              setTimerMenuOpen(false);
                            }}
                            className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-extrabold uppercase tracking-wider transition-colors ${active
                              ? 'bg-[#FFCC13] text-[#17222C]'
                              : 'bg-[#054166] text-[#FFF9EB] hover:bg-[#086296]'
                              }`}
                          >
                            <span>{id.booth.timerUnit(sec)}</span>
                            <span className="text-[10px] opacity-80">
                              {id.booth.timerSpeed(sec)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 2. Mirror Toggle Button */}
                <button
                  type="button"
                  onClick={() => {
                    playBrickSnap(soundEnabled);
                    setMirror(!mirror);
                  }}
                  aria-pressed={mirror}
                  aria-label={mirror ? id.booth.mirrorOnAria : id.booth.mirrorOffAria}
                  title={mirror ? id.booth.mirrorOnTitle : id.booth.mirrorOffTitle}
                  className={`plastic-grain inline-flex h-9 items-center gap-1.5 px-3 text-xs font-extrabold uppercase tracking-wider transition-colors ${mirror
                    ? 'bg-[#219B20] text-[#FFF9EB] hover:bg-[#27B226]'
                    : 'bg-[#3A4D5E] text-[#D7E4F0] hover:bg-[#495F73]'
                    }`}
                >
                  <FlipHorizontal className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{id.booth.mirror}</span>
                  <span className="bg-black/25 px-1.5 py-0.5 font-mono text-[10px]">
                    {mirror ? id.booth.mirrorOn : id.booth.mirrorOff}
                  </span>
                </button>

                {/* 3. Foto Bareng Idol Floating Panel Trigger */}
                <button
                  type="button"
                  onClick={() => {
                    playBrickSnap(soundEnabled);
                    setIdolPanelOpen((v) => !v);
                    setTimerMenuOpen(false);
                  }}
                  aria-expanded={idolPanelOpen}
                  aria-label={id.booth.snapWithIdol}
                  className={`plastic-grain inline-flex h-9 items-center gap-1.5 px-3 text-xs font-extrabold uppercase tracking-wider transition-colors ${idolPanelOpen || anySlotHasIdol
                    ? 'bg-[#7D3AC1] text-[#FFF9EB] hover:bg-[#8E47D6]'
                    : 'bg-[#0872BE] text-[#FFF9EB] hover:bg-[#0B84D8]'
                    }`}
                >
                  <UserRound className="h-3.5 w-3.5" />
                  <span className="hidden whitespace-nowrap sm:inline">
                    {activeSlotMember && activeIdolVisible
                      ? activeSlotMember.name
                      : id.booth.snapWithIdol}
                  </span>
                  {anySlotHasIdol && (
                    <span className="h-2 w-2 rounded-full bg-[#63CE62]" aria-hidden="true" />
                  )}
                </button>
              </div>
            )}

            {/* Floating Foto Bareng Idol Panel inside Camera */}
            {idolPanelOpen && !sessionRunning && (
              <div
                data-idol-panel="true"
                className="absolute right-3.5 top-16 z-30 max-h-[calc(100%-156px)] w-[min(360px,calc(100%-28px))] overflow-y-auto shadow-[0_18px_36px_rgba(0,0,0,0.5)]"
              >
                <IdolBoothPanel
                  slotCount={totalSlots}
                  activeSlotIdx={safeEditingSlotIdx}
                  frameSupportsIdol={frameSupportsIdol}
                  frameName={frame.name}
                  disabled={sessionRunning}
                  floating
                  mobileCollapsible={false}
                  onIdolActivated={() => setIdolSelected(true)}
                  onClose={() => setIdolPanelOpen(false)}
                />
              </div>
            )}

            {/* Centered Large Countdown Brick (z-30) */}
            <Countdown3D value={countdownValue} />

            {/* Brief Shutter Flash (z-40) */}
            {flashActive && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-40 bg-white"
              />
            )}

            {/* Single Centered Camera Activation Overlay when camera isn't ready */}
            {!isReady && (
              <div
                className={`absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 p-6 text-center text-[#FFF9EB] ${activeIdolVisible ? 'pointer-events-none bg-[#0E1722]/45' : 'bg-[#101822]/95'
                  }`}
              >
                <div className="pointer-events-auto flex max-w-sm flex-col items-center gap-3.5 bg-[#064A73]/92 p-6 shadow-[0_14px_30px_rgba(0,0,0,0.45)] backdrop-blur-sm">
                  <div className="flex h-12 w-12 items-center justify-center bg-[#E52420] text-[#FFF9EB] shadow-[2px_4px_10px_rgba(0,0,0,0.35)]">
                    <Camera className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-bold leading-snug text-[#E3F3FF]">
                    {cameraError ??
                      (isLoading ? id.booth.startingCamera : id.booth.allowCameraPrompt)}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <BrickButton
                      label={isLoading ? id.booth.connectingCamera : id.booth.enableCameraCta}
                      color="red"
                      studCount={3}
                      studRows={1}
                      size="sm"
                      disabled={isLoading}
                      icon={<Camera className="h-4 w-4" />}
                      onClick={() => void enableCamera()}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-10 items-center gap-1.5 bg-[#053757] px-3.5 text-xs font-extrabold uppercase tracking-wider text-[#CBE6FA] transition-colors hover:bg-[#085180] hover:text-white"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>{id.booth.uploadPhotos}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Upload error toast inside camera */}
            {uploadError && (
              <div
                role="alert"
                className="absolute bottom-28 left-1/2 z-35 flex -translate-x-1/2 items-center gap-2 bg-[#E52420] px-4 py-2 text-xs font-extrabold text-[#FFF9EB] shadow-[0_8px_18px_rgba(0,0,0,0.4)]"
              >
                <span>{uploadError}</span>
                <button
                  type="button"
                  onClick={() => setUploadError(null)}
                  aria-label={id.booth.dismissErrorAria}
                  className="text-white/90 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* BOTTOM-LEFT SECONDARY ACTION: Subtle Upload Photos button when camera is ready */}
            {isReady && !sessionRunning && (
              <div className="absolute bottom-4 left-4 z-30">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title={id.booth.uploadTitle}
                  aria-label={id.booth.uploadPhotos}
                  className="inline-flex h-9 items-center gap-1.5 bg-[#071829]/75 px-3 text-[11px] font-extrabold uppercase tracking-wider text-[#D7ECFC] backdrop-blur-sm transition-colors hover:bg-[#0872BE] hover:text-white"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{id.booth.uploadShort}</span>
                </button>
              </div>
            )}

            {/* BOTTOM-CENTER: Iconic Red Square LEGO Brick Shutter Button */}
            <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3">
              {sessionRunning ? (
                <div className="flex items-center gap-2.5 bg-[#071829]/82 px-3 py-2 shadow-[0_10px_22px_rgba(0,0,0,0.42)] backdrop-blur-md">
                  <span className="whitespace-nowrap px-1 text-xs font-extrabold uppercase tracking-wider text-[#FFE673]">
                    {paused
                      ? id.booth.paused
                      : id.booth.photoProgress(captureProgressCurrent, totalSlots)}
                  </span>
                  <button
                    type="button"
                    onClick={handlePauseToggle}
                    aria-label={paused ? id.booth.resumeAria : id.booth.pauseAria}
                    className="plastic-grain inline-flex h-9 items-center gap-1.5 bg-[#FFCC13] px-3 text-xs font-extrabold uppercase tracking-wider text-[#17222C]"
                  >
                    {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    <span>{paused ? id.booth.resume : id.booth.pause}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelSession}
                    aria-label={id.booth.cancelAria}
                    className="plastic-grain inline-flex h-9 items-center gap-1 bg-[#E52420] px-3 text-xs font-extrabold uppercase tracking-wider text-[#FFF9EB]"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>{id.booth.stop}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleShutterClick}
                  disabled={!isReady}
                  aria-label={
                    retakeSlot !== null
                      ? id.booth.shutterRetakeAria(retakeSlot + 1)
                      : id.booth.shutterStartAria(totalSlots)
                  }
                  title={
                    !isReady
                      ? id.booth.shutterDisabledTitle
                      : retakeSlot !== null
                        ? id.booth.shutterRetakeTitle(retakeSlot + 1)
                        : id.booth.shutterStartTitle(totalSlots)
                  }
                  style={{
                    backgroundColor: '#E52420',
                    boxShadow:
                      'inset 3px 3px 0 rgba(255, 168, 164, 0.55), inset -3px -4px 0 rgba(135, 16, 13, 0.72), 0 12px 24px rgba(0, 0, 0, 0.5)',
                  }}
                  className="plastic-grain group relative flex h-[68px] w-[68px] cursor-pointer items-center justify-center rounded-[12px] border-0 text-[#FFF9EB] transition-all duration-100 hover:brightness-105 active:translate-y-1 active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FFCC13] disabled:cursor-not-allowed disabled:opacity-45 sm:h-[76px] sm:w-[76px]"
                >
                  {/* Subtle 2x2 brick stud relief behind shutter icon */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-2 grid grid-cols-2 grid-rows-2 place-items-center opacity-35"
                  >
                    {[0, 1, 2, 3].map((s) => (
                      <span
                        key={s}
                        style={{
                          boxShadow:
                            'inset 1px 1px 1px rgba(255,210,208,0.65), 1px 1px 2px rgba(120,12,10,0.65)',
                        }}
                        className="h-4 w-4 rounded-full bg-[#E52420]"
                      />
                    ))}
                  </span>
                  <Camera className="relative z-10 h-8 w-8 text-[#FFF9EB] drop-shadow-[0_2px_3px_rgba(90,10,8,0.55)] transition-transform group-hover:scale-105" />
                </button>
              )}
            </div>

            {/* BOTTOM-RIGHT SECONDARY ACTION: Switch Camera if multiple video devices exist */}
            {isReady && devices.length > 1 && !sessionRunning && (
              <div className="absolute bottom-4 right-4 z-30">
                <button
                  type="button"
                  onClick={() => void switchCamera()}
                  aria-label={id.booth.switchCameraAria}
                  title={id.booth.switchCameraAria}
                  className="inline-flex h-9 w-9 items-center justify-center bg-[#071829]/75 text-[#D7ECFC] backdrop-blur-sm transition-colors hover:bg-[#0872BE] hover:text-white"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN (~25%): Large Live Frame Preview */}
        <aside
          aria-label={id.booth.livePreviewAria}
          style={{
            backgroundColor: 'rgba(6, 94, 145, 0.86)',
            boxShadow:
              'inset 2px 2px 0 rgba(145, 212, 255, 0.28), inset -2px -3px 0 rgba(3, 46, 78, 0.62), 0 14px 28px rgba(4, 24, 44, 0.36)',
          }}
          className="plastic-grain flex min-h-[340px] min-w-0 flex-col items-center gap-3 p-3.5 text-[#FFF9EB] backdrop-blur-[2px] lg:min-h-0"
        >
          {/* Simple Progress Indicator */}
          <div className="flex w-full shrink-0 flex-col gap-1">
            <div className="flex w-full items-center justify-between gap-2">
              <span
                data-testid="booth-photo-progress"
                className="bg-[#FFCC13] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#17222C] shadow-[0_3px_6px_rgba(4,28,52,0.28)]"
              >
                {retakeSlot !== null
                  ? id.booth.retakeProgress(retakeSlot + 1, totalSlots)
                  : sessionRunning
                    ? id.booth.photoProgress(captureProgressCurrent, totalSlots)
                    : id.booth.photoProgress(safeEditingSlotIdx + 1, totalSlots)}
              </span>
              <span className="truncate text-[11px] font-extrabold text-[#CBE6FA]">
                {filledCount}/{totalSlots}
              </span>
            </div>
            {!sessionRunning && retakeSlot === null && frameSupportsIdol && (
              <p className="text-[10px] font-bold leading-tight text-[#CBE6FA]">
                {id.booth.clickSlotHint}
              </p>
            )}
          </div>

          {/* Maximized Live Frame Stage preserving original aspect ratio */}
          <div
            ref={previewContainerRef}
            className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden p-1"
          >
            <div
              style={{
                width: `${previewBox.w}px`,
                height: `${previewBox.h}px`,
              }}
              className="flex items-center justify-center"
            >
              <ComposedFramePreview
                frame={frame}
                photos={photos}
                crops={crops}
                filter="normal"
                filterIntensity={0}
                idolOverlays={frameSupportsIdol ? slotOverlays : undefined}
                activeSlot={!sessionRunning ? safeEditingSlotIdx : null}
                nextCaptureSlot={sessionRunning ? capturingSlotIdx : null}
                onSlotClick={!sessionRunning && retakeSlot === null ? handleSelectEditingSlot : undefined}
                slotClickDisabled={sessionRunning || retakeSlot !== null}
                slotMode="booth"
                previewMaxDimension={720}
                className="h-full w-full"
              />
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
};

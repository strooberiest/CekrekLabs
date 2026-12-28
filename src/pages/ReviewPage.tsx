import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  Copy,
  Crop,
  Eye,
  EyeOff,
  FlipHorizontal,
  LayoutGrid,
  Lock,
  Maximize2,
  Minus,
  MoveLeft,
  MoveRight,
  Pause,
  Play,
  Plus,
  Printer,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Trash2,
  Undo2,
  UserRound,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ComposedFramePreview } from '../components/ComposedFramePreview';
import { FilterUnlockModal } from '../components/FilterUnlockModal';
import { BrickButton } from '../components/brick-system';
import { AdjustTab } from '../features/editor/components/AdjustTab';
import { FiltersTab } from '../features/editor/components/FiltersTab';
import { FramesTab } from '../features/editor/components/FramesTab';
import {
  getFrameById,
  isFrameCompatibleWithIdolOverlay,
} from '../features/frames/manifest';
import { getFilterById } from '../features/filters/registry';
import { composeFrameToCanvas } from '../features/export/compositor';
import {
  composeDualStrip4RCanvas,
  computeDigitalStripRenderSize,
  DIGITAL_SHEET_4R_HEIGHT,
  DIGITAL_SHEET_4R_WIDTH,
} from '../features/print/layout4R';
import { getPrintTarget, printSessionSheet } from '../features/print/browserPrint';
import { submitSilentPrintJob, uploadSessionOriginals } from '../features/delivery/boothApi';
import { stopSessionTimerOnBackend } from '../features/payments/paymentApi';
import { OVERTIME_PAYMENT_THRESHOLD_SECONDS } from '../features/packages/packages';
import {
  buildOriginalSessionPhotosPayload,
  createCanvasPreviewJpeg,
} from '../features/delivery/previewThumbs';
import {
  hasAnyLivePhotoMotion,
  startBackgroundLiveVideoJob,
} from '../features/livePhoto/liveVideoJobManager';
import { useIdolManifest } from '../features/idols/hooks/useIdolManifest';
import { findMemberByIds } from '../features/idols/services/idolManifest';
import { useIdolStore } from '../features/idols/store/idolStore';
import {
  IDOL_OPACITY_MAX,
  IDOL_OPACITY_MIN,
  IDOL_POS_MAX,
  IDOL_POS_MIN,
  IDOL_ROTATION_MAX,
  IDOL_ROTATION_MIN,
  IDOL_SCALE_MAX,
  IDOL_SCALE_MIN,
} from '../features/idols/utils/poseAssignment';
import { StickerLibraryCard } from '../features/stickers/components/StickerLibraryCard';
import { useStickerLibraryStore } from '../features/stickers/store/stickerLibraryStore';
import {
  loadStickersFromDataTransfer,
  type LoadedStickerAsset,
} from '../features/stickers/stickerLoader';
import type { StickerCatalogItem } from '../features/stickers/types';
import {
  areAllSlotsFilled,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CROP,
  useSessionStore,
} from '../state/session';
import type {
  BuiltInStickerKind,
  PhotoAdjustments,
  PhotoFilterId,
} from '../types/frame';
import { id, translateCustomerError } from '../i18n';

type EditorTabId = 'adjust' | 'filters' | 'frames' | 'stickers';

const CANVAS_ZOOM_MIN = 0.25;
const CANVAS_ZOOM_MAX = 3.0;
const CANVAS_ZOOM_STEP = 0.25;

function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color'].includes(type);
  }
  return false;
}

const EDITOR_TABS: {
  id: EditorTabId;
  label: string;
  color: 'yellow' | 'purple' | 'blue' | 'orange';
  icon: React.ReactNode;
}[] = [
    { id: 'adjust', label: id.editor.tabAdjust, color: 'yellow', icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
    { id: 'filters', label: id.editor.tabFilters, color: 'purple', icon: <Sparkles className="h-3.5 w-3.5" /> },
    { id: 'frames', label: id.editor.tabFrames, color: 'blue', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
    { id: 'stickers', label: id.editor.tabStickers, color: 'orange', icon: <Smile className="h-3.5 w-3.5" /> },
  ];

const AutoResumePrintAfterOvertime: React.FC<{
  enabled: boolean;
  onResume: () => void;
}> = ({ enabled, onResume }) => {
  const location = useLocation();
  const startedRef = useRef(false);

  useEffect(() => {
    const requested = Boolean(
      (location.state as { resumePrintAfterOvertime?: boolean } | null)
        ?.resumePrintAfterOvertime,
    );
    if (!enabled || !requested || startedRef.current) return;
    startedRef.current = true;
    onResume();
  }, [enabled, location.state, onResume]);

  return null;
};

export const ReviewPage: React.FC = () => {
  const navigate = useNavigate();
  const previewWrapRef = useRef<HTMLDivElement | null>(null);

  useIdolManifest();

  const sessionId = useSessionStore((s) => s.sessionId);
  const selectedPackage = useSessionStore((s) => s.selectedPackage);
  const selectedFrameId = useSessionStore((s) => s.selectedFrameId);
  const photos = useSessionStore((s) => s.photos);
  const captureHistory = useSessionStore((s) => s.captureHistory);
  const livePhotos = useSessionStore((s) => s.livePhotos);
  const rawSessionRecording = useSessionStore((s) => s.rawSessionRecording);
  const retakeLiveRecordings = useSessionStore((s) => s.retakeLiveRecordings);
  const crops = useSessionStore((s) => s.crops);
  const filter = useSessionStore((s) => s.filter);
  const filterIntensity = useSessionStore((s) => s.filterIntensity);
  const filterSeed = useSessionStore((s) => s.filterSeed);
  const slotFilters = useSessionStore((s) => s.slotFilters);
  const adjustments = useSessionStore((s) => s.adjustments);
  const slotAdjustments = useSessionStore((s) => s.slotAdjustments);
  const stickers = useSessionStore((s) => s.stickers);
  const texts = useSessionStore((s) => s.texts);
  const undoStack = useSessionStore((s) => s.undoStack);
  const redoStack = useSessionStore((s) => s.redoStack);
  const printJob = useSessionStore((s) => s.printJob);

  const setPhase = useSessionStore((s) => s.setPhase);
  const setPrintJob = useSessionStore((s) => s.setPrintJob);
  const setSlotFilter = useSessionStore((s) => s.setSlotFilter);
  const applyFilterToAllSlots = useSessionStore((s) => s.applyFilterToAllSlots);
  const setAdjustments = useSessionStore((s) => s.setAdjustments);
  const setSlotAdjustments = useSessionStore((s) => s.setSlotAdjustments);
  const resetAdjustments = useSessionStore((s) => s.resetAdjustments);
  const pushHistorySnapshot = useSessionStore((s) => s.pushHistorySnapshot);
  const setRetakeSlot = useSessionStore((s) => s.setRetakeSlot);
  const swapPhotoSlots = useSessionStore((s) => s.swapPhotoSlots);
  const updateCrop = useSessionStore((s) => s.updateCrop);
  const resetCrop = useSessionStore((s) => s.resetCrop);
  const switchCompatibleFrame = useSessionStore((s) => s.switchCompatibleFrame);
  const switchFrameWithSlotChange = useSessionStore((s) => s.switchFrameWithSlotChange);
  const addSticker = useSessionStore((s) => s.addSticker);
  const updateSticker = useSessionStore((s) => s.updateSticker);
  const duplicateSticker = useSessionStore((s) => s.duplicateSticker);
  const reorderSticker = useSessionStore((s) => s.reorderSticker);
  const removeSticker = useSessionStore((s) => s.removeSticker);
  const undo = useSessionStore((s) => s.undo);
  const redo = useSessionStore((s) => s.redo);
  const setExportResult = useSessionStore((s) => s.setExportResult);
  const stopSessionTimer = useSessionStore((s) => s.stopSessionTimer);

  const frame = useMemo(() => getFrameById(selectedFrameId), [selectedFrameId]);
  const frameSupportsIdol = useMemo(
    () => (frame ? isFrameCompatibleWithIdolOverlay(frame) : false),
    [frame],
  );

  const idolManifest = useIdolStore((s) => s.manifest);
  const selectedGroupId = useIdolStore((s) => s.selectedGroupId);
  const selectedIdolId = useIdolStore((s) => s.selectedIdolId);
  const slotOverlays = useIdolStore((s) => s.slotOverlays);
  const selectMemberAndInit = useIdolStore((s) => s.selectMemberAndInit);
  const setSlotMember = useIdolStore((s) => s.setSlotMember);
  const clearIdol = useIdolStore((s) => s.clearIdol);
  const updateSlotOverlay = useIdolStore((s) => s.updateSlotOverlay);
  const setSlotPose = useIdolStore((s) => s.setSlotPose);
  const setSlotEnabled = useIdolStore((s) => s.setSlotEnabled);
  const applySlotToAll = useIdolStore((s) => s.applySlotToAll);
  const resetSlotOverlay = useIdolStore((s) => s.resetSlotOverlay);
  const removeSlotOverlay = useIdolStore((s) => s.removeSlotOverlay);
  const restoreSlotOverlay = useIdolStore((s) => s.restoreSlotOverlay);
  const swapSlotOverlays = useIdolStore((s) => s.swapSlotOverlays);

  const idolMember = useMemo(
    () =>
      frameSupportsIdol
        ? findMemberByIds(idolManifest, selectedGroupId, selectedIdolId)
        : undefined,
    [frameSupportsIdol, idolManifest, selectedGroupId, selectedIdolId],
  );

  const [activeTab, setActiveTab] = useState<EditorTabId>('adjust');
  const isFilterAllowed = selectedPackage ? selectedPackage.filterEnabled : true;
  const unlockFilterEntitlement = useSessionStore((s) => s.unlockFilterEntitlement);
  const [filterUnlockOpen, setFilterUnlockOpen] = useState(false);
  const [filterUnlockToast, setFilterUnlockToast] = useState<string | null>(null);
  // Always display all 4 tabs (including Filter with small lock icon for Basic package!)
  const visibleEditorTabs = EDITOR_TABS;
  const [activeSlot, setActiveSlot] = useState<number>(0);
  const [slotDrawerOpen, setSlotDrawerOpen] = useState(false);
  const [slotDrawerMode, setSlotDrawerMode] = useState<'crop' | 'idol'>('crop');
  const [adjustScope, setAdjustScope] = useState<'all' | 'slot'>('all');
  const [filterScope, setFilterScope] = useState<'all' | 'slot'>('all');
  const [comparingBefore, setComparingBefore] = useState(false);
  const [playingLive, setPlayingLive] = useState(false);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);
  const [stickerStatus, setStickerStatus] = useState<string | null>(null);
  const [stickerError, setStickerError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const printSubmittingRef = useRef(false);

  // Schedule a single zero-polling timer to lock Print button the instant overtime exceeds threshold (-05:00)
  const overtimeThresholdSec =
    selectedPackage?.overtimePaymentThresholdSeconds ?? OVERTIME_PAYMENT_THRESHOLD_SECONDS;
  const overtimeSettled =
    selectedPackage?.overtimePaymentStatus === 'paid' ||
    selectedPackage?.overtimePaymentStatus === 'waived';
  const overtimeDeadlineMs =
    selectedPackage && !selectedPackage.timerStoppedAt
      ? selectedPackage.expiresAt + overtimeThresholdSec * 1000
      : null;
  const [overtimeThresholdReached, setOvertimeThresholdReached] = useState<boolean>(() =>
    Boolean(overtimeDeadlineMs && Date.now() > overtimeDeadlineMs),
  );

  useEffect(() => {
    if (!overtimeDeadlineMs || overtimeSettled) {
      setOvertimeThresholdReached(false);
      return;
    }
    const remainingMs = overtimeDeadlineMs - Date.now();
    if (remainingMs <= 0) {
      setOvertimeThresholdReached(true);
      return;
    }
    setOvertimeThresholdReached(false);
    const t = window.setTimeout(() => {
      setOvertimeThresholdReached(true);
    }, remainingMs + 100);
    return () => window.clearTimeout(t);
  }, [overtimeDeadlineMs, overtimeSettled]);

  const localOvertimePaymentLocked = Boolean(
    selectedPackage &&
      selectedPackage.paymentStatus === 'paid' &&
      !overtimeSettled &&
      (selectedPackage.overtimePaymentStatus === 'required' ||
        selectedPackage.overtimePaymentStatus === 'pending' ||
        (selectedPackage.timerStoppedAt
          ? selectedPackage.timerStoppedAt - selectedPackage.expiresAt > overtimeThresholdSec * 1000
          : overtimeThresholdReached)),
  );
  const [inlineGroupId, setInlineGroupId] = useState('');
  const [previewBox, setPreviewBox] = useState<{ w: number; h: number }>({ w: 340, h: 520 });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 460, h: 540 });
  const [canvasZoom, setCanvasZoom] = useState<number>(1);
  const [canvasPan, setCanvasPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const panDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const clampCanvasPan = useCallback(
    (x: number, y: number, zoom: number) => {
      if (zoom <= 1) return { x: 0, y: 0 };
      const scaledW = previewBox.w * zoom;
      const scaledH = previewBox.h * zoom;
      const maxX = Math.max(0, (scaledW - viewportSize.w) / 2 + 48);
      const maxY = Math.max(0, (scaledH - viewportSize.h) / 2 + 48);
      return {
        x: Math.min(maxX, Math.max(-maxX, x)),
        y: Math.min(maxY, Math.max(-maxY, y)),
      };
    },
    [previewBox.h, previewBox.w, viewportSize.h, viewportSize.w],
  );

  const applyCanvasZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.min(
        CANVAS_ZOOM_MAX,
        Math.max(CANVAS_ZOOM_MIN, Math.round(nextZoom * 100) / 100),
      );
      setCanvasZoom(clamped);
      setCanvasPan((prev) => clampCanvasPan(prev.x, prev.y, clamped));
    },
    [clampCanvasPan],
  );

  const handleFitCanvas = useCallback(() => {
    setCanvasZoom(1);
    setCanvasPan({ x: 0, y: 0 });
  }, []);

  const handleDeleteSticker = useCallback(
    (id: string) => {
      removeSticker(id);
      setSelectedStickerId((curr) => (curr === id ? null : curr));
    },
    [removeSticker],
  );

  // Clear selection automatically if the selected sticker was removed (e.g. via Undo)
  useEffect(() => {
    if (selectedStickerId && !stickers.some((s) => s.id === selectedStickerId)) {
      setSelectedStickerId(null);
    }
  }, [selectedStickerId, stickers]);

  // Canva-style click-outside automatic deselection (keeps selection when clicking handles or sticker editor controls)
  useEffect(() => {
    if (!selectedStickerId) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          '[data-sticker-interactive="true"], [data-sticker-controls="true"], [data-sticker-keep-selection="true"]',
        )
      ) {
        return;
      }
      setSelectedStickerId(null);
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [selectedStickerId]);

  // Global keyboard shortcuts: Delete/Backspace (selected sticker only), Escape (unselect), Ctrl/Cmd+Z (undo), Ctrl/Cmd+Shift+Z (redo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key;
      const lower = key.toLowerCase();

      if (key === 'Escape') {
        if (selectedStickerId !== null) {
          e.preventDefault();
          setSelectedStickerId(null);
        }
        return;
      }

      if (isTextInputTarget(e.target)) return;

      if ((e.metaKey || e.ctrlKey) && lower === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && lower === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (key === 'Delete' || key === 'Backspace') {
        if (selectedStickerId !== null) {
          e.preventDefault();
          handleDeleteSticker(selectedStickerId);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleDeleteSticker, redo, selectedStickerId, undo]);

  useEffect(() => {
    if (!frame) {
      navigate('/frames', { replace: true });
      return;
    }
    if (!areAllSlotsFilled(frame.id, photos)) {
      navigate('/booth', { replace: true });
      return;
    }
    setPhase('review');
  }, [frame, photos, navigate, setPhase]);

  // Fit preview cleanly inside left column while maximizing size and preserving aspect ratio
  useEffect(() => {
    const el = previewWrapRef.current;
    if (!el || !frame) return;

    const computeFit = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setViewportSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      // Leave small breathing margin so sticker X & rotation handles never clip against viewport edges
      const availW = Math.max(120, rect.width - 28);
      const availH = Math.max(120, rect.height - 36);
      const frameAspect = frame.width / Math.max(1, frame.height);
      const boxAspect = availW / availH;
      if (boxAspect > frameAspect) {
        const h = Math.floor(availH);
        const w = Math.floor(h * frameAspect);
        setPreviewBox({ w, h });
      } else {
        const w = Math.floor(availW);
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
  }, [frame, slotDrawerOpen]);

  const recordRecentSticker = useStickerLibraryStore((s) => s.recordRecent);

  const handleAddImageSticker = useCallback(
    (asset: LoadedStickerAsset, x = 0.5, y = 0.5) => {
      const stickerId = addSticker({
        kind: 'image',
        src: asset.src,
        name: asset.name,
        naturalWidth: asset.naturalWidth,
        naturalHeight: asset.naturalHeight,
        x,
        y,
        scale: 1,
        rotation: 0,
        opacity: 1,
        flipped: false,
      });
      if (asset.catalogId) {
        recordRecentSticker(asset.catalogId);
      }
      setSelectedStickerId(stickerId);
    },
    [addSticker, recordRecentSticker],
  );

  const handleAddCatalogSticker = useCallback(
    (item: StickerCatalogItem) => {
      const stickerId = addSticker({
        kind: 'image',
        src: item.src,
        name: item.sub,
        naturalWidth: item.w,
        naturalHeight: item.h,
        x: 0.4 + Math.random() * 0.2,
        y: 0.35 + Math.random() * 0.3,
        scale: 1,
        rotation: 0,
        opacity: 1,
        flipped: false,
      });
      recordRecentSticker(item.id);
      setSelectedStickerId(stickerId);
      setStickerError(null);
      setStickerStatus(id.editor.stickers.addedCatalog);
    },
    [addSticker, recordRecentSticker],
  );

  const handleAddBuiltInSticker = useCallback(
    (kind: BuiltInStickerKind) => {
      const stickerId = addSticker({
        kind,
        x: 0.25 + Math.random() * 0.5,
        y: 0.15 + Math.random() * 0.7,
        scale: 1,
        rotation: Math.round((Math.random() - 0.5) * 20),
        opacity: 1,
        flipped: false,
      });
      setSelectedStickerId(stickerId);
    },
    [addSticker],
  );

  const handleDropStickerData = useCallback(
    async (dt: DataTransfer, normX: number, normY: number) => {
      setStickerError(null);
      try {
        const assets = await loadStickersFromDataTransfer(dt);
        if (assets.length === 0) {
          setStickerError(id.editor.stickers.dropEmpty);
          return;
        }
        assets.forEach((asset, idx) => {
          handleAddImageSticker(
            asset,
            Math.min(0.94, normX + idx * 0.04),
            Math.min(0.94, normY + idx * 0.04),
          );
        });
        setStickerStatus(id.editor.stickers.placedCount(assets.length));
      } catch (err) {
        setStickerError(
          err instanceof Error ? err.message : id.editor.stickers.dropFailed,
        );
      }
    },
    [handleAddImageSticker],
  );

  // Global Ctrl+V / Cmd+V paste listener for transparent stickers
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!e.clipboardData) return;
      const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
      const hasImageFile = Array.from(e.clipboardData.items ?? []).some(
        (item) => item.kind === 'file' && item.type.startsWith('image/'),
      );
      if ((activeTag === 'input' || activeTag === 'textarea') && !hasImageFile) return;

      void loadStickersFromDataTransfer(e.clipboardData)
        .then((assets) => {
          if (assets.length === 0) return;
          e.preventDefault();
          setStickerError(null);
          assets.forEach((asset, idx) => {
            handleAddImageSticker(asset, 0.5 + idx * 0.04, 0.5 + idx * 0.04);
          });
          setStickerStatus(id.editor.stickers.pastedStatus(assets[0].name));
        })
        .catch((err) => {
          setStickerError(err instanceof Error ? err.message : id.editor.stickers.pasteFailed);
        });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleAddImageSticker]);

  if (!frame || !areAllSlotsFilled(frame.id, photos)) return null;

  const safeActiveSlot = Math.min(activeSlot, frame.slots.length - 1);
  const hasLivePhoto = hasAnyLivePhotoMotion(livePhotos, frame.slots.length);
  const isLivePlaying = playingLive && hasLivePhoto;
  const activeCrop = crops[safeActiveSlot] ?? DEFAULT_CROP;
  const activeIdolOverlay = frameSupportsIdol ? (slotOverlays[safeActiveSlot] ?? null) : null;
  const hasActiveIdol = Boolean(idolMember && Object.values(slotOverlays).some(Boolean));

  const activeSlotFilter = slotFilters[safeActiveSlot] ?? {
    filterId: filter,
    intensity: filterIntensity,
    seed: filterSeed + safeActiveSlot * 9973,
  };
  const shownFilterId = filterScope === 'slot' ? activeSlotFilter.filterId : filter;
  const shownIntensity = filterScope === 'slot' ? activeSlotFilter.intensity : filterIntensity;

  const shownAdjustments: PhotoAdjustments =
    adjustScope === 'slot'
      ? (slotAdjustments[safeActiveSlot] ?? adjustments ?? DEFAULT_ADJUSTMENTS)
      : (adjustments ?? DEFAULT_ADJUSTMENTS);

  const handleSelectSlot = (slotIndex: number) => {
    setActiveSlot(slotIndex);
    setSlotDrawerOpen(true);
  };

  const handleChangeAdjustment = (key: keyof PhotoAdjustments, value: number) => {
    setComparingBefore(false);
    if (adjustScope === 'all') {
      setAdjustments({ [key]: value }, false);
    } else {
      setSlotAdjustments(safeActiveSlot, { [key]: value }, false);
    }
  };

  const handleSelectFilter = (nextId: PhotoFilterId) => {
    if (!isFilterAllowed) return;
    setComparingBefore(false);
    const entry = getFilterById(nextId);
    const nextInt = nextId === 'normal' ? 0 : entry.defaultIntensity || 100;
    if (filterScope === 'all') {
      applyFilterToAllSlots({ filterId: nextId, intensity: nextInt });
    } else {
      setSlotFilter(safeActiveSlot, { filterId: nextId, intensity: nextInt });
    }
  };

  const handleIntensityChange = (nextInt: number) => {
    if (!isFilterAllowed) return;
    setComparingBefore(false);
    if (filterScope === 'all') {
      applyFilterToAllSlots({ filterId: shownFilterId, intensity: nextInt });
    } else {
      setSlotFilter(safeActiveSlot, { filterId: shownFilterId, intensity: nextInt });
    }
  };

  const buildComposeOptions = () => ({
    frame,
    photos,
    crops,
    filter: isFilterAllowed ? filter : ('normal' as PhotoFilterId),
    filterIntensity: isFilterAllowed ? filterIntensity : 0,
    filterSeed,
    slotFilters: isFilterAllowed ? slotFilters : {},
    adjustments,
    slotAdjustments,
    stickers,
    texts,
    idolOverlays: frameSupportsIdol ? slotOverlays : undefined,
  });

  const handlePrintPhoto = async () => {
    // Prevent duplicate print job submission (overtime payment is settled on /complete)
    if (printSubmittingRef.current || printing) return;
    if (
      printJob.status === 'preparing' ||
      printJob.status === 'queued' ||
      printJob.status === 'printing' ||
      printJob.status === 'completed'
    ) {
      stopSessionTimer();
      navigate('/complete');
      return;
    }

    printSubmittingRef.current = true;
    setPrinting(true);
    setComposeError(null);
    setPhase('composing');

    // Permanently stop the 15-minute session timer on Print confirmation (printing/encoding/email do not count toward session time)
    const activePkgForStop = useSessionStore.getState().selectedPackage;
    stopSessionTimer();
    try {
      // Browser printing is a side effect too: wait for authoritative payment
      // validation instead of racing a best-effort request against Chrome.
      const timerResult = activePkgForStop?.orderId
        ? await stopSessionTimerOnBackend({
            orderId: activePkgForStop.orderId,
            paidSessionToken: activePkgForStop.paidSessionToken,
            sessionId,
          })
        : { blockedByOvertime: false };
      const isOvertimePaymentLocked = localOvertimePaymentLocked || timerResult.blockedByOvertime;
      if (isOvertimePaymentLocked) {
        useSessionStore.getState().setOvertimePaymentState({ overtimePaymentStatus: 'required' });
      }

      // 1) Render directly from untouched camera captures at the 2× archival
      // strip dimensions. Some legacy frame PNGs are only ~200px wide; output
      // dimensions must never be inherited from those low-resolution assets.
      const digitalStripSize = computeDigitalStripRenderSize(frame.width, frame.height);
      const stripCanvas = await composeFrameToCanvas({
        ...buildComposeOptions(),
        renderStickers: true,
        previewMaxDimension: undefined,
        targetWidth: digitalStripSize.width,
        targetHeight: digitalStripSize.height,
        centerAndTrim: false,
        sharpenPhotos: true,
      });

      // 2) Preserve a 2× (2400×3600) lossless gallery/download master, while
      // deriving the printer's exact 300-PPI 1200×1800 sheet from that HD render.
      const digitalSheetCanvas = composeDualStrip4RCanvas(
        stripCanvas,
        DIGITAL_SHEET_4R_WIDTH,
        DIGITAL_SHEET_4R_HEIGHT,
      );
      const printSheet4RCanvas = composeDualStrip4RCanvas(stripCanvas);
      const digitalPng = digitalSheetCanvas.toDataURL('image/png');
      const printSheet4RPng = printSheet4RCanvas.toDataURL('image/png');

      const digitalBlob = await new Promise<Blob>((resolve, reject) => {
        digitalSheetCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error(id.editor.encodePngError))),
          'image/png',
          1,
        );
      });

      // 3) Store final 4R double-strip HD artwork internally for /complete preview & Private QR Gallery
      setExportResult(digitalBlob, null);

      // 3b) Prepare lightweight preview
      const framedPreview = createCanvasPreviewJpeg(digitalSheetCanvas);

      const activeSessionId = sessionId;
      setPrintJob({
        status: 'preparing',
        completionConfirmed: false,
        error: null,
        message: id.printStatus.preparingDetail,
      });

      // 4) Dispatch print ONLY when overtime is settled. Laptop printing must not wait for
      // the much larger gallery/MP4 upload to cross the public tunnel.
      const activePkg = useSessionStore.getState().selectedPackage;
      const usesBrowserPrinter = getPrintTarget() === 'browser';
      let sessionSubmission: Promise<void> | null = null;
      if (!isOvertimePaymentLocked) {
        if (usesBrowserPrinter) {
          // Payment/timer validation already ran above. Print the local 600-PPI sheet now;
          // the server upload continues independently for the private digital gallery.
          void printSessionSheet(activeSessionId, digitalPng, (partial) => {
            if (useSessionStore.getState().sessionId !== activeSessionId) return;
            useSessionStore.getState().setPrintJob(partial);
          });
        }

        sessionSubmission = submitSilentPrintJob({
          sessionId: activeSessionId,
          sessionToken: useSessionStore.getState().sessionToken,
          paymentOrderId: activePkg?.orderId ?? null,
          paidSessionToken: activePkg?.paidSessionToken ?? null,
          frameName: frame.name,
          digitalPng,
          printSheet4RPng,
          framedPreview,
        })
          .then((res) => {
            if (useSessionStore.getState().sessionId !== activeSessionId) return;
            if (res.sessionToken) {
              useSessionStore.getState().setSessionToken(res.sessionToken);
            }
            if (!res.deduplicated) {
              void buildOriginalSessionPhotosPayload(photos, frame.slots.length, captureHistory)
                .then((originals) =>
                  uploadSessionOriginals(activeSessionId, res.sessionToken, originals),
                )
                .then(({ failed }) => {
                  if (failed > 0) console.warn(`[gallery] ${failed} original photo(s) not uploaded.`);
                })
                .catch((err) => console.warn('[gallery] Original photos not uploaded:', err));
            }
            if (!usesBrowserPrinter) {
              useSessionStore.getState().setPrintJob(res.session.printJob);
            }
          })
          .catch((err) => {
            if (useSessionStore.getState().sessionId !== activeSessionId) return;
            if (usesBrowserPrinter) {
              // Do not replace the honest local Chrome print state with an unrelated
              // gallery-upload failure after the paper has already been dispatched.
              console.warn('[gallery] Session upload failed:', err);
              return;
            }
            const errMsg = translateCustomerError(
              err instanceof Error ? err.message : id.editor.printServiceUnavailable,
              'print',
            );
            useSessionStore.getState().setPrintJob({
              status: 'error',
              completionConfirmed: false,
              error: errMsg,
              message: id.printStatus.errorDetail,
            });
          });
      }

      // 4b) Give the final gallery sheet priority over the much larger MP4 upload. The
      // 30-second ceiling preserves Live Photo progress even on a stalled gallery request.
      const startLiveVideo = () =>
        startBackgroundLiveVideoJob({
          sessionId: activeSessionId,
          composeOptions: buildComposeOptions(),
          livePhotos,
          rawSessionRecording,
          retakeLiveRecordings,
        });
      if (sessionSubmission) {
        void Promise.race([
          sessionSubmission,
          new Promise<void>((resolve) => window.setTimeout(resolve, 30_000)),
        ]).then(() => startLiveVideo());
      } else {
        void startLiveVideo();
      }

      // 5) Immediately navigate customer to /complete (Private QR Gallery & Print Status)
      navigate('/complete');
    } catch (err) {
      const msg = err instanceof Error ? err.message : id.editor.preparePrintError;
      setComposeError(msg);
      setExportResult(null, msg);
      setPhase('review');
    } finally {
      printSubmittingRef.current = false;
      setPrinting(false);
    }
  };


  const activeSlotIdolMember =
    frameSupportsIdol && activeIdolOverlay
      ? findMemberByIds(idolManifest, activeIdolOverlay.groupId, activeIdolOverlay.idolId) ?? idolMember
      : idolMember;
  const hasAnyConfiguredIdol = Object.values(slotOverlays).some((v) => v !== null && v !== undefined);
  const selectedGroup = idolManifest.groups.find(
    (g) => g.id === (inlineGroupId || activeIdolOverlay?.groupId || selectedGroupId),
  );
  const zoomPct = activeIdolOverlay ? Math.round(activeIdolOverlay.scale * 100) : 100;
  const posXPct = activeIdolOverlay ? Math.round(activeIdolOverlay.x * 100) : 74;
  const posYPct = activeIdolOverlay ? Math.round(activeIdolOverlay.y * 100) : 58;
  const rotDeg = activeIdolOverlay ? Math.round(activeIdolOverlay.rotation ?? 0) : 0;
  const opacityPct = activeIdolOverlay ? Math.round((activeIdolOverlay.opacity ?? 1) * 100) : 100;
  const isSlotIdolEnabled = activeIdolOverlay ? activeIdolOverlay.enabled !== false : false;

  return (
    <>
      <AutoResumePrintAfterOvertime
        enabled={
          selectedPackage?.overtimePaymentStatus === 'paid' ||
          selectedPackage?.overtimePaymentStatus === 'waived'
        }
        onResume={() => void handlePrintPhoto()}
      />
      <main className="relative z-10 flex min-h-0 w-full flex-1 flex-col gap-3 p-4 lg:overflow-hidden lg:p-5 lg:pb-2">
      {/* Minimal Editor Header (No Global Navbar) */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <BrickButton
            label={id.common.back}
            ariaLabel={id.editor.backToBoothAria}
            color="yellow"
            studCount={2}
            studRows={1}
            size="xs"
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={() => navigate('/booth')}
          />
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-display text-xl font-extrabold tracking-tight text-[#FFF9EB] drop-shadow-[0_2px_4px_rgba(4,28,52,0.45)] sm:text-2xl">
              {id.editor.title}
            </h1>
            <span className="hidden bg-[#065E91]/90 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#FFE673] sm:inline">
              {frame.name} · {id.common.photos(frame.slots.length)}
            </span>
          </div>
        </div>

        <div data-sticker-keep-selection="true" className="flex items-center gap-2 pr-[196px] sm:pr-[244px]">
          <BrickButton
            label={comparingBefore ? id.editor.original : id.editor.compare}
            ariaLabel={id.editor.compareAria}
            color="blue"
            selectable
            selected={comparingBefore}
            studCount={2}
            studRows={1}
            size="xs"
            icon={<Eye className="h-3.5 w-3.5" />}
            onClick={() => setComparingBefore((v) => !v)}
          />
          <BrickButton
            label={id.common.undo}
            color="cream"
            studCount={2}
            studRows={1}
            size="xs"
            disabled={undoStack.length === 0}
            icon={<Undo2 className="h-3.5 w-3.5" />}
            onClick={undo}
          />
          <BrickButton
            label={id.common.redo}
            color="cream"
            studCount={2}
            studRows={1}
            size="xs"
            disabled={redoStack.length === 0}
            icon={<Redo2 className="h-3.5 w-3.5" />}
            onClick={redo}
          />
        </div>
      </header>

      {composeError && (
        <div role="alert" className="shrink-0 bg-[#E52420] px-4 py-2 text-xs font-extrabold text-white">
          {composeError}
        </div>
      )}

      {/* Main 2-Column Editor Layout: Left Always-Visible Large Preview | Right 4-Tab Panel + Sticky Download */}
      <div className="grid min-h-0 flex-1 grid-cols-1 items-stretch gap-4 lg:grid-cols-12 lg:gap-5">
        {/* LEFT COLUMN: Always-Visible Large Photo Preview + Contextual Slot Controls */}
        <section
          aria-label={id.editor.previewAria}
          style={{
            backgroundColor: 'rgba(6, 94, 145, 0.78)',
            boxShadow:
              'inset 2px 2px 0 rgba(145, 212, 255, 0.25), inset -2px -3px 0 rgba(3, 46, 78, 0.58), 0 14px 28px rgba(4, 24, 44, 0.34)',
          }}
          className="plastic-grain flex min-h-[420px] min-w-0 flex-col gap-3 p-4 text-[#FFF9EB] backdrop-blur-[2px] lg:col-span-5 lg:min-h-0 xl:col-span-6"
        >
          {/* Preview Canvas Stage with Zoom (25%-300%) & Drag/Wheel Pan */}
          <div
            ref={previewWrapRef}
            onPointerDown={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest('[data-sticker-interactive="true"]')) return;
              if (canvasZoom <= 1) return;
              panDragRef.current = {
                pointerId: e.pointerId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                startPanX: canvasPan.x,
                startPanY: canvasPan.y,
                moved: false,
              };
              setIsPanning(true);
            }}
            onPointerMove={(e) => {
              const drag = panDragRef.current;
              if (!drag || drag.pointerId !== e.pointerId) return;
              const dx = e.clientX - drag.startClientX;
              const dy = e.clientY - drag.startClientY;
              if (!drag.moved && Math.hypot(dx, dy) > 4) {
                drag.moved = true;
                suppressNextClickRef.current = true;
              }
              if (drag.moved) {
                setCanvasPan(clampCanvasPan(drag.startPanX + dx, drag.startPanY + dy, canvasZoom));
              }
            }}
            onPointerUp={(e) => {
              if (panDragRef.current?.pointerId === e.pointerId) {
                panDragRef.current = null;
                setIsPanning(false);
                if (suppressNextClickRef.current) {
                  window.setTimeout(() => {
                    suppressNextClickRef.current = false;
                  }, 0);
                }
              }
            }}
            onPointerCancel={(e) => {
              if (panDragRef.current?.pointerId === e.pointerId) {
                panDragRef.current = null;
                setIsPanning(false);
              }
            }}
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.1 : -0.1;
                applyCanvasZoom(canvasZoom + delta);
              } else if (canvasZoom > 1) {
                e.preventDefault();
                setCanvasPan((prev) =>
                  clampCanvasPan(prev.x - e.deltaX, prev.y - e.deltaY, canvasZoom),
                );
              }
            }}
            onClick={(e) => {
              if (suppressNextClickRef.current) {
                e.stopPropagation();
                return;
              }
              if (e.target === e.currentTarget && selectedStickerId) {
                setSelectedStickerId(null);
              }
            }}
            className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2 ${canvasZoom > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : ''
              }`}
          >
            {comparingBefore && (
              <span className="pointer-events-none absolute left-2 top-2 z-30 bg-[#17222C]/90 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-widest text-[#FFE673]">
                {id.editor.beforeBadge}
              </span>
            )}
            {isLivePlaying && (
              <span
                data-testid="live-preview-active-badge"
                className="pointer-events-none absolute right-2 top-2 z-30 inline-flex items-center gap-1.5 bg-[#E52420]/92 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-widest text-[#FFF9EB] shadow-[0_4px_10px_rgba(0,0,0,0.35)]"
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#FFCC13]" aria-hidden="true" />
                {id.editor.livePlayingBadge}
              </span>
            )}
            <div
              data-testid="canvas-zoom-stage"
              data-zoom-percent={Math.round(canvasZoom * 100)}
              style={{
                width: `${Math.round(previewBox.w * canvasZoom)}px`,
                height: `${Math.round(previewBox.h * canvasZoom)}px`,
                transform:
                  canvasPan.x !== 0 || canvasPan.y !== 0
                    ? `translate3d(${Math.round(canvasPan.x)}px, ${Math.round(canvasPan.y)}px, 0)`
                    : undefined,
                flexShrink: 0,
              }}
              className="flex items-center justify-center"
            >
              <ComposedFramePreview
                frame={frame}
                photos={photos}
                crops={crops}
                filter={isFilterAllowed ? filter : 'normal'}
                filterIntensity={isFilterAllowed ? filterIntensity : 0}
                filterSeed={filterSeed}
                slotFilters={isFilterAllowed ? slotFilters : {}}
                adjustments={adjustments}
                slotAdjustments={slotAdjustments}
                bypassEffects={comparingBefore}
                stickers={stickers}
                texts={texts}
                idolOverlays={frameSupportsIdol ? slotOverlays : undefined}
                activeSlot={slotDrawerOpen ? safeActiveSlot : null}
                onSlotClick={(slotIdx) => {
                  if (suppressNextClickRef.current) return;
                  handleSelectSlot(slotIdx);
                }}
                interactiveStickers
                selectedStickerId={selectedStickerId}
                onSelectSticker={setSelectedStickerId}
                onUpdateSticker={updateSticker}
                onDeleteSticker={handleDeleteSticker}
                onStickerTransformStart={pushHistorySnapshot}
                onDropStickerData={(dt, nx, ny) => void handleDropStickerData(dt, nx, ny)}
                previewMaxDimension={Math.min(1440, Math.round(760 * Math.max(1, canvasZoom)))}
                livePhotos={livePhotos}
                isPlayingLive={isLivePlaying}
                className="h-full w-full"
              />
            </div>
          </div>

          {/* Compact Canvas Zoom Toolbar (25% - 300% + Fit to Screen) */}
          <div
            data-sticker-keep-selection="true"
            aria-label={id.editor.zoomControlsAria}
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[#054E78]/90 px-2.5 py-1.5 text-xs font-extrabold text-[#FFF9EB]"
          >
            <div className="flex flex-1 items-center gap-2">
              <button
                type="button"
                aria-label={id.editor.zoomOutAria}
                title={id.editor.zoomOutTitle}
                disabled={canvasZoom <= CANVAS_ZOOM_MIN}
                onClick={() => applyCanvasZoom(canvasZoom - CANVAS_ZOOM_STEP)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center bg-[#033A5C] text-[#FFF9EB] transition-colors hover:bg-[#0872BE] disabled:opacity-40"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>

              <input
                type="range"
                min={25}
                max={300}
                step={5}
                aria-label={id.editor.zoomSliderAria}
                value={Math.round(canvasZoom * 100)}
                onChange={(e) => applyCanvasZoom(Number(e.target.value) / 100)}
                className="min-w-[80px] flex-1 cursor-pointer accent-[#FFCC13]"
              />

              <span
                data-testid="canvas-zoom-percent"
                className="min-w-[44px] bg-[#033A5C] px-1.5 py-0.5 text-center font-mono text-[11px] text-[#FFE673]"
              >
                {Math.round(canvasZoom * 100)}%
              </span>

              <button
                type="button"
                aria-label={id.editor.zoomInAria}
                title={id.editor.zoomInTitle}
                disabled={canvasZoom >= CANVAS_ZOOM_MAX}
                onClick={() => applyCanvasZoom(canvasZoom + CANVAS_ZOOM_STEP)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center bg-[#033A5C] text-[#FFF9EB] transition-colors hover:bg-[#0872BE] disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              aria-label={id.editor.fitToScreen}
              title={id.editor.fitToScreenTitle}
              onClick={handleFitCanvas}
              className="inline-flex h-7 shrink-0 items-center gap-1 bg-[#FFCC13] px-2.5 text-[10px] font-extrabold uppercase tracking-wider text-[#17222C] transition-colors hover:brightness-105"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{id.editor.fitToScreen}</span>
            </button>

            {hasLivePhoto && (
              <button
                type="button"
                data-testid="review-live-play-toggle"
                aria-pressed={isLivePlaying}
                aria-label={isLivePlaying ? id.editor.livePauseAria : id.editor.livePlayAria}
                title={isLivePlaying ? id.editor.livePauseTitle : id.editor.livePlayTitle}
                onClick={() => setPlayingLive((v) => !v)}
                className={`inline-flex h-7 shrink-0 items-center gap-1 px-2.5 text-[10px] font-extrabold uppercase tracking-wider transition-colors ${isLivePlaying
                  ? 'bg-[#E52420] text-[#FFF9EB] hover:brightness-110'
                  : 'bg-[#219B20] text-[#FFF9EB] hover:brightness-110'
                  }`}
              >
                {isLivePlaying ? (
                  <Pause className="h-3 w-3 fill-current" />
                ) : (
                  <Play className="h-3 w-3 fill-current" />
                )}
                <span>{isLivePlaying ? id.editor.livePauseLabel : id.editor.livePlayLabel}</span>
              </button>
            )}
          </div>

          {/* Compact Contextual Slot Bar */}
          <div className="flex shrink-0 flex-col gap-2 border-t border-[#FFF9EB]/15 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[10px] font-extrabold uppercase tracking-wider text-[#FFE673]">
                  {id.editor.editSlotLabel}
                </span>
                {frame.slots.map((_, idx) => {
                  const selected = slotDrawerOpen && safeActiveSlot === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        if (slotDrawerOpen && safeActiveSlot === idx) {
                          setSlotDrawerOpen(false);
                        } else {
                          setActiveSlot(idx);
                          setSlotDrawerOpen(true);
                        }
                      }}
                      className={`px-2.5 py-1 text-[11px] font-extrabold transition-colors ${selected
                        ? 'bg-[#FFCC13] text-[#17222C]'
                        : 'bg-[#054E78] text-[#FFF9EB] hover:bg-[#086296]'
                        }`}
                    >
                      #{idx + 1}
                    </button>
                  );
                })}
              </div>

              {slotDrawerOpen && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSlotDrawerMode('crop')}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-extrabold uppercase ${slotDrawerMode === 'crop'
                      ? 'bg-[#FFCC13] text-[#17222C]'
                      : 'bg-[#054E78] text-[#CBE6FA]'
                      }`}
                  >
                    <Crop className="h-3 w-3" />
                    {id.editor.cropAndOrder}
                  </button>
                  {frameSupportsIdol && (
                    <button
                      type="button"
                      onClick={() => setSlotDrawerMode('idol')}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-extrabold uppercase ${slotDrawerMode === 'idol'
                        ? 'bg-[#7D3AC1] text-[#FFF9EB]'
                        : 'bg-[#054E78] text-[#CBE6FA]'
                        }`}
                    >
                      <UserRound className="h-3 w-3" />
                      {id.editor.idolTab}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSlotDrawerOpen(false)}
                    aria-label={id.editor.closeSlotControlsAria}
                    className="inline-flex h-6 w-6 items-center justify-center bg-[#054E78] text-[#CBE6FA] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Progressive Disclosure: Contextual Slot Controls */}
            {slotDrawerOpen && slotDrawerMode === 'crop' && (
              <div className="flex flex-col gap-2.5 bg-[#054E78] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-[#FFE673]">
                    {id.editor.slotFramingTitle(safeActiveSlot + 1)}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <BrickButton
                      label={id.editor.moveUp}
                      color="cream"
                      studCount={1}
                      studRows={1}
                      size="xs"
                      disabled={safeActiveSlot === 0}
                      icon={<ArrowUp className="h-3 w-3" />}
                      onClick={() => {
                        swapPhotoSlots(safeActiveSlot, safeActiveSlot - 1);
                        if (frameSupportsIdol) swapSlotOverlays(safeActiveSlot, safeActiveSlot - 1);
                        setActiveSlot(safeActiveSlot - 1);
                      }}
                    />
                    <BrickButton
                      label={id.editor.moveDown}
                      color="cream"
                      studCount={1}
                      studRows={1}
                      size="xs"
                      disabled={safeActiveSlot === frame.slots.length - 1}
                      icon={<ArrowDown className="h-3 w-3" />}
                      onClick={() => {
                        swapPhotoSlots(safeActiveSlot, safeActiveSlot + 1);
                        if (frameSupportsIdol) swapSlotOverlays(safeActiveSlot, safeActiveSlot + 1);
                        setActiveSlot(safeActiveSlot + 1);
                      }}
                    />
                    <BrickButton
                      label={id.editor.retakeSlot(safeActiveSlot + 1)}
                      color="red"
                      studCount={2}
                      studRows={1}
                      size="xs"
                      icon={<Camera className="h-3 w-3" />}
                      onClick={() => {
                        setRetakeSlot(safeActiveSlot);
                        navigate('/booth');
                      }}
                    />
                    <BrickButton
                      label={id.common.reset}
                      color="yellow"
                      studCount={1}
                      studRows={1}
                      size="xs"
                      icon={<RotateCcw className="h-3 w-3" />}
                      onClick={() => resetCrop(safeActiveSlot)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-[11px] font-bold">
                    <span className="flex justify-between">
                      <span>{id.editor.zoom}</span>
                      <span className="font-mono text-[#FFE673]">{activeCrop.zoom.toFixed(2)}x</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <ZoomOut className="h-3 w-3 shrink-0" />
                      <input
                        type="range"
                        min={1}
                        max={2.5}
                        step={0.05}
                        value={activeCrop.zoom}
                        onPointerDown={pushHistorySnapshot}
                        onChange={(e) => updateCrop(safeActiveSlot, { zoom: Number(e.target.value) })}
                        className="w-full accent-[#FFCC13]"
                      />
                      <ZoomIn className="h-3 w-3 shrink-0" />
                    </div>
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-bold">
                    <span className="flex justify-between">
                      <span>{id.editor.panX}</span>
                      <span className="font-mono text-[#FFE673]">{Math.round(activeCrop.panX * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={activeCrop.panX}
                      onPointerDown={pushHistorySnapshot}
                      onChange={(e) => updateCrop(safeActiveSlot, { panX: Number(e.target.value) })}
                      className="w-full accent-[#FFCC13]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-bold">
                    <span className="flex justify-between">
                      <span>{id.editor.panY}</span>
                      <span className="font-mono text-[#FFE673]">{Math.round(activeCrop.panY * 100)}%</span>
                    </span>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={activeCrop.panY}
                      onPointerDown={pushHistorySnapshot}
                      onChange={(e) => updateCrop(safeActiveSlot, { panY: Number(e.target.value) })}
                      className="w-full accent-[#FFCC13]"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Progressive Disclosure: Contextual Idol Overlay Controls for Selected Slot */}
            {slotDrawerOpen && slotDrawerMode === 'idol' && frameSupportsIdol && (
              <div className="flex flex-col gap-2.5 bg-[#054E78] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-[#FFE673]">
                    {id.editor.idolSlotTitle(safeActiveSlot + 1)}
                  </span>
                  {(activeSlotIdolMember || hasAnyConfiguredIdol) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeIdolOverlay ? (
                        <>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isSlotIdolEnabled}
                            aria-label={id.idol.toggleEnabledAria(safeActiveSlot + 1)}
                            onClick={() => setSlotEnabled(safeActiveSlot, !isSlotIdolEnabled)}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-extrabold uppercase ${isSlotIdolEnabled
                              ? 'bg-[#219B20] text-[#FFF9EB]'
                              : 'bg-[#3A4D5E] text-[#D7E4F0]'
                              }`}
                          >
                            {isSlotIdolEnabled ? (
                              <Eye className="h-3 w-3" />
                            ) : (
                              <EyeOff className="h-3 w-3" />
                            )}
                            <span>{isSlotIdolEnabled ? 'ON' : 'OFF'}</span>
                          </button>
                          <BrickButton
                            label={id.idol.removeFromSlot}
                            color="orange"
                            studCount={1}
                            studRows={1}
                            size="xs"
                            onClick={() => removeSlotOverlay(safeActiveSlot)}
                          />
                        </>
                      ) : activeSlotIdolMember ? (
                        <BrickButton
                          label={id.idol.restoreSlot}
                          color="green"
                          studCount={1}
                          studRows={1}
                          size="xs"
                          onClick={() => restoreSlotOverlay(safeActiveSlot, activeSlotIdolMember)}
                        />
                      ) : null}
                      <BrickButton
                        label={id.idol.removeIdol}
                        color="red"
                        studCount={2}
                        studRows={1}
                        size="xs"
                        icon={<Trash2 className="h-3 w-3" />}
                        onClick={clearIdol}
                      />
                    </div>
                  )}
                </div>

                {idolManifest.groups.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label={id.editor.chooseGroupReviewAria}
                      value={selectedGroup?.id ?? ''}
                      onChange={(e) => {
                        const gid = e.target.value;
                        setInlineGroupId(gid);
                        const grp = idolManifest.groups.find((g) => g.id === gid);
                        if (grp && grp.members.length === 1) {
                          if (!hasAnyConfiguredIdol) {
                            selectMemberAndInit(grp.members[0], frame.slots.length);
                          } else {
                            setSlotMember(safeActiveSlot, grp.members[0]);
                          }
                        }
                      }}
                      className="border-0 bg-[#033A5C] px-2 py-1.5 text-xs font-extrabold text-[#FFF9EB]"
                    >
                      <option value="">{id.editor.groupOption}</option>
                      {idolManifest.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={id.editor.chooseMemberReviewAria}
                      value={activeIdolOverlay ? (activeSlotIdolMember?.id ?? '') : ''}
                      disabled={!selectedGroup}
                      onChange={(e) => {
                        const mid = e.target.value;
                        if (!mid) {
                          removeSlotOverlay(safeActiveSlot);
                          return;
                        }
                        const mem = selectedGroup?.members.find((m) => m.id === mid);
                        if (!mem) return;
                        if (!hasAnyConfiguredIdol) {
                          selectMemberAndInit(mem, frame.slots.length);
                        } else {
                          setSlotMember(safeActiveSlot, mem);
                        }
                      }}
                      className="border-0 bg-[#033A5C] px-2 py-1.5 text-xs font-extrabold text-[#FFF9EB] disabled:opacity-50"
                    >
                      <option value="">{id.editor.memberOption}</option>
                      {(selectedGroup?.members ?? []).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeSlotIdolMember && activeIdolOverlay && (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="flex flex-col gap-0.5 text-[10px] font-bold">
                        <span>{id.idol.zoom} {zoomPct}%</span>
                        <input
                          type="range"
                          min={25}
                          max={250}
                          value={zoomPct}
                          onChange={(e) => {
                            const v = Math.min(IDOL_SCALE_MAX * 100, Math.max(IDOL_SCALE_MIN * 100, Number(e.target.value)));
                            updateSlotOverlay(safeActiveSlot, { scale: Number((v / 100).toFixed(2)) });
                          }}
                          className="w-full accent-[#FFCC13]"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] font-bold">
                        <span>X {posXPct}%</span>
                        <input
                          type="range"
                          min={-35}
                          max={135}
                          value={posXPct}
                          onChange={(e) => {
                            const v = Math.min(IDOL_POS_MAX * 100, Math.max(IDOL_POS_MIN * 100, Number(e.target.value)));
                            updateSlotOverlay(safeActiveSlot, { x: Number((v / 100).toFixed(3)) });
                          }}
                          className="w-full accent-[#FFCC13]"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] font-bold">
                        <span>Y {posYPct}%</span>
                        <input
                          type="range"
                          min={-35}
                          max={135}
                          value={posYPct}
                          onChange={(e) => {
                            const v = Math.min(IDOL_POS_MAX * 100, Math.max(IDOL_POS_MIN * 100, Number(e.target.value)));
                            updateSlotOverlay(safeActiveSlot, { y: Number((v / 100).toFixed(3)) });
                          }}
                          className="w-full accent-[#FFCC13]"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-0.5 text-[10px] font-bold">
                        <span>{id.idol.rotation} {rotDeg}°</span>
                        <input
                          type="range"
                          min={IDOL_ROTATION_MIN}
                          max={IDOL_ROTATION_MAX}
                          value={rotDeg}
                          aria-label={id.idol.rotationAria}
                          onChange={(e) =>
                            updateSlotOverlay(safeActiveSlot, { rotation: Math.round(Number(e.target.value)) })
                          }
                          className="w-full accent-[#FFCC13]"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] font-bold">
                        <span>{id.idol.opacity} {opacityPct}%</span>
                        <input
                          type="range"
                          min={Math.round(IDOL_OPACITY_MIN * 100)}
                          max={Math.round(IDOL_OPACITY_MAX * 100)}
                          value={opacityPct}
                          aria-label={id.idol.opacityAria}
                          onChange={(e) => {
                            const v = Math.min(
                              IDOL_OPACITY_MAX * 100,
                              Math.max(IDOL_OPACITY_MIN * 100, Number(e.target.value)),
                            );
                            updateSlotOverlay(safeActiveSlot, { opacity: Number((v / 100).toFixed(2)) });
                          }}
                          className="w-full accent-[#FFCC13]"
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <BrickButton
                        label={id.idol.left}
                        color="blue"
                        studCount={1}
                        studRows={1}
                        size="xs"
                        icon={<MoveLeft className="h-3 w-3" />}
                        onClick={() => updateSlotOverlay(safeActiveSlot, { x: activeIdolOverlay.x - 0.04 })}
                      />
                      <BrickButton
                        label={id.idol.right}
                        color="blue"
                        studCount={1}
                        studRows={1}
                        size="xs"
                        icon={<MoveRight className="h-3 w-3" />}
                        onClick={() => updateSlotOverlay(safeActiveSlot, { x: activeIdolOverlay.x + 0.04 })}
                      />
                      <BrickButton
                        label={id.idol.flip}
                        color="purple"
                        selectable
                        selected={activeIdolOverlay.flipped}
                        studCount={1}
                        studRows={1}
                        size="xs"
                        icon={<FlipHorizontal className="h-3 w-3" />}
                        onClick={() => updateSlotOverlay(safeActiveSlot, { flipped: !activeIdolOverlay.flipped })}
                      />
                      <BrickButton
                        label={id.idol.reset}
                        color="yellow"
                        studCount={1}
                        studRows={1}
                        size="xs"
                        onClick={() => resetSlotOverlay(safeActiveSlot, activeSlotIdolMember)}
                      />
                      <BrickButton
                        label={id.idol.applyToAll}
                        color="green"
                        studCount={2}
                        studRows={1}
                        size="xs"
                        icon={<Copy className="h-3 w-3" />}
                        onClick={() => applySlotToAll(safeActiveSlot, frame.slots.length)}
                      />
                      {activeSlotIdolMember.poses.length > 1 &&
                        activeSlotIdolMember.poses.map((pose) => (
                          <button
                            key={pose.id}
                            type="button"
                            onClick={() => setSlotPose(safeActiveSlot, activeSlotIdolMember, pose)}
                            className={`px-2 py-1 text-[10px] font-extrabold ${activeIdolOverlay.poseId === pose.id
                              ? 'bg-[#FFCC13] text-[#17222C]'
                              : 'bg-[#033A5C] text-[#CBE6FA]'
                              }`}
                          >
                            {pose.name}
                          </button>
                        ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Single Unified 4-Tab Editing Panel + Always-Visible Sticky Print Button */}
        <section
          aria-label={id.editor.toolsAria}
          style={{
            backgroundColor: 'rgba(6, 94, 145, 0.90)',
            boxShadow:
              'inset 2px 2px 0 rgba(145, 212, 255, 0.28), inset -2px -3px 0 rgba(3, 46, 78, 0.62), 0 14px 28px rgba(4, 24, 44, 0.38)',
          }}
          className="plastic-grain flex min-h-0 min-w-0 flex-col overflow-hidden text-[#FFF9EB] lg:col-span-7 xl:col-span-6"
        >
          {/* Brick Tab Navigation Buttons (3 tabs for BASIC, 4 tabs for PREMIUM) */}
          <div
            role="tablist"
            aria-label={id.editor.tabsAria}
            className={`grid shrink-0 gap-2 border-b border-[#FFF9EB]/15 bg-[#054B75] p-3 ${visibleEditorTabs.length === 3 ? 'grid-cols-3' : 'grid-cols-4'
              }`}
          >
            {visibleEditorTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              const isLockedFilterTab = tab.id === 'filters' && !isFilterAllowed;
              return (
                <BrickButton
                  key={tab.id}
                  label={tab.label}
                  color={tab.color}
                  selectable
                  selected={isActive}
                  studCount={2}
                  studRows={1}
                  size="sm"
                  icon={
                    isLockedFilterTab ? (
                      <span className="inline-flex items-center gap-1">
                        {tab.icon}
                        <Lock
                          data-testid="filter-tab-lock-icon"
                          className="h-3 w-3 text-[#FFCC13]"
                        />
                      </span>
                    ) : (
                      tab.icon
                    )
                  }
                  onClick={() => setActiveTab(tab.id)}
                  className="w-full"
                />
              );
            })}
          </div>

          {/* Scrollable Active Tab Body */}
          <div
            role="tabpanel"
            aria-label={id.editor.tabPanelAria(
              visibleEditorTabs.find((t) => t.id === activeTab)?.label ?? activeTab,
            )}
            className="min-h-0 flex-1 overflow-y-auto p-4"
          >
            {activeTab === 'adjust' && (
              <AdjustTab
                scope={adjustScope}
                activeSlot={safeActiveSlot}
                adjustments={shownAdjustments}
                comparingBefore={comparingBefore}
                canUndo={undoStack.length > 0}
                canRedo={redoStack.length > 0}
                onScopeChange={setAdjustScope}
                onChangeAdjustment={handleChangeAdjustment}
                onSliderStart={pushHistorySnapshot}
                onReset={() => resetAdjustments(adjustScope, safeActiveSlot)}
                onToggleCompare={() => setComparingBefore((v) => !v)}
                onUndo={undo}
                onRedo={redo}
              />
            )}

            {activeTab === 'filters' && (
              <div className="space-y-2.5">
                {filterUnlockToast && (
                  <div
                    role="status"
                    data-testid="filter-unlocked-toast"
                    className="bg-[#219B20] px-3 py-2 text-center text-xs font-extrabold uppercase tracking-wider text-white shadow"
                  >
                    {filterUnlockToast}
                  </div>
                )}
                <FiltersTab
                  scope={filterScope}
                  activeSlot={safeActiveSlot}
                  selected={shownFilterId}
                  intensity={shownIntensity}
                  onScopeChange={setFilterScope}
                  onSelect={handleSelectFilter}
                  onIntensityChange={handleIntensityChange}
                  locked={!isFilterAllowed}
                  onUnlockClick={() => setFilterUnlockOpen(true)}
                />
              </div>
            )}

            {activeTab === 'frames' && (
              <FramesTab
                currentFrame={frame}
                hasActiveIdol={hasActiveIdol}
                onSwitchCompatible={(nextId) => {
                  switchCompatibleFrame(nextId);
                }}
                onSwitchIncompatible={(nextId, strategy) => {
                  switchFrameWithSlotChange(nextId, strategy);
                  if (strategy === 'keep-and-add') {
                    navigate('/booth');
                  } else {
                    setActiveSlot(0);
                  }
                }}
              />
            )}

            {activeTab === 'stickers' && (
              <StickerLibraryCard
                embedded
                stickers={stickers}
                selectedStickerId={selectedStickerId}
                statusMessage={stickerStatus}
                errorMessage={stickerError}
                onSelectSticker={setSelectedStickerId}
                onAddCatalogSticker={handleAddCatalogSticker}
                onAddImageSticker={handleAddImageSticker}
                onAddBuiltInSticker={handleAddBuiltInSticker}
                onUpdateSticker={updateSticker}
                onDuplicateSticker={(id) => {
                  const copyId = duplicateSticker(id);
                  if (copyId) setSelectedStickerId(copyId);
                }}
                onReorderSticker={reorderSticker}
                onRemoveSticker={handleDeleteSticker}
                onStatusChange={(msg, err = null) => {
                  setStickerStatus(msg);
                  setStickerError(err);
                }}
              />
            )}
          </div>

          {/* Sticky Always-Visible Single PRINT PHOTO Brick Button (stops timer & proceeds to final stage where unpaid overtime is settled) */}
          <div className="flex shrink-0 items-center border-t border-[#FFF9EB]/15 bg-[#044369] p-3.5 shadow-[0_-8px_20px_rgba(3,24,42,0.3)]">
            <BrickButton
              label={
                printing
                  ? id.editor.preparingPrintCta
                  : id.editor.printPhotoCta
              }
              color="green"
              studCount={6}
              studRows={2}
              size="md"
              disabled={printing}
              icon={<Printer className="h-5 w-5" />}
              className="w-full"
              onClick={() => void handlePrintPhoto()}
            />
          </div>
        </section>
      </div>

      {/* Optional Rp5.000 Filter Upgrade Modal (QRIS + CASH) for Basic Package */}
      {selectedPackage?.orderId && selectedPackage?.paidSessionToken && (
        <FilterUnlockModal
          open={filterUnlockOpen}
          sessionId={sessionId}
          parentOrderId={selectedPackage.orderId}
          paidSessionToken={selectedPackage.paidSessionToken}
          onClose={() => setFilterUnlockOpen(false)}
          onUnlocked={() => {
            unlockFilterEntitlement();
            setFilterUnlockOpen(false);
            setActiveTab('filters');
            setFilterUnlockToast('Semua filter berhasil dibuka!');
            window.setTimeout(() => setFilterUnlockToast(null), 5000);
          }}
        />
      )}
      </main>
    </>
  );
};

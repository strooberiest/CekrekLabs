import { create } from 'zustand';
import { getFrameById } from '../features/frames/manifest';
import { getFilterById } from '../features/filters/registry';
import { clampAdjustments, DEFAULT_ADJUSTMENTS } from '../features/filters/adjustments';
import { generateUniqueSessionId } from '../features/delivery/boothApi';
import {
  INITIAL_EMAIL_JOB,
  INITIAL_PRINT_JOB,
  type EmailJobState,
  type PrintJobState,
} from '../features/delivery/types';
import {
  INITIAL_LIVE_VIDEO_JOB,
  collectUrlsFromLiveMap,
  collectUrlsFromRecording,
  revokeFullSessionRecordingUrls,
  revokeLivePhotosMapUrls,
  type FullSessionLiveRecording,
  type LiveVideoJobState,
  type SlotLivePhoto,
} from '../features/livePhoto/types';
import {
  createSessionPackageState,
  getPackageSpec,
} from '../features/packages/packages';
import type {
  CapturedPhoto,
  CaptureHistoryItem,
  CaptureMode,
  CaptureRecordStatus,
  CropTransform,
  PackageId,
  PhotoAdjustments,
  PhotoFilterId,
  SessionPackageState,
  SessionPhase,
  SlotFilterConfig,
  StickerOverlay,
  TextOverlay,
  TimerSeconds,
} from '../types/frame';

const FAVORITES_KEY = 'cekreklabs:favorites:v1';
const PREFS_KEY = 'cekreklabs:prefs:v2';
const ACTIVE_SESSION_STORAGE_KEY = 'cekreklabs:active-session:v1';

interface PersistedActiveSession {
  sessionId: string;
  pendingPackageId?: PackageId | null;
  selectedPackage: SessionPackageState | null;
}

function loadActiveSession(): PersistedActiveSession | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedActiveSession>;
    if (!parsed || typeof parsed.sessionId !== 'string' || !parsed.sessionId.trim()) {
      return null;
    }
    const pendingPackageId =
      parsed.pendingPackageId === 'BASIC' || parsed.pendingPackageId === 'PREMIUM'
        ? parsed.pendingPackageId
        : null;
    const pkg = parsed.selectedPackage;
    if (
      pkg &&
      (pkg.packageId === 'BASIC' || pkg.packageId === 'PREMIUM') &&
      typeof pkg.selectedAt === 'number' &&
      typeof pkg.expiresAt === 'number'
    ) {
      const spec = getPackageSpec(pkg.packageId);
      return {
        sessionId: parsed.sessionId,
        pendingPackageId,
        selectedPackage: {
          packageId: spec.id,
          price: typeof pkg.price === 'number' && pkg.price > 0 ? pkg.price : spec.price,
          durationSeconds:
            typeof pkg.durationSeconds === 'number' && pkg.durationSeconds > 0
              ? pkg.durationSeconds
              : spec.durationSeconds,
          filterEnabled: spec.filterEnabled,
          selectedAt: pkg.selectedAt,
          expiresAt: pkg.expiresAt,
          timerStoppedAt: typeof pkg.timerStoppedAt === 'number' ? pkg.timerStoppedAt : null,
          paymentMethod: pkg.paymentMethod === 'qris' ? 'qris' : 'none',
          paymentStatus: pkg.paymentStatus ?? 'not_required',
          paymentReference: typeof pkg.paymentReference === 'string' ? pkg.paymentReference : null,
          orderId: typeof pkg.orderId === 'string' ? pkg.orderId : null,
          externalId: typeof pkg.externalId === 'string' ? pkg.externalId : null,
          paidSessionToken: typeof pkg.paidSessionToken === 'string' ? pkg.paidSessionToken : null,
          customerName: typeof pkg.customerName === 'string' ? pkg.customerName : null,
          customerEmail: typeof pkg.customerEmail === 'string' ? pkg.customerEmail : null,
          customerPhone: typeof pkg.customerPhone === 'string' ? pkg.customerPhone : null,
        },
      };
    }
    return {
      sessionId: parsed.sessionId,
      pendingPackageId,
      selectedPackage: null,
    };
  } catch {
    return null;
  }
}

function saveActiveSession(data: PersistedActiveSession): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage errors
  }
}

function clearPersistedActiveSession(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface EditorSnapshot {
  selectedFrameId: string | null;
  photos: Record<number, CapturedPhoto>;
  livePhotos: Record<number, SlotLivePhoto>;
  crops: Record<number, CropTransform>;
  filter: PhotoFilterId;
  filterIntensity: number;
  slotFilters: Record<number, SlotFilterConfig>;
  adjustments: PhotoAdjustments;
  slotAdjustments: Record<number, PhotoAdjustments>;
  stickers: StickerOverlay[];
  texts: TextOverlay[];
}

export const DEFAULT_CROP: CropTransform = {
  zoom: 1,
  panX: 0,
  panY: 0,
};

export { DEFAULT_ADJUSTMENTS };

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveFavorites(ids: string[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

function loadPrefs(): { soundEnabled: boolean; reducedMotion: boolean } {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { soundEnabled: true, reducedMotion: Boolean(prefersReduced) };
    const parsed = JSON.parse(raw) as Partial<{ soundEnabled: boolean; reducedMotion: boolean }>;
    return {
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      reducedMotion:
        typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : Boolean(prefersReduced),
    };
  } catch {
    return { soundEnabled: true, reducedMotion: Boolean(prefersReduced) };
  }
}

function savePrefs(prefs: { soundEnabled: boolean; reducedMotion: boolean }): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

export interface ActivatePaidSessionPayload {
  sessionId: string;
  packageId: PackageId;
  price: number;
  durationSeconds: number;
  filterEnabled: boolean;
  orderId: string;
  externalId: string;
  fintarTransactionId: string;
  paidSessionToken: string;
  sessionStartedAt: number;
  sessionExpiresAt: number;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
}

export interface SessionState {
  sessionId: string;
  sessionToken: string | null;
  pendingPackageId: PackageId | null;
  selectedPackage: SessionPackageState | null;
  phase: SessionPhase;
  selectedFrameId: string | null;
  photos: Record<number, CapturedPhoto>;
  /** Complete chronological history of EVERY original capture (accepted, rejected, retaken, removed) */
  captureHistory: CaptureHistoryItem[];
  livePhotos: Record<number, SlotLivePhoto>;
  /** Full continuous chronological raw session recording (never overwritten by single-slot retakes) */
  rawSessionRecording: FullSessionLiveRecording | null;
  /** Separate retake clips per slot so retakes update framed MP4 without falsifying raw session chronology */
  retakeLiveRecordings: Record<number, FullSessionLiveRecording>;
  livePhotoEnabled: boolean;
  crops: Record<number, CropTransform>;
  activeSlot: number;
  retakeSlot: number | null;

  timerSeconds: TimerSeconds;
  captureMode: CaptureMode;
  filter: PhotoFilterId;
  filterIntensity: number;
  filterSeed: number;
  slotFilters: Record<number, SlotFilterConfig>;
  adjustments: PhotoAdjustments;
  slotAdjustments: Record<number, PhotoAdjustments>;
  mirror: boolean;
  soundEnabled: boolean;
  reducedMotion: boolean;
  countdownValue: number | null;

  stickers: StickerOverlay[];
  texts: TextOverlay[];
  undoStack: EditorSnapshot[];
  redoStack: EditorSnapshot[];

  favoriteFrameIds: string[];

  exportBlob: Blob | null;
  exportObjectUrl: string | null;
  exportError: string | null;
  cameraError: string | null;

  printJob: PrintJobState;
  emailJob: EmailJobState;
  liveVideoJob: LiveVideoJobState;

  // Actions
  setPendingPackage: (packageId: PackageId | null) => void;
  activatePaidSession: (payload: ActivatePaidSessionPayload) => SessionPackageState;
  stopSessionTimer: (stoppedAt?: number) => void;
  setOvertimePaymentState: (payload: {
    overtimePaymentStatus: SessionPackageState['overtimePaymentStatus'];
    overtimeOrderId?: string | null;
    overtimeFee?: number;
  }) => void;
  syncSessionTimerFromBackend: (timing: {
    sessionStartedAt: number;
    sessionExpiresAt: number;
    timerStoppedAt?: number | null;
    filterEnabled?: boolean;
    overtimePaymentStatus?: SessionPackageState['overtimePaymentStatus'];
    overtimeOrderId?: string | null;
    overtimeFee?: number;
    overtimeWarningSeconds?: number;
    overtimePaymentThresholdSeconds?: number;
  }) => void;
  unlockFilterEntitlement: () => void;
  selectPackage: (packageId: PackageId) => SessionPackageState;
  clearSelectedPackage: () => void;
  setPhase: (phase: SessionPhase) => void;
  setSessionToken: (token: string | null) => void;
  setPrintJob: (partial: Partial<PrintJobState>) => void;
  setEmailJob: (partial: Partial<EmailJobState>) => void;
  setLiveVideoJob: (partial: Partial<LiveVideoJobState>) => void;
  setLivePhotoEnabled: (enabled: boolean) => void;
  setLivePhotoForSlot: (slotIndex: number, clip: SlotLivePhoto | null) => void;
  setRawSessionRecording: (recording: FullSessionLiveRecording | null) => void;
  setRetakeLiveRecording: (slotIndex: number, recording: FullSessionLiveRecording | null) => void;
  markEmailSkipped: () => void;
  selectFrame: (frameId: string | null) => void;
  switchCompatibleFrame: (frameId: string) => boolean;
  switchFrameWithSlotChange: (frameId: string, strategy: 'keep-first' | 'keep-and-add') => boolean;
  setTimerSeconds: (seconds: TimerSeconds) => void;
  setCaptureMode: (mode: CaptureMode) => void;
  setFilter: (filter: PhotoFilterId) => void;
  setFilterIntensity: (intensity: number) => void;
  setSlotFilter: (slotIndex: number, partial: Partial<SlotFilterConfig>) => void;
  applyFilterToAllSlots: (config?: { filterId?: PhotoFilterId; intensity?: number }) => void;
  setAdjustments: (partial: Partial<PhotoAdjustments>, recordHistory?: boolean) => void;
  setSlotAdjustments: (
    slotIndex: number,
    partial: Partial<PhotoAdjustments>,
    recordHistory?: boolean,
  ) => void;
  applyAdjustmentsToAllSlots: (adj?: PhotoAdjustments) => void;
  resetAdjustments: (scope?: 'all' | 'slot', slotIndex?: number) => void;
  pushHistorySnapshot: () => void;
  setMirror: (mirror: boolean) => void;
  toggleSound: () => void;
  toggleReducedMotion: () => void;
  setCountdownValue: (val: number | null) => void;
  setActiveSlot: (slot: number) => void;
  setRetakeSlot: (slot: number | null) => void;
  setCameraError: (err: string | null) => void;

  setPhotoForSlot: (slotIndex: number, photo: CapturedPhoto) => void;
  recordCapture: (slotIndex: number, photo: CapturedPhoto, status: CaptureRecordStatus) => string;
  updateCaptureStatus: (captureId: string, status: CaptureRecordStatus) => void;
  removePhotoForSlot: (slotIndex: number) => void;
  swapPhotoSlots: (slotA: number, slotB: number) => void;
  updateCrop: (slotIndex: number, partial: Partial<CropTransform>, recordHistory?: boolean) => void;
  resetCrop: (slotIndex: number) => void;

  addSticker: (sticker: Omit<StickerOverlay, 'id'>) => string;
  updateSticker: (id: string, partial: Partial<StickerOverlay>, recordHistory?: boolean) => void;
  duplicateSticker: (id: string) => string | null;
  reorderSticker: (id: string, direction: 'up' | 'down' | 'front' | 'back') => void;
  removeSticker: (id: string) => void;

  addText: (overlay: Omit<TextOverlay, 'id'>) => void;
  updateText: (id: string, partial: Partial<TextOverlay>) => void;
  removeText: (id: string) => void;

  undo: () => void;
  redo: () => void;

  toggleFavoriteFrame: (frameId: string) => void;

  setExportResult: (blob: Blob | null, error?: string | null) => void;
  clearPhotos: () => void;
  resetSession: () => void;
}

const initialPrefs = loadPrefs();
const initialActiveSession = loadActiveSession();

function createSnapshot(state: SessionState): EditorSnapshot {
  return {
    selectedFrameId: state.selectedFrameId,
    photos: { ...state.photos },
    livePhotos: { ...state.livePhotos },
    crops: Object.fromEntries(
      Object.entries(state.crops).map(([k, v]) => [Number(k), { ...v }]),
    ),
    filter: state.filter,
    filterIntensity: state.filterIntensity,
    slotFilters: Object.fromEntries(
      Object.entries(state.slotFilters).map(([k, v]) => [Number(k), { ...v }]),
    ),
    adjustments: { ...state.adjustments },
    slotAdjustments: Object.fromEntries(
      Object.entries(state.slotAdjustments).map(([k, v]) => [Number(k), { ...v }]),
    ),
    stickers: state.stickers.map((s) => ({ ...s })),
    texts: state.texts.map((t) => ({ ...t })),
  };
}

function adaptStickersToNewFrame(
  stickers: StickerOverlay[],
  oldW: number,
  oldH: number,
  newW: number,
  newH: number,
): StickerOverlay[] {
  if (stickers.length === 0) return stickers;
  const oldAspect = oldW / Math.max(1, oldH);
  const newAspect = newW / Math.max(1, newH);
  // Keep stickers safely inside frame bounds and proportionally balanced across aspect changes
  const aspectRatioFactor = Math.min(1.3, Math.max(0.75, Math.sqrt(oldAspect / newAspect)));
  return stickers.map((s) => ({
    ...s,
    x: Math.min(0.94, Math.max(0.06, s.x)),
    y: Math.min(0.94, Math.max(0.06, s.y)),
    scale: Math.min(3.0, Math.max(0.2, Number((s.scale * aspectRatioFactor).toFixed(2)))),
  }));
}

export const useSessionStore = create<SessionState>((set, get) => ({
  sessionId: initialActiveSession?.sessionId ?? generateUniqueSessionId(),
  sessionToken: null,
  pendingPackageId: initialActiveSession?.pendingPackageId ?? null,
  selectedPackage: initialActiveSession?.selectedPackage ?? null,
  phase: 'home',
  selectedFrameId: null,
  photos: {},
  captureHistory: [],
  livePhotos: {},
  rawSessionRecording: null,
  retakeLiveRecordings: {},
  livePhotoEnabled: true,
  crops: {},
  activeSlot: 0,
  retakeSlot: null,

  timerSeconds: 5,
  captureMode: 'auto',
  filter: 'normal',
  filterIntensity: 100,
  filterSeed: 1337,
  slotFilters: {},
  adjustments: { ...DEFAULT_ADJUSTMENTS },
  slotAdjustments: {},
  mirror: false,
  soundEnabled: initialPrefs.soundEnabled,
  reducedMotion: initialPrefs.reducedMotion,
  countdownValue: null,

  stickers: [],
  texts: [],
  undoStack: [],
  redoStack: [],

  favoriteFrameIds: loadFavorites(),

  exportBlob: null,
  exportObjectUrl: null,
  exportError: null,
  cameraError: null,

  printJob: { ...INITIAL_PRINT_JOB },
  emailJob: { ...INITIAL_EMAIL_JOB },
  liveVideoJob: { ...INITIAL_LIVE_VIDEO_JOB },

  setPendingPackage: (pendingPackageId) => {
    const prev = get();
    saveActiveSession({
      sessionId: prev.sessionId,
      pendingPackageId,
      selectedPackage: prev.selectedPackage,
    });
    set({ pendingPackageId });
  },

  activatePaidSession: (payload) => {
    const pkg: SessionPackageState = {
      packageId: payload.packageId,
      price: payload.price,
      durationSeconds: payload.durationSeconds,
      filterEnabled: payload.filterEnabled,
      selectedAt: payload.sessionStartedAt,
      expiresAt: payload.sessionExpiresAt,
      timerStoppedAt: null,
      paymentMethod: 'qris',
      paymentStatus: 'paid',
      paymentReference: payload.fintarTransactionId,
      orderId: payload.orderId,
      externalId: payload.externalId,
      paidSessionToken: payload.paidSessionToken,
      customerName: payload.customerName ?? null,
      customerEmail: payload.customerEmail ?? null,
      customerPhone: payload.customerPhone ?? null,
    };
    saveActiveSession({
      sessionId: payload.sessionId,
      pendingPackageId: null,
      selectedPackage: pkg,
    });
    set((prev) => ({
      sessionId: payload.sessionId,
      sessionToken: null,
      pendingPackageId: null,
      selectedPackage: pkg,
      emailJob:
        payload.customerEmail && !prev.emailJob.recipient
          ? { ...prev.emailJob, recipient: payload.customerEmail }
          : prev.emailJob,
      ...(pkg.filterEnabled
        ? {}
        : {
          filter: 'normal',
          filterIntensity: 0,
          slotFilters: {},
        }),
    }));
    return pkg;
  },

  stopSessionTimer: (stoppedAt = Date.now()) => {
    const prev = get();
    if (!prev.selectedPackage || prev.selectedPackage.timerStoppedAt) return;
    const updated: SessionPackageState = {
      ...prev.selectedPackage,
      timerStoppedAt: stoppedAt,
    };
    saveActiveSession({
      sessionId: prev.sessionId,
      pendingPackageId: prev.pendingPackageId,
      selectedPackage: updated,
    });
    set({ selectedPackage: updated });
  },

  setOvertimePaymentState: ({ overtimePaymentStatus, overtimeOrderId, overtimeFee }) => {
    const prev = get();
    if (!prev.selectedPackage) return;
    const updated: SessionPackageState = {
      ...prev.selectedPackage,
      overtimePaymentStatus: overtimePaymentStatus ?? prev.selectedPackage.overtimePaymentStatus,
      overtimeOrderId:
        overtimeOrderId !== undefined ? overtimeOrderId : prev.selectedPackage.overtimeOrderId,
      overtimeFee: overtimeFee ?? prev.selectedPackage.overtimeFee,
    };
    saveActiveSession({
      sessionId: prev.sessionId,
      pendingPackageId: prev.pendingPackageId,
      selectedPackage: updated,
    });
    set({ selectedPackage: updated });
  },

  syncSessionTimerFromBackend: ({
    sessionStartedAt,
    sessionExpiresAt,
    timerStoppedAt,
    filterEnabled,
    overtimePaymentStatus,
    overtimeOrderId,
    overtimeFee,
    overtimeWarningSeconds,
    overtimePaymentThresholdSeconds,
  }) => {
    const prev = get();
    if (!prev.selectedPackage) return;
    const nextStarted =
      typeof sessionStartedAt === 'number' && sessionStartedAt > 0
        ? sessionStartedAt
        : prev.selectedPackage.selectedAt;
    const nextExpires =
      typeof sessionExpiresAt === 'number' && sessionExpiresAt > 0
        ? sessionExpiresAt
        : prev.selectedPackage.expiresAt;
    const nextStopped =
      typeof timerStoppedAt === 'number'
        ? timerStoppedAt
        : (prev.selectedPackage.timerStoppedAt ?? null);
    const nextFilterEnabled =
      typeof filterEnabled === 'boolean' ? filterEnabled : prev.selectedPackage.filterEnabled;
    const nextOvertimeStatus =
      overtimePaymentStatus ?? prev.selectedPackage.overtimePaymentStatus ?? 'none';
    const nextOvertimeOrderId =
      overtimeOrderId !== undefined
        ? overtimeOrderId
        : (prev.selectedPackage.overtimeOrderId ?? null);
    const nextOvertimeFee = overtimeFee ?? prev.selectedPackage.overtimeFee;
    const nextWarningSec =
      overtimeWarningSeconds ?? prev.selectedPackage.overtimeWarningSeconds;
    const nextThresholdSec =
      overtimePaymentThresholdSeconds ?? prev.selectedPackage.overtimePaymentThresholdSeconds;

    if (
      nextStarted === prev.selectedPackage.selectedAt &&
      nextExpires === prev.selectedPackage.expiresAt &&
      nextStopped === (prev.selectedPackage.timerStoppedAt ?? null) &&
      nextFilterEnabled === prev.selectedPackage.filterEnabled &&
      nextOvertimeStatus === (prev.selectedPackage.overtimePaymentStatus ?? 'none') &&
      nextOvertimeOrderId === (prev.selectedPackage.overtimeOrderId ?? null) &&
      nextOvertimeFee === prev.selectedPackage.overtimeFee &&
      nextWarningSec === prev.selectedPackage.overtimeWarningSeconds &&
      nextThresholdSec === prev.selectedPackage.overtimePaymentThresholdSeconds
    ) {
      return;
    }
    const updated: SessionPackageState = {
      ...prev.selectedPackage,
      filterEnabled: nextFilterEnabled,
      selectedAt: nextStarted,
      expiresAt: nextExpires,
      timerStoppedAt: nextStopped,
      overtimePaymentStatus: nextOvertimeStatus,
      overtimeOrderId: nextOvertimeOrderId,
      overtimeFee: nextOvertimeFee,
      overtimeWarningSeconds: nextWarningSec,
      overtimePaymentThresholdSeconds: nextThresholdSec,
    };
    saveActiveSession({
      sessionId: prev.sessionId,
      pendingPackageId: prev.pendingPackageId,
      selectedPackage: updated,
    });
    set({ selectedPackage: updated });
  },

  selectPackage: (packageId) => {
    const prev = get();
    const pkg = createSessionPackageState(packageId);
    const nextSessionId = prev.sessionId || generateUniqueSessionId();
    saveActiveSession({
      sessionId: nextSessionId,
      pendingPackageId: null,
      selectedPackage: pkg,
    });
    set({
      sessionId: nextSessionId,
      pendingPackageId: null,
      selectedPackage: pkg,
      ...(pkg.filterEnabled
        ? {}
        : {
          filter: 'normal',
          filterIntensity: 0,
          slotFilters: {},
        }),
    });
    return pkg;
  },

  unlockFilterEntitlement: () => {
    const prev = get();
    if (!prev.selectedPackage) return;
    const updated: SessionPackageState = {
      ...prev.selectedPackage,
      filterEnabled: true,
    };
    saveActiveSession({
      sessionId: prev.sessionId,
      pendingPackageId: prev.pendingPackageId,
      selectedPackage: updated,
    });
    set({ selectedPackage: updated });
  },

  clearSelectedPackage: () => {
    const prev = get();
    saveActiveSession({
      sessionId: prev.sessionId,
      pendingPackageId: null,
      selectedPackage: null,
    });
    set({ selectedPackage: null, pendingPackageId: null });
  },

  setPhase: (phase) => set({ phase }),
  setSessionToken: (sessionToken) => set({ sessionToken }),

  setPrintJob: (partial) =>
    set((state) => ({
      printJob: { ...state.printJob, ...partial, updatedAt: partial.updatedAt ?? Date.now() },
    })),

  setEmailJob: (partial) =>
    set((state) => ({
      emailJob: { ...state.emailJob, ...partial, updatedAt: partial.updatedAt ?? Date.now() },
    })),

  setLiveVideoJob: (partial) =>
    set((state) => ({
      liveVideoJob: {
        ...state.liveVideoJob,
        ...partial,
        updatedAt: partial.updatedAt ?? Date.now(),
      },
    })),

  setLivePhotoEnabled: (livePhotoEnabled) => set({ livePhotoEnabled }),

  setLivePhotoForSlot: (slotIndex, clip) => {
    const state = get();
    const prev = state.livePhotos[slotIndex];
    if (prev && prev !== clip) {
      // Only revoke object URLs that are not referenced by rawSessionRecording, retakes, or undo/redo snapshots
      const referenced = new Set<string>();
      collectUrlsFromRecording(state.rawSessionRecording, referenced);
      for (const r of Object.values(state.retakeLiveRecordings)) {
        collectUrlsFromRecording(r, referenced);
      }
      for (const snap of [...state.undoStack, ...state.redoStack]) {
        collectUrlsFromLiveMap(snap.livePhotos, referenced);
      }
      revokeLivePhotosMapUrls({ [slotIndex]: prev }, referenced);
    }
    set((s) => {
      const next = { ...s.livePhotos };
      if (clip) {
        next[slotIndex] = { ...clip, slotId: slotIndex };
      } else {
        delete next[slotIndex];
      }
      return { livePhotos: next };
    });
  },

  setRawSessionRecording: (recording) => {
    const state = get();
    const prev = state.rawSessionRecording;
    if (prev && prev !== recording) {
      const keep = new Set<string>();
      collectUrlsFromRecording(recording, keep);
      collectUrlsFromLiveMap(state.livePhotos, keep);
      for (const snap of [...state.undoStack, ...state.redoStack]) {
        collectUrlsFromLiveMap(snap.livePhotos, keep);
      }
      revokeFullSessionRecordingUrls(prev, keep);
    }
    set({ rawSessionRecording: recording });
  },

  setRetakeLiveRecording: (slotIndex, recording) => {
    const state = get();
    const prev = state.retakeLiveRecordings[slotIndex];
    if (prev && prev !== recording) {
      const keep = new Set<string>();
      collectUrlsFromRecording(state.rawSessionRecording, keep);
      collectUrlsFromRecording(recording, keep);
      collectUrlsFromLiveMap(state.livePhotos, keep);
      revokeFullSessionRecordingUrls(prev, keep);
    }
    set((s) => {
      const next = { ...s.retakeLiveRecordings };
      if (recording) next[slotIndex] = recording;
      else delete next[slotIndex];
      return { retakeLiveRecordings: next };
    });
  },

  markEmailSkipped: () =>
    set((state) => ({
      emailJob:
        state.emailJob.status === 'sent'
          ? state.emailJob
          : {
            ...state.emailJob,
            status: 'skipped',
            error: null,
            updatedAt: Date.now(),
          },
    })),

  selectFrame: (frameId) => {
    const prev = get();
    if (prev.exportObjectUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(prev.exportObjectUrl);
    }
    revokeFullSessionRecordingUrls(prev.rawSessionRecording);
    for (const r of Object.values(prev.retakeLiveRecordings)) {
      revokeFullSessionRecordingUrls(r);
    }
    revokeLivePhotosMapUrls(prev.livePhotos);
    for (const snap of [...prev.undoStack, ...prev.redoStack]) {
      revokeLivePhotosMapUrls(snap.livePhotos);
    }
    // Keep paid unlocked sessionId intact for the first frame selection before printing;
    // only mint a new sessionId if a prior print job was already dispatched.
    const keepPaidSessionId =
      Boolean(prev.selectedPackage?.paidSessionToken) &&
      prev.printJob.status === 'idle' &&
      !prev.sessionToken;
    const nextSessionId = keepPaidSessionId ? prev.sessionId : generateUniqueSessionId();
    if (prev.selectedPackage || prev.pendingPackageId) {
      saveActiveSession({
        sessionId: nextSessionId,
        pendingPackageId: prev.pendingPackageId,
        selectedPackage: prev.selectedPackage,
      });
    }
    set({
      sessionId: nextSessionId,
      sessionToken: null,
      selectedFrameId: frameId,
      phase: frameId ? 'frameSelected' : 'browsing',
      photos: {},
      livePhotos: {},
      rawSessionRecording: null,
      retakeLiveRecordings: {},
      crops: {},
      slotFilters: {},
      filter: 'normal',
      filterIntensity: 0,
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      slotAdjustments: {},
      activeSlot: 0,
      retakeSlot: null,
      stickers: [],
      texts: [],
      undoStack: [],
      redoStack: [],
      exportBlob: null,
      exportObjectUrl: null,
      exportError: null,
      printJob: { ...INITIAL_PRINT_JOB },
      emailJob: { ...INITIAL_EMAIL_JOB },
      liveVideoJob: { ...INITIAL_LIVE_VIDEO_JOB },
    });
  },

  switchCompatibleFrame: (frameId) => {
    const state = get();
    const current = getFrameById(state.selectedFrameId);
    const next = getFrameById(frameId);
    if (!current || !next) return false;
    if (current.slots.length !== next.slots.length) return false;
    if (current.id === next.id) return true;
    const snap = createSnapshot(state);
    // Preserve original captures, filters, adjustments, and photo order;
    // recalculate cover-crops for new slot ratios and adapt stickers safely within bounds
    set({
      selectedFrameId: frameId,
      crops: {},
      stickers: adaptStickersToNewFrame(
        state.stickers,
        current.width,
        current.height,
        next.width,
        next.height,
      ),
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
    return true;
  },

  switchFrameWithSlotChange: (frameId, strategy) => {
    const state = get();
    const current = getFrameById(state.selectedFrameId);
    const next = getFrameById(frameId);
    if (!current || !next) return false;
    const snap = createSnapshot(state);

    const nextPhotos: Record<number, CapturedPhoto> = {};
    const nextLivePhotos: Record<number, SlotLivePhoto> = {};
    const nextSlotFilters: Record<number, SlotFilterConfig> = {};
    const nextSlotAdjustments: Record<number, PhotoAdjustments> = {};
    const limit = strategy === 'keep-first' ? next.slots.length : Math.min(current.slots.length, next.slots.length);

    for (let i = 0; i < limit; i++) {
      if (state.photos[i]) nextPhotos[i] = state.photos[i];
      if (state.livePhotos[i]) nextLivePhotos[i] = { ...state.livePhotos[i], slotId: i };
      if (state.slotFilters[i]) nextSlotFilters[i] = { ...state.slotFilters[i] };
      if (state.slotAdjustments[i]) nextSlotAdjustments[i] = { ...state.slotAdjustments[i] };
    }

    set({
      selectedFrameId: frameId,
      photos: nextPhotos,
      livePhotos: nextLivePhotos,
      crops: {},
      slotFilters: nextSlotFilters,
      slotAdjustments: nextSlotAdjustments,
      stickers: adaptStickersToNewFrame(
        state.stickers,
        current.width,
        current.height,
        next.width,
        next.height,
      ),
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
    return true;
  },

  setTimerSeconds: (timerSeconds) => set({ timerSeconds }),
  setCaptureMode: (captureMode) => set({ captureMode }),

  setFilter: (filter) => {
    const state = get();
    if (state.selectedPackage?.filterEnabled === false) {
      set({ filter: 'normal', filterIntensity: 0, slotFilters: {} });
      return;
    }
    const snap = createSnapshot(state);
    const entry = getFilterById(filter);
    const nextIntensity = filter === 'normal' ? 0 : entry.defaultIntensity || 100;
    set({
      filter,
      filterIntensity: nextIntensity,
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  setFilterIntensity: (intensity) => {
    const state = get();
    if (state.selectedPackage?.filterEnabled === false) {
      set({ filter: 'normal', filterIntensity: 0 });
      return;
    }
    const clamped = Math.min(100, Math.max(0, Math.round(intensity)));
    set({ filterIntensity: clamped });
  },

  setSlotFilter: (slotIndex, partial) => {
    const state = get();
    if (state.selectedPackage?.filterEnabled === false) {
      set({ filter: 'normal', filterIntensity: 0, slotFilters: {} });
      return;
    }
    const snap = createSnapshot(state);
    const existing = state.slotFilters[slotIndex] ?? {
      filterId: state.filter,
      intensity: state.filterIntensity,
      seed: state.filterSeed + slotIndex * 9973,
    };
    const nextFilterId = partial.filterId ?? existing.filterId;
    const entry = getFilterById(nextFilterId);
    const nextIntensity =
      partial.intensity !== undefined
        ? Math.min(100, Math.max(0, Math.round(partial.intensity)))
        : partial.filterId !== undefined
          ? nextFilterId === 'normal'
            ? 0
            : entry.defaultIntensity || 100
          : existing.intensity;

    set({
      slotFilters: {
        ...state.slotFilters,
        [slotIndex]: {
          ...existing,
          ...partial,
          filterId: nextFilterId,
          intensity: nextIntensity,
        },
      },
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  applyFilterToAllSlots: (config) => {
    const state = get();
    if (state.selectedPackage?.filterEnabled === false) {
      set({ filter: 'normal', filterIntensity: 0, slotFilters: {} });
      return;
    }
    const snap = createSnapshot(state);
    const filterId = config?.filterId ?? state.filter;
    const entry = getFilterById(filterId);
    const intensity =
      config?.intensity !== undefined
        ? Math.min(100, Math.max(0, Math.round(config.intensity)))
        : config?.filterId !== undefined
          ? filterId === 'normal'
            ? 0
            : entry.defaultIntensity || 100
          : state.filterIntensity;

    const frame = getFrameById(state.selectedFrameId);
    const slotCount = frame?.slots.length ?? Math.max(4, Object.keys(state.photos).length);
    const nextSlotFilters: Record<number, SlotFilterConfig> = {};
    for (let i = 0; i < slotCount; i++) {
      const prev = state.slotFilters[i];
      nextSlotFilters[i] = {
        filterId,
        intensity,
        seed: prev?.seed ?? state.filterSeed + i * 9973,
        params: prev?.params,
      };
    }

    set({
      filter: filterId,
      filterIntensity: intensity,
      slotFilters: nextSlotFilters,
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  setAdjustments: (partial, recordHistory = false) => {
    const state = get();
    const next = clampAdjustments(partial, state.adjustments);
    const frame = getFrameById(state.selectedFrameId);
    const slotCount = frame?.slots.length ?? Math.max(4, Object.keys(state.photos).length);
    const nextSlotAdjustments: Record<number, PhotoAdjustments> = {};
    for (let i = 0; i < slotCount; i++) {
      nextSlotAdjustments[i] = { ...next };
    }
    set({
      adjustments: next,
      slotAdjustments: nextSlotAdjustments,
      undoStack: recordHistory
        ? [...state.undoStack.slice(-19), createSnapshot(state)]
        : state.undoStack,
      redoStack: recordHistory ? [] : state.redoStack,
    });
  },

  setSlotAdjustments: (slotIndex, partial, recordHistory = false) => {
    const state = get();
    const existing = state.slotAdjustments[slotIndex] ?? state.adjustments;
    const next = clampAdjustments(partial, existing);
    set({
      slotAdjustments: {
        ...state.slotAdjustments,
        [slotIndex]: next,
      },
      undoStack: recordHistory
        ? [...state.undoStack.slice(-19), createSnapshot(state)]
        : state.undoStack,
      redoStack: recordHistory ? [] : state.redoStack,
    });
  },

  applyAdjustmentsToAllSlots: (adj) => {
    const state = get();
    const snap = createSnapshot(state);
    const next = clampAdjustments(adj ?? state.adjustments, DEFAULT_ADJUSTMENTS);
    const frame = getFrameById(state.selectedFrameId);
    const slotCount = frame?.slots.length ?? Math.max(4, Object.keys(state.photos).length);
    const nextSlotAdjustments: Record<number, PhotoAdjustments> = {};
    for (let i = 0; i < slotCount; i++) {
      nextSlotAdjustments[i] = { ...next };
    }
    set({
      adjustments: next,
      slotAdjustments: nextSlotAdjustments,
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  resetAdjustments: (scope = 'all', slotIndex) => {
    const state = get();
    const snap = createSnapshot(state);
    if (scope === 'slot' && slotIndex !== undefined) {
      set({
        slotAdjustments: {
          ...state.slotAdjustments,
          [slotIndex]: { ...DEFAULT_ADJUSTMENTS },
        },
        undoStack: [...state.undoStack.slice(-19), snap],
        redoStack: [],
      });
      return;
    }
    const frame = getFrameById(state.selectedFrameId);
    const slotCount = frame?.slots.length ?? Math.max(4, Object.keys(state.photos).length);
    const cleared: Record<number, PhotoAdjustments> = {};
    for (let i = 0; i < slotCount; i++) {
      cleared[i] = { ...DEFAULT_ADJUSTMENTS };
    }
    set({
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      slotAdjustments: cleared,
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  pushHistorySnapshot: () => {
    const state = get();
    set({
      undoStack: [...state.undoStack.slice(-19), createSnapshot(state)],
      redoStack: [],
    });
  },

  setMirror: (mirror) => set({ mirror }),

  toggleSound: () => {
    const next = !get().soundEnabled;
    savePrefs({ soundEnabled: next, reducedMotion: get().reducedMotion });
    set({ soundEnabled: next });
  },

  toggleReducedMotion: () => {
    const next = !get().reducedMotion;
    savePrefs({ soundEnabled: get().soundEnabled, reducedMotion: next });
    set({ reducedMotion: next });
  },

  setCountdownValue: (countdownValue) => set({ countdownValue }),
  setActiveSlot: (activeSlot) => set({ activeSlot }),
  setRetakeSlot: (retakeSlot) => set({ retakeSlot }),
  setCameraError: (cameraError) => set({ cameraError }),

  recordCapture: (slotIndex, photo, status) => {
    const captureId = photo.id || `cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => {
      const existingIdx = state.captureHistory.findIndex((item) => item.captureId === captureId);
      if (existingIdx >= 0) {
        const nextHistory = [...state.captureHistory];
        nextHistory[existingIdx] = { ...nextHistory[existingIdx], status };
        return { captureHistory: nextHistory };
      }
      const nextItem: CaptureHistoryItem = {
        captureId,
        slotIndex,
        photo,
        status,
        sequence: state.captureHistory.length + 1,
        capturedAt: photo.capturedAt || Date.now(),
      };
      return { captureHistory: [...state.captureHistory, nextItem] };
    });
    return captureId;
  },

  updateCaptureStatus: (captureId, status) => {
    set((state) => ({
      captureHistory: state.captureHistory.map((item) =>
        item.captureId === captureId ? { ...item, status } : item,
      ),
    }));
  },

  setPhotoForSlot: (slotIndex, photo) => {
    set((state) => {
      const prevSlotPhoto = state.photos[slotIndex];
      let nextHistory = state.captureHistory;
      if (prevSlotPhoto && prevSlotPhoto.id !== photo.id) {
        const hadPrev = nextHistory.some((h) => h.captureId === prevSlotPhoto.id);
        if (hadPrev) {
          nextHistory = nextHistory.map((h) =>
            h.captureId === prevSlotPhoto.id ? { ...h, status: 'retaken' as const } : h,
          );
        } else {
          nextHistory = [
            ...nextHistory,
            {
              captureId: prevSlotPhoto.id,
              slotIndex,
              photo: prevSlotPhoto,
              status: 'retaken' as const,
              sequence: nextHistory.length + 1,
              capturedAt: prevSlotPhoto.capturedAt || Date.now(),
            },
          ];
        }
      }
      const hasNew = nextHistory.some((h) => h.captureId === photo.id);
      if (hasNew) {
        nextHistory = nextHistory.map((h) =>
          h.captureId === photo.id ? { ...h, slotIndex, status: 'accepted' as const } : h,
        );
      } else {
        nextHistory = [
          ...nextHistory,
          {
            captureId: photo.id,
            slotIndex,
            photo,
            status: 'accepted' as const,
            sequence: nextHistory.length + 1,
            capturedAt: photo.capturedAt || Date.now(),
          },
        ];
      }

      return {
        photos: { ...state.photos, [slotIndex]: photo },
        captureHistory: nextHistory,
        crops: { ...state.crops, [slotIndex]: { ...DEFAULT_CROP } },
        slotFilters: {
          ...state.slotFilters,
          [slotIndex]: {
            filterId: state.filter,
            intensity: state.filterIntensity,
            seed: state.filterSeed + slotIndex * 9973,
          },
        },
      };
    });
  },

  removePhotoForSlot: (slotIndex) => {
    set((state) => {
      const removedPhoto = state.photos[slotIndex];
      const nextPhotos = { ...state.photos };
      const nextLivePhotos = { ...state.livePhotos };
      const nextCrops = { ...state.crops };
      const nextSlotFilters = { ...state.slotFilters };
      delete nextPhotos[slotIndex];
      delete nextLivePhotos[slotIndex];
      delete nextCrops[slotIndex];
      delete nextSlotFilters[slotIndex];
      const nextHistory = removedPhoto
        ? state.captureHistory.map((h) =>
          h.captureId === removedPhoto.id ? { ...h, status: 'removed' as const } : h,
        )
        : state.captureHistory;
      return {
        photos: nextPhotos,
        captureHistory: nextHistory,
        livePhotos: nextLivePhotos,
        crops: nextCrops,
        slotFilters: nextSlotFilters,
      };
    });
  },

  swapPhotoSlots: (slotA, slotB) => {
    if (slotA === slotB) return;
    const state = get();
    const snap = createSnapshot(state);
    const nextPhotos = { ...state.photos };
    const nextLivePhotos = { ...state.livePhotos };
    const nextCrops = { ...state.crops };
    const nextSlotFilters = { ...state.slotFilters };

    const photoA = nextPhotos[slotA];
    const photoB = nextPhotos[slotB];
    if (photoB) nextPhotos[slotA] = photoB;
    else delete nextPhotos[slotA];
    if (photoA) nextPhotos[slotB] = photoA;
    else delete nextPhotos[slotB];

    const liveA = nextLivePhotos[slotA];
    const liveB = nextLivePhotos[slotB];
    if (liveB) nextLivePhotos[slotA] = { ...liveB, slotId: slotA };
    else delete nextLivePhotos[slotA];
    if (liveA) nextLivePhotos[slotB] = { ...liveA, slotId: slotB };
    else delete nextLivePhotos[slotB];

    const cropA = nextCrops[slotA] ?? { ...DEFAULT_CROP };
    const cropB = nextCrops[slotB] ?? { ...DEFAULT_CROP };
    nextCrops[slotA] = cropB;
    nextCrops[slotB] = cropA;

    const filterA = nextSlotFilters[slotA];
    const filterB = nextSlotFilters[slotB];
    if (filterB) nextSlotFilters[slotA] = filterB;
    else delete nextSlotFilters[slotA];
    if (filterA) nextSlotFilters[slotB] = filterA;
    else delete nextSlotFilters[slotB];

    const nextSlotAdjustments = { ...state.slotAdjustments };
    const adjA = nextSlotAdjustments[slotA];
    const adjB = nextSlotAdjustments[slotB];
    if (adjB) nextSlotAdjustments[slotA] = adjB;
    else delete nextSlotAdjustments[slotA];
    if (adjA) nextSlotAdjustments[slotB] = adjA;
    else delete nextSlotAdjustments[slotB];

    set({
      photos: nextPhotos,
      livePhotos: nextLivePhotos,
      crops: nextCrops,
      slotFilters: nextSlotFilters,
      slotAdjustments: nextSlotAdjustments,
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  updateCrop: (slotIndex, partial, recordHistory = false) => {
    const state = get();
    const current = state.crops[slotIndex] ?? { ...DEFAULT_CROP };
    const next: CropTransform = {
      zoom: Math.min(3, Math.max(1, partial.zoom ?? current.zoom)),
      panX: Math.min(1, Math.max(-1, partial.panX ?? current.panX)),
      panY: Math.min(1, Math.max(-1, partial.panY ?? current.panY)),
    };
    const nextUndo = recordHistory
      ? [...state.undoStack.slice(-19), createSnapshot(state)]
      : state.undoStack;

    set({
      crops: { ...state.crops, [slotIndex]: next },
      undoStack: nextUndo,
      redoStack: recordHistory ? [] : state.redoStack,
    });
  },

  resetCrop: (slotIndex) => {
    const state = get();
    const snap = createSnapshot(state);
    set({
      crops: { ...state.crops, [slotIndex]: { ...DEFAULT_CROP } },
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  addSticker: (sticker) => {
    const state = get();
    const snap = createSnapshot(state);
    const id = `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextSticker: StickerOverlay = {
      ...sticker,
      id,
      x: Math.min(1.1, Math.max(-0.1, sticker.x)),
      y: Math.min(1.1, Math.max(-0.1, sticker.y)),
      scale: Math.min(3.0, Math.max(0.2, sticker.scale || 1)),
      rotation: Math.min(180, Math.max(-180, sticker.rotation || 0)),
      opacity: Math.min(1.0, Math.max(0.1, sticker.opacity ?? 1)),
      flipped: Boolean(sticker.flipped),
    };
    set({
      stickers: [...state.stickers, nextSticker],
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
    return id;
  },

  updateSticker: (id, partial, recordHistory = false) => {
    const state = get();
    const nextUndo = recordHistory
      ? [...state.undoStack.slice(-19), createSnapshot(state)]
      : state.undoStack;
    set({
      stickers: state.stickers.map((s) => {
        if (s.id !== id) return s;
        return {
          ...s,
          ...partial,
          x: Math.min(1.1, Math.max(-0.1, partial.x ?? s.x)),
          y: Math.min(1.1, Math.max(-0.1, partial.y ?? s.y)),
          scale: Math.min(3.0, Math.max(0.2, partial.scale ?? s.scale)),
          rotation: Math.min(180, Math.max(-180, partial.rotation ?? s.rotation)),
          opacity: Math.min(1.0, Math.max(0.1, partial.opacity ?? s.opacity ?? 1)),
        };
      }),
      undoStack: nextUndo,
      redoStack: recordHistory ? [] : state.redoStack,
    });
  },

  duplicateSticker: (id) => {
    const state = get();
    const source = state.stickers.find((s) => s.id === id);
    if (!source) return null;
    const snap = createSnapshot(state);
    const nextId = `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const copy: StickerOverlay = {
      ...source,
      id: nextId,
      x: Math.min(1.05, source.x + 0.04),
      y: Math.min(1.05, source.y + 0.04),
    };
    set({
      stickers: [...state.stickers, copy],
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
    return nextId;
  },

  reorderSticker: (id, direction) => {
    const state = get();
    const idx = state.stickers.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const list = [...state.stickers];
    let targetIdx = idx;
    if (direction === 'up') targetIdx = Math.min(list.length - 1, idx + 1);
    else if (direction === 'down') targetIdx = Math.max(0, idx - 1);
    else if (direction === 'front') targetIdx = list.length - 1;
    else if (direction === 'back') targetIdx = 0;

    if (targetIdx === idx) return;
    const snap = createSnapshot(state);
    const [moved] = list.splice(idx, 1);
    list.splice(targetIdx, 0, moved);
    set({
      stickers: list,
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  removeSticker: (id) => {
    const state = get();
    const snap = createSnapshot(state);
    set({
      stickers: state.stickers.filter((s) => s.id !== id),
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  addText: (overlay) => {
    const state = get();
    const snap = createSnapshot(state);
    const id = `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set({
      texts: [...state.texts, { ...overlay, id }],
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  updateText: (id, partial) => {
    set((state) => ({
      texts: state.texts.map((t) => (t.id === id ? { ...t, ...partial } : t)),
    }));
  },

  removeText: (id) => {
    const state = get();
    const snap = createSnapshot(state);
    set({
      texts: state.texts.filter((t) => t.id !== id),
      undoStack: [...state.undoStack.slice(-19), snap],
      redoStack: [],
    });
  },

  undo: () => {
    const state = get();
    if (state.undoStack.length === 0) return;
    const previous = state.undoStack[state.undoStack.length - 1];
    const currentSnap = createSnapshot(state);
    set({
      ...previous,
      undoStack: state.undoStack.slice(0, -1),
      redoStack: [...state.redoStack.slice(-19), currentSnap],
    });
  },

  redo: () => {
    const state = get();
    if (state.redoStack.length === 0) return;
    const next = state.redoStack[state.redoStack.length - 1];
    const currentSnap = createSnapshot(state);
    set({
      ...next,
      redoStack: state.redoStack.slice(0, -1),
      undoStack: [...state.undoStack.slice(-19), currentSnap],
    });
  },

  toggleFavoriteFrame: (frameId) => {
    const current = get().favoriteFrameIds;
    const next = current.includes(frameId)
      ? current.filter((id) => id !== frameId)
      : [...current, frameId];
    saveFavorites(next);
    set({ favoriteFrameIds: next });
  },

  setExportResult: (blob, error = null) => {
    const prevUrl = get().exportObjectUrl;
    if (prevUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(prevUrl);
    }
    const nextUrl =
      blob && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
    set({
      exportBlob: blob,
      exportObjectUrl: nextUrl,
      exportError: error,
    });
  },

  clearPhotos: () => {
    const prev = get();
    revokeFullSessionRecordingUrls(prev.rawSessionRecording);
    for (const r of Object.values(prev.retakeLiveRecordings)) {
      revokeFullSessionRecordingUrls(r);
    }
    revokeLivePhotosMapUrls(prev.livePhotos);
    set((s) => ({
      photos: {},
      captureHistory: s.captureHistory.map((h) =>
        h.status === 'accepted' ? { ...h, status: 'removed' as const } : h,
      ),
      livePhotos: {},
      rawSessionRecording: null,
      retakeLiveRecordings: {},
      crops: {},
      slotFilters: {},
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      slotAdjustments: {},
      activeSlot: 0,
      retakeSlot: null,
      countdownValue: null,
      liveVideoJob: { ...INITIAL_LIVE_VIDEO_JOB },
    }));
  },

  resetSession: () => {
    const prev = get();
    if (prev.exportObjectUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(prev.exportObjectUrl);
    }
    revokeFullSessionRecordingUrls(prev.rawSessionRecording);
    for (const r of Object.values(prev.retakeLiveRecordings)) {
      revokeFullSessionRecordingUrls(r);
    }
    revokeLivePhotosMapUrls(prev.livePhotos);
    for (const snap of [...prev.undoStack, ...prev.redoStack]) {
      revokeLivePhotosMapUrls(snap.livePhotos);
    }
    clearPersistedActiveSession();
    set({
      sessionId: generateUniqueSessionId(),
      sessionToken: null,
      pendingPackageId: null,
      selectedPackage: null,
      phase: 'home',
      selectedFrameId: null,
      photos: {},
      captureHistory: [],
      livePhotos: {},
      rawSessionRecording: null,
      retakeLiveRecordings: {},
      crops: {},
      slotFilters: {},
      filter: 'normal',
      filterIntensity: 100,
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      slotAdjustments: {},
      activeSlot: 0,
      retakeSlot: null,
      countdownValue: null,
      stickers: [],
      texts: [],
      undoStack: [],
      redoStack: [],
      exportBlob: null,
      exportObjectUrl: null,
      exportError: null,
      cameraError: null,
      printJob: { ...INITIAL_PRINT_JOB },
      emailJob: { ...INITIAL_EMAIL_JOB },
      liveVideoJob: { ...INITIAL_LIVE_VIDEO_JOB },
    });
  },
}));

export function areAllSlotsFilled(
  frameId: string | null,
  photos: Record<number, CapturedPhoto>,
): boolean {
  const frame = getFrameById(frameId);
  if (!frame) return false;
  for (let i = 0; i < frame.slots.length; i++) {
    if (!photos[i]) return false;
  }
  return true;
}

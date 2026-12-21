import type { BoothGallerySummary, BoothRemoteSession } from './types';
export type { BoothGallerySummary };
import type { OriginalSessionPhotoPayload, PreviewThumbnailResult } from './previewThumbs';

export function generateUniqueSessionId(): string {
  const ts = Date.now().toString(36);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
      : Math.random().toString(36).slice(2, 12);
  return `bp-${ts}-${rand}`;
}

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254 || /[\r\n,;<>]/.test(trimmed)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

function buildAuthHeaders(sessionToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (sessionToken) {
    headers['X-Booth-Session-Token'] = sessionToken;
  }
  return headers;
}

export interface SubmitPrintPayload {
  sessionId: string;
  sessionToken?: string | null;
  paymentOrderId?: string | null;
  paidSessionToken?: string | null;
  frameName: string;
  digitalPng: string;
  printSheet4RPng: string;
  framedPreview?: PreviewThumbnailResult | null;
}

export interface SubmitPrintResponse {
  deduplicated: boolean;
  sessionToken?: string;
  session: BoothRemoteSession;
}

export async function submitSilentPrintJob(
  payload: SubmitPrintPayload,
): Promise<SubmitPrintResponse> {
  const headers = buildAuthHeaders(payload.sessionToken);
  if (payload.paymentOrderId) {
    headers['X-Payment-Order-Id'] = payload.paymentOrderId;
  }
  if (payload.paidSessionToken) {
    headers['X-Payment-Session-Token'] = payload.paidSessionToken;
  }
  const res = await fetch('/api/booth/print', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId: payload.sessionId,
      paymentOrderId: payload.paymentOrderId ?? null,
      paidSessionToken: payload.paidSessionToken ?? null,
      frameName: payload.frameName,
      digitalPng: payload.digitalPng,
      printSheet4RPng: payload.printSheet4RPng,
      framedPreview: payload.framedPreview ?? null,
      originalsFollow: true,
      idempotencyKey: payload.sessionId,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<SubmitPrintResponse> & {
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Print service returned HTTP ${res.status}.`);
  }
  return {
    deduplicated: Boolean(data.deduplicated),
    sessionToken: data.sessionToken,
    session: data.session,
  };
}

/**
 * Uploads the untouched captures one by one after the sheet was accepted, so many retakes
 * can never delay or block printing. A photo that keeps failing is skipped.
 */
export async function uploadSessionOriginals(
  sessionId: string,
  sessionToken: string | null | undefined,
  originals: OriginalSessionPhotoPayload[],
): Promise<{ failed: number }> {
  const post = async (body: unknown): Promise<boolean> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
      try {
        const res = await fetch(`/api/booth/session/${encodeURIComponent(sessionId)}/originals`, {
          method: 'POST',
          headers: buildAuthHeaders(sessionToken),
          body: JSON.stringify(body),
        });
        if (res.ok) return true;
        if (res.status < 500 && res.status !== 408 && res.status !== 429) return false;
      } catch {
        // Connection dropped: try again.
      }
    }
    return false;
  };

  let failed = 0;
  for (const photo of originals) {
    if (!(await post({ index: photo.index, photo }))) failed += 1;
  }
  await post({ done: true });
  return { failed };
}

export async function fetchBoothSessionStatus(
  sessionId: string,
  sessionToken?: string | null,
): Promise<{ session: BoothRemoteSession }> {
  const headers: Record<string, string> = {};
  if (sessionToken) {
    headers['X-Booth-Session-Token'] = sessionToken;
  }
  const res = await fetch(`/api/booth/session/${encodeURIComponent(sessionId)}`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as {
    session?: BoothRemoteSession;
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Gagal memeriksa status sesi (${res.status}).`);
  }
  return { session: data.session };
}

export async function retryBoothGalleryPreparation(
  sessionId: string,
  sessionToken?: string | null,
): Promise<{ session: BoothRemoteSession }> {
  const res = await fetch(
    `/api/booth/session/${encodeURIComponent(sessionId)}/gallery/retry`,
    {
      method: 'POST',
      headers: buildAuthHeaders(sessionToken),
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    session?: BoothRemoteSession;
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Gagal menyiapkan galeri (${res.status}).`);
  }
  return { session: data.session };
}

export async function pollBoothSession(
  sessionId: string,
  sessionToken?: string | null,
): Promise<BoothRemoteSession | null> {
  const headers: Record<string, string> = {};
  if (sessionToken) {
    headers['X-Booth-Session-Token'] = sessionToken;
  }
  const res = await fetch(`/api/booth/session/${encodeURIComponent(sessionId)}`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });
  if (res.status === 404 || res.status === 401) return null;
  const data = (await res.json().catch(() => ({}))) as {
    session?: BoothRemoteSession;
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Session status check failed (${res.status}).`);
  }
  return data.session;
}

export async function sendDigitalPhotoEmail(params: {
  sessionId: string;
  sessionToken?: string | null;
  email: string;
}): Promise<{ deduplicated: boolean; session: BoothRemoteSession }> {
  const res = await fetch('/api/booth/email', {
    method: 'POST',
    headers: buildAuthHeaders(params.sessionToken),
    body: JSON.stringify({
      sessionId: params.sessionId,
      email: params.email.trim(),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    deduplicated?: boolean;
    session?: BoothRemoteSession;
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Email service returned HTTP ${res.status}.`);
  }
  return {
    deduplicated: Boolean(data.deduplicated),
    session: data.session,
  };
}

export async function retryPrintAsOperator(params: {
  sessionId: string;
  operatorPin: string;
}): Promise<BoothRemoteSession> {
  const res = await fetch('/api/booth/print/retry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    session?: BoothRemoteSession;
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Operator retry rejected (${res.status}).`);
  }
  return data.session;
}

export interface SlotVideoWindowPayload {
  slotId: number;
  startTimeMs: number;
  endTimeMs: number;
  retakeVideoBase64?: string | null;
  retakeMimeType?: string | null;
}

export interface UploadRawSessionVideoPayload {
  sessionId: string;
  sessionToken?: string | null;
  videoBase64: string;
  videoMimeType: string;
  mirrored: boolean;
  durationMs: number;
  cameraWidth: number;
  cameraHeight: number;
  cameraFps: number;
  slotWindows: SlotVideoWindowPayload[];
}

export interface UploadRawSessionVideoResponse {
  session: BoothRemoteSession;
  ffmpegAvailable: boolean;
  sourceFps?: number;
  slotFrames: Record<number, string[]>;
  slotFrameFps?: Record<number, number>;
  slotAlreadyMirrored?: Record<number, boolean>;
}

export async function uploadSessionRawVideo(
  payload: UploadRawSessionVideoPayload,
): Promise<UploadRawSessionVideoResponse> {
  const res = await fetch(
    `/api/booth/session/${encodeURIComponent(payload.sessionId)}/raw-video`,
    {
      method: 'POST',
      headers: buildAuthHeaders(payload.sessionToken),
      body: JSON.stringify({
        videoBase64: payload.videoBase64,
        videoMimeType: payload.videoMimeType,
        mirrored: payload.mirrored,
        durationMs: payload.durationMs,
        cameraWidth: payload.cameraWidth,
        cameraHeight: payload.cameraHeight,
        cameraFps: payload.cameraFps,
        slotWindows: payload.slotWindows,
      }),
    },
  );
  const data = (await res.json().catch(() => ({}))) as Partial<UploadRawSessionVideoResponse> & {
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Raw video upload returned HTTP ${res.status}.`);
  }
  return {
    session: data.session,
    ffmpegAvailable: Boolean(data.ffmpegAvailable),
    sourceFps: data.sourceFps,
    slotFrames: data.slotFrames ?? {},
    slotFrameFps: data.slotFrameFps ?? {},
    slotAlreadyMirrored: data.slotAlreadyMirrored ?? {},
  };
}

export async function fetchSessionSlotFrameBlob(
  sessionId: string,
  slotId: number,
  filename: string,
  sessionToken?: string | null,
): Promise<Blob | null> {
  const headers: Record<string, string> = {};
  if (sessionToken) {
    headers['X-Booth-Session-Token'] = sessionToken;
  }
  const res = await fetch(
    `/api/booth/session/${encodeURIComponent(sessionId)}/slot-frame/${slotId}/${encodeURIComponent(filename)}`,
    {
      method: 'GET',
      headers,
      cache: 'no-store',
    },
  );
  if (!res.ok) return null;
  return res.blob();
}

export async function uploadSessionFramedFrames(payload: {
  sessionId: string;
  sessionToken?: string | null;
  framesBase64: string[];
  fps: number;
  width: number;
  height: number;
}): Promise<{ session: BoothRemoteSession }> {
  const res = await fetch(
    `/api/booth/session/${encodeURIComponent(payload.sessionId)}/framed-frames`,
    {
      method: 'POST',
      headers: buildAuthHeaders(payload.sessionToken),
      body: JSON.stringify({
        framesBase64: payload.framesBase64,
        fps: payload.fps,
        width: payload.width,
        height: payload.height,
      }),
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    session?: BoothRemoteSession;
    error?: string;
  };
  if (!res.ok || !data.session) {
    throw new Error(data.error || `Framed MP4 encoding returned HTTP ${res.status}.`);
  }
  return { session: data.session };
}

export async function notifySessionClosed(
  sessionId: string,
  sessionToken?: string | null,
): Promise<void> {
  try {
    const headers: Record<string, string> = {};
    if (sessionToken) {
      headers['X-Booth-Session-Token'] = sessionToken;
    }
    await fetch(`/api/booth/session/${encodeURIComponent(sessionId)}/close`, {
      method: 'POST',
      headers,
    });
  } catch {
    // Non-blocking best-effort notification
  }
}

/**
 * The booth's photo camera, driven over USB straight from Chrome/Edge (WebUSB), so the booth works
 * on the hosted site without a local server.
 *
 * Windows needs each camera's driver replaced once with WinUSB (Zadig). The permission is granted
 * once per browser from Admin → Kamera and survives restarts.
 */
import { getCameraModel, type CameraModel } from './cameraSettings';
import { CanonSession } from './canonSession';
import { SonySession } from './sonySession';
import { sleep, type CameraSession, type UsbApi, type UsbCamera } from './ptpUsb';

interface CameraInfo {
  name: string;
  vendorId: number;
  defaultShutterLeadMs: number;
  createSession: (device: UsbCamera) => CameraSession;
}

export const CAMERAS: Record<CameraModel, CameraInfo> = {
  canon: {
    name: 'Canon EOS M10',
    vendorId: 0x04a9,
    defaultShutterLeadMs: 1500,
    createSession: (device) => new CanonSession(device),
  },
  sony: {
    name: 'Sony a6000',
    vendorId: 0x054c,
    defaultShutterLeadMs: 900,
    createSession: (device) => new SonySession(device),
  },
};

const KEEP_AWAKE_MS = 15000;
/** How long the live view may deliver nothing before the camera counts as gone. */
const PREVIEW_LOST_MS = 20000;
/** A live view without pictures for this long needs a fresh session. */
const PREVIEW_STALL_MS = 4000;

function usbApi(): UsbApi | null {
  if (typeof navigator === 'undefined') return null;
  return (navigator as unknown as { usb?: UsbApi }).usb ?? null;
}

let session: CameraSession | null = null;
let queue: Promise<unknown> = Promise.resolve();
let keepAwakeTimer: ReturnType<typeof setInterval> | null = null;

/** The camera handles one exchange at a time, so every use of the session waits for the previous. */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

function forgetSession() {
  session = null;
  if (keepAwakeTimer !== null) clearInterval(keepAwakeTimer);
  keepAwakeTimer = null;
}

async function dropSession() {
  const current = session;
  forgetSession();
  await current?.ptp.disconnect().catch(() => {});
}

async function ensureSession(): Promise<CameraSession> {
  const { name, vendorId, createSession } = CAMERAS[getCameraModel()];
  if (session?.ptp.device.opened) {
    if (session.ptp.device.vendorId === vendorId) return session;
    const other = session; // the operator switched cameras
    forgetSession();
    await other.close().catch(() => {});
  }
  const device = await findGrantedCamera();
  if (!device) throw new Error(`${name} belum dihubungkan ke browser ini.`);
  const next = createSession(device);
  session = next;
  try {
    await next.open();
  } catch (err) {
    await dropSession();
    throw err;
  }
  keepAwakeTimer = setInterval(() => {
    void enqueue(async () => {
      if (session === next) await next.keepAwake().catch(dropSession);
    });
  }, KEEP_AWAKE_MS);
  return next;
}

export function isWebUsbSupported(): boolean {
  return usbApi() !== null;
}

/** The chosen camera, if it is connected and this browser may already use it. */
export async function findGrantedCamera(): Promise<UsbCamera | null> {
  const { vendorId } = CAMERAS[getCameraModel()];
  try {
    const devices = (await usbApi()?.getDevices()) ?? [];
    return devices.find((d) => d.vendorId === vendorId) ?? null;
  } catch {
    return null;
  }
}

/** Opens the browser's device picker for the chosen camera. Must run from a click. */
export async function requestCamera(): Promise<UsbCamera> {
  const usb = usbApi();
  if (!usb) throw new Error('Browser ini tidak mendukung USB. Pakai Google Chrome di laptop.');
  return usb.requestDevice({ filters: [{ vendorId: CAMERAS[getCameraModel()].vendorId }] });
}

/** How much earlier the chosen camera must be asked for its flash to fire on time. */
export function getShutterLeadMs(): number {
  return session?.shutterLeadMs ?? CAMERAS[getCameraModel()].defaultShutterLeadMs;
}

/** Opens the camera session ahead of the first shot, which takes about three seconds. */
export function warmUpCamera(): Promise<void> {
  return enqueue(async () => {
    await ensureSession();
  });
}

export function shootCamera(): Promise<Blob> {
  return enqueue(async () => {
    const current = await ensureSession();
    try {
      return await current.shoot();
    } catch (err) {
      await dropSession(); // start the next shot from a clean session
      throw err;
    }
  });
}

const activePreviews = new Set<() => void>();

/**
 * Sends live view pictures to `onFrame` until the returned function is called. Photos take their
 * turn in between, so the picture stands still while one is taken. Rides out short failures, such
 * as a replugged cable, and calls `onLost` once when the camera stays silent.
 */
export function streamCameraFrames(
  onFrame: (jpeg: Blob) => Promise<void>,
  onLost: (error: Error) => void,
): () => void {
  let running = true;
  const stop = () => {
    running = false;
    activePreviews.delete(stop);
  };
  activePreviews.add(stop);

  const loop = async () => {
    let failingSince: number | null = null;
    let stalledSince: number | null = null;
    let lastError = new Error('Kamera tidak mengirim gambar live view.');
    while (running) {
      let pause = 20;
      try {
        const jpeg = await enqueue(async () => {
          if (!running) return null;
          const current = await ensureSession();
          if (!current.previewFrame)
            throw new Error('Kamera ini tidak mengirim preview lewat USB.');
          try {
            const picture = await current.previewFrame();
            if (picture) {
              stalledSince = null;
            } else {
              stalledSince ??= Date.now();
              if (Date.now() - stalledSince > PREVIEW_STALL_MS) {
                stalledSince = null;
                forgetSession();
                await current.close().catch(() => {});
              }
            }
            return picture;
          } catch (err) {
            await dropSession();
            throw err;
          }
        });
        if (!running) return;
        if (jpeg) {
          await onFrame(jpeg);
          failingSince = null;
          continue;
        }
      } catch (err) {
        if (err instanceof Error) lastError = err;
        pause = 1000;
      }
      failingSince ??= Date.now();
      if (running && Date.now() - failingSince > PREVIEW_LOST_MS) {
        stop();
        onLost(lastError);
        return;
      }
      await sleep(pause);
    }
  };
  void loop();
  return stop;
}

/** Gives the camera back, e.g. so another tab can use it. */
export function releaseCamera(): Promise<void> {
  return enqueue(async () => {
    const current = session;
    forgetSession();
    await current?.close().catch(() => {});
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    activePreviews.forEach((stop) => stop());
    if (session) void releaseCamera();
  });
}

/**
 * Fires a Canon EOS M camera over USB straight from Chrome/Edge (WebUSB), so the booth works on the
 * hosted site without a local server. Speaks PTP with the start-up order gphoto2 uses for the M10.
 *
 * Windows needs the camera's driver replaced once with WinUSB (Zadig). The permission is granted
 * once per browser from Admin → Kamera and survives restarts.
 */
interface UsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: string;
}
export interface UsbCamera {
  vendorId: number;
  productName?: string;
  opened: boolean;
  configuration: {
    interfaces: {
      interfaceNumber: number;
      alternates: { interfaceClass: number; endpoints: UsbEndpoint[] }[];
    }[];
  } | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(value: number): Promise<void>;
  claimInterface(value: number): Promise<void>;
  clearHalt(direction: 'in' | 'out', endpoint: number): Promise<void>;
  transferIn(endpoint: number, length: number): Promise<{ status?: string; data?: DataView }>;
  transferOut(endpoint: number, data: ArrayBuffer): Promise<unknown>;
}
interface UsbApi {
  getDevices(): Promise<UsbCamera[]>;
  requestDevice(options: { filters: { vendorId: number }[] }): Promise<UsbCamera>;
}

const CANON_VENDOR_ID = 0x04a9;
const PTP_INTERFACE_CLASS = 6;
const MAX_TRANSFER = 1 << 20;
const MAX_LEFTOVERS = 16;
const USB_TIMEOUT_MS = 8000;
const CLOSE_TIMEOUT_MS = 2000;
/** Live view reports events nonstop, so emptying the list must end even when it never is empty. */
const DRAIN_LIMIT_MS = 600;
const SHOT_TIMEOUT_MS = 9000;
const KEEP_AWAKE_MS = 15000;
/** How long the live view may deliver nothing before the camera counts as gone. */
const PREVIEW_LOST_MS = 20000;
/** A live view without pictures for this long needs a fresh session. */
const PREVIEW_STALL_MS = 4000;

const CONTAINER = { command: 1, data: 2, response: 3 } as const;
const RC = {
  ok: 0x2001,
  busy: 0x2019,
  sessionAlreadyOpen: 0x201e,
  notReady: 0xa102,
} as const;
const OP = {
  getDeviceInfo: 0x1001,
  openSession: 0x1002,
  closeSession: 0x1003,
  getStorageIds: 0x9101,
  getStorageInfo: 0x9102,
  getPartialObject: 0x9107,
  getDeviceInfoEx: 0x9108,
  setPropValue: 0x9110,
  setRemoteMode: 0x9114,
  setEventMode: 0x9115,
  getEvents: 0x9116,
  transferComplete: 0x9117,
  pcCapacity: 0x911a,
  keepDeviceOn: 0x911d,
  requestPropValue: 0x9127,
  shutterPress: 0x9128,
  shutterRelease: 0x9129,
  setOlcGroups: 0x913d,
  getViewfinder: 0x9153,
} as const;
const EVENT = {
  objectAdded: 0xc181,
  objectTransfer: 0xc186,
  propChanged: 0xc189,
  shutterState: 0xc1a5,
} as const;
/** Where the camera sends its picture: 8 puts an EOS M into shooting mode, 0 releases it. */
const PROP_OUTPUT = 0xd1b0;
/** Live view on (1) or off (0). */
const PROP_LIVE_VIEW = 0xd1b1;
/** Viewfinder blocks that hold a JPEG; the others describe focus and exposure. */
const VIEWFINDER_JPEG_TYPES = [1, 11];
const EOS_M_REMOTE_MODE = 0x15;
const SHUTTER_FULL = 3;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const hex = (n: number) => `0x${n.toString(16)}`;

/** USB calls can hang forever on a confused camera; nothing may wait for them without a limit. */
function withTimeout<T>(call: Promise<T>, ms = USB_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Kamera tidak merespons.')), ms);
  });
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer));
}

function usbApi(): UsbApi | null {
  if (typeof navigator === 'undefined') return null;
  return (navigator as unknown as { usb?: UsbApi }).usb ?? null;
}

interface CameraEvent {
  type: number;
  body: DataView;
}

class CanonSession {
  private endpointIn = 0;
  private endpointOut = 0;
  private transactionId = 0;
  private output: number | null = null;
  private liveView: number | null = null;

  constructor(readonly device: UsbCamera) {}

  async open() {
    const { device } = this;
    if (device.opened) await withTimeout(device.close(), CLOSE_TIMEOUT_MS);
    await withTimeout(device.open());
    if (!device.configuration) await withTimeout(device.selectConfiguration(1));
    const iface = device.configuration?.interfaces.find(
      (i) => i.alternates[0]?.interfaceClass === PTP_INTERFACE_CLASS,
    );
    const bulk = iface?.alternates[0].endpoints.filter((e) => e.type === 'bulk');
    const input = bulk?.find((e) => e.direction === 'in');
    const output = bulk?.find((e) => e.direction === 'out');
    if (!iface || !input || !output) throw new Error('Perangkat USB ini bukan kamera PTP.');
    await withTimeout(device.claimInterface(iface.interfaceNumber)).catch(() => {
      throw new Error('Kamera sedang dipakai tab atau aplikasi lain. Tutup dulu, lalu coba lagi.');
    });
    this.endpointIn = input.endpointNumber;
    this.endpointOut = output.endpointNumber;
    await withTimeout(device.clearHalt('in', this.endpointIn)).catch(() => {});
    await withTimeout(device.clearHalt('out', this.endpointOut)).catch(() => {});

    const { code } = await this.send(OP.openSession, [1]);
    if (code !== RC.ok && code !== RC.sessionAlreadyOpen) {
      throw new Error(`Sesi kamera ditolak (${hex(code)}).`);
    }
    await this.enterShootingMode();
  }

  private async read(length: number): Promise<Uint8Array> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await withTimeout(this.device.transferIn(this.endpointIn, length));
      if (result.status !== 'ok') throw new Error(`Transfer USB gagal (${result.status}).`);
      const { data } = result;
      if (data?.byteLength) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    throw new Error('Kamera mengirim data kosong.');
  }

  private container(type: number, code: number, id: number, payload: Uint8Array): ArrayBuffer {
    const buffer = new ArrayBuffer(12 + payload.length);
    const view = new DataView(buffer);
    view.setUint32(0, buffer.byteLength, true);
    view.setUint16(4, type, true);
    view.setUint16(6, code, true);
    view.setUint32(8, id, true);
    new Uint8Array(buffer).set(payload, 12);
    return buffer;
  }

  private write(data: ArrayBuffer) {
    return withTimeout(this.device.transferOut(this.endpointOut, data));
  }

  private async send(op: number, params: number[] = [], dataOut?: number[]) {
    const id = op === OP.openSession ? 0 : ++this.transactionId;
    const words = (values: number[]) => new Uint8Array(new Uint32Array(values).buffer);
    await this.write(this.container(CONTAINER.command, op, id, words(params)));
    if (dataOut) {
      await this.write(this.container(CONTAINER.data, op, id, words(dataOut)));
    }
    let data = new Uint8Array(0);
    let skipped = 0;
    for (;;) {
      const first = await this.read(MAX_TRANSFER);
      if (first.length < 12) continue;
      const view = new DataView(first.buffer, first.byteOffset, first.byteLength);
      const length = view.getUint32(0, true);
      const type = view.getUint16(4, true);
      const code = view.getUint16(6, true);
      // Skip what an earlier page left in the pipe when it closed in the middle of a transfer.
      const known = type === CONTAINER.response || type === CONTAINER.data;
      const ours = view.getUint32(8, true) === id || code === RC.sessionAlreadyOpen;
      if (!known || !ours) {
        if (++skipped > MAX_LEFTOVERS) throw new Error('Balasan kamera tidak dikenal.');
        continue;
      }
      if (type === CONTAINER.response) return { code, data };
      const whole = new Uint8Array(Math.max(length, first.length));
      whole.set(first);
      for (let got = first.length; got < length;) {
        const want = Math.min(MAX_TRANSFER, Math.ceil((length - got) / 512) * 512);
        const part = await this.read(want);
        whole.set(part.subarray(0, length - got), got);
        got += part.length;
      }
      data = whole.slice(12, length);
    }
  }

  private async expectOk(op: number, params: number[] = [], dataOut?: number[]) {
    const result = await this.send(op, params, dataOut);
    if (result.code !== RC.ok) {
      throw new Error(`Perintah kamera ${hex(op)} ditolak (${hex(result.code)}).`);
    }
    return result.data;
  }

  private async pollEvents(): Promise<CameraEvent[]> {
    const data = await this.expectOk(OP.getEvents);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const events: CameraEvent[] = [];
    for (let offset = 0; offset + 8 <= data.length;) {
      const size = view.getUint32(offset, true);
      const type = view.getUint32(offset + 4, true);
      if (size < 8 || type === 0) break;
      const body = new DataView(data.buffer, data.byteOffset + offset + 8, size - 8);
      if (type === EVENT.propChanged && body.byteLength >= 8) {
        const prop = body.getUint32(0, true);
        if (prop === PROP_OUTPUT) this.output = body.getUint32(4, true);
        if (prop === PROP_LIVE_VIEW) this.liveView = body.getUint16(4, true);
      }
      events.push({ type, body });
      offset += size;
    }
    return events;
  }

  private async drainEvents() {
    const end = Date.now() + DRAIN_LIMIT_MS;
    while ((await this.pollEvents()).length > 0 && Date.now() < end);
  }

  private setOutput(value: number) {
    return this.expectOk(OP.setPropValue, [], [12, PROP_OUTPUT, value]);
  }

  private async enterShootingMode() {
    await this.expectOk(OP.setRemoteMode, [EOS_M_REMOTE_MODE]);
    await this.expectOk(OP.setEventMode, [1]);
    await this.send(OP.setOlcGroups, [0x1fff]);
    await this.drainEvents();
    for (const prop of [0xd115, 0xd1d0, 0xd1d1, 0xd1af]) {
      await this.send(OP.requestPropValue, [prop]);
    }
    await this.send(OP.getDeviceInfoEx);
    for (let i = 0; i < 10 && this.output === null; i++) {
      await sleep(50);
      await this.drainEvents();
    }
    await this.send(OP.pcCapacity, [0x0fffffff, 0x1000, 1]);
    await this.send(OP.getDeviceInfo);
    const storages = (await this.send(OP.getStorageIds)).data;
    if (storages.length >= 8) {
      const first = new DataView(storages.buffer, storages.byteOffset).getUint32(4, true);
      await this.send(OP.getStorageInfo, [first]);
    }
    await this.drainEvents();
    await this.expectOk(OP.setEventMode, [2]);
    // A session that was not closed cleanly leaves 8 set, and setting it twice is refused.
    if (this.output === 8) {
      await this.setOutput(0).catch(() => {});
      await sleep(500);
      await this.drainEvents();
    }
    await this.setOutput(8);
    await sleep(1500);
    await this.drainEvents();
    await this.keepAwake();
  }

  private async leaveShootingMode() {
    await this.setOutput(0).catch(() => {});
    await this.drainEvents();
    await this.send(OP.setRemoteMode, [0]);
    await this.send(OP.setRemoteMode, [1]);
    await this.send(OP.setEventMode, [0]);
    this.output = null;
  }

  async keepAwake() {
    await this.send(OP.keepDeviceOn);
    await this.drainEvents();
  }

  /** One live view picture, or null when the camera has none ready yet. */
  async previewFrame(): Promise<Blob | null> {
    await this.pollEvents();
    if (this.liveView !== 1) {
      await this.send(OP.setPropValue, [], [12, PROP_LIVE_VIEW, 1]);
      this.liveView = 1;
    }
    const { code, data } = await this.send(OP.getViewfinder, [0x00200000, 0, 0]);
    if (code === RC.busy || code === RC.notReady) return null;
    if (code !== RC.ok) throw new Error(`Live view ditolak kamera (${hex(code)}).`);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let offset = 0; offset + 8 <= data.length;) {
      const size = view.getUint32(offset, true);
      if (size < 8 || offset + size > data.length) break;
      if (VIEWFINDER_JPEG_TYPES.includes(view.getUint32(offset + 4, true))) {
        return new Blob([data.slice(offset + 8, offset + size)], {
          type: 'image/jpeg',
        });
      }
      offset += size;
    }
    return null;
  }

  private async pressShutter() {
    const press = async () => (await this.send(OP.shutterPress, [SHUTTER_FULL, 0])).code;
    let code = await press();
    for (let i = 0; i < 10 && code === RC.busy; i++) {
      await sleep(300);
      await this.drainEvents();
      code = await press();
    }
    if (code === RC.busy) {
      await this.leaveShootingMode();
      await sleep(500);
      await this.enterShootingMode();
      code = await press();
    }
    if (code !== RC.ok) throw new Error(`Shutter ditolak kamera (${hex(code)}).`);
  }

  async shoot(): Promise<Blob> {
    await this.pollEvents(); // one read clears old events; draining would delay the flash
    await this.pressShutter();
    const start = Date.now();
    let photo: CameraEvent | undefined;
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await this.send(OP.shutterRelease, [SHUTTER_FULL]);
    };
    try {
      while (!photo && Date.now() - start < SHOT_TIMEOUT_MS) {
        const events = await this.pollEvents();
        photo = events.find((e) => e.type === EVENT.objectAdded || e.type === EVENT.objectTransfer);
        const reported = events.some((e) => e.type === EVENT.shutterState);
        if (photo || reported || Date.now() - start > 2000) await release();
        if (!photo) await sleep(30);
      }
    } finally {
      await release();
    }
    if (!photo) throw new Error('Kamera tidak mengambil foto. Pakai fokus manual (MF).');

    const objectId = photo.body.getUint32(0, true);
    const size = photo.body.getUint32(photo.type === EVENT.objectAdded ? 20 : 12, true);
    const parts: Uint8Array[] = [];
    for (let offset = 0; offset < size;) {
      const part = await this.expectOk(OP.getPartialObject, [
        objectId,
        offset,
        Math.min(MAX_TRANSFER, size - offset),
      ]);
      if (part.length === 0) throw new Error('Unduhan foto terputus.');
      parts.push(part);
      offset += part.length;
    }
    await this.send(OP.transferComplete, [objectId]);
    return new Blob(parts, { type: 'image/jpeg' });
  }

  async close() {
    try {
      await this.leaveShootingMode();
      await this.send(OP.closeSession);
    } finally {
      await withTimeout(this.device.close(), CLOSE_TIMEOUT_MS);
    }
  }
}

let session: CanonSession | null = null;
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
  if (current) await withTimeout(current.device.close(), CLOSE_TIMEOUT_MS).catch(() => {});
}

async function ensureSession(): Promise<CanonSession> {
  if (session?.device.opened) return session;
  const device = await findGrantedCanon();
  if (!device) throw new Error('Canon belum dihubungkan ke browser ini.');
  const next = new CanonSession(device);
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

/** The connected Canon this browser may already use, without asking. */
export async function findGrantedCanon(): Promise<UsbCamera | null> {
  try {
    const devices = (await usbApi()?.getDevices()) ?? [];
    return devices.find((d) => d.vendorId === CANON_VENDOR_ID) ?? null;
  } catch {
    return null;
  }
}

/** Opens the browser's device picker. Must run from a click. */
export async function requestCanon(): Promise<UsbCamera> {
  const usb = usbApi();
  if (!usb) throw new Error('Browser ini tidak mendukung USB. Pakai Google Chrome di laptop.');
  return usb.requestDevice({ filters: [{ vendorId: CANON_VENDOR_ID }] });
}

/** Opens the camera session ahead of the first shot, which takes about three seconds. */
export function warmUpCanon(): Promise<void> {
  return enqueue(async () => {
    await ensureSession();
  });
}

export function shootCanon(): Promise<Blob> {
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
export function streamCanonFrames(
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
export function releaseCanon(): Promise<void> {
  return enqueue(async () => {
    const current = session;
    forgetSession();
    await current?.close().catch(() => {});
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    activePreviews.forEach((stop) => stop());
    if (session) void releaseCanon();
  });
}

/** PTP over WebUSB: the transport every supported camera shares. */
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
export interface UsbApi {
  getDevices(): Promise<UsbCamera[]>;
  requestDevice(options: { filters: { vendorId: number }[] }): Promise<UsbCamera>;
}

const PTP_INTERFACE_CLASS = 6;
const MAX_LEFTOVERS = 16;
const USB_TIMEOUT_MS = 8000;
const CLOSE_TIMEOUT_MS = 2000;
export const MAX_TRANSFER = 1 << 20;

const CONTAINER = { command: 1, data: 2, response: 3 } as const;
export const RC = { ok: 0x2001, busy: 0x2019, sessionAlreadyOpen: 0x201e } as const;
const OPEN_SESSION = 0x1002;
const CLOSE_SESSION = 0x1003;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export const hex = (n: number) => `0x${n.toString(16)}`;
/** Little-endian 32-bit values, the form of most PTP payloads. */
export const words = (...values: number[]) => new Uint8Array(new Uint32Array(values).buffer);

/** USB calls can hang forever on a confused camera; nothing may wait for them without a limit. */
export function withTimeout<T>(call: Promise<T>, ms = USB_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Kamera tidak merespons.')), ms);
  });
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer));
}

export class PtpConnection {
  private endpointIn = 0;
  private endpointOut = 0;
  private transactionId = 0;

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
    if (!iface || !input || !output) {
      throw new Error('Mode USB kamera salah. Di Sony, ubah USB Connection ke PC Remote.');
    }
    await withTimeout(device.claimInterface(iface.interfaceNumber)).catch(() => {
      throw new Error('Kamera sedang dipakai tab atau aplikasi lain. Tutup dulu, lalu coba lagi.');
    });
    this.endpointIn = input.endpointNumber;
    this.endpointOut = output.endpointNumber;
    await withTimeout(device.clearHalt('in', this.endpointIn)).catch(() => {});
    await withTimeout(device.clearHalt('out', this.endpointOut)).catch(() => {});

    const { code } = await this.send(OPEN_SESSION, [1]);
    if (code !== RC.ok && code !== RC.sessionAlreadyOpen) {
      throw new Error(`Sesi kamera ditolak (${hex(code)}).`);
    }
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

  async send(op: number, params: number[] = [], dataOut?: Uint8Array) {
    const id = op === OPEN_SESSION ? 0 : ++this.transactionId;
    await this.write(this.container(CONTAINER.command, op, id, words(...params)));
    if (dataOut) {
      await this.write(this.container(CONTAINER.data, op, id, dataOut));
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

  async expectOk(op: number, params: number[] = [], dataOut?: Uint8Array) {
    const result = await this.send(op, params, dataOut);
    if (result.code !== RC.ok) {
      throw new Error(`Perintah kamera ${hex(op)} ditolak (${hex(result.code)}).`);
    }
    return result.data;
  }

  async closeSession() {
    await this.send(CLOSE_SESSION);
  }

  async disconnect() {
    await withTimeout(this.device.close(), CLOSE_TIMEOUT_MS);
  }
}

/** One opened camera, whatever its brand. */
export interface CameraSession {
  readonly ptp: PtpConnection;
  /** Time from asking for a photo until the flash fires. */
  readonly shutterLeadMs: number;
  open(): Promise<void>;
  shoot(): Promise<Blob>;
  keepAwake(): Promise<void>;
  close(): Promise<void>;
  /** One live view picture, or null when none is ready. Missing if USB carries no live view. */
  previewFrame?(): Promise<Blob | null>;
}

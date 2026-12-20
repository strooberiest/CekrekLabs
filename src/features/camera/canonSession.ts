import {
  hex,
  MAX_TRANSFER,
  PtpConnection,
  RC,
  sleep,
  words,
  type CameraSession,
  type UsbCamera,
} from './ptpUsb';

/** Live view reports events nonstop, so emptying the list must end even when it never is empty. */
const DRAIN_LIMIT_MS = 600;
const SHOT_TIMEOUT_MS = 9000;
const NOT_READY = 0xa102;

const OP = {
  getDeviceInfo: 0x1001,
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

interface CameraEvent {
  type: number;
  body: DataView;
}

/** Canon EOS M cameras, with the start-up order gphoto2 uses for the M10. */
export class CanonSession implements CameraSession {
  readonly ptp: PtpConnection;
  readonly shutterLeadMs = 1500;
  private output: number | null = null;
  private liveView: number | null = null;

  constructor(device: UsbCamera) {
    this.ptp = new PtpConnection(device);
  }

  async open() {
    await this.ptp.open();
    await this.enterShootingMode();
  }

  private async pollEvents(): Promise<CameraEvent[]> {
    const data = await this.ptp.expectOk(OP.getEvents);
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
    return this.ptp.expectOk(OP.setPropValue, [], words(12, PROP_OUTPUT, value));
  }

  private async enterShootingMode() {
    await this.ptp.expectOk(OP.setRemoteMode, [EOS_M_REMOTE_MODE]);
    await this.ptp.expectOk(OP.setEventMode, [1]);
    await this.ptp.send(OP.setOlcGroups, [0x1fff]);
    await this.drainEvents();
    for (const prop of [0xd115, 0xd1d0, 0xd1d1, 0xd1af]) {
      await this.ptp.send(OP.requestPropValue, [prop]);
    }
    await this.ptp.send(OP.getDeviceInfoEx);
    for (let i = 0; i < 10 && this.output === null; i++) {
      await sleep(50);
      await this.drainEvents();
    }
    await this.ptp.send(OP.pcCapacity, [0x0fffffff, 0x1000, 1]);
    await this.ptp.send(OP.getDeviceInfo);
    const storages = (await this.ptp.send(OP.getStorageIds)).data;
    if (storages.length >= 8) {
      const first = new DataView(storages.buffer, storages.byteOffset).getUint32(4, true);
      await this.ptp.send(OP.getStorageInfo, [first]);
    }
    await this.drainEvents();
    await this.ptp.expectOk(OP.setEventMode, [2]);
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
    await this.ptp.send(OP.setRemoteMode, [0]);
    await this.ptp.send(OP.setRemoteMode, [1]);
    await this.ptp.send(OP.setEventMode, [0]);
    this.output = null;
  }

  async keepAwake() {
    await this.ptp.send(OP.keepDeviceOn);
    await this.drainEvents();
  }

  /** One live view picture, or null when the camera has none ready yet. */
  async previewFrame(): Promise<Blob | null> {
    await this.pollEvents();
    if (this.liveView !== 1) {
      await this.ptp.send(OP.setPropValue, [], words(12, PROP_LIVE_VIEW, 1));
      this.liveView = 1;
    }
    const { code, data } = await this.ptp.send(OP.getViewfinder, [0x00200000, 0, 0]);
    if (code === RC.busy || code === NOT_READY) return null;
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
    const press = async () => (await this.ptp.send(OP.shutterPress, [SHUTTER_FULL, 0])).code;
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
      await this.ptp.send(OP.shutterRelease, [SHUTTER_FULL]);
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
      const part = await this.ptp.expectOk(OP.getPartialObject, [
        objectId,
        offset,
        Math.min(MAX_TRANSFER, size - offset),
      ]);
      if (part.length === 0) throw new Error('Unduhan foto terputus.');
      parts.push(part);
      offset += part.length;
    }
    await this.ptp.send(OP.transferComplete, [objectId]);
    return new Blob(parts, { type: 'image/jpeg' });
  }

  async close() {
    try {
      await this.leaveShootingMode();
      await this.ptp.closeSession();
    } finally {
      await this.ptp.disconnect();
    }
  }
}

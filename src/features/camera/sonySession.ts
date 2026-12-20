import { PtpConnection, sleep, type CameraSession, type UsbCamera } from './ptpUsb';

const OP = {
  getObjectInfo: 0x1008,
  getObject: 0x1009,
  connect: 0x9201,
  getExtDeviceInfo: 0x9202,
  setProp: 0x9205,
  pressButton: 0x9207,
  getAllProps: 0x9209,
} as const;
const PROP = {
  focusMode: 0x500a,
  focusFound: 0xd213,
  photosReady: 0xd215,
  priorityMode: 0xd25a,
} as const;
const BUTTON = { half: 0xd2c1, full: 0xd2c2 } as const;
const MANUAL_FOCUS = 1;
/** The oldest photo waiting in the camera. */
const PHOTO_HANDLE = 0xffffc001;

const FOCUS_LIMIT_MS = 1500;
const SHOT_TIMEOUT_MS = 8000;
const LEAD_MANUAL_FOCUS_MS = 200;
const LEAD_AUTOFOCUS_MS = 900;

const DATA_SIZE = [0, 1, 1, 2, 2, 4, 4, 8, 8, 16, 16];
const STRING_TYPE = 0xffff;
const ARRAY_FLAG = 0x4000;

/** Reads current values from Sony's block of settings; stops at the first one it cannot parse. */
export function parseSonyProps(data: Uint8Array): Map<number, number> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const props = new Map<number, number>();
  let offset = 8;
  const readValue = (type: number): number => {
    const start = offset;
    if (type === STRING_TYPE) {
      offset += 1 + 2 * view.getUint8(start);
      return 0;
    }
    if (type & ARRAY_FLAG) {
      offset += 4 + view.getUint32(start, true) * DATA_SIZE[type & 0xff];
      return 0;
    }
    const size = DATA_SIZE[type];
    if (!size) throw new RangeError(`Unknown data type ${type}`);
    offset += size;
    if (size === 1) return view.getUint8(start);
    if (size === 2) return view.getUint16(start, true);
    return size === 4 ? view.getUint32(start, true) : 0;
  };
  try {
    while (offset + 6 < data.length) {
      const code = view.getUint16(offset, true);
      const type = view.getUint16(offset + 2, true);
      offset += 6;
      readValue(type); // factory default
      props.set(code, readValue(type));
      const form = view.getUint8(offset++);
      let allowed = form === 1 ? 3 : 0; // range: minimum, maximum, step
      if (form === 2) {
        allowed = view.getUint16(offset, true);
        offset += 2;
      }
      while (allowed-- > 0) readValue(type);
    }
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
  }
  return props;
}

/**
 * Sony a6000 in "PC Remote" mode. It offers no live view over USB (asking for it hangs the camera),
 * but its HDMI picture stays live, so the preview comes from a capture card.
 */
export class SonySession implements CameraSession {
  readonly ptp: PtpConnection;
  private manualFocus = false;

  constructor(device: UsbCamera) {
    this.ptp = new PtpConnection(device);
  }

  get shutterLeadMs() {
    return this.manualFocus ? LEAD_MANUAL_FOCUS_MS : LEAD_AUTOFOCUS_MS;
  }

  async open() {
    await this.ptp.open();
    await this.ptp.expectOk(OP.connect, [1, 0, 0]);
    await this.ptp.expectOk(OP.connect, [2, 0, 0]);
    await this.ptp.expectOk(OP.getExtDeviceInfo, [0xc8]);
    await this.ptp.expectOk(OP.connect, [3, 0, 0]);
    await this.ptp.send(OP.setProp, [PROP.priorityMode], new Uint8Array([1]));
    await sleep(500);
    await this.readProps();
  }

  private async readProps() {
    const props = parseSonyProps(await this.ptp.expectOk(OP.getAllProps));
    this.manualFocus = props.get(PROP.focusMode) === MANUAL_FOCUS;
    return props;
  }

  /**
   * Photos ready to download. The camera adds 0x8000 once they are; fetching before that crashes it,
   * and fetching at a count of zero makes the count negative until the camera is restarted.
   */
  private async photosReady(): Promise<number> {
    const value = (await this.readProps()).get(PROP.photosReady) ?? 0;
    if (value >= 0x8100) throw new Error('Memori Sony kacau. Matikan lalu hidupkan kameranya.');
    return value > 0x8000 ? value - 0x8000 : 0;
  }

  private async downloadPhoto() {
    await this.ptp.expectOk(OP.getObjectInfo, [PHOTO_HANDLE]);
    return this.ptp.expectOk(OP.getObject, [PHOTO_HANDLE]);
  }

  private press(button: number, down: boolean) {
    return this.ptp.expectOk(OP.pressButton, [button], new Uint8Array([down ? 2 : 1, 0]));
  }

  private async pressShutter() {
    await this.press(BUTTON.half, true);
    try {
      await this.press(BUTTON.full, true);
      if (this.manualFocus) {
        await sleep(100);
        return;
      }
      const start = Date.now();
      while (Date.now() - start < FOCUS_LIMIT_MS) {
        const focus = (await this.readProps()).get(PROP.focusFound);
        if (focus === 2 || focus === 3) return;
      }
    } finally {
      await this.press(BUTTON.full, false).catch(() => {});
      await this.press(BUTTON.half, false).catch(() => {});
    }
  }

  async shoot(): Promise<Blob> {
    // Photos taken by hand would otherwise be mistaken for this one.
    while ((await this.photosReady()) > 0) await this.downloadPhoto();
    await this.pressShutter();
    const start = Date.now();
    while ((await this.photosReady()) === 0) {
      if (Date.now() - start > SHOT_TIMEOUT_MS) {
        throw new Error('Kamera tidak mengambil foto. Pakai fokus manual (MF).');
      }
      await sleep(20);
    }
    const photo = await this.downloadPhoto();
    if (photo[0] !== 0xff || photo[1] !== 0xd8) {
      throw new Error('Foto Sony bukan JPEG. Ubah Quality ke Fine, jangan RAW.');
    }
    return new Blob([photo], { type: 'image/jpeg' });
  }

  async keepAwake() {
    await this.readProps();
  }

  async close() {
    try {
      await this.ptp.closeSession();
    } finally {
      await this.ptp.disconnect();
    }
  }
}

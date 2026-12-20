import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickPreviewDevice } from '../features/camera/gphotoCapture';

const words = (...values: number[]) => new Uint8Array(new Uint32Array(values).buffer);
const halves = (...values: number[]) => new Uint8Array(new Uint16Array(values).buffer);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};
const prop = (code: number, value: number) =>
  join(halves(code, 4), new Uint8Array([0, 1]), halves(value, value), new Uint8Array([0]));
/** A text setting and one with a list of allowed values, which the parser has to step over. */
const otherProps = join(
  join(halves(0xd2ff, 0xffff), new Uint8Array([0, 0, 0, 2]), halves(65, 0), new Uint8Array([0])),
  join(halves(0x5004, 2), new Uint8Array([0, 1, 3, 3, 2]), halves(2), new Uint8Array([2, 3])),
);

/** Behaves like the a6000, including the counter that goes negative on an untimely download. */
function fakeSony({ waiting = 0, focuses = true, raw = false } = {}) {
  const replies: Uint8Array[] = [];
  const device = {
    vendorId: 0x054c,
    opened: false,
    untimelyReads: 0,
    button: 0,
    photos: Array.from({ length: waiting }, () => 1000),
    readyAt: 0,
    shots: 0,
    configuration: {
      interfaces: [
        {
          interfaceNumber: 0,
          alternates: [
            {
              interfaceClass: 6,
              endpoints: [
                { endpointNumber: 1, direction: 'in', type: 'bulk' },
                { endpointNumber: 2, direction: 'out', type: 'bulk' },
              ],
            },
          ],
        },
      ],
    },
    open: async () => void (device.opened = true),
    close: async () => void (device.opened = false),
    selectConfiguration: async () => {},
    claimInterface: async () => {},
    clearHalt: async () => {},
    transferOut: async (_: number, buffer: ArrayBuffer) => {
      const view = new DataView(buffer);
      const type = view.getUint16(4, true);
      const op = view.getUint16(6, true);
      const id = view.getUint32(8, true);
      const reply = (kind: number, code: number, body = new Uint8Array(0)) =>
        replies.push(join(words(12 + body.length, kind | (code << 16), id), body));
      if (op === 0x9205 || op === 0x9207) {
        if (type === 1) return void (device.button = view.getUint32(12, true));
        if (device.button === 0xd2c2 && view.getUint16(12, true) === 2) {
          device.shots++;
          if (focuses) {
            device.photos.push(3_000_000);
            device.readyAt = Date.now() + 400;
          }
        }
        return void reply(3, 0x2001);
      }
      if ([0x9201, 0x9202].includes(op)) reply(2, op, words(0, 0));
      const ready = Date.now() >= device.readyAt;
      if (op === 0x9209) {
        const count = device.photos.length;
        const counter = count === 0 ? 0x8000 : ready ? 0x8000 + count : count;
        reply(2, op, join(words(9, 0), prop(0x500a, 1), otherProps, prop(0xd215, counter)));
      }
      if (op === 0x1008 || op === 0x1009) {
        if (!ready || device.photos.length === 0) device.untimelyReads++;
        if (op === 0x1008) reply(2, op, words(0));
        else {
          const photo = new Uint8Array(device.photos.shift() ?? 0);
          photo.set(raw ? [0x49, 0x49] : [0xff, 0xd8]);
          reply(2, op, photo);
        }
      }
      reply(3, 0x2001);
    },
    transferIn: async (_: number, length: number) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      const next = replies[0];
      if (next.length > length) replies[0] = next.subarray(length);
      else replies.shift();
      return { status: 'ok', data: new DataView(next.slice(0, length).buffer) };
    },
  };
  return device;
}

async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  promise.then(mark, mark);
  for (let waited = 0; !done; waited += 20) {
    if (waited > 60_000) throw new Error('Still waiting.');
    await vi.advanceTimersByTimeAsync(20);
  }
  return promise;
}

describe('Sony a6000 over WebUSB', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.setItem('cekreklabs-camera-model', 'sony');
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    Reflect.deleteProperty(navigator, 'usb');
  });

  const load = async (...devices: unknown[]) => {
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: { getDevices: async () => devices },
    });
    return import('../features/camera/usbCamera');
  };

  it('returns each photo and never downloads before one is ready', async () => {
    const sony = fakeSony();
    const camera = await load({ vendorId: 0x04a9 }, sony);
    for (let i = 0; i < 3; i++) {
      expect((await settle(camera.shootCamera())).size).toBe(3_000_000);
    }
    expect(sony.untimelyReads).toBe(0);
    expect(camera.getShutterLeadMs()).toBe(200); // manual focus
    await settle(camera.releaseCamera());
    expect(sony.opened).toBe(false);
  });

  it('does not mistake photos taken by hand for the new one', async () => {
    const sony = fakeSony({ waiting: 2 });
    const camera = await load(sony);
    expect((await settle(camera.shootCamera())).size).toBe(3_000_000);
    expect(sony.photos).toHaveLength(0);
  });

  it('explains the wrong USB mode', async () => {
    const sony = fakeSony();
    sony.configuration.interfaces[0].alternates[0].interfaceClass = 8; // mass storage
    const camera = await load(sony);
    await expect(settle(camera.shootCamera())).rejects.toThrow('PC Remote');
  });

  it('explains a shot that never focused and a RAW photo', async () => {
    const blurred = await load(fakeSony({ focuses: false }));
    await expect(settle(blurred.shootCamera())).rejects.toThrow('MF');
    vi.resetModules();
    const raw = await load(fakeSony({ raw: true }));
    await expect(settle(raw.shootCamera())).rejects.toThrow('Fine');
  });
});

describe('preview for the Sony', () => {
  const device = (label: string) => ({ kind: 'videoinput', deviceId: label, label });
  const devices = [device('C270 HD WEBCAM'), device('USB3 .0 Video')];

  it('uses the capture card, or the webcam when chosen', () => {
    expect(pickPreviewDevice(devices, 'Sony a6000', 'camera')?.label).toBe('USB3 .0 Video');
    expect(pickPreviewDevice(devices, 'Sony a6000', 'webcam')?.label).toBe('C270 HD WEBCAM');
  });
});

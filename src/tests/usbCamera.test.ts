import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const words = (...values: number[]) => new Uint8Array(new Uint32Array(values).buffer);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};
const event = (type: number, body: Uint8Array) => join(words(8 + body.length, type), body);

const LIVE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

/** Behaves like the M10: one reply queue, 512-byte-safe reads, busy until output mode 8 is set. */
function fakeCanon({ output = 0, focuses = true, chatty = false, stale = false } = {}) {
  const photo = new Uint8Array(2_500_000).map((_, i) => i % 251);
  const replies: Uint8Array[] = [];
  // What a page that closed in the middle of a transfer leaves behind in the USB pipe.
  if (stale) replies.push(new Uint8Array(700).fill(0x5a), join(words(12, 3 | (0x2001 << 16), 57)));
  let events: Uint8Array[] = [];
  const reply = (type: number, code: number, id: number, body = new Uint8Array(0)) =>
    replies.push(join(words(12 + body.length, type | (code << 16), id), body));
  const device = {
    vendorId: 0x04a9,
    opened: false,
    released: 0,
    viewfinderCalls: 0,
    hangNextWrite: false,
    silentFrames: 0,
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
    transferOut: async (_: number, data: ArrayBuffer) => {
      if (device.hangNextWrite) {
        device.hangNextWrite = false;
        await new Promise(() => {});
      }
      const view = new DataView(data);
      const type = view.getUint16(4, true);
      const op = view.getUint16(6, true);
      const id = view.getUint32(8, true);
      const arg = (i: number) => view.getUint32(12 + 4 * i, true);
      if (op === 0x9110) {
        if (type !== 2) return;
        const refused = arg(2) === output;
        output = arg(2);
        return void reply(3, refused ? 0x2002 : 0x2001, id);
      }
      let code = 0x2001;
      if (op === 0x9115 && arg(0) === 1) events.push(event(0xc189, words(0xd1b0, output)));
      if (op === 0x9128) {
        if (output !== 8) code = 0x2019;
        else {
          events.push(event(0xc1a5, words(1)));
          if (focuses) events.push(event(0xc181, words(7, 0, 0, 0, 0, photo.length, 0, 0)));
        }
      }
      if (op === 0x9129) device.released++;
      if (op === 0x9116) {
        // Live view keeps reporting exposure and focus, so the event list never runs empty.
        if (chatty && device.viewfinderCalls > 0) events.push(event(0xc1a4, words(1)));
        reply(2, op, id, join(...events, words(8, 0)));
        events = [];
      }
      if (op === 0x9153) {
        if (++device.viewfinderCalls === 1 || device.silentFrames-- > 0) code = 0xa102;
        else reply(2, op, id, join(words(12, 4, 0), words(8 + 4, 1), LIVE_JPEG, words(8, 0)));
      }
      if (op === 0x9107) reply(2, op, id, photo.subarray(arg(1), arg(1) + arg(2)));
      reply(3, code, id);
    },
    transferIn: async (_: number, length: number) => {
      await new Promise((resolve) => setTimeout(resolve, 1)); // a real transfer takes time
      const next = replies[0];
      if (next.length > length) replies[0] = next.subarray(length);
      else replies.shift();
      return { status: 'ok', data: new DataView(next.slice(0, length).buffer) };
    },
  };
  return { device, photo };
}

/** Runs the camera's waits instantly. */
async function settle<T>(promise: Promise<T>, limitMs = 120_000): Promise<T> {
  let done = false;
  let waited = 0;
  const mark = () => void (done = true);
  promise.then(mark, mark);
  while (!done) {
    if ((waited += 50) > limitMs) throw new Error(`Still waiting after ${limitMs} ms.`);
    await vi.advanceTimersByTimeAsync(50);
  }
  return promise;
}

describe('Canon over WebUSB', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'usb');
  });

  const load = async (device: unknown) => {
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: { getDevices: async () => (device ? [device] : []) },
    });
    return import('../features/camera/usbCamera');
  };

  it('returns the complete photo, for consecutive shots', async () => {
    const { device, photo } = fakeCanon();
    const canon = await load(device);
    for (let i = 0; i < 2; i++) {
      const blob = await settle(canon.shootCamera());
      expect(blob.type).toBe('image/jpeg');
      expect(blob.size).toBe(photo.length);
    }
    await settle(canon.releaseCamera());
    expect(device.opened).toBe(false);
  });

  it('recovers when the previous session was not closed cleanly', async () => {
    const { device, photo } = fakeCanon({ output: 8 });
    const canon = await load(device);
    expect((await settle(canon.shootCamera())).size).toBe(photo.length);
    await settle(canon.releaseCamera());
  });

  it('releases the shutter and reports a shot that never focused', async () => {
    const { device } = fakeCanon({ focuses: false });
    const canon = await load(device);
    await expect(settle(canon.shootCamera())).rejects.toThrow('MF');
    expect(device.released).toBe(1);
    expect(device.opened).toBe(false);
  });

  it('streams live view and still takes a photo in between', async () => {
    const { device, photo } = fakeCanon();
    const canon = await load(device);
    const frames: Blob[] = [];
    const lost = vi.fn();
    let stop = () => {};
    await settle(
      new Promise<void>((resolve) => {
        stop = canon.streamCameraFrames(async (jpeg) => {
          if (frames.push(jpeg) === 3) resolve();
        }, lost);
      }),
    );
    expect(frames[0].size).toBe(LIVE_JPEG.length);
    const before = frames.length;
    expect((await settle(canon.shootCamera())).size).toBe(photo.length);
    await vi.advanceTimersByTimeAsync(100);
    expect(frames.length).toBeGreaterThan(before);
    stop();
    await settle(canon.releaseCamera());
    const after = frames.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(frames.length).toBe(after);
    expect(device.opened).toBe(false);
    expect(lost).not.toHaveBeenCalled();
  });

  const firstFrame = (canon: Awaited<ReturnType<typeof load>>) =>
    settle(
      new Promise<() => void>((resolve, reject) => {
        const stop = canon.streamCameraFrames(async () => resolve(stop), reject);
      }),
      60_000,
    );

  it('reopens the live view after a stop while the camera keeps sending events', async () => {
    const canon = await load(fakeCanon({ chatty: true }).device);
    for (let i = 0; i < 3; i++) {
      (await firstFrame(canon))();
      await settle(canon.releaseCamera(), 60_000);
    }
  });

  it('ignores leftovers of a page that closed in the middle of a transfer', async () => {
    const canon = await load(fakeCanon({ stale: true }).device);
    (await firstFrame(canon))();
  });

  it('recovers when a USB write never completes', async () => {
    const { device } = fakeCanon();
    const canon = await load(device);
    (await firstFrame(canon))();
    device.hangNextWrite = true;
    (await firstFrame(canon))();
  });

  it('restarts the session when the live view stays silent', async () => {
    const { device } = fakeCanon();
    device.silentFrames = 250;
    const canon = await load(device);
    (await firstFrame(canon))();
  });

  it('reports the live view as lost when the camera is gone', async () => {
    const canon = await load(null);
    const lost = await settle(
      new Promise<Error>((resolve) => canon.streamCameraFrames(async () => {}, resolve)),
    );
    expect(lost.message).toContain('belum dihubungkan');
  });

  it('fails clearly when no Canon was granted', async () => {
    const canon = await load(null);
    await expect(settle(canon.shootCamera())).rejects.toThrow('belum dihubungkan');
  });
});

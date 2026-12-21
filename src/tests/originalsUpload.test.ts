import { afterEach, describe, expect, it, vi } from 'vitest';
import { submitSilentPrintJob, uploadSessionOriginals } from '../features/delivery/boothApi';
import type { OriginalSessionPhotoPayload } from '../features/delivery/previewThumbs';

const photo = (index: number) =>
  ({ index, dataUrl: `data:image/jpeg;base64,${index}` }) as OriginalSessionPhotoPayload;
const ok = () => new Response(JSON.stringify({ ok: true, session: {} }), { status: 200 });
const sent = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('original photo upload', () => {
  it('keeps the originals out of the print request', async () => {
    const fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
    await submitSilentPrintJob({
      sessionId: 's',
      frameName: 'f',
      digitalPng: 'd',
      printSheet4RPng: 'p',
    });
    expect(sent(fetchMock)[0]).toMatchObject({ originalsFollow: true });
    expect(sent(fetchMock)[0]).not.toHaveProperty('originals');
  });

  it('sends one photo per request, retries a dropped one, and always finishes', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn(async (): Promise<Response> => ok())
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(new Response('{}', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = uploadSessionOriginals('s', 'token', [photo(1), photo(2), photo(3)]);
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ failed: 1 });
    expect(sent(fetchMock).map((b) => b.index ?? 'done')).toEqual([1, 1, 2, 3, 'done']);
  });
});

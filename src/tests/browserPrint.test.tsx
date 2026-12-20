import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { adminApi } from '../features/admin/adminApi';
import {
  adoptLaptopPrinter,
  getPrintCrop,
  getPrintTarget,
  printSessionSheet,
  setPrintCrop,
  setPrintTarget,
} from '../features/print/browserPrint';
import { PrintStatusBadge } from '../features/delivery/components/PrintStatusBadge';
import { AdminGalleriesPage } from '../pages/admin/AdminOperationsPages';
import { SessionCompletePage } from '../pages/SessionCompletePage';
import { useSessionStore } from '../state/session';

const SHEET = 'data:image/png;base64,iVBORw0KGgo=';
let printed: string[];
let decode: () => Promise<void>;

beforeEach(() => {
  printed = [];
  decode = () => Promise.resolve();
  localStorage.clear();
  sessionStorage.clear();
  useSessionStore.getState().resetSession();
  const append = document.body.append.bind(document.body);
  vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
    append(...nodes);
    const win = (nodes[0] as HTMLIFrameElement).contentWindow as Window & typeof globalThis;
    win.HTMLImageElement.prototype.decode = () => decode();
    win.print = () => void printed.push(win.document.querySelector('img')?.src ?? '');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());
});

describe("printing on the laptop's own printer", () => {
  it('prints a session once and never claims the paper came out', async () => {
    const statuses: unknown[] = [];
    const onStatus = (partial: { status?: string }) => statuses.push(partial.status);
    await printSessionSheet('s1', SHEET, onStatus);
    await printSessionSheet('s1', SHEET, onStatus);
    expect(printed).toEqual([SHEET]);
    expect(statuses).toEqual(['printing', 'unknown', 'unknown']);
    await printSessionSheet('s2', SHEET, onStatus);
    await printSessionSheet('s2', SHEET, onStatus, { reprint: true });
    expect(printed).toHaveLength(3);
  });

  it('reports a sheet that cannot be read, and lets it be printed again', async () => {
    decode = () => Promise.reject(new Error('rusak'));
    const onStatus = vi.fn();
    await printSessionSheet('s1', SHEET, onStatus);
    expect(onStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'error', error: 'rusak' }),
    );
    expect(document.querySelector('iframe')).toBeNull();
    decode = () => Promise.resolve();
    await printSessionSheet('s1', SHEET, onStatus);
    expect(printed).toHaveLength(1);
  });

  it("fits the sheet inside this laptop's printer crop, ignoring broken settings", async () => {
    setPrintCrop({ top: 2, right: 3, bottom: 1, left: 0 });
    await printSessionSheet('s1', SHEET, vi.fn());
    const doc = document.querySelector('iframe')?.contentDocument;
    expect(doc?.images).toHaveLength(2);
    expect(doc?.querySelector('style')?.textContent).toMatch(
      /top: 2mm; left: 0mm;\s*width: calc\(4in - 3mm\); height: calc\(6in - 3mm\)/,
    );
    localStorage.setItem('cekreklabs-print-crop', '{"top":99,"left":"x"}');
    expect(getPrintCrop()).toEqual({ top: 1, right: 3.5, bottom: 4, left: 2 });
  });

  it("uses the laptop's printer when opened from the desktop icon, unless an admin chose", () => {
    adoptLaptopPrinter('');
    expect(getPrintTarget()).toBe('server');
    adoptLaptopPrinter('?printer=laptop');
    expect(getPrintTarget()).toBe('browser');
    setPrintTarget('server');
    adoptLaptopPrinter('?printer=laptop');
    expect(getPrintTarget()).toBe('server');
  });

  it('offers a reprint of an unconfirmed print only where Chrome prints', () => {
    const printJob = { ...useSessionStore.getState().printJob, status: 'unknown' as const };
    const props = { printJob, onOperatorRetry: vi.fn() };
    const { rerender } = render(<PrintStatusBadge {...props} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<PrintStatusBadge {...props} canReprint />);
    expect(screen.getByRole('button')).toBeInTheDocument();
  });

  const renderComplete = (ok: boolean) => {
    const store = useSessionStore.getState();
    store.setSessionToken('tok');
    store.setPrintJob({ status: 'unknown' });
    useSessionStore.setState({ exportObjectUrl: SHEET }); // jsdom has no object URLs
    const printJob = { ...store.printJob, status: 'error', error: 'no printer' };
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/retry') && !ok
        ? { ok: false, status: 403, json: async () => ({ error: 'Invalid operator PIN.' }) }
        : { ok: true, status: 200, json: async () => ({ session: { printJob } }) },
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter>
        <SessionCompletePage />
      </MemoryRouter>,
    );
    return fetchMock;
  };
  const submitPin = () => {
    fireEvent.click(screen.getByRole('button', { name: /ulangi/i }));
    fireEvent.change(screen.getByLabelText('PIN Petugas'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /cetak ulang/i }));
  };

  it("keeps the laptop's status when the server has no printer, and reprints with the PIN", async () => {
    setPrintTarget('browser');
    const fetchMock = renderComplete(true);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await Promise.resolve();
    expect(useSessionStore.getState().printJob.status).toBe('unknown');
    submitPin();
    await waitFor(() => expect(printed).toHaveLength(1));
  });

  it('prints a saved gallery photo only after confirmation, and shows why it failed', async () => {
    const item = {
      tokenHash: 'h',
      sessionId: 's9',
      localPath: '/gallery/TOKEN',
      galleryStatus: 'active',
    };
    const sizes = { createdAt: 1, completedAt: 1, expiresAt: 2, fileCount: 1, totalBytes: 1 };
    vi.spyOn(adminApi, 'listGalleries').mockResolvedValue({
      galleries: [{ ...item, ...sizes, uploadStatus: 'ready', autoDeleteScheduled: true }],
    });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['x']) });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => SHEET, revokeObjectURL() {} }),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<Outlet context={{ user: { role: 'ADMIN' } }} />}>
            <Route path="/" element={<AdminGalleriesPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const button = await screen.findByTestId('gallery-print-s9');
    fireEvent.click(button);
    expect(fetchMock).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(button);
    expect(await screen.findByText(/dikirim ke printer/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/gallery/TOKEN/file/framed-photo');
    expect(printed).toEqual([SHEET]);
    fetchMock.mockResolvedValue({ ok: false, status: 410, json: async () => ({ error: 'Habis' }) });
    fireEvent.click(button);
    expect(await screen.findByText('Cetak gagal: Habis')).toBeInTheDocument();
    expect(printed).toHaveLength(1);
  });

  it('does not reprint with a wrong PIN', async () => {
    setPrintTarget('browser');
    const fetchMock = renderComplete(false);
    submitPin();
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/retry'))).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(printed).toEqual([]);
  });
});

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import {
  computeDualStrip4RLayout,
  SHEET_4R_HEIGHT,
  SHEET_4R_WIDTH,
} from '../features/print/layout4R';
import { SendPhotoPage } from '../pages/SendPhotoPage';
import { ThankYouPage } from '../pages/ThankYouPage';
import { useSessionStore } from '../state/session';
import { useIdolStore } from '../features/idols/store/idolStore';
import type { BoothRemoteSession } from '../features/delivery/types';

vi.mock('../scene/SceneRoot', () => ({
  SceneRoot: () => null,
}));

const LocationEcho: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname}</div>;
};

function setupActiveDeliverySession() {
  const store = useSessionStore.getState();
  store.resetSession();
  store.selectFrame('blue-basic');
  // Provide fake blob URL & sessionToken for preview/auth in jsdom
  useSessionStore.setState({
    sessionToken: 'test-session-token-abc123',
    exportBlob: new Blob(['png'], { type: 'image/png' }),
    exportObjectUrl: 'blob:http://localhost/test-strip',
  });
  return useSessionStore.getState().sessionId;
}

describe('SUN Crack N Share 4R Dual-Strip Print Layout', () => {
  it('composes two identical strips side-by-side onto a 1200x1800px 4R sheet preserving aspect ratio', () => {
    const layout = computeDualStrip4RLayout(591, 1772);
    expect(layout.sheetWidth).toBe(SHEET_4R_WIDTH);
    expect(layout.sheetHeight).toBe(SHEET_4R_HEIGHT);
    expect(layout.leftStrip.width).toBe(layout.rightStrip.width);
    expect(layout.leftStrip.height).toBe(layout.rightStrip.height);
    expect(layout.rightStrip.x).toBe(SHEET_4R_WIDTH / 2 + layout.leftStrip.x);
    expect(layout.leftStrip.x + layout.leftStrip.width).toBeLessThanOrEqual(SHEET_4R_WIDTH / 2);
    expect(layout.rightStrip.x + layout.rightStrip.width).toBeLessThanOrEqual(SHEET_4R_WIDTH);

    // Aspect ratio preserved closely (within 1px integer rounding)
    const origRatio = 591 / 1772;
    const placedRatio = layout.leftStrip.width / layout.leftStrip.height;
    expect(Math.abs(origRatio - placedRatio)).toBeLessThan(0.01);
  });
});

describe('SendPhotoPage & ThankYouPage Parallel Delivery & Honest Status', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSessionStore.getState().resetSession();
    useIdolStore.getState().resetIdolSession();
  });

  it('renders /send-photo with logo, preview, Take Your Memories Home!, email form, Skip, and compact printing status; sends email while printing', async () => {
    const sid = setupActiveDeliverySession();
    useSessionStore.getState().setPrintJob({
      status: 'printing',
      completionConfirmed: false,
      message: 'Printing on Epson L3110...',
    });

    const remoteSession: BoothRemoteSession = {
      sessionId: sid,
      frameName: 'Blue Basic',
      createdAt: Date.now(),
      customerClosed: false,
      printJob: {
        ...useSessionStore.getState().printJob,
        status: 'printing',
        completionConfirmed: false,
      },
      emailJob: {
        status: 'sent',
        recipient: 'guest@example.com',
        deliveryMode: 'smtp',
        smtpAccepted: true,
        messageId: '<test-msg-1@gmail.com>',
        accepted: ['guest@example.com'],
        rejected: [],
        smtpResponse: '250 2.0.0 OK test',
        error: null,
        sentAt: Date.now(),
        updatedAt: Date.now(),
      },
    };

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('/api/booth/email')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ deduplicated: false, session: remoteSession }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          session: { ...remoteSession, emailJob: useSessionStore.getState().emailJob },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/send-photo']}>
        <LocationEcho />
        <Routes>
          <Route path="/send-photo" element={<SendPhotoPage />} />
          <Route path="/thank-you" element={<ThankYouPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('CEKREKLABS')).toBeInTheDocument();
    expect(screen.getByText('Bawa Pulang Kenanganmu!')).toBeInTheDocument();
    expect(screen.getByTestId('print-status-badge').dataset.printStatus).toBe('printing');
    expect(screen.getByRole('button', { name: /lewati/i })).toBeInTheDocument();

    // Invalid email shows error without submitting
    fireEvent.change(screen.getByLabelText('Alamat email'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: /kirim fotoku/i }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // Valid email sends in parallel even while print is still running -> navigates to /thank-you
    fireEvent.change(screen.getByLabelText('Alamat email'), {
      target: { value: 'guest@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /kirim fotoku/i }));

    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/thank-you');
    });

    // Print is still 'printing' (not confirmed complete): MUST NOT falsely claim print is finished
    expect(screen.getByTestId('thankyou-print-message').textContent).not.toMatch(
      /jangan lupa ambil hasil cetak/i,
    );
    expect(screen.getByTestId('thankyou-print-message').textContent).toMatch(/sedang dicetak/i);
  });

  it('shows "Don\'t forget to take your photos!" ONLY when print completion is confirmed, and isolates session on return home', () => {
    const firstSessionId = setupActiveDeliverySession();
    useSessionStore.getState().setEmailJob({ status: 'skipped' });
    useSessionStore.getState().setPrintJob({
      status: 'completed',
      completionConfirmed: true,
      message: 'Completed on Epson L3110.',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          session: {
            sessionId: firstSessionId,
            frameName: 'Blue Basic',
            createdAt: Date.now(),
            customerClosed: false,
            printJob: useSessionStore.getState().printJob,
            emailJob: useSessionStore.getState().emailJob,
          },
        }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/thank-you']}>
        <LocationEcho />
        <Routes>
          <Route path="/thank-you" element={<ThankYouPage />} />
          <Route path="/" element={<div>HOME</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('thankyou-print-message').textContent).toMatch(
      /jangan lupa ambil hasil cetak fotomu, ya!/i,
    );
    expect(screen.getByTestId('auto-return-countdown')).toBeInTheDocument();

    // Returning home wipes customer state and mints a fresh session ID for next customer
    fireEvent.click(screen.getByRole('button', { name: /kembali ke beranda/i }));
    expect(screen.getByTestId('loc').textContent).toBe('/');
    expect(useSessionStore.getState().sessionId).not.toBe(firstSessionId);
    expect(useSessionStore.getState().selectedFrameId).toBeNull();
    expect(useSessionStore.getState().emailJob.recipient).toBeNull();
  });

  it('never shows "Don\'t forget to take your photos!" when printer only confirmed job is queued, and shows Operator Retry only on error', () => {
    setupActiveDeliverySession();
    useSessionStore.getState().setEmailJob({ status: 'skipped' });
    useSessionStore.getState().setPrintJob({
      status: 'queued',
      completionConfirmed: false,
      message: 'Queued on Epson L3110...',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }),
    );

    const { rerender } = render(
      <MemoryRouter initialEntries={['/thank-you']}>
        <Routes>
          <Route path="/thank-you" element={<ThankYouPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('thankyou-print-message').textContent).not.toMatch(
      /jangan lupa ambil hasil cetak/i,
    );
    expect(screen.queryByRole('button', { name: /ulangi \(petugas\)/i })).not.toBeInTheDocument();

    // Transition to explicit error -> Operator Retry becomes available
    useSessionStore.getState().setPrintJob({
      status: 'error',
      completionConfirmed: false,
      error: 'Printer offline',
    });

    rerender(
      <MemoryRouter initialEntries={['/thank-you']}>
        <Routes>
          <Route path="/thank-you" element={<ThankYouPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: /ulangi \(petugas\)/i })).toBeInTheDocument();
  });

  it('shows Failed status with RETRY SEND and Skip on SMTP failure without ever re-triggering print', async () => {
    const sid = setupActiveDeliverySession();
    useSessionStore.getState().setPrintJob({
      status: 'completed',
      completionConfirmed: true,
      message: 'Completed on Epson L3110.',
    });

    let emailAttempts = 0;
    const calledUrls: string[] = [];
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      calledUrls.push(String(url));
      if (String(url).includes('/api/booth/email')) {
        emailAttempts += 1;
        if (emailAttempts === 1) {
          return {
            ok: false,
            status: 502,
            json: async () => ({ error: 'Temporary Google SMTP error' }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            deduplicated: false,
            session: {
              sessionId: sid,
              frameName: 'Blue Basic',
              createdAt: Date.now(),
              customerClosed: false,
              printJob: useSessionStore.getState().printJob,
              emailJob: {
                status: 'sent',
                recipient: 'retry@example.com',
                deliveryMode: 'smtp',
                smtpAccepted: true,
                messageId: '<test-msg-2@gmail.com>',
                accepted: ['retry@example.com'],
                rejected: [],
                smtpResponse: '250 2.0.0 OK test',
                error: null,
                sentAt: Date.now(),
                updatedAt: Date.now(),
              },
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/send-photo']}>
        <LocationEcho />
        <Routes>
          <Route path="/send-photo" element={<SendPhotoPage />} />
          <Route path="/thank-you" element={<ThankYouPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Alamat email'), {
      target: { value: 'retry@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /kirim fotoku/i }));

    await waitFor(() => {
      expect(screen.getByTestId('email-status-badge').textContent).toMatch(/belum berhasil dikirim/i);
    });
    expect(screen.getByRole('button', { name: /coba kirim lagi/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /lewati/i })).toBeInTheDocument();

    // Clicking COBA KIRIM LAGI succeeds without calling /api/booth/print
    fireEvent.click(screen.getByRole('button', { name: /coba kirim lagi/i }));
    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/thank-you');
    });

    expect(calledUrls.some((u) => u.includes('/api/booth/print'))).toBe(false);
    expect(emailAttempts).toBe(2);
  });

  it('never reports success or navigates to /thank-you when Google SMTP did not confirm acceptance', async () => {
    const sid = setupActiveDeliverySession();
    useSessionStore.getState().setPrintJob({
      status: 'completed',
      completionConfirmed: true,
      message: 'Completed on Epson L3110.',
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).includes('/api/booth/email')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            deduplicated: false,
            session: {
              sessionId: sid,
              frameName: 'Blue Basic',
              createdAt: Date.now(),
              customerClosed: false,
              printJob: useSessionStore.getState().printJob,
              emailJob: {
                status: 'sent',
                recipient: 'unconfirmed@example.com',
                deliveryMode: 'smtp',
                smtpAccepted: false,
                accepted: [],
                rejected: ['unconfirmed@example.com'],
                error: null,
                sentAt: null,
                updatedAt: Date.now(),
              },
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/send-photo']}>
        <LocationEcho />
        <Routes>
          <Route path="/send-photo" element={<SendPhotoPage />} />
          <Route path="/thank-you" element={<ThankYouPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Alamat email'), {
      target: { value: 'unconfirmed@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /kirim fotoku/i }));

    await waitFor(() => {
      expect(screen.getByTestId('email-status-badge').textContent).toMatch(/belum berhasil dikirim|coba lagi/i);
    });
    expect(screen.getByTestId('loc').textContent).toBe('/send-photo');
    expect(screen.getByRole('button', { name: /coba kirim lagi/i })).toBeInTheDocument();
  });

  it('keeps originalDataUrl completely untouched in session store when applying editor crop, filters, adjustments, and stickers', () => {
    const store = useSessionStore.getState();
    store.resetSession();
    store.selectFrame('blue-basic');

    const rawOriginal = 'data:image/jpeg;base64,RAW_ORIGINAL_BYTES_UNTOUCHED';
    store.setPhotoForSlot(0, {
      id: 'cam-1',
      dataUrl: 'data:image/jpeg;base64,VIEWPORT_CAPTURE',
      originalDataUrl: rawOriginal,
      originalMimeType: 'image/jpeg',
      originalWidth: 1280,
      originalHeight: 960,
      width: 1280,
      height: 850,
      mirrored: true,
      source: 'camera',
      capturedAt: Date.now(),
    });

    store.updateCrop(0, { zoom: 2.2, panX: 0.4, panY: -0.3 }, true);
    store.applyFilterToAllSlots({ filterId: 'bw', intensity: 100 });
    store.setAdjustments({ brightness: 35, contrast: 25, saturation: -40 }, true);
    store.addSticker({ kind: 'star', x: 0.5, y: 0.5, scale: 1.4, rotation: 15 });

    const stored = useSessionStore.getState().photos[0];
    expect(stored.originalDataUrl).toBe(rawOriginal);
    expect(stored.originalMimeType).toBe('image/jpeg');
    expect(stored.originalWidth).toBe(1280);
    expect(stored.originalHeight).toBe(960);
  });
});

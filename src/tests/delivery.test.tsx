import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionCompletePage } from '../pages/SessionCompletePage';
import { GalleryPage } from '../pages/GalleryPage';
import { useSessionStore } from '../state/session';
import { useIdolStore } from '../features/idols/store/idolStore';
import type { CapturedPhoto } from '../types/frame';
import * as paymentApi from '../features/payments/paymentApi';
import * as liveVideoJobs from '../features/livePhoto/liveVideoJobManager';

function ReviewRouteProbe() {
  const location = useLocation();
  return (
    <div data-testid="review-route-state">
      {JSON.stringify(location.state || null)}
    </div>
  );
}

function makePhoto(idx: number): CapturedPhoto {
  return {
    id: `cap-test-${idx}`,
    dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    originalDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    originalMimeType: 'image/jpeg',
    originalWidth: 640,
    originalHeight: 480,
    width: 640,
    height: 480,
    mirrored: false,
    source: 'camera',
    capturedAt: Date.now() + idx * 1000,
  };
}

describe('SessionCompletePage ("FOTOMU SUDAH SIAP!"), Private QR Gallery & Capture History', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useSessionStore.getState().resetSession();
    useIdolStore.getState().resetIdolSession();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('preserves EVERY original capture (accepted, rejected, retaken, removed) in captureHistory without deleting originals', () => {
    const store = useSessionStore.getState();
    const p1 = makePhoto(1);
    const p2 = makePhoto(2);
    const p3 = makePhoto(3);

    const id1 = store.recordCapture(0, p1, 'rejected');
    expect(id1).toBe(p1.id);

    // Accept p2 into slot 0
    store.setPhotoForSlot(0, p2);
    // Replace slot 0 with p3 -> p2 becomes 'retaken', p1 stays 'rejected', p3 is 'accepted'
    store.setPhotoForSlot(0, p3);
    // Remove slot 0 -> p3 becomes 'removed' (NEVER deleted from captureHistory!)
    store.removePhotoForSlot(0);

    const history = useSessionStore.getState().captureHistory;
    expect(history).toHaveLength(3);
    expect(history.map((h) => h.status)).toEqual(['rejected', 'retaken', 'removed']);
  });

  it('renders SessionCompletePage with FOTOMU SUDAH SIAP!, big public QR, enlarged QR modal, 7-day warning, and zero email inputs', async () => {
    useSessionStore.getState().setSessionToken('tok_complete_test_01');
    useSessionStore.getState().setPrintJob({
      status: 'completed',
      completionConfirmed: true,
      message: 'Cetak selesai.',
    });

    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          session: {
            sessionId: useSessionStore.getState().sessionId,
            frameName: 'Classic Blue',
            createdAt: Date.now(),
            printJob: {
              status: 'completed',
              completionConfirmed: true,
              attempts: 1,
              printerName: 'Epson_L3110',
              spoolerJobId: 'job-1',
              message: 'Cetak selesai.',
              error: null,
              updatedAt: Date.now(),
              completedAt: Date.now(),
            },
            gifStatus: 'ready',
            gallery: {
              galleryToken: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
              sessionCode: 'CL-261208-ABCD',
              createdAt: Date.now(),
              completedAt: Date.now(),
              expiresAt,
              uploadStatus: 'ready',
              galleryStatus: 'active',
              publicHostConfigured: true,
              publicUrl:
                'https://gallery.cekreklabs.id/gallery/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
              localPath: '/gallery/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
              assetCount: 6,
            },
            customerClosed: false,
          },
        }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/complete']}>
        <Routes>
          <Route path="/complete" element={<SessionCompletePage />} />
          <Route path="/" element={<div data-testid="home-screen">Home</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('FOTOMU SUDAH SIAP!')).toBeInTheDocument();
    expect(screen.getByText(/Scan QR di bawah/i)).toBeInTheDocument();
    expect(screen.getByTestId('complete-7day-warning')).toHaveTextContent(/7 hari/i);
    // ZERO email form inputs!
    expect(screen.queryByRole('textbox', { name: /email/i })).toBeNull();

    const qrImg = await screen.findByTestId('complete-gallery-qr-image', {}, { timeout: 4000 });
    expect(qrImg.getAttribute('src')).toMatch(/^data:image\/png;base64,/);

    fireEvent.click(screen.getByTestId('enlarge-qr-btn'));
    expect(screen.getByTestId('enlarged-qr-modal')).toBeInTheDocument();
  });

  it('never spins forever when initial booth submission failed before a session token was minted', async () => {
    useSessionStore.getState().setPrintJob({
      status: 'error',
      completionConfirmed: false,
      error: 'Booth API unavailable',
      message: 'Cetak gagal.',
    });

    render(
      <MemoryRouter initialEntries={['/complete']}>
        <Routes>
          <Route path="/complete" element={<SessionCompletePage />} />
          <Route path="/review" element={<div data-testid="review-screen">Review</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Galeri Belum Berhasil Dibuat')).toBeInTheDocument();
    expect(
      screen.getByText('Galeri belum berhasil dibuat. Kembali ke hasil foto lalu tekan cetak lagi.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /kembali ke hasil foto/i }));
    expect(await screen.findByTestId('review-screen')).toBeInTheDocument();
  });

  it('marks Review to auto-resume the preserved print after overtime settles before a session token exists', async () => {
    const now = Date.now();
    useSessionStore.getState().activatePaidSession({
      sessionId: 'bp-resume-overtime-001',
      packageId: 'BASIC',
      price: 35000,
      durationSeconds: 600,
      filterEnabled: false,
      orderId: 'ord-resume-overtime-001',
      externalId: 'ext-resume-overtime-001',
      fintarTransactionId: 'txn-resume-overtime-001',
      paidSessionToken: 'paid-resume-overtime-001',
      sessionStartedAt: now - 900_000,
      sessionExpiresAt: now - 300_000,
    });
    useSessionStore.getState().setOvertimePaymentState({
      overtimePaymentStatus: 'required',
      overtimeFee: 5000,
    });
    // Review already composed the sheet before discovering that overtime must be paid.
    // This was previously left as `preparing`, so Review's duplicate guard skipped the
    // resumed submission and sent the customer straight back to /complete forever.
    useSessionStore.getState().setPrintJob({
      status: 'preparing',
      completionConfirmed: false,
      error: null,
      message: 'Menyiapkan cetak foto...',
    });

    vi.spyOn(paymentApi, 'createOrResumeOvertimeOrder').mockResolvedValue({
      alreadyPaid: true,
      reusedPendingOrder: true,
      overtimeStatus: 'PAID',
      order: {
        orderId: 'ot-resume-001',
        externalId: 'ext-ot-resume-001',
        fintarTransactionId: 'txn-ot-resume-001',
        packageId: 'BASIC',
        packageName: 'Overtime',
        amount: 5000,
        currency: 'IDR',
        durationSeconds: 0,
        filterEnabled: false,
        mode: 'live',
        status: 'succeeded',
        qrString: null,
        instructions: { title: 'Bayar QRIS', steps: [] },
        expiresAt: new Date(now + 300_000).toISOString(),
        expiresAtMs: now + 300_000,
        paidAt: new Date(now).toISOString(),
        sessionConsumed: false,
        latePaidNeedsRecovery: false,
        customer: { name: 'Pelanggan', email: null, phone: null },
      },
    });

    render(
      <MemoryRouter initialEntries={['/complete']}>
        <Routes>
          <Route path="/complete" element={<SessionCompletePage />} />
          <Route path="/review" element={<ReviewRouteProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/resumePrintAfterOvertime/, {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('review-route-state')).toHaveTextContent(
      '"resumePrintAfterOvertime":true',
    );
    expect(useSessionStore.getState().printJob.status).toBe('idle');
  });

  it('keeps a pending surcharge modal mounted at the frozen threshold and forbids finishing without gallery', async () => {
    const now = Date.now();
    useSessionStore.getState().activatePaidSession({
      sessionId: 'bp-pending-threshold', packageId: 'BASIC', price: 27000,
      durationSeconds: 600, filterEnabled: false, orderId: 'ord-pending-threshold',
      externalId: 'ext-pending', fintarTransactionId: 'txn-pending',
      paidSessionToken: 'test-paid-token', sessionStartedAt: now - 900100,
      sessionExpiresAt: now - 300100,
    });
    useSessionStore.getState().stopSessionTimer();
    useSessionStore.getState().setOvertimePaymentState({ overtimePaymentStatus: 'pending' });
    vi.spyOn(paymentApi, 'createOrResumeOvertimeOrder').mockImplementation(() => new Promise(() => {}));
    render(<MemoryRouter><SessionCompletePage /></MemoryRouter>);
    expect(await screen.findByTestId('overtime-payment-modal')).toBeInTheDocument();
    expect(screen.getByTestId('complete-return-home-btn')).toBeDisabled();
  });

  it('does not replace browser framed rendering with the server raw-video ready status', async () => {
    vi.spyOn(liveVideoJobs, 'hasActiveLiveVideoJob').mockReturnValue(true);
    useSessionStore.getState().setSessionToken('test-browser-render-token');
    useSessionStore.getState().setLiveVideoJob({ status: 'rendering', progress: 35 });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ session: {
      printJob: useSessionStore.getState().printJob,
      gifStatus: 'ready', liveVideoJob: { status: 'ready', progress: 100 },
      gallery: { uploadStatus: 'ready', assetCount: 1, publicHostConfigured: false },
    } }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<MemoryRouter><SessionCompletePage /></MemoryRouter>);
    await screen.findByTestId('gallery-ready-badge');
    expect(useSessionStore.getState().liveVideoJob.status).toBe('rendering');
    expect(screen.getByTestId('complete-return-home-btn')).toBeDisabled();
  });

  it('accepts terminal backend video status when no browser job owns the session', async () => {
    useSessionStore.getState().setSessionToken('test-server-render-token');
    useSessionStore.getState().setLiveVideoJob({ status: 'encoding', progress: 35 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ session: {
      printJob: useSessionStore.getState().printJob,
      gifStatus: 'ready', liveVideoJob: { status: 'ready', progress: 100 },
      gallery: { uploadStatus: 'ready', assetCount: 1, publicHostConfigured: false },
    } }) }));
    render(<MemoryRouter><SessionCompletePage /></MemoryRouter>);
    await screen.findByTestId('gallery-ready-badge');
    expect(useSessionStore.getState().liveVideoJob.status).toBe('ready');
    expect(screen.getByTestId('complete-return-home-btn')).not.toBeDisabled();
  });

  it('cannot reset sources while GIF/gallery is still preparing, even before Live Photo starts', () => {
    render(<MemoryRouter><SessionCompletePage /></MemoryRouter>);
    expect(screen.getByText('Memproses GIF & Live Photo MP4...')).toBeInTheDocument();
    expect(screen.getByTestId('complete-return-home-btn')).toBeDisabled();
  });

  it('renders minimalist Private QR Gallery (/gallery/:token) with ordered thumbnails, viewer navigation, Download Semua ZIP, and expired state', async () => {
    const token = 'SecureToken1234567890ABCDEFGHIJKL';
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          gallery: {
            sessionCode: 'CL-261208-9999',
            frameName: 'Classic Blue',
            createdAt: Date.now(),
            completedAt: Date.now(),
            expiresAt,
            uploadStatus: 'ready',
            galleryStatus: 'active',
            assetCount: 4,
            downloadAllUrl: `/api/gallery/${token}/download-all`,
            assets: [
              {
                key: 'framed-photo',
                kind: 'framed_photo',
                badge: null,
                label: 'Foto Bingkai',
                filename: 'Framed-Photo.png',
                mimeType: 'image/png',
                size: 12000,
                url: `/api/gallery/${token}/file/framed-photo`,
                thumbnailUrl: `/api/gallery/${token}/preview/framed-photo`,
                downloadUrl: `/api/gallery/${token}/file/framed-photo?download=1`,
              },
              {
                key: 'framed-live-photo',
                kind: 'live_photo',
                badge: 'LIVE',
                label: 'Framed Live Photo',
                filename: 'Framed-Live-Photo.mp4',
                mimeType: 'video/mp4',
                size: 42000,
                url: `/api/gallery/${token}/file/framed-live-photo`,
                thumbnailUrl: null,
                downloadUrl: `/api/gallery/${token}/file/framed-live-photo?download=1`,
              },
              {
                key: 'animated-gif',
                kind: 'gif',
                badge: 'GIF',
                label: 'Animated GIF',
                filename: 'Animated-Photo.gif',
                mimeType: 'image/gif',
                size: 28000,
                url: `/api/gallery/${token}/file/animated-gif`,
                thumbnailUrl: null,
                downloadUrl: `/api/gallery/${token}/file/animated-gif?download=1`,
              },
              {
                key: 'original-001',
                kind: 'original_photo',
                badge: null,
                label: 'Foto Asli #1',
                filename: 'Photo-001.jpg',
                mimeType: 'image/jpeg',
                size: 9000,
                url: `/api/gallery/${token}/file/original-001`,
                thumbnailUrl: `/api/gallery/${token}/preview/original-001`,
                downloadUrl: `/api/gallery/${token}/file/original-001?download=1`,
              },
            ],
          },
        }),
      }),
    );

    const r1 = render(
      <MemoryRouter initialEntries={[`/gallery/${token}`]}>
        <Routes>
          <Route path="/gallery/:secureToken" element={<GalleryPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('private-gallery-page')).toBeInTheDocument();
    expect(screen.getByTestId('gallery-session-code')).toHaveTextContent('CL-261208-9999');
    expect(screen.getByTestId('gallery-download-all-btn')).toHaveAttribute(
      'href',
      `/api/gallery/${token}/download-all`,
    );
    expect(screen.getByTestId('gallery-counter')).toHaveTextContent('1/4');
    expect(screen.getByTestId('gallery-main-image')).toHaveAttribute(
      'src',
      `/api/gallery/${token}/file/framed-photo`,
    );
    expect(screen.getByTestId('gallery-thumb-framed-photo').querySelector('img')).toHaveAttribute(
      'src',
      `/api/gallery/${token}/preview/framed-photo`,
    );
    expect(
      document.querySelector(`img[src="/api/gallery/${token}/file/animated-gif"]`),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId('gallery-thumb-animated-gif').querySelector('img'),
    ).not.toBeInTheDocument();

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
    fireEvent.click(screen.getByTestId('gallery-access-btn'));
    expect(await screen.findByRole('dialog', { name: /link & qr galeri/i })).toBeInTheDocument();
    expect(await screen.findByTestId('gallery-access-qr')).toHaveAttribute('src');
    fireEvent.click(screen.getByRole('button', { name: /salin link galeri/i }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());

    // Navigate to item #2 (Framed Live Photo MP4) -> renders <video> player
    fireEvent.click(screen.getByTestId('gallery-next-btn'));
    expect(screen.getByTestId('gallery-counter')).toHaveTextContent('2/4');
    expect(screen.getByTestId('gallery-main-video')).toBeInTheDocument();

    // Navigate to item #3 (Animated GIF)
    fireEvent.click(screen.getByTestId('gallery-next-btn'));
    expect(screen.getByTestId('gallery-counter')).toHaveTextContent('3/4');
    expect(screen.getByTestId('gallery-main-image')).toHaveAttribute(
      'src',
      `/api/gallery/${token}/file/animated-gif`,
    );
    r1.unmount();

    // Expired gallery (HTTP 410) displays exact Indonesian expiry message
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 410,
        json: async () => ({
          expired: true,
          error: 'Masa penyimpanan foto telah berakhir. Galeri ini sudah tidak tersedia.',
        }),
      }),
    );

    render(
      <MemoryRouter initialEntries={[`/gallery/${token}`]}>
        <Routes>
          <Route path="/gallery/:secureToken" element={<GalleryPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('gallery-expired-view')).toHaveTextContent(
        'Masa penyimpanan foto telah berakhir. Galeri ini sudah tidak tersedia.',
      );
    });
  });
});

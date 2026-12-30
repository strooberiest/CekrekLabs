import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HomePage } from '../pages/HomePage';
import { PaymentPage } from '../pages/PaymentPage';
import { FramesPage } from '../pages/FramesPage';
import { ReviewPage } from '../pages/ReviewPage';
import { PaidSessionGuard } from '../components/PaidSessionGuard';
import { SessionTimerBadge } from '../components/SessionTimerBadge';
import {
  computeSignedRemainingSeconds,
  formatRemainingSeconds,
} from '../features/packages/packages';
import { useSessionStore } from '../state/session';
import { useIdolStore } from '../features/idols/store/idolStore';
import type { CapturedPhoto } from '../types/frame';

vi.mock('../scene/SceneRoot', () => ({
  SceneRoot: () => null,
}));

function makeTestPhoto(idx: number): CapturedPhoto {
  return {
    id: `pkg-photo-${idx}`,
    dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    originalDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    originalMimeType: 'image/jpeg',
    originalWidth: 640,
    originalHeight: 480,
    width: 640,
    height: 480,
    mirrored: false,
    source: 'camera',
    capturedAt: Date.now(),
  };
}

describe('Homepage 40–60 px/s Filter Wall, /payment QRIS Page & PaidSessionGuard', () => {
  beforeEach(() => {
    sessionStorage.clear();
    useSessionStore.getState().resetSession();
    useIdolStore.getState().resetIdolSession();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders non-interactive 6-column alternating filter wall slowed to ~40–60 px/s (20–29s cycle) and routes Mulai to /payment without starting timer', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/payment" element={<div data-testid="payment-route">Payment</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('package-panel-basic')).toHaveTextContent('Mulai');
    expect(screen.getByTestId('package-panel-basic')).toHaveTextContent('Tanpa Filter');
    expect(screen.getByTestId('package-panel-basic')).toHaveTextContent('Rp27.000');

    expect(screen.getByTestId('package-panel-premium')).toHaveTextContent('Mulai');
    expect(screen.getByTestId('package-panel-premium')).toHaveTextContent('Dengan Filter');
    expect(screen.getByTestId('package-panel-premium')).toHaveTextContent('Rp30.000');

    // Clear upfront session & overtime policy visible on homepage before payment
    const policy = screen.getByTestId('home-overtime-policy');
    expect(policy).toHaveTextContent('Durasi sesi 10 menit.');
    expect(policy).toHaveTextContent('Toleransi tambahan waktu 5 menit.');
    expect(policy).toHaveTextContent('Penggunaan lebih dari 15 menit dikenakan biaya tambahan Rp5.000.');
    expect(policy).toHaveTextContent('Biaya tambahan wajib dilunasi sebelum mencetak foto.');

    const bgWall = screen.getByTestId('animated-filter-background');
    expect(bgWall.className).toContain('pointer-events-none');
    expect(within(bgWall).queryAllByRole('button')).toHaveLength(0);
    expect(screen.getAllByRole('button')).toHaveLength(2);

    const durations = new Set<string>();
    for (let col = 1; col <= 6; col++) {
      const colEl = screen.getByTestId(`filter-column-${col}`);
      const expectedDir = col % 2 === 1 ? 'up' : 'down';
      expect(colEl.dataset.direction).toBe(expectedDir);
      const trackEl = colEl.firstElementChild as HTMLElement;
      expect(trackEl.children).toHaveLength(2);
      const durSec = parseFloat(trackEl.style.animationDuration);
      // ~1,200px column height / 20–29s = ~41–60 px/s!
      expect(durSec).toBeGreaterThanOrEqual(20);
      expect(durSec).toBeLessThanOrEqual(29);
      durations.add(trackEl.style.animationDuration);
    }
    expect(durations.size).toBe(6);

    fireEvent.click(screen.getByTestId('start-premium-btn'));
    expect(screen.getByTestId('payment-route')).toBeInTheDocument();
    expect(useSessionStore.getState().selectedPackage).toBeNull();
    expect(useSessionStore.getState().pendingPackageId).toBe('PREMIUM');
  });

  it.each(['retry', 'unmount'] as const)('QRIS cookie handshake (%s): preserves paid proof on failure and never bypasses the protected frame route', async (scenario) => {
    let finishActivation: (() => void) | undefined;
    let pollStatus: 'pending' | 'succeeded' = 'pending';
    let sessionCookieEstablished = false;
    let activationAttempts = 0;
    const expiresAtMs = Date.now() + 5 * 60 * 1000;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/payments/session/activate') {
        activationAttempts++;
        if (activationAttempts === 1) return { ok: false, status: 503, json: async () => ({}) };
        if (scenario === 'unmount') await new Promise<void>(resolve => { finishActivation = resolve; });
        sessionCookieEstablished = true;
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (url === '/api/payments/session/verify') {
        return { ok: true, status: 200, json: async () => ({ paymentEnabled: true, valid: sessionCookieEstablished, session: sessionCookieEstablished ? { orderId: 'ord_test_qris_01' } : undefined, reason: sessionCookieEstablished ? undefined : 'unpaid' }) };
      }
      if (url.includes('/api/payments/config')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            paymentEnabled: true,
            mode: 'test',
            fintarConfigured: true,
            webhookConfigured: true,
            paymentExpiryMinutes: 5,
            packages: {
              BASIC: { packageId: 'BASIC', name: 'Paket Tanpa Filter', itemName: 'Basic', price: 27000, durationSeconds: 600, filterEnabled: false },
              PREMIUM: { packageId: 'PREMIUM', name: 'Paket Dengan Filter', itemName: 'Premium', price: 30000, durationSeconds: 600, filterEnabled: true },
            },
          }),
        };
      }
      if (url.includes('/api/payments/orders') && !url.includes('ord_')) {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            reusedPaidOrder: false,
            reusedPendingOrder: false,
            orderAccessToken: 'tok_order_access_123',
            order: {
              orderId: 'ord_test_qris_01',
              externalId: 'CL-PREMIUM-12345',
              fintarTransactionId: 'payreq_sandbox_01',
              packageId: 'PREMIUM',
              packageName: 'Paket Dengan Filter',
              amount: 30000,
              currency: 'IDR',
              durationSeconds: 900,
              filterEnabled: true,
              mode: 'test',
              status: 'pending',
              qrString: '00020101021226670016COM.FINTAR.WWW01189360091800000300005204599953033605405300005802ID5910CEKREKLABS6007JAKARTA6304ABCD',
              instructions: {
                title: 'Cara Bayar QRIS Fintar',
                steps: ['Buka m-banking / e-wallet', 'Scan QRIS CekrekLabs'],
              },
              expiresAt: new Date(expiresAtMs).toISOString(),
              expiresAtMs,
              paidAt: null,
              sessionConsumed: false,
              latePaidNeedsRecovery: false,
              customer: { name: 'Riani Putri', email: 'riani@example.com', phone: null },
            },
          }),
        };
      }
      if (url.includes('/api/payments/orders/ord_test_qris_01')) {
        const now = Date.now();
        return {
          ok: true,
          status: 200,
          json: async () => ({
            order: {
              orderId: 'ord_test_qris_01',
              externalId: 'CL-PREMIUM-12345',
              fintarTransactionId: 'payreq_sandbox_01',
              packageId: 'PREMIUM',
              packageName: 'Paket Dengan Filter',
              amount: 30000,
              currency: 'IDR',
              durationSeconds: 900,
              filterEnabled: true,
              mode: 'test',
              status: pollStatus,
              qrString: pollStatus === 'pending' ? '00020101021226670016COM.FINTAR.WWW' : null,
              instructions: { title: 'Cara Bayar QRIS Fintar', steps: ['Scan QRIS'] },
              expiresAt: new Date(expiresAtMs).toISOString(),
              expiresAtMs,
              paidAt: pollStatus === 'succeeded' ? new Date(now).toISOString() : null,
              sessionConsumed: false,
              latePaidNeedsRecovery: false,
              customer: { name: 'Riani Putri', email: 'riani@example.com', phone: null },
              ...(pollStatus === 'succeeded'
                ? {
                  unlockedSession: {
                    sessionId: 'bp-paid-session-01',
                    packageId: 'PREMIUM',
                    price: 30000,
                    durationSeconds: 900,
                    filterEnabled: true,
                    orderId: 'ord_test_qris_01',
                    externalId: 'CL-PREMIUM-12345',
                    fintarTransactionId: 'payreq_sandbox_01',
                    paidSessionToken: 'paid_tok_secret_01',
                    sessionStartedAt: now,
                    sessionExpiresAt: now + 900_000,
                    customerName: 'Riani Putri',
                    customerEmail: 'riani@example.com',
                    customerPhone: null,
                  },
                }
                : {}),
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('EventSource', undefined);

    const view = render(
      <MemoryRouter initialEntries={['/payment?pkg=PREMIUM']}>
        <Routes>
          <Route path="/payment" element={<PaymentPage />} />
          <Route path="/frames" element={<PaidSessionGuard><div data-testid="frames-unlocked">Frames Unlocked</div></PaidSessionGuard>} />
        </Routes>
      </MemoryRouter>,
    );

    // NO customer form — dynamic QRIS auto-generates immediately on mount + privacy notice is visible!
    expect(screen.queryByTestId('payment-customer-form')).toBeNull();
    expect(await screen.findByTestId('payment-qris-active')).toBeInTheDocument();
    expect(screen.getByTestId('fintar-sandbox-badge')).toBeInTheDocument();
    expect(screen.getByTestId('payment-package-price')).toHaveTextContent('Rp30.000');
    expect(screen.getByTestId('payment-privacy-notice')).toHaveTextContent(/7 hari/i);
    expect(screen.getByTestId('payment-status-pending')).toHaveTextContent('Menunggu Pembayaran');
    expect(screen.getByTestId('qris-white-frame')).toHaveStyle({ backgroundColor: '#FFFFFF' });
    const qrImg = await screen.findByTestId('dynamic-qris-image');
    expect(qrImg.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(screen.queryByRole('button', { name: /saya sudah bayar/i })).toBeNull();
    expect(useSessionStore.getState().selectedPackage).toBeNull();

    // Pending status MUST NOT unlock session
    await act(async () => {
      fireEvent.click(screen.getByTestId('check-payment-status-btn'));
    });
    expect(useSessionStore.getState().selectedPackage).toBeNull();

    // Simulate backend receiving verified Fintar `payment.paid` (status === 'succeeded')
    pollStatus = 'succeeded';
    await act(async () => {
      fireEvent.click(screen.getByTestId('check-payment-status-btn'));
    });

    expect(await screen.findByTestId('payment-success-panel')).toHaveTextContent(
      'Pembayaran Berhasil!',
    );
    expect(await screen.findByTestId('retry-paid-session-btn')).toBeInTheDocument();
    expect(useSessionStore.getState().selectedPackage).toBeNull();
    expect(screen.queryByTestId('frames-unlocked')).toBeNull();
    // Back cannot discard a paid order or cause a new charge after handshake failure.
    fireEvent.click(screen.getByRole('button', { name: /kembali/i }));
    expect(sessionStorage.getItem('cekreklabs:pending-payment-order:v1')).not.toBeNull();
    expect(screen.getByTestId('payment-success-panel')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByTestId('retry-paid-session-btn')); });
    if (scenario === 'unmount') {
      expect(finishActivation).toBeDefined();
      view.unmount();
      await act(async () => { finishActivation?.(); });
      expect(useSessionStore.getState().selectedPackage).toBeNull();
      expect(sessionStorage.getItem('cekreklabs:pending-payment-order:v1')).not.toBeNull();
      return;
    }
    await waitFor(() => expect(useSessionStore.getState().selectedPackage?.paymentStatus).toBe('paid'));
    expect(activationAttempts).toBe(2);
    const unlockedPkg = useSessionStore.getState().selectedPackage;
    expect(unlockedPkg?.packageId).toBe('PREMIUM');
    expect(unlockedPkg?.paymentStatus).toBe('paid');
    expect(unlockedPkg?.expiresAt).toBeGreaterThan(Date.now());

    await waitFor(
      () => {
        expect(screen.getByTestId('frames-unlocked')).toBeInTheDocument();
      },
      { timeout: 2500 },
    );
  }, 15_000);

  it('blocks direct URL access to /booth via PaidSessionGuard when unpaid and enforces BASIC filter lock in ReviewPage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ paymentEnabled: true, valid: false, reason: 'unpaid' }),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/booth']}>
        <Routes>
          <Route path="/" element={<div data-testid="redirected-home">Home</div>} />
          <Route
            path="/booth"
            element={
              <PaidSessionGuard>
                <div data-testid="protected-booth">Booth</div>
              </PaidSessionGuard>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('redirected-home')).toBeInTheDocument();
    expect(screen.queryByTestId('protected-booth')).toBeNull();

    // Verify BASIC package hides & blocks Filters tab in ReviewPage
    const now = Date.now();
    useSessionStore.getState().activatePaidSession({
      sessionId: 'bp-basic-01',
      packageId: 'BASIC',
      price: 27000,
      durationSeconds: 600,
      filterEnabled: false,
      orderId: 'ord_basic_01',
      externalId: 'CL-BASIC-01',
      fintarTransactionId: 'payreq_basic_01',
      paidSessionToken: 'tok_basic_01',
      sessionStartedAt: now,
      sessionExpiresAt: now + 600_000,
    });

    useSessionStore.getState().setFilter('bw');
    expect(useSessionStore.getState().filter).toBe('normal');

    useSessionStore.getState().selectFrame('blue-basic');
    for (let i = 0; i < 4; i++) {
      useSessionStore.getState().setPhotoForSlot(i, makeTestPhoto(i));
    }

    render(
      <MemoryRouter initialEntries={['/review']}>
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Basic package shows Filter tab with lock icon, opens locked panel with all thumbnails visible & UNLOCK +5K CTA
    const filterTabBtn = screen.getByRole('button', { name: /^filter$/i });
    expect(filterTabBtn).toBeInTheDocument();
    expect(screen.getByTestId('filter-tab-lock-icon')).toBeInTheDocument();
    fireEvent.click(filterTabBtn);
    expect(screen.getByTestId('filter-locked-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('unlock-filters-cta')).toBeInTheDocument();
    expect(useSessionStore.getState().filter).toBe('normal');
  });

  it('displays large top-right LEGO timer with WAKTU SESI / LEWAT WAKTU, signed negative overtime (-00:01, -01:00, -05:00), color transitions, and permanent stop', () => {
    // 0) Exact signed countdown formatting verification
    const baseExp = 1_700_000_000_000;
    expect(formatRemainingSeconds(computeSignedRemainingSeconds(baseExp, baseExp - 900_000))).toBe('15:00');
    expect(formatRemainingSeconds(computeSignedRemainingSeconds(baseExp, baseExp - 1_000))).toBe('00:01');
    expect(formatRemainingSeconds(computeSignedRemainingSeconds(baseExp, baseExp))).toBe('00:00');
    expect(formatRemainingSeconds(computeSignedRemainingSeconds(baseExp, baseExp + 1_000))).toBe('-00:01');
    expect(formatRemainingSeconds(computeSignedRemainingSeconds(baseExp, baseExp + 60_000))).toBe('-01:00');
    expect(formatRemainingSeconds(computeSignedRemainingSeconds(baseExp, baseExp + 300_000))).toBe('-05:00');

    const now = Date.now();
    // 1) Start at >3 min remaining -> yellow brick, label WAKTU SESI, no toast
    useSessionStore.getState().activatePaidSession({
      sessionId: 'bp-timer-01',
      packageId: 'PREMIUM',
      price: 30000,
      durationSeconds: 900,
      filterEnabled: true,
      orderId: 'ord_timer_01',
      externalId: 'CL-TIMER-01',
      fintarTransactionId: 'payreq_timer_01',
      paidSessionToken: 'tok_timer_01',
      sessionStartedAt: now,
      sessionExpiresAt: now + 900_000,
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/frames']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );

    const badgeYellow = screen.getByTestId('session-timer-badge');
    expect(badgeYellow).toHaveAttribute('data-timer-tone', 'yellow');
    expect(badgeYellow).toHaveAttribute('data-overtime', 'false');
    expect(screen.getByTestId('session-timer-label')).toHaveTextContent('WAKTU SESI');
    expect(screen.getByTestId('session-timer-digits')).toHaveTextContent(/1[45]:[0-5]\d/);
    expect(screen.queryByTestId('session-timer-5min-toast')).toBeNull();
    unmount();

    // 2) <= 5 min (295s) -> triggers 5-min toast once, still yellow (> 3 min)
    useSessionStore.getState().syncSessionTimerFromBackend({
      sessionStartedAt: now - 605_000,
      sessionExpiresAt: now + 295_000,
      timerStoppedAt: null,
    });
    const r5 = render(
      <MemoryRouter initialEntries={['/booth']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('session-timer-badge')).toHaveAttribute('data-timer-tone', 'yellow');
    expect(screen.getByTestId('session-timer-5min-toast')).toHaveTextContent(/5 menit/i);
    r5.unmount();

    // 3) <= 3 min (170s) -> orange brick
    useSessionStore.getState().syncSessionTimerFromBackend({
      sessionStartedAt: now - 730_000,
      sessionExpiresAt: now + 170_000,
      timerStoppedAt: null,
    });
    const r3 = render(
      <MemoryRouter initialEntries={['/review']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('session-timer-badge')).toHaveAttribute('data-timer-tone', 'orange');
    expect(screen.getByTestId('session-timer-label')).toHaveTextContent('WAKTU SESI');
    r3.unmount();

    // 4) <= 1 min (45s) -> red brick, still WAKTU SESI
    useSessionStore.getState().syncSessionTimerFromBackend({
      sessionStartedAt: now - 855_000,
      sessionExpiresAt: now + 45_000,
      timerStoppedAt: null,
    });
    const r1 = render(
      <MemoryRouter initialEntries={['/review']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('session-timer-badge')).toHaveAttribute('data-timer-tone', 'red');
    expect(screen.getByTestId('session-timer-label')).toHaveTextContent('WAKTU SESI');
    r1.unmount();

    // 5) Overtime (-01:05) -> stays red, switches label to LEWAT WAKTU, NO red vignette yet (< -02:00)
    useSessionStore.getState().syncSessionTimerFromBackend({
      sessionStartedAt: now - 665_000,
      sessionExpiresAt: now - 65_000,
      timerStoppedAt: null,
    });
    const rOver = render(
      <MemoryRouter initialEntries={['/frames']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('session-timer-badge')).toHaveAttribute('data-timer-tone', 'red');
    expect(screen.getByTestId('session-timer-badge')).toHaveAttribute('data-overtime', 'true');
    expect(screen.getByTestId('session-timer-label')).toHaveTextContent('LEWAT WAKTU');
    expect(screen.getByTestId('session-timer-digits')).toHaveTextContent(/-01:0[56]/);
    expect(screen.queryByTestId('overtime-red-vignette')).toBeNull();
    rOver.unmount();

    // 5b) Overtime at -02:05 (>= 120s) -> Red Vignette Warning appears with pointer-events-none, NO modal yet (<= -05:00)
    useSessionStore.getState().syncSessionTimerFromBackend({
      sessionStartedAt: now - 725_000,
      sessionExpiresAt: now - 125_000,
      timerStoppedAt: null,
    });
    const rVig = render(
      <MemoryRouter initialEntries={['/booth']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    const vignette = screen.getByTestId('overtime-red-vignette');
    expect(vignette.className).toContain('pointer-events-none');
    expect(screen.queryByTestId('overtime-payment-modal')).toBeNull();
    rVig.unmount();

    // 5c) Overtime settled (paid) -> Red Vignette disappears while negative timer stays visible!
    useSessionStore.getState().setOvertimePaymentState({ overtimePaymentStatus: 'paid' });
    const rPaidOt = render(
      <MemoryRouter initialEntries={['/review']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('overtime-red-vignette')).toBeNull();
    expect(screen.getByTestId('session-timer-badge')).toHaveAttribute('data-overtime', 'true');
    rPaidOt.unmount();

    // 6) Hidden on /send-photo and /thank-you
    const rSend = render(
      <MemoryRouter initialEntries={['/send-photo']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('session-timer-badge')).toBeNull();
    rSend.unmount();

    // 7) Permanently stopped on Print confirmation -> hidden even on /review
    useSessionStore.getState().stopSessionTimer();
    expect(useSessionStore.getState().selectedPackage?.timerStoppedAt).toBeTruthy();
    const rStopped = render(
      <MemoryRouter initialEntries={['/review']}>
        <SessionTimerBadge />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('session-timer-badge')).toBeNull();
    rStopped.unmount();
  });

  it('never terminates session or shows red expiry banner during overtime on /frames and /review', async () => {
    const now = Date.now();
    useSessionStore.getState().activatePaidSession({
      sessionId: 'bp-overtime-01',
      packageId: 'PREMIUM',
      price: 30000,
      durationSeconds: 900,
      filterEnabled: true,
      orderId: 'ord_over_01',
      externalId: 'CL-OVER-01',
      fintarTransactionId: 'payreq_over_01',
      paidSessionToken: 'tok_over_01',
      sessionStartedAt: now - 1_020_000,
      sessionExpiresAt: now - 120_000,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          paymentEnabled: true,
          valid: true,
          session: {
            sessionId: 'bp-overtime-01',
            packageId: 'PREMIUM',
            price: 30000,
            durationSeconds: 900,
            filterEnabled: true,
            orderId: 'ord_over_01',
            externalId: 'CL-OVER-01',
            fintarTransactionId: 'payreq_over_01',
            sessionStartedAt: now - 1_020_000,
            sessionExpiresAt: now - 120_000,
            timerStoppedAt: null,
            overtimeSeconds: 120,
            isOvertime: true,
          },
        }),
      }),
    );

    // 1) /frames remains accessible via PaidSessionGuard with ZERO expiry banner
    const rFrames = render(
      <MemoryRouter initialEntries={['/frames']}>
        <Routes>
          <Route path="/" element={<div data-testid="bounced-home">Home</div>} />
          <Route
            path="/frames"
            element={
              <PaidSessionGuard>
                <FramesPage />
              </PaidSessionGuard>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('bounced-home')).toBeNull();
    expect(screen.queryByTestId('frames-timeout-banner')).toBeNull();
    rFrames.unmount();

    // 2) /review keeps editing + Cetak Foto unlocked during tolerance window (-02:00 <= -05:00)
    useSessionStore.getState().selectFrame('blue-basic');
    for (let i = 0; i < 4; i++) {
      useSessionStore.getState().setPhotoForSlot(i, makeTestPhoto(i));
    }

    const rTol = render(
      <MemoryRouter initialEntries={['/review']}>
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('review-timeout-banner')).toBeNull();
    expect(screen.getByRole('button', { name: /cetak foto/i })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /^filter$/i })).not.toBeDisabled();
    rTol.unmount();

    // 3) Past -05:00 (> 15 min total) & unpaid -> NON-BLOCKING: customer can still finish editing & proceed to /complete (where print & QR gallery stay locked!)
    useSessionStore.getState().syncSessionTimerFromBackend({
      sessionStartedAt: now - 920_000,
      sessionExpiresAt: now - 320_000,
      timerStoppedAt: null,
      overtimePaymentStatus: 'required',
    });

    const rNonBlocking = render(
      <MemoryRouter initialEntries={['/review']}>
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('overtime-payment-modal')).toBeNull();
    expect(screen.getByRole('button', { name: /cetak foto/i })).not.toBeDisabled();
    rNonBlocking.unmount();

    // 4) Once overtime fee is PAID -> Cetak Foto unlocks immediately without resetting session!
    useSessionStore.getState().setOvertimePaymentState({ overtimePaymentStatus: 'paid' });
    render(
      <MemoryRouter initialEntries={['/review']}>
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /cetak foto/i })).not.toBeDisabled();
  });

  it('aligns right payment card to top (no justify-center gap) and supports unified physical keyboard + touchscreen keypad CASH input', async () => {
    let redeemCalls = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/api/catalog/sync')) {
        return new Response(
          JSON.stringify({ publicSettings: { qrisEnabled: true, cashEnabled: true } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/payments/config')) {
        return new Response(
          JSON.stringify({
            paymentEnabled: true,
            mode: 'test',
            packages: {
              BASIC: { packageId: 'BASIC', name: 'Tanpa Filter', price: 27000, durationSeconds: 600, filterEnabled: false },
              PREMIUM: { packageId: 'PREMIUM', name: 'Dengan Filter', price: 30000, durationSeconds: 600, filterEnabled: true },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/payments/cash/redeem')) {
        redeemCalls += 1;
        return new Response(
          JSON.stringify({ ok: false, error: 'Kode pembayaran tidak valid.' }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'skip' }), { status: 500 });
    });

    try {
      render(
        <MemoryRouter initialEntries={['/payment?pkg=BASIC']}>
          <Routes>
            <Route path="/payment" element={<PaymentPage />} />
          </Routes>
        </MemoryRouter>,
      );

      const cashTab = await screen.findByTestId('payment-tab-cash');
      // Verify right card is top-aligned (`justify-start`), NEVER `justify-center`
      const rightCard = cashTab.closest('div[class*="lg:col-span-7"]');
      expect(rightCard?.className).toContain('justify-start');
      expect(rightCard?.className).not.toContain('justify-center');

      fireEvent.click(cashTab);
      const input = (await screen.findByTestId('cash-code-input')) as HTMLInputElement;

      // Type "012" + non-digits "ab" via physical keyboard, then "345" via touchscreen keypad
      fireEvent.keyDown(window, { key: '0' });
      fireEvent.keyDown(window, { key: 'a' });
      fireEvent.keyDown(window, { key: '1' });
      fireEvent.keyDown(window, { key: '2' });
      fireEvent.click(screen.getByTestId('cash-keypad-3'));
      fireEvent.click(screen.getByTestId('cash-keypad-4'));
      fireEvent.click(screen.getByTestId('cash-keypad-5'));
      expect(input.value).toBe('012345'); // Leading 0 preserved + unified state!

      // Backspace removes 1 digit, Delete clears all
      fireEvent.keyDown(window, { key: 'Backspace' });
      expect(input.value).toBe('01234');
      fireEvent.keyDown(window, { key: 'Delete' });
      expect(input.value).toBe('');

      // Enter submits once when 6 digits filled
      for (const d of ['0', '9', '8', '7', '6', '5']) {
        fireEvent.keyDown(window, { key: d });
      }
      expect(input.value).toBe('098765');
      fireEvent.keyDown(window, { key: 'Enter' });
      await waitFor(() => {
        expect(redeemCalls).toBe(1);
      });
    } finally {
      fetchMock.mockRestore();
    }
  });
});

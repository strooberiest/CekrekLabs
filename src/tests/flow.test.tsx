import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { App } from '../app/App';
import { FramesPage } from '../pages/FramesPage';
import { BoothPage } from '../pages/BoothPage';
import { ReviewPage } from '../pages/ReviewPage';
import { IdolBoothPanel } from '../features/idols/components/IdolBoothPanel';
import { useSessionStore } from '../state/session';
import { useIdolStore } from '../features/idols/store/idolStore';
import type { IdolManifest } from '../features/idols/types/idol';
import type { CapturedPhoto } from '../types/frame';

// Avoid WebGL/Three initialization in jsdom
vi.mock('../scene/SceneRoot', () => ({
  SceneRoot: () => null,
}));

const TEST_MANIFEST: IdolManifest = {
  version: 1,
  generatedAt: '2026-11-26T00:00:00Z',
  groups: [
    {
      id: 'aespa',
      name: 'aespa',
      category: 'K-Pop',
      thumbnail: '/idols/thumbnails/aespa-winter.png',
      memberCount: 1,
      members: [
        {
          id: 'winter',
          groupId: 'aespa',
          groupName: 'aespa',
          name: 'Winter',
          thumbnail: '/idols/thumbnails/aespa-winter.png',
          defaultPosition: { x: 0.74, y: 0.58, scale: 1.0, flipped: false },
          tags: ['aespa', 'winter'],
          poses: [
            {
              id: 'pose-1',
              name: 'Pose 1',
              src: '/idols/aespa/winter/pose-1.png',
              width: 391,
              height: 524,
            },
            {
              id: 'pose-2',
              name: 'Pose 2',
              src: '/idols/aespa/winter/pose-2.png',
              width: 417,
              height: 665,
            },
          ],
        },
      ],
    },
  ],
};

function makePhoto(id: string): CapturedPhoto {
  return {
    id,
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    width: 640,
    height: 480,
    mirrored: true,
    source: 'camera',
    capturedAt: Date.now(),
  };
}

const LocationEcho: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="location-path">{loc.pathname}</div>;
};

describe('Unified User Flow, Fullscreen Camera Booth & 4-Tab Photo Editor', () => {
  beforeEach(() => {
    useSessionStore.getState().resetSession();
    useIdolStore.getState().resetIdolSession();
    useIdolStore.getState().setManifest(TEST_MANIFEST);
  });

  it('renders 50/50 package split homepage without old navbar/stepper, keeps copyright footer across routes, and routes MULAI Tanpa Filter to /payment before starting 15-min timer', () => {
    window.history.pushState({}, '', '/');
    render(<App />);

    const currentYear = new Date().getFullYear();
    expect(screen.getByTestId('app-copyright').textContent).toBe(
      `© ${currentYear} Chalisa Riani Putri — CekrekLabs. All rights reserved.`,
    );
    expect(screen.queryByTestId('flow-stepper')).not.toBeInTheDocument();
    expect(screen.getByTestId('start-basic-btn')).toBeInTheDocument();
    expect(screen.getByTestId('start-premium-btn')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('start-basic-btn'));
    expect(window.location.pathname).toBe('/payment');
    // Session timer & selectedPackage MUST NOT start before verified QRIS payment succeeds
    expect(useSessionStore.getState().selectedPackage).toBeNull();
    expect(screen.queryByTestId('session-timer-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('payment-page')).toBeInTheDocument();
    expect(screen.getByTestId('app-copyright').textContent).toBe(
      `© ${currentYear} Chalisa Riani Putri — CekrekLabs. All rights reserved.`,
    );
  });

  it('routes FramesPage GUNAKAN BINGKAI INI directly to fullscreen /booth', () => {
    render(
      <MemoryRouter initialEntries={['/frames?highlight=blue-basic']}>
        <LocationEcho />
        <Routes>
          <Route path="/frames" element={<FramesPage />} />
          <Route path="/booth" element={<BoothPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const useFrameBtn = screen.getByRole('button', { name: /gunakan bingkai ini/i });
    fireEvent.click(useFrameBtn);
    expect(screen.getByTestId('location-path').textContent).toBe('/booth');
    expect(screen.getByRole('button', { name: /mulai sesi foto otomatis/i })).toBeInTheDocument();
  });

  it('renders simple BoothPage with Mirror/Idol/Back/Shutter/Preview, hides Timer & Live Photo toggles while keeping 5s timer & Live Photo active internally, and NO filter gallery', () => {
    useSessionStore.getState().selectFrame('blue-basic');

    render(
      <MemoryRouter initialEntries={['/booth']}>
        <Routes>
          <Route path="/booth" element={<BoothPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Single Nyalakan Kamera button (no duplicates)
    expect(screen.getAllByRole('button', { name: /nyalakan kamera/i })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /unggah foto/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /mulai sesi foto otomatis/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /kembali ke pilih bingkai/i })).toBeInTheDocument();

    // Timer button & Live Photo toggle MUST be hidden from UI, while active internally (5s + Live Photo ON)
    expect(screen.queryByRole('button', { name: /timer/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-photo-toggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-photo-info-pill')).not.toBeInTheDocument();
    expect(useSessionStore.getState().timerSeconds).toBe(5);
    expect(useSessionStore.getState().livePhotoEnabled).toBe(true);

    // Default camera orientation MUST be non-mirror (mirror: false, no scaleX(-1) on live video)
    expect(useSessionStore.getState().mirror).toBe(false);
    const liveVideo = document.querySelector('video');
    expect(liveVideo).toBeTruthy();
    expect(liveVideo?.style.transform).toBe('');
    const mirrorBtn = screen.getByRole('button', { name: /mirror nonaktif/i });
    fireEvent.click(mirrorBtn);
    expect(useSessionStore.getState().mirror).toBe(true);
    expect(liveVideo?.style.transform).toBe('scaleX(-1)');
    fireEvent.click(screen.getByRole('button', { name: /mirror aktif/i }));
    expect(useSessionStore.getState().mirror).toBe(false);
    expect(liveVideo?.style.transform).toBe('');

    // Live frame progress follows frame slot count dynamically (blue-basic has 3 slots)
    expect(screen.getByTestId('booth-photo-progress').textContent).toContain('FOTO 1 DARI 3');

    // Filter Gallery MUST NOT exist on /booth
    expect(screen.queryByLabelText(/cari filter/i)).not.toBeInTheDocument();

    // Floating Foto Bareng Idol opens inside camera and closes without clearing idol
    const idolBtn = screen.getByRole('button', { name: /foto bareng idol/i });
    fireEvent.click(idolBtn);
    expect(screen.getByLabelText('Pilih Grup')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Pilih Grup'), { target: { value: 'aespa' } });
    expect(useIdolStore.getState().selectedIdolId).toBe('winter');
    fireEvent.click(screen.getByRole('button', { name: /tutup panel idol/i }));
    expect(screen.queryByLabelText('Pilih Grup')).not.toBeInTheDocument();
    expect(useIdolStore.getState().selectedIdolId).toBe('winter');
  });

  it('disables optional idol overlay with notice inside panel for frames flagged with permanent idol', () => {
    render(
      <IdolBoothPanel
        slotCount={4}
        activeSlotIdx={0}
        frameSupportsIdol={false}
        frameName="Built-in Idol Sample"
        floating
      />,
    );

    expect(screen.getByText('Bingkai dengan Idol Bawaan')).toBeInTheDocument();
    expect(screen.queryByLabelText('Pilih Grup')).not.toBeInTheDocument();
  });

  it('supports inline Idol selection and transform controls synced to idolStore', () => {
    render(<IdolBoothPanel slotCount={4} activeSlotIdx={0} frameSupportsIdol />);

    const groupSelect = screen.getByLabelText('Pilih Grup');
    fireEvent.change(groupSelect, { target: { value: 'aespa' } });

    expect(useIdolStore.getState().selectedIdolId).toBe('winter');
    const zoomInput = screen.getByLabelText('Input angka Zoom Idol') as HTMLInputElement;
    expect(zoomInput.value).toBe('100');

    fireEvent.change(zoomInput, { target: { value: '145' } });
    expect(useIdolStore.getState().slotOverlays[0]?.scale).toBeCloseTo(1.45);

    const posXInput = screen.getByLabelText('Input angka posisi X Idol') as HTMLInputElement;
    fireEvent.change(posXInput, { target: { value: '42' } });
    expect(useIdolStore.getState().slotOverlays[0]?.x).toBeCloseTo(0.42);

    fireEvent.click(screen.getByRole('button', { name: 'Balik' }));
    expect(useIdolStore.getState().slotOverlays[0]?.flipped).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(useIdolStore.getState().slotOverlays[0]?.scale).toBeCloseTo(1.0);
    expect(useIdolStore.getState().slotOverlays[0]?.flipped).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Hapus Semua' }));
    expect(useIdolStore.getState().selectedIdolId).toBeNull();
  });

  it('renders 4-tab Photo Editor (/review) with Sesuaikan, Filter, Bingkai, Stiker tabs and single green CETAK FOTO button', () => {
    const store = useSessionStore.getState();
    store.selectFrame('blue-basic'); // 3 slots
    store.setPhotoForSlot(0, makePhoto('p0'));
    store.setPhotoForSlot(1, makePhoto('p1'));
    store.setPhotoForSlot(2, makePhoto('p2'));

    render(
      <MemoryRouter initialEntries={['/review']}>
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Kreasikan Fotomu!')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^cetak foto$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /download hd photo/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /print 3d/i })).not.toBeInTheDocument();

    // Default Sesuaikan tab has Basic & Detail sliders
    expect(screen.getByLabelText('Kecerahan')).toBeInTheDocument();
    expect(screen.getByLabelText('Eksposur')).toBeInTheDocument();
    expect(screen.getByLabelText('Sorotan')).toBeInTheDocument();
    expect(screen.getByLabelText('Bayangan')).toBeInTheDocument();
    expect(screen.getByLabelText('Haluskan Noise')).toBeInTheDocument();
    expect(screen.getByLabelText('Grain Film')).toBeInTheDocument();
    // Filter tab is NOT mounted while Sesuaikan is active
    expect(screen.queryByLabelText(/cari filter/i)).not.toBeInTheDocument();

    // Switch to Filter tab
    fireEvent.click(screen.getByRole('button', { name: /^filter$/i }));
    expect(screen.getByLabelText(/cari filter/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Kecerahan')).not.toBeInTheDocument();

    // Switch to Bingkai tab
    fireEvent.click(screen.getByRole('button', { name: /^bingkai$/i }));
    expect(screen.getByText(/cocok 3 foto/i)).toBeInTheDocument();

    // Switch to Stiker tab
    fireEvent.click(screen.getByRole('button', { name: /^stiker$/i }));
    expect(screen.getByLabelText(/cari stiker/i)).toBeInTheDocument();
  });
});

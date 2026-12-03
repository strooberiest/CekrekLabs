import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { computeStickerBox } from '../features/stickers/stickerGeometry';
import {
  BLOCKPHOTO_STICKER_MIME,
  extractImageUrlFromDataTransfer,
  loadStickersFromDataTransfer,
} from '../features/stickers/stickerLoader';
import { InteractiveStickerLayer } from '../features/stickers/components/InteractiveStickerLayer';
import { StickerLibraryCard } from '../features/stickers/components/StickerLibraryCard';
import { useStickerLibraryStore } from '../features/stickers/store/stickerLibraryStore';
import type { StickerManifest } from '../features/stickers/types';
import { ReviewPage } from '../pages/ReviewPage';
import { useSessionStore } from '../state/session';
import type { CapturedPhoto } from '../types/frame';

vi.mock('../scene/SceneRoot', () => ({
  SceneRoot: () => null,
}));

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

const SAMPLE_STICKER_MANIFEST: StickerManifest = {
  version: 1,
  generatedAt: '2026-11-26T00:00:00Z',
  stats: {
    totalScanned: 2,
    uniqueCount: 2,
    exactDuplicatesRemoved: 0,
    visualDuplicatesRemoved: 0,
    failed: 0,
  },
  categories: [
    {
      id: 'pastel',
      name: 'Pastel & Cute',
      tone: 'purple',
      count: 1,
      subcategories: [{ id: 'blush-pink', name: 'Blush & Pink', count: 1 }],
    },
    {
      id: 'banners',
      name: 'Banners & Text',
      tone: 'yellow',
      count: 1,
      subcategories: [{ id: 'wide-ribbons', name: 'Wide Ribbons', count: 1 }],
    },
  ],
  stickers: [
    {
      id: 'stk-0001-image-001',
      src: '/stickers/full/pastel/stk-0001-image-001.webp',
      thumb: '/stickers/thumbs/stk-0001-image-001.webp',
      w: 360,
      h: 360,
      cat: 'pastel',
      sub: 'blush-pink',
      tags: ['pastel & cute', 'blush & pink', 'transparent'],
    },
    {
      id: 'stk-0002-image-002',
      src: '/stickers/full/banners/stk-0002-image-002.webp',
      thumb: '/stickers/thumbs/stk-0002-image-002.webp',
      w: 420,
      h: 140,
      cat: 'banners',
      sub: 'wide-ribbons',
      tags: ['banners & text', 'wide ribbons', 'banner wide text'],
    },
  ],
};

describe('Sticker Geometry & DataTransfer Extraction', () => {
  it('preserves exact aspect ratio for transparent image stickers without distortion', () => {
    const wide = computeStickerBox(
      { kind: 'image', x: 0.5, y: 0.5, scale: 1, naturalWidth: 400, naturalHeight: 200 },
      1000,
      1500,
    );
    expect(wide.cx).toBe(500);
    expect(wide.cy).toBe(750);
    expect(wide.width / wide.height).toBeCloseTo(2.0, 4);

    const tall = computeStickerBox(
      { kind: 'image', x: 0.25, y: 0.8, scale: 1.5, naturalWidth: 300, naturalHeight: 600 },
      1000,
      1500,
    );
    expect(tall.width / tall.height).toBeCloseTo(0.5, 4);
  });

  it('extracts catalog drag payloads and image URLs cleanly from DataTransfer', async () => {
    const catalogDt = {
      files: [],
      items: [],
      getData: (type: string) =>
        type === BLOCKPHOTO_STICKER_MIME
          ? JSON.stringify({
              id: 'stk-0001-image-001',
              src: '/stickers/full/pastel/stk-0001-image-001.webp',
              name: 'pastel sticker',
              w: 360,
              h: 360,
            })
          : '',
    } as unknown as DataTransfer;

    const loaded = await loadStickersFromDataTransfer(catalogDt);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].catalogId).toBe('stk-0001-image-001');
    expect(loaded[0].naturalWidth).toBe(360);

    const htmlDt = {
      getData: (type: string) =>
        type === 'text/html' ? '<img src="https://example.com/a.png?v=1&amp;s=2" />' : '',
    } as unknown as DataTransfer;
    expect(extractImageUrlFromDataTransfer(htmlDt)).toBe('https://example.com/a.png?v=1&s=2');
  });
});

describe('useSessionStore Sticker Editing & Layer Ordering', () => {
  beforeEach(() => {
    useSessionStore.getState().resetSession();
  });

  it('supports adding, updating, clamping, flipping, duplicating, reordering, and undo/redo', () => {
    const store = useSessionStore.getState();
    const id1 = store.addSticker({
      kind: 'image',
      src: 'data:image/png;base64,iVBORw0KGgo=',
      name: 'First',
      naturalWidth: 100,
      naturalHeight: 100,
      x: 0.3,
      y: 0.4,
      scale: 1,
      rotation: 0,
      opacity: 1,
      flipped: false,
    });

    const id2 = store.addSticker({
      kind: 'star',
      name: 'Second',
      x: 0.6,
      y: 0.6,
      scale: 1,
      rotation: 15,
    });

    store.updateSticker(id1, { scale: 9, opacity: 0.01, rotation: 220, flipped: true }, true);
    const updated1 = useSessionStore.getState().stickers.find((s) => s.id === id1)!;
    expect(updated1.scale).toBe(3.0);
    expect(updated1.opacity).toBe(0.1);
    expect(updated1.rotation).toBe(180);
    expect(updated1.flipped).toBe(true);

    store.reorderSticker(id1, 'front');
    expect(useSessionStore.getState().stickers.map((s) => s.id)).toEqual([id2, id1]);

    store.reorderSticker(id1, 'down');
    expect(useSessionStore.getState().stickers.map((s) => s.id)).toEqual([id1, id2]);

    const dupId = store.duplicateSticker(id1);
    expect(dupId).toBeTruthy();
    expect(useSessionStore.getState().stickers).toHaveLength(3);

    store.undo();
    expect(useSessionStore.getState().stickers).toHaveLength(2);
  });
});

describe('StickerLibraryCard Component', () => {
  beforeEach(() => {
    localStorage.clear();
    useStickerLibraryStore.setState({
      manifest: SAMPLE_STICKER_MANIFEST,
      loading: false,
      error: null,
      favoriteIds: [],
      recentIds: [],
    });
  });

  it('renders categories, search, favorites, recently used, thumbnail grid without filenames, and full sticker controls', () => {
    const onAddCatalog = vi.fn();
    const onUpdate = vi.fn();
    const onDuplicate = vi.fn();
    const onReorder = vi.fn();
    const onRemove = vi.fn();

    render(
      <StickerLibraryCard
        stickers={[
          {
            id: 'stk-1',
            kind: 'image',
            src: '/stickers/full/pastel/stk-0001-image-001.webp',
            name: 'blush-pink',
            naturalWidth: 360,
            naturalHeight: 360,
            x: 0.5,
            y: 0.5,
            scale: 1,
            rotation: 0,
            opacity: 0.85,
            flipped: false,
          },
        ]}
        selectedStickerId="stk-1"
        onSelectSticker={vi.fn()}
        onAddCatalogSticker={onAddCatalog}
        onAddImageSticker={vi.fn()}
        onAddBuiltInSticker={vi.fn()}
        onUpdateSticker={onUpdate}
        onDuplicateSticker={onDuplicate}
        onReorderSticker={onReorder}
        onRemoveSticker={onRemove}
        onStatusChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Koleksi Stiker')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /semua stiker \(2\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /favorit \(0\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /terakhir dipakai \(0\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /pastel & lucu \(1\)/i })).toBeInTheDocument();

    // No long filename text shown below thumbnails
    expect(screen.queryByText(/stk-0001-image-001/i)).not.toBeInTheDocument();

    // Click thumbnail adds catalog sticker
    fireEvent.click(screen.getByRole('button', { name: /tambah stiker blush-pink/i }));
    expect(onAddCatalog).toHaveBeenCalledWith(SAMPLE_STICKER_MANIFEST.stickers[0]);

    // Favorite toggle increments Favorites count
    fireEvent.click(screen.getAllByRole('button', { name: /simpan stiker ke favorit/i })[0]);
    expect(screen.getByRole('button', { name: /favorit \(1\)/i })).toBeInTheDocument();

    // Search filters grid
    fireEvent.change(screen.getByLabelText('Cari stiker'), { target: { value: 'ribbon' } });
    expect(screen.queryByRole('button', { name: /tambah stiker blush-pink/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /tambah stiker wide-ribbons/i })).toBeInTheDocument();

    // Sticker transform controls
    fireEvent.change(screen.getByLabelText('Persentase Zoom stiker'), { target: { value: '150' } });
    expect(onUpdate).toHaveBeenCalledWith('stk-1', { scale: 1.5 }, true);

    fireEvent.click(screen.getByRole('button', { name: 'Balik' }));
    expect(onUpdate).toHaveBeenCalledWith('stk-1', { flipped: true }, true);

    fireEvent.click(screen.getByRole('button', { name: 'Duplikat' }));
    expect(onDuplicate).toHaveBeenCalledWith('stk-1');

    fireEvent.click(screen.getByRole('button', { name: 'Paling Depan' }));
    expect(onReorder).toHaveBeenCalledWith('stk-1', 'front');

    fireEvent.click(screen.getByRole('button', { name: 'Hapus' }));
    expect(onRemove).toHaveBeenCalledWith('stk-1');
  });
});

describe('Sticker X Delete Button, Automatic Unselect, Shortcuts & Canvas Zoom', () => {
  beforeEach(() => {
    useSessionStore.getState().resetSession();
    useStickerLibraryStore.setState({
      manifest: SAMPLE_STICKER_MANIFEST,
      loading: false,
      error: null,
      favoriteIds: [],
      recentIds: [],
    });
  });

  it('shows red X delete button, resize handles, and rotate handle only when selected, and deletes immediately on X click', () => {
    const onSelect = vi.fn();
    const onDelete = vi.fn();
    const stickers = [
      {
        id: 'stk-a',
        kind: 'star' as const,
        name: 'Gold Star',
        x: 0.4,
        y: 0.4,
        scale: 1,
        rotation: 25,
        opacity: 1,
        flipped: false,
      },
      {
        id: 'stk-b',
        kind: 'heart' as const,
        name: 'Red Heart',
        x: 0.7,
        y: 0.6,
        scale: 1,
        rotation: 0,
        opacity: 1,
        flipped: false,
      },
    ];

    const { rerender } = render(
      <InteractiveStickerLayer
        stickers={stickers}
        frameWidth={800}
        frameHeight={1200}
        selectedStickerId={null}
        onSelectSticker={onSelect}
        onUpdateSticker={vi.fn()}
        onDeleteSticker={onDelete}
      />,
    );

    // Unselected: handles and X button are hidden
    expect(screen.queryByRole('button', { name: /hapus stiker/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /putar stiker/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ubah ukuran stiker/i })).not.toBeInTheDocument();

    // Select first sticker -> bounding box, X delete button, rotate & resize handles appear
    rerender(
      <InteractiveStickerLayer
        stickers={stickers}
        frameWidth={800}
        frameHeight={1200}
        selectedStickerId="stk-a"
        onSelectSticker={onSelect}
        onUpdateSticker={vi.fn()}
        onDeleteSticker={onDelete}
      />,
    );

    const deleteBtn = screen.getByRole('button', { name: /hapus stiker gold star/i });
    expect(deleteBtn).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /putar stiker/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /ubah ukuran stiker/i })).toHaveLength(3);

    // Clicking red X deletes immediately without confirmation
    fireEvent.click(deleteBtn);
    expect(onDelete).toHaveBeenCalledWith('stk-a');
  });

  it('supports Canva-style unselect, keyboard shortcuts (guarded in text inputs), Undo/Redo, and 25%-300% Canvas Zoom in ReviewPage', () => {
    const store = useSessionStore.getState();
    store.selectFrame('blue-basic'); // 3 slots
    store.setPhotoForSlot(0, makePhoto('p0'));
    store.setPhotoForSlot(1, makePhoto('p1'));
    store.setPhotoForSlot(2, makePhoto('p2'));
    store.addSticker({
      kind: 'star',
      name: 'Star One',
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      opacity: 1,
      flipped: false,
    });

    render(
      <MemoryRouter initialEntries={['/review']}>
        <Routes>
          <Route path="/review" element={<ReviewPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Select sticker on canvas
    const stickerEl = screen.getByRole('button', { name: /edit stiker star one/i });
    fireEvent.click(stickerEl);
    expect(screen.getByRole('button', { name: /hapus stiker star one/i })).toBeInTheDocument();

    // Escape unselects sticker
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: /hapus stiker star one/i })).not.toBeInTheDocument();

    // Re-select sticker, then click outside canvas (e.g. header title) -> auto-unselect
    fireEvent.click(stickerEl);
    expect(screen.getByRole('button', { name: /hapus stiker star one/i })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByText('Kreasikan Fotomu!'));
    expect(screen.queryByRole('button', { name: /hapus stiker star one/i })).not.toBeInTheDocument();

    // Delete/Backspace when NO sticker is selected must NOT delete photos or stickers
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(Object.keys(useSessionStore.getState().photos)).toHaveLength(3);
    expect(useSessionStore.getState().stickers).toHaveLength(1);

    // Typing Backspace inside Stiker search input must NOT delete selected sticker
    fireEvent.click(screen.getByRole('button', { name: /^stiker$/i }));
    fireEvent.click(stickerEl);
    const searchInput = screen.getByLabelText('Cari stiker');
    fireEvent.keyDown(searchInput, { key: 'Backspace' });
    expect(useSessionStore.getState().stickers).toHaveLength(1);

    // Pressing Delete outside text input deletes selected sticker; Ctrl+Z undoes; Ctrl+Shift+Z redoes
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(useSessionStore.getState().stickers).toHaveLength(0);

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(useSessionStore.getState().stickers).toHaveLength(1);

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(useSessionStore.getState().stickers).toHaveLength(0);

    // Canvas Zoom toolbar (25% - 300% + Pas Layar)
    expect(screen.getByTestId('canvas-zoom-percent').textContent).toBe('100%');
    fireEvent.click(screen.getByRole('button', { name: /perbesar pratinjau/i }));
    expect(screen.getByTestId('canvas-zoom-percent').textContent).toBe('125%');

    const zoomSlider = screen.getByLabelText('Slider Zoom pratinjau');
    fireEvent.change(zoomSlider, { target: { value: '250' } });
    expect(screen.getByTestId('canvas-zoom-percent').textContent).toBe('250%');

    fireEvent.click(screen.getByRole('button', { name: /perkecil pratinjau/i }));
    expect(screen.getByTestId('canvas-zoom-percent').textContent).toBe('225%');

    fireEvent.click(screen.getByRole('button', { name: /pas layar/i }));
    expect(screen.getByTestId('canvas-zoom-percent').textContent).toBe('100%');
  });
});

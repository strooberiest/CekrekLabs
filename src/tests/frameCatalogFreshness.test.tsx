import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FramesPage } from '../pages/FramesPage';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('fresh Admin frame catalog on customer entry', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never renders bundled/stale frames while the latest Admin catalog is loading', async () => {
    const response = deferred<{ ok: boolean; json: () => Promise<unknown> }>();
    vi.stubGlobal('fetch', vi.fn(() => response.promise));

    render(
      <MemoryRouter initialEntries={['/frames']}>
        <FramesPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('frame-catalog-loading')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();

    await act(async () => {
      response.resolve({
        ok: true,
        json: async () => ({
          version: 99,
          publicSettings: {},
          customFrames: [
            {
              id: 'admin-latest',
              name: 'Bingkai Terbaru Admin',
              category: 'Event',
              publicUrl: '/api/admin/uploads/frames/admin-latest.png?v=99',
              width: 1200,
              height: 3600,
              printSizePreset: '2x6',
              dpi: 300,
              slots: [
                {
                  id: 'slot-1',
                  order: 1,
                  x: 0.1,
                  y: 0.1,
                  width: 0.8,
                  height: 0.25,
                  rotation: 0,
                  cropMode: 'cover',
                  maskShape: 'rect',
                  layer: 'under',
                },
              ],
              sortOrder: 0,
              isFeatured: false,
              version: 99,
            },
          ],
          filterOverrides: [],
          customStickers: [],
          customIdols: [],
        }),
      });
      await response.promise;
    });

    expect(await screen.findByText('Bingkai Terbaru Admin')).toBeInTheDocument();
    expect(screen.queryByTestId('frame-catalog-loading')).not.toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });
});

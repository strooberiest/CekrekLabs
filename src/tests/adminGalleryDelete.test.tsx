import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type AdminGalleryItem } from '../features/admin/adminApi';
import { AdminGalleriesPage } from '../pages/admin/AdminOperationsPages';

const gallery: AdminGalleryItem = {
  tokenHash: 'a'.repeat(64),
  sessionId: 'session-delete-01',
  createdAt: Date.now(),
  completedAt: Date.now(),
  expiresAt: Date.now() + 86_400_000,
  fileCount: 3,
  totalBytes: 1024,
  uploadStatus: 'ready',
  galleryStatus: 'active',
  publicUrl: 'https://example.test/gallery/token',
  localPath: '/gallery/token',
  autoDeleteScheduled: true,
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route
          element={
            <Outlet
              context={{
                user: {
                  id: 'owner-1',
                  username: 'owner',
                  displayName: 'Owner',
                  role: 'SUPER_ADMIN' as const,
                },
              }}
            />
          }
        >
          <Route path="/" element={<AdminGalleriesPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('Admin gallery deletion', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deletes exactly the selected gallery and removes it from the refreshed table', async () => {
    const list = vi
      .spyOn(adminApi, 'listGalleries')
      .mockResolvedValueOnce({ galleries: [gallery] })
      .mockResolvedValueOnce({ galleries: [] });
    const remove = vi.spyOn(adminApi, 'deleteGallery').mockResolvedValue({ ok: true });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    renderPage();
    expect(await screen.findByText(gallery.sessionId)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^hapus$/i }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith(gallery.tokenHash));
    await waitFor(() => expect(screen.queryByText(gallery.sessionId)).not.toBeInTheDocument());
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toHaveTextContent(/berhasil dihapus/i);
  });

  it('shows the server error and keeps the gallery visible when deletion fails', async () => {
    vi.spyOn(adminApi, 'listGalleries').mockResolvedValue({ galleries: [gallery] });
    vi.spyOn(adminApi, 'deleteGallery').mockRejectedValue(new Error('Penyimpanan galeri hanya-baca.'));
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    renderPage();
    expect(await screen.findByText(gallery.sessionId)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^hapus$/i }));

    expect(await screen.findByText(/hapus gagal: penyimpanan galeri hanya-baca/i)).toBeInTheDocument();
    expect(screen.getByText(gallery.sessionId)).toBeInTheDocument();
  });
});

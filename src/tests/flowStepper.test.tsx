import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FlowStepper } from '../components/FlowStepper';
import { App } from '../app/App';

// Avoid WebGL/Three initialization in jsdom
vi.mock('../scene/SceneRoot', () => ({
  SceneRoot: () => null,
}));

const LocationEcho: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="location-path">{loc.pathname}</div>;
};

function renderStepper(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LocationEcho />
      <Routes>
        <Route path="*" element={<FlowStepper />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('FlowStepper — 5 langkah alur CekrekLabs', () => {
  it('di /frames: langkah 1 aktif, langkah 2 bisa diklik, langkah 5 nonaktif', () => {
    renderStepper('/frames');

    expect(screen.getByTestId('flow-stepper')).toBeInTheDocument();
    expect(screen.getByLabelText(/langkah saat ini: pilih bingkai/i)).toHaveAttribute(
      'aria-current',
      'step',
    );
    expect(screen.getByLabelText(/berikutnya: foto booth/i)).not.toBeDisabled();
    expect(screen.getByLabelText(/belum sampai: selesai/i)).toBeDisabled();
    expect(screen.getByText(/langkah 1 dari 5/i)).toBeInTheDocument();
  });

  it('di /booth: langkah 1 selesai (centang), klik langkah 1 kembali ke /frames', () => {
    renderStepper('/booth');

    expect(screen.getByLabelText(/selesai: pilih bingkai/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/langkah saat ini: foto booth/i)).toHaveAttribute(
      'aria-current',
      'step',
    );

    fireEvent.click(screen.getByLabelText(/selesai: pilih bingkai/i));
    expect(screen.getByTestId('location-path').textContent).toBe('/frames');
  });

  it('di / (beranda): belum ada langkah aktif, langkah 1 bisa diklik, langkah 3 nonaktif', () => {
    renderStepper('/');

    expect(screen.queryByLabelText(/langkah saat ini:/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/berikutnya: pilih bingkai/i)).not.toBeDisabled();
    expect(screen.getByLabelText(/belum sampai: edit foto/i)).toBeDisabled();
    expect(screen.getByText(/belum mulai · 5 langkah/i)).toBeInTheDocument();
  });

  it('di /thank-you: langkah 1–4 selesai, langkah 5 aktif', () => {
    renderStepper('/thank-you');

    expect(screen.getByLabelText(/langkah saat ini: selesai/i)).toHaveAttribute(
      'aria-current',
      'step',
    );
    expect(screen.getByLabelText(/selesai: kirim foto/i)).toBeInTheDocument();
    expect(screen.getByText(/langkah 5 dari 5/i)).toBeInTheDocument();
  });

  it('tampil di App pada halaman alur, tapi tidak di /sample-board', () => {
    window.history.pushState({}, '', '/frames');
    const { unmount } = render(<App />);
    expect(screen.getByTestId('flow-stepper')).toBeInTheDocument();
    unmount();

    window.history.pushState({}, '', '/sample-board');
    render(<App />);
    expect(screen.queryByTestId('flow-stepper')).not.toBeInTheDocument();
  });
});

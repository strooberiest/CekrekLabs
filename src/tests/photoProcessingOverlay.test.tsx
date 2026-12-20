import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PhotoProcessingOverlay } from '../components/PhotoProcessingOverlay';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('waits for the flash before announcing that the photo is being processed', () => {
  render(<PhotoProcessingOverlay shotNumber={2} totalShots={3} />);
  act(() => void vi.advanceTimersByTime(800));
  expect(screen.queryByRole('status')).toBeNull();
  act(() => void vi.advanceTimersByTime(200));
  expect(screen.getByRole('status').textContent).toContain('Foto 2 dari 3');
  expect(screen.getByRole('status').textContent).toContain('Foto sedang diproses');
});

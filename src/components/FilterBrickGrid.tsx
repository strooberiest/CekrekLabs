import React from 'react';
import { FilterGallery } from './FilterGallery';
import type { PhotoFilterId } from '../types/frame';

interface FilterBrickGridProps {
  selected: PhotoFilterId;
  intensity?: number;
  onSelect: (id: PhotoFilterId) => void;
  onIntensityChange?: (intensity: number) => void;
  sampleImageUrl?: string | null;
  headerActions?: React.ReactNode;
  locked?: boolean;
  onUnlockClick?: () => void;
}

/**
 * Backwards-compatible wrapper delegating to the unified FilterGallery
 * (powered by the shared Canvas filter engine and `assets/example.png`).
 */
export const FilterBrickGrid: React.FC<FilterBrickGridProps> = ({
  selected,
  intensity = 100,
  onSelect,
  onIntensityChange = () => undefined,
  headerActions,
  locked = false,
  onUnlockClick,
}) => {
  return (
    <FilterGallery
      selected={selected}
      intensity={intensity}
      onSelect={onSelect}
      onIntensityChange={onIntensityChange}
      headerActions={headerActions}
      locked={locked}
      onUnlockClick={onUnlockClick}
    />
  );
};

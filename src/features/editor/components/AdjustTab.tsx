import React, { useRef } from 'react';
import { Eye, Redo2, RotateCcw, SlidersHorizontal, Sparkles, Undo2 } from 'lucide-react';
import { BrickButton, BrickCategoryButton } from '../../../components/brick-system';
import { hasActiveAdjustments } from '../../filters/adjustments';
import type { PhotoAdjustments } from '../../../types/frame';
import { id } from '../../../i18n';

interface SliderDef {
  key: keyof PhotoAdjustments;
  label: string;
  min: number;
  max: number;
  hint?: string;
}

const BASIC_SLIDERS: SliderDef[] = [
  { key: 'brightness', label: id.editor.adjust.brightness, min: -100, max: 100 },
  { key: 'exposure', label: id.editor.adjust.exposure, min: -100, max: 100 },
  { key: 'contrast', label: id.editor.adjust.contrast, min: -100, max: 100 },
  { key: 'saturation', label: id.editor.adjust.saturation, min: -100, max: 100 },
  { key: 'highlights', label: id.editor.adjust.highlights, min: -100, max: 100 },
  { key: 'shadows', label: id.editor.adjust.shadows, min: -100, max: 100 },
  { key: 'temperature', label: id.editor.adjust.temperature, min: -100, max: 100 },
];

const DETAIL_SLIDERS: SliderDef[] = [
  { key: 'sharpness', label: id.editor.adjust.sharpness, min: 0, max: 100 },
  {
    key: 'noiseReduction',
    label: id.editor.adjust.noiseReduction,
    min: 0,
    max: 100,
    hint: id.editor.adjust.noiseHint,
  },
  { key: 'filmGrain', label: id.editor.adjust.filmGrain, min: 0, max: 100 },
];

interface AdjustTabProps {
  scope: 'all' | 'slot';
  activeSlot: number;
  adjustments: PhotoAdjustments;
  comparingBefore: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onScopeChange: (scope: 'all' | 'slot') => void;
  onChangeAdjustment: (key: keyof PhotoAdjustments, value: number) => void;
  onSliderStart: () => void;
  onReset: () => void;
  onToggleCompare: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

export const AdjustTab: React.FC<AdjustTabProps> = ({
  scope,
  activeSlot,
  adjustments,
  comparingBefore,
  canUndo,
  canRedo,
  onScopeChange,
  onChangeAdjustment,
  onSliderStart,
  onReset,
  onToggleCompare,
  onUndo,
  onRedo,
}) => {
  const dirty = hasActiveAdjustments(adjustments);
  const draggingRef = useRef(false);

  const handleDragStart = () => {
    if (!draggingRef.current) {
      draggingRef.current = true;
      onSliderStart();
    }
  };

  const handleDragEnd = () => {
    draggingRef.current = false;
  };

  const renderSlider = (def: SliderDef) => {
    const val = adjustments[def.key];
    const displayVal = def.min < 0 && val > 0 ? `+${val}` : `${val}`;
    const isModified = val !== 0;

    return (
      <label
        key={def.key}
        className="flex flex-col gap-1 bg-[#054E78]/85 px-3 py-2 text-xs font-extrabold text-[#FFF9EB]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onDoubleClick={() => {
                onSliderStart();
                onChangeAdjustment(def.key, 0);
              }}
              title={id.editor.adjust.doubleClickResetTitle}
              className="cursor-pointer border-0 bg-transparent p-0 text-left text-xs font-extrabold text-[#FFF9EB]"
            >
              {def.label}
            </button>
            {def.hint && (
              <span className="hidden text-[10px] font-semibold text-[#9FD0EE] sm:inline">
                {def.hint}
              </span>
            )}
          </div>
          <span
            className={`min-w-[38px] px-1.5 py-0.5 text-center font-mono text-[11px] font-extrabold ${
              isModified ? 'bg-[#FFCC13] text-[#17222C]' : 'bg-[#033A5C] text-[#CBE6FA]'
            }`}
          >
            {displayVal}
          </span>
        </div>

        <input
          type="range"
          min={def.min}
          max={def.max}
          step={1}
          value={val}
          aria-label={def.label}
          onPointerDown={handleDragStart}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          onBlur={handleDragEnd}
          onChange={(e) => onChangeAdjustment(def.key, Number(e.target.value))}
          className="h-2 w-full cursor-pointer accent-[#FFCC13]"
        />
      </label>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Scope & Utility Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#FFF9EB]/15 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <BrickCategoryButton
            label={id.editor.adjust.applyAll}
            color="yellow"
            size="xs"
            studCount={2}
            active={scope === 'all'}
            onClick={() => onScopeChange('all')}
          />
          <BrickCategoryButton
            label={id.editor.adjust.selectedPhoto(activeSlot + 1)}
            color="purple"
            size="xs"
            studCount={2}
            active={scope === 'slot'}
            onClick={() => onScopeChange('slot')}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <BrickButton
            label={comparingBefore ? id.editor.adjust.showingOriginal : id.editor.adjust.beforeAfter}
            color="blue"
            selectable
            selected={comparingBefore}
            studCount={2}
            studRows={1}
            size="xs"
            icon={<Eye className="h-3.5 w-3.5" />}
            onClick={onToggleCompare}
          />
          <BrickButton
            label={id.common.reset}
            ariaLabel={id.editor.adjust.resetAria}
            color="red"
            studCount={2}
            studRows={1}
            size="xs"
            disabled={!dirty}
            icon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={onReset}
          />
          <BrickButton
            label=""
            ariaLabel={id.editor.adjust.undoAria}
            color="cream"
            studCount={1}
            studRows={1}
            size="xs"
            disabled={!canUndo}
            icon={<Undo2 className="h-3.5 w-3.5" />}
            onClick={onUndo}
          />
          <BrickButton
            label=""
            ariaLabel={id.editor.adjust.redoAria}
            color="cream"
            studCount={1}
            studRows={1}
            size="xs"
            disabled={!canRedo}
            icon={<Redo2 className="h-3.5 w-3.5" />}
            onClick={onRedo}
          />
        </div>
      </div>

      {/* Basic Adjustments */}
      <section aria-label={id.editor.adjust.basicTitle} className="flex flex-col gap-2">
        <h3 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-widest text-[#FFE673]">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>{id.editor.adjust.basicTitle}</span>
        </h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {BASIC_SLIDERS.map(renderSlider)}
        </div>
      </section>

      {/* Detail Adjustments */}
      <section aria-label={id.editor.adjust.detailTitle} className="flex flex-col gap-2">
        <h3 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-widest text-[#FFE673]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{id.editor.adjust.detailTitle}</span>
        </h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {DETAIL_SLIDERS.map(renderSlider)}
        </div>
      </section>
    </div>
  );
};

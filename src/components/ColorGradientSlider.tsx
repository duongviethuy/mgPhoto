import React, { useEffect, useId, useState } from 'react';

export interface ColorGradientSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  dotColor?: string;
  /** Pure CSS linear-gradient(...) string rendered directly on the track */
  gradient?: string;
  /** Show a subtle center zero tick mark when min < 0 < max */
  showCenterTick?: boolean;
  /** Default value used when double-clicking the label */
  defaultValue?: number;
  /** Optional contextual Vietnamese tooltip */
  tooltip?: string;
  disabled?: boolean;
  onChange: (val: number) => void;
  onReset?: () => void;
}

function clampAndSnap(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.max(min, Math.min(max, raw));
  const decimals = step < 1 ? Math.max(1, String(step).split('.')[1]?.length || 2) : 0;
  const snapped = Math.round(clamped / step) * step;
  return Number(snapped.toFixed(decimals));
}

function formatNumeric(val: number, min: number, step: number): string {
  const decimals = step < 1 ? Math.max(1, String(step).split('.')[1]?.length || 2) : 0;
  const fixed = decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
  if (val > 0 && min < 0) return `+${fixed}`;
  return fixed;
}

/**
 * Reusable Lightroom-style Dark Studio Color Gradient Slider for mgPhoto.
 * - Always displays the full CSS linear-gradient track even when value === 0.
 * - High-contrast bright thumb clearly legible against dark surfaces & gradients.
 * - Synchronized inline numeric input (mouse drag, direct typing, arrow keys, dbl-click reset).
 */
export const ColorGradientSlider: React.FC<ColorGradientSliderProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = '',
  dotColor,
  gradient,
  showCenterTick,
  defaultValue = 0,
  tooltip,
  disabled = false,
  onChange,
  onReset,
}) => {
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!editing) {
      setDraft(formatNumeric(value, min, step));
    }
  }, [value, min, step, editing]);

  const span = Math.max(1e-6, max - min);
  const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));
  const hasZeroCenter = (showCenterTick ?? (min < 0 && max > 0)) && min < 0 && max > 0;
  const zeroPct = hasZeroCenter ? ((0 - min) / span) * 100 : 50;
  const isModified = Math.abs(value - defaultValue) > 1e-4;

  const commitDraft = () => {
    setEditing(false);
    const cleaned = draft.replace(/[^\d.+\-]/g, '');
    const parsed = parseFloat(cleaned);
    if (Number.isFinite(parsed)) {
      const next = clampAndSnap(parsed, min, max, step);
      if (next !== value) onChange(next);
      setDraft(formatNumeric(next, min, step));
    } else {
      setDraft(formatNumeric(value, min, step));
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'Escape') {
      setEditing(false);
      setDraft(formatNumeric(value, min, step));
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const mult = e.shiftKey ? 5 : 1;
      const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * mult;
      const next = clampAndSnap(value + delta, min, max, step);
      onChange(next);
      setDraft(formatNumeric(next, min, step));
    }
  };

  const handleReset = () => {
    if (disabled) return;
    if (onReset) onReset();
    else onChange(defaultValue);
  };

  const trackBackground =
    gradient || 'linear-gradient(90deg, #374151 0%, #6B7280 50%, #9CA3AF 100%)';

  return (
    <div className={`space-y-1 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      {/* Top Row: Label + Editable Numeric Input */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <label
          htmlFor={`${uid}-range`}
          onDoubleClick={handleReset}
          className={`font-medium cursor-pointer select-none flex items-center gap-1.5 truncate transition-colors ${
            isModified ? 'text-[#F3F4F6]' : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
          }`}
          title={tooltip ? `${tooltip} (Nhấp đúp để đặt lại)` : 'Nhấp đúp để đặt về mặc định'}
        >
          {dotColor && (
            <span
              className="w-2.5 h-2.5 rounded-full inline-block shrink-0 ring-1 ring-black/15 shadow-sm"
              style={{ backgroundColor: dotColor }}
            />
          )}
          <span className="truncate">{label}</span>
          {isModified && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] shrink-0"
              aria-hidden="true"
            />
          )}
        </label>

        <div className="flex items-center shrink-0">
          <input
            id={`${uid}-num`}
            name={`${uid}-num`}
            type="text"
            inputMode="decimal"
            aria-label={`${label} value`}
            value={editing ? draft : formatNumeric(value, min, step)}
            onFocus={(e) => {
              setEditing(true);
              setDraft(String(value));
              e.currentTarget.select();
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={handleInputKeyDown}
            disabled={disabled}
            className={`w-[48px] px-1 py-0.5 text-right text-[10.5px] font-semibold tabular-nums bg-transparent hover:bg-[#262F3D] focus:bg-[#0D1117] focus:ring-1 focus:ring-[#3B82F6] rounded border border-transparent focus:border-[#3B82F6] outline-none transition-colors ${
              isModified ? 'text-[#F3F4F6]' : 'text-[#9CA3AF]'
            }`}
          />
          {suffix && (
            <span className="text-[10px] text-[#6B7280] font-medium pl-0.5 select-none">
              {suffix.trim()}
            </span>
          )}
        </div>
      </div>

      {/* Gradient Track + Accessible Native Range Input */}
      <div className="relative h-4 flex items-center">
        {/* Crisp Visual Gradient Bar (always visible, even at 0) */}
        <div
          className="w-full h-[5px] rounded-full shadow-inner ring-1 ring-white/15 pointer-events-none relative overflow-hidden"
          style={{ background: trackBackground }}
        >
          {hasZeroCenter && (
            <span
              className="absolute top-0 bottom-0 w-[1.5px] bg-white/90 shadow-[0_0_2px_rgba(0,0,0,0.9)]"
              style={{ left: `calc(${zeroPct}% - 0.75px)` }}
            />
          )}
        </div>

        {/* Native range input overlaid for smooth mouse drag + keyboard arrows */}
        <input
          id={`${uid}-range`}
          name={`${uid}-range`}
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          onDoubleClick={handleReset}
          className="color-gradient-range absolute inset-0 w-full h-full m-0 opacity-0 cursor-pointer z-10"
        />

        {/* High-Contrast Bright Visual Thumb */}
        <div
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[13px] h-[13px] rounded-full bg-[#F8FAFC] border-[2px] border-[#0B0F19] shadow-[0_1px_4px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.4)] transition-transform duration-75"
          style={{ left: `${pct}%` }}
        />
      </div>
    </div>
  );
};

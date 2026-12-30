/**
 * Các thành phần UI nền tảng dùng chung giữa các tab chỉnh sửa trong `src/components/adjust/`.
 *
 * NOTE (Hiệu năng & kiến trúc):
 * - `LiveHistogramSubscriber` được tách và bọc `React.memo` để luồng cập nhật Histogram
 *   không làm re-render toàn bộ cây thanh trượt nặng của `AdjustPanel`.
 * - `SliderRow` hỗ trợ nhập số trực tiếp, nhấp đúp để đặt lại mặc định, và hiển thị
 *   chấm xanh dương khi giá trị khác mặc định.
 */
import React, { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { createDefaultEdit } from '../../types';
import { LiveHistogram } from '../LiveHistogram';

export const EMPTY_EDIT = createDefaultEdit();

export type DevelopSectionKey =
  | 'light'
  | 'wb'
  | 'color'
  | 'sharpBasic'
  | 'curve'
  | 'hsl'
  | 'pointColor'
  | 'grading'
  | 'lut'
  | 'detail'
  | 'calibration'
  | 'colorMgmt';

export const STAGE_LABELS_VI: Record<string, string> = {
  queued: 'Đang chờ xử lý',
  analyzing_reference: 'Đang phân tích ảnh mẫu',
  decoding_raw_proxy: 'Đang giải mã RAW proxy',
  analyzing_image: 'Đang phân tích ảnh',
  generating_candidates: 'Đang tạo phương án',
  evaluating_candidates: 'Đang đánh giá phương án',
  neural_scoring: 'Đang chấm điểm bằng AI',
  refining: 'Đang tinh chỉnh',
  validating: 'Đang xác nhận kết quả',
  done: 'Hoàn tất',
  cancelled: 'Đã hủy',
};

/** Cô lập cập nhật Histogram tốc độ cao để không re-render toàn bộ cây AdjustPanel. */
export const LiveHistogramSubscriber: React.FC = React.memo(() => {
  const histogram = useAppStore((s) => s.histogram);
  return <LiveHistogram data={histogram} />;
});

export interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  dotColor?: string;
  defaultValue?: number;
  tooltip?: string;
  onChange: (val: number) => void;
  onReset?: () => void;
}

export const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = '',
  dotColor,
  defaultValue = 0,
  tooltip,
  onChange,
  onReset,
}) => {
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const isModified = Math.abs(value - defaultValue) > 1e-4;

  const formatVal = (v: number) => {
    const decimals = step < 1 ? Math.max(1, String(step).split('.')[1]?.length || 2) : 0;
    const fixed = decimals > 0 ? v.toFixed(decimals) : String(Math.round(v));
    return v > 0 && min < 0 ? `+${fixed}` : fixed;
  };

  useEffect(() => {
    if (!editing) setDraft(formatVal(value));
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    const parsed = parseFloat(draft.replace(/[^\d.+\-]/g, ''));
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(min, Math.min(max, parsed));
      const snapped = Number((Math.round(clamped / step) * step).toFixed(step < 1 ? 2 : 0));
      if (snapped !== value) onChange(snapped);
      setDraft(formatVal(snapped));
    } else {
      setDraft(formatVal(value));
    }
  };

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <label
          htmlFor={uid}
          onDoubleClick={onReset}
          className={`font-medium cursor-pointer select-none flex items-center gap-1.5 truncate transition-colors ${
            isModified ? 'text-[#F3F4F6]' : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
          }`}
          title={tooltip ? `${tooltip} (Nhấp đúp để đặt lại)` : 'Nhấp đúp để đặt về mặc định'}
        >
          {dotColor && (
            <span
              className="w-2.5 h-2.5 rounded-full inline-block shrink-0 ring-1 ring-black/15"
              style={{ backgroundColor: dotColor }}
            />
          )}
          <span className="truncate">{label}</span>
          {isModified && (
            <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] shrink-0" aria-hidden="true" />
          )}
        </label>
        <div className="flex items-center shrink-0">
          <input
            id={`${uid}-num`}
            name={`${uid}-num`}
            type="text"
            inputMode="decimal"
            aria-label={`${label} value`}
            value={editing ? draft : formatVal(value)}
            onFocus={(e) => {
              setEditing(true);
              setDraft(String(value));
              e.currentTarget.select();
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                setEditing(false);
                setDraft(formatVal(value));
                e.currentTarget.blur();
              }
            }}
            className={`w-[44px] px-1 py-0.5 text-right text-[10.5px] font-semibold tabular-nums bg-transparent hover:bg-[#262F3D] focus:bg-[#0D1117] focus:ring-1 focus:ring-[#3B82F6] rounded border border-transparent focus:border-[#3B82F6] outline-none transition-colors ${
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
      <input
        id={uid}
        name={uid}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onDoubleClick={onReset}
        className="studio-slider"
      />
    </div>
  );
};

export interface AccordionHeaderProps {
  id: DevelopSectionKey;
  title: string;
  icon: React.ReactNode;
  badge?: string;
  modified?: boolean;
  isOpen: boolean;
  onToggle: (id: DevelopSectionKey) => void;
}

/** Tiêu đề nhóm gấp/mở (Accordion) dùng thống nhất cho tab Cơ bản và Nâng cao. */
export const AccordionHeader: React.FC<AccordionHeaderProps> = ({
  id,
  title,
  icon,
  badge,
  modified,
  isOpen,
  onToggle,
}) => (
  <button
    onClick={() => onToggle(id)}
    aria-expanded={isOpen}
    className="w-full flex items-center justify-between px-3.5 py-2.5 bg-[var(--panel-elevated)]/65 hover:bg-[var(--surface-hover)] text-left transition-colors"
  >
    <span className="flex items-center gap-2 text-[12px] font-bold text-[var(--text-primary)]">
      {isOpen ? (
        <ChevronDown className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
      ) : (
        <ChevronRight className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
      )}
      {icon}
      <span>{title}</span>
      {modified && (
        <span
          className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0"
          title="Nhóm này đang có chỉnh sửa"
        />
      )}
    </span>
    {badge && (
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--input-bg)] border border-[var(--border)] text-[#60a5fa]">
        {badge}
      </span>
    )}
  </button>
);

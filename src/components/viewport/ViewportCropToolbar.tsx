/**
 * Thanh công cụ Cắt & Xoay ảnh (`ViewportCropToolbar`) và lưới bố cục SVG (`ViewportCropGuideOverlay`).
 *
 * NOTE:
 * - Tách riêng khỏi `ImageViewport` để chế độ Cắt ảnh gọn gàng, dễ mở rộng thêm tỉ lệ mới.
 */
import React from 'react';
import { RotateCcw, RotateCw } from 'lucide-react';

export type CropGuideType = 'thirds' | 'diagonal' | 'none';

interface ViewportCropToolbarProps {
  rotateDeg: number;
  cropGuide: CropGuideType;
  onRotate: (nextDeg: number) => void;
  onApplyAspectCrop: (ratio: number | null) => void;
  onChangeCropGuide: (g: CropGuideType) => void;
  onDone: () => void;
}

export const ViewportCropToolbar: React.FC<ViewportCropToolbarProps> = ({
  rotateDeg,
  cropGuide,
  onRotate,
  onApplyAspectCrop,
  onChangeCropGuide,
  onDone,
}) => (
  <div
    onMouseDown={(e) => e.stopPropagation()}
    className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#161B22]/95 backdrop-blur border border-[#364152] shadow-2xl rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-[#E5E7EB] whitespace-nowrap"
  >
    <span className="font-semibold text-[#F3F4F6] mr-1">Cắt &amp; Xoay:</span>
    <button
      onClick={() => onRotate((rotateDeg - 90) % 360)}
      className="p-1.5 rounded-lg hover:bg-[#262F3D]"
      title="Xoay trái 90°"
    >
      <RotateCcw className="w-3.5 h-3.5" />
    </button>
    <button
      onClick={() => onRotate((rotateDeg + 90) % 360)}
      className="p-1.5 rounded-lg hover:bg-[#262F3D]"
      title="Xoay phải 90°"
    >
      <RotateCw className="w-3.5 h-3.5" />
    </button>
    <div className="h-4 w-px bg-[#364152]" />
    {[
      { label: 'Gốc', ratio: null },
      { label: '1:1', ratio: 1 },
      { label: '4:5', ratio: 4 / 5 },
      { label: '2:3', ratio: 2 / 3 },
      { label: '16:9', ratio: 16 / 9 },
    ].map((opt) => (
      <button
        key={opt.label}
        onClick={() => onApplyAspectCrop(opt.ratio)}
        className="px-2 py-1 rounded-md bg-[#1E2530] hover:bg-[#262F3D] hover:text-[#60A5FA] border border-[#262E3D] font-medium"
      >
        {opt.label}
      </button>
    ))}
    <div className="h-4 w-px bg-[#364152]" />
    <div className="flex items-center gap-0.5 bg-[#0D1117] p-0.5 rounded-md border border-[#262E3D]">
      {(
        [
          ['thirds', 'Lưới 1/3'],
          ['diagonal', 'Chéo'],
          ['none', 'Tắt lưới'],
        ] as const
      ).map(([gKey, gLabel]) => (
        <button
          key={gKey}
          onClick={() => onChangeCropGuide(gKey)}
          className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium transition-colors ${
            cropGuide === gKey
              ? 'bg-[#1E2530] text-[#F3F4F6]'
              : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
          }`}
        >
          {gLabel}
        </button>
      ))}
    </div>
    <button
      onClick={onDone}
      className="mg-btn ml-1 px-2.5 py-1 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium"
    >
      Xong
    </button>
  </div>
);

/** Lưới bố cục sắc nét (1/3 hoặc chéo) hiển thị đè trên ảnh khi đang cắt ảnh. */
export const ViewportCropGuideOverlay: React.FC<{ cropGuide: CropGuideType }> = ({ cropGuide }) => {
  if (cropGuide === 'none') return null;
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none z-10"
      aria-hidden="true"
    >
      {cropGuide === 'thirds' ? (
        <>
          <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
          <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
          <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
          <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
        </>
      ) : (
        <>
          <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
          <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
          <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(255,255,255,0.25)" strokeWidth="0.3" strokeDasharray="2 2" />
          <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(255,255,255,0.25)" strokeWidth="0.3" strokeDasharray="2 2" />
        </>
      )}
      <rect x="0.2" y="0.2" width="99.6" height="99.6" fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth="0.45" />
    </svg>
  );
};

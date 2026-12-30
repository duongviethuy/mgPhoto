/**
 * Thanh trạng thái & điều khiển thu phóng đáy màn hình (`ViewportStatusBar`).
 * Hiển thị tên tệp, nhãn RAW, thời gian vẽ GPU, kích thước texture thực tế,
 * thông tin cấu hình thiết bị (qua tooltip) và bộ chọn tỷ lệ Vừa khung / Lấp đầy / 100%–400%.
 */
import React from 'react';
import { Loader2, Maximize2, Zap, ZoomIn, ZoomOut } from 'lucide-react';
import { getDeviceProfile } from '../../engine/deviceProfile';
import { ZoomMode } from '../../engine/resolutionLoader';
import { PhotoItem } from '../../types';

interface ViewportStatusBarProps {
  activePhoto: PhotoItem;
  aiBusy: boolean;
  gpuMs: number;
  renderElapsedMs: number;
  needsBackendBase: boolean;
  uploadedDims: { width: number; height: number };
  srcDims: { width: number; height: number };
  zoomMode: ZoomMode;
  fitScale: number;
  fillScale: number;
  effectiveScale: number;
  onSetFit: () => void;
  onSetFill: () => void;
  onSetCustomScale: (scale: number) => void;
}

export const ViewportStatusBar: React.FC<ViewportStatusBarProps> = ({
  activePhoto,
  aiBusy,
  gpuMs,
  renderElapsedMs,
  needsBackendBase,
  uploadedDims,
  srcDims,
  zoomMode,
  fitScale,
  fillScale,
  effectiveScale,
  onSetFit,
  onSetFill,
  onSetCustomScale,
}) => {
  const profile = getDeviceProfile();
  const tierLabel =
    profile.tier === 'high'
      ? 'Hiệu năng cao'
      : profile.tier === 'low'
      ? 'Tiết kiệm tài nguyên'
      : 'Cân bằng';

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute bottom-3.5 left-4 right-4 flex items-center justify-center sm:justify-between gap-2 pointer-events-none"
    >
      <div className="hidden sm:flex pointer-events-auto h-8 items-center gap-2.5 bg-[var(--panel-bg)] border border-[var(--border-strong)] px-3 rounded-xl shadow-lg text-[11px] text-[var(--text-secondary)] whitespace-nowrap min-w-0">
        <span className="font-semibold text-[#F3F4F6] max-w-[150px] xl:max-w-[200px] truncate">
          {activePhoto.name}
        </span>
        {activePhoto.is_raw && (
          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold text-[10px] shrink-0">
            RAW
          </span>
        )}
        {aiBusy ? (
          <span className="flex items-center gap-1 text-[#06B6D4] font-medium shrink-0">
            <Loader2 className="w-3 h-3 animate-spin" />
            Đang xử lý AI...
          </span>
        ) : (
          <span
            className="flex items-center gap-1 text-emerald-400 font-semibold shrink-0"
            title={`Chế độ thiết bị: ${tierLabel} • Tối đa texture ${profile.maxPreviewTextureEdge}px • Bộ nhớ đệm ${profile.previewCacheEntries} ảnh`}
          >
            <Zap className="w-3 h-3" />
            {gpuMs > 0 ? `${gpuMs} ms` : 'Sẵn sàng'}
            {renderElapsedMs > 0 && needsBackendBase ? ` (AI ${renderElapsedMs} ms)` : ''}
          </span>
        )}
        {uploadedDims.width > 0 && (
          <span
            className="hidden xl:inline text-[10.5px] text-[#9CA3AF] tabular-nums border-l border-[#262E3D] pl-2"
            title={`Đang hiển thị texture ${uploadedDims.width}×${uploadedDims.height} px${
              srcDims.width ? ` / Ảnh gốc ${srcDims.width}×${srcDims.height} px` : ''
            }`}
          >
            {uploadedDims.width}×{uploadedDims.height}
          </span>
        )}
        <span className="hidden 2xl:inline text-[#6B7280] border-l border-[#262E3D] pl-2">
          Ctrl + Cuộn: Phóng to/thu nhỏ • 0: Vừa khung • 1: 100% gốc • Giữ Space: Xem ảnh gốc
        </span>
      </div>

      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="pointer-events-auto h-8 flex items-center gap-0.5 bg-[var(--panel-bg)] border border-[var(--border-strong)] px-1.5 rounded-xl shadow-lg shrink-0"
      >
        <button
          onClick={onSetFit}
          className={`mg-btn text-[10.5px] font-medium px-1.5 py-0.5 rounded ${
            zoomMode === 'fit' ? 'bg-[#3B82F6] text-white' : 'hover:bg-[#262F3D] text-[#D1D5DB]'
          }`}
          title="Vừa khung hình (Phím 0)"
        >
          Vừa khung
        </button>
        <button
          onClick={onSetFill}
          className={`mg-btn text-[10.5px] font-medium px-1.5 py-0.5 rounded ${
            zoomMode === 'fill' ? 'bg-[#3B82F6] text-white' : 'hover:bg-[#262F3D] text-[#D1D5DB]'
          }`}
          title="Lấp đầy vùng xem ảnh"
        >
          Lấp đầy
        </button>
        <div className="h-3.5 w-px bg-[#262E3D] mx-0.5" />
        <button
          onClick={() => {
            const next = Math.max(
              Math.min(0.1, fitScale * 0.5),
              +(effectiveScale / 1.25).toFixed(4)
            );
            onSetCustomScale(next);
          }}
          aria-label="Thu nhỏ"
          className="mg-btn p-1 rounded hover:bg-[#262F3D] text-[#D1D5DB]"
          title="Thu nhỏ"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <select
          aria-label="Mức phóng đại"
          value={
            zoomMode === 'fit'
              ? 'fit'
              : zoomMode === 'fill'
              ? 'fill'
              : [1, 2, 3, 4].includes(Number(effectiveScale.toFixed(2)))
              ? String(Number(effectiveScale.toFixed(2)))
              : 'custom'
          }
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'fit') onSetFit();
            else if (v === 'fill') onSetFill();
            else if (v !== 'custom') onSetCustomScale(Number(v));
          }}
          className="bg-transparent text-[11px] font-semibold text-[#F3F4F6] px-1 py-0.5 rounded hover:bg-[#262F3D] outline-none tabular-nums cursor-pointer"
          title="Tỷ lệ pixel gốc thực tế (100% = 1:1 pixel nguồn)"
        >
          <option value="fit">Vừa ({Math.round(fitScale * 100)}%)</option>
          <option value="fill">Đầy ({Math.round(fillScale * 100)}%)</option>
          <option value="1">100%</option>
          <option value="2">200%</option>
          <option value="3">300%</option>
          <option value="4">400%</option>
          {zoomMode === 'custom' && ![1, 2, 3, 4].includes(Number(effectiveScale.toFixed(2))) && (
            <option value="custom">{Math.round(effectiveScale * 100)}%</option>
          )}
        </select>
        <button
          onClick={() => {
            const next = Math.min(4.0, +(effectiveScale * 1.25).toFixed(4));
            onSetCustomScale(next);
          }}
          aria-label="Phóng to"
          className="mg-btn p-1 rounded hover:bg-[#262F3D] text-[#D1D5DB]"
          title="Phóng to"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => onSetCustomScale(1.0)}
          aria-label="Tỷ lệ gốc 100%"
          className="mg-btn p-1 rounded hover:bg-[#262F3D] text-[#D1D5DB]"
          title="Xem đúng tỷ lệ gốc 100% (1:1 pixel, Phím 1)"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

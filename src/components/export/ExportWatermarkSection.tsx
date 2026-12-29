/**
 * Phân hệ cấu hình đóng dấu bản quyền (`ExportWatermarkSection`) của hộp thoại Xuất ảnh.
 * Hỗ trợ chế độ Không / Chữ / Logo PNG, độ mờ, kích thước và lưới chọn 9 vị trí.
 */
import React from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { WatermarkSettings } from '../../types';

const POSITIONS = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

interface ExportWatermarkSectionProps {
  watermark: WatermarkSettings;
  onChange: React.Dispatch<React.SetStateAction<WatermarkSettings>>;
  onPickLogo: () => void;
}

export const ExportWatermarkSection: React.FC<ExportWatermarkSectionProps> = ({
  watermark,
  onChange,
  onPickLogo,
}) => (
  <div className="bg-[#1E2530]/50 p-3 rounded-xl border border-[#262E3D] space-y-3">
    <div className="flex items-center justify-between">
      <span className="font-semibold text-[#F3F4F6]">Đóng dấu bản quyền (Watermark)</span>
      <div className="flex bg-[#0D1117] border border-[#262E3D] rounded-lg p-0.5">
        {(['none', 'text', 'logo'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onChange((w) => ({ ...w, mode: m }))}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
              watermark.mode === m
                ? 'bg-[#3B82F6] text-white'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
            }`}
          >
            {m === 'none' ? 'Không' : m === 'text' ? 'Chữ' : 'Logo PNG'}
          </button>
        ))}
      </div>
    </div>

    {watermark.mode !== 'none' && (
      <div className="grid grid-cols-3 gap-3 items-start">
        <div className="col-span-2 space-y-2.5">
          {watermark.mode === 'text' ? (
            <input
              id="export-wm-text"
              name="export-wm-text"
              aria-label="Chữ đóng dấu bản quyền"
              type="text"
              value={watermark.text}
              onChange={(e) => onChange((w) => ({ ...w, text: e.target.value }))}
              placeholder="Nhập chữ đóng dấu..."
              className="w-full px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6]"
            />
          ) : (
            <div className="flex gap-1.5">
              <input
                id="export-wm-logo"
                name="export-wm-logo"
                aria-label="Đường dẫn Logo PNG"
                type="text"
                readOnly
                value={watermark.logo_path || ''}
                placeholder="Chọn file Logo PNG trong suốt..."
                className="flex-1 px-2.5 py-1.5 bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#9CA3AF]"
              />
              <button
                type="button"
                onClick={onPickLogo}
                className="px-2.5 py-1.5 rounded-lg bg-[#1E2530] border border-[#262E3D] hover:bg-[#262F3D] flex items-center gap-1 text-[#F3F4F6]"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#60A5FA]" />
                Chọn
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-[11px] text-[#9CA3AF] mb-1">Độ mờ: {watermark.opacity}%</div>
              <input
                id="export-wm-opacity"
                name="export-wm-opacity"
                aria-label="Độ mờ Watermark"
                type="range"
                min={10}
                max={100}
                value={watermark.opacity}
                onChange={(e) => onChange((w) => ({ ...w, opacity: Number(e.target.value) }))}
                className="studio-slider"
              />
            </div>
            <div>
              <div className="text-[11px] text-[#9CA3AF] mb-1">
                Kích thước:{' '}
                {watermark.mode === 'text'
                  ? `${watermark.font_size_pct}%`
                  : `${watermark.logo_scale_pct}%`}
              </div>
              <input
                id="export-wm-size"
                name="export-wm-size"
                aria-label="Kích thước Watermark"
                type="range"
                min={watermark.mode === 'text' ? 1.5 : 5}
                max={watermark.mode === 'text' ? 8 : 40}
                step={0.5}
                value={
                  watermark.mode === 'text'
                    ? watermark.font_size_pct
                    : watermark.logo_scale_pct
                }
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onChange((w) =>
                    w.mode === 'text' ? { ...w, font_size_pct: v } : { ...w, logo_scale_pct: v }
                  );
                }}
                className="studio-slider"
              />
            </div>
          </div>
        </div>

        {/* Lưới chọn 9 vị trí */}
        <div className="space-y-1">
          <div className="text-[11px] text-[#9CA3AF] text-center">Vị trí</div>
          <div className="grid grid-cols-3 gap-1 w-[84px] mx-auto bg-[#0D1117] p-1.5 rounded-lg border border-[#262E3D]">
            {POSITIONS.map((pos) => (
              <button
                key={pos}
                type="button"
                aria-label={`Vị trí ${pos}`}
                onClick={() => onChange((w) => ({ ...w, position: pos }))}
                className={`w-5 h-5 rounded transition-colors ${
                  watermark.position === pos
                    ? 'bg-[#3B82F6]'
                    : 'bg-[#1E2530] hover:bg-[#262F3D]'
                }`}
                title={pos}
              />
            ))}
          </div>
        </div>
      </div>
    )}
  </div>
);

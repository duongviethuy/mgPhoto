/**
 * Tab "Nâng cao" của bảng chỉnh sửa (AdjustPanel).
 * Gồm 8 nhóm chuyên sâu theo đúng pipeline màu chuẩn hóa (Color Science v2.0):
 *  1. Bộ trộn màu (8 kênh HSL OKLab — giữ nguyên đủ 8 kênh màu ảnh học)
 *  2. Điểm màu (Point Color 3D — chấm mẫu trực tiếp trên ảnh)
 *  3. Đường cong ánh sáng (Point Curve 4 kênh PCHIP đơn điệu + Parametric)
 *  4. Phân màu 3 vùng + Toàn cục (OKLCH Three-Way Color Grading)
 *  5. Chi tiết (Kết cấu, Độ trong, Khử sương mù, Độ nét, Mặt nạ biên, Tối 4 góc)
 *  6. Bộ màu 3D (.cube LUT GPU/CPU)
 *  7. Hiệu chỉnh màu máy ảnh (Camera Calibration)
 *  8. Quản lý màu sắc & Xem thử màu in (ICC Profile + Soft Proofing)
 */
import React, { useState } from 'react';
import {
  Box,
  Camera,
  ChevronDown,
  ChevronRight,
  Eye,
  Focus,
  Monitor,
  Palette,
  Pipette,
  Search,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { gradingHueSatToRgb, pointColorSwatchToHex } from '../../engine/colorScience';
import { useAppStore } from '../../store/useAppStore';
import {
  AssumedInputProfileId,
  HSL_CHANNELS,
  PhotoEditState,
  PhotoItem,
  SoftProofProfileId,
} from '../../types';
import { ColorGradientSlider } from '../ColorGradientSlider';
import { CurveChannelKey, TONE_CURVE_PRESETS, ToneCurveEditor } from '../ToneCurveEditor';
import {
  HSL_LABELS,
  HUE_SPECTRUM_GRADIENT,
  PRESENCE_GRADIENTS,
  getHslGradient,
} from '../sliderGradients';
import { AccordionHeader, DevelopSectionKey, SliderRow } from './AdjustPrimitives';

interface AdvancedAdjustTabProps {
  disabled: boolean;
  toolSearch: string;
  setToolSearch: (v: string) => void;
  matchesTool: (keywords: string) => boolean;
  edit: PhotoEditState;
  activePhoto: PhotoItem | null;
  openSections: Record<DevelopSectionKey, boolean>;
  sectionModified: Record<DevelopSectionKey, boolean>;
  toggleSection: (key: DevelopSectionKey) => void;
  jumpToSection: (key: DevelopSectionKey) => void;
  sectionRefs: React.MutableRefObject<Record<string, HTMLElement | null>>;
  scrollAreaRef: React.RefObject<HTMLDivElement | null>;
  onTriggerLutUpload: () => void;
}

export const AdvancedAdjustTab: React.FC<AdvancedAdjustTabProps> = ({
  disabled,
  toolSearch,
  setToolSearch,
  matchesTool,
  edit,
  activePhoto,
  openSections,
  sectionModified,
  toggleSection,
  jumpToSection,
  sectionRefs,
  scrollAreaRef,
  onTriggerLutUpload,
}) => {
  const customLUTs = useAppStore((s) => s.customLUTs);
  const activeLutId = useAppStore((s) => s.activeLutId);
  const lutStrength = useAppStore((s) => s.lutStrength);
  const pointColorEyedropperActive = useAppStore((s) => s.pointColorEyedropperActive);
  const selectedPointColorId = useAppStore((s) => s.selectedPointColorId);
  const softProofEnabled = useAppStore((s) => s.softProofEnabled);
  const softProofProfile = useAppStore((s) => s.softProofProfile);
  const softProofGamutWarning = useAppStore((s) => s.softProofGamutWarning);
  const assumedInputProfile = useAppStore((s) => s.assumedInputProfile);
  const activeColorProfileInfo = useAppStore((s) => s.activeColorProfileInfo);

  const updateActiveXMP = useAppStore((s) => s.updateActiveXMP);
  const updateActiveHSL = useAppStore((s) => s.updateActiveHSL);
  const removeCustomLUT = useAppStore((s) => s.removeCustomLUT);
  const setActiveLutId = useAppStore((s) => s.setActiveLutId);
  const setLutStrength = useAppStore((s) => s.setLutStrength);
  const setPointColorEyedropperActive = useAppStore((s) => s.setPointColorEyedropperActive);
  const setSelectedPointColorId = useAppStore((s) => s.setSelectedPointColorId);
  const updatePointColorSwatch = useAppStore((s) => s.updatePointColorSwatch);
  const deletePointColorSwatch = useAppStore((s) => s.deletePointColorSwatch);
  const setSoftProofEnabled = useAppStore((s) => s.setSoftProofEnabled);
  const setSoftProofProfile = useAppStore((s) => s.setSoftProofProfile);
  const setSoftProofGamutWarning = useAppStore((s) => s.setSoftProofGamutWarning);
  const setAssumedInputProfile = useAppStore((s) => s.setAssumedInputProfile);

  const [hslTab, setHslTab] = useState<'hsl_hue' | 'hsl_sat' | 'hsl_lum' | 'all'>('hsl_hue');
  const [curveMode, setCurveMode] = useState<'parametric' | 'point'>('point');
  const [curveChannel, setCurveChannel] = useState<CurveChannelKey>('tone_curve_rgb');
  const [showPointColorRange, setShowPointColorRange] = useState(false);

  const xmp = edit.xmp;

  // Màu mẫu minh họa cho 4 bánh xe Phân màu (OKLCH -> sRGB hex)
  const shadowSwatch = gradingHueSatToRgb(xmp.split_shadow_hue, Math.max(40, xmp.split_shadow_sat)).hex;
  const highlightSwatch = gradingHueSatToRgb(xmp.split_highlight_hue, Math.max(40, xmp.split_highlight_sat)).hex;
  const midtoneSwatch = gradingHueSatToRgb(xmp.cg_midtone_hue, Math.max(40, xmp.cg_midtone_sat)).hex;
  const globalSwatch = gradingHueSatToRgb(xmp.cg_global_hue, Math.max(40, xmp.cg_global_sat)).hex;

  return (
    <div
      ref={scrollAreaRef}
      className={`mg-panel-fade flex-1 overflow-y-auto ${disabled ? 'opacity-45 pointer-events-none' : ''}`}
    >
      {/* Tìm kiếm nhanh + Thanh nhảy tới từng nhóm công cụ */}
      <div className="p-2.5 space-y-2 border-b border-[#262E3D] bg-[#161B22]">
        <div className="relative">
          <Search className="w-3 h-3 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="adjust-adv-search"
            name="adjust-adv-search"
            aria-label="Tìm công cụ nâng cao"
            type="text"
            value={toolSearch}
            onChange={(e) => setToolSearch(e.target.value)}
            placeholder="Tìm: HSL, đường cong, LUT, vignette..."
            className="w-full pl-7 pr-6 py-1 text-[11px] bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#3B82F6]"
          />
          {toolSearch && (
            <button
              type="button"
              aria-label="Xóa tìm kiếm nâng cao"
              onClick={() => setToolSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F3F4F6]"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          {(
            [
              ['hsl', 'Bộ trộn màu'],
              ['pointColor', 'Điểm màu'],
              ['curve', 'Đường cong'],
              ['grading', 'Phân màu'],
              ['detail', 'Chi tiết'],
              ['lut', 'Bộ màu 3D'],
              ['calibration', 'Màu máy ảnh'],
              ['colorMgmt', 'Quản lý màu'],
            ] as Array<[DevelopSectionKey, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => jumpToSection(key)}
              className={`mg-btn px-2 py-0.5 rounded-md text-[10.5px] font-medium whitespace-nowrap flex items-center gap-1 ${
                openSections[key]
                  ? 'bg-[#1E3A5F]/70 text-[#93C5FD] font-semibold border border-[#3B82F6]/30'
                  : 'bg-[#1E2530] text-[#9CA3AF] hover:bg-[#262F3D] hover:text-[#F3F4F6] border border-transparent'
              }`}
            >
              {label}
              {sectionModified[key] && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6]" aria-hidden="true" />
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="divide-y divide-[#262E3D]">
        {/* 1. BỘ TRỘN MÀU 8 KÊNH */}
        {matchesTool('bộ trộn màu điều chỉnh màu hsl sắc độ độ đậm màu độ sáng màu đỏ cam vàng xanh tím hồng') && (
          <section ref={(el) => { sectionRefs.current.hsl = el; }}>
            <AccordionHeader
              id="hsl"
              title="Bộ trộn màu"
              icon={<Palette className="w-3.5 h-3.5 text-[#3B82F6]" />}
              modified={sectionModified.hsl}
              isOpen={openSections.hsl}
              onToggle={toggleSection}
            />
            {openSections.hsl && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <div className="grid grid-cols-4 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] text-[10.5px] font-semibold">
                  {(
                    [
                      ['hsl_hue', 'Sắc độ'],
                      ['hsl_sat', 'Độ đậm màu'],
                      ['hsl_lum', 'Độ sáng màu'],
                      ['all', 'Tất cả'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      onClick={() => setHslTab(k)}
                      className={`mg-btn py-1 rounded-md ${
                        hslTab === k
                          ? 'bg-[var(--accent)] text-white font-bold shadow-sm'
                          : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {hslTab === 'all' ? (
                  <div className="space-y-3">
                    {(
                      [
                        ['hsl_hue', 'Sắc độ'],
                        ['hsl_sat', 'Độ đậm màu'],
                        ['hsl_lum', 'Độ sáng màu'],
                      ] as const
                    ).map(([propKey, groupTitle]) => (
                      <div key={propKey} className="space-y-2 pt-1.5 first:pt-0 border-t first:border-t-0 border-[#262E3D]">
                        <div className="text-[10px] font-bold uppercase tracking-wide text-[#9CA3AF]">
                          {groupTitle}
                        </div>
                        {HSL_CHANNELS.map((ch) => {
                          const grad = getHslGradient(propKey, ch);
                          return (
                            <ColorGradientSlider
                              key={`${propKey}_${ch}`}
                              label={HSL_LABELS[ch].vi}
                              dotColor={HSL_LABELS[ch].color}
                              value={xmp[propKey][ch] ?? 0}
                              min={-100}
                              max={100}
                              gradient={grad.gradient}
                              showCenterTick={grad.showCenterTick}
                              onChange={(v) => updateActiveHSL(propKey, ch, v)}
                              onReset={() => updateActiveHSL(propKey, ch, 0)}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {HSL_CHANNELS.map((ch) => {
                      const grad = getHslGradient(hslTab, ch);
                      return (
                        <ColorGradientSlider
                          key={ch}
                          label={HSL_LABELS[ch].vi}
                          dotColor={HSL_LABELS[ch].color}
                          value={xmp[hslTab][ch] ?? 0}
                          min={-100}
                          max={100}
                          gradient={grad.gradient}
                          showCenterTick={grad.showCenterTick}
                          onChange={(v) => updateActiveHSL(hslTab, ch, v)}
                          onReset={() => updateActiveHSL(hslTab, ch, 0)}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* 1B. ĐIỂM MÀU (POINT COLOR 3D) */}
        {matchesTool('điểm màu point color ống hút chọn màu sắc độ độ đậm độ sáng phạm vi') && (
          <section ref={(el) => { sectionRefs.current.pointColor = el; }}>
            <AccordionHeader
              id="pointColor"
              title="Điểm màu"
              icon={<Pipette className="w-3.5 h-3.5 text-[#06B6D4]" />}
              badge={(xmp.point_colors || []).length > 0 ? `${(xmp.point_colors || []).length}` : undefined}
              modified={sectionModified.pointColor}
              isOpen={openSections.pointColor}
              onToggle={toggleSection}
            />
            {openSections.pointColor && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPointColorEyedropperActive(!pointColorEyedropperActive)}
                    className={`mg-btn flex-1 py-1.5 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 ${
                      pointColorEyedropperActive
                        ? 'bg-[#06B6D4] text-[#04232B] border-[#06B6D4] font-bold'
                        : 'bg-[#1E2530] hover:bg-[#262F3D] text-[#E5E7EB] border-[#262E3D]'
                    }`}
                    title="Nhấp vào một màu bất kỳ trên ảnh để tinh chỉnh riêng màu đó mà không ảnh hưởng vùng màu khác"
                  >
                    <Pipette className="w-3.5 h-3.5" />
                    {pointColorEyedropperActive ? 'Đang chọn trên ảnh...' : 'Chấm chọn màu trên ảnh'}
                  </button>
                </div>

                {(xmp.point_colors || []).length === 0 ? (
                  <p className="text-[10.5px] text-[#9CA3AF] leading-relaxed">
                    Dùng ống hút chấm trực tiếp lên màu áo, bầu trời, lá cây hoặc màu da để tinh chỉnh chính xác từng sắc độ trong không gian OKLab 3 chiều.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(xmp.point_colors || []).map((pc) => {
                        const { sourceHex, targetHex } = pointColorSwatchToHex(pc);
                        const isSel = (selectedPointColorId || xmp.point_colors?.[0]?.id) === pc.id;
                        return (
                          <div
                            key={pc.id}
                            onClick={() => setSelectedPointColorId(pc.id)}
                            className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10.5px] cursor-pointer ${
                              isSel
                                ? 'bg-[#1E3A5F]/65 border-[#3B82F6] text-[#F3F4F6] font-semibold'
                                : 'bg-[#1E2530] border-[#262E3D] text-[#D1D5DB] hover:bg-[#262F3D]'
                            } ${!pc.enabled ? 'opacity-50' : ''}`}
                          >
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-white/25 shrink-0"
                              style={{
                                background: `linear-gradient(135deg, ${sourceHex} 45%, ${targetHex} 55%)`,
                              }}
                            />
                            <span>{pc.name}</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deletePointColorSwatch(pc.id);
                              }}
                              title="Xóa mẫu màu này"
                              className="text-[#9CA3AF] hover:text-red-400"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {(() => {
                      const activePc =
                        (xmp.point_colors || []).find((p) => p.id === selectedPointColorId) ||
                        xmp.point_colors?.[0];
                      if (!activePc) return null;
                      return (
                        <div className="space-y-2 pt-1.5 border-t border-[#262E3D]">
                          <div className="flex items-center justify-between text-[10.5px]">
                            <label className="flex items-center gap-1.5 text-[#D1D5DB] font-semibold cursor-pointer">
                              <input
                                type="checkbox"
                                checked={activePc.enabled}
                                onChange={(e) =>
                                  updatePointColorSwatch(activePc.id, { enabled: e.target.checked })
                                }
                                className="rounded accent-[#3B82F6]"
                              />
                              Bật {activePc.name}
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                updatePointColorSwatch(activePc.id, {
                                  hue_shift: 0,
                                  sat_shift: 0,
                                  lum_shift: 0,
                                })
                              }
                              className="text-[#60A5FA] hover:underline"
                            >
                              Đặt lại dịch chuyển
                            </button>
                          </div>

                          <ColorGradientSlider
                            label="Dịch sắc độ"
                            tooltip="Xoay tông màu của riêng điểm màu đã chọn."
                            value={activePc.hue_shift}
                            min={-100}
                            max={100}
                            gradient={HUE_SPECTRUM_GRADIENT.gradient}
                            showCenterTick
                            onChange={(v) => updatePointColorSwatch(activePc.id, { hue_shift: v })}
                            onReset={() => updatePointColorSwatch(activePc.id, { hue_shift: 0 })}
                          />
                          <SliderRow
                            label="Độ đậm điểm màu"
                            tooltip="Tăng hoặc giảm độ rực của riêng màu đã chọn."
                            value={activePc.sat_shift}
                            min={-100}
                            max={100}
                            onChange={(v) => updatePointColorSwatch(activePc.id, { sat_shift: v })}
                            onReset={() => updatePointColorSwatch(activePc.id, { sat_shift: 0 })}
                          />
                          <SliderRow
                            label="Độ sáng điểm màu"
                            tooltip="Làm sáng hoặc làm trầm riêng vùng màu đã chọn."
                            value={activePc.lum_shift}
                            min={-100}
                            max={100}
                            onChange={(v) => updatePointColorSwatch(activePc.id, { lum_shift: v })}
                            onReset={() => updatePointColorSwatch(activePc.id, { lum_shift: 0 })}
                          />

                          <button
                            type="button"
                            onClick={() => setShowPointColorRange((v) => !v)}
                            className="w-full py-1 px-2 rounded-md bg-[#1E2530] hover:bg-[#262F3D] text-[10.5px] font-medium text-[#D1D5DB] flex items-center justify-between"
                          >
                            <span>Tinh chỉnh phạm vi chọn màu</span>
                            {showPointColorRange ? (
                              <ChevronDown className="w-3.5 h-3.5 text-[#9CA3AF]" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" />
                            )}
                          </button>

                          {showPointColorRange && (
                            <div className="space-y-2 p-2.5 rounded-lg bg-[var(--input-bg)] border border-[var(--border)]">
                              <SliderRow
                                label="Phạm vi sắc độ"
                                tooltip="Nhỏ để tách màu hẹp chính xác; lớn để chuyển tiếp mượt sang các màu lân cận."
                                value={activePc.hue_range}
                                defaultValue={50}
                                min={10}
                                max={100}
                                onChange={(v) => updatePointColorSwatch(activePc.id, { hue_range: v })}
                                onReset={() => updatePointColorSwatch(activePc.id, { hue_range: 50 })}
                              />
                              <SliderRow
                                label="Phạm vi độ đậm"
                                value={activePc.sat_range}
                                defaultValue={50}
                                min={10}
                                max={100}
                                onChange={(v) => updatePointColorSwatch(activePc.id, { sat_range: v })}
                                onReset={() => updatePointColorSwatch(activePc.id, { sat_range: 50 })}
                              />
                              <SliderRow
                                label="Phạm vi độ sáng"
                                value={activePc.lum_range}
                                defaultValue={50}
                                min={10}
                                max={100}
                                onChange={(v) => updatePointColorSwatch(activePc.id, { lum_range: v })}
                                onReset={() => updatePointColorSwatch(activePc.id, { lum_range: 50 })}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* 2. ĐƯỜNG CONG ÁNH SÁNG */}
        {matchesTool('đường cong ánh sáng tone curve vùng sáng vùng tối kênh đỏ xanh tuyến tính tương phản') && (
          <section ref={(el) => { sectionRefs.current.curve = el; }}>
            <AccordionHeader
              id="curve"
              title="Đường cong ánh sáng"
              icon={<TrendingUp className="w-3.5 h-3.5 text-[#3B82F6]" />}
              badge={
                xmp.tone_curve_rgb.length > 0 ||
                xmp.tone_curve_red.length > 0 ||
                xmp.tone_curve_green.length > 0 ||
                xmp.tone_curve_blue.length > 0
                  ? 'Đang bật'
                  : undefined
              }
              modified={sectionModified.curve}
              isOpen={openSections.curve}
              onToggle={toggleSection}
            />
            {openSections.curve && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <div className="grid grid-cols-2 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] text-[10.5px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setCurveMode('point')}
                    className={`mg-btn py-1 rounded-md ${
                      curveMode === 'point'
                        ? 'bg-[var(--accent)] text-white font-bold shadow-sm'
                        : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                    }`}
                  >
                    Đường cong điểm (RGB)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurveMode('parametric')}
                    className={`mg-btn py-1 rounded-md ${
                      curveMode === 'parametric'
                        ? 'bg-[var(--accent)] text-white font-bold shadow-sm'
                        : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                    }`}
                  >
                    Theo vùng sáng (Tham số)
                  </button>
                </div>

                {curveMode === 'point' ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-4 gap-1">
                      {(
                        [
                          ['tone_curve_rgb', 'Tổng RGB', '#F3F4F6'],
                          ['tone_curve_red', 'Đỏ', '#EF4444'],
                          ['tone_curve_green', 'Xanh lá', '#10B981'],
                          ['tone_curve_blue', 'Xanh dương', '#3B82F6'],
                        ] as Array<[CurveChannelKey, string, string]>
                      ).map(([chKey, chLabel, dot]) => {
                        const active = curveChannel === chKey;
                        const hasPts = (xmp[chKey] || []).length > 0;
                        return (
                          <button
                            key={chKey}
                            type="button"
                            onClick={() => setCurveChannel(chKey)}
                            className={`py-1 px-1.5 rounded-md border text-[10.5px] font-semibold flex items-center justify-center gap-1 ${
                              active
                                ? 'bg-[#1E2530] border-[#3B82F6] text-[#F3F4F6]'
                                : 'bg-[#0D1117] border-[#262E3D] text-[#9CA3AF] hover:text-[#F3F4F6]'
                            }`}
                          >
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dot }} />
                            <span className="truncate">{chLabel}</span>
                            {hasPts && <span className="w-1 h-1 rounded-full bg-[#3B82F6]" />}
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-3 gap-1">
                      {TONE_CURVE_PRESETS.map((pr) => (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() => updateActiveXMP({ [curveChannel]: pr.points.map(([x, y]) => [x, y]) })}
                          className="py-1 px-1.5 rounded-md bg-[#1E2530] hover:bg-[#262F3D] border border-[#262E3D] text-[10px] font-medium text-[#D1D5DB] truncate"
                        >
                          {pr.label}
                        </button>
                      ))}
                    </div>

                    <ToneCurveEditor
                      points={xmp[curveChannel] || []}
                      channel={curveChannel}
                      onChange={(pts) => updateActiveXMP({ [curveChannel]: pts })}
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <SliderRow label="Vùng sáng cao" tooltip="Tinh chỉnh độ sáng của vùng rất sáng trên đường cong ánh sáng. Giúp làm dịu hoặc làm nổi phần sáng nhất." value={xmp.parametric_highlights} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_highlights: v })} onReset={() => updateActiveXMP({ parametric_highlights: 0 })} />
                    <SliderRow label="Vùng sáng" tooltip="Tinh chỉnh vùng sáng trung bình như da mặt hoặc tường sáng. Tăng làm ảnh thoáng và trong hơn." value={xmp.parametric_lights} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_lights: v })} onReset={() => updateActiveXMP({ parametric_lights: 0 })} />
                    <SliderRow label="Vùng tối trung" tooltip="Tinh chỉnh vùng tối trung bình của ảnh. Giảm giúp tăng chiều sâu và độ tương phản." value={xmp.parametric_darks} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_darks: v })} onReset={() => updateActiveXMP({ parametric_darks: 0 })} />
                    <SliderRow label="Vùng tối sâu" tooltip="Tinh chỉnh vùng tối sâu nhất trong ảnh. Kéo tăng giúp mở chi tiết vùng tối, kéo giảm giúp nền tối sâu hơn." value={xmp.parametric_shadows} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_shadows: v })} onReset={() => updateActiveXMP({ parametric_shadows: 0 })} />
                  </div>
                )}

                {(xmp.tone_curve_rgb.length > 0 ||
                  xmp.tone_curve_red.length > 0 ||
                  xmp.tone_curve_green.length > 0 ||
                  xmp.tone_curve_blue.length > 0) && (
                  <div className="pt-1 flex items-center justify-between text-[10.5px] text-[#6B7280] border-t border-[#262E3D]">
                    <span>Đặt lại toàn bộ 4 kênh đường cong</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveXMP({
                          tone_curve_rgb: [],
                          tone_curve_red: [],
                          tone_curve_green: [],
                          tone_curve_blue: [],
                        })
                      }
                      className="text-red-400 hover:underline font-medium"
                    >
                      Xóa tất cả
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* 3. PHÂN MÀU 3 VÙNG + TOÀN CỤC */}
        {matchesTool('phân màu color grading vùng tối vùng sáng trung tính toàn cục hòa trộn cân bằng') && (
          <section ref={(el) => { sectionRefs.current.grading = el; }}>
            <AccordionHeader
              id="grading"
              title="Phân màu"
              icon={<Palette className="w-3.5 h-3.5 text-[#06B6D4]" />}
              modified={sectionModified.grading}
              isOpen={openSections.grading}
              onToggle={toggleSection}
            />
            {openSections.grading && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                    <span>Vùng tối (Shadows)</span>
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: shadowSwatch }} />
                  </div>
                  <ColorGradientSlider label="Sắc độ vùng tối" tooltip="Chọn tông màu phủ nhẹ lên vùng tối trong không gian cảm nhận OKLCH." value={xmp.split_shadow_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_shadow_hue: v })} onReset={() => updateActiveXMP({ split_shadow_hue: 0 })} />
                  <SliderRow label="Độ đậm vùng tối" tooltip="Điều chỉnh mức độ rõ của màu vùng tối." value={xmp.split_shadow_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_shadow_sat: v })} onReset={() => updateActiveXMP({ split_shadow_sat: 0 })} />
                  <SliderRow label="Độ sáng vùng tối" tooltip="Tinh chỉnh độ sáng cảm nhận của vùng tối." value={xmp.cg_shadow_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_shadow_lum: v })} onReset={() => updateActiveXMP({ cg_shadow_lum: 0 })} />
                </div>

                <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                    <span>Vùng trung tính (Midtones)</span>
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: midtoneSwatch }} />
                  </div>
                  <ColorGradientSlider label="Sắc độ trung tính" tooltip="Chọn tông màu phủ lên vùng sáng vừa (như màu da và chủ thể)." value={xmp.cg_midtone_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ cg_midtone_hue: v })} onReset={() => updateActiveXMP({ cg_midtone_hue: 0 })} />
                  <SliderRow label="Độ đậm trung tính" tooltip="Điều chỉnh mức độ rõ của màu vùng trung tính." value={xmp.cg_midtone_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ cg_midtone_sat: v })} onReset={() => updateActiveXMP({ cg_midtone_sat: 0 })} />
                  <SliderRow label="Độ sáng trung tính" tooltip="Tinh chỉnh độ sáng vùng trung tính." value={xmp.cg_midtone_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_midtone_lum: v })} onReset={() => updateActiveXMP({ cg_midtone_lum: 0 })} />
                </div>

                <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                    <span>Vùng sáng (Highlights)</span>
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: highlightSwatch }} />
                  </div>
                  <ColorGradientSlider label="Sắc độ vùng sáng" tooltip="Chọn tông màu phủ nhẹ lên vùng sáng." value={xmp.split_highlight_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_highlight_hue: v })} onReset={() => updateActiveXMP({ split_highlight_hue: 0 })} />
                  <SliderRow label="Độ đậm vùng sáng" tooltip="Điều chỉnh mức độ rõ của màu vùng sáng." value={xmp.split_highlight_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_highlight_sat: v })} onReset={() => updateActiveXMP({ split_highlight_sat: 0 })} />
                  <SliderRow label="Độ sáng vùng sáng" tooltip="Tinh chỉnh độ sáng vùng sáng cao." value={xmp.cg_highlight_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_highlight_lum: v })} onReset={() => updateActiveXMP({ cg_highlight_lum: 0 })} />
                </div>

                <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                    <span>Toàn ảnh (Global)</span>
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: globalSwatch }} />
                  </div>
                  <ColorGradientSlider label="Sắc độ toàn ảnh" tooltip="Phủ nhẹ một tông màu thống nhất lên toàn bộ dải sáng." value={xmp.cg_global_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ cg_global_hue: v })} onReset={() => updateActiveXMP({ cg_global_hue: 0 })} />
                  <SliderRow label="Độ đậm toàn ảnh" value={xmp.cg_global_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ cg_global_sat: v })} onReset={() => updateActiveXMP({ cg_global_sat: 0 })} />
                  <SliderRow label="Độ sáng toàn ảnh" value={xmp.cg_global_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_global_lum: v })} onReset={() => updateActiveXMP({ cg_global_lum: 0 })} />
                </div>

                <div className="space-y-1.5">
                  <SliderRow
                    label="Độ hòa trộn (Blending)"
                    tooltip="Điều chỉnh độ mượt chuyển tiếp giữa vùng tối, trung tính và vùng sáng."
                    value={xmp.cg_blending ?? 50}
                    defaultValue={50}
                    min={0}
                    max={100}
                    onChange={(v) => updateActiveXMP({ cg_blending: v })}
                    onReset={() => updateActiveXMP({ cg_blending: 50 })}
                  />
                  <SliderRow
                    label="Cân bằng sáng / tối"
                    tooltip="Điều chỉnh điểm ranh giới ưu tiên màu vùng tối hay màu vùng sáng nổi trội hơn."
                    value={xmp.split_balance}
                    min={-100}
                    max={100}
                    onChange={(v) => updateActiveXMP({ split_balance: v })}
                    onReset={() => updateActiveXMP({ split_balance: 0 })}
                  />
                </div>
              </div>
            )}
          </section>
        )}

        {/* 4. CHI TIẾT */}
        {matchesTool('chi tiết độ nét detail kết cấu texture độ trong clarity khử sương mù dehaze độ nét sharpness mặt nạ biên masking tối 4 góc vignette') && (
          <section ref={(el) => { sectionRefs.current.detail = el; }}>
            <AccordionHeader
              id="detail"
              title="Chi tiết"
              icon={<Focus className="w-3.5 h-3.5 text-sky-400" />}
              modified={sectionModified.detail}
              isOpen={openSections.detail}
              onToggle={toggleSection}
            />
            {openSections.detail && (
              <div className="p-3 space-y-2 bg-[#161B22]">
                <ColorGradientSlider label="Kết cấu" tooltip="Thay đổi độ rõ của chi tiết bề mặt nhỏ như vải, tóc, lá cây. Tăng làm rõ bề mặt; giảm làm mịn dịu da. Dùng nhẹ khi muốn nổi chi tiết mà không làm gắt ảnh." value={xmp.texture} min={-100} max={100} gradient={PRESENCE_GRADIENTS.texture.gradient} onChange={(v) => updateActiveXMP({ texture: v })} onReset={() => updateActiveXMP({ texture: 0 })} />
                <ColorGradientSlider label="Độ trong" tooltip="Tăng độ nổi khối và độ sắc cạnh ở vùng trung bình. Giúp ảnh phong cảnh hoặc kiến trúc sắc nét hơn; nên dùng nhẹ với chân dung." value={xmp.clarity} min={-100} max={100} gradient={PRESENCE_GRADIENTS.clarity.gradient} onChange={(v) => updateActiveXMP({ clarity: v })} onReset={() => updateActiveXMP({ clarity: 0 })} />
                <ColorGradientSlider label="Khử sương mù" tooltip="Giảm lớp mù mờ hoặc lóa sáng phủ trên ảnh. Tăng giúp ảnh sâu và trong trẻo hơn. Dùng khi chụp ngoại cảnh có sương hoặc bị lóa đèn." value={xmp.dehaze} min={-100} max={100} gradient={PRESENCE_GRADIENTS.dehaze.gradient} onChange={(v) => updateActiveXMP({ dehaze: v })} onReset={() => updateActiveXMP({ dehaze: 0 })} />
                <div className="pt-1.5 border-t border-[#262E3D] space-y-2">
                  <SliderRow label="Độ nét" tooltip="Tăng độ sắc sảo của các đường viền chi tiết. Dùng vừa phải để tránh gai hạt." value={xmp.sharpness} min={0} max={150} onChange={(v) => updateActiveXMP({ sharpness: v })} onReset={() => updateActiveXMP({ sharpness: 0 })} />
                  <SliderRow label="Mặt nạ biên" tooltip="Giới hạn làm nét chỉ ở đường viền chính, bỏ qua vùng da hoặc nền mịn. Kéo lên 50–70 khi chỉnh ảnh chân dung để da không bị sạn." value={xmp.sharpen_edge_masking} min={0} max={100} onChange={(v) => updateActiveXMP({ sharpen_edge_masking: v })} onReset={() => updateActiveXMP({ sharpen_edge_masking: 0 })} />
                  <SliderRow label="Tối 4 góc" tooltip="Làm tối hoặc sáng nhẹ quanh 4 góc ảnh. Kéo âm giúp hướng ánh nhìn vào chủ thể ở trung tâm." value={xmp.vignette_amount} min={-100} max={100} onChange={(v) => updateActiveXMP({ vignette_amount: v })} onReset={() => updateActiveXMP({ vignette_amount: 0 })} />
                </div>
              </div>
            )}
          </section>
        )}

        {/* 5. BỘ MÀU 3D (.CUBE LUT) */}
        {matchesTool('bộ màu 3d lut cube màu phim') && (
          <section ref={(el) => { sectionRefs.current.lut = el; }}>
            <AccordionHeader
              id="lut"
              title="Bộ màu 3D"
              icon={<Box className="w-3.5 h-3.5 text-[#06B6D4]" />}
              badge={activeLutId ? `${lutStrength}%` : undefined}
              modified={sectionModified.lut}
              isOpen={openSections.lut}
              onToggle={toggleSection}
            />
            {openSections.lut && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <button
                  onClick={onTriggerLutUpload}
                  className="mg-btn w-full py-1.5 px-2.5 rounded-lg border border-dashed border-[#3B82F6]/50 bg-[#1E3A5F]/35 hover:bg-[#1E3A5F]/60 text-[#93C5FD] text-[11px] font-semibold flex items-center justify-center gap-1.5"
                  title="Nạp tệp bộ màu 3D định dạng .cube từ máy tính"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Nạp tệp bộ màu 3D (.cube)
                </button>

                {customLUTs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex flex-col gap-1 max-h-32 overflow-y-auto">
                      <button
                        onClick={() => setActiveLutId(null)}
                        className={`px-2 py-1 rounded-md text-left text-[11px] font-medium ${
                          !activeLutId ? 'bg-[#3B82F6] text-white' : 'bg-[#1E2530] text-[#D1D5DB] hover:bg-[#262F3D]'
                        }`}
                      >
                        Không dùng bộ màu 3D
                      </button>
                      {customLUTs.map((lut) => (
                        <div
                          key={lut.id}
                          onClick={() => setActiveLutId(lut.id)}
                          className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center justify-between cursor-pointer ${
                            activeLutId === lut.id
                              ? 'bg-[#3B82F6] text-white'
                              : 'bg-[#1E2530] text-[#E5E7EB] hover:bg-[#262F3D]'
                          }`}
                        >
                          <span className="truncate">
                            {lut.name} ({lut.size}³)
                          </span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              removeCustomLUT(lut.id);
                            }}
                            className="p-0.5 opacity-70 hover:opacity-100"
                            title="Xóa bộ màu 3D"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>

                    {activeLutId && (
                      <SliderRow
                        label="Cường độ bộ màu 3D"
                        tooltip="Điều chỉnh mức độ áp dụng của bộ màu 3D đang chọn."
                        value={lutStrength}
                        defaultValue={80}
                        min={0}
                        max={100}
                        suffix="%"
                        onChange={(v) => setLutStrength(v)}
                        onReset={() => setLutStrength(80)}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* 6. HIỆU CHỈNH MÀU MÁY ẢNH */}
        {matchesTool('hiệu chỉnh màu máy ảnh camera calibration ám màu vùng tối đỏ xanh lá xanh dương') && (
          <section ref={(el) => { sectionRefs.current.calibration = el; }}>
            <AccordionHeader
              id="calibration"
              title="Hiệu chỉnh màu máy ảnh"
              icon={<Camera className="w-3.5 h-3.5 text-emerald-400" />}
              modified={sectionModified.calibration}
              isOpen={openSections.calibration}
              onToggle={toggleSection}
            />
            {openSections.calibration && (
              <div className="p-3 space-y-2 bg-[#161B22]">
                <SliderRow label="Ám màu vùng tối" tooltip="Điều chỉnh sắc xanh lá hoặc hồng riêng ở vùng tối nhất của ảnh." value={xmp.shadow_tint} min={-100} max={100} onChange={(v) => updateActiveXMP({ shadow_tint: v })} onReset={() => updateActiveXMP({ shadow_tint: 0 })} />
                <SliderRow label="Sắc độ kênh Đỏ" dotColor="#EF4444" value={xmp.cal_red_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_red_hue: v })} onReset={() => updateActiveXMP({ cal_red_hue: 0 })} />
                <SliderRow label="Độ đậm kênh Đỏ" dotColor="#EF4444" value={xmp.cal_red_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_red_sat: v })} onReset={() => updateActiveXMP({ cal_red_sat: 0 })} />
                <SliderRow label="Sắc độ kênh Xanh lá" dotColor="#22C55E" value={xmp.cal_green_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_green_hue: v })} onReset={() => updateActiveXMP({ cal_green_hue: 0 })} />
                <SliderRow label="Độ đậm kênh Xanh lá" dotColor="#22C55E" value={xmp.cal_green_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_green_sat: v })} onReset={() => updateActiveXMP({ cal_green_sat: 0 })} />
                <SliderRow label="Sắc độ kênh Xanh dương" dotColor="#3B82F6" value={xmp.cal_blue_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_blue_hue: v })} onReset={() => updateActiveXMP({ cal_blue_hue: 0 })} />
                <SliderRow label="Độ đậm kênh Xanh dương" dotColor="#3B82F6" value={xmp.cal_blue_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_blue_sat: v })} onReset={() => updateActiveXMP({ cal_blue_sat: 0 })} />
              </div>
            )}
          </section>
        )}

        {/* 7. QUẢN LÝ MÀU SẮC & XEM THỬ MÀU IN (SOFT PROOFING) */}
        {matchesTool('quản lý màu không gian màu icc srgb adobe rgb display p3 xem thử màu in soft proofing vượt dải màu') && (
          <section ref={(el) => { sectionRefs.current.colorMgmt = el; }}>
            <AccordionHeader
              id="colorMgmt"
              title="Quản lý màu & Xem thử"
              icon={<Monitor className="w-3.5 h-3.5 text-[#06B6D4]" />}
              badge={softProofEnabled ? softProofProfile.toUpperCase() : undefined}
              modified={sectionModified.colorMgmt}
              isOpen={openSections.colorMgmt}
              onToggle={toggleSection}
            />
            {openSections.colorMgmt && (
              <div className="p-3 space-y-2.5 bg-[#161B22] text-[11px]">
                <div className="p-2.5 rounded-lg bg-[#0D1117] border border-[#262E3D] space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-[#9CA3AF]">Hồ sơ màu ảnh gốc:</span>
                    <span className="font-semibold text-[#F3F4F6] text-right truncate max-w-[165px]">
                      {activeColorProfileInfo?.is_raw
                        ? 'RAW 16-bit (Cảm biến gốc)'
                        : activeColorProfileInfo?.is_color_tagged
                        ? activeColorProfileInfo.color_profile_description
                        : 'Chưa nhúng ICC'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-[#9CA3AF]">Không gian xử lý:</span>
                    <span className="font-semibold text-[#60A5FA]">Linear Rec.2020 (32-bit)</span>
                  </div>
                  {activeColorProfileInfo?.camera_model && (
                    <div className="flex items-center justify-between text-[10px] text-[#9CA3AF] pt-0.5 border-t border-[#1E2530]">
                      <span>Thiết bị:</span>
                      <span className="truncate max-w-[175px]">
                        {[activeColorProfileInfo.camera_make, activeColorProfileInfo.camera_model]
                          .filter(Boolean)
                          .join(' ')}
                        {activeColorProfileInfo.lens_model ? ` • ${activeColorProfileInfo.lens_model}` : ''}
                      </span>
                    </div>
                  )}
                </div>

                {!activePhoto?.is_raw && activeColorProfileInfo && !activeColorProfileInfo.is_color_tagged && (
                  <div className="space-y-1">
                    <label htmlFor="assumed-icc-select" className="text-[10.5px] font-semibold text-[#D1D5DB] block">
                      Giả định màu cho ảnh không nhúng ICC
                    </label>
                    <select
                      id="assumed-icc-select"
                      value={assumedInputProfile}
                      onChange={(e) => setAssumedInputProfile(e.target.value as AssumedInputProfileId)}
                      className="w-full px-2 py-1 text-[11px] bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
                    >
                      <option value="srgb">Mặc định sRGB (Khuyên dùng)</option>
                      <option value="display_p3">Display P3 (Ảnh chụp điện thoại/Mac)</option>
                      <option value="adobe_rgb">Adobe RGB (1998) (Máy ảnh đặt AdobeRGB)</option>
                    </select>
                  </div>
                )}

                <div className="pt-1.5 border-t border-[#262E3D] space-y-2">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-semibold text-[#E5E7EB] flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 text-[#06B6D4]" />
                      Xem thử màu xuất / in (Soft Proof)
                    </span>
                    <input
                      type="checkbox"
                      checked={softProofEnabled}
                      onChange={(e) => setSoftProofEnabled(e.target.checked)}
                      className="rounded accent-[#3B82F6]"
                    />
                  </label>

                  {softProofEnabled && (
                    <div className="space-y-2 p-2.5 rounded-lg bg-[var(--ai-surface)] border border-[var(--ai-border)]">
                      <div className="space-y-1">
                        <label htmlFor="soft-proof-profile" className="text-[10.5px] text-[#9CA3AF] block">
                          Mô phỏng không gian màu đích
                        </label>
                        <select
                          id="soft-proof-profile"
                          value={softProofProfile}
                          onChange={(e) => setSoftProofProfile(e.target.value as SoftProofProfileId)}
                          className="w-full px-2 py-1 text-[11px] bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
                        >
                          <option value="srgb">sRGB IEC61966-2.1 (Web &amp; Giao khách)</option>
                          <option value="adobe_rgb">Adobe RGB (1998) (In ấn Lab)</option>
                          <option value="display_p3">Display P3 (Màn hình rộng)</option>
                        </select>
                      </div>

                      <label className="flex items-center gap-2 text-[10.5px] text-[#D1D5DB] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={softProofGamutWarning}
                          onChange={(e) => setSoftProofGamutWarning(e.target.checked)}
                          className="rounded accent-[#06B6D4]"
                        />
                        Báo vùng màu vượt ngưỡng bằng màu xanh ngọc
                      </label>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};

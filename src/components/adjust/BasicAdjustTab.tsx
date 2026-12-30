/**
 * Tab "Cơ bản" của bảng chỉnh sửa (AdjustPanel).
 * Gồm 4 nhóm dễ tiếp cận cho người mới:
 *  1. Ánh sáng (Phơi sáng, Tương phản, Vùng sáng/tối, Điểm trắng/đen)
 *  2. Cân bằng trắng & Cấu hình màu máy ảnh (Bradford LMS / RAW Kelvin)
 *  3. Màu sắc (Cường độ bộ màu, Độ rực màu, Độ bão hòa, Đen trắng)
 *  4. Độ nét cơ bản
 */
import React from 'react';
import { Focus, Palette, Search, Sun, WandSparkles, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { CameraProfileId, PhotoEditState, PhotoItem, WBModeId } from '../../types';
import { ColorGradientSlider } from '../ColorGradientSlider';
import {
  BASIC_TONE_GRADIENTS,
  PRESENCE_GRADIENTS,
  WHITE_BALANCE_GRADIENTS,
} from '../sliderGradients';
import {
  AccordionHeader,
  DevelopSectionKey,
  LiveHistogramSubscriber,
  SliderRow,
} from './AdjustPrimitives';

interface BasicAdjustTabProps {
  disabled: boolean;
  showHistogramPref: boolean;
  toolSearch: string;
  setToolSearch: (v: string) => void;
  matchesTool: (keywords: string) => boolean;
  edit: PhotoEditState;
  activePhoto: PhotoItem | null;
  openSections: Record<DevelopSectionKey, boolean>;
  sectionModified: Record<DevelopSectionKey, boolean>;
  toggleSection: (key: DevelopSectionKey) => void;
  sectionRefs: React.MutableRefObject<Record<string, HTMLElement | null>>;
  scrollAreaRef: React.RefObject<HTMLDivElement | null>;
}

export const BasicAdjustTab: React.FC<BasicAdjustTabProps> = ({
  disabled,
  showHistogramPref,
  toolSearch,
  setToolSearch,
  matchesTool,
  edit,
  activePhoto,
  openSections,
  sectionModified,
  toggleSection,
  sectionRefs,
  scrollAreaRef,
}) => {
  const updateActiveXMP = useAppStore((s) => s.updateActiveXMP);
  const updateActiveAdjust = useAppStore((s) => s.updateActiveAdjust);
  const setActiveAdjustTab = useAppStore((s) => s.setActiveAdjustTab);
  const xmp = edit.xmp;

  return (
    <div
      ref={scrollAreaRef}
      className={`mg-panel-fade flex-1 overflow-y-auto ${disabled ? 'opacity-45 pointer-events-none' : ''}`}
    >
      {/* Thẻ lối tắt 1 chạm Tự động cân chỉnh AI + Biểu đồ sáng + Tìm kiếm */}
      <div className="p-3.5 space-y-2.5 border-b border-[var(--border)] bg-[var(--panel-bg)]">
        <button
          type="button"
          onClick={() => setActiveAdjustTab('ai')}
          className="mg-btn w-full p-2.5 rounded-xl bg-[var(--ai-surface)] border border-[var(--ai-border)] hover:border-[var(--ai-accent)] flex items-center justify-between gap-2 text-left"
          title="Chuyển sang Tự động cân chỉnh ánh sáng, màu sắc và làm đẹp chân dung chỉ với 1 bấm"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[var(--ai-accent)] text-[#04232b] flex items-center justify-center shrink-0">
              <WandSparkles className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <div className="text-[11.5px] font-bold text-[var(--text-primary)] truncate">
                Tự động cân chỉnh AI
              </div>
              <div className="text-[10px] text-[#7dd3fc] truncate">
                Cân sáng, màu &amp; da tự nhiên trong 1 bấm
              </div>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-[var(--ai-accent)] text-[#04232b] text-[10px] font-bold shrink-0">
            Mở →
          </span>
        </button>

        {showHistogramPref && <LiveHistogramSubscriber />}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="adjust-tool-search"
            name="adjust-tool-search"
            aria-label="Tìm công cụ chỉnh sửa"
            type="text"
            value={toolSearch}
            onChange={(e) => setToolSearch(e.target.value)}
            placeholder="Tìm nhanh: phơi sáng, tương phản, nhiệt độ..."
            className="w-full pl-8 pr-6 py-1.5 text-[11px] bg-[var(--input-bg)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
          {toolSearch && (
            <button
              type="button"
              aria-label="Xóa tìm kiếm công cụ"
              onClick={() => setToolSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F3F4F6]"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="divide-y divide-[#262E3D]">
        {/* 1. ÁNH SÁNG */}
        {matchesTool('ánh sáng phơi sáng exposure tương phản contrast vùng sáng highlights vùng tối shadows điểm trắng whites điểm đen blacks tự động auto') && (
          <section ref={(el) => { sectionRefs.current.light = el; }}>
            <AccordionHeader
              id="light"
              title="Ánh sáng"
              icon={<Sun className="w-3.5 h-3.5 text-amber-400" />}
              modified={sectionModified.light}
              isOpen={openSections.light}
              onToggle={toggleSection}
            />
            {openSections.light && (
              <div className="p-3 space-y-2 bg-[#161B22]">
                <div className="flex items-center gap-2 pb-1">
                  <button
                    onClick={() => updateActiveXMP({ auto_tone: !xmp.auto_tone })}
                    className={`mg-btn flex-1 py-1 rounded-md text-[11px] font-semibold border ${
                      xmp.auto_tone
                        ? 'bg-[#3B82F6] text-white border-[#3B82F6]'
                        : 'bg-[#1E2530] text-[#D1D5DB] border-[#262E3D] hover:bg-[#262F3D]'
                    }`}
                    title="Tự động cân bằng độ sáng và tương phản nhanh cho ảnh"
                  >
                    Tự động ánh sáng
                  </button>
                </div>
                <ColorGradientSlider
                  label="Phơi sáng"
                  tooltip="Thay đổi độ sáng tổng thể của toàn bộ bức ảnh. Kéo sang phải làm ảnh sáng hơn, sang trái làm tối lại. Dùng khi ảnh chụp bị thiếu sáng hoặc quá chói."
                  value={xmp.exposure}
                  min={-3}
                  max={3}
                  step={0.05}
                  suffix=" EV"
                  gradient={BASIC_TONE_GRADIENTS.exposure.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.exposure.showCenterTick}
                  onChange={(v) => updateActiveXMP({ exposure: v })}
                  onReset={() => updateActiveXMP({ exposure: 0 })}
                />
                <ColorGradientSlider
                  label="Tương phản"
                  tooltip="Thay đổi độ chênh lệch giữa vùng sáng và vùng tối. Tăng giúp ảnh rõ khối và sắc nét hơn; giảm giúp ảnh dịu nhẹ. Dùng khi ảnh bị nhạt, thiếu chiều sâu."
                  value={xmp.contrast}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.contrast.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.contrast.showCenterTick}
                  onChange={(v) => updateActiveXMP({ contrast: v })}
                  onReset={() => updateActiveXMP({ contrast: 0 })}
                />
                <ColorGradientSlider
                  label="Vùng sáng"
                  tooltip="Điều chỉnh riêng các vùng sáng mạnh như bầu trời, đèn hoặc áo trắng. Kéo giảm giúp lấy lại chi tiết bị lóa. Dùng khi vùng sáng quá gắt nhưng phần còn lại vẫn vừa đủ."
                  value={xmp.highlights}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.highlights.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.highlights.showCenterTick}
                  onChange={(v) => updateActiveXMP({ highlights: v })}
                  onReset={() => updateActiveXMP({ highlights: 0 })}
                />
                <ColorGradientSlider
                  label="Vùng tối"
                  tooltip="Điều chỉnh riêng phần bóng tối trong ảnh. Kéo tăng giúp nhìn rõ khuôn mặt hoặc chi tiết bị tối mà không làm cháy nền sáng. Dùng cho ảnh ngược sáng hoặc trong nhà."
                  value={xmp.shadows}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.shadows.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.shadows.showCenterTick}
                  onChange={(v) => updateActiveXMP({ shadows: v })}
                  onReset={() => updateActiveXMP({ shadows: 0 })}
                />
                <ColorGradientSlider
                  label="Điểm trắng"
                  tooltip="Thay đổi điểm sáng nhất trong ảnh. Tăng giúp ảnh trong và rực rỡ hơn; giảm tránh bị cháy trắng. Dùng để hoàn thiện độ trong sau khi chỉnh Phơi sáng."
                  value={xmp.whites}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.whites.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.whites.showCenterTick}
                  onChange={(v) => updateActiveXMP({ whites: v })}
                  onReset={() => updateActiveXMP({ whites: 0 })}
                />
                <ColorGradientSlider
                  label="Điểm đen"
                  tooltip="Thay đổi độ sâu của vùng đen nhất trong ảnh. Giảm giúp ảnh sâu và bớt mờ đục; tăng tạo cảm giác mềm kiểu phim. Dùng khi ảnh có cảm giác bị xám mờ."
                  value={xmp.blacks}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.blacks.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.blacks.showCenterTick}
                  onChange={(v) => updateActiveXMP({ blacks: v })}
                  onReset={() => updateActiveXMP({ blacks: 0 })}
                />
              </div>
            )}
          </section>
        )}

        {/* 2. CÂN BẰNG TRẮNG & CẤU HÌNH MÀU MÁY ẢNH */}
        {matchesTool('cân bằng trắng white balance nhiệt độ temp sắc thái tint ấm lạnh cấu hình màu máy ảnh') && (
          <section ref={(el) => { sectionRefs.current.wb = el; }}>
            <AccordionHeader
              id="wb"
              title="Cân bằng trắng"
              icon={<Palette className="w-3.5 h-3.5 text-sky-400" />}
              modified={sectionModified.wb || (xmp.wb_mode && xmp.wb_mode !== 'as_shot')}
              isOpen={openSections.wb}
              onToggle={toggleSection}
            />
            {openSections.wb && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="wb-mode-select" className="text-[10.5px] font-semibold text-[#9CA3AF] block">
                      Chế độ CB trắng
                    </label>
                    <select
                      id="wb-mode-select"
                      value={xmp.wb_mode || 'as_shot'}
                      onChange={(e) => {
                        const mode = e.target.value as WBModeId;
                        if (mode === 'as_shot') {
                          updateActiveXMP({ wb_mode: 'as_shot', temp: 0, tint: 0 });
                        } else if (!activePhoto?.is_raw) {
                          // Ánh xạ preset cân bằng trắng sang dịch chuyển Bradford cho ảnh JPEG/PNG
                          const presetShifts: Record<string, [number, number]> = {
                            auto: [0, 0],
                            daylight: [6, 0],
                            cloudy: [18, 3],
                            shade: [28, 5],
                            tungsten: [-36, -2],
                            fluorescent: [-18, 12],
                            custom: [xmp.temp, xmp.tint],
                          };
                          const [pt, pg] = presetShifts[mode] || [0, 0];
                          updateActiveXMP({ wb_mode: mode, temp: pt, tint: pg });
                        } else {
                          updateActiveXMP({ wb_mode: mode });
                        }
                      }}
                      className="w-full px-2 py-1 text-[11px] bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
                    >
                      <option value="as_shot">Theo máy chụp (Gốc)</option>
                      {activePhoto?.is_raw && <option value="auto">Tự động (Cảm biến RAW)</option>}
                      <option value="daylight">Ánh sáng ban ngày (5500K)</option>
                      <option value="cloudy">Trời nhiều mây (6500K)</option>
                      <option value="shade">Bóng râm (7500K)</option>
                      <option value="tungsten">Đèn sợi đốt (2850K)</option>
                      <option value="fluorescent">Đèn huỳnh quang (3800K)</option>
                      <option value="custom">Tùy chỉnh</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="cam-profile-select" className="text-[10.5px] font-semibold text-[#9CA3AF] block">
                      Cấu hình màu máy ảnh
                    </label>
                    <select
                      id="cam-profile-select"
                      value={xmp.camera_profile || 'camera_standard'}
                      onChange={(e) =>
                        updateActiveXMP({ camera_profile: e.target.value as CameraProfileId })
                      }
                      className="w-full px-2 py-1 text-[11px] bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] focus:outline-none focus:border-[#3B82F6]"
                    >
                      <option value="camera_standard">Tiêu chuẩn (Standard)</option>
                      <option value="camera_portrait">Chân dung dịu da (Portrait)</option>
                      <option value="camera_landscape">Phong cảnh rực rỡ (Landscape)</option>
                      <option value="camera_neutral">Trung tính (Neutral)</option>
                      <option value="camera_faithful">Trung thực (Faithful)</option>
                      <option value="camera_vivid">Sống động (Vivid)</option>
                    </select>
                  </div>
                </div>

                {activePhoto?.is_raw && xmp.wb_mode === 'custom' && (
                  <SliderRow
                    label="Nhiệt độ Kelvin (RAW)"
                    tooltip="Điều chỉnh trực tiếp nhiệt độ màu Kelvin trên dữ liệu cảm biến RAW 16-bit."
                    value={xmp.wb_kelvin || 5500}
                    defaultValue={5500}
                    min={2000}
                    max={12000}
                    step={50}
                    suffix="K"
                    onChange={(v) => updateActiveXMP({ wb_kelvin: v })}
                    onReset={() => updateActiveXMP({ wb_kelvin: 5500 })}
                  />
                )}

                <ColorGradientSlider
                  label="Nhiệt độ màu"
                  tooltip="Thay đổi độ ấm hoặc lạnh theo phép thích nghi sắc độ Bradford trong không gian ánh sáng tuyến tính. Kéo sang phải làm ảnh vàng ấm hơn, sang trái làm xanh mát hơn mà không làm lệch độ sáng."
                  value={xmp.temp}
                  min={-100}
                  max={100}
                  gradient={WHITE_BALANCE_GRADIENTS.temp.gradient}
                  showCenterTick={WHITE_BALANCE_GRADIENTS.temp.showCenterTick}
                  onChange={(v) => updateActiveXMP({ temp: v })}
                  onReset={() => updateActiveXMP({ temp: 0 })}
                />
                <ColorGradientSlider
                  label="Sắc thái"
                  tooltip="Cân chỉnh giữa sắc xanh lá và hồng trên trục trực giao CIE 1960 UCS. Kéo nhẹ giúp khử ám xanh đèn huỳnh quang hoặc ám hồng trên da."
                  value={xmp.tint}
                  min={-100}
                  max={100}
                  gradient={WHITE_BALANCE_GRADIENTS.tint.gradient}
                  showCenterTick={WHITE_BALANCE_GRADIENTS.tint.showCenterTick}
                  onChange={(v) => updateActiveXMP({ tint: v })}
                  onReset={() => updateActiveXMP({ tint: 0 })}
                />
              </div>
            )}
          </section>
        )}

        {/* 3. MÀU SẮC */}
        {matchesTool('màu sắc cơ bản bộ màu preset độ rực vibrance bão hòa saturation đen trắng bw') && (
          <section ref={(el) => { sectionRefs.current.color = el; }}>
            <AccordionHeader
              id="color"
              title="Màu sắc"
              icon={<Palette className="w-3.5 h-3.5 text-[#06B6D4]" />}
              badge={edit.preset_name ? edit.preset_name.slice(0, 14) : undefined}
              modified={sectionModified.color}
              isOpen={openSections.color}
              onToggle={toggleSection}
            />
            {openSections.color && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <SliderRow
                  label="Cường độ bộ màu"
                  tooltip="Thay đổi mức độ đậm nhạt của bộ màu đang áp dụng. Kéo giảm giúp giữ lại nhiều màu gốc hơn. Dùng khi bộ màu bạn chọn hơi quá mạnh so với ảnh."
                  value={edit.adjust.preset_amount}
                  defaultValue={100}
                  min={0}
                  max={100}
                  suffix="%"
                  onChange={(v) => updateActiveAdjust({ preset_amount: v })}
                  onReset={() => updateActiveAdjust({ preset_amount: 100 })}
                />
                <ColorGradientSlider
                  label="Độ rực màu"
                  tooltip="Tăng độ tươi cho các màu còn nhạt mà vẫn bảo vệ tông da tự nhiên. Tạo cảm giác ảnh tươi tắn không bị gắt. Dùng thay cho Độ bão hòa khi chỉnh ảnh có người."
                  value={xmp.vibrance}
                  min={-100}
                  max={100}
                  gradient={PRESENCE_GRADIENTS.vibrance.gradient}
                  onChange={(v) => updateActiveXMP({ vibrance: v })}
                  onReset={() => updateActiveXMP({ vibrance: 0 })}
                />
                <ColorGradientSlider
                  label="Độ bão hòa"
                  tooltip="Tăng hoặc giảm độ đậm của tất cả mọi màu trong ảnh cùng lúc. Kéo quá cao dễ làm màu da bị cam gắt. Dùng nhẹ tay để điều chỉnh độ đậm tổng thể."
                  value={xmp.saturation}
                  min={-100}
                  max={100}
                  gradient={PRESENCE_GRADIENTS.saturation.gradient}
                  onChange={(v) => updateActiveXMP({ saturation: v })}
                  onReset={() => updateActiveXMP({ saturation: 0 })}
                />
                <button
                  onClick={() => updateActiveXMP({ convert_to_grayscale: !xmp.convert_to_grayscale })}
                  className={`mg-btn w-full py-1 rounded-md text-[11px] font-semibold border ${
                    xmp.convert_to_grayscale
                      ? 'bg-[#F3F4F6] text-[#0D1117] border-[#F3F4F6]'
                      : 'bg-[#1E2530] text-[#D1D5DB] border-[#262E3D] hover:bg-[#262F3D]'
                  }`}
                  title="Chuyển ảnh sang phong cách Đen trắng nghệ thuật"
                >
                  Ảnh Đen trắng
                </button>
              </div>
            )}
          </section>
        )}

        {/* 4. ĐỘ NÉT CƠ BẢN */}
        {matchesTool('độ nét sharpness chi tiết sắc nét') && (
          <section ref={(el) => { sectionRefs.current.sharpBasic = el; }}>
            <AccordionHeader
              id="sharpBasic"
              title="Độ nét"
              icon={<Focus className="w-3.5 h-3.5 text-emerald-400" />}
              modified={sectionModified.sharpBasic}
              isOpen={openSections.sharpBasic}
              onToggle={toggleSection}
            />
            {openSections.sharpBasic && (
              <div className="p-3 space-y-2 bg-[#161B22]">
                <SliderRow
                  label="Độ nét"
                  tooltip="Tăng độ rõ của các đường viền và chi tiết nhỏ. Kéo vừa phải giúp ảnh sắc sảo hơn; kéo quá cao sẽ gây gai hạt. Dùng nhẹ cho ảnh hơi mềm nét."
                  value={xmp.sharpness}
                  min={0}
                  max={150}
                  onChange={(v) => updateActiveXMP({ sharpness: v })}
                  onReset={() => updateActiveXMP({ sharpness: 0 })}
                />
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};

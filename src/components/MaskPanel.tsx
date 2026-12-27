import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Focus,
  Layers,
  Palette,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Sun,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import {
  createDefaultEdit,
  createDefaultMaskAdjustments,
  LocalMask,
  MaskType,
} from '../types';
import { ColorGradientSlider } from './ColorGradientSlider';
import {
  BASIC_TONE_GRADIENTS,
  HUE_SPECTRUM_GRADIENT,
  PRESENCE_GRADIENTS,
  WHITE_BALANCE_GRADIENTS,
} from './sliderGradients';

const EMPTY_EDIT = createDefaultEdit();

const NEUTRAL_TRACK_GRADIENT = 'linear-gradient(90deg, #1E2530 0%, #3B82F6 100%)';

const LinearGradientIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <line x1="3" y1="9" x2="21" y2="9" strokeOpacity="0.9" />
    <line x1="3" y1="14" x2="21" y2="14" strokeOpacity="0.5" strokeDasharray="2 2" />
    <line x1="3" y1="18" x2="21" y2="18" strokeOpacity="0.25" />
  </svg>
);

type MaskSectionKey = 'props' | 'light' | 'color' | 'detail';

export const MaskPanel: React.FC<{ disabled?: boolean }> = ({ disabled = false }) => {
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const masks = useAppStore((s) =>
    s.activePhotoId ? (s.editsByPhoto[s.activePhotoId] || EMPTY_EDIT).masks || [] : []
  );
  const activeMaskTool = useAppStore((s) => s.activeMaskTool);
  const selectedMaskId = useAppStore((s) => s.selectedMaskId);
  const showMaskOverlay = useAppStore((s) => s.showMaskOverlay);

  const setActiveMaskTool = useAppStore((s) => s.setActiveMaskTool);
  const setSelectedMaskId = useAppStore((s) => s.setSelectedMaskId);
  const setShowMaskOverlay = useAppStore((s) => s.setShowMaskOverlay);
  const pushActiveUndoSnapshot = useAppStore((s) => s.pushActiveUndoSnapshot);
  const updateLocalMask = useAppStore((s) => s.updateLocalMask);
  const updateLocalMaskAdjustments = useAppStore((s) => s.updateLocalMaskAdjustments);
  const duplicateLocalMask = useAppStore((s) => s.duplicateLocalMask);
  const deleteLocalMask = useAppStore((s) => s.deleteLocalMask);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [openSections, setOpenSections] = useState<Record<MaskSectionKey, boolean>>({
    props: true,
    light: true,
    color: true,
    detail: false,
  });

  const selectedMask: LocalMask | null =
    masks.find((m) => m.id === selectedMaskId) || masks[0] || null;

  const toggleTool = (tool: MaskType) => {
    setActiveMaskTool(activeMaskTool === tool ? null : tool);
  };

  const toggleSection = (key: MaskSectionKey) =>
    setOpenSections((s) => ({ ...s, [key]: !s[key] }));

  const renderTypeIcon = (type: MaskType) => {
    if (type === 'radial') return <Circle className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />;
    if (type === 'rectangle') return <Square className="w-3.5 h-3.5 text-[#06B6D4] shrink-0" />;
    return <LinearGradientIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  };

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      updateLocalMask(id, { name: trimmed }, true);
    }
    setRenamingId(null);
  };

  const adj = selectedMask?.adjustments;
  const sectionModified = {
    props: !!selectedMask && (selectedMask.feather !== 50 || selectedMask.opacity !== 100 || selectedMask.inverted),
    light:
      !!adj &&
      (adj.exposure !== 0 ||
        adj.contrast !== 0 ||
        adj.highlights !== 0 ||
        adj.shadows !== 0 ||
        adj.whites !== 0 ||
        adj.blacks !== 0),
    color:
      !!adj &&
      (adj.temp !== 0 ||
        adj.tint !== 0 ||
        adj.hue !== 0 ||
        adj.saturation !== 0 ||
        adj.vibrance !== 0 ||
        adj.color_overlay_amount !== 0),
    detail: !!adj && (adj.texture !== 0 || adj.clarity !== 0 || adj.sharpness !== 0),
  };

  const AccordionHeader: React.FC<{
    id: MaskSectionKey;
    title: string;
    icon: React.ReactNode;
    modified?: boolean;
    rightAction?: React.ReactNode;
  }> = ({ id, title, icon, modified, rightAction }) => (
    <div className="w-full flex items-center justify-between px-3 py-2 bg-[#1A202B] hover:bg-[#222A38] transition-colors">
      <button
        type="button"
        onClick={() => toggleSection(id)}
        aria-expanded={openSections[id]}
        className="flex-1 flex items-center gap-1.5 text-[11.5px] font-bold text-[#F3F4F6] text-left"
      >
        {openSections[id] ? (
          <ChevronDown className="w-3.5 h-3.5 text-[#9CA3AF]" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" />
        )}
        {icon}
        <span>{title}</span>
        {modified && (
          <span
            className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] shrink-0"
            title="Nhóm này đang có chỉnh sửa"
          />
        )}
      </button>
      {rightAction}
    </div>
  );

  return (
    <div
      data-mask-panel="true"
      className={`mg-panel-fade flex-1 overflow-y-auto ${
        disabled || !activePhotoId ? 'opacity-45 pointer-events-none' : ''
      }`}
    >
      {/* Top: Create Mask Tools & Mask List */}
      <div className="p-2.5 space-y-2.5 border-b border-[#262E3D] bg-[#161B22]">
        <div className="flex items-center justify-between">
          <div className="text-[11.5px] font-bold text-[#F3F4F6] flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#3B82F6]" />
            Tạo mặt nạ mới
          </div>
          <button
            type="button"
            onClick={() => setShowMaskOverlay(!showMaskOverlay)}
            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border flex items-center gap-1 ${
              showMaskOverlay
                ? 'bg-[#06B6D4]/15 text-[#22D3EE] border-[#06B6D4]/35'
                : 'bg-[#0D1117] text-[#9CA3AF] border-[#262E3D]'
            }`}
            title="Bật/tắt hiển thị đường viền và vùng phủ trực quan của mặt nạ (không ảnh hưởng ảnh xuất)"
          >
            {showMaskOverlay ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            {showMaskOverlay ? 'Hiện vùng chọn' : 'Ẩn vùng chọn'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            aria-pressed={activeMaskTool === 'radial'}
            onClick={() => toggleTool('radial')}
            title="Vẽ mặt nạ hình tròn hoặc elip bằng cách kéo chuột trên ảnh"
            className={`mg-btn py-1.5 px-1.5 rounded-lg border text-[10.5px] font-semibold flex flex-col items-center gap-1 ${
              activeMaskTool === 'radial'
                ? 'bg-[#3B82F6] text-white border-[#3B82F6] shadow-sm'
                : 'bg-[#0D1117] text-[#D1D5DB] border-[#262E3D] hover:bg-[#1E2530]'
            }`}
          >
            <Circle className="w-3.5 h-3.5" />
            <span>Tròn / Elip</span>
          </button>

          <button
            type="button"
            aria-pressed={activeMaskTool === 'rectangle'}
            onClick={() => toggleTool('rectangle')}
            title="Vẽ mặt nạ hình vuông hoặc chữ nhật bằng cách kéo chuột trên ảnh"
            className={`mg-btn py-1.5 px-1.5 rounded-lg border text-[10.5px] font-semibold flex flex-col items-center gap-1 ${
              activeMaskTool === 'rectangle'
                ? 'bg-[#3B82F6] text-white border-[#3B82F6] shadow-sm'
                : 'bg-[#0D1117] text-[#D1D5DB] border-[#262E3D] hover:bg-[#1E2530]'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            <span>Chữ nhật</span>
          </button>

          <button
            type="button"
            aria-pressed={activeMaskTool === 'linear'}
            onClick={() => toggleTool('linear')}
            title="Kéo từ điểm đầu đến điểm cuối để tạo chuyển sắc mượt (phù hợp chỉnh bầu trời hoặc tiền cảnh)"
            className={`mg-btn py-1.5 px-1.5 rounded-lg border text-[10.5px] font-semibold flex flex-col items-center gap-1 ${
              activeMaskTool === 'linear'
                ? 'bg-[#06B6D4] text-[#04232B] border-[#06B6D4] shadow-sm'
                : 'bg-[#0D1117] text-[#D1D5DB] border-[#262E3D] hover:bg-[#1E2530]'
            }`}
          >
            <LinearGradientIcon className="w-3.5 h-3.5" />
            <span>Tuyến tính</span>
          </button>
        </div>

        {activeMaskTool && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#11222B] border border-[#06B6D4]/35 text-[10.5px] text-[#22D3EE]">
            <span>Kéo chuột trực tiếp trên ảnh để vẽ mặt nạ</span>
            <button
              type="button"
              onClick={() => setActiveMaskTool(null)}
              className="underline font-semibold shrink-0"
            >
              Hủy
            </button>
          </div>
        )}

        {/* Mask List */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="font-semibold text-[#D1D5DB]">Danh sách mặt nạ ({masks.length})</span>
            {masks.length > 0 && (
              <span className="text-[10px] text-[#6B7280]">Áp dụng từ trên xuống</span>
            )}
          </div>

          {masks.length === 0 ? (
            <div className="py-3 text-center text-[11px] text-[#9CA3AF] bg-[#0D1117]/60 rounded-lg border border-[#262E3D]">
              Chưa có mặt nạ nào. Chọn một công cụ ở trên và kéo trên ảnh.
            </div>
          ) : (
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {masks.map((m) => {
                const isSel = selectedMask?.id === m.id;
                return (
                  <div
                    key={m.id}
                    onClick={() => setSelectedMaskId(m.id)}
                    className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-[#1E3A5F]/55 border-[#3B82F6] text-[#F3F4F6]'
                        : 'bg-[#0D1117] border-[#262E3D] text-[#D1D5DB] hover:bg-[#1E2530]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {renderTypeIcon(m.type)}
                      {renamingId === m.id ? (
                        <input
                          autoFocus
                          value={renameDraft}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => commitRename(m.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(m.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="w-full px-1.5 py-0.5 text-[11px] bg-[#161B22] border border-[#3B82F6] rounded text-[#F3F4F6] outline-none"
                        />
                      ) : (
                        <span className={`text-[11px] font-medium truncate ${!m.enabled ? 'line-through opacity-50' : ''}`}>
                          {m.name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        aria-label={m.visible ? 'Ẩn mặt nạ' : 'Hiện mặt nạ'}
                        onClick={(e) => {
                          e.stopPropagation();
                          updateLocalMask(m.id, { visible: !m.visible, enabled: !m.visible }, true);
                        }}
                        className="p-1 rounded hover:bg-white/10 text-[#9CA3AF] hover:text-[#F3F4F6]"
                        title={m.visible ? 'Tắt tạm thời mặt nạ này' : 'Bật lại mặt nạ này'}
                      >
                        {m.visible && m.enabled ? <Eye className="w-3 h-3 text-[#60A5FA]" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        aria-label="Đổi tên mặt nạ"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingId(m.id);
                          setRenameDraft(m.name);
                        }}
                        className="p-1 rounded hover:bg-white/10 text-[#9CA3AF] hover:text-[#F3F4F6]"
                        title="Đổi tên mặt nạ"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Nhân bản mặt nạ"
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateLocalMask(m.id);
                        }}
                        className="p-1 rounded hover:bg-white/10 text-[#9CA3AF] hover:text-[#F3F4F6]"
                        title="Nhân bản mặt nạ"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Xóa mặt nạ"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteLocalMask(m.id);
                        }}
                        className="p-1 rounded hover:bg-red-500/20 text-[#9CA3AF] hover:text-red-400"
                        title="Xóa mặt nạ này"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Selected Mask Controls — identical Accordion + ColorGradientSlider style as main AdjustPanel */}
      {selectedMask && (
        <div className="divide-y divide-[#262E3D]">
          {/* 1. THUỘC TÍNH MẶT NẠ */}
          <section>
            <AccordionHeader
              id="props"
              title="Thuộc tính mặt nạ"
              icon={<SlidersHorizontal className="w-3.5 h-3.5 text-[#06B6D4]" />}
              modified={sectionModified.props}
              rightAction={
                <button
                  type="button"
                  onClick={() => {
                    pushActiveUndoSnapshot();
                    updateLocalMaskAdjustments(selectedMask.id, createDefaultMaskAdjustments(), false);
                  }}
                  className="text-[10px] text-[#9CA3AF] hover:text-[#F3F4F6] flex items-center gap-1 shrink-0"
                  title="Đặt lại toàn bộ thông số chỉnh sửa của mặt nạ này về 0"
                >
                  <RotateCcw className="w-3 h-3" />
                  Đặt lại
                </button>
              }
            />
            {openSections.props && (
              <div className="p-3 space-y-2.5 bg-[#161B22]">
                <ColorGradientSlider
                  label="Độ mềm viền (Feather)"
                  tooltip="Điều chỉnh độ chuyển mượt giữa vùng mặt nạ và phần còn lại của ảnh."
                  value={selectedMask.feather}
                  defaultValue={50}
                  min={0}
                  max={100}
                  suffix="%"
                  gradient={NEUTRAL_TRACK_GRADIENT}
                  showCenterTick={false}
                  onChange={(v) => updateLocalMask(selectedMask.id, { feather: v })}
                  onReset={() => updateLocalMask(selectedMask.id, { feather: 50 }, true)}
                />
                <ColorGradientSlider
                  label="Độ mờ đục (Opacity)"
                  tooltip="Điều chỉnh cường độ tổng thể của mặt nạ."
                  value={selectedMask.opacity}
                  defaultValue={100}
                  min={0}
                  max={100}
                  suffix="%"
                  gradient={NEUTRAL_TRACK_GRADIENT}
                  showCenterTick={false}
                  onChange={(v) => updateLocalMask(selectedMask.id, { opacity: v })}
                  onReset={() => updateLocalMask(selectedMask.id, { opacity: 100 }, true)}
                />

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => updateLocalMask(selectedMask.id, { inverted: !selectedMask.inverted }, true)}
                    className={`mg-btn py-1.5 px-2 rounded-lg border text-[10.5px] font-semibold flex items-center justify-center gap-1 ${
                      selectedMask.inverted
                        ? 'bg-[#3B82F6] text-white border-[#3B82F6]'
                        : 'bg-[#1E2530] text-[#D1D5DB] border-[#262E3D] hover:bg-[#262F3D]'
                    }`}
                    title="Đảo ngược vùng ảnh hưởng: chỉnh phần bên ngoài thay vì bên trong mặt nạ"
                  >
                    <FlipHorizontal2 className="w-3 h-3" />
                    {selectedMask.inverted ? 'Đã đảo ngược' : 'Đảo ngược vùng'}
                  </button>

                  <button
                    type="button"
                    onClick={() => updateLocalMask(selectedMask.id, { show_overlay: !selectedMask.show_overlay })}
                    className={`mg-btn py-1.5 px-2 rounded-lg border text-[10.5px] font-semibold flex items-center justify-center gap-1 ${
                      selectedMask.show_overlay
                        ? 'bg-[#06B6D4]/20 text-[#22D3EE] border-[#06B6D4]/40'
                        : 'bg-[#1E2530] text-[#9CA3AF] border-[#262E3D] hover:bg-[#262F3D]'
                    }`}
                    title="Hiển thị đường viền xem vùng mặt nạ (không xuất vào ảnh)"
                  >
                    {selectedMask.show_overlay ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    Lớp phủ xem vùng
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 2. ÁNH SÁNG */}
          <section>
            <AccordionHeader
              id="light"
              title="Ánh sáng"
              icon={<Sun className="w-3.5 h-3.5 text-amber-400" />}
              modified={sectionModified.light}
            />
            {openSections.light && (
              <div className="p-3 space-y-2 bg-[#161B22]">
                <ColorGradientSlider
                  label="Phơi sáng"
                  tooltip="Thay đổi độ sáng trong vùng mặt nạ."
                  value={selectedMask.adjustments.exposure}
                  min={-3}
                  max={3}
                  step={0.05}
                  suffix=" EV"
                  gradient={BASIC_TONE_GRADIENTS.exposure.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.exposure.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { exposure: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { exposure: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Tương phản"
                  tooltip="Tăng hoặc giảm độ chênh lệch sáng tối trong vùng mặt nạ."
                  value={selectedMask.adjustments.contrast}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.contrast.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.contrast.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { contrast: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { contrast: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Vùng sáng"
                  tooltip="Điều chỉnh riêng phần sáng mạnh trong vùng mặt nạ."
                  value={selectedMask.adjustments.highlights}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.highlights.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.highlights.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { highlights: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { highlights: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Vùng tối"
                  tooltip="Kéo sáng hoặc làm sâu vùng tối trong vùng mặt nạ."
                  value={selectedMask.adjustments.shadows}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.shadows.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.shadows.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { shadows: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { shadows: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Điểm trắng"
                  tooltip="Kiểm soát điểm sáng nhất trong vùng mặt nạ."
                  value={selectedMask.adjustments.whites}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.whites.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.whites.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { whites: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { whites: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Điểm đen"
                  tooltip="Kiểm soát độ sâu điểm đen trong vùng mặt nạ."
                  value={selectedMask.adjustments.blacks}
                  min={-100}
                  max={100}
                  gradient={BASIC_TONE_GRADIENTS.blacks.gradient}
                  showCenterTick={BASIC_TONE_GRADIENTS.blacks.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { blacks: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { blacks: 0 }, true)}
                />
              </div>
            )}
          </section>

          {/* 3. MÀU SẮC */}
          <section>
            <AccordionHeader
              id="color"
              title="Màu sắc"
              icon={<Palette className="w-3.5 h-3.5 text-sky-400" />}
              modified={sectionModified.color}
            />
            {openSections.color && (
              <div className="p-3 space-y-2 bg-[#161B22]">
                <ColorGradientSlider
                  label="Nhiệt độ màu"
                  tooltip="Chỉnh độ ấm hoặc mát trong vùng mặt nạ."
                  value={selectedMask.adjustments.temp}
                  min={-100}
                  max={100}
                  gradient={WHITE_BALANCE_GRADIENTS.temp.gradient}
                  showCenterTick={WHITE_BALANCE_GRADIENTS.temp.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { temp: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { temp: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Sắc thái"
                  tooltip="Cân chỉnh giữa sắc xanh lá và hồng trong vùng mặt nạ."
                  value={selectedMask.adjustments.tint}
                  min={-100}
                  max={100}
                  gradient={WHITE_BALANCE_GRADIENTS.tint.gradient}
                  showCenterTick={WHITE_BALANCE_GRADIENTS.tint.showCenterTick}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { tint: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { tint: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Sắc độ (Hue)"
                  tooltip="Xoay tông màu trong vùng mặt nạ."
                  value={selectedMask.adjustments.hue}
                  min={-180}
                  max={180}
                  suffix="°"
                  gradient={HUE_SPECTRUM_GRADIENT.gradient}
                  showCenterTick={true}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { hue: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { hue: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Độ rực màu"
                  tooltip="Tăng độ tươi tự nhiên trong vùng mặt nạ."
                  value={selectedMask.adjustments.vibrance}
                  min={-100}
                  max={100}
                  gradient={PRESENCE_GRADIENTS.vibrance.gradient}
                  showCenterTick={true}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { vibrance: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { vibrance: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Độ bão hòa"
                  tooltip="Tăng hoặc giảm độ đậm màu trong vùng mặt nạ."
                  value={selectedMask.adjustments.saturation}
                  min={-100}
                  max={100}
                  gradient={PRESENCE_GRADIENTS.saturation.gradient}
                  showCenterTick={true}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { saturation: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { saturation: 0 }, true)}
                />

                <div className="pt-2 border-t border-[#262E3D] space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <label htmlFor="mask-color-overlay-picker" className="text-[#D1D5DB] font-medium">
                      Phủ màu lên ảnh
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="mask-color-overlay-picker"
                        type="color"
                        value={selectedMask.adjustments.color_overlay || '#3B82F6'}
                        onChange={(e) => {
                          updateLocalMaskAdjustments(
                            selectedMask.id,
                            {
                              color_overlay: e.target.value,
                              color_overlay_amount:
                                selectedMask.adjustments.color_overlay_amount === 0
                                  ? 25
                                  : selectedMask.adjustments.color_overlay_amount,
                            },
                            true
                          );
                        }}
                        className="w-6 h-6 rounded border border-[#364152] bg-transparent cursor-pointer"
                        title="Chọn màu thực tế phủ lên vùng mặt nạ của bức ảnh"
                      />
                      <span className="text-[10px] font-mono text-[#9CA3AF]">
                        {selectedMask.adjustments.color_overlay}
                      </span>
                    </div>
                  </div>
                  <ColorGradientSlider
                    label="Mức phủ màu"
                    tooltip="Điều chỉnh độ đậm của màu bạn chọn phủ lên vùng mặt nạ."
                    value={selectedMask.adjustments.color_overlay_amount}
                    min={0}
                    max={100}
                    suffix="%"
                    gradient={`linear-gradient(90deg, #1E2530 0%, ${selectedMask.adjustments.color_overlay || '#3B82F6'} 100%)`}
                    showCenterTick={false}
                    onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { color_overlay_amount: v })}
                    onReset={() => updateLocalMaskAdjustments(selectedMask.id, { color_overlay_amount: 0 }, true)}
                  />
                </div>
              </div>
            )}
          </section>

          {/* 4. CHI TIẾT */}
          <section>
            <AccordionHeader
              id="detail"
              title="Chi tiết"
              icon={<Focus className="w-3.5 h-3.5 text-emerald-400" />}
              modified={sectionModified.detail}
            />
            {openSections.detail && (
              <div className="p-3 space-y-2 bg-[#161B22]">
                <ColorGradientSlider
                  label="Kết cấu"
                  tooltip="Làm nổi hoặc dịu chi tiết bề mặt trong vùng mặt nạ."
                  value={selectedMask.adjustments.texture}
                  min={-100}
                  max={100}
                  gradient={PRESENCE_GRADIENTS.texture.gradient}
                  showCenterTick={true}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { texture: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { texture: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Độ trong"
                  tooltip="Tăng độ nổi khối và tương phản vùng trung tính trong mặt nạ."
                  value={selectedMask.adjustments.clarity}
                  min={-100}
                  max={100}
                  gradient={PRESENCE_GRADIENTS.clarity.gradient}
                  showCenterTick={true}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { clarity: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { clarity: 0 }, true)}
                />
                <ColorGradientSlider
                  label="Độ nét"
                  tooltip="Tăng độ sắc sảo riêng trong vùng mặt nạ."
                  value={selectedMask.adjustments.sharpness}
                  min={0}
                  max={150}
                  gradient={NEUTRAL_TRACK_GRADIENT}
                  showCenterTick={false}
                  onChange={(v) => updateLocalMaskAdjustments(selectedMask.id, { sharpness: v })}
                  onReset={() => updateLocalMaskAdjustments(selectedMask.id, { sharpness: 0 }, true)}
                />
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

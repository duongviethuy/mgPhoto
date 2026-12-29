/**
 * Bảng điều khiển chỉnh sửa bên phải (`AdjustPanel`).
 *
 * NOTE (Kiến trúc module hóa):
 * File này chỉ đóng vai trò bộ điều phối gọn nhẹ quản lý:
 *  - 4 tab theo nguyên tắc mở dần tính năng: Cơ bản | Nâng cao | Mặt nạ | Tự động
 *  - Thanh thao tác nhanh (Cắt ảnh, Đặt lại) và nút Áp dụng cho toàn bộ album
 *  - Trạng thái mở/đóng nhóm Accordion và input nạp tệp 3D LUT (.cube)
 *
 * Nội dung chi tiết từng tab được tách riêng trong `src/components/adjust/`:
 *  - `BasicAdjustTab.tsx`    — Ánh sáng, Cân bằng trắng, Màu sắc, Độ nét
 *  - `AdvancedAdjustTab.tsx` — Bộ trộn màu, Điểm màu, Đường cong, Phân màu, Chi tiết, LUT, Quản lý màu
 *  - `AutoDevelopTab.tsx`    — Tự động cân chỉnh AI, Khuôn mặt, Làm đẹp, Khử nhiễu
 *  - `MaskPanel.tsx`         — Mặt nạ cục bộ
 */
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crop,
  Layers,
  Loader2,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  WandSparkles,
} from 'lucide-react';
import { parseCubeLUT } from '../engine/lutEngine';
import { readSynchronousPreferences } from '../store/preferences';
import { useAppStore } from '../store/useAppStore';
import { DevelopSectionKey, EMPTY_EDIT } from './adjust/AdjustPrimitives';
import { BasicAdjustTab } from './adjust/BasicAdjustTab';

// Tải lười (code-splitting) các tab nặng chưa hiển thị lúc khởi động để giảm dung lượng JS ban đầu
const AdvancedAdjustTab = React.lazy(() =>
  import('./adjust/AdvancedAdjustTab').then((m) => ({ default: m.AdvancedAdjustTab }))
);
const AutoDevelopTab = React.lazy(() =>
  import('./adjust/AutoDevelopTab').then((m) => ({ default: m.AutoDevelopTab }))
);
const MaskPanel = React.lazy(() =>
  import('./MaskPanel').then((m) => ({ default: m.MaskPanel }))
);

export const AdjustPanel: React.FC = () => {
  const [showHistogramPref, setShowHistogramPref] = useState(
    () => readSynchronousPreferences().showHistogram
  );
  useEffect(() => {
    const sync = (e: Event) => setShowHistogramPref((e as CustomEvent).detail.showHistogram);
    window.addEventListener('mgphoto-preferences-changed', sync);
    return () => window.removeEventListener('mgphoto-preferences-changed', sync);
  }, []);

  // Selector chọn lọc: chỉ đăng ký đúng những trường cần cho thanh điều phối để tránh re-render thừa
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const photos = useAppStore((s) => s.photos);
  const edit = useAppStore((s) =>
    s.activePhotoId ? s.editsByPhoto[s.activePhotoId] || EMPTY_EDIT : EMPTY_EDIT
  );
  const activeLutId = useAppStore((s) => s.activeLutId);
  const cropMode = useAppStore((s) => s.cropMode);
  const softProofEnabled = useAppStore((s) => s.softProofEnabled);
  const assumedInputProfile = useAppStore((s) => s.assumedInputProfile);

  const addCustomLUT = useAppStore((s) => s.addCustomLUT);
  const resetActiveEdit = useAppStore((s) => s.resetActiveEdit);
  const syncActiveToAlbum = useAppStore((s) => s.syncActiveToAlbum);
  const setCropMode = useAppStore((s) => s.setCropMode);
  const showToast = useAppStore((s) => s.showToast);

  const [mainTab, setMainTab] = useState<'basic' | 'advanced' | 'masks' | 'ai'>('basic');
  const [toolSearch, setToolSearch] = useState('');
  const [openSections, setOpenSections] = useState<Record<DevelopSectionKey, boolean>>({
    light: true,
    wb: true,
    color: true,
    sharpBasic: false,
    hsl: true,
    pointColor: false,
    curve: false,
    grading: false,
    detail: false,
    lut: false,
    calibration: false,
    colorMgmt: false,
  });

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);

  const activePhoto = useMemo(
    () => photos.find((p) => p.id === activePhotoId) || null,
    [photos, activePhotoId]
  );

  // Đưa thanh cuộn về đầu mỗi khi người dùng đổi tab
  useEffect(() => {
    if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTop = 0;
    }
  }, [mainTab]);

  const toggleSection = (key: DevelopSectionKey) =>
    setOpenSections((s) => ({ ...s, [key]: !s[key] }));

  const jumpToSection = (key: DevelopSectionKey) => {
    setOpenSections((s) => ({ ...s, [key]: true }));
    setTimeout(() => {
      sectionRefs.current[key]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const handleImportCubeLUT = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseCubeLUT(text, file.name);
      addCustomLUT(parsed);
      showToast(`Đã nạp 3D LUT "${parsed.name}" (${parsed.size}³) vào GPU WebGL2!`);
    } catch (err: any) {
      showToast(`Lỗi đọc file .cube: ${err.message || err}`);
    } finally {
      e.target.value = '';
    }
  };

  const xmp = edit.xmp;
  const disabled = !activePhotoId;
  const maskCount = (edit.masks || []).length;

  const sectionModified: Record<DevelopSectionKey, boolean> = {
    light:
      xmp.exposure !== 0 ||
      xmp.contrast !== 0 ||
      xmp.highlights !== 0 ||
      xmp.shadows !== 0 ||
      xmp.whites !== 0 ||
      xmp.blacks !== 0 ||
      xmp.auto_tone,
    wb: xmp.temp !== 0 || xmp.tint !== 0,
    color:
      xmp.vibrance !== 0 ||
      xmp.saturation !== 0 ||
      xmp.convert_to_grayscale ||
      edit.adjust.preset_amount !== 100,
    sharpBasic: xmp.sharpness !== 0,
    curve:
      xmp.parametric_highlights !== 0 ||
      xmp.parametric_lights !== 0 ||
      xmp.parametric_darks !== 0 ||
      xmp.parametric_shadows !== 0 ||
      xmp.tone_curve_rgb.length > 0 ||
      xmp.tone_curve_red.length > 0 ||
      xmp.tone_curve_green.length > 0 ||
      xmp.tone_curve_blue.length > 0,
    hsl:
      Object.values(xmp.hsl_hue).some((v) => v !== 0) ||
      Object.values(xmp.hsl_sat).some((v) => v !== 0) ||
      Object.values(xmp.hsl_lum).some((v) => v !== 0),
    pointColor: (xmp.point_colors || []).length > 0,
    grading:
      xmp.split_shadow_sat !== 0 ||
      xmp.split_highlight_sat !== 0 ||
      xmp.cg_midtone_sat !== 0 ||
      xmp.cg_global_sat !== 0 ||
      xmp.cg_shadow_lum !== 0 ||
      xmp.cg_midtone_lum !== 0 ||
      xmp.cg_highlight_lum !== 0 ||
      xmp.cg_global_lum !== 0 ||
      xmp.split_balance !== 0 ||
      (xmp.cg_blending ?? 50) !== 50,
    detail:
      xmp.texture !== 0 ||
      xmp.clarity !== 0 ||
      xmp.dehaze !== 0 ||
      xmp.sharpness !== 0 ||
      xmp.sharpen_edge_masking !== 0 ||
      xmp.vignette_amount !== 0,
    lut: !!activeLutId,
    calibration:
      xmp.shadow_tint !== 0 ||
      xmp.cal_red_hue !== 0 ||
      xmp.cal_red_sat !== 0 ||
      xmp.cal_green_hue !== 0 ||
      xmp.cal_green_sat !== 0 ||
      xmp.cal_blue_hue !== 0 ||
      xmp.cal_blue_sat !== 0,
    colorMgmt:
      softProofEnabled ||
      (!!xmp.camera_profile && xmp.camera_profile !== 'camera_standard') ||
      assumedInputProfile !== 'srgb',
  };

  const qTool = toolSearch.trim().toLowerCase();
  const matchesTool = (keywords: string) => !qTool || keywords.toLowerCase().includes(qTool);

  return (
    <aside
      data-adjust-panel="true"
      className="w-[312px] xl:w-[336px] shrink-0 bg-[#161B22] border-l border-[#262E3D] flex flex-col h-full overflow-hidden"
    >
      <input
        id="lut-upload-input"
        name="lut-upload-input"
        ref={lutInputRef}
        type="file"
        accept=".cube,.CUBE"
        onChange={handleImportCubeLUT}
        className="hidden"
      />

      {/* Thanh chuyển đổi 4 tab: Cơ bản | Nâng cao | Mặt nạ | Tự động */}
      <div className="p-2.5 border-b border-[#262E3D] space-y-2">
        <div
          role="tablist"
          aria-label="Cấp độ chỉnh sửa"
          className="grid grid-cols-4 bg-[#0D1117] p-1 rounded-xl border border-[#262E3D] text-[10.5px] font-medium gap-0.5"
        >
          <button
            role="tab"
            aria-selected={mainTab === 'basic'}
            onClick={() => setMainTab('basic')}
            className={`mg-btn py-1.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap ${
              mainTab === 'basic'
                ? 'bg-[var(--accent)] text-white font-bold shadow-sm'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530]'
            }`}
            title="Chỉnh sửa nhanh ánh sáng, cân bằng trắng, màu sắc và độ nét cơ bản"
          >
            <SlidersHorizontal className={`w-3 h-3 shrink-0 ${mainTab === 'basic' ? 'text-white' : 'text-[#60A5FA]'}`} />
            Cơ bản
          </button>
          <button
            role="tab"
            aria-selected={mainTab === 'advanced'}
            onClick={() => setMainTab('advanced')}
            className={`mg-btn py-1.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap ${
              mainTab === 'advanced'
                ? 'bg-[var(--accent)] text-white font-bold shadow-sm'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530]'
            }`}
            title="Chỉnh sửa chuyên sâu: Bộ trộn màu, Đường cong ánh sáng, Phân màu, Chi tiết, Bộ màu 3D"
          >
            <Palette className={`w-3 h-3 shrink-0 ${mainTab === 'advanced' ? 'text-white' : 'text-[#60A5FA]'}`} />
            Nâng cao
          </button>
          <button
            role="tab"
            aria-selected={mainTab === 'masks'}
            onClick={() => setMainTab('masks')}
            className={`mg-btn py-1.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap ${
              mainTab === 'masks'
                ? 'bg-[var(--accent)] text-white font-bold shadow-sm'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530]'
            }`}
            title="Tạo và chỉnh sửa mặt nạ cục bộ (Tròn/Elip, Chữ nhật, Chuyển sắc tuyến tính)"
          >
            <Layers className={`w-3 h-3 shrink-0 ${mainTab === 'masks' ? 'text-white' : 'text-[#60A5FA]'}`} />
            <span>Mặt nạ{maskCount > 0 ? ` (${maskCount})` : ''}</span>
          </button>
          <button
            role="tab"
            aria-selected={mainTab === 'ai'}
            onClick={() => setMainTab('ai')}
            className={`mg-btn py-1.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap ${
              mainTab === 'ai'
                ? 'bg-[#06B6D4] text-white font-bold shadow-sm'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530]'
            }`}
            title="Tự động cân chỉnh ánh sáng, màu sắc, làm đẹp chân dung và khử nhiễu"
          >
            <WandSparkles className={`w-3 h-3 shrink-0 ${mainTab === 'ai' ? 'text-white' : 'text-[#06B6D4]'}`} />
            Tự động
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[10.5px] font-medium text-[#9CA3AF] truncate whitespace-nowrap">
            {mainTab === 'basic'
              ? 'Chỉnh sửa cơ bản'
              : mainTab === 'advanced'
              ? 'Chỉnh sửa nâng cao'
              : mainTab === 'masks'
              ? 'Mặt nạ cục bộ'
              : 'Cân chỉnh tự động & Làm đẹp'}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {mainTab !== 'ai' && (
              <button
                disabled={disabled}
                onClick={() => setCropMode(!cropMode)}
                className={`mg-btn px-2 py-0.5 rounded text-[10.5px] font-semibold flex items-center gap-1 border whitespace-nowrap shrink-0 disabled:opacity-35 ${
                  cropMode
                    ? 'bg-[#3B82F6] text-white border-[#3B82F6]'
                    : 'bg-[#1E2530] text-[#D1D5DB] border-[#262E3D] hover:bg-[#262F3D]'
                }`}
                title="Cắt tỉ lệ khung hình và xoay ảnh (Phím C)"
              >
                <Crop className="w-3 h-3 shrink-0" />
                Cắt ảnh
              </button>
            )}
            <button
              disabled={disabled}
              onClick={() => {
                if (readSynchronousPreferences().confirmReset) {
                  if (!window.confirm('Đặt lại toàn bộ thông số chỉnh sửa của ảnh hiện tại về gốc?')) {
                    return;
                  }
                }
                resetActiveEdit();
              }}
              className="mg-btn px-2 py-0.5 rounded text-[10.5px] text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530] flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-35"
              title="Đặt lại toàn bộ thông số của ảnh hiện tại về trạng thái gốc"
            >
              <RotateCcw className="w-3 h-3 shrink-0" />
              Đặt lại
            </button>
          </div>
        </div>
      </div>

      {/* Nội dung tương ứng theo tab đang chọn (lazy-load các tab Nâng cao / Mặt nạ / Tự động) */}
      {mainTab === 'basic' ? (
        <BasicAdjustTab
          disabled={disabled}
          showHistogramPref={showHistogramPref}
          toolSearch={toolSearch}
          setToolSearch={setToolSearch}
          matchesTool={matchesTool}
          edit={edit}
          activePhoto={activePhoto}
          openSections={openSections}
          sectionModified={sectionModified}
          toggleSection={toggleSection}
          sectionRefs={sectionRefs}
          scrollAreaRef={scrollAreaRef}
        />
      ) : (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-xs text-[#9CA3AF] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#06B6D4]" />
              <span>Đang mở bảng công cụ...</span>
            </div>
          }
        >
          {mainTab === 'advanced' ? (
            <AdvancedAdjustTab
              disabled={disabled}
              toolSearch={toolSearch}
              setToolSearch={setToolSearch}
              matchesTool={matchesTool}
              edit={edit}
              activePhoto={activePhoto}
              openSections={openSections}
              sectionModified={sectionModified}
              toggleSection={toggleSection}
              jumpToSection={jumpToSection}
              sectionRefs={sectionRefs}
              scrollAreaRef={scrollAreaRef}
              onTriggerLutUpload={() => lutInputRef.current?.click()}
            />
          ) : mainTab === 'masks' ? (
            <MaskPanel disabled={disabled} />
          ) : (
            <AutoDevelopTab
              disabled={disabled}
              edit={edit}
              activePhoto={activePhoto}
              scrollAreaRef={scrollAreaRef}
            />
          )}
        </Suspense>
      )}

      {/* Nút đồng bộ xuống toàn bộ Album */}
      <div className="p-2.5 border-t border-[#262E3D] bg-[#0D1117]/70">
        <button
          disabled={disabled || photos.length <= 1}
          onClick={() => {
            if (
              window.confirm(
                `Áp dụng toàn bộ thông số chỉnh sửa của ảnh hiện tại cho tất cả ${photos.length} ảnh trong album?`
              )
            ) {
              syncActiveToAlbum();
            }
          }}
          className="w-full py-2 rounded-xl bg-[#1E2530] hover:bg-[#1E3A5F] border border-[#262E3D] hover:border-[#3B82F6]/50 text-xs font-semibold text-[#E5E7EB] hover:text-[#93C5FD] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-35"
          title="Áp dụng màu sắc và thông số chỉnh sửa của ảnh này cho toàn bộ album (sẽ hỏi xác nhận trước)"
        >
          <Layers className="w-3.5 h-3.5" />
          Áp dụng cho toàn bộ album ({photos.length})
        </button>
      </div>
    </aside>
  );
};

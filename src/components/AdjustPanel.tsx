import React, { useRef, useState } from 'react';
import {
  Box,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Crop,
  Layers,
  Loader2,
  Palette,
  PlusSquare,
  RotateCcw,
  ScanSearch,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  TrendingUp,
  Upload,
  UserCheck,
  Users,
  Wand2,
} from 'lucide-react';
import { AutoDevelopEngine } from '../ai/AutoDevelopEngine';
import {
  AutoDevelopMode,
  CustomAutoDevelopPrefs,
  DEFAULT_CUSTOM_PREFS,
} from '../ai/types';
import { api } from '../api/client';
import { gradingHueSatToRgb } from '../engine/colorScience';
import { parseCubeLUT } from '../engine/lutEngine';
import { useAppStore } from '../store/useAppStore';
import { FaceDetectorMode, HSL_CHANNELS } from '../types';
import { ColorGradientSlider } from './ColorGradientSlider';
import { LiveHistogram } from './LiveHistogram';
import {
  BASIC_TONE_GRADIENTS,
  HUE_SPECTRUM_GRADIENT,
  PRESENCE_GRADIENTS,
  WHITE_BALANCE_GRADIENTS,
  getHslGradient,
} from './sliderGradients';

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  dotColor?: string;
  onChange: (val: number) => void;
  onReset?: () => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = '',
  dotColor,
  onChange,
  onReset,
}) => (
  <div className="space-y-0.5">
    <div className="flex items-center justify-between text-[11px]">
      <span
        onDoubleClick={onReset}
        className="text-[#374151] font-medium cursor-pointer select-none flex items-center gap-1.5"
        title="Nhấp đúp để đặt về mặc định"
      >
        {dotColor && (
          <span
            className="w-2.5 h-2.5 rounded-full inline-block shrink-0 border border-black/10"
            style={{ backgroundColor: dotColor }}
          />
        )}
        {label}
      </span>
      <span className="text-[#111827] font-semibold tabular-nums text-[10.5px]">
        {value > 0 && min < 0 ? `+${value}` : value}
        {suffix}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="studio-slider"
    />
  </div>
);

const HSL_LABELS: Record<string, { vi: string; color: string }> = {
  Red: { vi: 'Đỏ', color: '#EF4444' },
  Orange: { vi: 'Cam', color: '#F97316' },
  Yellow: { vi: 'Vàng', color: '#EAB308' },
  Green: { vi: 'Xanh lá', color: '#22C55E' },
  Aqua: { vi: 'Xanh ngọc', color: '#06B6D4' },
  Blue: { vi: 'Xanh dương', color: '#3B82F6' },
  Purple: { vi: 'Tím', color: '#8B5CF6' },
  Magenta: { vi: 'Hồng tím', color: '#EC4899' },
};

type DevelopSectionKey = 'basic' | 'curve' | 'hsl' | 'grading' | 'lut' | 'detail' | 'calibration';

export const AdjustPanel: React.FC = () => {
  const {
    activePhotoId,
    photos,
    detectedFaces,
    autoDevelopByPhoto,
    autoDevelopProgress,
    aiIntensityByPhoto,
    histogram,
    customLUTs,
    activeLutId,
    lutStrength,
    cropMode,
    manualFaceMode,
    aiModels,
    getEdit,
    setAICatalog,
    updateActiveXMP,
    updateActiveHSL,
    updateActiveAdjust,
    updateActiveBeauty,
    updateActiveEnhance,
    addCustomLUT,
    removeCustomLUT,
    setActiveLutId,
    setLutStrength,
    resetActiveEdit,
    applyAutoDevelopReport,
    setAiIntensity,
    removeAiAutoDevelop,
    syncActiveToAlbum,
    setCropMode,
    setShowFaceBoxes,
    setManualFaceMode,
    toggleFaceSelected,
    selectOnlyFace,
    selectAllDetectedFaces,
    resetManualFaces,
    setSettingsModalOpen,
    showToast,
  } = useAppStore();

  // STRICTLY SEPARATE TOP-LEVEL TABS: 'develop' (Tinh chỉnh màu XMP/LUT) vs 'ai' (Xử lý AI)
  const [mainTab, setMainTab] = useState<'develop' | 'ai'>('develop');

  const [openSections, setOpenSections] = useState<Record<DevelopSectionKey, boolean>>({
    basic: true,
    curve: false,
    hsl: false,
    grading: false,
    lut: false,
    detail: false,
    calibration: false,
  });
  const [hslTab, setHslTab] = useState<'hsl_hue' | 'hsl_sat' | 'hsl_lum' | 'all'>('hsl_hue');
  const [aiMode, setAiMode] = useState<AutoDevelopMode>('auto');
  const [customPrefs, setCustomPrefs] = useState<CustomAutoDevelopPrefs>(DEFAULT_CUSTOM_PREFS);
  const [analyzingSingle, setAnalyzingSingle] = useState(false);
  const [analyzingBatch, setAnalyzingBatch] = useState<'auto' | 'match' | null>(null);
  const [optProgress, setOptProgress] = useState<{ stage: string; percent: number } | null>(null);

  const activePhoto = photos.find((p) => p.id === activePhotoId) || null;
  const currentReport = activePhotoId ? autoDevelopByPhoto[activePhotoId] || null : null;
  const currentAiIntensity = activePhotoId ? aiIntensityByPhoto[activePhotoId] ?? 100 : 100;

  const runAndApplySinglePhoto = async (targetMode: AutoDevelopMode = aiMode) => {
    if (!activePhoto) return;
    setAnalyzingSingle(true);
    setOptProgress({ stage: 'Tách vùng da BiSeNet & chấm điểm Google MUSIQ + CLIP-IQA+...', percent: 15 });
    try {
      const report = await AutoDevelopEngine.run(
        api.originalUrl(activePhoto.path, 600),
        targetMode,
        {
          imagePath: activePhoto.path,
          faceCount: detectedFaces.length,
          customPrefs,
          onProgress: (p) => setOptProgress(p),
        }
      );
      const intensity = activePhotoId ? aiIntensityByPhoto[activePhotoId] ?? 100 : 100;
      applyAutoDevelopReport(activePhoto.id, report, intensity);
      showToast(
        report.preservedOriginal
          ? `Ảnh đã đạt cân bằng tối ưu (${report.originalScore.total}/100).`
          : `Đã tự động cân sáng & màu AI (${report.originalScore.total} → ${report.optimizedScore.total} điểm • ${report.elapsedMs} ms)!`
      );
    } catch (err: any) {
      showToast(`Lỗi phân tích AI: ${err.message || err}`);
    } finally {
      setAnalyzingSingle(false);
      setOptProgress(null);
    }
  };

  const handleSelectAiMode = (nextMode: AutoDevelopMode) => {
    setAiMode(nextMode);
    if (currentReport && activePhoto && !analyzingSingle && analyzingBatch === null) {
      void runAndApplySinglePhoto(nextMode);
    }
  };

  const handleAnalyzeBatchAlbum = async (matchReference: boolean) => {
    if (photos.length === 0) return;
    setAnalyzingBatch(matchReference ? 'match' : 'auto');
    try {
      const refPath = matchReference && activePhoto ? activePhoto.path : null;
      let startRes: { started: boolean; job_id: string; total: number } | null = null;
      try {
        startRes = await api.startAutoDevelopBatch({
          image_paths: photos.map((p) => p.path),
          mode: aiMode,
          custom_prefs: customPrefs,
          reference_path: refPath,
        });
      } catch (startErr: any) {
        const msg = String(startErr?.message || startErr || '');
        if (msg.includes('Not Found') || msg.includes('404')) {
          // Graceful fallback when connected to an earlier backend instance without /start job endpoint
          let done = 0;
          for (const p of photos) {
            setOptProgress({
              stage: `Tối ưu Neural AI (${done + 1}/${photos.length}): ${p.name}`,
              percent: Math.round(((done + 0.5) / photos.length) * 100),
            });
            try {
              const report = await AutoDevelopEngine.run(api.originalUrl(p.path, 480), aiMode, {
                imagePath: p.path,
                referencePath: refPath,
                fastBatch: photos.length > 4,
                customPrefs,
              });
              applyAutoDevelopReport(p.id, report, 100);
              done++;
            } catch {
              // continue remaining photos
            }
          }
          showToast(
            matchReference
              ? `Đã khớp sáng & màu theo ảnh mẫu cho ${done}/${photos.length} ảnh!`
              : `Đã tự động phân tích & cân màu AI riêng từng ảnh cho ${done}/${photos.length} ảnh!`
          );
          return;
        }
        throw startErr;
      }

      // Wait for completion via polling fallback in case WS misses final packet
      const jobId = startRes.job_id;
      while (true) {
        await new Promise((r) => setTimeout(r, 350));
        const st = await api.getAutoDevelopJob(jobId);
        setOptProgress({
          stage: `${st.stage || 'processing'} (${st.completed}/${st.total}): ${st.current_file || ''}`,
          percent: Math.round(st.percent || 0),
        });
        if (st.status === 'done' || st.status === 'completed' || st.status === 'cancelled' || st.status === 'failed') {
          if (Array.isArray(st.results)) {
            for (const rep of st.results) {
              const target = photos.find((p) => p.path === rep.image_path || p.id === rep.image_path);
              if (target) applyAutoDevelopReport(target.id, rep, 100);
            }
          }
          showToast(
            st.status === 'cancelled'
              ? `Đã hủy AI Auto-Develop (${st.completed}/${st.total} ảnh hoàn tất).`
              : matchReference
              ? `Đã khớp sáng & màu theo ảnh mẫu cho ${st.completed}/${st.total} ảnh!`
              : `Đã tự động phân tích & cân màu AI riêng từng ảnh cho ${st.completed}/${st.total} ảnh!`
          );
          break;
        }
      }
    } catch (err: any) {
      showToast(`Lỗi tối ưu hàng loạt: ${err.message || err}`);
    } finally {
      setAnalyzingBatch(null);
      setOptProgress(null);
    }
  };

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const lutInputRef = useRef<HTMLInputElement>(null);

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

  const edit = getEdit(activePhotoId);
  const xmp = edit.xmp;
  const disabled = !activePhotoId;

  const installedByCategory = (cat: 'face_parsing' | 'face_restore' | 'ai_denoise') =>
    aiModels.filter((m) => m.category === cat && m.installed);

  const activeByCategory = (cat: 'face_parsing' | 'face_restore' | 'ai_denoise') =>
    aiModels.find((m) => m.category === cat && m.selected && m.installed) ||
    aiModels.find((m) => m.category === cat && m.installed);

  const handleQuickSwitchModel = async (
    category: 'face_parsing' | 'face_restore' | 'ai_denoise',
    modelId: string
  ) => {
    try {
      const catalog = await api.selectAIModel(category, modelId);
      setAICatalog(catalog);
      const chosen = catalog.models.find((m) => m.id === modelId);
      if (chosen) showToast(`Đã chuyển sang ${chosen.name}`);
    } catch (err: any) {
      showToast(`Lỗi đổi model: ${err.message || err}`);
    }
  };

  const activeRestore = activeByCategory('face_restore');
  const activeParsing = activeByCategory('face_parsing');
  const activeDenoise = activeByCategory('ai_denoise');
  const parsingInstalled = installedByCategory('face_parsing');
  const restoreInstalled = installedByCategory('face_restore');
  const denoiseInstalled = installedByCategory('ai_denoise');

  // Culori perceptual color swatches for Color Grading
  const shadowSwatch = gradingHueSatToRgb(xmp.split_shadow_hue, Math.max(40, xmp.split_shadow_sat)).hex;
  const highlightSwatch = gradingHueSatToRgb(xmp.split_highlight_hue, Math.max(40, xmp.split_highlight_sat)).hex;
  const midtoneSwatch = gradingHueSatToRgb(xmp.cg_midtone_hue, Math.max(40, xmp.cg_midtone_sat)).hex;

  const AccordionHeader: React.FC<{
    id: DevelopSectionKey;
    title: string;
    icon: React.ReactNode;
    badge?: string;
  }> = ({ id, title, icon, badge }) => (
    <button
      onClick={() => toggleSection(id)}
      className="w-full flex items-center justify-between px-3 py-2 bg-[#F7F8FA] hover:bg-[#F1F3F6] text-left transition-colors"
    >
      <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-[#111827]">
        {openSections[id] ? (
          <ChevronDown className="w-3.5 h-3.5 text-[#6B7280]" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[#6B7280]" />
        )}
        {icon}
        {title}
      </span>
      {badge && (
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white border border-[#E5E7EB] text-[#2563EB]">
          {badge}
        </span>
      )}
    </button>
  );

  return (
    <aside className="w-[340px] shrink-0 bg-white border-l border-[#E5E7EB] flex flex-col h-full overflow-hidden">
      <input
        ref={lutInputRef}
        type="file"
        accept=".cube,.CUBE"
        onChange={handleImportCubeLUT}
        className="hidden"
      />

      {/* STRICTLY SEPARATED 2-TAB SWITCHER: Tinh chỉnh vs Xử lý AI */}
      <div className="p-2.5 border-b border-[#E5E7EB] space-y-2">
        <div className="grid grid-cols-2 bg-[#F1F3F6] p-1 rounded-xl text-xs font-semibold">
          <button
            onClick={() => setMainTab('develop')}
            className={`py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
              mainTab === 'develop'
                ? 'bg-white text-[#111827] shadow-sm'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5 text-[#2563EB]" />
            Tinh chỉnh
          </button>
          <button
            onClick={() => setMainTab('ai')}
            className={`py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
              mainTab === 'ai'
                ? 'bg-white text-[#111827] shadow-sm'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-600" />
            Xử lý AI
          </button>
        </div>

        <div className="flex items-center justify-between px-0.5">
          <span className="text-[10.5px] font-medium text-[#6B7280]">
            {mainTab === 'develop'
              ? 'Lightroom Develop • WebGL2 120 FPS'
              : 'AI Chân dung & Khử nhiễu • DirectX 12 GPU'}
          </span>
          <div className="flex items-center gap-1">
            {mainTab === 'develop' && (
              <button
                disabled={disabled}
                onClick={() => setCropMode(!cropMode)}
                className={`px-2 py-0.5 rounded text-[10.5px] font-semibold flex items-center gap-1 border disabled:opacity-40 ${
                  cropMode
                    ? 'bg-[#2563EB] text-white border-[#2563EB]'
                    : 'bg-[#F7F8FA] text-[#374151] border-[#E5E7EB]'
                }`}
              >
                <Crop className="w-3 h-3" />
                Cắt
              </button>
            )}
            <button
              disabled={disabled}
              onClick={resetActiveEdit}
              className="px-1.5 py-0.5 rounded text-[10.5px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] flex items-center gap-1 disabled:opacity-40"
              title="Đặt lại toàn bộ về gốc"
            >
              <RotateCcw className="w-3 h-3" />
              Đặt lại
            </button>
          </div>
        </div>
      </div>

      {/* ================= TAB 1: TINH CHỈNH (LIGHTROOM DEVELOP — 100% SEPARATE FROM AI) ================= */}
      {mainTab === 'develop' ? (
        <div
          className={`flex-1 overflow-y-auto ${disabled ? 'opacity-45 pointer-events-none' : ''}`}
        >
          {/* Live RGB Histogram (Web Worker) + Quick Jump Pills */}
          <div className="p-2.5 space-y-2 border-b border-[#E5E7EB] bg-white">
            <LiveHistogram data={histogram} />
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['basic', 'Cơ bản'],
                  ['curve', 'Curve'],
                  ['hsl', 'HSL'],
                  ['grading', 'Phân màu'],
                  ['lut', '3D LUT'],
                  ['detail', 'Chi tiết'],
                  ['calibration', 'Camera'],
                ] as Array<[DevelopSectionKey, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => jumpToSection(key)}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors ${
                    openSections[key]
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                      : 'bg-[#F7F8FA] text-[#6B7280] hover:bg-[#F1F3F6] hover:text-[#111827]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#E5E7EB]">
            {/* 1. BASIC */}
            <section ref={(el) => { sectionRefs.current.basic = el; }}>
              <AccordionHeader
                id="basic"
                title="Cơ bản (Basic)"
                icon={<Sun className="w-3.5 h-3.5 text-amber-500" />}
                badge={edit.preset_name ? edit.preset_name.slice(0, 14) : undefined}
              />
              {openSections.basic && (
                <div className="p-3 space-y-2.5 bg-white">
                  <SliderRow
                    label="Cường độ Preset / Màu"
                    value={edit.adjust.preset_amount}
                    min={0}
                    max={100}
                    suffix="%"
                    onChange={(v) => updateActiveAdjust({ preset_amount: v })}
                    onReset={() => updateActiveAdjust({ preset_amount: 100 })}
                  />

                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      onClick={() => updateActiveXMP({ auto_tone: !xmp.auto_tone })}
                      className={`flex-1 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                        xmp.auto_tone
                          ? 'bg-[#2563EB] text-white border-[#2563EB]'
                          : 'bg-[#F7F8FA] text-[#374151] border-[#E5E7EB] hover:bg-[#F1F3F6]'
                      }`}
                    >
                      Tự động sáng (Auto)
                    </button>
                    <button
                      onClick={() => updateActiveXMP({ convert_to_grayscale: !xmp.convert_to_grayscale })}
                      className={`flex-1 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                        xmp.convert_to_grayscale
                          ? 'bg-[#111827] text-white border-[#111827]'
                          : 'bg-[#F7F8FA] text-[#374151] border-[#E5E7EB] hover:bg-[#F1F3F6]'
                      }`}
                    >
                      Đen trắng (B&W)
                    </button>
                  </div>

                  <div className="pt-1 border-t border-[#F1F3F6] space-y-2">
                    <ColorGradientSlider
                      label="Nhiệt độ màu (Temp)"
                      value={xmp.temp}
                      min={-100}
                      max={100}
                      gradient={WHITE_BALANCE_GRADIENTS.temp.gradient}
                      showCenterTick={WHITE_BALANCE_GRADIENTS.temp.showCenterTick}
                      onChange={(v) => updateActiveXMP({ temp: v })}
                      onReset={() => updateActiveXMP({ temp: 0 })}
                    />
                    <ColorGradientSlider
                      label="Sắc thái (Tint)"
                      value={xmp.tint}
                      min={-100}
                      max={100}
                      gradient={WHITE_BALANCE_GRADIENTS.tint.gradient}
                      showCenterTick={WHITE_BALANCE_GRADIENTS.tint.showCenterTick}
                      onChange={(v) => updateActiveXMP({ tint: v })}
                      onReset={() => updateActiveXMP({ tint: 0 })}
                    />
                  </div>

                  <div className="pt-1 border-t border-[#F1F3F6] space-y-2">
                    <ColorGradientSlider
                      label="Phơi sáng (Exposure)"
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
                      label="Tương phản (Contrast)"
                      value={xmp.contrast}
                      min={-100}
                      max={100}
                      gradient={BASIC_TONE_GRADIENTS.contrast.gradient}
                      showCenterTick={BASIC_TONE_GRADIENTS.contrast.showCenterTick}
                      onChange={(v) => updateActiveXMP({ contrast: v })}
                      onReset={() => updateActiveXMP({ contrast: 0 })}
                    />
                    <ColorGradientSlider
                      label="Vùng sáng (Highlights)"
                      value={xmp.highlights}
                      min={-100}
                      max={100}
                      gradient={BASIC_TONE_GRADIENTS.highlights.gradient}
                      showCenterTick={BASIC_TONE_GRADIENTS.highlights.showCenterTick}
                      onChange={(v) => updateActiveXMP({ highlights: v })}
                      onReset={() => updateActiveXMP({ highlights: 0 })}
                    />
                    <ColorGradientSlider
                      label="Vùng tối (Shadows)"
                      value={xmp.shadows}
                      min={-100}
                      max={100}
                      gradient={BASIC_TONE_GRADIENTS.shadows.gradient}
                      showCenterTick={BASIC_TONE_GRADIENTS.shadows.showCenterTick}
                      onChange={(v) => updateActiveXMP({ shadows: v })}
                      onReset={() => updateActiveXMP({ shadows: 0 })}
                    />
                    <ColorGradientSlider
                      label="Điểm trắng (Whites)"
                      value={xmp.whites}
                      min={-100}
                      max={100}
                      gradient={BASIC_TONE_GRADIENTS.whites.gradient}
                      showCenterTick={BASIC_TONE_GRADIENTS.whites.showCenterTick}
                      onChange={(v) => updateActiveXMP({ whites: v })}
                      onReset={() => updateActiveXMP({ whites: 0 })}
                    />
                    <ColorGradientSlider
                      label="Điểm đen (Blacks)"
                      value={xmp.blacks}
                      min={-100}
                      max={100}
                      gradient={BASIC_TONE_GRADIENTS.blacks.gradient}
                      showCenterTick={BASIC_TONE_GRADIENTS.blacks.showCenterTick}
                      onChange={(v) => updateActiveXMP({ blacks: v })}
                      onReset={() => updateActiveXMP({ blacks: 0 })}
                    />
                  </div>

                  <div className="pt-1 border-t border-[#F1F3F6] space-y-2">
                    <ColorGradientSlider
                      label="Kết cấu (Texture)"
                      value={xmp.texture}
                      min={-100}
                      max={100}
                      gradient={PRESENCE_GRADIENTS.texture.gradient}
                      onChange={(v) => updateActiveXMP({ texture: v })}
                      onReset={() => updateActiveXMP({ texture: 0 })}
                    />
                    <ColorGradientSlider
                      label="Độ trong (Clarity)"
                      value={xmp.clarity}
                      min={-100}
                      max={100}
                      gradient={PRESENCE_GRADIENTS.clarity.gradient}
                      onChange={(v) => updateActiveXMP({ clarity: v })}
                      onReset={() => updateActiveXMP({ clarity: 0 })}
                    />
                    <ColorGradientSlider
                      label="Khử sương mù (Dehaze)"
                      value={xmp.dehaze}
                      min={-100}
                      max={100}
                      gradient={PRESENCE_GRADIENTS.dehaze.gradient}
                      onChange={(v) => updateActiveXMP({ dehaze: v })}
                      onReset={() => updateActiveXMP({ dehaze: 0 })}
                    />
                    <ColorGradientSlider
                      label="Độ rực (Vibrance)"
                      value={xmp.vibrance}
                      min={-100}
                      max={100}
                      gradient={PRESENCE_GRADIENTS.vibrance.gradient}
                      onChange={(v) => updateActiveXMP({ vibrance: v })}
                      onReset={() => updateActiveXMP({ vibrance: 0 })}
                    />
                    <ColorGradientSlider
                      label="Bão hòa (Saturation)"
                      value={xmp.saturation}
                      min={-100}
                      max={100}
                      gradient={PRESENCE_GRADIENTS.saturation.gradient}
                      onChange={(v) => updateActiveXMP({ saturation: v })}
                      onReset={() => updateActiveXMP({ saturation: 0 })}
                    />
                  </div>
                </div>
              )}
            </section>

            {/* 2. TONE CURVE */}
            <section ref={(el) => { sectionRefs.current.curve = el; }}>
              <AccordionHeader
                id="curve"
                title="Đường cong (Tone Curve)"
                icon={<TrendingUp className="w-3.5 h-3.5 text-[#2563EB]" />}
                badge={xmp.tone_curve_rgb.length > 0 ? `${xmp.tone_curve_rgb.length} điểm XMP` : undefined}
              />
              {openSections.curve && (
                <div className="p-3 space-y-2 bg-white">
                  <SliderRow label="Vùng sáng cao (Highlights)" value={xmp.parametric_highlights} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_highlights: v })} onReset={() => updateActiveXMP({ parametric_highlights: 0 })} />
                  <SliderRow label="Vùng sáng (Lights)" value={xmp.parametric_lights} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_lights: v })} onReset={() => updateActiveXMP({ parametric_lights: 0 })} />
                  <SliderRow label="Vùng tối trung (Darks)" value={xmp.parametric_darks} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_darks: v })} onReset={() => updateActiveXMP({ parametric_darks: 0 })} />
                  <SliderRow label="Vùng tối sâu (Shadows)" value={xmp.parametric_shadows} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_shadows: v })} onReset={() => updateActiveXMP({ parametric_shadows: 0 })} />
                  {(xmp.tone_curve_rgb.length > 0 || xmp.tone_curve_red.length > 0 || xmp.tone_curve_blue.length > 0) && (
                    <div className="pt-1 flex items-center justify-between text-[10.5px] text-[#6B7280]">
                      <span>Đang áp đường cong RGB từ file .xmp</span>
                      <button
                        onClick={() => updateActiveXMP({ tone_curve_rgb: [], tone_curve_red: [], tone_curve_green: [], tone_curve_blue: [] })}
                        className="text-red-500 hover:underline font-medium"
                      >
                        Xóa Curve
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 3. HSL – COLOR MIXER (8 CHANNELS + HUE / SATURATION / LUMINANCE / ALL) */}
            <section ref={(el) => { sectionRefs.current.hsl = el; }}>
              <AccordionHeader id="hsl" title="Màu sắc HSL (8 kênh)" icon={<Palette className="w-3.5 h-3.5 text-pink-500" />} />
              {openSections.hsl && (
                <div className="p-3 space-y-2.5 bg-white">
                  <div className="grid grid-cols-4 bg-[#F1F3F6] p-0.5 rounded-lg text-[10.5px] font-semibold">
                    {(
                      [
                        ['hsl_hue', 'Sắc độ'],
                        ['hsl_sat', 'Bão hòa'],
                        ['hsl_lum', 'Độ sáng'],
                        ['all', 'Tất cả'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        onClick={() => setHslTab(k)}
                        className={`py-1 rounded-md transition-all ${
                          hslTab === k
                            ? 'bg-white text-[#111827] shadow-sm'
                            : 'text-[#6B7280] hover:text-[#111827]'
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
                          ['hsl_hue', 'Sắc độ (Hue)'],
                          ['hsl_sat', 'Bão hòa (Saturation)'],
                          ['hsl_lum', 'Độ sáng (Luminance)'],
                        ] as const
                      ).map(([propKey, groupTitle]) => (
                        <div key={propKey} className="space-y-2 pt-1.5 first:pt-0 border-t first:border-t-0 border-[#F1F3F6]">
                          <div className="text-[10px] font-bold uppercase tracking-wide text-[#6B7280]">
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

            {/* 4. COLOR GRADING (Culori OKLCH Swatches) */}
            <section ref={(el) => { sectionRefs.current.grading = el; }}>
              <AccordionHeader id="grading" title="Phân màu (Color Grading)" icon={<Sparkles className="w-3.5 h-3.5 text-indigo-500" />} />
              {openSections.grading && (
                <div className="p-3 space-y-2 bg-white">
                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#6B7280] uppercase">
                    <span>Vùng tối (Shadows)</span>
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: shadowSwatch }} />
                  </div>
                  <ColorGradientSlider label="Màu vùng tối (Hue)" value={xmp.split_shadow_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_shadow_hue: v })} onReset={() => updateActiveXMP({ split_shadow_hue: 0 })} />
                  <SliderRow label="Đậm vùng tối (Sat)" value={xmp.split_shadow_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_shadow_sat: v })} onReset={() => updateActiveXMP({ split_shadow_sat: 0 })} />

                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#6B7280] uppercase pt-1">
                    <span>Vùng sáng (Highlights)</span>
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: highlightSwatch }} />
                  </div>
                  <ColorGradientSlider label="Màu vùng sáng (Hue)" value={xmp.split_highlight_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_highlight_hue: v })} onReset={() => updateActiveXMP({ split_highlight_hue: 0 })} />
                  <SliderRow label="Đậm vùng sáng (Sat)" value={xmp.split_highlight_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_highlight_sat: v })} onReset={() => updateActiveXMP({ split_highlight_sat: 0 })} />

                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#6B7280] uppercase pt-1">
                    <span>Trung tính (Midtones)</span>
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: midtoneSwatch }} />
                  </div>
                  <ColorGradientSlider label="Màu Midtone (Hue)" value={xmp.cg_midtone_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ cg_midtone_hue: v })} onReset={() => updateActiveXMP({ cg_midtone_hue: 0 })} />
                  <SliderRow label="Đậm Midtone (Sat)" value={xmp.cg_midtone_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ cg_midtone_sat: v })} onReset={() => updateActiveXMP({ cg_midtone_sat: 0 })} />
                  <SliderRow label="Cân bằng (Balance)" value={xmp.split_balance} min={-100} max={100} onChange={(v) => updateActiveXMP({ split_balance: v })} onReset={() => updateActiveXMP({ split_balance: 0 })} />
                </div>
              )}
            </section>

            {/* 5. CUSTOM 3D LUT ENGINE (.cube via WebGL2 TEXTURE_3D + Dexie IndexedDB) */}
            <section ref={(el) => { sectionRefs.current.lut = el; }}>
              <AccordionHeader
                id="lut"
                title="3D LUT (.cube GPU)"
                icon={<Box className="w-3.5 h-3.5 text-teal-600" />}
                badge={activeLutId ? `${lutStrength}%` : undefined}
              />
              {openSections.lut && (
                <div className="p-3 space-y-2.5 bg-white">
                  <button
                    onClick={() => lutInputRef.current?.click()}
                    className="w-full py-1.5 px-2.5 rounded-lg border border-dashed border-[#93C5FD] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-[11px] font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Nạp file 3D LUT (.cube)
                  </button>

                  {customLUTs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex flex-col gap-1 max-h-32 overflow-y-auto">
                        <button
                          onClick={() => setActiveLutId(null)}
                          className={`px-2 py-1 rounded-md text-left text-[11px] font-medium ${
                            !activeLutId ? 'bg-[#111827] text-white' : 'bg-[#F7F8FA] text-[#374151] hover:bg-[#F1F3F6]'
                          }`}
                        >
                          Không dùng 3D LUT
                        </button>
                        {customLUTs.map((lut) => (
                          <div
                            key={lut.id}
                            onClick={() => setActiveLutId(lut.id)}
                            className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center justify-between cursor-pointer ${
                              activeLutId === lut.id
                                ? 'bg-[#2563EB] text-white'
                                : 'bg-[#F7F8FA] text-[#111827] hover:bg-[#F1F3F6]'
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
                              title="Xóa LUT"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>

                      {activeLutId && (
                        <SliderRow
                          label="Cường độ 3D LUT"
                          value={lutStrength}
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

            {/* 6. DETAIL & EFFECTS */}
            <section ref={(el) => { sectionRefs.current.detail = el; }}>
              <AccordionHeader id="detail" title="Chi tiết & Hiệu ứng (Detail)" icon={<Wand2 className="w-3.5 h-3.5 text-sky-600" />} />
              {openSections.detail && (
                <div className="p-3 space-y-2 bg-white">
                  <SliderRow label="Độ nét (Sharpening)" value={xmp.sharpness} min={0} max={150} onChange={(v) => updateActiveXMP({ sharpness: v })} onReset={() => updateActiveXMP({ sharpness: 0 })} />
                  <SliderRow label="Mặt nạ biên (Masking)" value={xmp.sharpen_edge_masking} min={0} max={100} onChange={(v) => updateActiveXMP({ sharpen_edge_masking: v })} onReset={() => updateActiveXMP({ sharpen_edge_masking: 0 })} />
                  <SliderRow label="Tối 4 góc (Vignette)" value={xmp.vignette_amount} min={-100} max={100} onChange={(v) => updateActiveXMP({ vignette_amount: v })} onReset={() => updateActiveXMP({ vignette_amount: 0 })} />
                </div>
              )}
            </section>

            {/* 7. CAMERA CALIBRATION */}
            <section ref={(el) => { sectionRefs.current.calibration = el; }}>
              <AccordionHeader id="calibration" title="Hiệu chỉnh Camera (Calibration)" icon={<Camera className="w-3.5 h-3.5 text-emerald-600" />} />
              {openSections.calibration && (
                <div className="p-3 space-y-2 bg-white">
                  <SliderRow label="Shadow Tint" value={xmp.shadow_tint} min={-100} max={100} onChange={(v) => updateActiveXMP({ shadow_tint: v })} onReset={() => updateActiveXMP({ shadow_tint: 0 })} />
                  <SliderRow label="Red Primary Hue" dotColor="#EF4444" value={xmp.cal_red_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_red_hue: v })} onReset={() => updateActiveXMP({ cal_red_hue: 0 })} />
                  <SliderRow label="Red Primary Sat" dotColor="#EF4444" value={xmp.cal_red_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_red_sat: v })} onReset={() => updateActiveXMP({ cal_red_sat: 0 })} />
                  <SliderRow label="Green Primary Hue" dotColor="#22C55E" value={xmp.cal_green_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_green_hue: v })} onReset={() => updateActiveXMP({ cal_green_hue: 0 })} />
                  <SliderRow label="Green Primary Sat" dotColor="#22C55E" value={xmp.cal_green_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_green_sat: v })} onReset={() => updateActiveXMP({ cal_green_sat: 0 })} />
                  <SliderRow label="Blue Primary Hue" dotColor="#3B82F6" value={xmp.cal_blue_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_blue_hue: v })} onReset={() => updateActiveXMP({ cal_blue_hue: 0 })} />
                  <SliderRow label="Blue Primary Sat" dotColor="#3B82F6" value={xmp.cal_blue_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_blue_sat: v })} onReset={() => updateActiveXMP({ cal_blue_sat: 0 })} />
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* ================= TAB 2: XỬ LÝ AI (100% SEPARATE AI STUDIO) ================= */
        <div
          className={`flex-1 overflow-y-auto p-3.5 space-y-4 ${
            disabled ? 'opacity-45 pointer-events-none' : ''
          }`}
        >
          {/* Neural AI Auto-Develop Studio (BiSeNet Skin + Google MUSIQ + CLIP-IQA+ + Zero-DCE++) */}
          <section className="p-3 rounded-xl bg-gradient-to-br from-violet-50/95 to-indigo-50/80 border border-violet-200 space-y-2.5 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-violet-950 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                  Tự động Cân sáng & Màu Neural AI
                </div>
                <p className="text-[10.5px] text-violet-900/85 leading-snug">
                  Tách da mặt thật bằng <b>BiSeNet</b>, chấm điểm <b>Google MUSIQ + CLIP-IQA+</b> & tự động tách nền HSL + S-Curve chuẩn Studio.
                </p>
              </div>
              {currentReport && (
                <span
                  className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold shrink-0 shadow-sm"
                  title="Độ tin cậy của phép tối ưu Neural AI"
                >
                  {currentReport.confidence}% AI
                </span>
              )}
            </div>

            {/* 6 AI Preset Modes (1-click instant live switch when already analyzed) */}
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['auto', 'AI Auto'],
                  ['portrait', 'Chân dung'],
                  ['natural', 'Tự nhiên'],
                  ['landscape', 'Phong cảnh'],
                  ['cinematic', 'Điện ảnh'],
                  ['custom', 'Tùy chỉnh'],
                ] as Array<[AutoDevelopMode, string]>
              ).map(([mKey, mLabel]) => (
                <button
                  key={mKey}
                  disabled={analyzingSingle || analyzingBatch !== null}
                  onClick={() => handleSelectAiMode(mKey)}
                  className={`py-1 px-1.5 rounded-md text-[10.5px] font-semibold transition-all border ${
                    aiMode === mKey
                      ? 'bg-violet-600 text-white border-violet-600 shadow-sm'
                      : 'bg-white text-[#374151] border-violet-200/80 hover:bg-violet-50'
                  }`}
                >
                  {mLabel}
                </button>
              ))}
            </div>

            {aiMode === 'custom' && (
              <div className="p-2 rounded-lg bg-white/90 border border-violet-200/80 space-y-1.5">
                <SliderRow
                  label="Độ mạnh thuật toán"
                  value={Math.round(customPrefs.strength * 100)}
                  min={40}
                  max={150}
                  suffix="%"
                  onChange={(v) => setCustomPrefs((c) => ({ ...c, strength: v / 100 }))}
                  onReset={() => setCustomPrefs((c) => ({ ...c, strength: 1.0 }))}
                />
                <SliderRow
                  label="Thiên hướng Ấm / Lạnh"
                  value={customPrefs.warmthBias}
                  min={-25}
                  max={25}
                  onChange={(v) => setCustomPrefs((c) => ({ ...c, warmthBias: v }))}
                  onReset={() => setCustomPrefs((c) => ({ ...c, warmthBias: 0 }))}
                />
                <SliderRow
                  label="Tương phản bổ sung"
                  value={customPrefs.contrastBias}
                  min={-20}
                  max={20}
                  onChange={(v) => setCustomPrefs((c) => ({ ...c, contrastBias: v }))}
                  onReset={() => setCustomPrefs((c) => ({ ...c, contrastBias: 0 }))}
                />
              </div>
            )}

            {/* Primary 1-Click Run & Live Apply Button + Remove AI Layer */}
            <div className="flex gap-1.5">
              <button
                disabled={disabled || analyzingSingle || analyzingBatch !== null}
                onClick={() => runAndApplySinglePhoto(aiMode)}
                className="flex-1 py-2 px-3 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11.5px] font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-50"
              >
                {analyzingSingle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5" />
                )}
                {currentReport ? 'Tối ưu lại ảnh này' : 'Tự động Cân sáng & Màu AI'}
              </button>
              {currentReport && activePhotoId && (
                <button
                  onClick={() => removeAiAutoDevelop(activePhotoId)}
                  className="px-2.5 py-2 rounded-lg bg-white hover:bg-red-50 border border-violet-200 hover:border-red-300 text-[#4B5563] hover:text-red-600 text-[11px] font-semibold transition-colors"
                  title="Gỡ lớp cân màu AI, trả về trạng thái trước đó"
                >
                  Gỡ AI
                </button>
              )}
            </div>

            {/* Live 120 FPS WebGL2 AI Intensity Slider */}
            {currentReport && activePhotoId && !currentReport.preservedOriginal && (
              <div className="p-2 rounded-lg bg-white/90 border border-violet-200/90">
                <SliderRow
                  label="Cường độ lớp màu AI (120 FPS)"
                  value={currentAiIntensity}
                  min={0}
                  max={150}
                  suffix="%"
                  onChange={(v) => setAiIntensity(activePhotoId, v)}
                  onReset={() => setAiIntensity(activePhotoId, 100)}
                />
              </div>
            )}

            {optProgress && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-violet-900 font-medium gap-1.5">
                  <span className="truncate">{optProgress.stage}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="tabular-nums">{optProgress.percent}%</span>
                    {analyzingBatch !== null && autoDevelopProgress?.job_id && (
                      <button
                        onClick={() => api.cancelAutoDevelopJob(autoDevelopProgress.job_id)}
                        className="px-1.5 py-0.5 rounded bg-red-100 hover:bg-red-200 text-red-700 font-semibold"
                      >
                        Hủy
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-1.5 rounded-full bg-violet-200 overflow-hidden">
                  <div
                    className="h-full bg-violet-600 transition-all duration-150"
                    style={{ width: `${optProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {currentReport && (
              <div className="p-2.5 rounded-lg bg-white/95 border border-violet-200/80 space-y-2">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="font-semibold text-[#374151]">
                    Chất lượng:{' '}
                    <b className="text-[#6B7280]">{currentReport.originalScore.total}</b> →{' '}
                    <b className="text-emerald-600">{currentReport.optimizedScore.total}</b>
                    {currentReport.improvement > 0 && (
                      <span className="text-emerald-600 font-bold">
                        {' '}
                        (+{currentReport.improvement})
                      </span>
                    )}
                  </span>
                  <span className="text-[9.5px] text-[#6B7280] tabular-nums truncate max-w-[145px]" title={currentReport.modelAvailability.activeRuntimeLabel}>
                    {currentReport.elapsedMs}ms • {currentReport.modelAvailability.activeRuntimeLabel}
                  </span>
                </div>

                {/* Real Neural MUSIQ & CLIP-IQA+ Scores + 5-Objective Mini Bars */}
                <div className="grid grid-cols-2 gap-1.5 text-[10px] bg-[#F8FAFC] p-1.5 rounded border border-[#E5E7EB]">
                  <div>
                    <span className="text-[#6B7280]">Google MUSIQ: </span>
                    <b className="text-[#111827]">
                      {currentReport.optimizedScore.musiqScore ?? currentReport.optimizedScore.technical}
                    </b>
                  </div>
                  <div>
                    <span className="text-[#6B7280]">CLIP-IQA+ Thẩm mỹ: </span>
                    <b className="text-[#111827]">
                      {currentReport.optimizedScore.qAlignScore ?? currentReport.optimizedScore.aesthetic}
                    </b>
                  </div>
                  <div>
                    <span className="text-[#6B7280]">Màu & Da thật: </span>
                    <b className="text-emerald-700">{currentReport.optimizedScore.naturalColor}/100</b>
                  </div>
                  <div>
                    <span className="text-[#6B7280]">Cân bằng sáng: </span>
                    <b className="text-[#2563EB]">{currentReport.optimizedScore.exposureBalance}/100</b>
                  </div>
                </div>

                <p className="text-[10.5px] text-[#374151] leading-relaxed">
                  {currentReport.analysis.summaryVi}
                </p>

                <div className="flex flex-wrap gap-1">
                  {currentReport.analysis.tags.map((tag, i) => (
                    <span
                      key={i}
                      className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-900 text-[10px] font-semibold"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                {!currentReport.preservedOriginal && (
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-[#4B5563] tabular-nums pt-1 border-t border-[#F1F3F6]">
                    {currentReport.appliedParams.exposure !== 0 && (
                      <span>
                        EV:{' '}
                        <b>
                          {currentReport.appliedParams.exposure > 0
                            ? `+${currentReport.appliedParams.exposure}`
                            : currentReport.appliedParams.exposure}
                        </b>
                      </span>
                    )}
                    {currentReport.appliedParams.temp !== 0 && (
                      <span>
                        Temp:{' '}
                        <b>
                          {currentReport.appliedParams.temp > 0
                            ? `+${currentReport.appliedParams.temp}`
                            : currentReport.appliedParams.temp}
                        </b>
                      </span>
                    )}
                    {currentReport.appliedParams.highlights !== 0 && (
                      <span>
                        Highlights: <b>{currentReport.appliedParams.highlights}</b>
                      </span>
                    )}
                    {currentReport.appliedParams.shadows !== 0 && (
                      <span>
                        Shadows: <b>+{currentReport.appliedParams.shadows}</b>
                      </span>
                    )}
                    {currentReport.appliedParams.blacks !== 0 && (
                      <span>
                        Blacks: <b>{currentReport.appliedParams.blacks}</b>
                      </span>
                    )}
                    {currentReport.appliedParams.dehaze !== 0 && (
                      <span>
                        Dehaze: <b>+{currentReport.appliedParams.dehaze}</b>
                      </span>
                    )}
                    {currentReport.appliedParams.contrast !== 0 && (
                      <span>
                        Contrast: <b>+{currentReport.appliedParams.contrast}</b>
                      </span>
                    )}
                    {currentReport.appliedParams.hsl_lum.Orange !== 0 && (
                      <span>
                        Sáng da (Orange): <b>+{currentReport.appliedParams.hsl_lum.Orange}</b>
                      </span>
                    )}
                    {currentReport.appliedParams.hsl_sat.Yellow !== 0 && (
                      <span>
                        Dịu nền Vàng: <b>{currentReport.appliedParams.hsl_sat.Yellow}</b>
                      </span>
                    )}
                  </div>
                )}

                {currentReport.recommendedEnhancements.restormerDenoise && (
                  <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                    Gợi ý: Ảnh có nhiễu ISO cao — bạn có thể kéo thanh <b>Khử nhiễu AI</b> bên dưới.
                  </div>
                )}
              </div>
            )}

            <div className="pt-1 border-t border-violet-200/80 space-y-1.5">
              <button
                disabled={photos.length === 0 || analyzingBatch !== null}
                onClick={() => handleAnalyzeBatchAlbum(false)}
                className="w-full py-1.5 px-2.5 rounded-lg bg-white hover:bg-violet-100/70 border border-violet-300 text-violet-900 text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {analyzingBatch === 'auto' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-violet-600" />
                )}
                Tự động Cân sáng & Màu cả Album ({photos.length} ảnh)
              </button>

              <button
                disabled={photos.length <= 1 || !activePhoto || analyzingBatch !== null}
                onClick={() => handleAnalyzeBatchAlbum(true)}
                className="w-full py-1.5 px-2.5 rounded-lg bg-white hover:bg-indigo-50 border border-indigo-300 text-indigo-800 text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                title="Dùng độ sáng vùng mặt và cân bằng trắng của ảnh hiện tại làm chuẩn để cân đồng đều toàn bộ Album"
              >
                {analyzingBatch === 'match' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Palette className="w-3.5 h-3.5" />
                )}
                Khớp sáng & màu Album theo ảnh này (AI Match)
              </button>
            </div>
          </section>

          {/* Identity Lock & Dual-AI Face Detection */}
          <section className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Khoá nét mặt gốc (Giữ ngũ quan)
                </div>
                <p className="text-[10.5px] text-emerald-800/90 leading-snug">
                  Cấm AI làm biến dạng mắt, mũi, khuôn miệng và giữ nguyên nốt ruồi duyên tự nhiên.
                </p>
              </div>
              <input
                type="checkbox"
                checked={edit.beauty.preserve_identity !== false}
                onChange={(e) => {
                  const locked = e.target.checked;
                  updateActiveBeauty({ preserve_identity: locked });
                  updateActiveEnhance({ preserve_identity: locked });
                }}
                className="rounded text-emerald-600 cursor-pointer mt-1"
              />
            </div>

            <div className="pt-2 border-t border-emerald-200/80 space-y-2">
              <select
                value={edit.beauty.detector_mode || 'ensemble_sota'}
                onChange={(e) => {
                  setShowFaceBoxes(true);
                  updateActiveBeauty({ detector_mode: e.target.value as FaceDetectorMode });
                }}
                className="w-full px-2 py-1.5 rounded-lg bg-white border border-emerald-300 text-[11px] font-semibold text-[#111827]"
              >
                <option value="ensemble_sota">Kết hợp kép: RetinaFace-10G + YOLOv8 (Chuẩn nhất)</option>
                <option value="retinaface_hd">RetinaFace-10G Đa tầng SAHI (Ảnh tập thể)</option>
                <option value="retinaface_10g">InsightFace RetinaFace-10G (Góc nghiêng)</option>
                <option value="yoloface_8n">Ultralytics YOLOv8-Face (Siêu nhanh 9ms)</option>
              </select>

              <SliderRow
                label="Ngưỡng tin cậy khuôn mặt"
                value={edit.beauty.face_confidence ?? 60}
                min={35}
                max={88}
                suffix="%"
                onChange={(v) => {
                  setShowFaceBoxes(true);
                  updateActiveBeauty({ face_confidence: v });
                }}
                onReset={() => updateActiveBeauty({ face_confidence: 60 })}
              />

              <div className="flex items-center justify-between text-[11px] pt-1">
                <span className="font-bold text-emerald-950 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-emerald-700" />
                  Chọn mặt ({detectedFaces.filter((f) => f.selected !== false).length}/
                  {detectedFaces.length})
                </span>
                {detectedFaces.length > 0 && (
                  <button
                    onClick={() => {
                      setShowFaceBoxes(true);
                      selectAllDetectedFaces();
                    }}
                    className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10.5px] font-semibold"
                  >
                    Sửa tất cả
                  </button>
                )}
              </div>

              {detectedFaces.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detectedFaces.map((f, idx) => {
                    const isSel = f.selected !== false;
                    return (
                      <button
                        key={idx}
                        onClick={() => {
                          setShowFaceBoxes(true);
                          toggleFaceSelected(f);
                        }}
                        onDoubleClick={() => selectOnlyFace(f)}
                        title="Bấm: Bật/tắt mặt này • Nhấp đúp: Chỉ sửa riêng mặt này"
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border ${
                          isSel
                            ? 'bg-[#2563EB] text-white border-[#2563EB]'
                            : 'bg-white text-[#6B7280] border-[#D1D5DB]'
                        }`}
                      >
                        {isSel && <Check className="w-3 h-3" />}
                        Mặt #{idx + 1}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex gap-1.5 pt-0.5">
                <button
                  onClick={() => setManualFaceMode(!manualFaceMode)}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 ${
                    manualFaceMode
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-white border border-emerald-300 text-emerald-900 hover:bg-emerald-100/60'
                  }`}
                >
                  <PlusSquare className="w-3.5 h-3.5" />
                  {manualFaceMode ? 'Xong khoanh mặt' : '+ Khoanh mặt thủ công'}
                </button>
                {((edit.beauty.manual_faces?.length || 0) > 0 ||
                  (edit.beauty.excluded_faces?.length || 0) > 0 ||
                  (edit.beauty.unselected_faces?.length || 0) > 0) && (
                  <button
                    onClick={resetManualFaces}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[11px] text-[#6B7280] hover:text-red-600"
                  >
                    Đặt lại
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Portrait Beauty AI */}
          <section className="space-y-2.5 bg-[#F7F8FA] p-3 rounded-xl border border-[#E5E7EB]/80">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#111827] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-rose-500" />
                Làm đẹp chân dung AI
              </h3>
              <input
                type="checkbox"
                checked={edit.beauty.enabled}
                onChange={(e) => {
                  const on = e.target.checked;
                  updateActiveBeauty({
                    enabled: on,
                    skin_smooth: on && edit.beauty.skin_smooth === 0 ? 45 : edit.beauty.skin_smooth,
                    skin_brighten: on && edit.beauty.skin_brighten === 0 ? 25 : edit.beauty.skin_brighten,
                  });
                }}
                className="rounded text-[#2563EB] cursor-pointer"
              />
            </div>

            {parsingInstalled.length > 0 && (
              <select
                value={activeParsing?.id || ''}
                onChange={(e) => handleQuickSwitchModel('face_parsing', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-white border border-[#E5E7EB] text-[10.5px] font-medium"
              >
                {parsingInstalled.map((m) => (
                  <option key={m.id} value={m.id}>
                    Tách da: {m.name}
                  </option>
                ))}
              </select>
            )}

            <SliderRow label="Mịn da giữ vân (FreqSep)" value={edit.beauty.skin_smooth} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, skin_smooth: v })} onReset={() => updateActiveBeauty({ skin_smooth: 0 })} />
            <SliderRow label="Trắng hồng da mặt" value={edit.beauty.skin_brighten} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, skin_brighten: v })} onReset={() => updateActiveBeauty({ skin_brighten: 0 })} />
            <SliderRow label="Xóa mụn / khuyết điểm" value={edit.beauty.blemish_remove} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, blemish_remove: v })} onReset={() => updateActiveBeauty({ blemish_remove: 0 })} />
            <SliderRow label="Xóa quầng thâm mắt" value={edit.beauty.dark_circle_remove} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, dark_circle_remove: v })} onReset={() => updateActiveBeauty({ dark_circle_remove: 0 })} />
            <SliderRow label="Sáng mắt & Trắng răng" value={edit.beauty.eye_teeth_brighten} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, eye_teeth_brighten: v })} onReset={() => updateActiveBeauty({ eye_teeth_brighten: 0 })} />
            <SliderRow label="Hồng môi tự nhiên" value={edit.beauty.lip_tint} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, lip_tint: v })} onReset={() => updateActiveBeauty({ lip_tint: 0 })} />
          </section>

          {/* Face Restore & AI Denoise */}
          <section className="space-y-2.5 bg-[#F7F8FA] p-3 rounded-xl border border-[#E5E7EB]/80">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#111827] flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-violet-600" />
                Phục hồi nét mặt & Khử nhiễu AI
              </h3>
              <button
                onClick={() => setSettingsModalOpen(true)}
                className="text-[10.5px] text-[#2563EB] hover:underline flex items-center gap-0.5 font-medium"
              >
                <Settings className="w-3 h-3" />
                Tải Model
              </button>
            </div>

            {restoreInstalled.length > 0 && (
              <select
                value={activeRestore?.id || ''}
                onChange={(e) => handleQuickSwitchModel('face_restore', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-white border border-[#E5E7EB] text-[10.5px] font-medium"
              >
                {restoreInstalled.map((m) => (
                  <option key={m.id} value={m.id}>
                    Nét mặt: {m.name}
                  </option>
                ))}
              </select>
            )}

            <SliderRow label="Phục hồi nét mặt AI (FFHQ)" value={edit.enhance.face_restore} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ face_restore: v })} onReset={() => updateActiveEnhance({ face_restore: 0 })} />

            {activeRestore?.id === 'codeformer' && (
              <SliderRow label="Giữ nét mặt gốc (CodeFormer w)" value={edit.enhance.face_restore_fidelity} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ face_restore_fidelity: v })} onReset={() => updateActiveEnhance({ face_restore_fidelity: 65 })} />
            )}

            {denoiseInstalled.length > 0 && (
              <select
                value={activeDenoise?.id || ''}
                onChange={(e) => handleQuickSwitchModel('ai_denoise', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-white border border-[#E5E7EB] text-[10.5px] font-medium"
              >
                {denoiseInstalled.map((m) => (
                  <option key={m.id} value={m.id}>
                    Khử nhiễu: {m.name}
                  </option>
                ))}
              </select>
            )}

            <SliderRow label="Khử nhiễu AI (DirectX 12 GPU)" value={edit.enhance.denoise} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ denoise: v })} onReset={() => updateActiveEnhance({ denoise: 0 })} />
            <SliderRow label="Tăng độ nét thông minh" value={edit.enhance.sharpen} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ sharpen: v })} onReset={() => updateActiveEnhance({ sharpen: 0 })} />
          </section>
        </div>
      )}

      {/* Footer Sync Button */}
      <div className="p-2.5 border-t border-[#E5E7EB] bg-[#F7F8FA]">
        <button
          disabled={disabled || photos.length <= 1}
          onClick={syncActiveToAlbum}
          className="w-full py-2 rounded-xl bg-white hover:bg-[#EFF6FF] border border-[#D1D5DB] hover:border-[#2563EB] text-xs font-semibold text-[#111827] hover:text-[#2563EB] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40"
        >
          <Layers className="w-3.5 h-3.5" />
          Đồng bộ toàn bộ thông số cho Album ({photos.length})
        </button>
      </div>
    </aside>
  );
};

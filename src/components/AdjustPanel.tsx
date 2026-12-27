import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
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
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  TrendingUp,
  Upload,
  UserCheck,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { AutoDevelopEngine } from '../ai/AutoDevelopEngine';
import {
  AutoDevelopMode,
  AutoDevelopQualityMode,
  CustomAutoDevelopPrefs,
  DEEP_AI_PRESET_META,
  DEFAULT_CUSTOM_PREFS,
  DEFAULT_DEEP_AI_SETTINGS,
  DeepAIPresetId,
  DeepAISettings,
} from '../ai/types';
import { api } from '../api/client';
import { gradingHueSatToRgb } from '../engine/colorScience';
import { parseCubeLUT } from '../engine/lutEngine';
import { useAppStore } from '../store/useAppStore';
import { readSynchronousPreferences } from '../store/preferences';
import { FaceDetectorMode, HSL_CHANNELS, createDefaultEdit } from '../types';
import { ColorGradientSlider } from './ColorGradientSlider';
import { LiveHistogram } from './LiveHistogram';
import {
  BASIC_TONE_GRADIENTS,
  HUE_SPECTRUM_GRADIENT,
  PRESENCE_GRADIENTS,
  WHITE_BALANCE_GRADIENTS,
  getHslGradient,
} from './sliderGradients';

const EMPTY_EDIT = createDefaultEdit();

/** Isolates 60 FPS histogram updates from re-rendering the entire AdjustPanel tree */
const LiveHistogramSubscriber: React.FC = React.memo(() => {
  const histogram = useAppStore((s) => s.histogram);
  return <LiveHistogram data={histogram} />;
});

interface SliderRowProps {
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

const SliderRow: React.FC<SliderRowProps> = ({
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

const STAGE_LABELS_VI: Record<string, string> = {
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

type DevelopSectionKey = 'light' | 'wb' | 'color' | 'sharpBasic' | 'curve' | 'hsl' | 'grading' | 'lut' | 'detail' | 'calibration';

export const AdjustPanel: React.FC = () => {
  const [showHistogramPref, setShowHistogramPref] = useState(() => readSynchronousPreferences().showHistogram);
  useEffect(() => {
    const sync = (e: Event) => setShowHistogramPref((e as CustomEvent).detail.showHistogram);
    window.addEventListener('mgphoto-preferences-changed', sync);
    return () => window.removeEventListener('mgphoto-preferences-changed', sync);
  }, []);

  // Targeted Zustand selectors: toast, histogram, previewPreset, and selection updates do NOT re-render AdjustPanel
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const photos = useAppStore((s) => s.photos);
  const edit = useAppStore((s) => (s.activePhotoId ? s.editsByPhoto[s.activePhotoId] || EMPTY_EDIT : EMPTY_EDIT));
  const detectedFaces = useAppStore((s) => s.detectedFaces);
  const currentReport = useAppStore((s) => (s.activePhotoId ? s.autoDevelopByPhoto[s.activePhotoId] || null : null));
  const autoDevelopProgress = useAppStore((s) => s.autoDevelopProgress);
  const currentAiIntensity = useAppStore((s) => (s.activePhotoId ? s.aiIntensityByPhoto[s.activePhotoId] ?? 100 : 100));
  const customLUTs = useAppStore((s) => s.customLUTs);
  const activeLutId = useAppStore((s) => s.activeLutId);
  const lutStrength = useAppStore((s) => s.lutStrength);
  const cropMode = useAppStore((s) => s.cropMode);
  const manualFaceMode = useAppStore((s) => s.manualFaceMode);
  const aiModels = useAppStore((s) => s.aiModels);

  const setAICatalog = useAppStore((s) => s.setAICatalog);
  const updateActiveXMP = useAppStore((s) => s.updateActiveXMP);
  const updateActiveHSL = useAppStore((s) => s.updateActiveHSL);
  const updateActiveAdjust = useAppStore((s) => s.updateActiveAdjust);
  const updateActiveBeauty = useAppStore((s) => s.updateActiveBeauty);
  const updateActiveEnhance = useAppStore((s) => s.updateActiveEnhance);
  const addCustomLUT = useAppStore((s) => s.addCustomLUT);
  const removeCustomLUT = useAppStore((s) => s.removeCustomLUT);
  const setActiveLutId = useAppStore((s) => s.setActiveLutId);
  const setLutStrength = useAppStore((s) => s.setLutStrength);
  const resetActiveEdit = useAppStore((s) => s.resetActiveEdit);
  const applyAutoDevelopReport = useAppStore((s) => s.applyAutoDevelopReport);
  const setAiIntensity = useAppStore((s) => s.setAiIntensity);
  const removeAiAutoDevelop = useAppStore((s) => s.removeAiAutoDevelop);
  const syncActiveToAlbum = useAppStore((s) => s.syncActiveToAlbum);
  const setCropMode = useAppStore((s) => s.setCropMode);
  const setShowFaceBoxes = useAppStore((s) => s.setShowFaceBoxes);
  const setManualFaceMode = useAppStore((s) => s.setManualFaceMode);
  const toggleFaceSelected = useAppStore((s) => s.toggleFaceSelected);
  const selectOnlyFace = useAppStore((s) => s.selectOnlyFace);
  const selectAllDetectedFaces = useAppStore((s) => s.selectAllDetectedFaces);
  const resetManualFaces = useAppStore((s) => s.resetManualFaces);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  // PROGRESSIVE DISCLOSURE 3-LEVEL TABS: Cơ bản (Basic) | Nâng cao (Advanced) | AI
  const [mainTab, setMainTab] = useState<'basic' | 'advanced' | 'ai'>('basic');
  const [toolSearch, setToolSearch] = useState('');

  const [openSections, setOpenSections] = useState<Record<DevelopSectionKey, boolean>>({
    light: true,
    wb: true,
    color: true,
    sharpBasic: false,
    hsl: true,
    curve: false,
    grading: false,
    detail: false,
    lut: false,
    calibration: false,
  });
  const [hslTab, setHslTab] = useState<'hsl_hue' | 'hsl_sat' | 'hsl_lum' | 'all'>('hsl_hue');
  const [aiMode, setAiMode] = useState<AutoDevelopMode>('auto');
  const [deepSettings, setDeepSettings] = useState<DeepAISettings>(DEFAULT_DEEP_AI_SETTINGS);
  const [showDeepAdvanced, setShowDeepAdvanced] = useState(false);
  const [customPrefs, setCustomPrefs] = useState<CustomAutoDevelopPrefs>(DEFAULT_CUSTOM_PREFS);
  const [analyzingSingle, setAnalyzingSingle] = useState(false);
  const [analyzingBatch, setAnalyzingBatch] = useState<'auto' | 'match' | null>(null);
  const [optProgress, setOptProgress] = useState<{ stage: string; percent: number } | null>(null);

  const activePhoto = useMemo(() => photos.find((p) => p.id === activePhotoId) || null, [photos, activePhotoId]);

  const runAndApplySinglePhoto = async (targetMode: AutoDevelopMode = aiMode) => {
    if (!activePhoto) return;
    setAnalyzingSingle(true);
    setOptProgress({
      stage:
        deepSettings.qualityMode === 'deep'
          ? 'Đang phân tích ảnh & chạy Deep AI nhiều vòng...'
          : 'Đang phân tích ảnh...',
      percent: 15,
    });
    try {
      const report = await AutoDevelopEngine.run(
        api.originalUrl(activePhoto.path, 600),
        targetMode,
        {
          imagePath: activePhoto.path,
          faceCount: detectedFaces.length,
          customPrefs,
          qualityMode: deepSettings.qualityMode,
          deepPreset: deepSettings.deepPreset,
          maxCandidates:
            deepSettings.qualityMode === 'deep' ? deepSettings.maxCandidates : undefined,
          refinementRounds:
            deepSettings.qualityMode === 'deep' ? deepSettings.refinementRounds : undefined,
          maxInferenceTime: deepSettings.maxInferenceTime,
          earlyStopping: deepSettings.earlyStopping,
          neuralScoring:
            deepSettings.qualityMode === 'quick' ? false : deepSettings.neuralScoring,
          preserveOriginalIfWorse: deepSettings.preserveOriginalIfWorse,
          onProgress: (p) => setOptProgress(p),
        }
      );
      const intensity = activePhotoId ? useAppStore.getState().aiIntensityByPhoto[activePhotoId] ?? 100 : 100;
      applyAutoDevelopReport(activePhoto.id, report, intensity);
      showToast(
        report.preservedOriginal
          ? `Giữ ảnh gốc an toàn (${report.originalScore.total}/100 • ${report.candidatesTested} phương án).`
          : `[${(report.qualityMode || deepSettings.qualityMode).toUpperCase()}] ${report.originalScore.total} → ${report.optimizedScore.total} điểm (${report.candidatesTested} phương án, ${report.refinementRounds ?? 0} vòng • ${report.elapsedMs} ms)`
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
          quality_mode: deepSettings.qualityMode,
          deep_preset: deepSettings.deepPreset,
          max_candidates:
            deepSettings.qualityMode === 'deep' ? deepSettings.maxCandidates : undefined,
          refinement_rounds:
            deepSettings.qualityMode === 'deep' ? deepSettings.refinementRounds : undefined,
          max_inference_time: deepSettings.maxInferenceTime,
          early_stopping: deepSettings.earlyStopping,
          neural_scoring:
            deepSettings.qualityMode === 'quick' ? false : deepSettings.neuralScoring,
          preserve_original_if_worse: deepSettings.preserveOriginalIfWorse,
          max_concurrent_deep: deepSettings.maxConcurrentDeep,
        });
      } catch (startErr: any) {
        const msg = String(startErr?.message || startErr || '');
        if (msg.includes('Not Found') || msg.includes('404')) {
          let done = 0;
          for (const p of photos) {
            setOptProgress({
              stage: `Đang phân tích ảnh (${done + 1}/${photos.length}): ${p.name}`,
              percent: Math.round(((done + 0.5) / photos.length) * 100),
            });
            try {
              const report = await AutoDevelopEngine.run(api.originalUrl(p.path, 480), aiMode, {
                imagePath: p.path,
                referencePath: refPath,
                qualityMode: deepSettings.qualityMode,
                deepPreset: deepSettings.deepPreset,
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
              : `Đã tự động phân tích & cân màu AI cho ${done}/${photos.length} ảnh!`
          );
          return;
        }
        throw startErr;
      }

      const jobId = startRes.job_id;
      while (true) {
        await new Promise((r) => setTimeout(r, 350));
        const st = await api.getAutoDevelopJob(jobId);
        const stageVi = STAGE_LABELS_VI[st.stage] || st.stage || 'Đang xử lý';
        const etaTxt =
          typeof st.estimated_remaining_sec === 'number' && st.estimated_remaining_sec > 0
            ? ` • ~${Math.ceil(st.estimated_remaining_sec)}s`
            : '';
        setOptProgress({
          stage: `${stageVi} (${st.completed}/${st.total}): ${st.current_file || ''}${etaTxt}`,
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
              ? `[${deepSettings.qualityMode.toUpperCase()}] Đã khớp màu cho ${st.completed}/${st.total} ảnh (${st.elapsed_sec}s)!`
              : `[${deepSettings.qualityMode.toUpperCase()}] Hoàn tất ${st.completed}/${st.total} ảnh (${st.elapsed_sec}s)!`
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
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const lutInputRef = useRef<HTMLInputElement>(null);

  // Reset scroll position to top when switching between Tinh chỉnh & Xử lý AI tabs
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

  const sectionModified = {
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
      xmp.tone_curve_rgb.length > 0,
    hsl:
      Object.values(xmp.hsl_hue).some((v) => v !== 0) ||
      Object.values(xmp.hsl_sat).some((v) => v !== 0) ||
      Object.values(xmp.hsl_lum).some((v) => v !== 0),
    grading:
      xmp.split_shadow_sat !== 0 ||
      xmp.split_highlight_sat !== 0 ||
      xmp.cg_midtone_sat !== 0 ||
      xmp.split_balance !== 0,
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
  };

  const qTool = toolSearch.trim().toLowerCase();
  const matchesTool = (keywords: string) => !qTool || keywords.toLowerCase().includes(qTool);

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
    modified?: boolean;
  }> = ({ id, title, icon, badge, modified }) => (
    <button
      onClick={() => toggleSection(id)}
      aria-expanded={openSections[id]}
      className="w-full flex items-center justify-between px-3 py-2 bg-[#1A202B] hover:bg-[#222A38] text-left transition-colors"
    >
      <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-[#F3F4F6]">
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
      </span>
      {badge && (
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#0D1117] border border-[#262E3D] text-[#60A5FA]">
          {badge}
        </span>
      )}
    </button>
  );

  return (
    <aside className="w-[312px] xl:w-[336px] shrink-0 bg-[#161B22] border-l border-[#262E3D] flex flex-col h-full overflow-hidden">
      <input
        id="lut-upload-input"
        name="lut-upload-input"
        ref={lutInputRef}
        type="file"
        accept=".cube,.CUBE"
        onChange={handleImportCubeLUT}
        className="hidden"
      />

      {/* PROGRESSIVE DISCLOSURE 3-LEVEL SWITCHER: Cơ bản | Nâng cao | AI */}
      <div className="p-2.5 border-b border-[#262E3D] space-y-2">
        <div
          role="tablist"
          aria-label="Cấp độ chỉnh sửa"
          className="grid grid-cols-3 bg-[#0D1117] p-1 rounded-xl border border-[#262E3D] text-[11.5px] font-medium gap-1"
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
            <Sliders className={`w-3 h-3 shrink-0 ${mainTab === 'basic' ? 'text-white' : 'text-[#60A5FA]'}`} />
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
            title="Chỉnh sửa chuyên sâu: Bộ trộn màu HSL, Đường cong, Phân màu, 3D LUT, Chi tiết"
          >
            <SlidersHorizontal className={`w-3 h-3 shrink-0 ${mainTab === 'advanced' ? 'text-white' : 'text-indigo-400'}`} />
            Nâng cao
          </button>
          <button
            role="tab"
            aria-selected={mainTab === 'ai'}
            onClick={() => setMainTab('ai')}
            className={`mg-btn py-1.5 rounded-lg flex items-center justify-center gap-1 whitespace-nowrap ${
              mainTab === 'ai'
                ? 'bg-violet-600 text-white font-bold shadow-sm'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530]'
            }`}
            title="Tự động cân chỉnh AI, làm đẹp chân dung và khử nhiễu cục bộ"
          >
            <Sparkles className={`w-3 h-3 shrink-0 ${mainTab === 'ai' ? 'text-white' : 'text-violet-400'}`} />
            AI
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-[10.5px] font-medium text-[#9CA3AF] truncate whitespace-nowrap">
            {mainTab === 'basic'
              ? 'Chỉnh sửa cơ bản • WebGL2'
              : mainTab === 'advanced'
              ? 'Chỉnh sửa chuyên sâu • GPU'
              : 'AI cục bộ • DirectX 12'}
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
                Cắt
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

      {/* ================= TAB 1: CƠ BẢN (ÁNH SÁNG, CÂN BẰNG TRẮNG, MÀU CƠ BẢN, ĐỘ NÉT) ================= */}
      {mainTab === 'basic' ? (
        <div
          ref={scrollAreaRef}
          className={`mg-panel-fade flex-1 overflow-y-auto ${disabled ? 'opacity-45 pointer-events-none' : ''}`}
        >
          {/* Live RGB Histogram + Quick Tool Search */}
          <div className="p-2.5 space-y-2 border-b border-[#262E3D] bg-[#161B22]">
            {showHistogramPref && <LiveHistogramSubscriber />}
            <div className="relative">
              <Search className="w-3 h-3 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="adjust-tool-search"
                name="adjust-tool-search"
                aria-label="Tìm công cụ chỉnh sửa"
                type="text"
                value={toolSearch}
                onChange={(e) => setToolSearch(e.target.value)}
                placeholder="Tìm nhanh: phơi sáng, tương phản, nhiệt độ..."
                className="w-full pl-7 pr-6 py-1 text-[11px] bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#3B82F6]"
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
                      tooltip="Điều chỉnh độ sáng tổng thể của ảnh (Exposure)"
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
                      tooltip="Tăng hoặc giảm độ chênh lệch giữa vùng sáng và vùng tối (Contrast)"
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
                      tooltip="Cứu chi tiết bầu trời hoặc vùng bị cháy sáng (Highlights)"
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
                      tooltip="Kéo sáng vùng bị tối hoặc ngược sáng mà không làm cháy nền (Shadows)"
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
                      tooltip="Kiểm soát điểm sáng nhất trong ảnh (Whites)"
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
                      tooltip="Kiểm soát độ sâu của vùng đen nhất trong ảnh (Blacks)"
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

            {/* 2. CÂN BẰNG TRẮNG */}
            {matchesTool('cân bằng trắng white balance nhiệt độ temp sắc thái tint ấm lạnh') && (
              <section ref={(el) => { sectionRefs.current.wb = el; }}>
                <AccordionHeader
                  id="wb"
                  title="Cân bằng trắng"
                  icon={<Palette className="w-3.5 h-3.5 text-sky-400" />}
                  modified={sectionModified.wb}
                />
                {openSections.wb && (
                  <div className="p-3 space-y-2 bg-[#161B22]">
                    <ColorGradientSlider
                      label="Nhiệt độ màu"
                      tooltip="Chỉnh ảnh ngả xanh mát hoặc vàng ấm (Temperature)"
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
                      tooltip="Khử ám xanh lá hoặc ám hồng tím (Tint)"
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

            {/* 3. MÀU CƠ BẢN */}
            {matchesTool('màu sắc cơ bản preset độ rực vibrance bão hòa saturation đen trắng bw') && (
              <section ref={(el) => { sectionRefs.current.color = el; }}>
                <AccordionHeader
                  id="color"
                  title="Màu cơ bản"
                  icon={<Sparkles className="w-3.5 h-3.5 text-pink-400" />}
                  badge={edit.preset_name ? edit.preset_name.slice(0, 14) : undefined}
                  modified={sectionModified.color}
                />
                {openSections.color && (
                  <div className="p-3 space-y-2.5 bg-[#161B22]">
                    <SliderRow
                      label="Cường độ Preset"
                      tooltip="Điều chỉnh mức độ mạnh nhẹ của Preset đang áp dụng"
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
                      tooltip="Tăng màu thông minh, bảo vệ tông da tự nhiên (Vibrance)"
                      value={xmp.vibrance}
                      min={-100}
                      max={100}
                      gradient={PRESENCE_GRADIENTS.vibrance.gradient}
                      onChange={(v) => updateActiveXMP({ vibrance: v })}
                      onReset={() => updateActiveXMP({ vibrance: 0 })}
                    />
                    <ColorGradientSlider
                      label="Độ bão hòa"
                      tooltip="Tăng hoặc giảm độ đậm của tất cả màu sắc (Saturation)"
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
                      title="Chuyển ảnh sang phong cách Đen trắng nghệ thuật (B&W)"
                    >
                      Ảnh Đen trắng (B&amp;W)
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
                  icon={<Wand2 className="w-3.5 h-3.5 text-emerald-400" />}
                  modified={sectionModified.sharpBasic}
                />
                {openSections.sharpBasic && (
                  <div className="p-3 space-y-2 bg-[#161B22]">
                    <SliderRow
                      label="Độ sắc nét"
                      tooltip="Tăng độ rõ cạnh và chi tiết bề mặt (Sharpening)"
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
      ) : mainTab === 'advanced' ? (
        /* ================= TAB 2: NÂNG CAO (HSL, CURVE, COLOR GRADING, DETAIL, 3D LUT, CALIBRATION) ================= */
        <div
          ref={scrollAreaRef}
          className={`mg-panel-fade flex-1 overflow-y-auto ${disabled ? 'opacity-45 pointer-events-none' : ''}`}
        >
          {/* Quick Jump Pills + Search */}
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
                  ['curve', 'Đường cong'],
                  ['grading', 'Phân màu'],
                  ['detail', 'Chi tiết'],
                  ['lut', '3D LUT'],
                  ['calibration', 'Camera'],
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
            {/* 1. BỘ TRỘN MÀU (HSL 8 KÊNH) */}
            {matchesTool('bộ trộn màu hsl hue saturation luminance đỏ cam vàng xanh tím hồng') && (
            <section ref={(el) => { sectionRefs.current.hsl = el; }}>
              <AccordionHeader
                id="hsl"
                title="Bộ trộn màu (HSL)"
                icon={<Palette className="w-3.5 h-3.5 text-pink-500" />}
                modified={sectionModified.hsl}
              />
              {openSections.hsl && (
                <div className="p-3 space-y-2.5 bg-[#161B22]">
                  <div className="grid grid-cols-4 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] text-[10.5px] font-semibold">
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
                          ['hsl_hue', 'Sắc độ (Hue)'],
                          ['hsl_sat', 'Bão hòa (Saturation)'],
                          ['hsl_lum', 'Độ sáng (Luminance)'],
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

            {/* 2. ĐƯỜNG CONG (TONE CURVE) */}
            {matchesTool('đường cong tone curve highlights lights darks shadows') && (
            <section ref={(el) => { sectionRefs.current.curve = el; }}>
              <AccordionHeader
                id="curve"
                title="Đường cong (Tone Curve)"
                icon={<TrendingUp className="w-3.5 h-3.5 text-[#2563EB]" />}
                badge={xmp.tone_curve_rgb.length > 0 ? `${xmp.tone_curve_rgb.length} điểm` : undefined}
                modified={sectionModified.curve}
              />
              {openSections.curve && (
                <div className="p-3 space-y-2 bg-[#161B22]">
                  <SliderRow label="Vùng sáng cao" tooltip="Parametric Highlights" value={xmp.parametric_highlights} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_highlights: v })} onReset={() => updateActiveXMP({ parametric_highlights: 0 })} />
                  <SliderRow label="Vùng sáng" tooltip="Parametric Lights" value={xmp.parametric_lights} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_lights: v })} onReset={() => updateActiveXMP({ parametric_lights: 0 })} />
                  <SliderRow label="Vùng tối trung" tooltip="Parametric Darks" value={xmp.parametric_darks} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_darks: v })} onReset={() => updateActiveXMP({ parametric_darks: 0 })} />
                  <SliderRow label="Vùng tối sâu" tooltip="Parametric Shadows" value={xmp.parametric_shadows} min={-100} max={100} onChange={(v) => updateActiveXMP({ parametric_shadows: v })} onReset={() => updateActiveXMP({ parametric_shadows: 0 })} />
                  {(xmp.tone_curve_rgb.length > 0 || xmp.tone_curve_red.length > 0 || xmp.tone_curve_blue.length > 0) && (
                    <div className="pt-1 flex items-center justify-between text-[10.5px] text-[#6B7280]">
                      <span>Đang áp đường cong RGB từ file .xmp</span>
                      <button
                        onClick={() => updateActiveXMP({ tone_curve_rgb: [], tone_curve_red: [], tone_curve_green: [], tone_curve_blue: [] })}
                        className="text-red-400 hover:underline font-medium"
                      >
                        Xóa đường cong
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
            )}

            {/* 3. PHÂN MÀU (COLOR GRADING) */}
            {matchesTool('phân màu color grading shadows highlights midtones balance') && (
            <section ref={(el) => { sectionRefs.current.grading = el; }}>
              <AccordionHeader
                id="grading"
                title="Phân màu (Color Grading)"
                icon={<Sparkles className="w-3.5 h-3.5 text-indigo-400" />}
                modified={sectionModified.grading}
              />
              {openSections.grading && (
                <div className="p-3 space-y-2 bg-[#161B22]">
                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                    <span>Vùng tối (Shadows)</span>
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: shadowSwatch }} />
                  </div>
                  <ColorGradientSlider label="Màu vùng tối" value={xmp.split_shadow_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_shadow_hue: v })} onReset={() => updateActiveXMP({ split_shadow_hue: 0 })} />
                  <SliderRow label="Độ đậm vùng tối" value={xmp.split_shadow_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_shadow_sat: v })} onReset={() => updateActiveXMP({ split_shadow_sat: 0 })} />

                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase pt-1">
                    <span>Vùng sáng (Highlights)</span>
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: highlightSwatch }} />
                  </div>
                  <ColorGradientSlider label="Màu vùng sáng" value={xmp.split_highlight_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_highlight_hue: v })} onReset={() => updateActiveXMP({ split_highlight_hue: 0 })} />
                  <SliderRow label="Độ đậm vùng sáng" value={xmp.split_highlight_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_highlight_sat: v })} onReset={() => updateActiveXMP({ split_highlight_sat: 0 })} />

                  <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase pt-1">
                    <span>Trung tính (Midtones)</span>
                    <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: midtoneSwatch }} />
                  </div>
                  <ColorGradientSlider label="Màu trung tính" value={xmp.cg_midtone_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ cg_midtone_hue: v })} onReset={() => updateActiveXMP({ cg_midtone_hue: 0 })} />
                  <SliderRow label="Độ đậm trung tính" value={xmp.cg_midtone_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ cg_midtone_sat: v })} onReset={() => updateActiveXMP({ cg_midtone_sat: 0 })} />
                  <SliderRow label="Cân bằng sáng/tối" value={xmp.split_balance} min={-100} max={100} onChange={(v) => updateActiveXMP({ split_balance: v })} onReset={() => updateActiveXMP({ split_balance: 0 })} />
                </div>
              )}
            </section>
            )}

            {/* 4. CHI TIẾT VÀ ĐỘ NÉT (PRESENCE + SHARPEN + VIGNETTE) */}
            {matchesTool('chi tiết và độ nét detail kết cấu texture độ trong clarity khử sương mù dehaze độ nét sharpness mặt nạ biên masking tối 4 góc vignette') && (
            <section ref={(el) => { sectionRefs.current.detail = el; }}>
              <AccordionHeader
                id="detail"
                title="Chi tiết và độ nét"
                icon={<Wand2 className="w-3.5 h-3.5 text-sky-400" />}
                modified={sectionModified.detail}
              />
              {openSections.detail && (
                <div className="p-3 space-y-2 bg-[#161B22]">
                  <ColorGradientSlider label="Kết cấu (Texture)" tooltip="Làm nổi hoặc dịu chi tiết bề mặt trung bình mà không ảnh hưởng khối lớn" value={xmp.texture} min={-100} max={100} gradient={PRESENCE_GRADIENTS.texture.gradient} onChange={(v) => updateActiveXMP({ texture: v })} onReset={() => updateActiveXMP({ texture: 0 })} />
                  <ColorGradientSlider label="Độ trong (Clarity)" tooltip="Tăng độ nổi khối và tương phản vùng trung tính" value={xmp.clarity} min={-100} max={100} gradient={PRESENCE_GRADIENTS.clarity.gradient} onChange={(v) => updateActiveXMP({ clarity: v })} onReset={() => updateActiveXMP({ clarity: 0 })} />
                  <ColorGradientSlider label="Khử sương mù (Dehaze)" tooltip="Loại bỏ lớp mù mờ cho ảnh chụp ngoại cảnh hoặc ngược sáng" value={xmp.dehaze} min={-100} max={100} gradient={PRESENCE_GRADIENTS.dehaze.gradient} onChange={(v) => updateActiveXMP({ dehaze: v })} onReset={() => updateActiveXMP({ dehaze: 0 })} />
                  <div className="pt-1.5 border-t border-[#262E3D] space-y-2">
                    <SliderRow label="Độ sắc nét" tooltip="Sharpening" value={xmp.sharpness} min={0} max={150} onChange={(v) => updateActiveXMP({ sharpness: v })} onReset={() => updateActiveXMP({ sharpness: 0 })} />
                    <SliderRow label="Mặt nạ biên" tooltip="Chỉ làm nét ở đường viền, tránh làm nhiễu vùng da/nền mịn (Masking)" value={xmp.sharpen_edge_masking} min={0} max={100} onChange={(v) => updateActiveXMP({ sharpen_edge_masking: v })} onReset={() => updateActiveXMP({ sharpen_edge_masking: 0 })} />
                    <SliderRow label="Tối 4 góc (Vignette)" tooltip="Tạo viền tối hoặc sáng nhẹ quanh 4 góc để tập trung vào chủ thể" value={xmp.vignette_amount} min={-100} max={100} onChange={(v) => updateActiveXMP({ vignette_amount: v })} onReset={() => updateActiveXMP({ vignette_amount: 0 })} />
                  </div>
                </div>
              )}
            </section>
            )}

            {/* 5. 3D LUT (.cube GPU) */}
            {matchesTool('3d lut cube màu phim gpu') && (
            <section ref={(el) => { sectionRefs.current.lut = el; }}>
              <AccordionHeader
                id="lut"
                title="3D LUT (.cube GPU)"
                icon={<Box className="w-3.5 h-3.5 text-teal-400" />}
                badge={activeLutId ? `${lutStrength}%` : undefined}
                modified={sectionModified.lut}
              />
              {openSections.lut && (
                <div className="p-3 space-y-2.5 bg-[#161B22]">
                  <button
                    onClick={() => lutInputRef.current?.click()}
                    className="mg-btn w-full py-1.5 px-2.5 rounded-lg border border-dashed border-[#3B82F6]/50 bg-[#1E3A5F]/35 hover:bg-[#1E3A5F]/60 text-[#93C5FD] text-[11px] font-semibold flex items-center justify-center gap-1.5"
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
                            !activeLutId ? 'bg-[#3B82F6] text-white' : 'bg-[#1E2530] text-[#D1D5DB] hover:bg-[#262F3D]'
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

            {/* 6. HIỆU CHỈNH CAMERA (CALIBRATION) */}
            {matchesTool('hiệu chỉnh camera calibration shadow tint red green blue primary') && (
            <section ref={(el) => { sectionRefs.current.calibration = el; }}>
              <AccordionHeader
                id="calibration"
                title="Hiệu chỉnh Camera"
                icon={<Camera className="w-3.5 h-3.5 text-emerald-400" />}
                modified={sectionModified.calibration}
              />
              {openSections.calibration && (
                <div className="p-3 space-y-2 bg-[#161B22]">
                  <SliderRow label="Ám màu vùng tối" tooltip="Shadow Tint" value={xmp.shadow_tint} min={-100} max={100} onChange={(v) => updateActiveXMP({ shadow_tint: v })} onReset={() => updateActiveXMP({ shadow_tint: 0 })} />
                  <SliderRow label="Sắc độ kênh Đỏ" dotColor="#EF4444" value={xmp.cal_red_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_red_hue: v })} onReset={() => updateActiveXMP({ cal_red_hue: 0 })} />
                  <SliderRow label="Bão hòa kênh Đỏ" dotColor="#EF4444" value={xmp.cal_red_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_red_sat: v })} onReset={() => updateActiveXMP({ cal_red_sat: 0 })} />
                  <SliderRow label="Sắc độ kênh Xanh lá" dotColor="#22C55E" value={xmp.cal_green_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_green_hue: v })} onReset={() => updateActiveXMP({ cal_green_hue: 0 })} />
                  <SliderRow label="Bão hòa kênh Xanh lá" dotColor="#22C55E" value={xmp.cal_green_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_green_sat: v })} onReset={() => updateActiveXMP({ cal_green_sat: 0 })} />
                  <SliderRow label="Sắc độ kênh Xanh dương" dotColor="#3B82F6" value={xmp.cal_blue_hue} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_blue_hue: v })} onReset={() => updateActiveXMP({ cal_blue_hue: 0 })} />
                  <SliderRow label="Bão hòa kênh Xanh dương" dotColor="#3B82F6" value={xmp.cal_blue_sat} min={-100} max={100} onChange={(v) => updateActiveXMP({ cal_blue_sat: v })} onReset={() => updateActiveXMP({ cal_blue_sat: 0 })} />
                </div>
              )}
            </section>
            )}
          </div>
        </div>
      ) : (
        /* ================= TAB 3: AI (TỰ ĐỘNG CÂN CHỈNH, LÀM ĐẸP & KHỬ NHIỄU) ================= */
        <div
          ref={scrollAreaRef}
          className={`mg-panel-fade flex-1 overflow-y-auto p-3 space-y-3.5 ${
            disabled ? 'opacity-45 pointer-events-none' : ''
          }`}
        >
          {/* Neural AI Auto-Develop Studio (BiSeNet Skin + Google MUSIQ + CLIP-IQA+ + Zero-DCE++) */}
          <section className="p-3 rounded-xl bg-[#1A1F2E] border border-violet-500/30 space-y-2.5 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  Tự động cân chỉnh AI
                </div>
                <p className="text-[10.5px] text-[#9CA3AF] leading-snug">
                  Tách da mặt thật bằng <b className="text-[#E5E7EB]">BiSeNet</b>, chấm điểm{' '}
                  <b className="text-[#E5E7EB]">MUSIQ + CLIP-IQA+</b> &amp; tối ưu ánh sáng, màu sắc tự động.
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

            {/* Quality Mode Selector: Quick / Balanced / Deep AI */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-3 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] text-[10.5px] font-bold">
                {(
                  [
                    ['quick', 'Nhanh', 'Tối ưu nhanh bằng thuật toán phân tích ảnh cục bộ (dưới 0.5 giây)'],
                    ['balanced', 'Cân bằng', 'Kết hợp chấm điểm AI và tinh chỉnh ánh sáng, màu da hài hòa'],
                    ['deep', 'AI chuyên sâu', 'Thử nhiều phương án và tinh chỉnh đa vòng cho chất lượng cao nhất'],
                  ] as Array<[AutoDevelopQualityMode, string, string]>
                ).map(([qm, qLabel, qTip]) => (
                  <button
                    key={qm}
                    disabled={analyzingSingle || analyzingBatch !== null}
                    onClick={() => setDeepSettings((s) => ({ ...s, qualityMode: qm }))}
                    title={qTip}
                    className={`mg-btn py-1 rounded-md whitespace-nowrap ${
                      deepSettings.qualityMode === qm
                        ? qm === 'deep'
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'bg-violet-600 text-white shadow-sm'
                        : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                    }`}
                  >
                    {qLabel}
                  </button>
                ))}
              </div>

              {deepSettings.qualityMode === 'deep' && (
                <div className="p-2.5 rounded-lg bg-[#0D1117] border border-indigo-500/30 space-y-2 text-[10.5px]">
                  <div className="space-y-1">
                    <label htmlFor="deep-ai-preset-select" className="font-semibold text-[#E5E7EB] block">
                      Preset ưu tiên chất lượng
                    </label>
                    <select
                      id="deep-ai-preset-select"
                      name="deep-ai-preset-select"
                      value={deepSettings.deepPreset}
                      onChange={(e) =>
                        setDeepSettings((s) => ({
                          ...s,
                          deepPreset: e.target.value as DeepAIPresetId,
                        }))
                      }
                      className="w-full px-2 py-1 bg-[#161B22] border border-[#262E3D] rounded-md text-[10.5px] text-[#F3F4F6]"
                    >
                      {(Object.keys(DEEP_AI_PRESET_META) as DeepAIPresetId[]).map((pid) => (
                        <option key={pid} value={pid}>
                          {DEEP_AI_PRESET_META[pid].label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[10px] text-[#9CA3AF] leading-snug">
                      {DEEP_AI_PRESET_META[deepSettings.deepPreset].description}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowDeepAdvanced((v) => !v)}
                    className="w-full flex items-center justify-between text-[10.5px] font-semibold text-indigo-400 hover:text-indigo-300 pt-0.5"
                  >
                    <span>Cài đặt nâng cao Deep AI</span>
                    {showDeepAdvanced ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {showDeepAdvanced && (
                    <div className="space-y-1.5 pt-1 border-t border-[#262E3D]">
                      <SliderRow
                        label="Số phương án (Candidates)"
                        value={deepSettings.maxCandidates}
                        min={4}
                        max={16}
                        onChange={(v) => setDeepSettings((s) => ({ ...s, maxCandidates: v }))}
                        onReset={() => setDeepSettings((s) => ({ ...s, maxCandidates: 10 }))}
                      />
                      <SliderRow
                        label="Số vòng tinh chỉnh"
                        value={deepSettings.refinementRounds}
                        min={0}
                        max={4}
                        onChange={(v) => setDeepSettings((s) => ({ ...s, refinementRounds: v }))}
                        onReset={() => setDeepSettings((s) => ({ ...s, refinementRounds: 2 }))}
                      />
                      <SliderRow
                        label="Giới hạn thời gian suy luận"
                        value={deepSettings.maxInferenceTime}
                        min={5}
                        max={60}
                        suffix="s"
                        onChange={(v) => setDeepSettings((s) => ({ ...s, maxInferenceTime: v }))}
                        onReset={() => setDeepSettings((s) => ({ ...s, maxInferenceTime: 25 }))}
                      />
                      <SliderRow
                        label="Số ảnh Deep đồng thời"
                        value={deepSettings.maxConcurrentDeep}
                        min={1}
                        max={4}
                        onChange={(v) => setDeepSettings((s) => ({ ...s, maxConcurrentDeep: v }))}
                        onReset={() => setDeepSettings((s) => ({ ...s, maxConcurrentDeep: 1 }))}
                      />
                      <label htmlFor="deep-ai-neural-scoring" className="flex items-center gap-1.5 cursor-pointer text-[#D1D5DB]">
                        <input
                          id="deep-ai-neural-scoring"
                          name="deep-ai-neural-scoring"
                          type="checkbox"
                          checked={deepSettings.neuralScoring}
                          onChange={(e) =>
                            setDeepSettings((s) => ({ ...s, neuralScoring: e.target.checked }))
                          }
                          className="rounded accent-indigo-500"
                        />
                        Chấm điểm Neural AI (MUSIQ + CLIP-IQA+)
                      </label>
                      <label htmlFor="deep-ai-early-stopping" className="flex items-center gap-1.5 cursor-pointer text-[#D1D5DB]">
                        <input
                          id="deep-ai-early-stopping"
                          name="deep-ai-early-stopping"
                          type="checkbox"
                          checked={deepSettings.earlyStopping}
                          onChange={(e) =>
                            setDeepSettings((s) => ({ ...s, earlyStopping: e.target.checked }))
                          }
                          className="rounded accent-indigo-500"
                        />
                        Dừng sớm khi mức cải thiện hội tụ
                      </label>
                      <label htmlFor="deep-ai-preserve-original" className="flex items-center gap-1.5 cursor-pointer text-[#D1D5DB]">
                        <input
                          id="deep-ai-preserve-original"
                          name="deep-ai-preserve-original"
                          type="checkbox"
                          checked={deepSettings.preserveOriginalIfWorse}
                          onChange={(e) =>
                            setDeepSettings((s) => ({
                              ...s,
                              preserveOriginalIfWorse: e.target.checked,
                            }))
                          }
                          className="rounded accent-indigo-500"
                        />
                        Giữ ảnh gốc nếu kết quả kém hơn
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 6 AI Preset Modes */}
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
                      ? 'bg-violet-600 text-white border-violet-500 shadow-sm'
                      : 'bg-[#0D1117] text-[#D1D5DB] border-[#262E3D] hover:bg-[#1E2530]'
                  }`}
                >
                  {mLabel}
                </button>
              ))}
            </div>

            {aiMode === 'custom' && (
              <div className="p-2 rounded-lg bg-[#0D1117] border border-[#262E3D] space-y-1.5">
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
                className="mg-btn flex-1 py-2 px-3 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11.5px] font-bold flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-45"
                title="AI tự động phân tích ánh sáng, cân bằng trắng và màu da để cân chỉnh tối ưu cho ảnh này"
              >
                {analyzingSingle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5" />
                )}
                {currentReport ? 'Cân chỉnh lại ảnh này' : 'Tự động cân chỉnh ảnh này'}
              </button>
              {currentReport && activePhotoId && (
                <button
                  onClick={() => removeAiAutoDevelop(activePhotoId)}
                  className="px-2.5 py-2 rounded-lg bg-[#0D1117] hover:bg-red-500/15 border border-[#262E3D] hover:border-red-500/40 text-[#9CA3AF] hover:text-red-300 text-[11px] font-semibold transition-colors"
                  title="Gỡ lớp cân màu AI, trả về trạng thái trước đó"
                >
                  Gỡ AI
                </button>
              )}
            </div>

            {/* Live 120 FPS WebGL2 AI Intensity Slider */}
            {currentReport && activePhotoId && !currentReport.preservedOriginal && (
              <div className="p-2 rounded-lg bg-[#0D1117] border border-[#262E3D]">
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
                <div className="flex items-center justify-between text-[10px] text-violet-300 font-medium gap-1.5">
                  <span className="truncate">{optProgress.stage}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="tabular-nums">{optProgress.percent}%</span>
                    {analyzingBatch !== null && autoDevelopProgress?.job_id && (
                      <button
                        onClick={() => api.cancelAutoDevelopJob(autoDevelopProgress.job_id)}
                        className="px-1.5 py-0.5 rounded bg-red-500/20 hover:bg-red-500/35 text-red-300 font-semibold"
                      >
                        Hủy
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-1.5 rounded-full bg-[#0D1117] overflow-hidden">
                  <div
                    className="h-full bg-violet-500 transition-all duration-150"
                    style={{ width: `${optProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {currentReport && (
              <div className="p-2.5 rounded-lg bg-[#0D1117] border border-[#262E3D] space-y-2">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="font-semibold text-[#D1D5DB]">
                    Chất lượng:{' '}
                    <b className="text-[#9CA3AF]">{currentReport.originalScore.total}</b> →{' '}
                    <b className="text-emerald-400">{currentReport.optimizedScore.total}</b>
                    {currentReport.improvement > 0 && (
                      <span className="text-emerald-400 font-bold">
                        {' '}
                        (+{currentReport.improvement})
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] text-[#9CA3AF] tabular-nums shrink-0">
                    {currentReport.elapsedMs} ms
                  </span>
                </div>

                <div className="text-[9.5px] text-[#9CA3AF] leading-snug">
                  Engine: <span className="text-[#D1D5DB]">{currentReport.modelAvailability.activeRuntimeLabel}</span>
                </div>

                {/* Real Neural MUSIQ & CLIP-IQA+ Scores */}
                <div className="grid grid-cols-2 gap-1.5 text-[10px] bg-[#161B22] p-1.5 rounded border border-[#262E3D]">
                  <div>
                    <span className="text-[#9CA3AF]">Google MUSIQ: </span>
                    <b className="text-[#F3F4F6]">
                      {currentReport.optimizedScore.musiqScore ?? currentReport.optimizedScore.technical}
                    </b>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF]">CLIP-IQA+: </span>
                    <b className="text-[#F3F4F6]">
                      {currentReport.optimizedScore.qAlignScore ?? currentReport.optimizedScore.aesthetic}
                    </b>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF]">Màu &amp; Da thật: </span>
                    <b className="text-emerald-400">{currentReport.optimizedScore.naturalColor}/100</b>
                  </div>
                  <div>
                    <span className="text-[#9CA3AF]">Cân bằng sáng: </span>
                    <b className="text-[#60A5FA]">{currentReport.optimizedScore.exposureBalance}/100</b>
                  </div>
                </div>

                {/* Deep AI Telemetry */}
                <div className="flex flex-wrap items-center gap-1.5 text-[9.5px] text-[#9CA3AF]">
                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-semibold uppercase">
                    {currentReport.qualityMode || 'balanced'}
                  </span>
                  <span>
                    {currentReport.candidatesTested} phương án • {currentReport.refinementRounds ?? 0} vòng
                  </span>
                  {typeof currentReport.inferenceCount === 'number' && currentReport.inferenceCount > 0 && (
                    <span>• {currentReport.inferenceCount} lượt AI</span>
                  )}
                  <span>• {currentReport.optimizedScore.evaluatorBackend}</span>
                </div>

                <p className="text-[10.5px] text-[#D1D5DB] leading-relaxed">
                  {currentReport.analysis.summaryVi}
                </p>

                <div className="flex flex-wrap gap-1">
                  {currentReport.analysis.tags.map((tag, i) => (
                    <span
                      key={i}
                      className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/25 text-violet-300 text-[10px] font-semibold"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                {!currentReport.preservedOriginal && (
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-[#9CA3AF] tabular-nums pt-1 border-t border-[#262E3D]">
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
                  <div className="text-[10px] text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded px-2 py-1">
                    Gợi ý: Ảnh có nhiễu ISO cao — bạn có thể kéo thanh <b>Khử nhiễu AI</b> bên dưới.
                  </div>
                )}
              </div>
            )}

            <div className="pt-1.5 border-t border-[#262E3D] space-y-1.5">
              <button
                disabled={photos.length === 0 || analyzingBatch !== null}
                onClick={() => handleAnalyzeBatchAlbum(false)}
                className="w-full py-1.5 px-2.5 rounded-lg bg-[#0D1117] hover:bg-violet-500/15 border border-violet-500/35 text-violet-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
              >
                {analyzingBatch === 'auto' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                )}
                Tự động Cân sáng &amp; Màu cả Album ({photos.length} ảnh)
              </button>

              <button
                disabled={photos.length <= 1 || !activePhoto || analyzingBatch !== null}
                onClick={() => handleAnalyzeBatchAlbum(true)}
                className="w-full py-1.5 px-2.5 rounded-lg bg-[#0D1117] hover:bg-indigo-500/15 border border-indigo-500/35 text-indigo-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
                title="Dùng độ sáng vùng mặt và cân bằng trắng của ảnh hiện tại làm chuẩn để cân đồng đều toàn bộ Album"
              >
                {analyzingBatch === 'match' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Palette className="w-3.5 h-3.5" />
                )}
                Khớp sáng &amp; màu Album theo ảnh này (AI Match)
              </button>
            </div>
          </section>

          {/* Identity Lock & Dual-AI Face Detection */}
          <section className="p-3 rounded-xl bg-[#162120] border border-emerald-500/25 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  Khoá nét mặt gốc (Giữ ngũ quan)
                </div>
                <p className="text-[10.5px] text-[#9CA3AF] leading-snug">
                  Cấm AI làm biến dạng mắt, mũi, khuôn miệng và giữ nguyên nốt ruồi duyên tự nhiên.
                </p>
              </div>
              <input
                id="preserve-identity-toggle"
                name="preserve-identity-toggle"
                type="checkbox"
                checked={edit.beauty.preserve_identity !== false}
                onChange={(e) => {
                  const locked = e.target.checked;
                  updateActiveBeauty({ preserve_identity: locked });
                  updateActiveEnhance({ preserve_identity: locked });
                }}
                className="rounded accent-emerald-500 cursor-pointer mt-1"
              />
            </div>

            <div className="pt-2 border-t border-emerald-500/20 space-y-2">
              <select
                id="face-detector-select"
                name="face-detector-select"
                value={edit.beauty.detector_mode || 'ensemble_sota'}
                onChange={(e) => {
                  setShowFaceBoxes(true);
                  updateActiveBeauty({ detector_mode: e.target.value as FaceDetectorMode });
                }}
                className="w-full px-2 py-1.5 rounded-lg bg-[#0D1117] border border-[#262E3D] text-[11px] font-semibold text-[#F3F4F6]"
              >
                <option value="ensemble_sota">Kết hợp kép: RetinaFace-10G + YOLOv8 (Chuẩn nhất)</option>
                <option value="retinaface_hd">RetinaFace-10G Đa tầng SAHI (Ảnh tập thể)</option>
                <option value="retinaface_10g">InsightFace RetinaFace-10G (Góc nghiêng)</option>
                <option value="yoloface_8n">Ultralytics YOLOv8-Face (Nhanh)</option>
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
                <span className="font-bold text-emerald-300 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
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
                            ? 'bg-[#3B82F6] text-white border-[#3B82F6]'
                            : 'bg-[#0D1117] text-[#9CA3AF] border-[#262E3D]'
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
                      : 'bg-[#0D1117] border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/15'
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
                    className="px-2.5 py-1.5 rounded-lg bg-[#0D1117] border border-[#262E3D] text-[11px] text-[#9CA3AF] hover:text-red-400"
                  >
                    Đặt lại
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Portrait Beauty AI */}
          <section className="space-y-2.5 bg-[#1E2530]/60 p-3 rounded-xl border border-[#262E3D]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-rose-400" />
                Làm đẹp chân dung AI
              </h3>
              <input
                id="portrait-beauty-toggle"
                name="portrait-beauty-toggle"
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
                className="rounded accent-[#3B82F6] cursor-pointer"
              />
            </div>

            {parsingInstalled.length > 0 && (
              <select
                id="face-parsing-model-select"
                name="face-parsing-model-select"
                value={activeParsing?.id || ''}
                onChange={(e) => handleQuickSwitchModel('face_parsing', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px] font-medium"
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
          <section className="space-y-2.5 bg-[#1E2530]/60 p-3 rounded-xl border border-[#262E3D]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-violet-400" />
                Phục hồi nét mặt &amp; Khử nhiễu AI
              </h3>
              <button
                onClick={() => setSettingsModalOpen(true)}
                className="text-[10.5px] text-[#60A5FA] hover:underline flex items-center gap-0.5 font-medium"
              >
                <Settings className="w-3 h-3" />
                Tải Model
              </button>
            </div>

            {restoreInstalled.length > 0 && (
              <select
                id="face-restore-model-select"
                name="face-restore-model-select"
                value={activeRestore?.id || ''}
                onChange={(e) => handleQuickSwitchModel('face_restore', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px] font-medium"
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
                id="ai-denoise-model-select"
                name="ai-denoise-model-select"
                value={activeDenoise?.id || ''}
                onChange={(e) => handleQuickSwitchModel('ai_denoise', e.target.value)}
                className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px] font-medium"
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
      <div className="p-2.5 border-t border-[#262E3D] bg-[#0D1117]/70">
        <button
          disabled={disabled || photos.length <= 1}
          onClick={syncActiveToAlbum}
          className="w-full py-2 rounded-xl bg-[#1E2530] hover:bg-[#1E3A5F] border border-[#262E3D] hover:border-[#3B82F6]/50 text-xs font-semibold text-[#E5E7EB] hover:text-[#93C5FD] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-35"
        >
          <Layers className="w-3.5 h-3.5" />
          Đồng bộ toàn bộ thông số cho Album ({photos.length})
        </button>
      </div>
    </aside>
  );
};

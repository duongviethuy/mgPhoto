import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Crop,
  Eye,
  Focus,
  Layers,
  Loader2,
  Monitor,
  Palette,
  Pipette,
  PlusSquare,
  RotateCcw,
  ScanFace,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  TrendingUp,
  Upload,
  UserCheck,
  Users,
  WandSparkles,
  X,
} from 'lucide-react';
import { AutoDevelopEngine } from '../ai/AutoDevelopEngine';
import {
  AutoDevelopMode,
  AutoDevelopQualityMode,
  AutoDevelopSceneType,
  AutoDevelopStyle,
  CustomAutoDevelopPrefs,
  DEEP_AI_PRESET_META,
  DEFAULT_CUSTOM_PREFS,
  DEFAULT_DEEP_AI_SETTINGS,
  DeepAIPresetId,
  DeepAISettings,
} from '../ai/types';
import { api } from '../api/client';
import { gradingHueSatToRgb, pointColorSwatchToHex } from '../engine/colorScience';
import { parseCubeLUT } from '../engine/lutEngine';
import { useAppStore } from '../store/useAppStore';
import { readSynchronousPreferences } from '../store/preferences';
import {
  AssumedInputProfileId,
  CameraProfileId,
  FaceDetectorMode,
  HSL_CHANNELS,
  SoftProofProfileId,
  WBModeId,
  createDefaultEdit,
} from '../types';
import { ColorGradientSlider } from './ColorGradientSlider';
import { LiveHistogram } from './LiveHistogram';
import { MaskPanel } from './MaskPanel';
import { CurveChannelKey, TONE_CURVE_PRESETS, ToneCurveEditor } from './ToneCurveEditor';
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

type DevelopSectionKey =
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
  const pointColorEyedropperActive = useAppStore((s) => s.pointColorEyedropperActive);
  const selectedPointColorId = useAppStore((s) => s.selectedPointColorId);
  const softProofEnabled = useAppStore((s) => s.softProofEnabled);
  const softProofProfile = useAppStore((s) => s.softProofProfile);
  const softProofGamutWarning = useAppStore((s) => s.softProofGamutWarning);
  const assumedInputProfile = useAppStore((s) => s.assumedInputProfile);
  const activeColorProfileInfo = useAppStore((s) => s.activeColorProfileInfo);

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
  const setPointColorEyedropperActive = useAppStore((s) => s.setPointColorEyedropperActive);
  const setSelectedPointColorId = useAppStore((s) => s.setSelectedPointColorId);
  const updatePointColorSwatch = useAppStore((s) => s.updatePointColorSwatch);
  const deletePointColorSwatch = useAppStore((s) => s.deletePointColorSwatch);
  const setSoftProofEnabled = useAppStore((s) => s.setSoftProofEnabled);
  const setSoftProofProfile = useAppStore((s) => s.setSoftProofProfile);
  const setSoftProofGamutWarning = useAppStore((s) => s.setSoftProofGamutWarning);
  const setAssumedInputProfile = useAppStore((s) => s.setAssumedInputProfile);
  const showToast = useAppStore((s) => s.showToast);

  // PROGRESSIVE DISCLOSURE 4-TAB SWITCHER: Cơ bản | Nâng cao | Mặt nạ | Tự động
  const [mainTab, setMainTab] = useState<'basic' | 'advanced' | 'masks' | 'ai'>('basic');
  const maskCount = (edit.masks || []).length;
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
  const [hslTab, setHslTab] = useState<'hsl_hue' | 'hsl_sat' | 'hsl_lum' | 'all'>('hsl_hue');
  const [curveMode, setCurveMode] = useState<'parametric' | 'point'>('point');
  const [curveChannel, setCurveChannel] = useState<CurveChannelKey>('tone_curve_rgb');
  const [showPointColorRange, setShowPointColorRange] = useState(false);
  const [editStyle, setEditStyle] = useState<AutoDevelopStyle>('natural');
  const [sceneType, setSceneType] = useState<AutoDevelopSceneType>('auto');
  const [deepSettings, setDeepSettings] = useState<DeepAISettings>(DEFAULT_DEEP_AI_SETTINGS);
  const [showDeepAdvanced, setShowDeepAdvanced] = useState(false);
  const [showAiDiagnostics, setShowAiDiagnostics] = useState(false);
  const [showFaceAdvanced, setShowFaceAdvanced] = useState(false);
  const [customPrefs, setCustomPrefs] = useState<CustomAutoDevelopPrefs>(DEFAULT_CUSTOM_PREFS);
  const [analyzingSingle, setAnalyzingSingle] = useState(false);
  const [analyzingBatch, setAnalyzingBatch] = useState<'auto' | 'match' | null>(null);
  const [optProgress, setOptProgress] = useState<{ stage: string; percent: number } | null>(null);

  const activePhoto = useMemo(() => photos.find((p) => p.id === activePhotoId) || null, [photos, activePhotoId]);

  const runAndApplySinglePhoto = async (
    targetStyle: AutoDevelopStyle = editStyle,
    targetScene: AutoDevelopSceneType = sceneType
  ) => {
    if (!activePhoto) return;
    setAnalyzingSingle(true);
    setOptProgress({
      stage:
        deepSettings.qualityMode === 'deep'
          ? 'Đang phân tích ảnh và tinh chỉnh chuyên sâu...'
          : 'Đang phân tích ảnh và đánh giá chất lượng...',
      percent: 15,
    });
    try {
      const report = await AutoDevelopEngine.run(
        api.originalUrl(activePhoto.path, 600),
        targetStyle as AutoDevelopMode,
        {
          imagePath: activePhoto.path,
          sceneType: targetScene,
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
          ? 'Ảnh gốc đã cân bằng tốt — giữ nguyên ảnh gốc.'
          : `Đã tự động cân chỉnh ảnh trong ${Math.round(report.elapsedMs)} ms.`,
        'success'
      );
    } catch (err: any) {
      showToast(`Lỗi tự động cân chỉnh: ${err.message || err}`, 'error');
    } finally {
      setAnalyzingSingle(false);
      setOptProgress(null);
    }
  };

  const handleSelectEditStyle = (nextStyle: AutoDevelopStyle) => {
    setEditStyle(nextStyle);
    if (currentReport && activePhoto && !analyzingSingle && analyzingBatch === null) {
      void runAndApplySinglePhoto(nextStyle, sceneType);
    }
  };

  const handleSelectSceneType = (nextScene: AutoDevelopSceneType) => {
    setSceneType(nextScene);
    if (currentReport && activePhoto && !analyzingSingle && analyzingBatch === null) {
      void runAndApplySinglePhoto(editStyle, nextScene);
    }
  };

  // Reflect live WebSocket batch progress without aggressive HTTP polling
  useEffect(() => {
    if (analyzingBatch === null || !autoDevelopProgress) return;
    const stageVi = STAGE_LABELS_VI[autoDevelopProgress.stage || ''] || autoDevelopProgress.stage || 'Đang xử lý';
    const etaTxt =
      typeof autoDevelopProgress.estimated_remaining_sec === 'number' && autoDevelopProgress.estimated_remaining_sec > 0
        ? ` • còn khoảng ${Math.ceil(autoDevelopProgress.estimated_remaining_sec)} giây`
        : '';
    setOptProgress({
      stage: `${stageVi} (${autoDevelopProgress.completed || 0}/${autoDevelopProgress.total || photos.length}): ${autoDevelopProgress.current_file || ''}${etaTxt}`,
      percent: Math.round(autoDevelopProgress.percent || 0),
    });
  }, [analyzingBatch, autoDevelopProgress, photos.length]);

  const handleAnalyzeBatchAlbum = async (matchReference: boolean) => {
    if (photos.length === 0) return;
    if (
      photos.length > 1 &&
      !window.confirm(
        matchReference
          ? `Khớp ánh sáng và màu sắc của toàn bộ ${photos.length} ảnh theo ảnh hiện tại?`
          : `Tự động cân chỉnh ánh sáng và màu sắc cho toàn bộ ${photos.length} ảnh trong album?`
      )
    ) {
      return;
    }
    setAnalyzingBatch(matchReference ? 'match' : 'auto');
    try {
      const refPath = matchReference && activePhoto ? activePhoto.path : null;
      let startRes: { started: boolean; job_id: string; total: number } | null = null;
      try {
        startRes = await api.startAutoDevelopBatch({
          image_paths: photos.map((p) => p.path),
          mode: editStyle as AutoDevelopMode,
          scene_type: sceneType,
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
              const report = await AutoDevelopEngine.run(api.originalUrl(p.path, 480), editStyle as AutoDevelopMode, {
                imagePath: p.path,
                sceneType,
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
              ? `Đã khớp sáng và màu theo ảnh mẫu cho ${done}/${photos.length} ảnh.`
              : `Đã tự động cân chỉnh cho ${done}/${photos.length} ảnh.`,
            'success'
          );
          return;
        }
        throw startErr;
      }

      const jobId = startRes.job_id;
      // Low-frequency fallback check (1200ms) while WebSocket pushes live per-photo results
      while (true) {
        await new Promise((r) => setTimeout(r, 1200));
        const st = await api.getAutoDevelopJob(jobId);
        if (st.status === 'done' || st.status === 'completed' || st.status === 'cancelled' || st.status === 'failed') {
          if (Array.isArray(st.results)) {
            for (const rep of st.results) {
              const target = photos.find((p) => p.path === rep.image_path || p.id === rep.image_path);
              if (target) applyAutoDevelopReport(target.id, rep, 100);
            }
          }
          showToast(
            st.status === 'cancelled'
              ? `Đã hủy tự động cân chỉnh (${st.completed}/${st.total} ảnh hoàn tất).`
              : matchReference
              ? `Đã khớp sáng và màu cho ${st.completed}/${st.total} ảnh (${st.elapsed_sec}s).`
              : `Hoàn tất tự động cân chỉnh ${st.completed}/${st.total} ảnh (${st.elapsed_sec}s).`,
            st.status === 'cancelled' ? 'warning' : 'success'
          );
          break;
        }
      }
    } catch (err: any) {
      showToast(`Lỗi cân chỉnh hàng loạt: ${err.message || err}`, 'error');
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
      (xmp.camera_profile && xmp.camera_profile !== 'camera_standard') ||
      assumedInputProfile !== 'srgb',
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
  const globalSwatch = gradingHueSatToRgb(xmp.cg_global_hue, Math.max(40, xmp.cg_global_sat)).hex;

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
    <aside data-adjust-panel="true" className="w-[312px] xl:w-[336px] shrink-0 bg-[#161B22] border-l border-[#262E3D] flex flex-col h-full overflow-hidden">
      <input
        id="lut-upload-input"
        name="lut-upload-input"
        ref={lutInputRef}
        type="file"
        accept=".cube,.CUBE"
        onChange={handleImportCubeLUT}
        className="hidden"
      />

      {/* PROGRESSIVE DISCLOSURE 4-TAB SWITCHER: Cơ bản | Nâng cao | Mặt nạ | Tự động */}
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

            {/* 2. CÂN BẰNG TRẮNG */}
            {matchesTool('cân bằng trắng white balance nhiệt độ temp sắc thái tint ấm lạnh') && (
              <section ref={(el) => { sectionRefs.current.wb = el; }}>
                <AccordionHeader
                  id="wb"
                  title="Cân bằng trắng"
                  icon={<Palette className="w-3.5 h-3.5 text-sky-400" />}
                  modified={sectionModified.wb || (xmp.wb_mode && xmp.wb_mode !== 'as_shot')}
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
                              // Map presets to deterministic perceptual shifts for rendered JPEG/PNG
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
            {/* 1. BỘ TRỘN MÀU (ĐIỀU CHỈNH MÀU 8 KÊNH) */}
            {matchesTool('bộ trộn màu điều chỉnh màu hsl sắc độ độ đậm màu độ sáng màu đỏ cam vàng xanh tím hồng') && (
            <section ref={(el) => { sectionRefs.current.hsl = el; }}>
              <AccordionHeader
                id="hsl"
                title="Bộ trộn màu"
                icon={<Palette className="w-3.5 h-3.5 text-[#3B82F6]" />}
                modified={sectionModified.hsl}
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

            {/* 1B. ĐIỂM MÀU (POINT COLOR 3D SELECTIVITY) */}
            {matchesTool('điểm màu point color ống hút chọn màu sắc độ độ đậm độ sáng phạm vi') && (
              <section ref={(el) => { sectionRefs.current.pointColor = el; }}>
                <AccordionHeader
                  id="pointColor"
                  title="Điểm màu"
                  icon={<Pipette className="w-3.5 h-3.5 text-[#06B6D4]" />}
                  badge={(xmp.point_colors || []).length > 0 ? `${(xmp.point_colors || []).length}` : undefined}
                  modified={sectionModified.pointColor}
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
                        {/* Swatch Chips */}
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
                                <div className="space-y-2 pl-2 border-l-2 border-[#262E3D]">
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

            {/* 2. ĐƯỜNG CONG ÁNH SÁNG (POINT + RGB CHANNELS + PARAMETRIC) */}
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
              />
              {openSections.curve && (
                <div className="p-3 space-y-2.5 bg-[#161B22]">
                  {/* Mode Switch: Point Curve vs Parametric Curve */}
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
                      {/* Channel Selector: RGB Composite | Red | Green | Blue */}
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

                      {/* Presets: Linear / Medium Contrast / Strong Contrast */}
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

            {/* 3. PHÂN MÀU 3 VÙNG + TOÀN CỤC (OKLCH THREE-WAY COLOR GRADING) */}
            {matchesTool('phân màu color grading vùng tối vùng sáng trung tính toàn cục hòa trộn cân bằng') && (
            <section ref={(el) => { sectionRefs.current.grading = el; }}>
              <AccordionHeader
                id="grading"
                title="Phân màu"
                icon={<Palette className="w-3.5 h-3.5 text-[#06B6D4]" />}
                modified={sectionModified.grading}
              />
              {openSections.grading && (
                <div className="p-3 space-y-2.5 bg-[#161B22]">
                  {/* Shadows */}
                  <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                    <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                      <span>Vùng tối (Shadows)</span>
                      <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: shadowSwatch }} />
                    </div>
                    <ColorGradientSlider label="Sắc độ vùng tối" tooltip="Chọn tông màu phủ nhẹ lên vùng tối trong không gian cảm nhận OKLCH." value={xmp.split_shadow_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_shadow_hue: v })} onReset={() => updateActiveXMP({ split_shadow_hue: 0 })} />
                    <SliderRow label="Độ đậm vùng tối" tooltip="Điều chỉnh mức độ rõ của màu vùng tối." value={xmp.split_shadow_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_shadow_sat: v })} onReset={() => updateActiveXMP({ split_shadow_sat: 0 })} />
                    <SliderRow label="Độ sáng vùng tối" tooltip="Tinh chỉnh độ sáng cảm nhận của vùng tối." value={xmp.cg_shadow_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_shadow_lum: v })} onReset={() => updateActiveXMP({ cg_shadow_lum: 0 })} />
                  </div>

                  {/* Midtones */}
                  <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                    <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                      <span>Vùng trung tính (Midtones)</span>
                      <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: midtoneSwatch }} />
                    </div>
                    <ColorGradientSlider label="Sắc độ trung tính" tooltip="Chọn tông màu phủ lên vùng sáng vừa (như màu da và chủ thể)." value={xmp.cg_midtone_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ cg_midtone_hue: v })} onReset={() => updateActiveXMP({ cg_midtone_hue: 0 })} />
                    <SliderRow label="Độ đậm trung tính" tooltip="Điều chỉnh mức độ rõ của màu vùng trung tính." value={xmp.cg_midtone_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ cg_midtone_sat: v })} onReset={() => updateActiveXMP({ cg_midtone_sat: 0 })} />
                    <SliderRow label="Độ sáng trung tính" tooltip="Tinh chỉnh độ sáng vùng trung tính." value={xmp.cg_midtone_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_midtone_lum: v })} onReset={() => updateActiveXMP({ cg_midtone_lum: 0 })} />
                  </div>

                  {/* Highlights */}
                  <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                    <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                      <span>Vùng sáng (Highlights)</span>
                      <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: highlightSwatch }} />
                    </div>
                    <ColorGradientSlider label="Sắc độ vùng sáng" tooltip="Chọn tông màu phủ nhẹ lên vùng sáng." value={xmp.split_highlight_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ split_highlight_hue: v })} onReset={() => updateActiveXMP({ split_highlight_hue: 0 })} />
                    <SliderRow label="Độ đậm vùng sáng" tooltip="Điều chỉnh mức độ rõ của màu vùng sáng." value={xmp.split_highlight_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ split_highlight_sat: v })} onReset={() => updateActiveXMP({ split_highlight_sat: 0 })} />
                    <SliderRow label="Độ sáng vùng sáng" tooltip="Tinh chỉnh độ sáng vùng sáng cao." value={xmp.cg_highlight_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_highlight_lum: v })} onReset={() => updateActiveXMP({ cg_highlight_lum: 0 })} />
                  </div>

                  {/* Global */}
                  <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                    <div className="flex items-center justify-between text-[10.5px] font-bold text-[#9CA3AF] uppercase">
                      <span>Toàn ảnh (Global)</span>
                      <span className="w-4 h-4 rounded-full border border-white/15" style={{ backgroundColor: globalSwatch }} />
                    </div>
                    <ColorGradientSlider label="Sắc độ toàn ảnh" tooltip="Phủ nhẹ một tông màu thống nhất lên toàn bộ dải sáng." value={xmp.cg_global_hue} min={0} max={360} suffix="°" gradient={HUE_SPECTRUM_GRADIENT.gradient} showCenterTick={false} onChange={(v) => updateActiveXMP({ cg_global_hue: v })} onReset={() => updateActiveXMP({ cg_global_hue: 0 })} />
                    <SliderRow label="Độ đậm toàn ảnh" value={xmp.cg_global_sat} min={0} max={100} onChange={(v) => updateActiveXMP({ cg_global_sat: v })} onReset={() => updateActiveXMP({ cg_global_sat: 0 })} />
                    <SliderRow label="Độ sáng toàn ảnh" value={xmp.cg_global_lum} min={-100} max={100} onChange={(v) => updateActiveXMP({ cg_global_lum: v })} onReset={() => updateActiveXMP({ cg_global_lum: 0 })} />
                  </div>

                  {/* Blending & Balance */}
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

            {/* 5. BỘ MÀU 3D */}
            {matchesTool('bộ màu 3d lut cube màu phim') && (
            <section ref={(el) => { sectionRefs.current.lut = el; }}>
              <AccordionHeader
                id="lut"
                title="Bộ màu 3D"
                icon={<Box className="w-3.5 h-3.5 text-[#06B6D4]" />}
                badge={activeLutId ? `${lutStrength}%` : undefined}
                modified={sectionModified.lut}
              />
              {openSections.lut && (
                <div className="p-3 space-y-2.5 bg-[#161B22]">
                  <button
                    onClick={() => lutInputRef.current?.click()}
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
              />
              {openSections.calibration && (
                <div className="p-3 space-y-2 bg-[#161B22]">
                  <SliderRow label="Ám màu vùng tối" tooltip="Điều chỉnh sắc xanh lá hoặc hồng tím riêng ở vùng tối nhất của ảnh." value={xmp.shadow_tint} min={-100} max={100} onChange={(v) => updateActiveXMP({ shadow_tint: v })} onReset={() => updateActiveXMP({ shadow_tint: 0 })} />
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

            {/* 7. QUẢN LÝ MÀU SẮC & XEM THỬ MÀU IN (ICC COLOR MANAGEMENT & SOFT PROOFING) */}
            {matchesTool('quản lý màu không gian màu icc srgb adobe rgb display p3 xem thử màu in soft proofing vượt dải màu') && (
              <section ref={(el) => { sectionRefs.current.colorMgmt = el; }}>
                <AccordionHeader
                  id="colorMgmt"
                  title="Quản lý màu & Xem thử"
                  icon={<Monitor className="w-3.5 h-3.5 text-[#06B6D4]" />}
                  badge={softProofEnabled ? softProofProfile.toUpperCase() : undefined}
                  modified={sectionModified.colorMgmt}
                />
                {openSections.colorMgmt && (
                  <div className="p-3 space-y-2.5 bg-[#161B22] text-[11px]">
                    {/* Current Photo Source Profile & Working Space Info Card */}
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

                    {/* Assumed Input Profile for Untagged Standard Images */}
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

                    {/* Soft Proofing Controls */}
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
                        <div className="space-y-2 pl-2 border-l-2 border-[#06B6D4]/50">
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
      ) : mainTab === 'masks' ? (
        /* ================= TAB 3: MẶT NẠ (LOCAL MASKING) ================= */
        <MaskPanel disabled={disabled} />
      ) : (
        /* ================= TAB 4: TỰ ĐỘNG (CÂN CHỈNH ẢNH, NHẬN DIỆN KHUÔN MẶT, LÀM ĐẸP, PHỤC HỒI, KHỬ NHIỄU) ================= */
        <div
          ref={scrollAreaRef}
          className={`mg-panel-fade flex-1 overflow-y-auto p-3 space-y-3.5 ${
            disabled ? 'opacity-45 pointer-events-none' : ''
          }`}
        >
          {/* 1. Cân chỉnh ảnh tự động */}
          <section className="p-3 rounded-xl bg-[#11222B] border border-[#06B6D4]/30 space-y-2.5 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
                  <WandSparkles className="w-3.5 h-3.5 text-[#06B6D4] shrink-0" />
                  Tự động cân chỉnh ảnh
                </div>
                <p className="text-[10.5px] text-[#9CA3AF] leading-snug">
                  Phân tích ảnh, cân chỉnh ánh sáng, cân bằng màu sắc và giữ màu da tự nhiên.
                </p>
              </div>
              {currentReport && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                    currentReport.preservedOriginal
                      ? 'bg-[#1E2530] text-[#D1D5DB] border border-[#364152]'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {currentReport.preservedOriginal ? 'Giữ ảnh gốc' : 'Đã cân chỉnh'}
                </span>
              )}
            </div>

            {/* Mức xử lý: Nhanh / Cân bằng / Chuyên sâu */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-[#9CA3AF]">Mức xử lý</div>
              <div className="grid grid-cols-3 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] text-[10.5px] font-bold">
                {(
                  [
                    ['quick', 'Nhanh', 'Phân tích và cân chỉnh tức thì cho xem nhanh hoặc album lớn'],
                    ['balanced', 'Cân bằng', 'Kết hợp đánh giá chất lượng và cân chỉnh ánh sáng, màu da hài hòa'],
                    ['deep', 'Chuyên sâu', 'Thử nhiều phương án và tinh chỉnh nhiều bước để đạt chất lượng cao nhất'],
                  ] as Array<[AutoDevelopQualityMode, string, string]>
                ).map(([qm, qLabel, qTip]) => (
                  <button
                    key={qm}
                    disabled={analyzingSingle || analyzingBatch !== null}
                    onClick={() => setDeepSettings((s) => ({ ...s, qualityMode: qm }))}
                    title={qTip}
                    className={`mg-btn py-1 rounded-md whitespace-nowrap ${
                      deepSettings.qualityMode === qm
                        ? 'bg-[#06B6D4] text-[#04232B] shadow-sm'
                        : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                    }`}
                  >
                    {qLabel}
                  </button>
                ))}
              </div>
            </div>

            {/* Phong cách chỉnh */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-[#9CA3AF]">Phong cách chỉnh</div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ['natural', 'Tự nhiên', 'Cân chỉnh hài hòa, giữ đúng màu thực tế của bức ảnh'],
                    ['bright_clear', 'Sáng rõ', 'Tăng độ trong trẻo, sáng khuôn mặt và rõ chi tiết'],
                    ['warm', 'Ấm áp', 'Giữ và nhấn nhẹ sắc ấm dịu mắt cho ảnh trong nhà hoặc nắng chiều'],
                    ['cinematic', 'Điện ảnh', 'Tăng chiều sâu tương phản và phân màu nhẹ theo phong cách phim'],
                    ['preserve_original', 'Giữ màu gốc', 'Chỉ cân ánh sáng nhẹ nhàng, giữ nguyên màu sắc và không khí gốc'],
                  ] as Array<[AutoDevelopStyle, string, string]>
                ).map(([sKey, sLabel, sTip]) => (
                  <button
                    key={sKey}
                    disabled={analyzingSingle || analyzingBatch !== null}
                    onClick={() => handleSelectEditStyle(sKey)}
                    title={sTip}
                    className={`py-1 px-1.5 rounded-md text-[10.5px] font-semibold transition-all border ${
                      editStyle === sKey
                        ? 'bg-[#06B6D4] text-[#04232B] border-[#06B6D4] shadow-sm'
                        : 'bg-[#0D1117] text-[#D1D5DB] border-[#262E3D] hover:bg-[#1E2530]'
                    }`}
                  >
                    {sLabel}
                  </button>
                ))}
              </div>
            </div>

            {/* Loại bối cảnh */}
            <div className="space-y-1">
              <label htmlFor="ai-scene-type-select" className="text-[10px] font-semibold text-[#9CA3AF] block">
                Loại bối cảnh
              </label>
              <select
                id="ai-scene-type-select"
                name="ai-scene-type-select"
                disabled={analyzingSingle || analyzingBatch !== null}
                value={sceneType}
                onChange={(e) => handleSelectSceneType(e.target.value as AutoDevelopSceneType)}
                className="w-full px-2 py-1.5 rounded-lg bg-[#0D1117] border border-[#262E3D] text-[11px] font-medium text-[#F3F4F6] focus:outline-none focus:border-[#06B6D4]"
                title="Để Tự động để hệ thống tự nhận diện, hoặc chọn đúng loại ảnh để cân chỉnh sát ý đồ chụp hơn"
              >
                <option value="auto">Tự động nhận diện bối cảnh</option>
                <option value="portrait">Chân dung</option>
                <option value="group_portrait">Chân dung nhóm</option>
                <option value="event">Sự kiện / Tiệc trong nhà</option>
                <option value="landscape">Phong cảnh</option>
                <option value="architecture">Kiến trúc</option>
                <option value="street">Đường phố</option>
                <option value="low_light">Thiếu sáng / Ban đêm</option>
              </select>
            </div>

            {/* Primary 1-Click Run & Live Apply Button + Remove AI Layer */}
            <div className="flex gap-1.5 pt-0.5">
              <button
                disabled={disabled || analyzingSingle || analyzingBatch !== null}
                onClick={() => runAndApplySinglePhoto(editStyle, sceneType)}
                className="mg-btn flex-1 py-2 px-3 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#04232B] text-[11.5px] font-bold flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-45"
                title="Tự động phân tích ảnh, cân chỉnh ánh sáng, cân bằng màu sắc và giữ màu da tự nhiên"
              >
                {analyzingSingle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <WandSparkles className="w-3.5 h-3.5" />
                )}
                {currentReport ? 'Cân chỉnh lại ảnh này' : 'Tự động cân chỉnh ảnh này'}
              </button>
              {currentReport && activePhotoId && (
                <button
                  onClick={() => removeAiAutoDevelop(activePhotoId)}
                  className="px-2.5 py-2 rounded-lg bg-[#0D1117] hover:bg-red-500/15 border border-[#262E3D] hover:border-red-500/40 text-[#9CA3AF] hover:text-red-300 text-[11px] font-semibold transition-colors"
                  title="Gỡ lớp cân chỉnh tự động, trả ảnh về trạng thái trước đó"
                >
                  Gỡ
                </button>
              )}
            </div>

            {/* Live AI Intensity Slider */}
            {currentReport && activePhotoId && !currentReport.preservedOriginal && (
              <div className="p-2 rounded-lg bg-[#0D1117] border border-[#262E3D]">
                <SliderRow
                  label="Mức độ áp dụng"
                  tooltip="Điều chỉnh độ mạnh nhẹ của kết quả tự động cân chỉnh. Kéo giảm để giữ lại nhiều nét gốc hơn."
                  value={currentAiIntensity}
                  defaultValue={100}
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
                <div className="flex items-center justify-between text-[10px] text-[#22D3EE] font-medium gap-1.5">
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
                    className="h-full bg-[#06B6D4] transition-all duration-150"
                    style={{ width: `${optProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {/* Plain-Vietnamese AI Result Explanation */}
            {currentReport && (
              <div className="p-2.5 rounded-lg bg-[#0D1117] border border-[#262E3D] space-y-2 text-[10.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#F3F4F6]">
                    {currentReport.analysis.genreLabelVi}
                  </span>
                  <span className="text-[10px] text-[#9CA3AF] tabular-nums shrink-0">
                    {Math.round(currentReport.elapsedMs)} ms
                  </span>
                </div>

                {currentReport.analysis.sceneConfidence === 'low' && currentReport.analysis.sceneConfidenceNoteVi && (
                  <div className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1">
                    {currentReport.analysis.sceneConfidenceNoteVi}
                  </div>
                )}

                <p className="text-[#D1D5DB] leading-relaxed">
                  {currentReport.explanation?.reasonVi || currentReport.analysis.summaryVi}
                </p>

                {/* What was changed */}
                {currentReport.explanation?.changesVi && currentReport.explanation.changesVi.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[#262E3D]">
                    <div className="text-[10px] font-semibold text-[#9CA3AF]">Đã thay đổi:</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[#E5E7EB]">
                      {currentReport.explanation.changesVi.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Affected areas */}
                {currentReport.explanation?.affectedAreasVi && currentReport.explanation.affectedAreasVi.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {currentReport.explanation.affectedAreasVi.map((area, i) => (
                      <span
                        key={i}
                        className="px-1.5 py-0.5 rounded bg-[#06B6D4]/15 border border-[#06B6D4]/30 text-[#22D3EE] text-[10px] font-medium"
                      >
                        {area}
                      </span>
                    ))}
                  </div>
                )}

                {/* Preserved original / Fallback warnings */}
                {currentReport.preservedOriginal && (
                  <div className="text-[10px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded px-2 py-1">
                    Ảnh gốc đã cân bằng tốt hoặc không cần can thiệp thêm — giữ nguyên ảnh gốc.
                  </div>
                )}

                {((currentReport.fallbackWarnings && currentReport.fallbackWarnings.length > 0) ||
                  (currentReport.explanation?.fallbackNotesVi && currentReport.explanation.fallbackNotesVi.length > 0)) && (
                  <div className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1 space-y-0.5">
                    {(currentReport.explanation?.fallbackNotesVi || currentReport.fallbackWarnings || []).map((w, idx) => (
                      <div key={idx}>{w}</div>
                    ))}
                  </div>
                )}

                {currentReport.recommendedEnhancements.restormerDenoise && (
                  <div className="text-[10px] text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded px-2 py-1">
                    Gợi ý: Ảnh có nhiễu hạt rõ — bạn có thể kéo thêm thanh <b>Khử nhiễu</b> bên dưới.
                  </div>
                )}
              </div>
            )}

            {/* Batch Album Auto-Develop */}
            <div className="pt-1.5 border-t border-[#262E3D] space-y-1.5">
              <button
                disabled={photos.length === 0 || analyzingBatch !== null}
                onClick={() => handleAnalyzeBatchAlbum(false)}
                className="w-full py-1.5 px-2.5 rounded-lg bg-[#0D1117] hover:bg-[#06B6D4]/15 border border-[#06B6D4]/35 text-[#22D3EE] text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
                title="Tự động phân tích và cân chỉnh ánh sáng, màu sắc cho từng ảnh trong album"
              >
                {analyzingBatch === 'auto' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <WandSparkles className="w-3.5 h-3.5 text-[#06B6D4]" />
                )}
                Tự động cân chỉnh toàn bộ album ({photos.length} ảnh)
              </button>

              <button
                disabled={photos.length <= 1 || !activePhoto || analyzingBatch !== null}
                onClick={() => handleAnalyzeBatchAlbum(true)}
                className="w-full py-1.5 px-2.5 rounded-lg bg-[#0D1117] hover:bg-[#3B82F6]/15 border border-[#3B82F6]/35 text-[#93C5FD] text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
                title="Dùng ánh sáng và cân bằng màu của ảnh hiện tại làm chuẩn để đồng bộ cho toàn bộ album"
              >
                {analyzingBatch === 'match' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Palette className="w-3.5 h-3.5 text-[#3B82F6]" />
                )}
                Khớp sáng và màu album theo ảnh này
              </button>
            </div>

            {/* Collapsible Advanced AI Diagnostics & Tuning (Technical details hidden by default) */}
            <div className="pt-1 border-t border-[#262E3D]">
              <button
                type="button"
                aria-expanded={showAiDiagnostics}
                onClick={() => setShowAiDiagnostics((v) => !v)}
                className="w-full flex items-center justify-between text-[10.5px] font-semibold text-[#9CA3AF] hover:text-[#F3F4F6] py-0.5"
              >
                <span className="flex items-center gap-1.5">
                  <Activity className="w-3 h-3 text-[#06B6D4]" />
                  Chẩn đoán &amp; tùy chỉnh nâng cao
                </span>
                {showAiDiagnostics ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>

              {showAiDiagnostics && (
                <div className="mt-2 p-2.5 rounded-lg bg-[#0D1117] border border-[#262E3D] space-y-2 text-[10px]">
                  {deepSettings.qualityMode === 'deep' && (
                    <div className="space-y-1.5 pb-2 border-b border-[#262E3D]">
                      <div className="font-semibold text-[#D1D5DB]">Tùy chỉnh chế độ Chuyên sâu</div>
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
                      <button
                        type="button"
                        onClick={() => setShowDeepAdvanced((v) => !v)}
                        className="text-[10px] text-[#06B6D4] hover:underline font-medium"
                      >
                        {showDeepAdvanced ? 'Ẩn tham số tối ưu' : 'Hiện tham số tối ưu'}
                      </button>
                      {showDeepAdvanced && (
                        <div className="space-y-1.5 pt-1">
                          <SliderRow
                            label="Số phương án thử nghiệm"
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
                            label="Giới hạn thời gian"
                            value={deepSettings.maxInferenceTime}
                            min={5}
                            max={60}
                            suffix="s"
                            onChange={(v) => setDeepSettings((s) => ({ ...s, maxInferenceTime: v }))}
                            onReset={() => setDeepSettings((s) => ({ ...s, maxInferenceTime: 25 }))}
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
                              className="rounded accent-[#06B6D4]"
                            />
                            Bật đánh giá bằng mô hình AI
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
                              className="rounded accent-[#06B6D4]"
                            />
                            Dừng sớm khi kết quả đã hội tụ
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
                              className="rounded accent-[#06B6D4]"
                            />
                            Giữ ảnh gốc nếu kết quả không tốt hơn
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {currentReport ? (
                    <div className="space-y-1.5 text-[#9CA3AF]">
                      <div className="font-semibold text-[#D1D5DB]">Thông tin chẩn đoán lần chạy gần nhất</div>
                      <div>
                        Chế độ: <b className="text-[#F3F4F6]">{currentReport.qualityMode || 'balanced'}</b> ·{' '}
                        {currentReport.candidatesTested} phương án · {currentReport.refinementRounds ?? 0} vòng ·{' '}
                        {currentReport.inferenceCount ?? 0} lượt suy luận
                      </div>
                      <div>
                        Trạng thái xử lý: <span className="text-[#D1D5DB]">{currentReport.modelAvailability.activeRuntimeLabel}</span>
                      </div>
                      {currentReport.providersUsed && Object.keys(currentReport.providersUsed).length > 0 && (
                        <div className="space-y-0.5">
                          <div className="text-[#D1D5DB] font-medium">Mô hình &amp; nhà cung cấp thực tế:</div>
                          {Object.entries(currentReport.providersUsed).map(([modelName, prov]) => (
                            <div key={modelName} className="flex items-center justify-between gap-2 font-mono text-[9.5px]">
                              <span className="truncate">{modelName}</span>
                              <span className={prov.includes('CPU') ? 'text-amber-300' : 'text-emerald-400'}>
                                {prov}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {currentReport.stageTimingsMs && (
                        <div className="text-[9.5px]">
                          Thời gian các bước: Phân tích {currentReport.stageTimingsMs.understanding_ms ?? 0}ms · Đánh giá {currentReport.stageTimingsMs.perceptual_evaluation_ms ?? 0}ms · Tinh chỉnh {currentReport.stageTimingsMs.refinement_ms ?? 0}ms
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[#9CA3AF]">
                      Chạy <b>Tự động cân chỉnh ảnh này</b> để xem mô hình AI thực tế, nhà cung cấp thực thi và thời gian từng bước.
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* 2. Nhận diện khuôn mặt */}
          <section className="p-3 rounded-xl bg-[#162120] border border-emerald-500/25 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <ScanFace className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  Nhận diện khuôn mặt &amp; Giữ nét gốc
                </div>
                <p className="text-[10.5px] text-[#9CA3AF] leading-snug">
                  Giữ nguyên đường nét mắt, mũi, miệng và các đặc điểm tự nhiên trên gương mặt.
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
                title="Giữ nguyên cấu trúc khuôn mặt gốc khi làm đẹp hoặc phục hồi chi tiết"
              />
            </div>

            <div className="pt-2 border-t border-emerald-500/20 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-emerald-300 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-emerald-400" />
                  Khuôn mặt đã chọn ({detectedFaces.filter((f) => f.selected !== false).length}/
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
                    Chọn tất cả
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
                        title="Bấm: Bật hoặc tắt khuôn mặt này • Nhấp đúp: Chỉ chỉnh riêng khuôn mặt này"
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
                  title="Kéo chuột khoanh thêm khuôn mặt nếu nhận diện tự động chưa thấy"
                >
                  <PlusSquare className="w-3.5 h-3.5" />
                  {manualFaceMode ? 'Xong khoanh mặt' : 'Khoanh mặt thủ công'}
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

              {/* Advanced face detector controls tucked behind progressive disclosure */}
              <button
                type="button"
                aria-expanded={showFaceAdvanced}
                onClick={() => setShowFaceAdvanced((v) => !v)}
                className="w-full flex items-center justify-between text-[10px] font-medium text-[#9CA3AF] hover:text-[#F3F4F6] pt-1"
              >
                <span>Tùy chỉnh nhận diện nâng cao</span>
                {showFaceAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              </button>

              {showFaceAdvanced && (
                <div className="space-y-2 pt-1">
                  <select
                    id="face-detector-select"
                    name="face-detector-select"
                    value={edit.beauty.detector_mode || 'ensemble_sota'}
                    onChange={(e) => {
                      setShowFaceBoxes(true);
                      updateActiveBeauty({ detector_mode: e.target.value as FaceDetectorMode });
                    }}
                    className="w-full px-2 py-1.5 rounded-lg bg-[#0D1117] border border-[#262E3D] text-[11px] font-medium text-[#F3F4F6]"
                  >
                    <option value="ensemble_sota">Chính xác cao (kết hợp hai bộ nhận diện)</option>
                    <option value="retinaface_hd">Ảnh tập thể đông người (quét độ phân giải cao)</option>
                    <option value="retinaface_10g">Góc nghiêng / chân dung chuẩn</option>
                    <option value="yoloface_8n">Chế độ nhanh</option>
                  </select>

                  <SliderRow
                    label="Độ nhạy nhận diện khuôn mặt"
                    tooltip="Giảm xuống nếu hệ thống bỏ sót khuôn mặt ở xa; tăng lên nếu nhận nhầm nền phía sau."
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
                </div>
              )}
            </div>
          </section>

          {/* 3. Làm đẹp chân dung */}
          <section className="space-y-2.5 bg-[#1E2530]/60 p-3 rounded-xl border border-[#262E3D]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-rose-400" />
                Làm đẹp chân dung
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

            <SliderRow label="Làm mịn da giữ chi tiết" tooltip="Làm đều bề mặt da nhưng vẫn giữ lỗ chân lông và nét tự nhiên. Dùng mức 30–55 cho ảnh chân dung." value={edit.beauty.skin_smooth} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, skin_smooth: v })} onReset={() => updateActiveBeauty({ skin_smooth: 0 })} />
            <SliderRow label="Làm sáng da tự nhiên" tooltip="Nâng nhẹ độ sáng và sắc hồng cho vùng da mặt. Dùng khi da hơi sạm hoặc thiếu ánh sáng." value={edit.beauty.skin_brighten} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, skin_brighten: v })} onReset={() => updateActiveBeauty({ skin_brighten: 0 })} />
            <SliderRow label="Xóa mụn &amp; khuyết điểm" tooltip="Làm mờ các nốt mụn nhỏ và vết thâm trên da mặt mà không làm mờ mắt hoặc tóc." value={edit.beauty.blemish_remove} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, blemish_remove: v })} onReset={() => updateActiveBeauty({ blemish_remove: 0 })} />
            <SliderRow label="Giảm quầng thâm mắt" tooltip="Làm sáng nhẹ vùng dưới mắt giúp gương mặt tươi tỉnh hơn." value={edit.beauty.dark_circle_remove} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, dark_circle_remove: v })} onReset={() => updateActiveBeauty({ dark_circle_remove: 0 })} />
            <SliderRow label="Sáng mắt &amp; trắng răng" tooltip="Tăng độ trong cho mắt và khử nhẹ sắc vàng trên răng." value={edit.beauty.eye_teeth_brighten} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, eye_teeth_brighten: v })} onReset={() => updateActiveBeauty({ eye_teeth_brighten: 0 })} />
            <SliderRow label="Sắc môi tự nhiên" tooltip="Thêm sắc hồng nhẹ cho môi để gương mặt có sức sống hơn." value={edit.beauty.lip_tint} min={0} max={100} onChange={(v) => updateActiveBeauty({ enabled: true, lip_tint: v })} onReset={() => updateActiveBeauty({ lip_tint: 0 })} />
          </section>

          {/* 4. Phục hồi khuôn mặt & Khử nhiễu */}
          <section className="space-y-2.5 bg-[#1E2530]/60 p-3 rounded-xl border border-[#262E3D]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#F3F4F6] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#06B6D4]" />
                Phục hồi khuôn mặt &amp; Khử nhiễu
              </h3>
              <button
                onClick={() => setSettingsModalOpen(true)}
                className="text-[10.5px] text-[#60A5FA] hover:underline flex items-center gap-0.5 font-medium"
                title="Mở phần quản lý mô hình AI trong Cài đặt"
              >
                <Settings2 className="w-3 h-3" />
                Mô hình AI
              </button>
            </div>

            <SliderRow label="Phục hồi khuôn mặt" tooltip="Làm rõ lại chi tiết khuôn mặt bị mờ nhẹ hoặc thiếu nét. Kéo vừa phải (30–60%) để giữ vẻ tự nhiên." value={edit.enhance.face_restore} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ face_restore: v })} onReset={() => updateActiveEnhance({ face_restore: 0 })} />

            {activeRestore?.id === 'codeformer' && (
              <SliderRow label="Mức giữ nét mặt gốc" tooltip="Giá trị càng cao thì khuôn mặt càng bám sát ảnh gốc, ít can thiệp lại chi tiết." value={edit.enhance.face_restore_fidelity} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ face_restore_fidelity: v })} onReset={() => updateActiveEnhance({ face_restore_fidelity: 65 })} />
            )}

            <SliderRow label="Khử nhiễu" tooltip="Làm sạch hạt nhiễu khi chụp thiếu sáng hoặc ISO cao mà vẫn giữ lại chi tiết chính." value={edit.enhance.denoise} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ denoise: v })} onReset={() => updateActiveEnhance({ denoise: 0 })} />
            <SliderRow label="Tăng độ nét thông minh" tooltip="Làm rõ chi tiết tổng thể sau khi khử nhiễu mà không tạo viền gắt." value={edit.enhance.sharpen} min={0} max={100} suffix="%" onChange={(v) => updateActiveEnhance({ sharpen: v })} onReset={() => updateActiveEnhance({ sharpen: 0 })} />

            {showAiDiagnostics && (parsingInstalled.length > 0 || restoreInstalled.length > 0 || denoiseInstalled.length > 0) && (
              <div className="pt-2 border-t border-[#262E3D] space-y-1.5">
                <div className="text-[10px] font-semibold text-[#9CA3AF]">Chọn mô hình nâng cao</div>
                {parsingInstalled.length > 0 && (
                  <select
                    id="face-parsing-model-select"
                    name="face-parsing-model-select"
                    value={activeParsing?.id || ''}
                    onChange={(e) => handleQuickSwitchModel('face_parsing', e.target.value)}
                    className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px]"
                  >
                    {parsingInstalled.map((m) => (
                      <option key={m.id} value={m.id}>
                        Tách da: {m.name}
                      </option>
                    ))}
                  </select>
                )}
                {restoreInstalled.length > 0 && (
                  <select
                    id="face-restore-model-select"
                    name="face-restore-model-select"
                    value={activeRestore?.id || ''}
                    onChange={(e) => handleQuickSwitchModel('face_restore', e.target.value)}
                    className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px]"
                  >
                    {restoreInstalled.map((m) => (
                      <option key={m.id} value={m.id}>
                        Phục hồi mặt: {m.name}
                      </option>
                    ))}
                  </select>
                )}
                {denoiseInstalled.length > 0 && (
                  <select
                    id="ai-denoise-model-select"
                    name="ai-denoise-model-select"
                    value={activeDenoise?.id || ''}
                    onChange={(e) => handleQuickSwitchModel('ai_denoise', e.target.value)}
                    className="w-full px-2 py-1 rounded-md bg-[#0D1117] border border-[#262E3D] text-[#E5E7EB] text-[10.5px]"
                  >
                    {denoiseInstalled.map((m) => (
                      <option key={m.id} value={m.id}>
                        Khử nhiễu: {m.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Footer Sync Button */}
      <div className="p-2.5 border-t border-[#262E3D] bg-[#0D1117]/70">
        <button
          disabled={disabled || photos.length <= 1}
          onClick={() => {
            if (window.confirm(`Áp dụng toàn bộ thông số chỉnh sửa của ảnh hiện tại cho tất cả ${photos.length} ảnh trong album?`)) {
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

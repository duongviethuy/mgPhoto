import { HSLChannel, XMPParams } from '../types';

export type AutoDevelopMode =
  | 'auto'
  | 'natural'
  | 'bright_clear'
  | 'warm'
  | 'portrait'
  | 'landscape'
  | 'cinematic'
  | 'preserve_original'
  | 'custom';

export type AutoDevelopStyle =
  | 'natural'
  | 'bright_clear'
  | 'warm'
  | 'cinematic'
  | 'preserve_original';

export type AutoDevelopSceneType =
  | 'auto'
  | 'portrait'
  | 'group_portrait'
  | 'event'
  | 'landscape'
  | 'architecture'
  | 'street'
  | 'low_light';

export type AutoDevelopQualityMode = 'quick' | 'balanced' | 'deep';

export type DeepAIPresetId =
  | 'general_best'
  | 'portrait_quality'
  | 'landscape_quality'
  | 'low_light_recovery';

export interface DeepAISettings {
  qualityMode: AutoDevelopQualityMode;
  deepPreset: DeepAIPresetId;
  maxCandidates: number; // 1..16
  refinementRounds: number; // 0..4
  maxInferenceTime: number; // seconds
  earlyStopping: boolean;
  neuralScoring: boolean;
  preserveOriginalIfWorse: boolean;
  maxConcurrentDeep: number; // 1..4
}

export const DEFAULT_DEEP_AI_SETTINGS: DeepAISettings = {
  qualityMode: 'balanced',
  deepPreset: 'general_best',
  maxCandidates: 10,
  refinementRounds: 2,
  maxInferenceTime: 25,
  earlyStopping: true,
  neuralScoring: true,
  preserveOriginalIfWorse: true,
  maxConcurrentDeep: 1,
};

export const DEEP_AI_PRESET_META: Record<
  DeepAIPresetId,
  { label: string; description: string }
> = {
  general_best: {
    label: 'Cân bằng toàn diện',
    description:
      'Cân bằng ánh sáng, màu sắc tự nhiên, độ tương phản và bảo toàn chi tiết cho đa số thể loại ảnh.',
  },
  portrait_quality: {
    label: 'Ưu tiên chân dung',
    description:
      'Tập trung giữ màu da tự nhiên, sáng rõ khuôn mặt và tránh làm gắt chi tiết trên da.',
  },
  landscape_quality: {
    label: 'Ưu tiên phong cảnh',
    description:
      'Tăng chiều sâu ánh sáng, độ trong và tách biệt màu trời, cây xanh, kiến trúc.',
  },
  low_light_recovery: {
    label: 'Cứu sáng thiếu sáng',
    description:
      'Kéo sáng vùng tối có kiểm soát và hạn chế làm lộ nhiễu hạt khi chụp ban đêm hoặc trong nhà.',
  },
};

export type PhotoGenre =
  | 'portrait'
  | 'group_portrait'
  | 'backlit_portrait'
  | 'portrait_landscape'
  | 'landscape'
  | 'architecture'
  | 'street'
  | 'low_light'
  | 'night'
  | 'stage'
  | 'church_interior'
  | 'indoor_event'
  | 'general';

export interface ScoringWeights {
  technical: number; // Default 0.30
  aesthetic: number; // Default 0.25
  naturalColor: number; // Default 0.20
  exposureBalance: number; // Default 0.15
  detailPreservation: number; // Default 0.10
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  technical: 0.30,
  aesthetic: 0.25,
  naturalColor: 0.20,
  exposureBalance: 0.15,
  detailPreservation: 0.10,
};

export interface CustomAutoDevelopPrefs {
  strength: number; // 0.3 .. 1.5
  warmthBias: number; // -25 .. +25
  contrastBias: number; // -25 .. +25
  vibranceBias: number; // -25 .. +25
}

export const DEFAULT_CUSTOM_PREFS: CustomAutoDevelopPrefs = {
  strength: 1.0,
  warmthBias: 0,
  contrastBias: 0,
  vibranceBias: 0,
};

export interface SceneMetrics {
  width: number;
  height: number;
  p2: number;
  p15: number;
  p50: number;
  p85: number;
  p98: number;
  meanLum: number;
  contrastRMS: number;
  dynamicRange: number;
  highlightClipPct: number;
  shadowCrushPct: number;
  labACast: number;
  labBCast: number;
  meanSaturation: number;
  hazeScore: number;
  sharpnessScore: number;
  noiseScore: number;
  skinPixelRatio: number;
  skinMeanLum: number | null;
  skinLabL?: number | null;
  skinLabA?: number | null;
  skinLabB?: number | null;
  skinHueDeg: number | null;
  warmWoodBgRatio?: number;
  skyPixelRatio: number;
  vegetationPixelRatio: number;
}

export interface SceneAnalysis {
  genre: PhotoGenre;
  genreLabelVi: string;
  sceneConfidence?: 'high' | 'medium' | 'low';
  sceneConfidenceNoteVi?: string;
  lightingLabelVi: string;
  summaryVi: string;
  tags: string[];
  issues: string[];
  faceCount: number;
  metrics: SceneMetrics;
}

export interface AutoDevelopParams {
  // Light
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  // Parametric S-Curve
  parametric_shadows?: number;
  parametric_darks?: number;
  parametric_lights?: number;
  parametric_highlights?: number;
  // Color
  temp: number;
  tint: number;
  vibrance: number;
  saturation: number;
  // Color Mixer (HSL)
  hsl_hue: Record<HSLChannel, number>;
  hsl_sat: Record<HSLChannel, number>;
  hsl_lum: Record<HSLChannel, number>;
  // Effects
  texture: number;
  clarity: number;
  dehaze: number;
  vignette_amount: number;
  grain: number;
  // Detail
  sharpness: number;
  sharpen_radius: number;
  sharpen_edge_masking: number;
  luminance_smoothing: number;
  color_noise_reduction: number;
  // Color Grading
  split_shadow_hue: number;
  split_shadow_sat: number;
  split_highlight_hue: number;
  split_highlight_sat: number;
  split_balance: number;
  // Camera Calibration
  cal_red_hue?: number;
  cal_red_sat?: number;
  cal_green_hue?: number;
  cal_green_sat?: number;
  cal_blue_hue?: number;
  cal_blue_sat?: number;
}

export interface QualityBreakdown {
  technical: number;
  aesthetic: number;
  naturalColor: number;
  exposureBalance: number;
  detailPreservation: number;
  total: number;
  evaluatorBackend: 'onnx-cpu' | 'onnx-webgpu' | 'onnx-wasm' | 'perceptual-cv';
  musiqScore: number | null;
  qAlignScore: number | null;
}

export interface ModelAvailability {
  webgpuSupported: boolean;
  wasmSupported: boolean;
  webgl2Supported: boolean;
  musiqLoaded: boolean;
  qAlignLoaded: boolean;
  retinexformerLoaded: boolean;
  restormerLoaded: boolean;
  bisenetLoaded?: boolean;
  activeRuntimeLabel: string;
}

export interface OptimizationCandidate {
  label: string;
  params: AutoDevelopParams;
  score: QualityBreakdown;
  rejectedReason?: string;
}

export interface ModelDiagnosticItem {
  filename: string;
  role: string;
  installed: boolean;
  session_initialized: boolean;
  warmed_up: boolean;
  used_in_task: boolean;
  actual_provider: string;
  cpu_fallback: boolean;
  last_error: string | null;
}

export interface AutoDevelopExplanation {
  changesVi: string[];
  reasonVi: string;
  affectedAreasVi: string[];
  preservedOriginal: boolean;
  fallbackNotesVi: string[];
}

export interface AutoDevelopReport {
  image_path?: string;
  mode: AutoDevelopMode;
  sceneType?: AutoDevelopSceneType;
  qualityMode?: AutoDevelopQualityMode;
  deepPreset?: DeepAIPresetId;
  analysis: SceneAnalysis;
  originalScore: QualityBreakdown;
  optimizedScore: QualityBreakdown;
  afterMetrics?: SceneMetrics;
  improvement: number;
  confidence: number;
  appliedParams: AutoDevelopParams;
  winningCandidateLabel?: string;
  preservedOriginal: boolean;
  candidatesTested: number;
  refinementRounds?: number;
  inferenceCount?: number;
  stopReason?: string;
  modelsUsed?: string[];
  providersUsed?: Record<string, string>;
  modelDiagnostics?: ModelDiagnosticItem[];
  explanation?: AutoDevelopExplanation;
  fallbackWarnings?: string[];
  stageTimingsMs?: Record<string, number>;
  elapsedMs: number;
  modelAvailability: ModelAvailability;
  recommendedEnhancements: {
    retinexformerLowLight: boolean;
    restormerDenoise: boolean;
  };
}

export function createNeutralAutoDevelopParams(): AutoDevelopParams {
  const zeroHsl = (): Record<HSLChannel, number> => ({
    Red: 0,
    Orange: 0,
    Yellow: 0,
    Green: 0,
    Aqua: 0,
    Blue: 0,
    Purple: 0,
    Magenta: 0,
  });
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    parametric_shadows: 0,
    parametric_darks: 0,
    parametric_lights: 0,
    parametric_highlights: 0,
    temp: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    hsl_hue: zeroHsl(),
    hsl_sat: zeroHsl(),
    hsl_lum: zeroHsl(),
    texture: 0,
    clarity: 0,
    dehaze: 0,
    vignette_amount: 0,
    grain: 0,
    sharpness: 0,
    sharpen_radius: 1.0,
    sharpen_edge_masking: 0,
    luminance_smoothing: 0,
    color_noise_reduction: 0,
    split_shadow_hue: 0,
    split_shadow_sat: 0,
    split_highlight_hue: 0,
    split_highlight_sat: 0,
    split_balance: 0,
    cal_red_hue: 0,
    cal_red_sat: 0,
    cal_green_hue: 0,
    cal_green_sat: 0,
    cal_blue_hue: 0,
    cal_blue_sat: 0,
  };
}

export function mergeAutoDevelopIntoXMP(
  base: XMPParams,
  params: AutoDevelopParams,
  stackOnPreset = true,
  intensityPct = 100
): XMPParams {
  const k = Math.max(0, Math.min(1.6, intensityPct / 100));
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const add = (a: number, b: number | undefined, lo: number, hi: number) =>
    Math.round(clamp((stackOnPreset ? a : 0) + (b || 0) * k, lo, hi));

  const mergeHsl = (
    baseMap: Record<string, number>,
    deltaMap: Record<HSLChannel, number>
  ): Record<string, number> => {
    const out: Record<string, number> = { ...baseMap };
    (Object.keys(deltaMap) as HSLChannel[]).forEach((ch) => {
      out[ch] = add(baseMap[ch] || 0, deltaMap[ch] || 0, -100, 100);
    });
    return out;
  };

  return {
    ...base,
    exposure: Number(
      clamp((stackOnPreset ? base.exposure : 0) + (params.exposure || 0) * k, -3, 3).toFixed(2)
    ),
    contrast: add(base.contrast, params.contrast, -100, 100),
    highlights: add(base.highlights, params.highlights, -100, 100),
    shadows: add(base.shadows, params.shadows, -100, 100),
    whites: add(base.whites, params.whites, -100, 100),
    blacks: add(base.blacks, params.blacks, -100, 100),
    parametric_shadows: add(base.parametric_shadows, params.parametric_shadows, -100, 100),
    parametric_darks: add(base.parametric_darks, params.parametric_darks, -100, 100),
    parametric_lights: add(base.parametric_lights, params.parametric_lights, -100, 100),
    parametric_highlights: add(base.parametric_highlights, params.parametric_highlights, -100, 100),
    temp: add(base.temp, params.temp, -100, 100),
    tint: add(base.tint, params.tint, -100, 100),
    vibrance: add(base.vibrance, params.vibrance, -100, 100),
    saturation: add(base.saturation, params.saturation, -100, 100),
    texture: add(base.texture, params.texture, -100, 100),
    clarity: add(base.clarity, params.clarity, -100, 100),
    dehaze: add(base.dehaze, params.dehaze, -100, 100),
    vignette_amount: add(base.vignette_amount, params.vignette_amount, -100, 100),
    sharpness: add(base.sharpness, params.sharpness, 0, 150),
    sharpen_radius: params.sharpen_radius || base.sharpen_radius,
    sharpen_edge_masking:
      (params.sharpen_edge_masking || 0) > 0
        ? Math.round(params.sharpen_edge_masking)
        : base.sharpen_edge_masking,
    luminance_smoothing: add(base.luminance_smoothing, params.luminance_smoothing, 0, 100),
    color_noise_reduction: add(base.color_noise_reduction, params.color_noise_reduction, 0, 100),
    hsl_hue: mergeHsl(base.hsl_hue, params.hsl_hue),
    hsl_sat: mergeHsl(base.hsl_sat, params.hsl_sat),
    hsl_lum: mergeHsl(base.hsl_lum, params.hsl_lum),
    split_shadow_hue:
      (params.split_shadow_sat || 0) > 0 ? params.split_shadow_hue : base.split_shadow_hue,
    split_shadow_sat: add(base.split_shadow_sat, params.split_shadow_sat, 0, 100),
    split_highlight_hue:
      (params.split_highlight_sat || 0) > 0 ? params.split_highlight_hue : base.split_highlight_hue,
    split_highlight_sat: add(base.split_highlight_sat, params.split_highlight_sat, 0, 100),
    split_balance:
      (params.split_shadow_sat || 0) > 0 || (params.split_highlight_sat || 0) > 0
        ? params.split_balance
        : base.split_balance,
    cal_red_hue: add(base.cal_red_hue, params.cal_red_hue, -100, 100),
    cal_red_sat: add(base.cal_red_sat, params.cal_red_sat, -100, 100),
    cal_green_hue: add(base.cal_green_hue, params.cal_green_hue, -100, 100),
    cal_green_sat: add(base.cal_green_sat, params.cal_green_sat, -100, 100),
    cal_blue_hue: add(base.cal_blue_hue, params.cal_blue_hue, -100, 100),
    cal_blue_sat: add(base.cal_blue_sat, params.cal_blue_sat, -100, 100),
  };
}

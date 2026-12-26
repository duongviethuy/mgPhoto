export interface PhotoItem {
  id: string;
  name: string;
  path: string;
  ext: string;
  is_raw: boolean;
  size_bytes: number;
  mtime: number;
}

export interface AlbumSummary {
  name: string;
  path: string;
  count: number;
}

export const HSL_CHANNELS = [
  'Red',
  'Orange',
  'Yellow',
  'Green',
  'Aqua',
  'Blue',
  'Purple',
  'Magenta',
] as const;

export type HSLChannel = (typeof HSL_CHANNELS)[number];

export interface XMPParams {
  auto_tone: boolean;
  temp: number;
  tint: number;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  texture: number;
  clarity: number;
  dehaze: number;
  vibrance: number;
  saturation: number;
  parametric_shadows: number;
  parametric_darks: number;
  parametric_lights: number;
  parametric_highlights: number;
  parametric_shadow_split: number;
  parametric_midtone_split: number;
  parametric_highlight_split: number;
  tone_curve_rgb: Array<[number, number]>;
  tone_curve_red: Array<[number, number]>;
  tone_curve_green: Array<[number, number]>;
  tone_curve_blue: Array<[number, number]>;
  hsl_hue: Record<string, number>;
  hsl_sat: Record<string, number>;
  hsl_lum: Record<string, number>;
  split_shadow_hue: number;
  split_shadow_sat: number;
  split_highlight_hue: number;
  split_highlight_sat: number;
  split_balance: number;
  cg_midtone_hue: number;
  cg_midtone_sat: number;
  cg_shadow_lum: number;
  cg_midtone_lum: number;
  cg_highlight_lum: number;
  cg_global_hue: number;
  cg_global_sat: number;
  cg_global_lum: number;
  shadow_tint: number;
  cal_red_hue: number;
  cal_red_sat: number;
  cal_green_hue: number;
  cal_green_sat: number;
  cal_blue_hue: number;
  cal_blue_sat: number;
  sharpness: number;
  sharpen_radius: number;
  sharpen_edge_masking: number;
  luminance_smoothing: number;
  color_noise_reduction: number;
  vignette_amount: number;
  convert_to_grayscale: boolean;
}

export interface PresetSummary {
  id: string;
  name: string;
  group: string;
  path: string;
  auto_tone: boolean;
  grayscale: boolean;
  params?: XMPParams;
}

export interface AdjustState {
  preset_amount: number; // 0..100
  exposure: number; // -3..+3
  contrast: number; // -100..+100
  highlights: number; // -100..+100
  shadows: number; // -100..+100
  temp: number; // -100..+100
  tint: number; // -100..+100
  vibrance: number; // -100..+100
  rotate_deg: number; // -180..+180
  crop_x: number; // 0..1
  crop_y: number; // 0..1
  crop_w: number; // 0..1
  crop_h: number; // 0..1
}

export type FaceDetectorMode =
  | 'ensemble_sota'
  | 'retinaface_hd'
  | 'retinaface_10g'
  | 'yoloface_8n';

export interface BeautyState {
  enabled: boolean;
  preserve_identity: boolean;
  detector_mode: FaceDetectorMode;
  face_confidence: number; // 35..90
  skin_smooth: number; // 0..100
  skin_brighten: number; // 0..100
  blemish_remove: number; // 0..100
  dark_circle_remove: number; // 0..100
  eye_teeth_brighten: number; // 0..100
  lip_tint: number; // 0..100
  manual_faces: FaceBox[];
  excluded_faces: FaceBox[];
  unselected_faces: FaceBox[];
}

export interface EnhanceState {
  denoise: number; // 0..100
  face_restore: number; // 0..100
  face_restore_fidelity: number; // 0..100
  preserve_identity: boolean;
  sharpen: number; // 0..100
}

export interface PhotoEditState {
  preset_id: string | null;
  preset_name: string | null;
  xmp: XMPParams;
  adjust: AdjustState;
  beauty: BeautyState;
  enhance: EnhanceState;
}

export interface ComboPreset {
  id: string;
  name: string;
  preset_id: string | null;
  preset_name: string | null;
  xmp?: XMPParams;
  adjust: AdjustState;
  beauty: BeautyState;
  enhance: EnhanceState;
}

export interface FaceBox {
  x: number;
  y: number;
  w: number;
  h: number;
  confidence?: number;
  is_manual?: boolean;
  selected?: boolean;
}

export interface PhotoAnalysisDeltas {
  exposure: number;
  temp: number;
  tint: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  dehaze: number;
  vibrance: number;
}

export interface PhotoAnalysisResult {
  image_path: string;
  tags: string[];
  face_count: number;
  metrics: {
    brightness_pct: number;
    face_brightness_pct: number | null;
    warmth_cast: number;
    tint_cast: number;
    saturation_pct: number;
  };
  deltas: PhotoAnalysisDeltas;
}

export interface GPUInfo {
  onnxruntime_installed: boolean;
  cuda_available: boolean;
  dml_available?: boolean;
  providers: string[];
  device_label: string;
  loaded_sessions?: Record<string, string>;
  cpu_fallback_count?: number;
}

export type AICategoryId =
  | 'face_parsing'
  | 'face_restore'
  | 'ai_denoise'
  | 'auto_develop_iqa';

export interface AICategoryMeta {
  id: AICategoryId;
  title: string;
  subtitle: string;
}

export interface AIModelItem {
  id: string;
  category: AICategoryId;
  name: string;
  badge: string;
  description: string;
  size_label: string;
  installed: boolean;
  selected: boolean;
  status: 'not_installed' | 'downloading' | 'ready' | 'error';
  progress: number;
  error: string;
}

export interface AICatalogResponse {
  gpu: GPUInfo;
  categories: AICategoryMeta[];
  active_models: Record<string, string>;
  models: AIModelItem[];
}

export interface WatermarkSettings {
  mode: 'none' | 'text' | 'logo';
  text: string;
  font_size_pct: number;
  logo_path: string | null;
  logo_scale_pct: number;
  opacity: number;
  position: string;
  margin_pct: number;
}

export interface ExportProgressEvent {
  type: 'export_progress';
  job_id?: string;
  status: 'queued' | 'running' | 'done' | 'cancelled' | 'failed';
  current: number;
  completed?: number;
  failed?: number;
  total: number;
  current_file?: string;
  stage?: string;
  percent?: number;
  exported_count?: number;
  errors?: string[];
  elapsed_sec?: number;
  output_dir?: string;
}

export interface AutoDevelopProgressEvent {
  type: 'auto_develop_progress';
  job_id: string;
  status: 'queued' | 'running' | 'done' | 'cancelled' | 'failed';
  current: number;
  completed: number;
  failed: number;
  total: number;
  current_file?: string;
  stage?: string;
  percent: number;
  errors?: string[];
  elapsed_sec?: number;
  mode?: string;
  matched_to_reference?: boolean;
  latest_result?: any;
}

export interface ModelProgressEvent {
  type: 'model_progress';
  model_id: string;
  category?: string;
  status: 'downloading' | 'ready' | 'error';
  progress: number;
  file?: string;
  error?: string;
}

export const DEFAULT_ADJUST: AdjustState = {
  preset_amount: 100,
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temp: 0,
  tint: 0,
  vibrance: 0,
  rotate_deg: 0,
  crop_x: 0,
  crop_y: 0,
  crop_w: 1,
  crop_h: 1,
};

export const DEFAULT_BEAUTY: BeautyState = {
  enabled: false,
  preserve_identity: true,
  detector_mode: 'ensemble_sota',
  face_confidence: 60,
  skin_smooth: 0,
  skin_brighten: 0,
  blemish_remove: 0,
  dark_circle_remove: 0,
  eye_teeth_brighten: 0,
  lip_tint: 0,
  manual_faces: [],
  excluded_faces: [],
  unselected_faces: [],
};

export const DEFAULT_ENHANCE: EnhanceState = {
  denoise: 0,
  face_restore: 0,
  face_restore_fidelity: 65,
  preserve_identity: true,
  sharpen: 0,
};

export function createDefaultXMP(): XMPParams {
  const zeroHsl = (): Record<string, number> => ({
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
    auto_tone: false,
    temp: 0,
    tint: 0,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    texture: 0,
    clarity: 0,
    dehaze: 0,
    vibrance: 0,
    saturation: 0,
    parametric_shadows: 0,
    parametric_darks: 0,
    parametric_lights: 0,
    parametric_highlights: 0,
    parametric_shadow_split: 25,
    parametric_midtone_split: 50,
    parametric_highlight_split: 75,
    tone_curve_rgb: [],
    tone_curve_red: [],
    tone_curve_green: [],
    tone_curve_blue: [],
    hsl_hue: zeroHsl(),
    hsl_sat: zeroHsl(),
    hsl_lum: zeroHsl(),
    split_shadow_hue: 0,
    split_shadow_sat: 0,
    split_highlight_hue: 0,
    split_highlight_sat: 0,
    split_balance: 0,
    cg_midtone_hue: 0,
    cg_midtone_sat: 0,
    cg_shadow_lum: 0,
    cg_midtone_lum: 0,
    cg_highlight_lum: 0,
    cg_global_hue: 0,
    cg_global_sat: 0,
    cg_global_lum: 0,
    shadow_tint: 0,
    cal_red_hue: 0,
    cal_red_sat: 0,
    cal_green_hue: 0,
    cal_green_sat: 0,
    cal_blue_hue: 0,
    cal_blue_sat: 0,
    sharpness: 0,
    sharpen_radius: 1.0,
    sharpen_edge_masking: 0,
    luminance_smoothing: 0,
    color_noise_reduction: 0,
    vignette_amount: 0,
    convert_to_grayscale: false,
  };
}

export function cloneXMP(p?: XMPParams): XMPParams {
  if (!p) return createDefaultXMP();
  return {
    ...createDefaultXMP(),
    ...p,
    tone_curve_rgb: (p.tone_curve_rgb || []).map(([x, y]) => [x, y]),
    tone_curve_red: (p.tone_curve_red || []).map(([x, y]) => [x, y]),
    tone_curve_green: (p.tone_curve_green || []).map(([x, y]) => [x, y]),
    tone_curve_blue: (p.tone_curve_blue || []).map(([x, y]) => [x, y]),
    hsl_hue: { ...createDefaultXMP().hsl_hue, ...(p.hsl_hue || {}) },
    hsl_sat: { ...createDefaultXMP().hsl_sat, ...(p.hsl_sat || {}) },
    hsl_lum: { ...createDefaultXMP().hsl_lum, ...(p.hsl_lum || {}) },
  };
}

export function createDefaultEdit(): PhotoEditState {
  return {
    preset_id: null,
    preset_name: null,
    xmp: createDefaultXMP(),
    adjust: { ...DEFAULT_ADJUST },
    beauty: { ...DEFAULT_BEAUTY },
    enhance: { ...DEFAULT_ENHANCE },
  };
}

declare global {
  interface Window {
    mgElectron?: {
      selectFolder: (title?: string) => Promise<string | null>;
      selectPhotoFiles: (title?: string) => Promise<string[]>;
      selectImageFile: (title?: string) => Promise<string | null>;
      openFolder: (folderPath: string) => Promise<boolean>;
      getBackendUrl: () => Promise<string>;
      getPathForFile: (file: File) => string;
    };
  }
}

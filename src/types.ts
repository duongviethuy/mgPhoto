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

export type CameraProfileId =
  | 'camera_standard'
  | 'camera_neutral'
  | 'camera_faithful'
  | 'camera_vivid'
  | 'camera_portrait'
  | 'camera_landscape';

export type WBModeId =
  | 'as_shot'
  | 'auto'
  | 'daylight'
  | 'cloudy'
  | 'shade'
  | 'tungsten'
  | 'fluorescent'
  | 'custom';

export type OutputColorSpaceId =
  | 'srgb'
  | 'adobe_rgb'
  | 'display_p3'
  | 'prophoto_rgb'
  | 'custom_icc'
  | 'preserve';

export type SoftProofProfileId = 'srgb' | 'adobe_rgb' | 'display_p3';

export type AssumedInputProfileId = 'srgb' | 'adobe_rgb' | 'display_p3';

export interface PointColorSwatch {
  id: string;
  name: string;
  enabled: boolean;
  src_hue: number; // 0..360 (OKLab perceptual hue degrees)
  src_sat: number; // 0..100 (OKLab normalized chroma)
  src_lum: number; // 0..100 (OKLab lightness * 100)
  hue_shift: number; // -100..+100
  sat_shift: number; // -100..+100
  lum_shift: number; // -100..+100
  hue_range: number; // 5..100
  sat_range: number; // 5..100
  lum_range: number; // 5..100
}

export interface ImageColorProfileInfo {
  width: number;
  height: number;
  is_raw: boolean;
  orientation: number;
  megapixels: number;
  is_color_tagged?: boolean;
  color_profile_id?: string;
  color_profile_description?: string;
  assumed_input_profile?: string;
  working_color_space?: string;
  source_bit_depth?: number;
  camera_make?: string;
  camera_model?: string;
  lens_model?: string;
  iso?: number | null;
  f_number?: number | null;
  focal_length_mm?: number | null;
  exposure_time_str?: string;
}

export interface XMPParams {
  camera_profile?: CameraProfileId;
  wb_mode?: WBModeId;
  wb_kelvin?: number;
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
  point_colors?: PointColorSwatch[];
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
  cg_blending?: number;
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

export type MaskType = 'radial' | 'rectangle' | 'linear';

export interface MaskGeometry {
  // Normalized [0..1] image coordinates for radial & rectangle
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotation: number; // degrees -180..180
  // Normalized [0..1] start & end points for linear gradient
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MaskAdjustments {
  // Light
  exposure: number; // -3..+3
  contrast: number; // -100..+100
  highlights: number; // -100..+100
  shadows: number; // -100..+100
  whites: number; // -100..+100
  blacks: number; // -100..+100
  // Color
  temp: number; // -100..+100
  tint: number; // -100..+100
  hue: number; // -180..+180
  saturation: number; // -100..+100
  vibrance: number; // -100..+100
  color_overlay: string; // hex #RRGGBB
  color_overlay_amount: number; // 0..100
  // Detail
  texture: number; // -100..+100
  clarity: number; // -100..+100
  sharpness: number; // 0..150
}

export interface LocalMask {
  id: string;
  name: string;
  type: MaskType;
  enabled: boolean;
  visible: boolean;
  inverted: boolean;
  opacity: number; // 0..100
  feather: number; // 0..100
  show_overlay: boolean; // visualization only; never baked into export
  geometry: MaskGeometry;
  adjustments: MaskAdjustments;
}

export interface PhotoEditState {
  preset_id: string | null;
  preset_name: string | null;
  xmp: XMPParams;
  adjust: AdjustState;
  beauty: BeautyState;
  enhance: EnhanceState;
  masks: LocalMask[];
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
  tier?: 'recommended' | 'specialized' | 'legacy' | 'remove_candidate';
  tier_reason?: string;
  provider_policy?: 'directml' | 'cpu';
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
  estimated_remaining_sec?: number;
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

export type HardwareProfileMode = 'AUTO' | 'QUALITY' | 'BALANCED' | 'PERFORMANCE';

export interface HardwareGPUDevice {
  index: number;
  vendor: string;
  name: string;
  dedicated_vram_mb: number | null;
  available_vram_mb: number | null;
  shared_memory_mb: number | null;
  compute_capability: string | null;
  driver_version: string | null;
  source: string;
  confidence: string;
}

export interface HardwareSnapshot {
  schema_version: number;
  scanned_at: number;
  scan_duration_ms: number;
  status: string;
  cpu: {
    name: string;
    architecture: string;
    physical_cores: number | null;
    logical_threads: number;
    utilization_percent: number | null;
    available_threads_estimate?: number;
    instruction_sets: string[];
    instruction_sets_available: boolean;
    confidence: string;
  };
  memory: {
    total_mb: number;
    available_mb: number;
    used_percent: number;
    process_rss_mb: number;
    pressure: 'normal' | 'moderate' | 'high';
    recommended_ai_budget_mb: number;
  };
  gpu: {
    devices: HardwareGPUDevice[];
    count: number | null;
    primary_gpu?: HardwareGPUDevice | null;
    onnx_directml_available: boolean;
    onnx_cuda_available: boolean;
    dedicated_vram_available: boolean;
    available_vram_measurable?: boolean;
    shared_memory_available: boolean;
    limitations: string[];
  };
  software: {
    os: string;
    windows_version: string | null;
    python_version: string;
    pytorch: { available: boolean; version: string | null; cuda_available: boolean };
    onnxruntime: { installed: boolean; version: string | null; providers: string[] };
    cuda_provider_available: boolean;
    directml_provider_available: boolean;
    dependencies?: Record<string, { available: boolean; version: string | null }>;
  };
  capability: {
    automatic_profile: 'QUALITY' | 'BALANCED' | 'PERFORMANCE';
    profile_reason: string;
    theoretical_tier?: string;
    cpu_inference: {
      available: boolean;
      physical_cores?: number | null;
      logical_threads: number;
      instruction_sets?: string[];
      measured_score: number | null;
    };
    gpu_inference: {
      provider_available: string | null;
      dedicated_vram_mb?: number | null;
      available_vram_mb?: number | null;
      model_graph_tested: boolean;
      measured_score: number | null;
    };
    resolution_handling: string;
    recommended_tile_size?: number;
    recommended_concurrency: {
      raw_decode: number;
      cpu_tasks: number;
      gpu_inference: number;
      in_flight_images: number;
    };
    memory_bandwidth_gbps: number | null;
    benchmark_results: HardwareBenchmarkResult | null;
    confidence: string;
  };
}

export interface ModelRegistryEntry {
  id: string;
  name: string;
  category: string;
  domain_category?: string;
  category_label: string;
  role?: string;
  architecture: string;
  official_repository: string | null;
  official_pretrained_weights: string | null;
  license: string;
  license_verified: boolean;
  size_mb: number;
  required_dependencies: string[];
  provider_policy: string[];
  supported_backends: string[];
  directml_compatible?: boolean;
  onnx_available?: boolean;
  integrated?: boolean;
  estimated_vram_mb: number | null;
  minimum_ram_mb: number;
  input_resolutions: string[] | null;
  precision: string[];
  compatibility_limitations: string[];
  installed: boolean;
  compatibility?: {
    compatible: boolean;
    reasons: string[];
    recommended_backend: string | null;
  };
}

export interface AIModelRecommendation {
  model_id: string | null;
  model_name?: string;
  tier?: string;
  provider_path?: string;
  estimated_minimum_ram_mb?: number;
  estimated_vram_mb?: number | null;
  status: string;
  downgraded?: boolean;
  downgrade_reason?: string | null;
  compatibility_warnings?: string[];
  message?: string;
}

export interface AdaptiveInferencePlan {
  model_id: string | null;
  profile: string;
  provider: string;
  provider_reason: string;
  tile_size: number;
  tile_overlap: number;
  batch_size: number;
  precision: string;
  max_concurrency: number;
  estimated_ram_mb: number;
  estimated_vram_mb: number;
  memory_pressure: string;
}

export interface AISelectionResult {
  schema_version: number;
  profile: 'QUALITY' | 'BALANCED' | 'PERFORMANCE';
  profile_override: HardwareProfileMode;
  profile_reason: string;
  auto_develop_quality_mode: 'quick' | 'balanced' | 'deep';
  recommendations: Record<string, AIModelRecommendation>;
  adaptive_plan?: AdaptiveInferencePlan;
  active_models: Record<string, string>;
  registry: {
    schema_version: number;
    categories: Record<string, string>;
    models: ModelRegistryEntry[];
    evaluated_candidates?: ModelRegistryEntry[];
    registry_limitations: string[];
  };
  notices?: string[];
  notes: string[];
  changes?: Array<{ category: string; from: string | null; to: string; error?: string }>;
  applied?: boolean;
}

export interface HardwareBenchmarkModelResult {
  status: string;
  model_id: string;
  model_name: string;
  category?: string;
  provider?: string;
  is_gpu?: boolean;
  input_shapes?: number[][];
  precision?: string[];
  initialization_ms?: number | null;
  warmup_ms?: number;
  inference_ms?: { samples: number[]; median: number; p95: number };
  cpu_comparison?: {
    provider: string;
    median_ms: number;
    p95_ms: number;
    gpu_vs_cpu_speedup: number | null;
  } | null;
  gpu_vs_cpu_speedup?: number | null;
  process_rss_delta_mb?: number;
  peak_vram_mb?: number | null;
  vram_delta_mb?: number | null;
  stability?: string;
  error?: string;
}

export interface HardwareBenchmarkResult {
  status: string;
  mode?: 'quick' | 'comprehensive';
  benchmarked_at?: number;
  model_id?: string;
  model_name?: string;
  provider?: string;
  input_shapes?: number[][];
  precision?: string[];
  initialization_ms?: number | null;
  warmup_ms?: number;
  inference_ms?: { samples: number[]; median: number; p95: number };
  cpu_comparison?: {
    provider: string;
    median_ms: number;
    p95_ms: number;
    gpu_vs_cpu_speedup: number | null;
  } | null;
  gpu_vs_cpu_speedup?: number | null;
  process_rss_before_mb?: number;
  process_rss_after_mb?: number;
  process_rss_delta_mb?: number;
  peak_vram_mb?: number | null;
  vram_delta_mb?: number | null;
  stability?: string;
  results?: HardwareBenchmarkModelResult[];
  models_tested?: number;
  models_succeeded?: number;
  duration_ms?: number;
  message?: string;
  error?: string;
  limitations?: string[];
}

export interface SystemCapabilitiesResponse {
  hardware: HardwareSnapshot;
  selection: AISelectionResult;
  runtime: {
    gpu: GPUInfo;
    loaded_count: number;
    fallback_count: number;
    consecutive_gpu_failures?: number;
    reevaluation_recommended?: boolean;
    sessions: Record<string, any>;
  };
  last_benchmark: HardwareBenchmarkResult | null;
  reevaluation_recommended?: boolean;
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
    camera_profile: 'camera_standard',
    wb_mode: 'as_shot',
    wb_kelvin: 5500,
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
    point_colors: [],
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
    cg_blending: 50,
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
    point_colors: (p.point_colors || []).map((pc) => ({ ...pc })),
  };
}

export function createDefaultMaskAdjustments(): MaskAdjustments {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temp: 0,
    tint: 0,
    hue: 0,
    saturation: 0,
    vibrance: 0,
    color_overlay: '#3B82F6',
    color_overlay_amount: 0,
    texture: 0,
    clarity: 0,
    sharpness: 0,
  };
}

export function createDefaultMaskGeometry(type: MaskType): MaskGeometry {
  if (type === 'linear') {
    return {
      cx: 0.5,
      cy: 0.5,
      rx: 0.25,
      ry: 0.25,
      rotation: 0,
      x1: 0.5,
      y1: 0.15,
      x2: 0.5,
      y2: 0.75,
    };
  }
  return {
    cx: 0.5,
    cy: 0.5,
    rx: 0.22,
    ry: 0.22,
    rotation: 0,
    x1: 0.5,
    y1: 0.2,
    x2: 0.5,
    y2: 0.8,
  };
}

export function cloneMask(m: LocalMask): LocalMask {
  return {
    ...m,
    geometry: { ...createDefaultMaskGeometry(m.type), ...(m.geometry || {}) },
    adjustments: { ...createDefaultMaskAdjustments(), ...(m.adjustments || {}) },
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
    masks: [],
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

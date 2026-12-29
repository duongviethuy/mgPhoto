import {
  AutoDevelopMode,
  AutoDevelopQualityMode,
  AutoDevelopReport,
  AutoDevelopSceneType,
  CustomAutoDevelopPrefs,
  DeepAIPresetId,
  ScoringWeights,
} from '../ai/types';
import {
  AICatalogResponse,
  AISelectionResult,
  AlbumSummary,
  AssumedInputProfileId,
  ComboPreset,
  FaceBox,
  GPUInfo,
  HardwareBenchmarkResult,
  HardwareProfileMode,
  HardwareSnapshot,
  ImageColorProfileInfo,
  OutputColorSpaceId,
  PhotoAnalysisResult,
  PhotoEditState,
  PhotoItem,
  PresetSummary,
  SystemCapabilitiesResponse,
  WatermarkSettings,
} from '../types';

export interface Lut3DPayload {
  size: number;
  strength: number;
  float_rgb_base64: string;
}

export function encodeFloat32ToBase64(floatData: Float32Array): string {
  const bytes = new Uint8Array(floatData.buffer, floatData.byteOffset, floatData.byteLength);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export const BACKEND_URL = 'http://127.0.0.1:18765';
export const WS_URL = 'ws://127.0.0.1:18765/ws/events';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => res.statusText);
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{ status: string; gpu: GPUInfo }>('/api/health'),

  getConfig: () =>
    request<{
      preset_folder: string;
      last_album_folder: string;
      recent_albums?: AlbumSummary[];
      schema_version?: number;
      export_format?: 'jpeg' | 'png' | 'tiff';
      export_quality?: number;
      export_quality_mode?: 'balanced' | 'maximum';
      preserve_metadata?: boolean;
    }>('/api/config'),
  saveConfig: (config: Partial<{ schema_version: number; preset_folder: string; last_album_folder: string; export_format: 'jpeg' | 'png' | 'tiff'; export_quality: number; export_quality_mode: 'balanced' | 'maximum'; preserve_metadata: boolean }>) =>
    request<any>('/api/config', { method: 'POST', body: JSON.stringify(config) }),

  scanAlbum: (folder_path: string) =>
    request<{
      folder: string;
      album_name: string;
      count: number;
      photos: PhotoItem[];
      sub_albums: AlbumSummary[];
      recent_albums: AlbumSummary[];
    }>('/api/album/scan', {
      method: 'POST',
      body: JSON.stringify({ folder_path }),
    }),

  removeRecentAlbum: (folder_path?: string | null) =>
    request<{ recent_albums: AlbumSummary[] }>('/api/album/recent/remove', {
      method: 'POST',
      body: JSON.stringify({ folder_path: folder_path ?? null }),
    }),

  addPhotoFiles: (file_paths: string[]) =>
    request<{ count: number; photos: PhotoItem[] }>('/api/album/files', {
      method: 'POST',
      body: JSON.stringify({ file_paths }),
    }),

  uploadPhotoFiles: async (files: FileList | File[]) => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append('files', f));
    const res = await fetch(`${BACKEND_URL}/api/album/upload`, {
      method: 'POST',
      body: fd,
    });
    if (!res.ok) {
      throw new Error(await res.text());
    }
    return res.json() as Promise<{ count: number; photos: PhotoItem[] }>;
  },

  scanPresets: (folder_path: string) =>
    request<{ folder: string; count: number; presets: PresetSummary[] }>('/api/presets/scan', {
      method: 'POST',
      body: JSON.stringify({ folder_path }),
    }),

  thumbUrl: (path: string, size = 220) =>
    `${BACKEND_URL}/api/image/thumb?path=${encodeURIComponent(path)}&size=${size}`,

  imageInfo: (path: string, assumedInputProfile: AssumedInputProfileId = 'srgb') =>
    request<ImageColorProfileInfo>(
      `/api/image/info?path=${encodeURIComponent(path)}&assumed_input_profile=${encodeURIComponent(
        assumedInputProfile
      )}`
    ),

  originalUrl: (
    path: string,
    maxEdge = 1600,
    qualityMode?: 'balanced' | 'maximum',
    opts?: {
      assumedInputProfile?: AssumedInputProfileId;
      rawWbMode?: string;
      rawWbKelvin?: number;
    }
  ) =>
    `${BACKEND_URL}/api/image/original?path=${encodeURIComponent(path)}&max_edge=${maxEdge}${
      qualityMode ? `&quality_mode=${encodeURIComponent(qualityMode)}` : ''
    }${
      opts?.assumedInputProfile
        ? `&assumed_input_profile=${encodeURIComponent(opts.assumedInputProfile)}`
        : ''
    }${opts?.rawWbMode ? `&raw_wb_mode=${encodeURIComponent(opts.rawWbMode)}` : ''}${
      opts?.rawWbKelvin ? `&raw_wb_kelvin=${encodeURIComponent(Math.round(opts.rawWbKelvin))}` : ''
    }`,

  tileUrl: (
    path: string,
    x: number,
    y: number,
    w: number,
    h: number,
    outW: number,
    outH: number
  ) =>
    `${BACKEND_URL}/api/image/tile?path=${encodeURIComponent(path)}&x=${x}&y=${y}&w=${w}&h=${h}&out_w=${outW}&out_h=${outH}`,

  presetPreviewUrl: (imagePath: string, presetId: string, size = 160) =>
    `${BACKEND_URL}/api/presets/preview?image_path=${encodeURIComponent(
      imagePath
    )}&preset_id=${encodeURIComponent(presetId)}&size=${size}`,

  renderPreview: (
    image_path: string,
    edit: PhotoEditState,
    detect_faces = false,
    max_edge = 1400,
    skip_color = false,
    signal?: AbortSignal,
    opts?: {
      lut3d?: Lut3DPayload | null;
      assumed_input_profile?: AssumedInputProfileId;
    }
  ) =>
    request<{
      image_base64: string;
      faces: FaceBox[];
      width: number;
      height: number;
      elapsed_ms: number;
    }>('/api/render/preview', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        image_path,
        preset_id: edit.preset_id,
        xmp_params: edit.xmp,
        adjust: edit.adjust,
        beauty: edit.beauty,
        enhance: edit.enhance,
        masks: edit.masks || [],
        lut3d: opts?.lut3d ?? null,
        assumed_input_profile: opts?.assumed_input_profile ?? 'srgb',
        max_edge,
        detect_faces,
        skip_color,
      }),
    }),

  listCombos: () => request<{ combos: ComboPreset[] }>('/api/combos'),

  saveCombo: (combo: Omit<ComboPreset, 'id'> & { id?: string }) =>
    request<{ combo: ComboPreset; combos: ComboPreset[] }>('/api/combos', {
      method: 'POST',
      body: JSON.stringify(combo),
    }),

  deleteCombo: (id: string) =>
    request<{ combos: ComboPreset[] }>(`/api/combos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getAIModels: () => request<AICatalogResponse>('/api/ai/models'),

  selectAIModel: (category: string, model_id: string) =>
    request<AICatalogResponse>('/api/ai/models/select', {
      method: 'POST',
      body: JSON.stringify({ category, model_id }),
    }),

  downloadAIModel: (modelId: string) =>
    request<{ started: boolean; model_id: string }>(
      `/api/ai/models/${encodeURIComponent(modelId)}/download`,
      { method: 'POST' }
    ),

  deleteAIModel: (modelId: string) =>
    request<AICatalogResponse>(`/api/ai/models/${encodeURIComponent(modelId)}`, {
      method: 'DELETE',
    }),

  analyzePhoto: (image_path: string, reference_path?: string | null) =>
    request<PhotoAnalysisResult>('/api/ai/analyze-photo', {
      method: 'POST',
      body: JSON.stringify({
        image_path,
        reference_path: reference_path ?? null,
      }),
    }),

  analyzeBatch: (image_paths: string[], reference_path?: string | null) =>
    request<{
      count: number;
      matched_to_reference: boolean;
      results: PhotoAnalysisResult[];
    }>('/api/ai/analyze-batch', {
      method: 'POST',
      body: JSON.stringify({
        image_paths,
        reference_path: reference_path ?? null,
      }),
    }),

  autoDevelopPhoto: (payload: {
    image_path: string;
    mode?: AutoDevelopMode;
    scene_type?: AutoDevelopSceneType;
    custom_prefs?: CustomAutoDevelopPrefs;
    weights?: ScoringWeights;
    reference_path?: string | null;
    fast_batch?: boolean;
    base_xmp_params?: PhotoEditState['xmp'];
    quality_mode?: AutoDevelopQualityMode;
    deep_preset?: DeepAIPresetId;
    max_candidates?: number;
    refinement_rounds?: number;
    max_inference_time?: number;
    early_stopping?: boolean;
    neural_scoring?: boolean;
    preserve_original_if_worse?: boolean;
  }) =>
    request<AutoDevelopReport>('/api/ai/auto-develop', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autoDevelopBatch: (payload: {
    image_paths: string[];
    mode?: AutoDevelopMode;
    scene_type?: AutoDevelopSceneType;
    custom_prefs?: CustomAutoDevelopPrefs;
    reference_path?: string | null;
    base_xmp_by_path?: Record<string, PhotoEditState['xmp']>;
    quality_mode?: AutoDevelopQualityMode;
    deep_preset?: DeepAIPresetId;
    max_candidates?: number;
    refinement_rounds?: number;
    max_inference_time?: number;
    early_stopping?: boolean;
    neural_scoring?: boolean;
    preserve_original_if_worse?: boolean;
    max_concurrent_deep?: number;
  }) =>
    request<{
      job_id?: string;
      count: number;
      failed_count?: number;
      mode: AutoDevelopMode;
      quality_mode?: AutoDevelopQualityMode;
      matched_to_reference: boolean;
      results: AutoDevelopReport[];
    }>('/api/ai/auto-develop-batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startAutoDevelopBatch: (payload: {
    image_paths: string[];
    mode?: AutoDevelopMode;
    scene_type?: AutoDevelopSceneType;
    custom_prefs?: CustomAutoDevelopPrefs;
    reference_path?: string | null;
    base_xmp_by_path?: Record<string, PhotoEditState['xmp']>;
    quality_mode?: AutoDevelopQualityMode;
    deep_preset?: DeepAIPresetId;
    max_candidates?: number;
    refinement_rounds?: number;
    max_inference_time?: number;
    early_stopping?: boolean;
    neural_scoring?: boolean;
    preserve_original_if_worse?: boolean;
    max_concurrent_deep?: number;
  }) =>
    request<{ started: boolean; job_id: string; total: number; quality_mode?: string }>(
      '/api/ai/auto-develop-batch/start',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getAutoDevelopJob: (jobId: string) =>
    request<any>(`/api/ai/auto-develop-batch/${encodeURIComponent(jobId)}`),

  cancelAutoDevelopJob: (jobId: string) =>
    request<{ cancelling: boolean; job_id: string }>(
      `/api/ai/auto-develop-batch/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' }
    ),

  retryAutoDevelopJob: (jobId: string) =>
    request<{ started: boolean; job_id: string; total: number }>(
      `/api/ai/auto-develop-batch/${encodeURIComponent(jobId)}/retry`,
      { method: 'POST' }
    ),

  startBatchExport: (payload: {
    items: Array<{
      image_path: string;
      preset_id: string | null;
      xmp_params?: PhotoEditState['xmp'];
      adjust: PhotoEditState['adjust'];
      beauty: PhotoEditState['beauty'];
      enhance: PhotoEditState['enhance'];
      masks?: PhotoEditState['masks'];
      lut3d?: Lut3DPayload | null;
    }>;
    output_dir: string;
    format: 'jpg' | 'png' | 'tiff';
    quality: number;
    max_long_edge: number;
    rename_enabled: boolean;
    rename_template: string;
    start_index: number;
    watermark: WatermarkSettings;
    quality_mode?: 'maximum' | 'balanced';
    preserve_metadata?: boolean;
    color_space?: OutputColorSpaceId;
    custom_icc_path?: string | null;
    bit_depth?: 8 | 16;
    assumed_input_profile?: AssumedInputProfileId;
  }) =>
    request<{ started: boolean; job_id?: string; total: number }>('/api/export/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getExportJob: (jobId: string) =>
    request<any>(`/api/export/${encodeURIComponent(jobId)}`),

  retryExportJob: (jobId: string) =>
    request<{ started: boolean; job_id?: string; total: number }>(
      `/api/export/${encodeURIComponent(jobId)}/retry`,
      { method: 'POST' }
    ),

  cancelExport: (jobId?: string) =>
    request<{ cancelling: boolean; job_id?: string }>(
      jobId ? `/api/export/cancel?job_id=${encodeURIComponent(jobId)}` : '/api/export/cancel',
      { method: 'POST' }
    ),

  getSystemStatus: () => request<any>('/api/system/status'),
  getSystemCapabilities: () => request<SystemCapabilitiesResponse>('/api/system/capabilities'),
  scanSystemHardware: () => request<HardwareSnapshot>('/api/system/hardware/scan', { method: 'POST' }),
  reevaluateAI: (profile: HardwareProfileMode) =>
    request<AISelectionResult>('/api/system/ai/re-evaluate', { method: 'POST', body: JSON.stringify({ profile }) }),
  restoreAutomaticAI: () =>
    request<AISelectionResult>('/api/system/ai/restore-auto', { method: 'POST' }),
  runHardwareBenchmark: (mode: 'quick' | 'comprehensive' = 'quick', model_id?: string) =>
    request<HardwareBenchmarkResult>('/api/system/benchmark', {
      method: 'POST',
      body: JSON.stringify({ mode, model_id: model_id ?? null }),
    }),
  clearCaches: () => request<any>('/api/system/caches/clear', { method: 'POST' }),
  getAIModelsHealth: () => request<any>('/api/ai/models/health'),
  getAIDiagnostics: () => request<any>('/api/ai/diagnostics'),
};

export async function pickFolderDialog(title: string): Promise<string | null> {
  if (window.mgElectron?.selectFolder) {
    return window.mgElectron.selectFolder(title);
  }
  const entered = window.prompt(title);
  return entered ? entered.trim() : null;
}

export async function pickImageFileDialog(title: string): Promise<string | null> {
  if (window.mgElectron?.selectImageFile) {
    return window.mgElectron.selectImageFile(title);
  }
  const entered = window.prompt(title);
  return entered ? entered.trim() : null;
}

export async function openFolderInExplorer(folderPath: string): Promise<void> {
  if (window.mgElectron?.openFolder) {
    await window.mgElectron.openFolder(folderPath);
  }
}

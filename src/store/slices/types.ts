/**
 * Định nghĩa kiểu dữ liệu dùng chung và hàm tiện ích cho các Zustand Store Slices.
 *
 * NOTE (Bảo trì & hiệu năng):
 * - Tất cả slice chia sẻ chung interface `AppStore` thông qua `StateCreator<AppStore, [], [], T>`.
 * - Hàm `scheduleSavePhotoEdit` gom (debounce 220ms) các lần ghi IndexedDB khi người dùng kéo
 *   slider/mặt nạ liên tục ở 60fps, giảm tải I/O ổ đĩa trên máy cấu hình thấp mà vẫn an toàn dữ liệu.
 * - Các thao tác rời rạc (Reset, Xóa mặt nạ, Đồng bộ Album) gọi `savePhotoEditNow` để ghi ngay lập tức.
 */
import type { StateCreator } from 'zustand';
import type { AutoDevelopReport } from '../../ai/types';
import { savePhotoEditToDB } from '../../db/catalogDb';
import type { ParsedCubeLUT } from '../../engine/lutEngine';
import type { HistogramData } from '../../workers/imageWorker';
import {
  AICatalogResponse,
  AICategoryMeta,
  AIModelItem,
  AdjustState,
  AlbumSummary,
  AssumedInputProfileId,
  AutoDevelopProgressEvent,
  BeautyState,
  ComboPreset,
  cloneMask,
  cloneXMP,
  EnhanceState,
  ExportProgressEvent,
  FaceBox,
  GPUInfo,
  ImageColorProfileInfo,
  LocalMask,
  MaskAdjustments,
  MaskGeometry,
  MaskType,
  ModelProgressEvent,
  PhotoAnalysisResult,
  PhotoEditState,
  PhotoItem,
  PointColorSwatch,
  PresetSummary,
  SoftProofProfileId,
  XMPParams,
} from '../../types';

export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface PasteCategories {
  preset: boolean;
  toneColor: boolean;
  hslGrading: boolean;
  detail: boolean;
  beauty: boolean;
  enhance: boolean;
  masks: boolean;
}

export const DEFAULT_PASTE_CATEGORIES: PasteCategories = {
  preset: true,
  toneColor: true,
  hslGrading: true,
  detail: true,
  beauty: true,
  enhance: true,
  masks: true,
};

export const FAV_PRESETS_KEY = 'mgphoto.favoritePresets.v1';
export const RECENT_PRESETS_KEY = 'mgphoto.recentPresets.v1';

/** Đọc danh sách chuỗi từ localStorage một cách an toàn (không vỡ khi storage bị khóa). */
export function readStringList(key: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Ghi danh sách chuỗi vào localStorage, bỏ qua lỗi hết dung lượng quota. */
export function writeStringList(key: string, list: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Bỏ qua khi vượt quá hạn mức localStorage
  }
}

/** Sao chép sâu (deep clone) toàn bộ trạng thái chỉnh sửa của một ảnh để đảm bảo bất biến cho Undo/Redo. */
export function cloneEdit(edit: PhotoEditState): PhotoEditState {
  return {
    preset_id: edit.preset_id,
    preset_name: edit.preset_name,
    xmp: cloneXMP(edit.xmp),
    adjust: { ...edit.adjust },
    beauty: {
      ...edit.beauty,
      manual_faces: [...(edit.beauty.manual_faces || [])],
      excluded_faces: [...(edit.beauty.excluded_faces || [])],
      unselected_faces: [...(edit.beauty.unselected_faces || [])],
    },
    enhance: { ...edit.enhance },
    masks: (edit.masks || []).map(cloneMask),
  };
}

// Bộ hẹn giờ debounce theo từng photoId để không ghi IndexedDB 60 lần/giây khi đang kéo thanh trượt.
const pendingSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Hủy timer debounce đang chờ (nếu có) và ghi ngay trạng thái chỉnh sửa xuống IndexedDB. */
export function savePhotoEditNow(
  photoId: string,
  edit: PhotoEditState,
  onDone?: () => void
): void {
  const existing = pendingSaveTimers.get(photoId);
  if (existing) {
    clearTimeout(existing);
    pendingSaveTimers.delete(photoId);
  }
  void savePhotoEditToDB(photoId, edit).finally(() => {
    onDone?.();
  });
}

/** Lên lịch ghi IndexedDB sau 220ms ngừng kéo thanh trượt, giảm tối đa độ trễ I/O trên máy yếu. */
export function scheduleSavePhotoEdit(
  photoId: string,
  edit: PhotoEditState,
  onDone?: () => void,
  delayMs = 220
): void {
  const existing = pendingSaveTimers.get(photoId);
  if (existing) {
    clearTimeout(existing);
  }
  const timer = setTimeout(() => {
    pendingSaveTimers.delete(photoId);
    void savePhotoEditToDB(photoId, edit).finally(() => {
      onDone?.();
    });
  }, delayMs);
  pendingSaveTimers.set(photoId, timer);
}

/** Trạng thái đầy đủ của ứng dụng (kết hợp từ 5 domain slice). */
export interface AppStore {
  // --- Backend & AI ---
  backendReady: boolean;
  gpuInfo: GPUInfo | null;
  aiCategories: AICategoryMeta[];
  aiModels: AIModelItem[];
  activeModels: Record<string, string>;

  // --- Album & Ảnh ---
  albumFolder: string;
  albumName: string;
  subAlbums: AlbumSummary[];
  recentAlbums: AlbumSummary[];
  photos: PhotoItem[];
  activePhotoId: string | null;
  selectedPhotoIds: string[];

  // --- Preset & Bộ chỉnh sửa ---
  presetFolder: string;
  presets: PresetSummary[];
  combos: ComboPreset[];
  favoritePresetIds: string[];
  recentPresetIds: string[];
  previewPreset: PresetSummary | null;

  // --- Dữ liệu chỉnh sửa & Lịch sử ---
  editsByPhoto: Record<string, PhotoEditState>;
  exportedPhotoIds: Record<string, boolean>;
  failedExportPhotoIds: Record<string, boolean>;
  analysisByPhoto: Record<string, PhotoAnalysisResult>;
  autoDevelopByPhoto: Record<string, AutoDevelopReport>;
  preAiXmpByPhoto: Record<string, XMPParams>;
  aiIntensityByPhoto: Record<string, number>;
  undoStackByPhoto: Record<string, PhotoEditState[]>;
  redoStackByPhoto: Record<string, PhotoEditState[]>;
  clipboardEdit: PhotoEditState | null;

  // --- Trạng thái lưu trữ ---
  saveStatus: 'saved' | 'saving';
  lastSavedAt: number | null;

  // --- Trạng thái Viewport, Mặt nạ & Quản lý màu ---
  compareMode: boolean;
  showFaceBoxes: boolean;
  manualFaceMode: boolean;
  cropMode: boolean;
  activeMaskTool: MaskType | null;
  selectedMaskId: string | null;
  showMaskOverlay: boolean;
  pointColorEyedropperActive: boolean;
  selectedPointColorId: string | null;
  softProofEnabled: boolean;
  softProofProfile: SoftProofProfileId;
  softProofGamutWarning: boolean;
  assumedInputProfile: AssumedInputProfileId;
  activeColorProfileInfo: ImageColorProfileInfo | null;
  detectedFaces: FaceBox[];
  renderElapsedMs: number;
  histogram: HistogramData | null;
  customLUTs: ParsedCubeLUT[];
  activeLutId: string | null;
  lutStrength: number;
  toastMessage: string | null;
  toastVariant: ToastVariant;

  // --- Modals & Tiến trình trực tiếp ---
  presetSidebarOpen: boolean;
  activeAdjustTab: 'basic' | 'advanced' | 'masks' | 'ai';
  exportModalOpen: boolean;
  settingsModalOpen: boolean;
  shortcutsModalOpen: boolean;
  exportProgress: ExportProgressEvent | null;
  autoDevelopProgress: AutoDevelopProgressEvent | null;

  // --- Actions: Backend & AI ---
  setBackendReady: (ready: boolean, gpu?: GPUInfo | null) => void;
  setAICatalog: (catalog: AICatalogResponse) => void;
  updateModelProgress: (ev: ModelProgressEvent) => void;

  // --- Actions: Album & Preset ---
  setAlbum: (
    folder: string,
    photos: PhotoItem[],
    albumName?: string,
    subAlbums?: AlbumSummary[],
    recentAlbums?: AlbumSummary[]
  ) => void;
  addPhotos: (newPhotos: PhotoItem[]) => void;
  setRecentAlbums: (albums: AlbumSummary[]) => void;
  selectPhoto: (id: string, multi?: boolean, range?: boolean) => void;
  setSelectedPhotoIds: (ids: string[], activeId?: string) => void;
  selectAllPhotos: () => void;
  clearMultiSelection: () => void;
  reorderPhoto: (fromId: string, toId: string) => void;
  removeSelectedPhotos: () => void;
  syncActiveToSelected: () => void;

  setPresets: (folder: string, presets: PresetSummary[]) => void;
  setCombos: (combos: ComboPreset[]) => void;
  toggleFavoritePreset: (presetId: string) => void;
  setPreviewPreset: (preset: PresetSummary | null) => void;
  markPhotosExported: (exportedIds: string[], failedIds?: string[]) => void;

  // --- Actions: Chỉnh sửa & Lịch sử ---
  getEdit: (photoId: string | null) => PhotoEditState;
  applyPresetToActive: (preset: PresetSummary | null) => void;
  applyPresetToAlbum: (preset: PresetSummary | null) => void;
  applyComboToActive: (combo: ComboPreset) => void;
  applyComboToAlbum: (combo: ComboPreset) => void;

  updateActiveXMP: (patch: Partial<XMPParams>) => void;
  updateActiveHSL: (kind: 'hsl_hue' | 'hsl_sat' | 'hsl_lum', channel: string, val: number) => void;
  updateActiveAdjust: (patch: Partial<AdjustState>) => void;
  updateActiveBeauty: (patch: Partial<BeautyState>) => void;
  updateActiveEnhance: (patch: Partial<EnhanceState>) => void;
  resetActiveEdit: () => void;
  resetPhotoEdit: (photoId: string) => void;
  undoActiveEdit: () => void;
  redoActiveEdit: () => void;
  pushActiveUndoSnapshot: () => void;
  syncActiveToAlbum: () => void;
  copyActiveEdit: () => void;
  pasteEditToSelected: () => void;
  pasteEditCategoriesToSelected: (categories: PasteCategories) => void;

  // --- Actions: AI Auto-Develop & Khuôn mặt ---
  setPhotoAnalysis: (photoId: string, result: PhotoAnalysisResult) => void;
  applyAnalysisDeltasToPhoto: (photoId: string, result: PhotoAnalysisResult) => void;
  applyBatchAnalysisResults: (results: PhotoAnalysisResult[], matchedToRef: boolean) => void;
  setAutoDevelopReport: (photoId: string, report: AutoDevelopReport) => void;
  applyAutoDevelopReport: (photoId: string, report: AutoDevelopReport, intensityPct?: number) => void;
  setAiIntensity: (photoId: string, intensityPct: number) => void;
  removeAiAutoDevelop: (photoId: string) => void;

  setShowFaceBoxes: (v: boolean) => void;
  setManualFaceMode: (v: boolean) => void;
  addManualFace: (box: FaceBox) => void;
  toggleFaceSelected: (box: FaceBox) => void;
  selectOnlyFace: (box: FaceBox) => void;
  selectAllDetectedFaces: () => void;
  removeOrExcludeFace: (box: FaceBox) => void;
  resetManualFaces: () => void;
  setDetectedFaces: (faces: FaceBox[], elapsedMs: number) => void;

  // --- Actions: Mặt nạ cục bộ, Điểm màu, LUT & Quản lý màu ---
  setActiveMaskTool: (tool: MaskType | null) => void;
  setSelectedMaskId: (id: string | null) => void;
  setShowMaskOverlay: (v: boolean) => void;
  addLocalMask: (type: MaskType, geometry?: Partial<MaskGeometry>) => LocalMask | null;
  updateLocalMask: (
    maskId: string,
    patch: Partial<Omit<LocalMask, 'id' | 'geometry' | 'adjustments'>>,
    pushUndo?: boolean
  ) => void;
  updateLocalMaskGeometry: (maskId: string, patch: Partial<MaskGeometry>, pushUndo?: boolean) => void;
  updateLocalMaskAdjustments: (
    maskId: string,
    patch: Partial<MaskAdjustments>,
    pushUndo?: boolean
  ) => void;
  duplicateLocalMask: (maskId: string) => void;
  deleteLocalMask: (maskId: string) => void;

  setPointColorEyedropperActive: (v: boolean) => void;
  setSelectedPointColorId: (id: string | null) => void;
  addPointColorSwatch: (
    swatch: Omit<PointColorSwatch, 'id' | 'name'> & { name?: string }
  ) => PointColorSwatch | null;
  updatePointColorSwatch: (id: string, patch: Partial<Omit<PointColorSwatch, 'id'>>) => void;
  deletePointColorSwatch: (id: string) => void;

  setSoftProofEnabled: (v: boolean) => void;
  setSoftProofProfile: (p: SoftProofProfileId) => void;
  setSoftProofGamutWarning: (v: boolean) => void;
  setAssumedInputProfile: (p: AssumedInputProfileId) => void;
  setActiveColorProfileInfo: (info: ImageColorProfileInfo | null) => void;

  setCustomLUTs: (luts: ParsedCubeLUT[]) => void;
  addCustomLUT: (lut: ParsedCubeLUT) => void;
  removeCustomLUT: (id: string) => void;
  setActiveLutId: (id: string | null) => void;
  setLutStrength: (v: number) => void;

  // --- Actions: Giao diện & Modal ---
  setPresetSidebarOpen: (v: boolean) => void;
  setActiveAdjustTab: (tab: 'basic' | 'advanced' | 'masks' | 'ai') => void;
  setCompareMode: (v: boolean) => void;
  setCropMode: (v: boolean) => void;
  setHistogram: (h: HistogramData | null) => void;
  showToast: (msg: string, variant?: ToastVariant) => void;
  setExportModalOpen: (v: boolean) => void;
  setSettingsModalOpen: (v: boolean) => void;
  setShortcutsModalOpen: (v: boolean) => void;
  setExportProgress: (ev: ExportProgressEvent | null) => void;
  setAutoDevelopProgress: (ev: AutoDevelopProgressEvent | null) => void;
}

export type SliceCreator<T> = StateCreator<AppStore, [], [], T>;

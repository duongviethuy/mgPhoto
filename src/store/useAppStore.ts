import { create } from 'zustand';
import {
  AutoDevelopReport,
  mergeAutoDevelopIntoXMP,
} from '../ai/types';
import {
  deleteLUTFromDB,
  loadAllPhotoEditsForAlbum,
  saveLUTToDB,
  savePhotoEditToDB,
} from '../db/catalogDb';
import { ParsedCubeLUT } from '../engine/lutEngine';
import { HistogramData } from '../workers/imageWorker';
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
  createDefaultEdit,
  createDefaultMaskAdjustments,
  createDefaultMaskGeometry,
  createDefaultXMP,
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
} from '../types';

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

const FAV_PRESETS_KEY = 'mgphoto.favoritePresets.v1';
const RECENT_PRESETS_KEY = 'mgphoto.recentPresets.v1';

function readStringList(key: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeStringList(key: string, list: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

interface AppStore {
  backendReady: boolean;
  gpuInfo: GPUInfo | null;
  aiCategories: AICategoryMeta[];
  aiModels: AIModelItem[];
  activeModels: Record<string, string>;

  albumFolder: string;
  albumName: string;
  subAlbums: AlbumSummary[];
  recentAlbums: AlbumSummary[];
  photos: PhotoItem[];
  activePhotoId: string | null;
  selectedPhotoIds: string[];

  presetFolder: string;
  presets: PresetSummary[];
  combos: ComboPreset[];
  favoritePresetIds: string[];
  recentPresetIds: string[];
  previewPreset: PresetSummary | null;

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

  // Save state
  saveStatus: 'saved' | 'saving';
  lastSavedAt: number | null;

  // Viewport UI state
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

  // Modals & Live Export / Batch Auto-Develop
  exportModalOpen: boolean;
  settingsModalOpen: boolean;
  shortcutsModalOpen: boolean;
  exportProgress: ExportProgressEvent | null;
  autoDevelopProgress: AutoDevelopProgressEvent | null;

  // Actions
  setBackendReady: (ready: boolean, gpu?: GPUInfo | null) => void;
  setAICatalog: (catalog: AICatalogResponse) => void;
  updateModelProgress: (ev: ModelProgressEvent) => void;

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
  setPhotoAnalysis: (photoId: string, result: PhotoAnalysisResult) => void;
  applyAnalysisDeltasToPhoto: (photoId: string, result: PhotoAnalysisResult) => void;
  applyBatchAnalysisResults: (results: PhotoAnalysisResult[], matchedToRef: boolean) => void;
  setAutoDevelopReport: (photoId: string, report: AutoDevelopReport) => void;
  applyAutoDevelopReport: (photoId: string, report: AutoDevelopReport, intensityPct?: number) => void;
  setAiIntensity: (photoId: string, intensityPct: number) => void;
  removeAiAutoDevelop: (photoId: string) => void;
  syncActiveToAlbum: () => void;
  copyActiveEdit: () => void;
  pasteEditToSelected: () => void;
  pasteEditCategoriesToSelected: (categories: PasteCategories) => void;

  setCompareMode: (v: boolean) => void;
  setShowFaceBoxes: (v: boolean) => void;
  setManualFaceMode: (v: boolean) => void;
  addManualFace: (box: FaceBox) => void;
  toggleFaceSelected: (box: FaceBox) => void;
  selectOnlyFace: (box: FaceBox) => void;
  selectAllDetectedFaces: () => void;
  removeOrExcludeFace: (box: FaceBox) => void;
  resetManualFaces: () => void;
  setCropMode: (v: boolean) => void;
  setActiveMaskTool: (tool: MaskType | null) => void;
  setSelectedMaskId: (id: string | null) => void;
  setShowMaskOverlay: (v: boolean) => void;
  setPointColorEyedropperActive: (v: boolean) => void;
  setSelectedPointColorId: (id: string | null) => void;
  addPointColorSwatch: (swatch: Omit<PointColorSwatch, 'id' | 'name'> & { name?: string }) => PointColorSwatch | null;
  updatePointColorSwatch: (id: string, patch: Partial<Omit<PointColorSwatch, 'id'>>) => void;
  deletePointColorSwatch: (id: string) => void;
  setSoftProofEnabled: (v: boolean) => void;
  setSoftProofProfile: (p: SoftProofProfileId) => void;
  setSoftProofGamutWarning: (v: boolean) => void;
  setAssumedInputProfile: (p: AssumedInputProfileId) => void;
  setActiveColorProfileInfo: (info: ImageColorProfileInfo | null) => void;
  pushActiveUndoSnapshot: () => void;
  addLocalMask: (type: MaskType, geometry?: Partial<MaskGeometry>) => LocalMask | null;
  updateLocalMask: (maskId: string, patch: Partial<Omit<LocalMask, 'id' | 'geometry' | 'adjustments'>>, pushUndo?: boolean) => void;
  updateLocalMaskGeometry: (maskId: string, patch: Partial<MaskGeometry>, pushUndo?: boolean) => void;
  updateLocalMaskAdjustments: (maskId: string, patch: Partial<MaskAdjustments>, pushUndo?: boolean) => void;
  duplicateLocalMask: (maskId: string) => void;
  deleteLocalMask: (maskId: string) => void;
  setDetectedFaces: (faces: FaceBox[], elapsedMs: number) => void;
  setHistogram: (h: HistogramData | null) => void;
  setCustomLUTs: (luts: ParsedCubeLUT[]) => void;
  addCustomLUT: (lut: ParsedCubeLUT) => void;
  removeCustomLUT: (id: string) => void;
  setActiveLutId: (id: string | null) => void;
  setLutStrength: (v: number) => void;
  showToast: (msg: string, variant?: ToastVariant) => void;

  setExportModalOpen: (v: boolean) => void;
  setSettingsModalOpen: (v: boolean) => void;
  setShortcutsModalOpen: (v: boolean) => void;
  setExportProgress: (ev: ExportProgressEvent | null) => void;
  setAutoDevelopProgress: (ev: AutoDevelopProgressEvent | null) => void;
}

function cloneEdit(edit: PhotoEditState): PhotoEditState {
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

export const useAppStore = create<AppStore>((set, get) => ({
  backendReady: false,
  gpuInfo: null,
  aiCategories: [],
  aiModels: [],
  activeModels: {},

  albumFolder: '',
  albumName: '',
  subAlbums: [],
  recentAlbums: [],
  photos: [],
  activePhotoId: null,
  selectedPhotoIds: [],

  presetFolder: '',
  presets: [],
  combos: [],
  favoritePresetIds: readStringList(FAV_PRESETS_KEY),
  recentPresetIds: readStringList(RECENT_PRESETS_KEY),
  previewPreset: null,

  editsByPhoto: {},
  exportedPhotoIds: {},
  failedExportPhotoIds: {},
  analysisByPhoto: {},
  autoDevelopByPhoto: {},
  preAiXmpByPhoto: {},
  aiIntensityByPhoto: {},
  undoStackByPhoto: {},
  redoStackByPhoto: {},
  clipboardEdit: null,

  saveStatus: 'saved',
  lastSavedAt: null,

  compareMode: false,
  showFaceBoxes: false,
  manualFaceMode: false,
  cropMode: false,
  activeMaskTool: null,
  selectedMaskId: null,
  showMaskOverlay: true,
  pointColorEyedropperActive: false,
  selectedPointColorId: null,
  softProofEnabled: false,
  softProofProfile: 'srgb',
  softProofGamutWarning: false,
  assumedInputProfile: 'srgb',
  activeColorProfileInfo: null,
  detectedFaces: [],
  renderElapsedMs: 0,
  histogram: null,
  customLUTs: [],
  activeLutId: null,
  lutStrength: 80,
  toastMessage: null,
  toastVariant: 'info',

  exportModalOpen: false,
  settingsModalOpen: false,
  shortcutsModalOpen: false,
  exportProgress: null,
  autoDevelopProgress: null,

  setBackendReady: (ready, gpu) =>
    set((s) => ({ backendReady: ready, gpuInfo: gpu !== undefined ? gpu : s.gpuInfo })),

  setAICatalog: (catalog) =>
    set({
      gpuInfo: catalog.gpu,
      aiCategories: catalog.categories,
      aiModels: catalog.models,
      activeModels: catalog.active_models,
    }),

  updateModelProgress: (ev) =>
    set((s) => ({
      aiModels: s.aiModels.map((m) => {
        if (m.id === ev.model_id) {
          return {
            ...m,
            status: ev.status,
            progress: ev.progress,
            installed: ev.status === 'ready' ? true : m.installed,
            selected: ev.status === 'ready' ? true : m.selected,
            error: ev.error || '',
          };
        }
        if (ev.status === 'ready' && ev.category && m.category === ev.category) {
          return { ...m, selected: false };
        }
        return m;
      }),
      activeModels:
        ev.status === 'ready' && ev.category
          ? { ...s.activeModels, [ev.category]: ev.model_id }
          : s.activeModels,
    })),

  setAlbum: (folder, photos, albumName, subAlbums, recentAlbums) => {
    const firstId = photos.length > 0 ? photos[0].id : null;
    set((s) => ({
      albumFolder: folder,
      albumName: albumName || folder.split(/[\\/]/).filter(Boolean).pop() || 'Album',
      subAlbums: subAlbums ?? s.subAlbums,
      recentAlbums: recentAlbums ?? s.recentAlbums,
      photos,
      activePhotoId: firstId,
      selectedPhotoIds: firstId ? [firstId] : [],
      editsByPhoto: {},
      exportedPhotoIds: {},
      failedExportPhotoIds: {},
      analysisByPhoto: {},
      autoDevelopByPhoto: {},
      preAiXmpByPhoto: {},
      aiIntensityByPhoto: {},
      undoStackByPhoto: {},
      redoStackByPhoto: {},
      detectedFaces: [],
    }));
    // Restore saved edits from Dexie.js IndexedDB catalog asynchronously
    if (photos.length > 0) {
      loadAllPhotoEditsForAlbum(photos.map((p) => p.id)).then((restored) => {
        if (Object.keys(restored).length > 0) {
          set((s) => ({ editsByPhoto: { ...restored, ...s.editsByPhoto } }));
        }
      });
    }
  },

  addPhotos: (newPhotos) => {
    if (newPhotos.length === 0) return;
    const { photos, activePhotoId, albumName } = get();
    const existingIds = new Set(photos.map((p) => p.id));
    const uniqueNew = newPhotos.filter((p) => !existingIds.has(p.id));
    const merged = [...photos, ...uniqueNew];
    const nextActive = activePhotoId || merged[0]?.id || null;
    set({
      photos: merged,
      albumName: albumName || 'Ảnh tải lên',
      activePhotoId: nextActive,
      selectedPhotoIds: nextActive ? [nextActive] : [],
    });
  },

  setRecentAlbums: (albums) => set({ recentAlbums: albums }),

  selectPhoto: (id, multi = false, range = false) => {
    const { photos, activePhotoId, selectedPhotoIds } = get();
    if (range && activePhotoId) {
      const idxA = photos.findIndex((p) => p.id === activePhotoId);
      const idxB = photos.findIndex((p) => p.id === id);
      if (idxA >= 0 && idxB >= 0) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = photos.slice(lo, hi + 1).map((p) => p.id);
        set({ activePhotoId: id, selectedPhotoIds: rangeIds });
        return;
      }
    }
    if (multi) {
      const exists = selectedPhotoIds.includes(id);
      const next = exists
        ? selectedPhotoIds.filter((x) => x !== id)
        : [...selectedPhotoIds, id];
      set({
        activePhotoId: id,
        selectedPhotoIds: next.length > 0 ? next : [id],
      });
      return;
    }
    set({ activePhotoId: id, selectedPhotoIds: [id], detectedFaces: [], selectedMaskId: null, activeMaskTool: null });
  },

  setSelectedPhotoIds: (ids, activeId) => {
    if (ids.length === 0) return;
    set((s) => ({
      selectedPhotoIds: ids,
      activePhotoId: activeId || (ids.includes(s.activePhotoId || '') ? s.activePhotoId : ids[0]),
    }));
  },

  selectAllPhotos: () => {
    const { photos } = get();
    set({ selectedPhotoIds: photos.map((p) => p.id) });
  },

  clearMultiSelection: () => {
    const { activePhotoId } = get();
    set({ selectedPhotoIds: activePhotoId ? [activePhotoId] : [] });
  },

  reorderPhoto: (fromId, toId) => {
    if (fromId === toId) return;
    const { photos } = get();
    const fromIdx = photos.findIndex((p) => p.id === fromId);
    const toIdx = photos.findIndex((p) => p.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...photos];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    set({ photos: next });
  },

  removeSelectedPhotos: () => {
    const { photos, selectedPhotoIds, activePhotoId } = get();
    if (selectedPhotoIds.length === 0) return;
    const removeSet = new Set(selectedPhotoIds);
    const remaining = photos.filter((p) => !removeSet.has(p.id));
    const nextActive =
      activePhotoId && !removeSet.has(activePhotoId)
        ? activePhotoId
        : remaining[0]?.id || null;
    set({
      photos: remaining,
      activePhotoId: nextActive,
      selectedPhotoIds: nextActive ? [nextActive] : [],
      selectedMaskId: null,
      activeMaskTool: null,
    });
    get().showToast(`Đã loại ${removeSet.size} ảnh khỏi danh sách review.`);
  },

  syncActiveToSelected: () => {
    const { activePhotoId, selectedPhotoIds, editsByPhoto } = get();
    if (!activePhotoId || selectedPhotoIds.length === 0) return;
    const src = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const next = { ...editsByPhoto };
    for (const id of selectedPhotoIds) {
      const existing = next[id] || createDefaultEdit();
      next[id] = {
        preset_id: src.preset_id,
        preset_name: src.preset_name,
        xmp: cloneXMP(src.xmp),
        adjust: {
          ...src.adjust,
          rotate_deg: existing.adjust.rotate_deg,
          crop_x: existing.adjust.crop_x,
          crop_y: existing.adjust.crop_y,
          crop_w: existing.adjust.crop_w,
          crop_h: existing.adjust.crop_h,
        },
        beauty: {
          ...src.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        },
        enhance: { ...src.enhance },
        masks: (src.masks || []).map(cloneMask),
      };
      void savePhotoEditToDB(id, next[id]);
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã đồng bộ chỉnh sửa cho ${selectedPhotoIds.length} ảnh đang chọn!`);
  },

  setPresets: (folder, presets) => set({ presetFolder: folder, presets }),
  setCombos: (combos) => set({ combos }),

  toggleFavoritePreset: (presetId) => {
    const cur = get().favoritePresetIds;
    const exists = cur.includes(presetId);
    const next = exists ? cur.filter((id) => id !== presetId) : [presetId, ...cur];
    writeStringList(FAV_PRESETS_KEY, next);
    set({ favoritePresetIds: next });
  },

  setPreviewPreset: (preset) => set({ previewPreset: preset }),

  markPhotosExported: (exportedIds, failedIds = []) => {
    set((s) => {
      const nextExp = { ...s.exportedPhotoIds };
      const nextFail = { ...s.failedExportPhotoIds };
      for (const id of exportedIds) {
        nextExp[id] = true;
        delete nextFail[id];
      }
      for (const id of failedIds) {
        nextFail[id] = true;
      }
      return { exportedPhotoIds: nextExp, failedExportPhotoIds: nextFail };
    });
  },

  getEdit: (photoId) => {
    if (!photoId) return createDefaultEdit();
    return get().editsByPhoto[photoId] || createDefaultEdit();
  },

  applyPresetToActive: (preset) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const current = cloneEdit(prev);
    current.preset_id = preset ? preset.id : null;
    current.preset_name = preset ? preset.name : null;
    current.xmp = preset?.params ? cloneXMP(preset.params) : createDefaultXMP();
    if (preset && current.adjust.preset_amount === 0) {
      current.adjust.preset_amount = 100;
    }
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    const nextRecent = preset
      ? [preset.id, ...get().recentPresetIds.filter((id) => id !== preset.id)].slice(0, 12)
      : get().recentPresetIds;
    if (preset) writeStringList(RECENT_PRESETS_KEY, nextRecent);

    set((s) => {
      const nextPre = { ...s.preAiXmpByPhoto };
      const nextRep = { ...s.autoDevelopByPhoto };
      delete nextPre[activePhotoId];
      delete nextRep[activePhotoId];
      return {
        editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: current },
        recentPresetIds: nextRecent,
        previewPreset: null,
        preAiXmpByPhoto: nextPre,
        autoDevelopByPhoto: nextRep,
        undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
        redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
        saveStatus: 'saving',
      };
    });
    void savePhotoEditToDB(activePhotoId, current).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  applyPresetToAlbum: (preset) => {
    const { photos, editsByPhoto } = get();
    if (photos.length === 0) return;
    const next = { ...editsByPhoto };
    for (const p of photos) {
      const cur = cloneEdit(next[p.id] || createDefaultEdit());
      cur.preset_id = preset ? preset.id : null;
      cur.preset_name = preset ? preset.name : null;
      cur.xmp = preset?.params ? cloneXMP(preset.params) : createDefaultXMP();
      if (preset && cur.adjust.preset_amount === 0) {
        cur.adjust.preset_amount = 100;
      }
      next[p.id] = cur;
    }
    set({ editsByPhoto: next });
    get().showToast(
      preset
        ? `Đã áp preset "${preset.name}" cho toàn bộ ${photos.length} ảnh!`
        : `Đã gỡ preset khỏi toàn bộ ${photos.length} ảnh.`
    );
  },

  applyComboToActive: (combo) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const current = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const { rotate_deg, crop_x, crop_y, crop_w, crop_h } = current.adjust;
    const applied: PhotoEditState = {
      preset_id: combo.preset_id,
      preset_name: combo.preset_name,
      xmp: cloneXMP(combo.xmp),
      adjust: { ...combo.adjust, rotate_deg, crop_x, crop_y, crop_w, crop_h },
      beauty: {
        ...combo.beauty,
        manual_faces: current.beauty.manual_faces || [],
        excluded_faces: current.beauty.excluded_faces || [],
        unselected_faces: current.beauty.unselected_faces || [],
      },
      enhance: { ...combo.enhance },
      masks: current.masks || [],
    };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: applied } });
  },

  applyComboToAlbum: (combo) => {
    const { photos, editsByPhoto } = get();
    if (photos.length === 0) return;
    const next = { ...editsByPhoto };
    for (const p of photos) {
      const cur = cloneEdit(next[p.id] || createDefaultEdit());
      const { rotate_deg, crop_x, crop_y, crop_w, crop_h } = cur.adjust;
      next[p.id] = {
        preset_id: combo.preset_id,
        preset_name: combo.preset_name,
        xmp: cloneXMP(combo.xmp),
        adjust: { ...combo.adjust, rotate_deg, crop_x, crop_y, crop_w, crop_h },
        beauty: {
          ...combo.beauty,
          manual_faces: cur.beauty.manual_faces || [],
          excluded_faces: cur.beauty.excluded_faces || [],
          unselected_faces: cur.beauty.unselected_faces || [],
        },
        enhance: { ...combo.enhance },
        masks: cur.masks || [],
      };
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã áp Combo "${combo.name}" cho toàn bộ ${photos.length} ảnh!`);
  },

  updateActiveXMP: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.xmp = { ...cur.xmp, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveHSL: (kind, channel, val) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.xmp = {
      ...cur.xmp,
      [kind]: { ...cur.xmp[kind], [channel]: val },
    };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveAdjust: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.adjust = { ...cur.adjust, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveBeauty: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.beauty = { ...cur.beauty, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateActiveEnhance: (patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.enhance = { ...cur.enhance, ...patch };
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur }, saveStatus: 'saving' });
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  resetActiveEdit: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const def = createDefaultEdit();
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => {
      const nextPre = { ...s.preAiXmpByPhoto };
      const nextRep = { ...s.autoDevelopByPhoto };
      delete nextPre[activePhotoId];
      delete nextRep[activePhotoId];
      return {
        editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: def },
        preAiXmpByPhoto: nextPre,
        autoDevelopByPhoto: nextRep,
        selectedMaskId: null,
        activeMaskTool: null,
        undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
        redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      };
    });
    void savePhotoEditToDB(activePhotoId, def);
    get().showToast('Đã đặt lại ảnh hiện tại về gốc.');
  },

  undoActiveEdit: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, redoStackByPhoto } = get();
    if (!activePhotoId) return;
    const stack = undoStackByPhoto[activePhotoId] || [];
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    const current = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const nextRedo = [...(redoStackByPhoto[activePhotoId] || []).slice(-19), current];
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cloneEdit(previous) },
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: stack.slice(0, -1) },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: nextRedo },
    }));
    void savePhotoEditToDB(activePhotoId, previous);
    get().showToast('Đã hoàn tác (Undo).');
  },

  redoActiveEdit: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, redoStackByPhoto } = get();
    if (!activePhotoId) return;
    const rStack = redoStackByPhoto[activePhotoId] || [];
    if (rStack.length === 0) return;
    const restored = rStack[rStack.length - 1];
    const current = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const nextUndo = [...(undoStackByPhoto[activePhotoId] || []).slice(-19), current];
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cloneEdit(restored) },
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: nextUndo },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: rStack.slice(0, -1) },
    }));
    void savePhotoEditToDB(activePhotoId, restored);
    get().showToast('Đã làm lại (Redo).');
  },

  setAutoDevelopReport: (photoId, report) => {
    set((s) => ({
      autoDevelopByPhoto: { ...s.autoDevelopByPhoto, [photoId]: report },
    }));
  },

  applyAutoDevelopReport: (photoId, report, intensityPct = 100) => {
    const { editsByPhoto, preAiXmpByPhoto, undoStackByPhoto } = get();
    const prev = cloneEdit(editsByPhoto[photoId] || createDefaultEdit());
    // Snapshot clean pre-AI baseline once so switching AI modes NEVER double-stacks!
    const basePreAi = preAiXmpByPhoto[photoId] ? cloneXMP(preAiXmpByPhoto[photoId]) : cloneXMP(prev.xmp);
    const cur = cloneEdit(prev);
    cur.xmp = mergeAutoDevelopIntoXMP(basePreAi, report.appliedParams, true, intensityPct);
    const prevStack = (undoStackByPhoto[photoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [photoId]: cur },
      preAiXmpByPhoto: { ...s.preAiXmpByPhoto, [photoId]: basePreAi },
      aiIntensityByPhoto: { ...s.aiIntensityByPhoto, [photoId]: intensityPct },
      autoDevelopByPhoto: { ...s.autoDevelopByPhoto, [photoId]: report },
      undoStackByPhoto: { ...s.undoStackByPhoto, [photoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [photoId]: [] },
    }));
    void savePhotoEditToDB(photoId, cur);
  },

  setAiIntensity: (photoId, intensityPct) => {
    const { editsByPhoto, preAiXmpByPhoto, autoDevelopByPhoto } = get();
    const report = autoDevelopByPhoto[photoId];
    if (!report) return;
    const cur = cloneEdit(editsByPhoto[photoId] || createDefaultEdit());
    const basePreAi = preAiXmpByPhoto[photoId] || createDefaultXMP();
    cur.xmp = mergeAutoDevelopIntoXMP(basePreAi, report.appliedParams, true, intensityPct);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [photoId]: cur },
      aiIntensityByPhoto: { ...s.aiIntensityByPhoto, [photoId]: intensityPct },
    }));
    void savePhotoEditToDB(photoId, cur);
  },

  removeAiAutoDevelop: (photoId) => {
    const { editsByPhoto, preAiXmpByPhoto, undoStackByPhoto } = get();
    const basePreAi = preAiXmpByPhoto[photoId];
    if (!basePreAi) return;
    const prev = cloneEdit(editsByPhoto[photoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.xmp = cloneXMP(basePreAi);
    const prevStack = (undoStackByPhoto[photoId] || []).slice(-19);
    set((s) => {
      const nextPre = { ...s.preAiXmpByPhoto };
      const nextRep = { ...s.autoDevelopByPhoto };
      delete nextPre[photoId];
      delete nextRep[photoId];
      return {
        editsByPhoto: { ...s.editsByPhoto, [photoId]: cur },
        preAiXmpByPhoto: nextPre,
        autoDevelopByPhoto: nextRep,
        undoStackByPhoto: { ...s.undoStackByPhoto, [photoId]: [...prevStack, prev] },
        redoStackByPhoto: { ...s.redoStackByPhoto, [photoId]: [] },
      };
    });
    void savePhotoEditToDB(photoId, cur);
    get().showToast('Đã gỡ lớp cân màu AI, khôi phục trạng thái trước đó.');
  },

  resetPhotoEdit: (photoId) => {
    const { editsByPhoto } = get();
    const def = createDefaultEdit();
    set({ editsByPhoto: { ...editsByPhoto, [photoId]: def } });
    void savePhotoEditToDB(photoId, def);
    get().showToast('Đã đặt lại ảnh về gốc.');
  },

  setPhotoAnalysis: (photoId, result) => {
    set((s) => ({
      analysisByPhoto: { ...s.analysisByPhoto, [photoId]: result },
    }));
  },

  applyAnalysisDeltasToPhoto: (photoId, result) => {
    const { editsByPhoto } = get();
    const cur = cloneEdit(editsByPhoto[photoId] || createDefaultEdit());
    const d = result.deltas;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    cur.xmp = {
      ...cur.xmp,
      exposure: Number(clamp(cur.xmp.exposure + d.exposure, -3, 3).toFixed(2)),
      temp: Math.round(clamp(cur.xmp.temp + d.temp, -100, 100)),
      tint: Math.round(clamp(cur.xmp.tint + d.tint, -100, 100)),
      contrast: Math.round(clamp(cur.xmp.contrast + d.contrast, -100, 100)),
      highlights: Math.round(clamp(cur.xmp.highlights + d.highlights, -100, 100)),
      shadows: Math.round(clamp(cur.xmp.shadows + d.shadows, -100, 100)),
      whites: Math.round(clamp(cur.xmp.whites + d.whites, -100, 100)),
      blacks: Math.round(clamp(cur.xmp.blacks + d.blacks, -100, 100)),
      dehaze: Math.round(clamp(cur.xmp.dehaze + d.dehaze, -100, 100)),
      vibrance: Math.round(clamp(cur.xmp.vibrance + d.vibrance, -100, 100)),
    };
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [photoId]: cur },
      analysisByPhoto: { ...s.analysisByPhoto, [photoId]: result },
    }));
    void savePhotoEditToDB(photoId, cur);
    get().showToast('Đã áp đề xuất cân sáng & màu AI cho ảnh!');
  },

  applyBatchAnalysisResults: (results, matchedToRef) => {
    const { photos, editsByPhoto, analysisByPhoto } = get();
    if (results.length === 0) return;

    const norm = (p: string) => p.replace(/\//g, '\\').toLowerCase();
    const photoByPath = new Map<string, PhotoItem>();
    for (const p of photos) {
      photoByPath.set(norm(p.path), p);
    }

    const nextEdits = { ...editsByPhoto };
    const nextAnalysis = { ...analysisByPhoto };
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    let appliedCount = 0;

    for (const res of results) {
      const photo = photoByPath.get(norm(res.image_path));
      if (!photo) continue;
      const cur = cloneEdit(nextEdits[photo.id] || createDefaultEdit());
      const d = res.deltas;
      cur.xmp = {
        ...cur.xmp,
        exposure: Number(clamp(cur.xmp.exposure + d.exposure, -3, 3).toFixed(2)),
        temp: Math.round(clamp(cur.xmp.temp + d.temp, -100, 100)),
        tint: Math.round(clamp(cur.xmp.tint + d.tint, -100, 100)),
        contrast: Math.round(clamp(cur.xmp.contrast + d.contrast, -100, 100)),
        highlights: Math.round(clamp(cur.xmp.highlights + d.highlights, -100, 100)),
        shadows: Math.round(clamp(cur.xmp.shadows + d.shadows, -100, 100)),
        whites: Math.round(clamp(cur.xmp.whites + d.whites, -100, 100)),
        blacks: Math.round(clamp(cur.xmp.blacks + d.blacks, -100, 100)),
        dehaze: Math.round(clamp(cur.xmp.dehaze + d.dehaze, -100, 100)),
        vibrance: Math.round(clamp(cur.xmp.vibrance + d.vibrance, -100, 100)),
      };
      nextEdits[photo.id] = cur;
      nextAnalysis[photo.id] = res;
      void savePhotoEditToDB(photo.id, cur);
      appliedCount++;
    }

    set({ editsByPhoto: nextEdits, analysisByPhoto: nextAnalysis });
    get().showToast(
      matchedToRef
        ? `Đã khớp sáng & màu theo ảnh mẫu cho ${appliedCount} ảnh trong Album!`
        : `Đã phân tích & tự động cân chỉnh riêng từng ảnh cho ${appliedCount} ảnh!`
    );
  },

  syncActiveToAlbum: () => {
    const { activePhotoId, photos, editsByPhoto } = get();
    if (!activePhotoId || photos.length === 0) return;
    const src = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const next = { ...editsByPhoto };
    for (const p of photos) {
      const existing = next[p.id] || createDefaultEdit();
      next[p.id] = {
        preset_id: src.preset_id,
        preset_name: src.preset_name,
        xmp: cloneXMP(src.xmp),
        adjust: {
          ...src.adjust,
          rotate_deg: existing.adjust.rotate_deg,
          crop_x: existing.adjust.crop_x,
          crop_y: existing.adjust.crop_y,
          crop_w: existing.adjust.crop_w,
          crop_h: existing.adjust.crop_h,
        },
        beauty: {
          ...src.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        },
        enhance: { ...src.enhance },
        masks: (src.masks || []).map(cloneMask),
      };
      void savePhotoEditToDB(p.id, next[p.id]);
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã đồng bộ toàn bộ cài đặt màu & AI cho ${photos.length} ảnh!`);
  },

  copyActiveEdit: () => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    set({ clipboardEdit: cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit()) });
    get().showToast('Đã sao chép cài đặt ảnh.');
  },

  pasteEditToSelected: () => {
    const { clipboardEdit, selectedPhotoIds, editsByPhoto } = get();
    if (!clipboardEdit || selectedPhotoIds.length === 0) return;
    const next = { ...editsByPhoto };
    for (const id of selectedPhotoIds) {
      const existing = next[id] || createDefaultEdit();
      next[id] = {
        preset_id: clipboardEdit.preset_id,
        preset_name: clipboardEdit.preset_name,
        xmp: cloneXMP(clipboardEdit.xmp),
        adjust: {
          ...clipboardEdit.adjust,
          rotate_deg: existing.adjust.rotate_deg,
          crop_x: existing.adjust.crop_x,
          crop_y: existing.adjust.crop_y,
          crop_w: existing.adjust.crop_w,
          crop_h: existing.adjust.crop_h,
        },
        beauty: {
          ...clipboardEdit.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        },
        enhance: { ...clipboardEdit.enhance },
        masks: (clipboardEdit.masks || []).map(cloneMask),
      };
      void savePhotoEditToDB(id, next[id]);
    }
    set({ editsByPhoto: next });
    get().showToast(`Đã dán cài đặt cho ${selectedPhotoIds.length} ảnh đã chọn.`, 'success');
  },

  pasteEditCategoriesToSelected: (categories) => {
    const { clipboardEdit, selectedPhotoIds, editsByPhoto } = get();
    if (!clipboardEdit || selectedPhotoIds.length === 0) return;
    const next = { ...editsByPhoto };
    for (const id of selectedPhotoIds) {
      const existing = cloneEdit(next[id] || createDefaultEdit());
      if (categories.preset) {
        existing.preset_id = clipboardEdit.preset_id;
        existing.preset_name = clipboardEdit.preset_name;
        existing.adjust.preset_amount = clipboardEdit.adjust.preset_amount;
      }
      if (categories.toneColor) {
        existing.xmp = {
          ...existing.xmp,
          auto_tone: clipboardEdit.xmp.auto_tone,
          convert_to_grayscale: clipboardEdit.xmp.convert_to_grayscale,
          temp: clipboardEdit.xmp.temp,
          tint: clipboardEdit.xmp.tint,
          exposure: clipboardEdit.xmp.exposure,
          contrast: clipboardEdit.xmp.contrast,
          highlights: clipboardEdit.xmp.highlights,
          shadows: clipboardEdit.xmp.shadows,
          whites: clipboardEdit.xmp.whites,
          blacks: clipboardEdit.xmp.blacks,
          vibrance: clipboardEdit.xmp.vibrance,
          saturation: clipboardEdit.xmp.saturation,
          parametric_shadows: clipboardEdit.xmp.parametric_shadows,
          parametric_darks: clipboardEdit.xmp.parametric_darks,
          parametric_lights: clipboardEdit.xmp.parametric_lights,
          parametric_highlights: clipboardEdit.xmp.parametric_highlights,
          tone_curve_rgb: clipboardEdit.xmp.tone_curve_rgb.map(([x, y]) => [x, y]),
          tone_curve_red: clipboardEdit.xmp.tone_curve_red.map(([x, y]) => [x, y]),
          tone_curve_green: clipboardEdit.xmp.tone_curve_green.map(([x, y]) => [x, y]),
          tone_curve_blue: clipboardEdit.xmp.tone_curve_blue.map(([x, y]) => [x, y]),
        };
      }
      if (categories.hslGrading) {
        existing.xmp = {
          ...existing.xmp,
          hsl_hue: { ...clipboardEdit.xmp.hsl_hue },
          hsl_sat: { ...clipboardEdit.xmp.hsl_sat },
          hsl_lum: { ...clipboardEdit.xmp.hsl_lum },
          split_shadow_hue: clipboardEdit.xmp.split_shadow_hue,
          split_shadow_sat: clipboardEdit.xmp.split_shadow_sat,
          split_highlight_hue: clipboardEdit.xmp.split_highlight_hue,
          split_highlight_sat: clipboardEdit.xmp.split_highlight_sat,
          split_balance: clipboardEdit.xmp.split_balance,
          cg_midtone_hue: clipboardEdit.xmp.cg_midtone_hue,
          cg_midtone_sat: clipboardEdit.xmp.cg_midtone_sat,
          shadow_tint: clipboardEdit.xmp.shadow_tint,
          cal_red_hue: clipboardEdit.xmp.cal_red_hue,
          cal_red_sat: clipboardEdit.xmp.cal_red_sat,
          cal_green_hue: clipboardEdit.xmp.cal_green_hue,
          cal_green_sat: clipboardEdit.xmp.cal_green_sat,
          cal_blue_hue: clipboardEdit.xmp.cal_blue_hue,
          cal_blue_sat: clipboardEdit.xmp.cal_blue_sat,
        };
      }
      if (categories.detail) {
        existing.xmp = {
          ...existing.xmp,
          texture: clipboardEdit.xmp.texture,
          clarity: clipboardEdit.xmp.clarity,
          dehaze: clipboardEdit.xmp.dehaze,
          sharpness: clipboardEdit.xmp.sharpness,
          sharpen_edge_masking: clipboardEdit.xmp.sharpen_edge_masking,
          vignette_amount: clipboardEdit.xmp.vignette_amount,
        };
      }
      if (categories.beauty) {
        existing.beauty = {
          ...clipboardEdit.beauty,
          manual_faces: existing.beauty.manual_faces || [],
          excluded_faces: existing.beauty.excluded_faces || [],
          unselected_faces: existing.beauty.unselected_faces || [],
        };
      }
      if (categories.enhance) {
        existing.enhance = { ...clipboardEdit.enhance };
      }
      if (categories.masks) {
        existing.masks = (clipboardEdit.masks || []).map(cloneMask);
      }
      next[id] = existing;
      void savePhotoEditToDB(id, existing);
    }
    set({ editsByPhoto: next, saveStatus: 'saved', lastSavedAt: Date.now() });
    get().showToast(`Đã dán nhóm chỉnh sửa đã chọn cho ${selectedPhotoIds.length} ảnh.`, 'success');
  },

  setCompareMode: (v) => set({ compareMode: v }),
  setShowFaceBoxes: (v) => set((s) => ({ showFaceBoxes: v, manualFaceMode: v ? s.manualFaceMode : false })),
  setManualFaceMode: (v) =>
    set((s) => ({
      manualFaceMode: v,
      showFaceBoxes: v ? true : s.showFaceBoxes,
      cropMode: v ? false : s.cropMode,
    })),

  addManualFace: (box) => {
    const { activePhotoId, editsByPhoto, detectedFaces } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const newBox: FaceBox = { x: box.x, y: box.y, w: box.w, h: box.h, is_manual: true, selected: true };
    cur.beauty.manual_faces = [...(cur.beauty.manual_faces || []), newBox];
    set({
      editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur },
      detectedFaces: [...detectedFaces, newBox],
    });
    void savePhotoEditToDB(activePhotoId, cur);
    get().showToast('Đã thêm vùng khuôn mặt thủ công.');
  },

  toggleFaceSelected: (box) => {
    const { activePhotoId, editsByPhoto, detectedFaces } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const unsel = cur.beauty.unselected_faces || [];
    const matchBox = (a: FaceBox, b: FaceBox) =>
      Math.abs(a.x - b.x) < 0.04 && Math.abs(a.y - b.y) < 0.04;

    const currentlyUnselected = box.selected === false || unsel.some((u) => matchBox(u, box));
    if (currentlyUnselected) {
      cur.beauty.unselected_faces = unsel.filter((u) => !matchBox(u, box));
    } else {
      cur.beauty.unselected_faces = [...unsel, { x: box.x, y: box.y, w: box.w, h: box.h }];
    }
    const nextFaces = detectedFaces.map((f) =>
      matchBox(f, box) ? { ...f, selected: currentlyUnselected } : f
    );
    set({
      editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur },
      detectedFaces: nextFaces,
    });
    void savePhotoEditToDB(activePhotoId, cur);
  },

  selectOnlyFace: (box) => {
    const { activePhotoId, editsByPhoto, detectedFaces } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const matchBox = (a: FaceBox, b: FaceBox) =>
      Math.abs(a.x - b.x) < 0.04 && Math.abs(a.y - b.y) < 0.04;
    cur.beauty.unselected_faces = detectedFaces
      .filter((f) => !matchBox(f, box))
      .map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h }));
    const nextFaces = detectedFaces.map((f) => ({ ...f, selected: matchBox(f, box) }));
    set({
      editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur },
      detectedFaces: nextFaces,
      showFaceBoxes: true,
    });
    void savePhotoEditToDB(activePhotoId, cur);
    get().showToast('Chỉ áp dụng AI cho khuôn mặt vừa chọn.');
  },

  selectAllDetectedFaces: () => {
    const { activePhotoId, editsByPhoto, detectedFaces } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.beauty.unselected_faces = [];
    set({
      editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur },
      detectedFaces: detectedFaces.map((f) => ({ ...f, selected: true })),
    });
    void savePhotoEditToDB(activePhotoId, cur);
    get().showToast('Đã chọn chỉnh sửa tất cả khuôn mặt.');
  },

  removeOrExcludeFace: (box) => {
    const { activePhotoId, editsByPhoto, detectedFaces } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const matchBox = (a: FaceBox, b: FaceBox) =>
      Math.abs(a.x - b.x) < 0.035 &&
      Math.abs(a.y - b.y) < 0.035 &&
      Math.abs(a.w - b.w) < 0.04 &&
      Math.abs(a.h - b.h) < 0.04;

    if (box.is_manual) {
      cur.beauty.manual_faces = (cur.beauty.manual_faces || []).filter((m) => !matchBox(m, box));
      get().showToast('Đã xóa khung mặt thủ công.');
    } else {
      cur.beauty.excluded_faces = [
        ...(cur.beauty.excluded_faces || []),
        { x: box.x, y: box.y, w: box.w, h: box.h },
      ];
      get().showToast('Đã xóa khung nhận diện khuôn mặt.');
    }
    // Optimistically remove the frame from screen in 0 ms!
    const nextFaces = detectedFaces.filter((f) => !matchBox(f, box));
    set({
      editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur },
      detectedFaces: nextFaces,
    });
    void savePhotoEditToDB(activePhotoId, cur);
  },

  resetManualFaces: () => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.beauty.manual_faces = [];
    cur.beauty.excluded_faces = [];
    cur.beauty.unselected_faces = [];
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur } });
    get().showToast('Đã đặt lại nhận diện khuôn mặt về tự động.');
  },

  setCropMode: (v) =>
    set((s) => ({
      cropMode: v,
      manualFaceMode: v ? false : s.manualFaceMode,
      activeMaskTool: v ? null : s.activeMaskTool,
    })),

  setActiveMaskTool: (tool) =>
    set((s) => ({
      activeMaskTool: tool,
      cropMode: tool ? false : s.cropMode,
      manualFaceMode: tool ? false : s.manualFaceMode,
    })),

  setSelectedMaskId: (id) => set({ selectedMaskId: id }),

  setShowMaskOverlay: (v) => set({ showMaskOverlay: v }),

  pushActiveUndoSnapshot: () => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
    }));
  },

  addLocalMask: (type, geometry) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return null;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    const labelByType: Record<MaskType, string> = {
      radial: 'Vùng tròn / Elip',
      rectangle: 'Vùng chữ nhật',
      linear: 'Chuyển sắc tuyến tính',
    };
    const count = cur.masks.length + 1;
    const newMask: LocalMask = {
      id: `mask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: `${labelByType[type]} ${count}`,
      type,
      enabled: true,
      visible: true,
      inverted: false,
      opacity: 100,
      feather: 50,
      show_overlay: true,
      geometry: { ...createDefaultMaskGeometry(type), ...(geometry || {}) },
      adjustments: createDefaultMaskAdjustments(),
    };
    cur.masks = [...cur.masks, newMask];
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedMaskId: newMask.id,
      activeMaskTool: null,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    return newMask;
  },

  updateLocalMask: (maskId, patch, pushUndo = false) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.map((m) => (m.id === maskId ? { ...m, ...patch } : m));
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      ...(pushUndo
        ? {
            undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
            redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
          }
        : {}),
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateLocalMaskGeometry: (maskId, patch, pushUndo = false) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.map((m) =>
      m.id === maskId ? { ...m, geometry: { ...m.geometry, ...patch } } : m
    );
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      ...(pushUndo
        ? {
            undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
            redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
          }
        : {}),
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  updateLocalMaskAdjustments: (maskId, patch, pushUndo = false) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.map((m) =>
      m.id === maskId ? { ...m, adjustments: { ...m.adjustments, ...patch } } : m
    );
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      ...(pushUndo
        ? {
            undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
            redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
          }
        : {}),
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  duplicateLocalMask: (maskId) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const src = prev.masks.find((m) => m.id === maskId);
    if (!src) return;
    const cur = cloneEdit(prev);
    const copy = cloneMask(src);
    copy.id = `mask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    copy.name = `${src.name} (Bản sao)`;
    copy.geometry.cx = Math.min(0.95, copy.geometry.cx + 0.03);
    copy.geometry.cy = Math.min(0.95, copy.geometry.cy + 0.03);
    cur.masks = [...cur.masks, copy];
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedMaskId: copy.id,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    get().showToast(`Đã nhân bản mặt nạ "${src.name}".`);
  },

  deleteLocalMask: (maskId) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, selectedMaskId } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const targetMask = prev.masks.find((m) => m.id === maskId);
    const cur = cloneEdit(prev);
    cur.masks = cur.masks.filter((m) => m.id !== maskId);
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedMaskId: selectedMaskId === maskId ? (cur.masks[0]?.id ?? null) : selectedMaskId,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    get().showToast(
      targetMask
        ? `Đã xóa mặt nạ "${targetMask.name}" (Ctrl+Z để hoàn tác).`
        : 'Đã xóa mặt nạ (Ctrl+Z để hoàn tác).'
    );
  },
  setDetectedFaces: (faces, elapsedMs) => set({ detectedFaces: faces, renderElapsedMs: elapsedMs }),
  setHistogram: (h) => set({ histogram: h }),
  setCustomLUTs: (luts) => set({ customLUTs: luts }),
  addCustomLUT: (lut) => {
    set((s) => ({
      customLUTs: [lut, ...s.customLUTs.filter((x) => x.id !== lut.id)],
      activeLutId: lut.id,
    }));
    void saveLUTToDB({
      id: lut.id,
      name: lut.name,
      size: lut.size,
      data: lut.floatData,
      createdAt: Date.now(),
    });
  },
  removeCustomLUT: (id) => {
    set((s) => ({
      customLUTs: s.customLUTs.filter((x) => x.id !== id),
      activeLutId: s.activeLutId === id ? null : s.activeLutId,
    }));
    void deleteLUTFromDB(id);
  },
  setActiveLutId: (id) => set({ activeLutId: id }),
  setLutStrength: (v) => set({ lutStrength: v }),

  setPointColorEyedropperActive: (v) =>
    set((s) => ({
      pointColorEyedropperActive: v,
      cropMode: v ? false : s.cropMode,
      manualFaceMode: v ? false : s.manualFaceMode,
      activeMaskTool: v ? null : s.activeMaskTool,
    })),

  setSelectedPointColorId: (id) => set({ selectedPointColorId: id }),

  addPointColorSwatch: (swatch) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto } = get();
    if (!activePhotoId) return null;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    const list = [...(cur.xmp.point_colors || [])];
    if (list.length >= 8) {
      get().showToast('Tối đa 8 mẫu Điểm màu cho mỗi ảnh.', 'warning');
      return null;
    }
    const created: PointColorSwatch = {
      id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: swatch.name || `Màu ${list.length + 1}`,
      enabled: swatch.enabled ?? true,
      src_hue: swatch.src_hue,
      src_sat: swatch.src_sat,
      src_lum: swatch.src_lum,
      hue_shift: swatch.hue_shift ?? 0,
      sat_shift: swatch.sat_shift ?? 0,
      lum_shift: swatch.lum_shift ?? 0,
      hue_range: swatch.hue_range ?? 50,
      sat_range: swatch.sat_range ?? 50,
      lum_range: swatch.lum_range ?? 50,
    };
    list.push(created);
    cur.xmp.point_colors = list;
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedPointColorId: created.id,
      pointColorEyedropperActive: false,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
    return created;
  },

  updatePointColorSwatch: (id, patch) => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.xmp.point_colors = (cur.xmp.point_colors || []).map((pc) =>
      pc.id === id ? { ...pc, ...patch } : pc
    );
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  deletePointColorSwatch: (id) => {
    const { activePhotoId, editsByPhoto, undoStackByPhoto, selectedPointColorId } = get();
    if (!activePhotoId) return;
    const prev = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    const cur = cloneEdit(prev);
    cur.xmp.point_colors = (cur.xmp.point_colors || []).filter((pc) => pc.id !== id);
    const prevStack = (undoStackByPhoto[activePhotoId] || []).slice(-19);
    set((s) => ({
      editsByPhoto: { ...s.editsByPhoto, [activePhotoId]: cur },
      selectedPointColorId:
        selectedPointColorId === id ? cur.xmp.point_colors?.[0]?.id ?? null : selectedPointColorId,
      undoStackByPhoto: { ...s.undoStackByPhoto, [activePhotoId]: [...prevStack, prev] },
      redoStackByPhoto: { ...s.redoStackByPhoto, [activePhotoId]: [] },
      saveStatus: 'saving',
    }));
    void savePhotoEditToDB(activePhotoId, cur).finally(() =>
      set({ saveStatus: 'saved', lastSavedAt: Date.now() })
    );
  },

  setSoftProofEnabled: (v) => set({ softProofEnabled: v }),
  setSoftProofProfile: (p) => set({ softProofProfile: p }),
  setSoftProofGamutWarning: (v) => set({ softProofGamutWarning: v }),
  setAssumedInputProfile: (p) => set({ assumedInputProfile: p }),
  setActiveColorProfileInfo: (info) => set({ activeColorProfileInfo: info }),

  showToast: (msg, variant) => {
    const inferred: ToastVariant =
      variant ??
      (/^(lỗi|không thể|thất bại)/i.test(msg)
        ? 'error'
        : /^(cảnh báo|chú ý|vui lòng)/i.test(msg)
        ? 'warning'
        : /^(đã |hoàn tất|khôi phục)/i.test(msg)
        ? 'success'
        : 'info');
    set({ toastMessage: msg, toastVariant: inferred });
    setTimeout(() => {
      if (get().toastMessage === msg) {
        set({ toastMessage: null });
      }
    }, 3200);
  },

  setExportModalOpen: (v) => set({ exportModalOpen: v }),
  setSettingsModalOpen: (v) => set({ settingsModalOpen: v }),
  setShortcutsModalOpen: (v) => set({ shortcutsModalOpen: v }),
  setExportProgress: (ev) => set({ exportProgress: ev }),
  setAutoDevelopProgress: (ev) => set({ autoDevelopProgress: ev }),
}));

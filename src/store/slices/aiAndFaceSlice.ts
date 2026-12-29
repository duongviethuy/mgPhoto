/**
 * AI & Face Detection Slice — Quản lý trạng thái kết nối backend, danh mục mô hình AI,
 * tiến trình tải model, báo cáo Tự động cân chỉnh (Auto-Develop) theo ảnh
 * và quản lý khung nhận diện / chọn / loại trừ khuôn mặt.
 *
 * NOTE:
 * - `preAiXmpByPhoto` lưu lại snapshot gốc trước khi chạy AI để việc đổi mức độ AI
 *   hoặc kéo thanh cường độ AI không bao giờ cộng dồn sai lệch (double-stacking).
 * - Các thao tác trên khuôn mặt cập nhật lạc quan (optimistic UI) trong 0ms rồi mới lưu DB.
 */
import { mergeAutoDevelopIntoXMP } from '../../ai/types';
import {
  FaceBox,
  PhotoItem,
  cloneXMP,
  createDefaultEdit,
  createDefaultXMP,
} from '../../types';
import { SliceCreator, cloneEdit, savePhotoEditNow, scheduleSavePhotoEdit } from './types';

export type AiAndFaceSlice = Pick<
  import('./types').AppStore,
  | 'backendReady'
  | 'gpuInfo'
  | 'aiCategories'
  | 'aiModels'
  | 'activeModels'
  | 'analysisByPhoto'
  | 'autoDevelopByPhoto'
  | 'preAiXmpByPhoto'
  | 'aiIntensityByPhoto'
  | 'showFaceBoxes'
  | 'manualFaceMode'
  | 'detectedFaces'
  | 'renderElapsedMs'
  | 'setBackendReady'
  | 'setAICatalog'
  | 'updateModelProgress'
  | 'setPhotoAnalysis'
  | 'applyAnalysisDeltasToPhoto'
  | 'applyBatchAnalysisResults'
  | 'setAutoDevelopReport'
  | 'applyAutoDevelopReport'
  | 'setAiIntensity'
  | 'removeAiAutoDevelop'
  | 'setShowFaceBoxes'
  | 'setManualFaceMode'
  | 'addManualFace'
  | 'toggleFaceSelected'
  | 'selectOnlyFace'
  | 'selectAllDetectedFaces'
  | 'removeOrExcludeFace'
  | 'resetManualFaces'
  | 'setDetectedFaces'
>;

export const createAiAndFaceSlice: SliceCreator<AiAndFaceSlice> = (set, get) => ({
  backendReady: false,
  gpuInfo: null,
  aiCategories: [],
  aiModels: [],
  activeModels: {},

  analysisByPhoto: {},
  autoDevelopByPhoto: {},
  preAiXmpByPhoto: {},
  aiIntensityByPhoto: {},

  showFaceBoxes: false,
  manualFaceMode: false,
  detectedFaces: [],
  renderElapsedMs: 0,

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
    savePhotoEditNow(photoId, cur);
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
      savePhotoEditNow(photo.id, cur);
      appliedCount++;
    }

    set({ editsByPhoto: nextEdits, analysisByPhoto: nextAnalysis });
    get().showToast(
      matchedToRef
        ? `Đã khớp sáng & màu theo ảnh mẫu cho ${appliedCount} ảnh trong Album!`
        : `Đã phân tích & tự động cân chỉnh riêng từng ảnh cho ${appliedCount} ảnh!`
    );
  },

  setAutoDevelopReport: (photoId, report) => {
    set((s) => ({
      autoDevelopByPhoto: { ...s.autoDevelopByPhoto, [photoId]: report },
    }));
  },

  applyAutoDevelopReport: (photoId, report, intensityPct = 100) => {
    const { editsByPhoto, preAiXmpByPhoto, undoStackByPhoto } = get();
    const prev = cloneEdit(editsByPhoto[photoId] || createDefaultEdit());
    // Lưu nền trước AI đúng 1 lần để đổi chế độ AI không bao giờ cộng dồn tham số
    const basePreAi = preAiXmpByPhoto[photoId]
      ? cloneXMP(preAiXmpByPhoto[photoId])
      : cloneXMP(prev.xmp);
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
    savePhotoEditNow(photoId, cur);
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
    scheduleSavePhotoEdit(photoId, cur);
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
    savePhotoEditNow(photoId, cur);
    get().showToast('Đã gỡ lớp cân màu AI, khôi phục trạng thái trước đó.');
  },

  setShowFaceBoxes: (v) =>
    set((s) => ({ showFaceBoxes: v, manualFaceMode: v ? s.manualFaceMode : false })),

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
    const newBox: FaceBox = {
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      is_manual: true,
      selected: true,
    };
    cur.beauty.manual_faces = [...(cur.beauty.manual_faces || []), newBox];
    set({
      editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur },
      detectedFaces: [...detectedFaces, newBox],
    });
    savePhotoEditNow(activePhotoId, cur);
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
    savePhotoEditNow(activePhotoId, cur);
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
    savePhotoEditNow(activePhotoId, cur);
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
    savePhotoEditNow(activePhotoId, cur);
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
    const nextFaces = detectedFaces.filter((f) => !matchBox(f, box));
    set({
      editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur },
      detectedFaces: nextFaces,
    });
    savePhotoEditNow(activePhotoId, cur);
  },

  resetManualFaces: () => {
    const { activePhotoId, editsByPhoto } = get();
    if (!activePhotoId) return;
    const cur = cloneEdit(editsByPhoto[activePhotoId] || createDefaultEdit());
    cur.beauty.manual_faces = [];
    cur.beauty.excluded_faces = [];
    cur.beauty.unselected_faces = [];
    set({ editsByPhoto: { ...editsByPhoto, [activePhotoId]: cur } });
    savePhotoEditNow(activePhotoId, cur);
    get().showToast('Đã đặt lại nhận diện khuôn mặt về tự động.');
  },

  setDetectedFaces: (faces, elapsedMs) => set({ detectedFaces: faces, renderElapsedMs: elapsedMs }),
});

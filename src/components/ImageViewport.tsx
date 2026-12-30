/**
 * Vùng hiển thị ảnh trung tâm (`ImageViewport`) — lõi hiển thị WebGL2 120 FPS.
 *
 * NOTE (Kiến trúc & Tối ưu đa thiết bị):
 * - Các phần UI phụ đã tách riêng vào `src/components/viewport/`:
 *   `ViewportEmptyState`, `ViewportCropToolbar`, `ViewportMaskOverlay`,
 *   `ViewportFaceOverlay`, `ViewportStatusBar`.
 * - Tích hợp `getDeviceProfile()` để tự động thích ứng phần cứng:
 *   1. Giới hạn kích thước texture preview theo `min(gl.MAX_TEXTURE_SIZE, profile.maxPreviewTextureEdge)`
 *      tránh tràn VRAM trên máy RAM/GPU thấp khi mở ảnh 45MP+.
 *   2. Debounce nâng độ phân giải khi phóng to theo `profile.zoomUpgradeDebounceMs`.
 *   3. Throttle lời gọi `sampleHistogramPixels()` (đọc lại pixel GPU -> Web Worker) theo
 *      `profile.histogramIntervalMs` kèm trailing flush khi nhả chuột, loại bỏ giật khung hình
 *      khi kéo thanh trượt trên GPU tích hợp / laptop mỏng nhẹ.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, PlusSquare } from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import { samplePointColorFromSrgb } from '../engine/colorScience';
import { getDeviceProfile } from '../engine/deviceProfile';
import {
  computeFillScale,
  computeFitScale,
  computeRequiredPreviewEdge,
  previewImageCache,
  ZoomMode,
} from '../engine/resolutionLoader';
import { WebGLColorEngine } from '../engine/webglColorEngine';
import { readSynchronousPreferences } from '../store/preferences';
import { useAppStore } from '../store/useAppStore';
import { createDefaultEdit, FaceBox, LocalMask, MaskGeometry } from '../types';
import {
  CropGuideType,
  ViewportCropGuideOverlay,
  ViewportCropToolbar,
} from './viewport/ViewportCropToolbar';
import { ViewportEmptyState } from './viewport/ViewportEmptyState';
import { ViewportFaceOverlay } from './viewport/ViewportFaceOverlay';
import { MaskDragKind, ViewportMaskOverlay } from './viewport/ViewportMaskOverlay';
import { ViewportStatusBar } from './viewport/ViewportStatusBar';

const EMPTY_EDIT = createDefaultEdit();

export const ImageViewport: React.FC = () => {
  // Selector chọn lọc: không re-render khi toast, lịch sử hay tiến trình nền thay đổi
  const photos = useAppStore((s) => s.photos);
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const activeEdit = useAppStore((s) =>
    activePhotoId ? s.editsByPhoto[activePhotoId] || EMPTY_EDIT : EMPTY_EDIT
  );
  const previewPreset = useAppStore((s) => s.previewPreset);
  const compareMode = useAppStore((s) => s.compareMode);
  const showFaceBoxes = useAppStore((s) => s.showFaceBoxes);
  const manualFaceMode = useAppStore((s) => s.manualFaceMode);
  const cropMode = useAppStore((s) => s.cropMode);
  const activeMaskTool = useAppStore((s) => s.activeMaskTool);
  const selectedMaskId = useAppStore((s) => s.selectedMaskId);
  const showMaskOverlay = useAppStore((s) => s.showMaskOverlay);
  const pointColorEyedropperActive = useAppStore((s) => s.pointColorEyedropperActive);
  const softProofEnabled = useAppStore((s) => s.softProofEnabled);
  const softProofProfile = useAppStore((s) => s.softProofProfile);
  const softProofGamutWarning = useAppStore((s) => s.softProofGamutWarning);
  const assumedInputProfile = useAppStore((s) => s.assumedInputProfile);
  const detectedFaces = useAppStore((s) => s.detectedFaces);
  const renderElapsedMs = useAppStore((s) => s.renderElapsedMs);
  const customLUTs = useAppStore((s) => s.customLUTs);
  const activeLutId = useAppStore((s) => s.activeLutId);
  const lutStrength = useAppStore((s) => s.lutStrength);

  const setAlbum = useAppStore((s) => s.setAlbum);
  const addPhotos = useAppStore((s) => s.addPhotos);
  const setDetectedFaces = useAppStore((s) => s.setDetectedFaces);
  const setHistogram = useAppStore((s) => s.setHistogram);
  const updateActiveAdjust = useAppStore((s) => s.updateActiveAdjust);
  const setCompareMode = useAppStore((s) => s.setCompareMode);
  const setCropMode = useAppStore((s) => s.setCropMode);
  const setManualFaceMode = useAppStore((s) => s.setManualFaceMode);
  const setActiveMaskTool = useAppStore((s) => s.setActiveMaskTool);
  const setSelectedMaskId = useAppStore((s) => s.setSelectedMaskId);
  const setPointColorEyedropperActive = useAppStore((s) => s.setPointColorEyedropperActive);
  const addPointColorSwatch = useAppStore((s) => s.addPointColorSwatch);
  const setActiveColorProfileInfo = useAppStore((s) => s.setActiveColorProfileInfo);
  const pushActiveUndoSnapshot = useAppStore((s) => s.pushActiveUndoSnapshot);
  const addLocalMask = useAppStore((s) => s.addLocalMask);
  const updateLocalMaskGeometry = useAppStore((s) => s.updateLocalMaskGeometry);
  const addManualFace = useAppStore((s) => s.addManualFace);
  const toggleFaceSelected = useAppStore((s) => s.toggleFaceSelected);
  const selectOnlyFace = useAppStore((s) => s.selectOnlyFace);
  const removeOrExcludeFace = useAppStore((s) => s.removeOrExcludeFace);
  const showToast = useAppStore((s) => s.showToast);

  const [histogramEnabled, setHistogramEnabled] = useState(
    () => readSynchronousPreferences().showHistogram
  );
  useEffect(() => {
    const sync = (event: Event) => setHistogramEnabled((event as CustomEvent).detail.showHistogram);
    window.addEventListener('mgphoto-preferences-changed', sync);
    return () => window.removeEventListener('mgphoto-preferences-changed', sync);
  }, []);

  const activePhoto = photos.find((p) => p.id === activePhotoId) || null;
  const deviceProfile = useMemo(() => getDeviceProfile(), []);

  const [imageLoading, setImageLoading] = useState(false);
  const [upgradingHiRes, setUpgradingHiRes] = useState(false);
  const [textureVersion, setTextureVersion] = useState(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [gpuMs, setGpuMs] = useState(0);

  // Tỷ lệ phóng đại thực tính theo pixel gốc (1.0 = 100% 1:1 pixel nguồn)
  const [srcDims, setSrcDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [viewportDims, setViewportDims] = useState<{ width: number; height: number }>({
    width: 960,
    height: 640,
  });
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [scale, setScale] = useState(1);
  const [loadedEdge, setLoadedEdge] = useState(1400);
  const [uploadedDims, setUploadedDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [draftFace, setDraftFace] = useState<FaceBox | null>(null);
  const [draftMask, setDraftMask] = useState<{
    type: LocalMask['type'];
    geometry: MaskGeometry;
  } | null>(null);
  const [cropGuide, setCropGuide] = useState<CropGuideType>('thirds');

  const fitScale = useMemo(() => {
    const padW = Math.max(120, viewportDims.width - 40);
    const padH = Math.max(120, viewportDims.height - 64);
    const w = srcDims.width || uploadedDims.width || 1400;
    const h = srcDims.height || uploadedDims.height || 933;
    return computeFitScale(w, h, padW, padH);
  }, [srcDims, uploadedDims, viewportDims]);

  const fillScale = useMemo(() => {
    const padW = Math.max(120, viewportDims.width - 40);
    const padH = Math.max(120, viewportDims.height - 64);
    const w = srcDims.width || uploadedDims.width || 1400;
    const h = srcDims.height || uploadedDims.height || 933;
    return computeFillScale(w, h, padW, padH);
  }, [srcDims, uploadedDims, viewportDims]);

  const effectiveScale = zoomMode === 'fit' ? fitScale : zoomMode === 'fill' ? fillScale : scale;
  const effectiveScaleRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  effectiveScaleRef.current = effectiveScale;
  panRef.current = pan;

  const maskDragRef = useRef<{
    kind: MaskDragKind;
    maskId?: string;
    startPt: { x: number; y: number };
    origGeom: MaskGeometry;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pixiHostRef = useRef<HTMLDivElement>(null);
  const pixiStageRef = useRef<import('../engine/pixiViewportStage').PixiViewportStage | null>(null);
  const glEngineRef = useRef<WebGLColorEngine | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const histReqRef = useRef(0);
  const lastHistSentRef = useRef(0);
  const histTrailingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draggingSplitRef = useRef(false);
  const drawingFaceStartRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef({ mouseX: 0, mouseY: 0, panX: 0, panY: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Khởi tạo Web Worker tính Histogram RGB 256 mức ngoài luồng chính
  useEffect(() => {
    const worker = new Worker(new URL('../workers/imageWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (e: MessageEvent) => {
      if (e.data?.type === 'histogram' && e.data.histogram) {
        if (typeof e.data.id === 'number' && e.data.id < histReqRef.current) return;
        setHistogram(e.data.histogram);
      }
    };
    workerRef.current = worker;
    return () => {
      if (histTrailingTimerRef.current) clearTimeout(histTrailingTimerRef.current);
      worker.terminate();
      workerRef.current = null;
    };
  }, [setHistogram]);

  // Chỉ nạp PixiJS khi người dùng mở chế độ Cắt ảnh (giữ nhẹ bundle lúc khởi động)
  useEffect(() => {
    if (!cropMode) return;
    const host = pixiHostRef.current;
    if (!host) return;
    let alive = true;
    let stage: import('../engine/pixiViewportStage').PixiViewportStage | null = null;
    import('../engine/pixiViewportStage')
      .then(({ PixiViewportStage }) => {
        if (!alive) return;
        stage = new PixiViewportStage();
        return stage.init(host).then(() => {
          if (alive) pixiStageRef.current = stage;
          else stage?.destroy();
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
      stage?.destroy();
      if (pixiStageRef.current === stage) pixiStageRef.current = null;
    };
  }, [cropMode]);

  // Khởi tạo WebGL2 GPU Engine cho canvas hiện tại
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const engine = new WebGLColorEngine(canvas);
      glEngineRef.current = engine;
      return () => {
        engine.dispose();
        glEngineRef.current = null;
      };
    } catch (err) {
      console.error('WebGL2 init failed:', err);
    }
  }, [activePhoto?.id]);

  // Nạp 3D .cube LUT vào WebGL2 TEXTURE_3D khi đổi LUT
  useEffect(() => {
    if (!glEngineRef.current) return;
    const lut = customLUTs.find((l) => l.id === activeLutId) || null;
    glEngineRef.current.upload3DLUT(lut ? lut.rgbaData : null, lut ? lut.size : 0);
  }, [activeLutId, customLUTs, textureVersion]);

  // Theo dõi kích thước vùng xem ảnh để tính Fit / Fill / 100% chính xác
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      setViewportDims({ width: el.clientWidth || 960, height: el.clientHeight || 640 });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activePhoto?.id]);

  // Đọc kích thước gốc, EXIF máy ảnh/ống kính và hồ sơ màu ICC mà không cần demosaic toàn bộ RAW
  useEffect(() => {
    if (!activePhoto) {
      setSrcDims({ width: 0, height: 0 });
      setActiveColorProfileInfo(null);
      return;
    }
    let alive = true;
    api
      .imageInfo(activePhoto.path, assumedInputProfile)
      .then((info) => {
        if (!alive) return;
        setActiveColorProfileInfo(info);
        if (info.width > 0 && info.height > 0) {
          setSrcDims({ width: info.width, height: info.height });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activePhoto?.path, assumedInputProfile, setActiveColorProfileInfo]);

  useEffect(() => {
    if (readSynchronousPreferences().autoFitOnPhotoChange) {
      setZoomMode('fit');
      setScale(1);
      setPan({ x: 0, y: 0 });
    }
  }, [activePhotoId]);

  useEffect(() => {
    if (zoomMode === 'fit') setPan({ x: 0, y: 0 });
  }, [zoomMode]);

  // Phím tắt vùng xem ảnh: Space (giữ xem ảnh gốc), \ hoặc B (so sánh), C (cắt), 0/1/2 (zoom)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      const state = useAppStore.getState();
      if (!state.activePhotoId || state.exportModalOpen || state.settingsModalOpen || state.shortcutsModalOpen) return;

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setHoldOriginal(true);
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '\\' || e.key.toLowerCase() === 'b') {
          e.preventDefault();
          setCompareMode(!state.compareMode);
          return;
        }
        if (e.key.toLowerCase() === 'c') {
          e.preventDefault();
          setCropMode(!state.cropMode);
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          setZoomMode('fit');
          setPan({ x: 0, y: 0 });
          return;
        }
        if (e.key === '1') {
          e.preventDefault();
          setZoomMode('custom');
          setScale(1.0);
          return;
        }
        if (e.key === '2') {
          e.preventDefault();
          setZoomMode('custom');
          setScale(2.0);
          return;
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setHoldOriginal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [setCompareMode, setCropMode]);

  // Phóng to/thu nhỏ mượt mà về phía con trỏ chuột bằng Ctrl + Cuộn
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const prevScale = effectiveScaleRef.current;
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      const minScale = Math.min(0.1, fitScale * 0.5);
      const nextScale = Math.max(minScale, Math.min(4.0, +(prevScale * factor).toFixed(4)));
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);
      const ratio = nextScale / Math.max(prevScale, 1e-4);
      const curPan = panRef.current;
      const nextPanX = cx - (cx - curPan.x) * ratio;
      const nextPanY = cy - (cy - curPan.y) * ratio;
      setZoomMode('custom');
      setScale(nextScale);
      setPan(nextScale <= fitScale * 1.01 ? { x: 0, y: 0 } : { x: nextPanX, y: nextPanY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activePhoto?.id, fitScale]);

  // Khóa phụ thuộc riêng cho Hình học & AI (kéo thanh màu XMP không kích hoạt lại backend)
  const aiGeomKey = useMemo(() => {
    if (!activePhoto) return '';
    const { rotate_deg, crop_x, crop_y, crop_w, crop_h } = activeEdit.adjust;
    return JSON.stringify({
      p: activePhoto.path,
      g: [rotate_deg, crop_x, crop_y, crop_w, crop_h],
      b: activeEdit.beauty,
      e: activeEdit.enhance,
      df: showFaceBoxes || manualFaceMode,
    });
  }, [
    activePhoto?.path,
    activeEdit.adjust.rotate_deg,
    activeEdit.adjust.crop_x,
    activeEdit.adjust.crop_y,
    activeEdit.adjust.crop_w,
    activeEdit.adjust.crop_h,
    activeEdit.beauty,
    activeEdit.enhance,
    showFaceBoxes,
    manualFaceMode,
  ]);

  const needsBackendBase = useMemo(() => {
    const adj = activeEdit.adjust;
    const b = activeEdit.beauty;
    const e = activeEdit.enhance;
    const hasCrop =
      Math.abs(adj.rotate_deg) > 0.01 ||
      adj.crop_x > 0.001 ||
      adj.crop_y > 0.001 ||
      adj.crop_w < 0.999 ||
      adj.crop_h < 0.999;
    const hasBeauty =
      b.enabled &&
      (b.skin_smooth > 0.5 ||
        b.skin_brighten > 0.5 ||
        b.blemish_remove > 0.5 ||
        b.dark_circle_remove > 0.5 ||
        b.eye_teeth_brighten > 0.5 ||
        b.lip_tint > 0.5);
    const hasEnhance = e.denoise > 0.5 || e.face_restore > 0.5 || e.sharpen > 0.5;
    return (
      hasCrop ||
      hasBeauty ||
      hasEnhance ||
      showFaceBoxes ||
      manualFaceMode ||
      (b.manual_faces?.length || 0) > 0
    );
  }, [activeEdit.adjust, activeEdit.beauty, activeEdit.enhance, showFaceBoxes, manualFaceMode]);

  // Tính độ phân giải preview tối ưu theo zoom, DPR, GPU MAX_TEXTURE_SIZE và phân hạng thiết bị
  const resolutionPlan = useMemo(() => {
    const gpuMaxTex = glEngineRef.current?.getMaxTextureSize() || 4096;
    const effectiveMaxTex = Math.min(gpuMaxTex, deviceProfile.maxPreviewTextureEdge);
    return computeRequiredPreviewEdge({
      srcWidth: srcDims.width || uploadedDims.width,
      srcHeight: srcDims.height || uploadedDims.height,
      scale: effectiveScale,
      viewportWidth: viewportDims.width,
      viewportHeight: viewportDims.height,
      dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      maxTextureSize: effectiveMaxTex,
    });
  }, [srcDims, uploadedDims, effectiveScale, viewportDims, textureVersion, deviceProfile]);

  // Giai đoạn 1: Nạp ảnh theo độ phân giải thực tế (debounce theo thiết bị + AbortController + LRU)
  useEffect(() => {
    if (!activePhoto) return;
    const reqEdge = resolutionPlan.targetEdge;
    const qMode: 'balanced' | 'maximum' = resolutionPlan.needsFullRawDetail ? 'maximum' : 'balanced';
    const rawWbMode = activePhoto.is_raw ? activeEdit.xmp.wb_mode || 'as_shot' : 'as_shot';
    const rawWbKelvin =
      activePhoto.is_raw && rawWbMode === 'custom' ? activeEdit.xmp.wb_kelvin || 5500 : undefined;
    const colorFetchSig = `${assumedInputProfile}|${rawWbMode}|${rawWbKelvin ?? ''}`;
    const cacheKey = `${activePhoto.path}|${activePhoto.mtime}|${reqEdge}|${colorFetchSig}|${
      needsBackendBase ? aiGeomKey : 'direct'
    }`;

    const applyLoadedImage = (img: HTMLImageElement, edge: number) => {
      if (!glEngineRef.current) return;
      glEngineRef.current.uploadImage(img);
      // Vẽ ngay lập tức khung hình đầu tiên sau khi nạp texture để loại bỏ chớp đen 1 frame
      const st = useAppStore.getState();
      const curEd = activePhoto ? st.editsByPhoto[activePhoto.id] || EMPTY_EDIT : EMPTY_EDIT;
      const ms = glEngineRef.current.render(
        curEd.xmp,
        curEd.adjust.preset_amount,
        st.activeLutId ? st.lutStrength : 0,
        curEd.masks || [],
        {
          enabled: st.softProofEnabled,
          profile: st.softProofProfile,
          gamutWarning: st.softProofGamutWarning,
        }
      );
      setGpuMs(ms);
      const dims = glEngineRef.current.getUploadedDimensions();
      setUploadedDims(dims);
      setLoadedEdge(edge);
      setTextureVersion((v) => v + 1);
      setImageLoading(false);
      setUpgradingHiRes(false);
    };

    const cached = previewImageCache.get(cacheKey);
    if (cached) {
      applyLoadedImage(cached, reqEdge);
      return;
    }

    const controller = new AbortController();
    const isUpgrade = textureVersion > 0 && reqEdge > loadedEdge;
    const debounceMs = isUpgrade ? deviceProfile.zoomUpgradeDebounceMs : needsBackendBase ? 60 : 0;

    const timer = setTimeout(async () => {
      if (isUpgrade) setUpgradingHiRes(true);
      else setImageLoading(true);

      try {
        if (!needsBackendBase) {
          const url = api.originalUrl(activePhoto.path, reqEdge, qMode, {
            assumedInputProfile,
            rawWbMode,
            rawWbKelvin,
          });
          const resp = await fetch(url, { signal: controller.signal });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const blob = await resp.blob();
          if (controller.signal.aborted) return;
          const objUrl = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            if (controller.signal.aborted) {
              URL.revokeObjectURL(objUrl);
              return;
            }
            previewImageCache.put(cacheKey, img);
            applyLoadedImage(img, reqEdge);
          };
          img.onerror = () => {
            URL.revokeObjectURL(objUrl);
            if (!controller.signal.aborted) {
              setImageLoading(false);
              setUpgradingHiRes(false);
            }
          };
          img.src = objUrl;
        } else {
          setAiBusy(true);
          const res = await api.renderPreview(
            activePhoto.path,
            activeEdit,
            showFaceBoxes || manualFaceMode || activeEdit.beauty.enabled,
            reqEdge,
            true,
            controller.signal,
            { assumed_input_profile: assumedInputProfile }
          );
          if (controller.signal.aborted) return;
          setDetectedFaces(res.faces, res.elapsed_ms);
          const img = new Image();
          img.onload = () => {
            if (controller.signal.aborted) return;
            previewImageCache.put(cacheKey, img);
            applyLoadedImage(img, reqEdge);
            setAiBusy(false);
          };
          img.onerror = () => {
            if (!controller.signal.aborted) {
              setAiBusy(false);
              setImageLoading(false);
              setUpgradingHiRes(false);
            }
          };
          img.src = res.image_base64;
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.error('Progressive preview load error:', err);
          setAiBusy(false);
          setImageLoading(false);
          setUpgradingHiRes(false);
        }
      }
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activePhoto?.path,
    activePhoto?.mtime,
    aiGeomKey,
    needsBackendBase,
    resolutionPlan.targetEdge,
    assumedInputProfile,
    activeEdit.xmp.wb_mode,
    activeEdit.xmp.wb_kelvin,
    deviceProfile.zoomUpgradeDebounceMs,
  ]);

  // Giai đoạn 2: Vẽ WebGL2 thời gian thực + gửi mẫu Histogram có điều tiết theo phân hạng thiết bị
  useEffect(() => {
    if (!glEngineRef.current || textureVersion === 0) return;
    const raf = requestAnimationFrame(() => {
      if (!glEngineRef.current) return;
      const isHoverPreview = !!(previewPreset?.params && !holdOriginal);
      const effectiveXmp = isHoverPreview ? previewPreset!.params! : activeEdit.xmp;
      const effectiveAmount = holdOriginal ? 0 : isHoverPreview ? 100 : activeEdit.adjust.preset_amount;
      const effectiveMasks = holdOriginal ? [] : activeEdit.masks || [];
      const ms = glEngineRef.current.render(
        effectiveXmp,
        effectiveAmount,
        activeLutId ? lutStrength : 0,
        effectiveMasks,
        {
          enabled: softProofEnabled && !holdOriginal,
          profile: softProofProfile,
          gamutWarning: softProofGamutWarning,
        }
      );
      setGpuMs(ms);

      if (pixiStageRef.current && canvasRef.current) {
        pixiStageRef.current.updateFromWebGLCanvas(canvasRef.current, 1, 0, 0, cropMode);
      }

      // Điều tiết (throttle + trailing flush) việc đọc pixel Histogram để tránh khựng GPU tích hợp
      if (histogramEnabled && workerRef.current) {
        const dispatchHistogram = () => {
          if (!glEngineRef.current || !workerRef.current) return;
          const rgba = glEngineRef.current.sampleHistogramPixels();
          if (rgba) {
            const id = ++histReqRef.current;
            workerRef.current.postMessage({ id, type: 'histogram', rgba }, [rgba.buffer]);
            lastHistSentRef.current = performance.now();
          }
        };
        const elapsed = performance.now() - lastHistSentRef.current;
        if (elapsed >= deviceProfile.histogramIntervalMs) {
          if (histTrailingTimerRef.current) {
            clearTimeout(histTrailingTimerRef.current);
            histTrailingTimerRef.current = null;
          }
          dispatchHistogram();
        } else {
          if (histTrailingTimerRef.current) clearTimeout(histTrailingTimerRef.current);
          histTrailingTimerRef.current = setTimeout(() => {
            histTrailingTimerRef.current = null;
            dispatchHistogram();
          }, deviceProfile.histogramIntervalMs - elapsed);
        }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [
    activeEdit.xmp,
    activeEdit.adjust.preset_amount,
    activeEdit.masks,
    previewPreset,
    activeLutId,
    lutStrength,
    holdOriginal,
    cropMode,
    textureVersion,
    histogramEnabled,
    softProofEnabled,
    softProofProfile,
    softProofGamutWarning,
    deviceProfile.histogramIntervalMs,
  ]);

  const handleOpenAlbum = async () => {
    const folder = await pickFolderDialog('Chọn thư mục Album ảnh (JPEG / PNG / RAW)');
    if (!folder) return;
    try {
      const res = await api.scanAlbum(folder);
      setAlbum(res.folder, res.photos, res.album_name, res.sub_albums, res.recent_albums);
      showToast(`Đã mở album "${res.album_name}" (${res.count} ảnh).`);
    } catch (err: any) {
      showToast(`Lỗi mở album: ${err.message || err}`);
    }
  };

  const handleUploadDirect = async () => {
    if (window.mgElectron?.selectPhotoFiles) {
      const paths = await window.mgElectron.selectPhotoFiles(
        'Chọn trực tiếp một hoặc nhiều ảnh (JPEG, PNG, RAW)'
      );
      if (!paths || paths.length === 0) return;
      try {
        const res = await api.addPhotoFiles(paths);
        addPhotos(res.photos);
        showToast(`Đã tải lên ${res.count} ảnh.`);
      } catch (err: any) {
        showToast(`Lỗi thêm ảnh: ${err.message || err}`);
      }
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const res = await api.uploadPhotoFiles(files);
      addPhotos(res.photos);
      showToast(`Đã tải lên ${res.count} ảnh.`);
    } catch (err: any) {
      showToast(`Lỗi tải ảnh: ${err.message || err}`);
    } finally {
      e.target.value = '';
    }
  };

  const applyAspectCrop = (ratio: number | null) => {
    if (!ratio) {
      updateActiveAdjust({ crop_x: 0, crop_y: 0, crop_w: 1, crop_h: 1 });
      return;
    }
    const w = ratio >= 1 ? 1 : ratio;
    const h = ratio >= 1 ? 1 / ratio : 1;
    const s = Math.min(1 / w, 1 / h);
    const cw = Math.min(1, w * s * 0.92);
    const ch = Math.min(1, h * s * 0.92);
    updateActiveAdjust({
      crop_x: (1 - cw) / 2,
      crop_y: (1 - ch) / 2,
      crop_w: cw,
      crop_h: ch,
    });
  };

  const handleSplitMove = (clientX: number) => {
    if (!stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(rect.width, 1)) * 100;
    setSplitPct(Math.max(2, Math.min(98, pct)));
  };

  const clientToNormalizedStage = (clientX: number, clientY: number) => {
    if (!stageRef.current) return { x: 0, y: 0 };
    const rect = stageRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(rect.height, 1)));
    return { x, y };
  };

  const selectedMask = useMemo(
    () => (activeEdit.masks || []).find((m) => m.id === selectedMaskId) || null,
    [activeEdit.masks, selectedMaskId]
  );

  const startMaskHandleDrag = (e: React.PointerEvent, kind: MaskDragKind, mask: LocalMask) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedMaskId(mask.id);
    pushActiveUndoSnapshot();
    const pt = clientToNormalizedStage(e.clientX, e.clientY);
    maskDragRef.current = {
      kind,
      maskId: mask.id,
      startPt: pt,
      origGeom: { ...mask.geometry },
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent) => {
    if (draggingSplitRef.current || e.button !== 0) return;

    // 0. Chế độ ống hút Điểm màu 3D (lấy trung bình vùng 3×3 từ ảnh nguồn)
    if (pointColorEyedropperActive && stageRef.current && glEngineRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        e.preventDefault();
        const pt = clientToNormalizedStage(e.clientX, e.clientY);
        const rgb = glEngineRef.current.sampleSourcePixelAtUV(pt.x, pt.y);
        if (rgb) {
          const sampled = samplePointColorFromSrgb(rgb[0], rgb[1], rgb[2]);
          const created = addPointColorSwatch({
            enabled: true,
            src_hue: sampled.src_hue,
            src_sat: sampled.src_sat,
            src_lum: sampled.src_lum,
            hue_shift: 0,
            sat_shift: 0,
            lum_shift: 0,
            hue_range: 50,
            sat_range: 50,
            lum_range: 50,
          });
          if (created) showToast(`Đã lấy mẫu Điểm màu (${created.name}).`);
        }
        return;
      }
    }

    // 1. Chế độ vẽ Mặt nạ cục bộ (dùng Pointer Capture để không bị đứt thao tác khi ra ngoài mép)
    if (activeMaskTool && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const pt = clientToNormalizedStage(e.clientX, e.clientY);
        const initGeom: MaskGeometry = {
          cx: pt.x,
          cy: pt.y,
          rx: 0.01,
          ry: 0.01,
          rotation: 0,
          x1: pt.x,
          y1: pt.y,
          x2: pt.x,
          y2: pt.y,
        };
        maskDragRef.current = { kind: 'create', startPt: pt, origGeom: initGeom };
        setDraftMask({ type: activeMaskTool, geometry: initGeom });
        return;
      }
    }

    // 2. Chế độ khoanh khuôn mặt thủ công
    if (manualFaceMode && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const pt = clientToNormalizedStage(e.clientX, e.clientY);
        drawingFaceStartRef.current = pt;
        setDraftFace({ x: pt.x, y: pt.y, w: 0, h: 0, is_manual: true });
        return;
      }
    }

    // 3. Kéo di chuyển ảnh khi đang phóng to vượt mức Vừa khung
    if (effectiveScale > fitScale * 1.01) {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = {
        mouseX: e.clientX,
        mouseY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent) => {
    if (draggingSplitRef.current) {
      handleSplitMove(e.clientX);
      return;
    }

    if (maskDragRef.current) {
      const drag = maskDragRef.current;
      const cur = clientToNormalizedStage(e.clientX, e.clientY);
      const dx = cur.x - drag.startPt.x;
      const dy = cur.y - drag.startPt.y;
      const og = drag.origGeom;

      if (drag.kind === 'create' && activeMaskTool) {
        if (activeMaskTool === 'linear') {
          setDraftMask({
            type: 'linear',
            geometry: { ...og, x1: drag.startPt.x, y1: drag.startPt.y, x2: cur.x, y2: cur.y },
          });
        } else {
          const cx = (drag.startPt.x + cur.x) * 0.5;
          const cy = (drag.startPt.y + cur.y) * 0.5;
          const rx = Math.max(0.015, Math.abs(cur.x - drag.startPt.x) * 0.5);
          const ry = Math.max(0.015, Math.abs(cur.y - drag.startPt.y) * 0.5);
          setDraftMask({
            type: activeMaskTool,
            geometry: { ...og, cx, cy, rx, ry },
          });
        }
        return;
      }

      if (drag.maskId) {
        if (drag.kind === 'move') {
          updateLocalMaskGeometry(drag.maskId, {
            cx: Math.max(0, Math.min(1, og.cx + dx)),
            cy: Math.max(0, Math.min(1, og.cy + dy)),
            x1: Math.max(0, Math.min(1, og.x1 + dx)),
            y1: Math.max(0, Math.min(1, og.y1 + dy)),
            x2: Math.max(0, Math.min(1, og.x2 + dx)),
            y2: Math.max(0, Math.min(1, og.y2 + dy)),
          });
        } else if (drag.kind === 'resize-e' || drag.kind === 'resize-w') {
          const sign = drag.kind === 'resize-e' ? 1 : -1;
          updateLocalMaskGeometry(drag.maskId, {
            rx: Math.max(0.02, Math.min(0.95, og.rx + dx * sign)),
          });
        } else if (drag.kind === 'resize-n' || drag.kind === 'resize-s') {
          const sign = drag.kind === 'resize-s' ? 1 : -1;
          updateLocalMaskGeometry(drag.maskId, {
            ry: Math.max(0.02, Math.min(0.95, og.ry + dy * sign)),
          });
        } else if (drag.kind === 'rotate') {
          const ang = (Math.atan2(cur.y - og.cy, cur.x - og.cx) * 180) / Math.PI + 90;
          const normAng = ((ang + 180) % 360) - 180;
          updateLocalMaskGeometry(drag.maskId, { rotation: Math.round(normAng) });
        } else if (drag.kind === 'linear-start') {
          updateLocalMaskGeometry(drag.maskId, { x1: cur.x, y1: cur.y });
        } else if (drag.kind === 'linear-end') {
          updateLocalMaskGeometry(drag.maskId, { x2: cur.x, y2: cur.y });
        }
      }
      return;
    }

    if (drawingFaceStartRef.current) {
      const cur = clientToNormalizedStage(e.clientX, e.clientY);
      const st = drawingFaceStartRef.current;
      setDraftFace({
        x: Math.min(st.x, cur.x),
        y: Math.min(st.y, cur.y),
        w: Math.abs(cur.x - st.x),
        h: Math.abs(cur.y - st.y),
        is_manual: true,
      });
      return;
    }

    if (isPanning) {
      setPan({
        x: panStartRef.current.panX + (e.clientX - panStartRef.current.mouseX),
        y: panStartRef.current.panY + (e.clientY - panStartRef.current.mouseY),
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent) => {
    if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    }

    if (maskDragRef.current) {
      if (maskDragRef.current.kind === 'create' && draftMask) {
        const g = draftMask.geometry;
        const valid =
          draftMask.type === 'linear'
            ? Math.hypot(g.x2 - g.x1, g.y2 - g.y1) >= 0.03
            : g.rx >= 0.02 && g.ry >= 0.02;
        if (valid) addLocalMask(draftMask.type, g);
      }
      maskDragRef.current = null;
      setDraftMask(null);
    }

    if (drawingFaceStartRef.current && draftFace) {
      if (draftFace.w >= 0.02 && draftFace.h >= 0.02) addManualFace(draftFace);
    }
    drawingFaceStartRef.current = null;
    setDraftFace(null);
    draggingSplitRef.current = false;
    setIsPanning(false);
  };

  const handleDoubleClick = () => {
    if (activeMaskTool || manualFaceMode) return;
    if (zoomMode !== 'fit') {
      setZoomMode('fit');
      setPan({ x: 0, y: 0 });
    } else {
      setZoomMode('custom');
      setScale(1.0);
    }
  };

  if (!activePhoto) {
    return (
      <ViewportEmptyState
        fileInputRef={fileInputRef}
        onFileInputChange={handleFileInputChange}
        onOpenAlbum={handleOpenAlbum}
        onUploadDirect={handleUploadDirect}
      />
    );
  }

  const baseW = srcDims.width || uploadedDims.width || 1400;
  const baseH = srcDims.height || uploadedDims.height || 933;
  const stageDisplayW = Math.max(64, Math.round(baseW * effectiveScale));
  const stageDisplayH = Math.max(64, Math.round(baseH * effectiveScale));

  return (
    <div
      ref={viewportRef}
      className={`mg-photo-viewer flex-1 flex flex-col bg-[#12161D] relative overflow-hidden ${
        activeMaskTool || manualFaceMode || pointColorEyedropperActive
          ? 'cursor-crosshair'
          : effectiveScale > fitScale * 1.01
          ? isPanning
            ? 'cursor-grabbing'
            : 'cursor-grab'
          : 'cursor-default'
      }`}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
    >
      {/* Banner thông báo chế độ tương tác đang bật */}
      {pointColorEyedropperActive && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#11222B]/95 border border-[#06B6D4]/45 backdrop-blur text-white shadow-lg rounded-xl px-3.5 py-2 flex items-center gap-3 text-xs"
        >
          <span>
            <b>Ống hút Điểm màu:</b> Nhấp chuột trực tiếp vào vùng màu trên ảnh để chọn màu cần tinh chỉnh
          </span>
          <button
            onClick={() => setPointColorEyedropperActive(false)}
            className="px-2.5 py-1 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#04232B] font-bold shrink-0"
          >
            Hủy
          </button>
        </div>
      )}

      {softProofEnabled && !holdOriginal && !pointColorEyedropperActive && !activeMaskTool && (
        <div className="absolute top-3 left-3 z-30 px-2.5 py-1 rounded-lg bg-[#11222B]/90 border border-[#06B6D4]/40 text-[#A5F3FC] text-[10.5px] font-semibold pointer-events-none shadow-md">
          Xem thử màu in/xuất:{' '}
          <b>
            {softProofProfile === 'adobe_rgb'
              ? 'Adobe RGB (1998)'
              : softProofProfile === 'display_p3'
              ? 'Display P3'
              : 'sRGB'}
          </b>
          {softProofGamutWarning ? ' • Cảnh báo vượt dải màu' : ''}
        </div>
      )}

      {activeMaskTool && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#11222B]/95 border border-[#06B6D4]/45 backdrop-blur text-white shadow-lg rounded-xl px-3.5 py-2 flex items-center gap-3 text-xs"
        >
          <span>
            <b>
              Vẽ mặt nạ (
              {activeMaskTool === 'radial'
                ? 'Tròn / Elip'
                : activeMaskTool === 'rectangle'
                ? 'Chữ nhật'
                : 'Chuyển sắc tuyến tính'}
              ):
            </b>{' '}
            Kéo chuột trực tiếp trên ảnh để tạo vùng chỉnh sửa cục bộ
          </span>
          <button
            onClick={() => setActiveMaskTool(null)}
            className="px-2.5 py-1 rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#04232B] font-bold shrink-0"
          >
            Hủy
          </button>
        </div>
      )}

      {manualFaceMode && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-emerald-950/90 backdrop-blur text-white shadow-lg rounded-xl px-3.5 py-2 flex items-center gap-3 text-xs"
        >
          <PlusSquare className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            <b>Khoanh mặt thủ công:</b> Kéo chuột vẽ khung quanh khuôn mặt bị sót • Bấm <b>×</b> trên
            khung để xóa khung thừa
          </span>
          <button
            onClick={() => setManualFaceMode(false)}
            className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-emerald-950 font-bold shrink-0"
          >
            Xong
          </button>
        </div>
      )}

      {cropMode && (
        <ViewportCropToolbar
          rotateDeg={activeEdit.adjust.rotate_deg}
          cropGuide={cropGuide}
          onRotate={(nextDeg) => updateActiveAdjust({ rotate_deg: nextDeg })}
          onApplyAspectCrop={applyAspectCrop}
          onChangeCropGuide={setCropGuide}
          onDone={() => setCropMode(false)}
        />
      )}

      {holdOriginal && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-black/80 border border-white/15 text-white text-xs font-semibold pointer-events-none shadow-lg">
          Đang xem Ảnh gốc (thả phím Space để quay lại)
        </div>
      )}

      {previewPreset && !holdOriginal && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-[#1E3A5F]/95 border border-[#3B82F6]/50 text-[#DBEAFE] text-xs font-semibold pointer-events-none shadow-lg">
          Xem trước: {previewPreset.name}
        </div>
      )}

      {(imageLoading || upgradingHiRes) && !aiBusy && (
        <div className="absolute top-3 right-3 z-30 px-2.5 py-1 rounded-lg bg-[#161B22]/90 border border-[#262E3D] text-[#D1D5DB] text-[11px] font-medium flex items-center gap-1.5 pointer-events-none shadow-md">
          <Loader2 className="w-3 h-3 animate-spin text-[#06B6D4]" />
          {upgradingHiRes ? 'Đang nạp chi tiết độ phân giải cao...' : 'Đang tải ảnh...'}
        </div>
      )}

      {/* Vùng Canvas WebGL2 120 FPS theo tỷ lệ pixel gốc thực tế */}
      <div
        className="flex-1 flex items-center justify-center p-5 overflow-hidden"
        onDoubleClick={handleDoubleClick}
      >
        <div
          ref={stageRef}
          className={`mg-keep-dark relative flex items-center justify-center shadow-2xl rounded-md overflow-hidden bg-[#14161A] ring-1 ring-white/10 shrink-0 ${
            isPanning ? '' : 'transition-transform duration-75'
          }`}
          style={{
            width: `${stageDisplayW}px`,
            height: `${stageDisplayH}px`,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
          }}
        >
          <canvas ref={canvasRef} className="w-full h-full block select-none" />

          <div
            ref={pixiHostRef}
            className={`absolute inset-0 pointer-events-none ${
              cropMode && cropGuide === 'thirds' ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {cropMode && <ViewportCropGuideOverlay cropGuide={cropGuide} />}

          {/* So sánh Trước/Sau dùng cùng độ phân giải với ảnh đang xem */}
          {compareMode && !holdOriginal && (
            <>
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <img
                  src={api.originalUrl(
                    activePhoto.path,
                    loadedEdge,
                    loadedEdge > 2400 ? 'maximum' : 'balanced',
                    {
                      assumedInputProfile,
                      rawWbMode: activePhoto.is_raw ? activeEdit.xmp.wb_mode || 'as_shot' : undefined,
                      rawWbKelvin:
                        activePhoto.is_raw && activeEdit.xmp.wb_mode === 'custom'
                          ? activeEdit.xmp.wb_kelvin || 5500
                          : undefined,
                    }
                  )}
                  alt="Ảnh gốc"
                  draggable={false}
                  className="w-full h-full object-contain block"
                />
                <span className="absolute top-3 left-3 px-2 py-0.5 rounded bg-black/65 text-white text-[11px] font-medium">
                  Ảnh gốc
                </span>
              </div>
              <span className="absolute top-3 right-3 px-2 py-0.5 rounded bg-[#2563EB]/90 text-white text-[11px] font-medium pointer-events-none">
                Sau chỉnh sửa
              </span>
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  draggingSplitRef.current = true;
                }}
                style={{ left: `${splitPct}%` }}
                className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.45)] cursor-ew-resize z-20"
              >
                <div className="w-7 h-7 rounded-full bg-white border-2 border-[#2563EB] shadow-md absolute top-1/2 -translate-y-1/2 -translate-x-1/2 flex items-center justify-center text-[#2563EB] text-[10px] font-bold">
                  ⇄
                </div>
              </div>
            </>
          )}

          {showMaskOverlay && !holdOriginal && (
            <ViewportMaskOverlay
              stageDisplayW={stageDisplayW}
              stageDisplayH={stageDisplayH}
              draftMask={draftMask}
              selectedMask={selectedMask}
              onStartHandleDrag={startMaskHandleDrag}
            />
          )}

          <ViewportFaceOverlay
            visible={showFaceBoxes || manualFaceMode}
            manualFaceMode={manualFaceMode}
            detectedFaces={detectedFaces}
            draftFace={draftFace}
            onToggleFaceSelected={toggleFaceSelected}
            onSelectOnlyFace={selectOnlyFace}
            onRemoveOrExcludeFace={removeOrExcludeFace}
          />
        </div>
      </div>

      <ViewportStatusBar
        activePhoto={activePhoto}
        aiBusy={aiBusy}
        gpuMs={gpuMs}
        renderElapsedMs={renderElapsedMs}
        needsBackendBase={needsBackendBase}
        uploadedDims={uploadedDims}
        srcDims={srcDims}
        zoomMode={zoomMode}
        fitScale={fitScale}
        fillScale={fillScale}
        effectiveScale={effectiveScale}
        onSetFit={() => {
          setZoomMode('fit');
          setPan({ x: 0, y: 0 });
        }}
        onSetFill={() => {
          setZoomMode('fill');
          setPan({ x: 0, y: 0 });
        }}
        onSetCustomScale={(s) => {
          setZoomMode('custom');
          setScale(s);
        }}
      />
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FolderOpen,
  ImagePlus,
  Loader2,
  Maximize2,
  PlusSquare,
  RotateCcw,
  RotateCw,
  UploadCloud,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import {
  computeFillScale,
  computeFitScale,
  computeRequiredPreviewEdge,
  previewImageCache,
  ZoomMode,
} from '../engine/resolutionLoader';
import { samplePointColorFromSrgb } from '../engine/colorScience';
import { WebGLColorEngine } from '../engine/webglColorEngine';
import { useAppStore } from '../store/useAppStore';
import { readSynchronousPreferences } from '../store/preferences';
import { createDefaultEdit, FaceBox, LocalMask, MaskGeometry } from '../types';

const EMPTY_EDIT = createDefaultEdit();

export const ImageViewport: React.FC = () => {
  // Narrow selectors prevent unrelated toast/progress/history updates from
  // rerendering the canvas and its large overlay tree.
  const photos = useAppStore((s) => s.photos);
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const activeEdit = useAppStore((s) => activePhotoId ? s.editsByPhoto[activePhotoId] || EMPTY_EDIT : EMPTY_EDIT);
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
  const [histogramEnabled, setHistogramEnabled] = useState(() => readSynchronousPreferences().showHistogram);

  useEffect(() => {
    const sync = (event: Event) => setHistogramEnabled((event as CustomEvent).detail.showHistogram);
    window.addEventListener('mgphoto-preferences-changed', sync);
    return () => window.removeEventListener('mgphoto-preferences-changed', sync);
  }, []);

  const activePhoto = photos.find((p) => p.id === activePhotoId) || null;

  const [imageLoading, setImageLoading] = useState(false);
  const [upgradingHiRes, setUpgradingHiRes] = useState(false);
  const [textureVersion, setTextureVersion] = useState(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [gpuMs, setGpuMs] = useState(0);

  // Resolution-aware zoom state: `scale` is TRUE native pixel scale (1.0 = 100% 1:1 source pixels)
  const [srcDims, setSrcDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [viewportDims, setViewportDims] = useState<{ width: number; height: number }>({ width: 960, height: 640 });
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [scale, setScale] = useState(1);
  const [loadedEdge, setLoadedEdge] = useState(1400);
  const [uploadedDims, setUploadedDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [draftFace, setDraftFace] = useState<FaceBox | null>(null);
  const [draftMask, setDraftMask] = useState<{ type: LocalMask['type']; geometry: MaskGeometry } | null>(null);
  const [cropGuide, setCropGuide] = useState<'thirds' | 'diagonal' | 'none'>('thirds');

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
    kind: 'create' | 'move' | 'resize-e' | 'resize-w' | 'resize-n' | 'resize-s' | 'rotate' | 'linear-start' | 'linear-end';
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
  const draggingSplitRef = useRef(false);
  const drawingFaceStartRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef({ mouseX: 0, mouseY: 0, panX: 0, panY: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Initialize Web Worker (LibRaw WASM + 256-bin RGB Histogram) once
  useEffect(() => {
    const worker = new Worker(new URL('../workers/imageWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (e: MessageEvent) => {
      if (e.data?.type === 'histogram' && e.data.histogram) {
        // Drop stale histogram responses from earlier frames
        if (typeof e.data.id === 'number' && e.data.id < histReqRef.current) return;
        setHistogram(e.data.histogram);
      }
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [setHistogram]);

  // Load PixiJS only when crop tools are used; keep its 500k+ chunk off normal startup.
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

  // Initialize WebGL2 GPU Engine once canvas mounts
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

  // Upload active 3D .cube LUT into WebGL2 TEXTURE_3D whenever selected LUT changes
  useEffect(() => {
    if (!glEngineRef.current) return;
    const lut = customLUTs.find((l) => l.id === activeLutId) || null;
    glEngineRef.current.upload3DLUT(lut ? lut.rgbaData : null, lut ? lut.size : 0);
  }, [activeLutId, customLUTs, textureVersion]);

  // Track viewport size for accurate Fit / Fill / Native 100% scale math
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

  // Fetch actual source image dimensions, camera/lens EXIF, & ICC color profile without full RAW demosaic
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

  // Reset zoom/pan on photo switch when autoFitOnPhotoChange is enabled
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

  // Viewport Keyboard Shortcuts: Space (hold original), \ or B (compare), C (crop), 0 (fit), 1 (100%), 2 (200%)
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

  // Native non-passive wheel listener for smooth Ctrl + Scroll Zoom toward Mouse Cursor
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

  // Signature for ONLY geometry & AI parameters (changing ANY of the 50+ XMP color sliders does NOT change this!)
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

  // Dynamic required preview edge from zoom, viewport, source dimensions, DPR, and GPU MAX_TEXTURE_SIZE
  const resolutionPlan = useMemo(() => {
    const maxTex = glEngineRef.current?.getMaxTextureSize() || 4096;
    return computeRequiredPreviewEdge({
      srcWidth: srcDims.width || uploadedDims.width,
      srcHeight: srcDims.height || uploadedDims.height,
      scale: effectiveScale,
      viewportWidth: viewportDims.width,
      viewportHeight: viewportDims.height,
      dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      maxTextureSize: maxTex,
    });
  }, [srcDims, uploadedDims, effectiveScale, viewportDims, textureVersion]);

  // Stage 1: Resolution-aware progressive image loading with debouncing, AbortController & LRU cache
  useEffect(() => {
    if (!activePhoto) return;
    const reqEdge = resolutionPlan.targetEdge;
    const qMode: 'balanced' | 'maximum' = resolutionPlan.needsFullRawDetail ? 'maximum' : 'balanced';
    const rawWbMode = activePhoto.is_raw ? activeEdit.xmp.wb_mode || 'as_shot' : 'as_shot';
    const rawWbKelvin = activePhoto.is_raw && rawWbMode === 'custom' ? activeEdit.xmp.wb_kelvin || 5500 : undefined;
    const colorFetchSig = `${assumedInputProfile}|${rawWbMode}|${rawWbKelvin ?? ''}`;
    const cacheKey = `${activePhoto.path}|${activePhoto.mtime}|${reqEdge}|${colorFetchSig}|${needsBackendBase ? aiGeomKey : 'direct'}`;

    const applyLoadedImage = (img: HTMLImageElement, edge: number) => {
      if (!glEngineRef.current) return;
      glEngineRef.current.uploadImage(img);
      const dims = glEngineRef.current.getUploadedDimensions();
      setUploadedDims(dims);
      setLoadedEdge(edge);
      setTextureVersion((v) => v + 1);
      setImageLoading(false);
      setUpgradingHiRes(false);
    };

    // Instant LRU cache hit -> zero network/decode latency
    const cached = previewImageCache.get(cacheKey);
    if (cached) {
      applyLoadedImage(cached, reqEdge);
      return;
    }

    const controller = new AbortController();
    const isUpgrade = textureVersion > 0 && reqEdge > loadedEdge;
    const debounceMs = isUpgrade ? 140 : needsBackendBase ? 60 : 0;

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
  ]);

  // Stage 2: 120 FPS Instant WebGL2 GPU Color + 3D LUT + Local Masks Render + Web Worker Live Histogram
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

      // Update PixiJS GPU crop grid when cropMode is active
      if (pixiStageRef.current && canvasRef.current) {
        pixiStageRef.current.updateFromWebGLCanvas(canvasRef.current, 1, 0, 0, cropMode);
      }

      // Compute 256-bin RGB Histogram off the main thread in Web Worker!
      if (histogramEnabled && workerRef.current) {
        const rgba = glEngineRef.current.sampleHistogramPixels();
        if (rgba) {
          const id = ++histReqRef.current;
          workerRef.current.postMessage({ id, type: 'histogram', rgba }, [rgba.buffer]);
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
    const scale = Math.min(1 / w, 1 / h);
    const cw = Math.min(1, w * scale * 0.92);
    const ch = Math.min(1, h * scale * 0.92);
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

  const startMaskHandleDrag = (
    e: React.PointerEvent,
    kind: NonNullable<typeof maskDragRef.current>['kind'],
    mask: LocalMask
  ) => {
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

    // 0. Point Color Eyedropper Mode (sample 3x3 pixel neighborhood directly from source image!)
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
          if (created) {
            showToast(`Đã lấy mẫu Điểm màu (${created.name}).`);
          }
        }
        return;
      }
    }

    // 1. Mask drawing mode (Pointer Capture ensures drag never drops outside canvas)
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

    // 2. Manual face box drawing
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

    // 3. Pan when zoomed beyond Fit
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
      const dx = e.clientX - panStartRef.current.mouseX;
      const dy = e.clientY - panStartRef.current.mouseY;
      setPan({
        x: panStartRef.current.panX + dx,
        y: panStartRef.current.panY + dy,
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
        if (valid) {
          addLocalMask(draftMask.type, g);
        }
      }
      maskDragRef.current = null;
      setDraftMask(null);
    }

    if (drawingFaceStartRef.current && draftFace) {
      if (draftFace.w >= 0.02 && draftFace.h >= 0.02) {
        addManualFace(draftFace);
      }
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
      setScale(1.0); // Native 100% 1:1 pixels!
    }
  };

  if (!activePhoto) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[var(--viewer-bg)] p-8 text-center">
        <input
          id="viewport-upload-input"
          name="viewport-upload-input"
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
          onChange={handleFileInputChange}
          className="hidden"
        />
        <div className="max-w-lg bg-[#161B22] border border-[#262E3D] rounded-2xl p-8 shadow-2xl space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#1E3A5F]/50 border border-[#3B82F6]/30 text-[#60A5FA] flex items-center justify-center mx-auto">
            <UploadCloud className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[#F3F4F6]">Bắt đầu chỉnh sửa Album ảnh</h2>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Chọn cả <b className="text-[#E5E7EB]">thư mục làm Album</b> (giống Lightroom) hoặc{' '}
              <b className="text-[#E5E7EB]">tải ảnh trực tiếp lên</b> (JPEG, PNG, RAW). Bạn cũng có
              thể kéo thả ảnh hoặc thư mục thẳng vào cửa sổ này.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 flex-wrap">
            <button
              onClick={handleOpenAlbum}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <FolderOpen className="w-4 h-4" />
              Chọn thư mục Album
            </button>
            <button
              onClick={handleUploadDirect}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E2530] hover:bg-[#262F3D] text-[#F3F4F6] border border-[#364152] text-xs font-semibold shadow-sm transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-[#60A5FA]" />
              Tải ảnh trực tiếp lên
            </button>
          </div>
        </div>
      </div>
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
      {/* Point Color Eyedropper Mode Banner */}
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
      {/* Soft Proofing Active Badge */}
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
      {/* Mask Drawing Mode Banner */}
      {activeMaskTool && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#11222B]/95 border border-[#06B6D4]/45 backdrop-blur text-white shadow-lg rounded-xl px-3.5 py-2 flex items-center gap-3 text-xs"
        >
          <span>
            <b>Vẽ mặt nạ ({activeMaskTool === 'radial' ? 'Tròn / Elip' : activeMaskTool === 'rectangle' ? 'Chữ nhật' : 'Chuyển sắc tuyến tính'}):</b>{' '}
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
      {/* Manual Face Drawing Banner */}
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

      {/* Crop Toolbar Overlay */}
      {cropMode && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-[#161B22]/95 backdrop-blur border border-[#364152] shadow-2xl rounded-xl px-3 py-2 flex items-center gap-2 text-xs text-[#E5E7EB] whitespace-nowrap"
        >
          <span className="font-semibold text-[#F3F4F6] mr-1">Cắt &amp; Xoay:</span>
          <button
            onClick={() =>
              updateActiveAdjust({ rotate_deg: (activeEdit.adjust.rotate_deg - 90) % 360 })
            }
            className="p-1.5 rounded-lg hover:bg-[#262F3D]"
            title="Xoay trái 90°"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() =>
              updateActiveAdjust({ rotate_deg: (activeEdit.adjust.rotate_deg + 90) % 360 })
            }
            className="p-1.5 rounded-lg hover:bg-[#262F3D]"
            title="Xoay phải 90°"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <div className="h-4 w-px bg-[#364152]" />
          {[
            { label: 'Gốc', ratio: null },
            { label: '1:1', ratio: 1 },
            { label: '4:5', ratio: 4 / 5 },
            { label: '2:3', ratio: 2 / 3 },
            { label: '16:9', ratio: 16 / 9 },
          ].map((opt) => (
            <button
              key={opt.label}
              onClick={() => applyAspectCrop(opt.ratio)}
              className="px-2 py-1 rounded-md bg-[#1E2530] hover:bg-[#262F3D] hover:text-[#60A5FA] border border-[#262E3D] font-medium"
            >
              {opt.label}
            </button>
          ))}
          <div className="h-4 w-px bg-[#364152]" />
          <div className="flex items-center gap-0.5 bg-[#0D1117] p-0.5 rounded-md border border-[#262E3D]">
            {(
              [
                ['thirds', 'Lưới 1/3'],
                ['diagonal', 'Chéo'],
                ['none', 'Tắt lưới'],
              ] as const
            ).map(([gKey, gLabel]) => (
              <button
                key={gKey}
                onClick={() => setCropGuide(gKey)}
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium transition-colors ${
                  cropGuide === gKey
                    ? 'bg-[#1E2530] text-[#F3F4F6]'
                    : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
                }`}
              >
                {gLabel}
              </button>
            ))}
          </div>
          <button
            onClick={() => setCropMode(false)}
            className="mg-btn ml-1 px-2.5 py-1 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium"
          >
            Xong
          </button>
        </div>
      )}

      {/* Hold-Space Original Indicator */}
      {holdOriginal && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-black/80 border border-white/15 text-white text-xs font-semibold pointer-events-none shadow-lg">
          Đang xem Ảnh gốc (thả phím Space để quay lại)
        </div>
      )}

      {/* Live Hover Preset Preview Pill (non-destructive) */}
      {previewPreset && !holdOriginal && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-[#1E3A5F]/95 border border-[#3B82F6]/50 text-[#DBEAFE] text-xs font-semibold pointer-events-none shadow-lg">
          Xem trước: {previewPreset.name}
        </div>
      )}

      {/* Subtle Photo Loading / Hi-Res Upgrade Feedback */}
      {(imageLoading || upgradingHiRes) && !aiBusy && (
        <div className="absolute top-3 right-3 z-30 px-2.5 py-1 rounded-lg bg-[#161B22]/90 border border-[#262E3D] text-[#D1D5DB] text-[11px] font-medium flex items-center gap-1.5 pointer-events-none shadow-md">
          <Loader2 className="w-3 h-3 animate-spin text-[#06B6D4]" />
          {upgradingHiRes ? 'Đang nạp chi tiết độ phân giải cao...' : 'Đang tải ảnh...'}
        </div>
      )}

      {/* Main WebGL2 120FPS Image Stage (true native-pixel scale) */}
      <div
        className="flex-1 flex items-center justify-center p-5 overflow-hidden"
        onDoubleClick={handleDoubleClick}
      >
        <div
          ref={stageRef}
          className={`relative flex items-center justify-center shadow-2xl rounded-md overflow-hidden bg-[#0B0F19] ring-1 ring-white/10 shrink-0 ${
            isPanning ? '' : 'transition-transform duration-75'
          }`}
          style={{
            width: `${stageDisplayW}px`,
            height: `${stageDisplayH}px`,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
          }}
        >
          {/* Real-time 120 FPS WebGL2 GPU Canvas */}
          <canvas
            ref={canvasRef}
            className="w-full h-full block select-none"
          />

          {/* PixiJS v8 GPU Overlay Host (Crop Rule-of-Thirds Vector Grid) */}
          <div
            ref={pixiHostRef}
            className={`absolute inset-0 pointer-events-none ${cropMode && cropGuide === 'thirds' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Crisp SVG Composition Guide Overlay during Crop Mode */}
          {cropMode && cropGuide !== 'none' && (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none z-10"
              aria-hidden="true"
            >
              {cropGuide === 'thirds' ? (
                <>
                  <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                </>
              ) : (
                <>
                  <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(255,255,255,0.45)" strokeWidth="0.35" />
                  <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(255,255,255,0.25)" strokeWidth="0.3" strokeDasharray="2 2" />
                  <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(255,255,255,0.25)" strokeWidth="0.3" strokeDasharray="2 2" />
                </>
              )}
              <rect x="0.2" y="0.2" width="99.6" height="99.6" fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth="0.45" />
            </svg>
          )}

          {/* Before/After Comparison Overlay (uses SAME resolution tier as edited canvas!) */}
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

          {/* Interactive Local Mask Overlay & Handles (1:1 pixel viewBox -> crisp hairlines & perfectly round handles) */}
          {showMaskOverlay && !holdOriginal && (draftMask || (selectedMask && selectedMask.show_overlay)) && (() => {
            const activeObj = draftMask
              ? { id: 'draft', type: draftMask.type, geometry: draftMask.geometry, feather: 50, isDraft: true }
              : {
                  id: selectedMask!.id,
                  type: selectedMask!.type,
                  geometry: selectedMask!.geometry,
                  feather: selectedMask!.feather,
                  isDraft: false,
                };
            const g = activeObj.geometry;
            const W = stageDisplayW;
            const H = stageDisplayH;
            const cx = g.cx * W;
            const cy = g.cy * H;
            const rx = g.rx * W;
            const ry = g.ry * H;
            const x1 = g.x1 * W;
            const y1 = g.y1 * H;
            const x2 = g.x2 * W;
            const y2 = g.y2 * H;
            const fFrac = Math.max(0.05, 1 - (activeObj.feather / 100) * 0.85);
            const handleR = 4.5;
            const centerR = 5;
            return (
              <svg
                viewBox={`0 0 ${W} ${H}`}
                width={W}
                height={H}
                className="absolute inset-0 w-full h-full pointer-events-none z-20 overflow-visible"
              >
                <defs>
                  <filter id="mg-mask-handle-shadow" x="-50%" y="-50%" width="200%" height="200%">
                    <feDropShadow dx="0" dy="1" stdDeviation="1.2" floodColor="#000000" floodOpacity="0.55" />
                  </filter>
                </defs>
                {activeObj.type === 'linear' ? (
                  <>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="rgba(0,0,0,0.45)"
                      strokeWidth="2.5"
                    />
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="#06B6D4"
                      strokeWidth="1.25"
                      strokeDasharray="5 4"
                    />
                    <circle
                      cx={x1}
                      cy={y1}
                      r={centerR}
                      fill="#06B6D4"
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                      filter="url(#mg-mask-handle-shadow)"
                      className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
                      onPointerDown={(e) => !activeObj.isDraft && selectedMask && startMaskHandleDrag(e, 'linear-start', selectedMask)}
                    />
                    <circle
                      cx={x2}
                      cy={y2}
                      r={centerR}
                      fill="#3B82F6"
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                      filter="url(#mg-mask-handle-shadow)"
                      className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
                      onPointerDown={(e) => !activeObj.isDraft && selectedMask && startMaskHandleDrag(e, 'linear-end', selectedMask)}
                    />
                  </>
                ) : (
                  <g transform={`rotate(${g.rotation || 0} ${cx} ${cy})`}>
                    {activeObj.type === 'radial' ? (
                      <>
                        <ellipse
                          cx={cx}
                          cy={cy}
                          rx={rx}
                          ry={ry}
                          fill="rgba(6, 182, 212, 0.08)"
                          stroke="rgba(0, 0, 0, 0.4)"
                          strokeWidth="2.5"
                          className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
                          onPointerDown={(e) => !activeObj.isDraft && selectedMask && startMaskHandleDrag(e, 'move', selectedMask)}
                        />
                        <ellipse
                          cx={cx}
                          cy={cy}
                          rx={rx}
                          ry={ry}
                          fill="none"
                          stroke="#3B82F6"
                          strokeWidth="1.25"
                        />
                        <ellipse
                          cx={cx}
                          cy={cy}
                          rx={rx * fFrac}
                          ry={ry * fFrac}
                          fill="none"
                          stroke="rgba(6, 182, 212, 0.8)"
                          strokeWidth="1"
                          strokeDasharray="4 4"
                        />
                      </>
                    ) : (
                      <>
                        <rect
                          x={cx - rx}
                          y={cy - ry}
                          width={rx * 2}
                          height={ry * 2}
                          fill="rgba(6, 182, 212, 0.08)"
                          stroke="rgba(0, 0, 0, 0.4)"
                          strokeWidth="2.5"
                          className={activeObj.isDraft ? '' : 'pointer-events-auto cursor-move'}
                          onPointerDown={(e) => !activeObj.isDraft && selectedMask && startMaskHandleDrag(e, 'move', selectedMask)}
                        />
                        <rect
                          x={cx - rx}
                          y={cy - ry}
                          width={rx * 2}
                          height={ry * 2}
                          fill="none"
                          stroke="#3B82F6"
                          strokeWidth="1.25"
                        />
                        <rect
                          x={cx - rx * fFrac}
                          y={cy - ry * fFrac}
                          width={rx * 2 * fFrac}
                          height={ry * 2 * fFrac}
                          fill="none"
                          stroke="rgba(6, 182, 212, 0.8)"
                          strokeWidth="1"
                          strokeDasharray="4 4"
                        />
                      </>
                    )}

                    {/* Perfectly round Center, Resize (E/W/N/S) & Rotate Handles */}
                    {!activeObj.isDraft && selectedMask && (
                      <g filter="url(#mg-mask-handle-shadow)">
                        <circle
                          cx={cx}
                          cy={cy}
                          r={centerR}
                          fill="#3B82F6"
                          stroke="#FFFFFF"
                          strokeWidth="1.5"
                          className="pointer-events-auto cursor-move"
                          onPointerDown={(e) => startMaskHandleDrag(e, 'move', selectedMask)}
                        />
                        <circle
                          cx={cx + rx}
                          cy={cy}
                          r={handleR}
                          fill="#FFFFFF"
                          stroke="#3B82F6"
                          strokeWidth="1.5"
                          className="pointer-events-auto cursor-ew-resize"
                          onPointerDown={(e) => startMaskHandleDrag(e, 'resize-e', selectedMask)}
                        />
                        <circle
                          cx={cx - rx}
                          cy={cy}
                          r={handleR}
                          fill="#FFFFFF"
                          stroke="#3B82F6"
                          strokeWidth="1.5"
                          className="pointer-events-auto cursor-ew-resize"
                          onPointerDown={(e) => startMaskHandleDrag(e, 'resize-w', selectedMask)}
                        />
                        <circle
                          cx={cx}
                          cy={cy - ry}
                          r={handleR}
                          fill="#FFFFFF"
                          stroke="#3B82F6"
                          strokeWidth="1.5"
                          className="pointer-events-auto cursor-ns-resize"
                          onPointerDown={(e) => startMaskHandleDrag(e, 'resize-n', selectedMask)}
                        />
                        <circle
                          cx={cx}
                          cy={cy + ry}
                          r={handleR}
                          fill="#FFFFFF"
                          stroke="#3B82F6"
                          strokeWidth="1.5"
                          className="pointer-events-auto cursor-ns-resize"
                          onPointerDown={(e) => startMaskHandleDrag(e, 'resize-s', selectedMask)}
                        />
                        {/* Rotation Handle 18px above top edge */}
                        <line
                          x1={cx}
                          y1={cy - ry - handleR}
                          x2={cx}
                          y2={cy - ry - 18}
                          stroke="#06B6D4"
                          strokeWidth="1.25"
                        />
                        <circle
                          cx={cx}
                          cy={cy - ry - 22}
                          r={handleR}
                          fill="#06B6D4"
                          stroke="#FFFFFF"
                          strokeWidth="1.5"
                          className="pointer-events-auto cursor-grab"
                          onPointerDown={(e) => startMaskHandleDrag(e, 'rotate', selectedMask)}
                        />
                      </g>
                    )}
                  </g>
                )}
              </svg>
            );
          })()}

          {/* Face Detection, Selection & Manual Face Overlay */}
          {(showFaceBoxes || manualFaceMode) &&
            detectedFaces.map((f, idx) => {
              const isSel = f.selected !== false;
              return (
                <div
                  key={idx}
                  onMouseDown={(e) => {
                    if (!manualFaceMode) e.stopPropagation();
                  }}
                  onClick={(e) => {
                    if (manualFaceMode) return;
                    e.stopPropagation();
                    toggleFaceSelected(f);
                  }}
                  onDoubleClick={(e) => {
                    if (manualFaceMode) return;
                    e.stopPropagation();
                    selectOnlyFace(f);
                  }}
                  style={{
                    left: `${f.x * 100}%`,
                    top: `${f.y * 100}%`,
                    width: `${f.w * 100}%`,
                    height: `${f.h * 100}%`,
                  }}
                  title="Bấm vào khung: Chọn / Bỏ chọn chỉnh sửa mặt này • Nhấp đúp: Chỉ sửa mặt này"
                  className={`absolute rounded-lg transition-all ${
                    manualFaceMode ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer'
                  } ${
                    !isSel
                      ? 'border-2 border-dashed border-gray-300/90 bg-black/15 opacity-75 hover:opacity-100'
                      : f.is_manual
                      ? 'border-2 border-emerald-500 shadow-[0_0_0_1px_rgba(255,255,255,0.85)] hover:bg-emerald-500/10'
                      : 'border-2 border-[#2563EB] shadow-[0_0_0_1px_rgba(255,255,255,0.85)] hover:bg-[#2563EB]/10'
                  }`}
                >
                  <div
                    className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded text-white text-[10px] font-semibold whitespace-nowrap flex items-center gap-1 shadow-sm ${
                      !isSel
                        ? 'bg-gray-600/90'
                        : f.is_manual
                        ? 'bg-emerald-600'
                        : 'bg-[#2563EB]'
                    }`}
                  >
                    {isSel && <Check className="w-2.5 h-2.5" />}
                    <span>
                      {!isSel
                        ? `Mặt #${idx + 1} (Bỏ qua)`
                        : f.is_manual
                        ? `Thủ công #${idx + 1}`
                        : `Mặt #${idx + 1}${
                            f.confidence ? ` • ${Math.round(f.confidence * 100)}%` : ''
                          }`}
                    </span>
                    <button
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeOrExcludeFace(f);
                      }}
                      className="pointer-events-auto hover:bg-black/30 rounded p-0.5 ml-0.5"
                      title="Xóa hẳn khung này"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              );
            })}

          {/* Live Draft Box while user drags manual face rectangle */}
          {draftFace && (
            <div
              style={{
                left: `${draftFace.x * 100}%`,
                top: `${draftFace.y * 100}%`,
                width: `${draftFace.w * 100}%`,
                height: `${draftFace.h * 100}%`,
              }}
              className="absolute border-2 border-dashed border-emerald-400 bg-emerald-400/15 rounded-lg pointer-events-none"
            />
          )}
        </div>
      </div>

      {/* Bottom Floating Status & Zoom Controls (uniform height, zero wrapping at 1280px) */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none"
      >
        <div className="pointer-events-auto h-7 flex items-center gap-2 bg-[#161B22]/90 backdrop-blur border border-[#262E3D] px-2.5 rounded-lg shadow-lg text-[11px] text-[#9CA3AF] whitespace-nowrap min-w-0">
          <span className="font-semibold text-[#F3F4F6] max-w-[150px] xl:max-w-[200px] truncate">
            {activePhoto.name}
          </span>
          {activePhoto.is_raw && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold text-[10px] shrink-0">
              RAW
            </span>
          )}
          {aiBusy ? (
            <span className="flex items-center gap-1 text-[#06B6D4] font-medium shrink-0">
              <Loader2 className="w-3 h-3 animate-spin" />
              Đang xử lý AI...
            </span>
          ) : (
            <span className="flex items-center gap-1 text-emerald-400 font-semibold shrink-0">
              <Zap className="w-3 h-3" />
              {gpuMs > 0 ? `${gpuMs} ms` : 'Sẵn sàng'}
              {renderElapsedMs > 0 && needsBackendBase ? ` (AI ${renderElapsedMs} ms)` : ''}
            </span>
          )}
          {uploadedDims.width > 0 && (
            <span
              className="hidden xl:inline text-[10.5px] text-[#9CA3AF] tabular-nums border-l border-[#262E3D] pl-2"
              title={`Đang hiển thị texture ${uploadedDims.width}×${uploadedDims.height} px${srcDims.width ? ` / Ảnh gốc ${srcDims.width}×${srcDims.height} px` : ''}`}
            >
              {uploadedDims.width}×{uploadedDims.height}
            </span>
          )}
          <span className="hidden 2xl:inline text-[#6B7280] border-l border-[#262E3D] pl-2">
            Ctrl + Cuộn: Phóng to/thu nhỏ • 0: Vừa khung • 1: 100% gốc • Giữ Space: Xem ảnh gốc
          </span>
        </div>

        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto h-7 flex items-center gap-0.5 bg-[#161B22]/90 backdrop-blur border border-[#262E3D] px-1 rounded-lg shadow-lg shrink-0"
        >
          <button
            onClick={() => {
              setZoomMode('fit');
              setPan({ x: 0, y: 0 });
            }}
            className={`mg-btn text-[10.5px] font-medium px-1.5 py-0.5 rounded ${
              zoomMode === 'fit' ? 'bg-[#3B82F6] text-white' : 'hover:bg-[#262F3D] text-[#D1D5DB]'
            }`}
            title="Vừa khung hình (Phím 0)"
          >
            Vừa khung
          </button>
          <button
            onClick={() => {
              setZoomMode('fill');
              setPan({ x: 0, y: 0 });
            }}
            className={`mg-btn text-[10.5px] font-medium px-1.5 py-0.5 rounded ${
              zoomMode === 'fill' ? 'bg-[#3B82F6] text-white' : 'hover:bg-[#262F3D] text-[#D1D5DB]'
            }`}
            title="Lấp đầy vùng xem ảnh"
          >
            Lấp đầy
          </button>
          <div className="h-3.5 w-px bg-[#262E3D] mx-0.5" />
          <button
            onClick={() => {
              const next = Math.max(Math.min(0.1, fitScale * 0.5), +(effectiveScale / 1.25).toFixed(4));
              setZoomMode('custom');
              setScale(next);
            }}
            aria-label="Thu nhỏ"
            className="mg-btn p-1 rounded hover:bg-[#262F3D] text-[#D1D5DB]"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <select
            aria-label="Mức phóng đại"
            value={
              zoomMode === 'fit'
                ? 'fit'
                : zoomMode === 'fill'
                ? 'fill'
                : [1, 2, 3, 4].includes(Number(effectiveScale.toFixed(2)))
                ? String(Number(effectiveScale.toFixed(2)))
                : 'custom'
            }
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'fit') {
                setZoomMode('fit');
                setPan({ x: 0, y: 0 });
              } else if (v === 'fill') {
                setZoomMode('fill');
                setPan({ x: 0, y: 0 });
              } else if (v !== 'custom') {
                setZoomMode('custom');
                setScale(Number(v));
              }
            }}
            className="bg-transparent text-[11px] font-semibold text-[#F3F4F6] px-1 py-0.5 rounded hover:bg-[#262F3D] outline-none tabular-nums cursor-pointer"
            title="Tỷ lệ pixel gốc thực tế (100% = 1:1 pixel nguồn)"
          >
            <option value="fit">Vừa ({Math.round(fitScale * 100)}%)</option>
            <option value="fill">Đầy ({Math.round(fillScale * 100)}%)</option>
            <option value="1">100%</option>
            <option value="2">200%</option>
            <option value="3">300%</option>
            <option value="4">400%</option>
            {zoomMode === 'custom' && ![1, 2, 3, 4].includes(Number(effectiveScale.toFixed(2))) && (
              <option value="custom">{Math.round(effectiveScale * 100)}%</option>
            )}
          </select>
          <button
            onClick={() => {
              const next = Math.min(4.0, +(effectiveScale * 1.25).toFixed(4));
              setZoomMode('custom');
              setScale(next);
            }}
            aria-label="Phóng to"
            className="mg-btn p-1 rounded hover:bg-[#262F3D] text-[#D1D5DB]"
            title="Phóng to"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setZoomMode('custom');
              setScale(1.0);
            }}
            aria-label="Tỷ lệ gốc 100%"
            className="mg-btn p-1 rounded hover:bg-[#262F3D] text-[#D1D5DB]"
            title="Xem đúng tỷ lệ gốc 100% (1:1 pixel, Phím 1)"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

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
import { PixiViewportStage } from '../engine/pixiViewportStage';
import { WebGLColorEngine } from '../engine/webglColorEngine';
import { useAppStore } from '../store/useAppStore';
import { FaceBox } from '../types';

export const ImageViewport: React.FC = () => {
  const {
    photos,
    activePhotoId,
    editsByPhoto,
    compareMode,
    showFaceBoxes,
    manualFaceMode,
    cropMode,
    detectedFaces,
    renderElapsedMs,
    customLUTs,
    activeLutId,
    lutStrength,
    getEdit,
    setAlbum,
    addPhotos,
    setDetectedFaces,
    setHistogram,
    updateActiveAdjust,
    setCropMode,
    setManualFaceMode,
    addManualFace,
    toggleFaceSelected,
    selectOnlyFace,
    removeOrExcludeFace,
    showToast,
  } = useAppStore();

  const activePhoto = photos.find((p) => p.id === activePhotoId) || null;
  const activeEdit = getEdit(activePhotoId);

  const [baseImgUrl, setBaseImgUrl] = useState<string | null>(null);
  const [textureVersion, setTextureVersion] = useState(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [gpuMs, setGpuMs] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [holdOriginal, setHoldOriginal] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [draftFace, setDraftFace] = useState<FaceBox | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pixiHostRef = useRef<HTMLDivElement>(null);
  const pixiStageRef = useRef<PixiViewportStage | null>(null);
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

  // Initialize PixiJS v8 GPU Stage overlay for crisp hardware Rule-of-Thirds crop grid
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return;
    let alive = true;
    const stage = new PixiViewportStage();
    stage
      .init(host)
      .then(() => {
        if (alive) pixiStageRef.current = stage;
        else stage.destroy();
      })
      .catch(() => {});
    return () => {
      alive = false;
      stage.destroy();
      pixiStageRef.current = null;
    };
  }, [activePhoto?.id]);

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

  // Reset zoom/pan on photo switch
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [activePhotoId]);

  useEffect(() => {
    if (zoom <= 1) setPan({ x: 0, y: 0 });
  }, [zoom]);

  // Hold Spacebar to view original
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        setHoldOriginal(true);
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
  }, []);

  // Native non-passive wheel listener for smooth Ctrl + Scroll Zoom
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setZoom((prev) => {
        const next = Math.max(0.5, Math.min(5, +(prev * factor).toFixed(3)));
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activePhoto?.id]);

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

  // Stage 1: Fetch base proxy (RAW decode / AI base) ONLY when photo, crop, or AI changes!
  useEffect(() => {
    if (!activePhoto) {
      setBaseImgUrl(null);
      return;
    }

    if (!needsBackendBase) {
      setBaseImgUrl(api.originalUrl(activePhoto.path, 1400));
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setAiBusy(true);
      try {
        // skip_color = true -> Python runs ONLY DirectML AI / crop; WebGL2 grades color at 120 FPS!
        const res = await api.renderPreview(
          activePhoto.path,
          activeEdit,
          showFaceBoxes || manualFaceMode || activeEdit.beauty.enabled,
          1400,
          true,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setBaseImgUrl(res.image_base64);
          setDetectedFaces(res.faces, res.elapsed_ms);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          console.error('AI base render error:', err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setAiBusy(false);
        }
      }
    }, 60);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiGeomKey, needsBackendBase]);

  // Upload base image into WebGL2 GPU texture whenever baseImgUrl updates
  useEffect(() => {
    if (!baseImgUrl) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled || !glEngineRef.current) return;
      glEngineRef.current.uploadImage(img);
      setTextureVersion((v) => v + 1);
    };
    img.src = baseImgUrl;
    return () => {
      cancelled = true;
    };
  }, [baseImgUrl]);

  // Stage 2: 120 FPS Instant WebGL2 GPU Color + 3D LUT Render + Web Worker Live Histogram
  useEffect(() => {
    if (!glEngineRef.current || textureVersion === 0) return;
    const raf = requestAnimationFrame(() => {
      if (!glEngineRef.current) return;
      const ms = glEngineRef.current.render(
        activeEdit.xmp,
        holdOriginal ? 0 : activeEdit.adjust.preset_amount,
        activeLutId ? lutStrength : 0
      );
      setGpuMs(ms);

      // Update PixiJS GPU crop grid when cropMode is active
      if (pixiStageRef.current && canvasRef.current) {
        pixiStageRef.current.updateFromWebGLCanvas(canvasRef.current, 1, 0, 0, cropMode);
      }

      // Compute 256-bin RGB Histogram off the main thread in Web Worker!
      if (workerRef.current) {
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
    activeLutId,
    lutStrength,
    holdOriginal,
    cropMode,
    textureVersion,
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

  const handleStageMouseDown = (e: React.MouseEvent) => {
    if (draggingSplitRef.current || e.button !== 0) return;

    if (manualFaceMode && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        e.preventDefault();
        const pt = clientToNormalizedStage(e.clientX, e.clientY);
        drawingFaceStartRef.current = pt;
        setDraftFace({ x: pt.x, y: pt.y, w: 0, h: 0, is_manual: true });
        return;
      }
    }

    if (zoom > 1) {
      e.preventDefault();
      setIsPanning(true);
      panStartRef.current = {
        mouseX: e.clientX,
        mouseY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
    }
  };

  const handleStageMouseMove = (e: React.MouseEvent) => {
    if (draggingSplitRef.current) {
      handleSplitMove(e.clientX);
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

  const handleStageMouseUp = () => {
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
    if (zoom > 1.05) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      setZoom(2.2);
    }
  };

  if (!activePhoto) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#F7F8FA] p-8 text-center">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
          onChange={handleFileInputChange}
          className="hidden"
        />
        <div className="max-w-lg bg-white border border-[#E5E7EB] rounded-2xl p-8 shadow-sm space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mx-auto">
            <UploadCloud className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[#111827]">Bắt đầu chỉnh sửa Album ảnh</h2>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              Chọn cả <b>thư mục làm Album</b> (giống Lightroom) hoặc <b>tải ảnh trực tiếp lên</b>{' '}
              (JPEG, PNG, RAW). Bạn cũng có thể kéo thả ảnh hoặc thư mục thẳng vào cửa sổ này.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 flex-wrap">
            <button
              onClick={handleOpenAlbum}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <FolderOpen className="w-4 h-4" />
              Chọn thư mục Album
            </button>
            <button
              onClick={handleUploadDirect}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-[#F7F8FA] text-[#111827] border border-[#D1D5DB] text-xs font-semibold shadow-sm transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-[#2563EB]" />
              Tải ảnh trực tiếp lên
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={viewportRef}
      className={`flex-1 flex flex-col bg-[#F1F3F6] relative overflow-hidden ${
        manualFaceMode
          ? 'cursor-crosshair'
          : zoom > 1
          ? isPanning
            ? 'cursor-grabbing'
            : 'cursor-grab'
          : 'cursor-default'
      }`}
      onMouseDown={handleStageMouseDown}
      onMouseMove={handleStageMouseMove}
      onMouseUp={handleStageMouseUp}
      onMouseLeave={handleStageMouseUp}
    >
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
          className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-white/95 backdrop-blur border border-[#E5E7EB] shadow-md rounded-xl px-3 py-2 flex items-center gap-2 text-xs"
        >
          <span className="font-semibold text-[#111827] mr-1">Cắt & Xoay:</span>
          <button
            onClick={() =>
              updateActiveAdjust({ rotate_deg: (activeEdit.adjust.rotate_deg - 90) % 360 })
            }
            className="p-1.5 rounded-lg hover:bg-[#F1F3F6]"
            title="Xoay trái 90°"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() =>
              updateActiveAdjust({ rotate_deg: (activeEdit.adjust.rotate_deg + 90) % 360 })
            }
            className="p-1.5 rounded-lg hover:bg-[#F1F3F6]"
            title="Xoay phải 90°"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <div className="h-4 w-px bg-[#E5E7EB]" />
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
              className="px-2 py-1 rounded-md bg-[#F7F8FA] hover:bg-[#EFF6FF] hover:text-[#2563EB] border border-[#E5E7EB] font-medium"
            >
              {opt.label}
            </button>
          ))}
          <button
            onClick={() => setCropMode(false)}
            className="ml-1 px-2.5 py-1 rounded-md bg-[#2563EB] text-white font-medium"
          >
            Xong
          </button>
        </div>
      )}

      {/* Hold-Space Original Indicator */}
      {holdOriginal && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-black/75 text-white text-xs font-semibold pointer-events-none">
          Đang xem Ảnh gốc (thả phím Space để quay lại)
        </div>
      )}

      {/* Main WebGL2 120FPS Image Stage */}
      <div
        className="flex-1 flex items-center justify-center p-5 overflow-hidden"
        onDoubleClick={handleDoubleClick}
      >
        <div
          ref={stageRef}
          className={`relative max-w-full max-h-full flex items-center justify-center shadow-lg rounded-lg overflow-hidden bg-white ${
            isPanning ? '' : 'transition-transform duration-100'
          }`}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          }}
        >
          {/* Real-time 120 FPS WebGL2 GPU Canvas */}
          <canvas
            ref={canvasRef}
            className="max-w-full max-h-[calc(100vh-220px)] w-auto h-auto object-contain block select-none"
          />

          {/* PixiJS v8 GPU Overlay Host (Crop Rule-of-Thirds Vector Grid) */}
          <div
            ref={pixiHostRef}
            className={`absolute inset-0 pointer-events-none ${cropMode ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Before/After Comparison Overlay */}
          {compareMode && !holdOriginal && (
            <>
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <img
                  src={api.originalUrl(activePhoto.path, 1400)}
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
                onMouseDown={(e) => {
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

      {/* Bottom Floating Status & Zoom Controls */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-4 right-4 flex items-center justify-between pointer-events-none"
      >
        <div className="pointer-events-auto flex items-center gap-2 bg-white/90 backdrop-blur border border-[#E5E7EB] px-2.5 py-1 rounded-lg shadow-sm text-[11px] text-[#374151]">
          <span className="font-semibold text-[#111827] max-w-[180px] truncate">
            {activePhoto.name}
          </span>
          {activePhoto.is_raw && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
              RAW
            </span>
          )}
          {aiBusy ? (
            <span className="flex items-center gap-1 text-violet-600 font-medium">
              <Loader2 className="w-3 h-3 animate-spin" />
              Đang tính AI GPU...
            </span>
          ) : (
            <span className="flex items-center gap-1 text-emerald-600 font-semibold">
              <Zap className="w-3 h-3" />
              {gpuMs > 0 ? `${gpuMs} ms GPU` : 'WebGL2'}
              {renderElapsedMs > 0 && needsBackendBase ? ` (AI ${renderElapsedMs} ms)` : ''}
            </span>
          )}
          <span className="hidden xl:inline text-[#9CA3AF] border-l border-[#E5E7EB] pl-2">
            Ctrl + Cuộn: Zoom • Kéo: Di chuyển • Giữ Space: Xem gốc
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1 bg-white/90 backdrop-blur border border-[#E5E7EB] p-1 rounded-lg shadow-sm">
          <button
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
            className="p-1 rounded hover:bg-[#F1F3F6] text-[#374151]"
            title="Thu nhỏ"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] font-medium w-10 text-center text-[#111827]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(5, +(z + 0.25).toFixed(2)))}
            className="p-1 rounded hover:bg-[#F1F3F6] text-[#374151]"
            title="Phóng to"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="p-1 rounded hover:bg-[#F1F3F6] text-[#374151]"
            title="Vừa khung (100%)"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

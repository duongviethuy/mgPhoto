import React, { Suspense, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, UploadCloud, X, XCircle } from 'lucide-react';
import { api, WS_URL } from './api/client';
import { loadAllLUTsFromDB } from './db/catalogDb';
import { floatDataToRgbaLUT } from './engine/lutEngine';
import { AdjustPanel } from './components/AdjustPanel';
import { Filmstrip } from './components/Filmstrip';
import { ImageViewport } from './components/ImageViewport';
import { MgPhotoLogo } from './components/MgPhotoLogo';
import { PresetSidebar } from './components/PresetSidebar';
import { TopBar } from './components/TopBar';
import { useAppStore } from './store/useAppStore';
import { loadPreferences, readSynchronousPreferences, subscribePreferences } from './store/preferences';

// Tải lười hộp thoại Xuất ảnh & Cài đặt — chỉ nạp chunk khi người dùng thực sự mở
const ExportModal = React.lazy(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal }))
);
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);

export default function App() {
  const backendReady = useAppStore((s) => s.backendReady);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const toastVariant = useAppStore((s) => s.toastVariant);
  const exportModalOpen = useAppStore((s) => s.exportModalOpen);
  const settingsModalOpen = useAppStore((s) => s.settingsModalOpen);
  const shortcutsModalOpen = useAppStore((s) => s.shortcutsModalOpen);
  const setShortcutsModalOpen = useAppStore((s) => s.setShortcutsModalOpen);
  const setBackendReady = useAppStore((s) => s.setBackendReady);
  const setAICatalog = useAppStore((s) => s.setAICatalog);
  const setCombos = useAppStore((s) => s.setCombos);
  const setPresets = useAppStore((s) => s.setPresets);
  const addPhotos = useAppStore((s) => s.addPhotos);
  const setRecentAlbums = useAppStore((s) => s.setRecentAlbums);
  const setAlbum = useAppStore((s) => s.setAlbum);
  const setCustomLUTs = useAppStore((s) => s.setCustomLUTs);
  const updateModelProgress = useAppStore((s) => s.updateModelProgress);
  const setExportProgress = useAppStore((s) => s.setExportProgress);
  const setAutoDevelopProgress = useAppStore((s) => s.setAutoDevelopProgress);
  const applyAutoDevelopReport = useAppStore((s) => s.applyAutoDevelopReport);
  const showToast = useAppStore((s) => s.showToast);

  const [dragOver, setDragOver] = useState(false);
  const [splashVisible, setSplashVisible] = useState(true);
  const [splashFading, setSplashFading] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => readSynchronousPreferences().reducedMotion);

  useEffect(() => {
    let live = true;
    loadPreferences().then((prefs) => { if (live) useAppStore.getState().setShowFaceBoxes(prefs.showFaceBoxes); });
    const unsubscribe = subscribePreferences((prefs) => { setReducedMotion(prefs.reducedMotion); useAppStore.getState().setShowFaceBoxes(prefs.showFaceBoxes); });
    return () => { live = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!shortcutsModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShortcutsModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcutsModalOpen, setShortcutsModalOpen]);

  // Keep branded startup splash visible briefly so logo & tagline always appear smoothly on launch
  useEffect(() => {
    if (!backendReady) return;
    const fadeTimer = setTimeout(() => setSplashFading(true), 950);
    const hideTimer = setTimeout(() => setSplashVisible(false), 1350);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, [backendReady]);

  // Boot: wait for local Python engine, load saved preset folder, combos, and AI models catalog
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      for (let attempt = 0; attempt < 30; attempt++) {
        if (cancelled) return;
        try {
          const health = await api.health();
          if (health.status === 'ok') {
            setBackendReady(true, health.gpu);
            const [catalogRes, combosRes, cfgRes] = await Promise.all([
              api.getAIModels(),
              api.listCombos(),
              api.getConfig(),
            ]);
            setAICatalog(catalogRes);
            setCombos(combosRes.combos);
            const localPrefs = (() => { try { return JSON.parse(localStorage.getItem('mgphoto.preferences.v1') || '{}'); } catch { return {}; } })();
            if (cfgRes.export_format || cfgRes.export_quality || cfgRes.export_quality_mode || cfgRes.preserve_metadata !== undefined) {
              const legacy = {
                schemaVersion: 1,
                theme: ['light', 'dark', 'system'].includes(localPrefs.theme) ? localPrefs.theme : 'system',
                uiScale: [90, 100, 110, 120].includes(localPrefs.uiScale) ? localPrefs.uiScale : 100,
                density: localPrefs.density || 'comfortable',
                reducedMotion: Boolean(localPrefs.reducedMotion), tooltips: localPrefs.tooltips !== false,
                rememberWorkspace: true, showFilmstrip: true, showHistogram: true, showFaceBoxes: false,
                viewerBackground: 'graphite', autoFitOnPhotoChange: true, confirmReset: true, autoUpdatePreview: true,
                exportFormat: cfgRes.export_format || 'jpeg', jpegQuality: cfgRes.export_quality || 92,
                exportQuality: cfgRes.export_quality_mode || 'maximum', preserveExif: cfgRes.preserve_metadata ?? true,
              };
              if (!localPrefs.exportFormat) {
                try { localStorage.setItem('mgphoto.preferences.v1', JSON.stringify({ ...legacy, ...localPrefs })); } catch { /* best-effort migration */ }
              }
            }
            // Restore saved 3D .cube LUTs from Dexie IndexedDB
            loadAllLUTsFromDB().then((stored) => {
              if (stored.length > 0) {
                setCustomLUTs(
                  stored.map((l) => ({
                    id: l.id,
                    name: l.name,
                    size: l.size,
                    floatData: l.data,
                    rgbaData: floatDataToRgbaLUT(l.data, l.size),
                  }))
                );
              }
            });
            if (cfgRes.recent_albums) {
              setRecentAlbums(cfgRes.recent_albums);
            }
            if (localPrefs.rememberWorkspace !== false && cfgRes.last_album_folder && !useAppStore.getState().albumFolder) {
              api.scanAlbum(cfgRes.last_album_folder).then((album) => {
                if (!cancelled) setAlbum(album.folder, album.photos, album.album_name, album.sub_albums, album.recent_albums);
              }).catch(() => {});
            }
            if (cfgRes.preset_folder) {
              api
                .scanPresets(cfgRes.preset_folder)
                .then((p) => setPresets(p.folder, p.presets))
                .catch(() => {});
            }
            return;
          }
        } catch {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    };

    boot();
    return () => {
      cancelled = true;
    };
  }, [setBackendReady, setAICatalog, setCombos, setPresets, setRecentAlbums]);

  // Realtime WebSocket for model downloads & batch export progress
  useEffect(() => {
    if (!backendReady) return;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      ws = new WebSocket(WS_URL);
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'model_progress') {
            updateModelProgress(data);
          } else if (data.type === 'export_progress') {
            setExportProgress(data);
            if (data.status === 'done') {
              const s = useAppStore.getState();
              const failedFiles = new Set<string>(
                Array.isArray(data.errors) ? data.errors.map((e: string) => e.toLowerCase()) : []
              );
              const exportedIds: string[] = [];
              const failedIds: string[] = [];
              for (const p of s.photos) {
                const isFailed = Array.from(failedFiles).some((err) =>
                  err.includes(p.name.toLowerCase())
                );
                if (isFailed) failedIds.push(p.id);
                else exportedIds.push(p.id);
              }
              if (exportedIds.length > 0 || failedIds.length > 0) {
                s.markPhotosExported(exportedIds, failedIds);
              }
            }
          } else if (data.type === 'auto_develop_progress') {
            setAutoDevelopProgress(data);
            if (data.latest_result?.image_path) {
              const target = useAppStore
                .getState()
                .photos.find((p) => p.path === data.latest_result.image_path || p.id === data.latest_result.image_path);
              if (target) {
                applyAutoDevelopReport(target.id, data.latest_result, 100);
              }
            }
          }
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        reconnectTimer = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [backendReady, updateModelProgress, setExportProgress, setAutoDevelopProgress, applyAutoDevelopReport]);

  if (!backendReady) {
    return (
      <div className="mg-keep-dark h-full w-full bg-[#0B0F19] flex flex-col items-center justify-center gap-5 text-center select-none">
        <div className="relative flex flex-col items-center gap-3">
          <div className="w-40 h-40 rounded-3xl bg-white/[0.03] border border-white/10 shadow-2xl flex items-center justify-center p-4">
            <MgPhotoLogo variant="full" className="w-full h-full text-white" />
          </div>
          <div className="text-xs font-medium tracking-[0.22em] uppercase text-slate-300">
            See More. Create Better.
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 text-[#06B6D4] animate-spin" />
          <span>Đang khởi động lõi xử lý ảnh và AI cục bộ...</span>
        </div>
      </div>
    );
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    // In Electron, extract real local paths without duplicating files
    const localPaths: string[] = [];
    if (window.mgElectron?.getPathForFile) {
      for (const f of Array.from(files)) {
        const p = window.mgElectron.getPathForFile(f);
        if (p) localPaths.push(p);
      }
    }

    try {
      if (localPaths.length === 1) {
        // Check if user dropped a single folder (treat folder as Album!)
        try {
          const albumRes = await api.scanAlbum(localPaths[0]);
          setAlbum(
            albumRes.folder,
            albumRes.photos,
            albumRes.album_name,
            albumRes.sub_albums,
            albumRes.recent_albums
          );
          showToast(`Đã mở album "${albumRes.album_name}" (${albumRes.count} ảnh).`);
          return;
        } catch {
          // Not a folder — fall through to add as photo file
        }
      }

      if (localPaths.length > 0) {
        const res = await api.addPhotoFiles(localPaths);
        if (res.count > 0) {
          addPhotos(res.photos);
          showToast(`Đã thêm ${res.count} ảnh vào danh sách chỉnh sửa.`);
        } else {
          showToast('Không tìm thấy tệp ảnh hợp lệ trong mục vừa thả.');
        }
      } else {
        const res = await api.uploadPhotoFiles(files);
        if (res.count > 0) {
          addPhotos(res.photos);
          showToast(`Đã tải lên ${res.count} ảnh.`);
        }
      }
    } catch (err: any) {
      showToast(`Lỗi nhận ảnh kéo thả: ${err.message || err}`);
    }
  };

  return (
    <div
      className={`h-full w-full flex flex-col bg-[#0D1117] text-[#F3F4F6] overflow-hidden relative ${reducedMotion ? '[&_*]:!transition-none [&_*]:!animate-none' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      <TopBar />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <PresetSidebar />

        <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <ImageViewport />
          <Filmstrip />
        </main>

        <AdjustPanel />
      </div>

      <Suspense fallback={null}>
        {exportModalOpen && <ExportModal />}
        {settingsModalOpen && <SettingsModal />}
      </Suspense>

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div
          onDragLeave={() => setDragOver(false)}
          className="fixed inset-0 z-50 bg-[#3B82F6]/15 backdrop-blur-[3px] flex items-center justify-center p-8 pointer-events-none"
        >
          <div className="bg-[#161B22] border-2 border-dashed border-[#3B82F6] rounded-2xl px-10 py-8 shadow-2xl text-center space-y-2">
            <UploadCloud className="w-10 h-10 text-[#60A5FA] mx-auto" />
            <div className="text-sm font-bold text-[#F3F4F6]">
              Thả ảnh hoặc thư mục Album vào đây
            </div>
            <div className="text-xs text-[#9CA3AF]">
              Hỗ trợ JPEG, PNG, WebP và ảnh RAW (CR2, CR3, NEF, ARW, DNG...)
            </div>
          </div>
        </div>
      )}

      {/* Branded Startup Splash Overlay (smooth fade-out once engine is ready) */}
      {splashVisible && (
        <div
          className={`mg-keep-dark fixed inset-0 z-[100] bg-[#0B0F19] flex flex-col items-center justify-center gap-4 text-center select-none transition-opacity duration-400 ${
            splashFading ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <div className="w-44 h-44 rounded-3xl bg-white/[0.04] border border-white/10 shadow-2xl flex items-center justify-center p-4">
            <MgPhotoLogo variant="full" className="w-full h-full text-white" />
          </div>
          <div className="text-xs font-medium tracking-[0.22em] uppercase text-slate-300">
            See More. Create Better.
          </div>
        </div>
      )}

      {/* Studio Toast Notification (positioned cleanly top-center below TopBar so it never covers Filmstrip/controls) */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className={`mg-toast fixed top-[60px] left-1/2 z-50 px-3.5 py-2 rounded-xl border text-xs font-medium shadow-2xl flex items-center gap-2 max-w-[90vw] ${
            toastVariant === 'error'
              ? 'bg-[#2A1418] border-red-500/45 text-red-200'
              : toastVariant === 'warning'
              ? 'bg-[#2A2010] border-amber-500/45 text-amber-200'
              : toastVariant === 'success'
              ? 'bg-[#10241D] border-emerald-500/40 text-emerald-200'
              : 'bg-[#1E2530] border-[#364152] text-[#F3F4F6]'
          }`}
        >
          {toastVariant === 'error' ? (
            <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
          ) : toastVariant === 'warning' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          ) : toastVariant === 'success' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <Info className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
          )}
          <span className="truncate">{toastMessage}</span>
        </div>
      )}

      {/* Keyboard Shortcuts Reference Modal */}
      {shortcutsModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Phím tắt mgPhoto"
          onClick={() => setShortcutsModalOpen(false)}
          className="mg-modal-backdrop fixed inset-0 z-50 bg-[var(--overlay-bg)] backdrop-blur-[3px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mg-modal-panel bg-[#161B22] rounded-2xl border border-[#364152] shadow-2xl w-full max-w-[520px] overflow-hidden text-[#F3F4F6]"
          >
            <div className="px-5 py-3.5 border-b border-[#262E3D] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold">Phím tắt chỉnh sửa nhanh</h2>
                <p className="text-[11px] text-[#9CA3AF]">Các phím tắt thông dụng giúp thao tác nhanh hơn</p>
              </div>
              <button
                aria-label="Đóng"
                onClick={() => setShortcutsModalOpen(false)}
                className="mg-btn p-1.5 rounded-lg hover:bg-[#262F3D] text-[#9CA3AF] hover:text-[#F3F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 grid grid-cols-2 gap-x-6 gap-y-2.5 text-xs">
              {[
                ['Space (giữ)', 'Xem ảnh gốc nhanh'],
                ['\\ hoặc B', 'Bật/tắt So sánh Trước/Sau'],
                ['C', 'Bật/tắt công cụ Cắt ảnh & Xoay'],
                ['Ctrl + Cuộn', 'Phóng to / Thu nhỏ tại con trỏ'],
                ['0', 'Vừa khung hình'],
                ['1 / 2', 'Phóng đại 100% (1:1) / 200%'],
                ['Nhấp đúp ảnh', 'Phóng to 100% gốc / Vừa khung'],
                ['← / →', 'Chuyển ảnh trước / sau'],
                ['Home / End', 'Về ảnh đầu / cuối album'],
                ['Ctrl + Z / Y', 'Hoàn tác / Làm lại'],
                ['Ctrl + C / V', 'Sao chép / Dán chỉnh sửa'],
                ['Ctrl + A', 'Chọn toàn bộ ảnh'],
                ['Del', 'Gỡ ảnh khỏi album (không xóa tệp gốc)'],
              ].map(([k, desc]) => (
                <div key={k} className="flex items-center justify-between gap-2 py-1 border-b border-[#262E3D]/60">
                  <span className="text-[#9CA3AF]">{desc}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-[#0D1117] border border-[#364152] text-[10.5px] font-semibold text-[#F3F4F6] shrink-0">
                    {k}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

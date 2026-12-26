import React, { useEffect, useState } from 'react';
import { Loader2, UploadCloud } from 'lucide-react';
import { api, WS_URL } from './api/client';
import { loadAllLUTsFromDB } from './db/catalogDb';
import { floatDataToRgbaLUT } from './engine/lutEngine';
import { AdjustPanel } from './components/AdjustPanel';
import { ExportModal } from './components/ExportModal';
import { Filmstrip } from './components/Filmstrip';
import { ImageViewport } from './components/ImageViewport';
import { PresetSidebar } from './components/PresetSidebar';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';
import { useAppStore } from './store/useAppStore';

export default function App() {
  const {
    backendReady,
    toastMessage,
    setBackendReady,
    setAICatalog,
    setCombos,
    setPresets,
    setAlbum,
    addPhotos,
    setRecentAlbums,
    setCustomLUTs,
    updateModelProgress,
    setExportProgress,
    setAutoDevelopProgress,
    applyAutoDevelopReport,
    showToast,
  } = useAppStore();

  const [dragOver, setDragOver] = useState(false);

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
      <div className="h-screen w-screen bg-[#F7F8FA] flex flex-col items-center justify-center gap-3 text-center">
        <Loader2 className="w-8 h-8 text-[#2563EB] animate-spin" />
        <div className="text-sm font-bold text-[#111827]">Đang khởi động lõi xử lý ảnh mgPhoto...</div>
        <div className="text-xs text-[#6B7280]">Kết nối bộ máy RAW, XMP & GPU AI Local</div>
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
      className="h-screen w-screen flex flex-col bg-[#F7F8FA] overflow-hidden relative"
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

      <ExportModal />
      <SettingsModal />

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div
          onDragLeave={() => setDragOver(false)}
          className="fixed inset-0 z-50 bg-[#2563EB]/10 backdrop-blur-[2px] flex items-center justify-center p-8 pointer-events-none"
        >
          <div className="bg-white border-2 border-dashed border-[#2563EB] rounded-2xl px-10 py-8 shadow-2xl text-center space-y-2">
            <UploadCloud className="w-10 h-10 text-[#2563EB] mx-auto" />
            <div className="text-sm font-bold text-[#111827]">
              Thả ảnh hoặc thư mục Album vào đây
            </div>
            <div className="text-xs text-[#6B7280]">
              Hỗ trợ JPEG, PNG, WebP và ảnh RAW (CR2, CR3, NEF, ARW, DNG...)
            </div>
          </div>
        </div>
      )}

      {/* Clean Studio Toast */}
      {toastMessage && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium shadow-lg">
          {toastMessage}
        </div>
      )}
    </div>
  );
}

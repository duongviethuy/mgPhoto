import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  Columns2,
  Download,
  Folder,
  FolderOpen,
  ImagePlus,
  Layers,
  PlusSquare,
  Redo2,
  ScanFace,
  Settings,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import { useAppStore } from '../store/useAppStore';

export const TopBar: React.FC = () => {
  const {
    albumFolder,
    albumName,
    subAlbums,
    recentAlbums,
    photos,
    activePhotoId,
    compareMode,
    showFaceBoxes,
    manualFaceMode,
    gpuInfo,
    undoStackByPhoto,
    redoStackByPhoto,
    setAlbum,
    addPhotos,
    setCompareMode,
    setShowFaceBoxes,
    setManualFaceMode,
    undoActiveEdit,
    redoActiveEdit,
    syncActiveToAlbum,
    setExportModalOpen,
    setSettingsModalOpen,
    showToast,
  } = useAppStore();

  const [albumMenuOpen, setAlbumMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openAlbumByPath = async (folder: string) => {
    setAlbumMenuOpen(false);
    try {
      const res = await api.scanAlbum(folder);
      setAlbum(res.folder, res.photos, res.album_name, res.sub_albums, res.recent_albums);
      showToast(`Đã mở album "${res.album_name}" (${res.count} ảnh).`);
    } catch (err: any) {
      showToast(`Lỗi mở thư mục: ${err.message || err}`);
    }
  };

  const handleOpenAlbum = async () => {
    const folder = await pickFolderDialog('Chọn thư mục Album ảnh (JPEG / PNG / RAW)');
    if (!folder) return;
    await openAlbumByPath(folder);
  };

  const handlePickPhotosDirect = async () => {
    if (window.mgElectron?.selectPhotoFiles) {
      const paths = await window.mgElectron.selectPhotoFiles(
        'Chọn ảnh trực tiếp (hỗ trợ chọn nhiều ảnh JPEG, PNG, RAW)'
      );
      if (!paths || paths.length === 0) return;
      try {
        const res = await api.addPhotoFiles(paths);
        addPhotos(res.photos);
        showToast(`Đã thêm trực tiếp ${res.count} ảnh.`);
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
      showToast(`Lỗi tải ảnh lên: ${err.message || err}`);
    } finally {
      e.target.value = '';
    }
  };

  const hasAlbumList = subAlbums.length > 0 || recentAlbums.length > 0;

  return (
    <header className="h-[52px] min-h-[52px] bg-white border-b border-[#E5E7EB] px-4 flex items-center justify-between gap-3 z-30">
      {/* Hidden browser file input fallback */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Left: Brand, Open Folder Album, Direct Upload, Album Switcher */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-[#2563EB] flex items-center justify-center text-white shadow-sm">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="leading-tight hidden sm:block">
            <div className="text-[15px] font-bold tracking-tight text-[#111827]">mgPhoto</div>
            <div className="text-[10px] font-medium text-[#6B7280]">Studio Chỉnh Ảnh</div>
          </div>
        </div>

        <div className="h-6 w-px bg-[#E5E7EB] mx-1" />

        <button
          onClick={handleOpenAlbum}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F1F3F6] hover:bg-[#E5E7EB] text-[#111827] text-xs font-medium transition-colors shrink-0"
          title="Mở cả thư mục làm Album giống Lightroom"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#2563EB]" />
          Mở thư mục
        </button>

        <button
          onClick={handlePickPhotosDirect}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F7F8FA] hover:bg-[#F1F3F6] text-[#111827] border border-[#E5E7EB] text-xs font-medium transition-colors shrink-0"
          title="Chọn trực tiếp một hoặc nhiều ảnh lẻ"
        >
          <ImagePlus className="w-3.5 h-3.5 text-[#2563EB]" />
          Tải ảnh lên
        </button>

        {/* Lightroom-style Folder Album Switcher */}
        {(albumName || hasAlbumList) && (
          <div className="relative">
            <button
              onClick={() => setAlbumMenuOpen((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F7F8FA] hover:bg-[#F1F3F6] border border-[#E5E7EB] text-xs text-[#111827] max-w-[220px]"
              title={albumFolder || albumName}
            >
              <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate font-semibold">{albumName || 'Album'}</span>
              <span className="px-1.5 py-0.5 rounded bg-white text-[#6B7280] text-[10px] font-medium shrink-0">
                {photos.length}
              </span>
              {hasAlbumList && <ChevronDown className="w-3 h-3 text-[#6B7280] shrink-0" />}
            </button>

            {albumMenuOpen && hasAlbumList && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setAlbumMenuOpen(false)}
                />
                <div className="absolute left-0 top-full mt-1.5 w-72 bg-white rounded-xl border border-[#E5E7EB] shadow-xl z-50 p-2 space-y-2 text-xs">
                  {subAlbums.length > 0 && (
                    <div className="space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                        Thư mục con (Album)
                      </div>
                      {subAlbums.map((sub) => (
                        <button
                          key={sub.path}
                          onClick={() => openAlbumByPath(sub.path)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                            albumFolder === sub.path
                              ? 'bg-[#EFF6FF] text-[#2563EB] font-semibold'
                              : 'hover:bg-[#F7F8FA] text-[#111827]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span className="truncate">{sub.name}</span>
                          </span>
                          <span className="text-[10px] text-[#6B7280] shrink-0 ml-2">
                            {sub.count} ảnh
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {recentAlbums.length > 0 && (
                    <div className="space-y-1">
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                        Album gần đây
                      </div>
                      {recentAlbums.map((alb) => (
                        <button
                          key={alb.path}
                          onClick={() => openAlbumByPath(alb.path)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                            albumFolder === alb.path
                              ? 'bg-[#EFF6FF] text-[#2563EB] font-semibold'
                              : 'hover:bg-[#F7F8FA] text-[#111827]'
                          }`}
                          title={alb.path}
                        >
                          <span className="truncate">{alb.name}</span>
                          <span className="text-[10px] text-[#6B7280] shrink-0 ml-2">
                            {alb.count} ảnh
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Center: Quick Viewport Toggles + Undo/Redo */}
      <div className="flex items-center gap-1.5">
        <div className="flex items-center rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] overflow-hidden mr-1">
          <button
            disabled={!activePhotoId || !(undoStackByPhoto[activePhotoId]?.length > 0)}
            onClick={undoActiveEdit}
            className="p-1.5 hover:bg-[#E5E7EB] text-[#374151] disabled:opacity-35 transition-colors"
            title="Hoàn tác (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-[#E5E7EB]" />
          <button
            disabled={!activePhotoId || !(redoStackByPhoto[activePhotoId]?.length > 0)}
            onClick={redoActiveEdit}
            className="p-1.5 hover:bg-[#E5E7EB] text-[#374151] disabled:opacity-35 transition-colors"
            title="Làm lại (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          disabled={!activePhotoId}
          onClick={() => setCompareMode(!compareMode)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 ${
            compareMode
              ? 'bg-[#2563EB] text-white shadow-sm'
              : 'bg-[#F7F8FA] hover:bg-[#F1F3F6] text-[#374151] border border-[#E5E7EB]'
          }`}
          title="Kéo thanh so sánh Trước / Sau"
        >
          <Columns2 className="w-3.5 h-3.5" />
          Trước / Sau
        </button>

        <button
          disabled={!activePhotoId}
          onClick={() => setShowFaceBoxes(!showFaceBoxes)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 ${
            showFaceBoxes && !manualFaceMode
              ? 'bg-[#2563EB] text-white shadow-sm'
              : 'bg-[#F7F8FA] hover:bg-[#F1F3F6] text-[#374151] border border-[#E5E7EB]'
          }`}
          title="Hiển thị khung nhận diện khuôn mặt AI"
        >
          <ScanFace className="w-3.5 h-3.5" />
          Khuôn mặt
        </button>

        <button
          disabled={!activePhotoId}
          onClick={() => setManualFaceMode(!manualFaceMode)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 ${
            manualFaceMode
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-[#F7F8FA] hover:bg-[#F1F3F6] text-[#374151] border border-[#E5E7EB]'
          }`}
          title="Kéo chuột khoanh vùng khuôn mặt thủ công (cho ảnh góc nghiêng hoặc bị che)"
        >
          <PlusSquare className="w-3.5 h-3.5" />
          Khoanh mặt
        </button>

        <button
          disabled={photos.length === 0 || !activePhotoId}
          onClick={syncActiveToAlbum}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE] transition-colors disabled:opacity-40"
          title="Áp đồng loạt Preset màu & thông số AI của ảnh hiện tại cho toàn bộ album"
        >
          <Layers className="w-3.5 h-3.5" />
          Áp cả Album
        </button>
      </div>

      {/* Right: GPU badge, Settings & Batch Export */}
      <div className="flex items-center gap-2 shrink-0">
        {gpuInfo && (
          <span
            className={`hidden xl:inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium border ${
              gpuInfo.cuda_available
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-gray-50 text-gray-600 border-gray-200'
            }`}
            title={`ONNX Providers: ${gpuInfo.providers.join(', ')}`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                gpuInfo.cuda_available ? 'bg-emerald-500' : 'bg-gray-400'
              }`}
            />
            {gpuInfo.cuda_available ? 'GPU DirectX 12' : 'CPU'}
          </span>
        )}

        <button
          onClick={() => setSettingsModalOpen(true)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F7F8FA] hover:bg-[#F1F3F6] text-[#374151] border border-[#E5E7EB] text-xs font-medium transition-colors"
          title="Cài đặt ứng dụng & chọn mô hình AI Local"
        >
          <Settings className="w-3.5 h-3.5" />
          Cài đặt
        </button>

        <button
          disabled={photos.length === 0}
          onClick={() => setExportModalOpen(true)}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-40"
        >
          <Download className="w-3.5 h-3.5" />
          Xuất hàng loạt
        </button>
      </div>
    </header>
  );
};

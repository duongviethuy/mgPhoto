import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  FolderSearch,
  Loader2,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import { useAppStore } from '../store/useAppStore';

export const SettingsModal: React.FC = () => {
  const {
    settingsModalOpen,
    setSettingsModalOpen,
    gpuInfo,
    aiCategories,
    aiModels,
    presetFolder,
    setAICatalog,
    setPresets,
    showToast,
  } = useAppStore();

  const [tab, setTab] = useState<'ai' | 'general'>('ai');

  const anyDownloading = aiModels.some((m) => m.status === 'downloading');

  // Fallback polling while downloading in case WebSocket drops
  useEffect(() => {
    if (!settingsModalOpen || !anyDownloading) return;
    const timer = setInterval(async () => {
      try {
        const catalog = await api.getAIModels();
        setAICatalog(catalog);
      } catch {
        // ignore transient poll errors
      }
    }, 900);
    return () => clearInterval(timer);
  }, [settingsModalOpen, anyDownloading, setAICatalog]);

  if (!settingsModalOpen) return null;

  const handleDownload = async (modelId: string) => {
    try {
      await api.downloadAIModel(modelId);
      const catalog = await api.getAIModels();
      setAICatalog(catalog);
    } catch (err: any) {
      showToast(`Không thể tải mô hình AI: ${err.message || err}`);
    }
  };

  const handleSelect = async (category: string, modelId: string, modelName: string) => {
    try {
      const catalog = await api.selectAIModel(category, modelId);
      setAICatalog(catalog);
      showToast(`Đã chuyển sang mô hình "${modelName}".`);
    } catch (err: any) {
      showToast(`Lỗi chọn mô hình: ${err.message || err}`);
    }
  };

  const handleDelete = async (modelId: string) => {
    try {
      const catalog = await api.deleteAIModel(modelId);
      setAICatalog(catalog);
      showToast('Đã xóa tệp mô hình AI khỏi máy.');
    } catch (err: any) {
      showToast(`Lỗi xóa mô hình: ${err.message || err}`);
    }
  };

  const handleChangePresetFolder = async () => {
    const folder = await pickFolderDialog('Chọn thư mục Preset Lightroom (.xmp) mặc định');
    if (!folder) return;
    try {
      const res = await api.scanPresets(folder);
      setPresets(res.folder, res.presets);
      showToast(`Đã nạp ${res.count} preset .xmp mặc định.`);
    } catch (err: any) {
      showToast(`Lỗi nạp thư mục preset: ${err.message || err}`);
    }
  };

  const installedTotal = aiModels.filter((m) => m.installed).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-[#E5E7EB] shadow-2xl w-full max-w-[700px] max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#111827]">Cài đặt mgPhoto</h2>
            <p className="text-[11px] text-[#6B7280]">
              Tùy chọn nhiều mô hình AI Local theo từng tác vụ & cấu hình thư mục làm việc
            </p>
          </div>
          <button
            onClick={() => setSettingsModalOpen(false)}
            className="p-1.5 rounded-lg hover:bg-[#F1F3F6] text-[#6B7280]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Settings Tabs */}
        <div className="px-5 pt-3 border-b border-[#E5E7EB] flex items-center gap-4 text-xs">
          <button
            onClick={() => setTab('ai')}
            className={`pb-2.5 font-semibold border-b-2 flex items-center gap-1.5 transition-colors ${
              tab === 'ai'
                ? 'border-[#2563EB] text-[#2563EB]'
                : 'border-transparent text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Mô hình AI Local ({installedTotal}/{aiModels.length} đã tải)
          </button>
          <button
            onClick={() => setTab('general')}
            className={`pb-2.5 font-semibold border-b-2 flex items-center gap-1.5 transition-colors ${
              tab === 'general'
                ? 'border-[#2563EB] text-[#2563EB]'
                : 'border-transparent text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Chung & Phần cứng
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === 'ai' ? (
            <>
              {/* Compact GPU Status */}
              <div className="p-3 rounded-xl bg-[#F7F8FA] border border-[#E5E7EB] flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                    <Cpu className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[#111827]">
                      Tăng tốc phần cứng: {gpuInfo?.device_label || 'Đang kiểm tra...'}
                    </div>
                    <div className="text-[11px] text-[#6B7280]">
                      Mỗi tác vụ có thể tải nhiều mô hình và chuyển đổi linh hoạt bất cứ lúc nào (chạy 100% offline).
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                    gpuInfo?.cuda_available
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-gray-200 text-gray-700'
                  }`}
                >
                  {gpuInfo?.cuda_available ? 'DirectX 12 GPU Sẵn sàng' : 'CPU Mode'}
                </span>
              </div>

              {/* Categories & Selectable Models */}
              {aiCategories.map((cat) => {
                const catModels = aiModels.filter((m) => m.category === cat.id);
                return (
                  <div key={cat.id} className="space-y-2.5">
                    <div>
                      <h3 className="text-xs font-bold text-[#111827]">{cat.title}</h3>
                      <p className="text-[11px] text-[#6B7280]">{cat.subtitle}</p>
                    </div>

                    <div className="space-y-2">
                      {catModels.map((model) => {
                        const isDownloading = model.status === 'downloading';
                        const isActive = model.selected && model.installed;

                        return (
                          <div
                            key={model.id}
                            className={`p-3.5 rounded-xl border transition-all space-y-2 ${
                              isActive
                                ? 'border-[#2563EB] bg-[#EFF6FF]/50 ring-1 ring-[#2563EB]/20'
                                : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center flex-wrap gap-1.5">
                                  <span className="text-xs font-bold text-[#111827]">
                                    {model.name}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-[#F1F3F6] text-[#374151] text-[10px] font-semibold">
                                    {model.badge}
                                  </span>
                                  <span className="text-[10px] font-medium text-[#6B7280]">
                                    {model.size_label}
                                  </span>
                                </div>
                                <p className="text-[11px] text-[#6B7280] leading-relaxed">
                                  {model.description}
                                </p>
                              </div>

                              <div className="shrink-0 flex items-center gap-1.5">
                                {model.installed ? (
                                  <>
                                    {isActive ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold">
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        Đang dùng
                                      </span>
                                    ) : (
                                      <button
                                        onClick={() => handleSelect(cat.id, model.id, model.name)}
                                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFF6FF] border border-[#D1D5DB] hover:border-[#2563EB] text-[#111827] hover:text-[#2563EB] text-[11px] font-semibold transition-colors"
                                      >
                                        Chọn dùng
                                      </button>
                                    )}
                                    <button
                                      onClick={() => handleDelete(model.id)}
                                      className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-red-600 hover:bg-red-50"
                                      title="Xóa tệp mô hình này"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                ) : isDownloading ? (
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EFF6FF] text-[#2563EB] text-[11px] font-semibold">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    {Math.round(model.progress)}%
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => handleDownload(model.id)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111827] hover:bg-[#2563EB] text-white text-[11px] font-semibold shadow-sm transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Tải về
                                  </button>
                                )}
                              </div>
                            </div>

                            {isDownloading && (
                              <div className="h-1.5 bg-[#E5E7EB] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#2563EB] transition-all duration-200"
                                  style={{ width: `${model.progress}%` }}
                                />
                              </div>
                            )}

                            {model.status === 'error' && model.error && (
                              <div className="text-[11px] text-red-600 bg-red-50 px-2.5 py-1.5 rounded-lg">
                                Lỗi tải: {model.error}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </>
          ) : (
            /* General Settings Tab */
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] space-y-2.5">
                <div className="font-bold text-[#111827]">Thư mục Preset Lightroom (.xmp) mặc định</div>
                <p className="text-[11px] text-[#6B7280]">
                  Tự động nạp bộ màu mỗi khi mở ứng dụng mgPhoto.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={presetFolder || 'Chưa chọn thư mục preset'}
                    className="flex-1 px-3 py-1.5 bg-white border border-[#E5E7EB] rounded-lg text-[#374151]"
                  />
                  <button
                    onClick={handleChangePresetFolder}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold"
                  >
                    <FolderSearch className="w-3.5 h-3.5" />
                    Chọn thư mục
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] space-y-1.5">
                <div className="font-bold text-[#111827]">Thông tin Engine & GPU</div>
                <div className="text-[11px] text-[#6B7280]">
                  ONNX Runtime Providers:{' '}
                  <b className="text-[#111827]">{gpuInfo?.providers.join(', ') || 'Không có'}</b>
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  Giới hạn VRAM an toàn: <b className="text-[#111827]">4.0 GB (Tiled 384×384)</b> — tối ưu cho GTX 1660 Ti 6GB.
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#E5E7EB] bg-[#F7F8FA] flex justify-end">
          <button
            onClick={() => setSettingsModalOpen(false)}
            className="px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8]"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};

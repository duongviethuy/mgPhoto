import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import {
  api,
  openFolderInExplorer,
  pickFolderDialog,
  pickImageFileDialog,
} from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { createDefaultEdit, WatermarkSettings } from '../types';

const POSITIONS = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export const ExportModal: React.FC = () => {
  const {
    exportModalOpen,
    setExportModalOpen,
    albumFolder,
    photos,
    selectedPhotoIds,
    editsByPhoto,
    exportProgress,
    setExportProgress,
    showToast,
  } = useAppStore();

  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [outputDir, setOutputDir] = useState(() =>
    albumFolder ? `${albumFolder}\\mgPhoto_Export` : ''
  );
  const [format, setFormat] = useState<'jpg' | 'png' | 'tiff'>('jpg');
  const [quality, setQuality] = useState(92);
  const [qualityMode, setQualityMode] = useState<'maximum' | 'balanced'>('maximum');
  const [preserveMetadata, setPreserveMetadata] = useState(true);
  const [maxLongEdge, setMaxLongEdge] = useState(0);
  const [renameEnabled, setRenameEnabled] = useState(true);
  const [renameTemplate, setRenameTemplate] = useState('Album_{001}');
  const [startIndex, setStartIndex] = useState(1);
  const [watermark, setWatermark] = useState<WatermarkSettings>({
    mode: 'none',
    text: 'mgPhoto Studio',
    font_size_pct: 3.0,
    logo_path: null,
    logo_scale_pct: 15,
    opacity: 65,
    position: 'bottom-right',
    margin_pct: 3,
  });

  const targetPhotos = useMemo(() => {
    if (scope === 'selected' && selectedPhotoIds.length > 0) {
      return photos.filter((p) => selectedPhotoIds.includes(p.id));
    }
    return photos;
  }, [scope, photos, selectedPhotoIds]);

  const previewFilename = useMemo(() => {
    const ext = format === 'png' ? 'png' : format === 'tiff' ? 'tif' : 'jpg';
    if (!renameEnabled || !renameTemplate.trim()) {
      const first = targetPhotos[0]?.name || 'IMG_0001.jpg';
      return first.replace(/\.[^.]+$/, `.${ext}`);
    }
    const tpl = renameTemplate.trim();
    const out = tpl
      .replace(/\{(0+1?)\}/g, (_m, g1) => String(startIndex).padStart(g1.length, '0'))
      .replace(/\{index\}/g, String(startIndex).padStart(3, '0'))
      .replace(/\{name\}/g, 'IMG_0001');
    return `${out === tpl ? `${tpl}_${String(startIndex).padStart(3, '0')}` : out}.${ext}`;
  }, [format, renameEnabled, renameTemplate, startIndex, targetPhotos]);

  if (!exportModalOpen) return null;

  const isRunning = exportProgress?.status === 'running';
  const isDone = exportProgress?.status === 'done';

  const handlePickOutput = async () => {
    const folder = await pickFolderDialog('Chọn thư mục lưu ảnh xuất');
    if (folder) setOutputDir(folder);
  };

  const handlePickLogo = async () => {
    const file = await pickImageFileDialog('Chọn tệp Logo PNG');
    if (file) setWatermark((w) => ({ ...w, logo_path: file }));
  };

  const handleStartExport = async () => {
    const dest = outputDir.trim() || (albumFolder ? `${albumFolder}\\mgPhoto_Export` : '');
    if (!dest) {
      showToast('Vui lòng chọn thư mục lưu ảnh xuất.');
      return;
    }
    setOutputDir(dest);
    setExportProgress({
      type: 'export_progress',
      status: 'running',
      current: 0,
      total: targetPhotos.length,
      percent: 0,
    });

    try {
      await api.startBatchExport({
        items: targetPhotos.map((p) => {
          const ed = editsByPhoto[p.id] || createDefaultEdit();
          return {
            image_path: p.path,
            preset_id: ed.preset_id,
            xmp_params: ed.xmp,
            adjust: ed.adjust,
            beauty: ed.beauty,
            enhance: ed.enhance,
          };
        }),
        output_dir: dest,
        format,
        quality,
        max_long_edge: maxLongEdge,
        rename_enabled: renameEnabled,
        rename_template: renameTemplate,
        start_index: startIndex,
        watermark,
        quality_mode: qualityMode,
        preserve_metadata: preserveMetadata,
      });
    } catch (err: any) {
      setExportProgress(null);
      showToast(`Lỗi xuất ảnh: ${err.message || err}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-[#E5E7EB] shadow-2xl w-full max-w-[640px] max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#111827]">Xuất ảnh hàng loạt (Full-Res GPU)</h2>
            <p className="text-[11px] text-[#6B7280]">
              Xử lý ở độ phân giải gốc cho toàn bộ album với Preset màu & AI Local
            </p>
          </div>
          <button
            disabled={isRunning}
            onClick={() => {
              setExportProgress(null);
              setExportModalOpen(false);
            }}
            className="p-1.5 rounded-lg hover:bg-[#F1F3F6] text-[#6B7280] disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Scope & Destination */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="font-semibold text-[#374151]">Phạm vi xuất</label>
              <div className="grid grid-cols-2 bg-[#F1F3F6] p-1 rounded-lg">
                <button
                  onClick={() => setScope('all')}
                  className={`py-1.5 rounded-md font-medium ${
                    scope === 'all' ? 'bg-white text-[#111827] shadow-sm' : 'text-[#6B7280]'
                  }`}
                >
                  Cả album ({photos.length})
                </button>
                <button
                  onClick={() => setScope('selected')}
                  className={`py-1.5 rounded-md font-medium ${
                    scope === 'selected' ? 'bg-white text-[#111827] shadow-sm' : 'text-[#6B7280]'
                  }`}
                >
                  Đang chọn ({selectedPhotoIds.length})
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-[#374151]">Thư mục lưu ảnh</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={outputDir}
                  onChange={(e) => setOutputDir(e.target.value)}
                  placeholder="VD: D:\Album_DaChinh"
                  className="flex-1 px-2.5 py-1.5 bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  onClick={handlePickOutput}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] hover:bg-[#F1F3F6]"
                >
                  <FolderOpen className="w-4 h-4 text-[#2563EB]" />
                </button>
              </div>
            </div>
          </div>

          {/* Format, Quality & Resize */}
          <div className="grid grid-cols-3 gap-3 bg-[#F7F8FA] p-3.5 rounded-xl border border-[#E5E7EB]">
            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">Định dạng</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as 'jpg' | 'png' | 'tiff')}
                className="w-full px-2.5 py-1.5 bg-white border border-[#E5E7EB] rounded-lg"
              >
                <option value="jpg">JPG (Nhẹ, chuẩn giao khách)</option>
                <option value="png">PNG (Không nén)</option>
                <option value="tiff">TIFF 16-bit (RAW chất lượng tối đa)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">
                Chất lượng JPG: {quality}%
              </label>
              <input
                type="range"
                min={60}
                max={100}
                disabled={format !== 'jpg'}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="studio-slider mt-2"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">Giới hạn cạnh dài</label>
              <select
                value={maxLongEdge}
                onChange={(e) => setMaxLongEdge(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 bg-white border border-[#E5E7EB] rounded-lg"
              >
                <option value={0}>Giữ nguyên kích thước gốc</option>
                <option value={4096}>4096 px (In ấn)</option>
                <option value={3000}>3000 px (Chất lượng cao)</option>
                <option value={2048}>2048 px (Facebook / Web)</option>
                <option value={1600}>1600 px (Gửi duyệt nhanh)</option>
              </select>
            </div>
          </div>

          {/* RAW Quality & Metadata Preservation */}
          <div className="grid grid-cols-2 gap-3 bg-[#F7F8FA] p-3 rounded-xl border border-[#E5E7EB]">
            <div className="space-y-1">
              <label className="font-semibold text-[#374151]">Chế độ giải mã RAW</label>
              <select
                value={qualityMode}
                onChange={(e) => setQualityMode(e.target.value as 'maximum' | 'balanced')}
                className="w-full px-2.5 py-1.5 bg-white border border-[#E5E7EB] rounded-lg"
              >
                <option value="maximum">Tối đa (Full 16-bit Demosaic)</option>
                <option value="balanced">Cân bằng (Tối ưu tốc độ khi resize)</option>
              </select>
            </div>
            <label className="flex items-center gap-2 font-medium text-[#374151] cursor-pointer self-end pb-1.5">
              <input
                type="checkbox"
                checked={preserveMetadata}
                onChange={(e) => setPreserveMetadata(e.target.checked)}
                className="rounded text-[#2563EB]"
              />
              Giữ nguyên EXIF & ICC Profile
            </label>
          </div>

          {/* Batch Rename */}
          <div className="bg-[#F7F8FA] p-3.5 rounded-xl border border-[#E5E7EB] space-y-2.5">
            <label className="flex items-center gap-2 font-semibold text-[#111827] cursor-pointer">
              <input
                type="checkbox"
                checked={renameEnabled}
                onChange={(e) => setRenameEnabled(e.target.checked)}
                className="rounded text-[#2563EB]"
              />
              Đổi tên file hàng loạt theo mẫu
            </label>
            {renameEnabled && (
              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2 space-y-1">
                  <input
                    type="text"
                    value={renameTemplate}
                    onChange={(e) => setRenameTemplate(e.target.value)}
                    placeholder="VD: TiecCuoi_{001}"
                    className="w-full px-2.5 py-1.5 bg-white border border-[#E5E7EB] rounded-lg"
                  />
                  <div className="text-[11px] text-[#6B7280]">
                    Xem trước: <b className="text-[#2563EB]">{previewFilename}</b>
                  </div>
                </div>
                <div className="space-y-1">
                  <input
                    type="number"
                    min={0}
                    value={startIndex}
                    onChange={(e) => setStartIndex(Math.max(0, Number(e.target.value)))}
                    className="w-full px-2.5 py-1.5 bg-white border border-[#E5E7EB] rounded-lg"
                  />
                  <div className="text-[11px] text-[#6B7280]">Số bắt đầu</div>
                </div>
              </div>
            )}
          </div>

          {/* Watermark */}
          <div className="bg-[#F7F8FA] p-3.5 rounded-xl border border-[#E5E7EB] space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[#111827]">Đóng dấu bản quyền (Watermark)</span>
              <div className="flex bg-white border border-[#E5E7EB] rounded-lg p-0.5">
                {(['none', 'text', 'logo'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setWatermark((w) => ({ ...w, mode: m }))}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                      watermark.mode === m
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {m === 'none' ? 'Không' : m === 'text' ? 'Chữ' : 'Logo PNG'}
                  </button>
                ))}
              </div>
            </div>

            {watermark.mode !== 'none' && (
              <div className="grid grid-cols-3 gap-3 items-start">
                <div className="col-span-2 space-y-2.5">
                  {watermark.mode === 'text' ? (
                    <input
                      type="text"
                      value={watermark.text}
                      onChange={(e) => setWatermark((w) => ({ ...w, text: e.target.value }))}
                      placeholder="Nhập chữ đóng dấu..."
                      className="w-full px-2.5 py-1.5 bg-white border border-[#E5E7EB] rounded-lg"
                    />
                  ) : (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={watermark.logo_path || ''}
                        placeholder="Chọn file Logo PNG trong suốt..."
                        className="flex-1 px-2.5 py-1.5 bg-white border border-[#E5E7EB] rounded-lg text-[#6B7280]"
                      />
                      <button
                        onClick={handlePickLogo}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E5E7EB] hover:bg-[#F1F3F6] flex items-center gap-1"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-[#2563EB]" />
                        Chọn
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] text-[#6B7280] mb-1">
                        Độ mờ: {watermark.opacity}%
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={watermark.opacity}
                        onChange={(e) =>
                          setWatermark((w) => ({ ...w, opacity: Number(e.target.value) }))
                        }
                        className="studio-slider"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] text-[#6B7280] mb-1">
                        Kích thước:{' '}
                        {watermark.mode === 'text'
                          ? `${watermark.font_size_pct}%`
                          : `${watermark.logo_scale_pct}%`}
                      </div>
                      <input
                        type="range"
                        min={watermark.mode === 'text' ? 1.5 : 5}
                        max={watermark.mode === 'text' ? 8 : 40}
                        step={0.5}
                        value={
                          watermark.mode === 'text'
                            ? watermark.font_size_pct
                            : watermark.logo_scale_pct
                        }
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setWatermark((w) =>
                            w.mode === 'text'
                              ? { ...w, font_size_pct: v }
                              : { ...w, logo_scale_pct: v }
                          );
                        }}
                        className="studio-slider"
                      />
                    </div>
                  </div>
                </div>

                {/* 9-grid position picker */}
                <div className="space-y-1">
                  <div className="text-[11px] text-[#6B7280] text-center">Vị trí</div>
                  <div className="grid grid-cols-3 gap-1 w-[84px] mx-auto bg-white p-1.5 rounded-lg border border-[#E5E7EB]">
                    {POSITIONS.map((pos) => (
                      <button
                        key={pos}
                        onClick={() => setWatermark((w) => ({ ...w, position: pos }))}
                        className={`w-5 h-5 rounded transition-colors ${
                          watermark.position === pos
                            ? 'bg-[#2563EB]'
                            : 'bg-[#F1F3F6] hover:bg-[#DBEAFE]'
                        }`}
                        title={pos}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Live Progress Area */}
          {exportProgress && (
            <div className="p-3.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#1E3A8A]">
                <span className="flex items-center gap-1.5">
                  {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                  {isRunning
                    ? `Đang xuất ${Math.min(exportProgress.total, (exportProgress.current || 0) + 1)}/${exportProgress.total}: ${
                        exportProgress.current_file || ''
                      }${exportProgress.stage ? ` (${exportProgress.stage})` : ''}`
                    : isDone
                    ? `Hoàn tất xuất ${exportProgress.exported_count}/${exportProgress.total} ảnh trong ${exportProgress.elapsed_sec}s!`
                    : 'Đã hủy tiến trình xuất ảnh.'}
                </span>
                <span>{Math.round(exportProgress.percent || 0)}%</span>
              </div>
              <div className="h-2 bg-white rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    isDone ? 'bg-emerald-500' : 'bg-[#2563EB]'
                  }`}
                  style={{ width: `${exportProgress.percent || 0}%` }}
                />
              </div>
              {exportProgress.errors && exportProgress.errors.length > 0 && (
                <div className="flex items-center justify-between text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                  <span>{exportProgress.errors.length} ảnh gặp lỗi khi xuất.</span>
                  {!isRunning && exportProgress.job_id && (
                    <button
                      onClick={() => api.retryExportJob(exportProgress.job_id!)}
                      className="font-semibold text-red-700 underline hover:text-red-900"
                    >
                      Thử lại ảnh lỗi
                    </button>
                  )}
                </div>
              )}
              {isDone && exportProgress.output_dir && (
                <button
                  onClick={() => openFolderInExplorer(exportProgress.output_dir!)}
                  className="text-xs font-semibold text-[#2563EB] hover:underline flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Mở thư mục ảnh đã xuất
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#E5E7EB] bg-[#F7F8FA] flex items-center justify-end gap-2">
          {isRunning ? (
            <button
              onClick={() => api.cancelExport(exportProgress?.job_id)}
              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
            >
              Hủy xuất ảnh
            </button>
          ) : (
            <>
              <button
                onClick={() => {
                  setExportProgress(null);
                  setExportModalOpen(false);
                }}
                className="px-4 py-2 rounded-xl bg-white border border-[#E5E7EB] text-[#374151] text-xs font-medium hover:bg-[#F1F3F6]"
              >
                Đóng
              </button>
              <button
                disabled={targetPhotos.length === 0}
                onClick={handleStartExport}
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Bắt đầu xuất ({targetPhotos.length} ảnh)
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

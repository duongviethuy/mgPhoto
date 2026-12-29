/**
 * Khu vực hiển thị tiến trình xuất ảnh trực tiếp (`ExportProgressView`).
 * Hiển thị thanh tiến độ, tên tệp đang xử lý, nút thử lại ảnh lỗi và nút mở thư mục đích.
 */
import React from 'react';
import { CheckCircle2, FolderOpen } from 'lucide-react';
import { api, openFolderInExplorer } from '../../api/client';
import { ExportProgressEvent } from '../../types';

interface ExportProgressViewProps {
  exportProgress: ExportProgressEvent;
  isRunning: boolean;
  isDone: boolean;
}

export const ExportProgressView: React.FC<ExportProgressViewProps> = ({
  exportProgress,
  isRunning,
  isDone,
}) => (
  <div className="p-3.5 rounded-xl border border-[#3B82F6]/35 bg-[#1E3A5F]/30 space-y-2">
    <div className="flex items-center justify-between text-xs font-semibold text-[#DBEAFE]">
      <span className="flex items-center gap-1.5">
        {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
        {isRunning
          ? `Đang xuất ${Math.min(exportProgress.total, (exportProgress.current || 0) + 1)}/${
              exportProgress.total
            }: ${exportProgress.current_file || ''}${
              exportProgress.stage ? ` (${exportProgress.stage})` : ''
            }`
          : isDone
          ? `Hoàn tất xuất ${exportProgress.exported_count}/${exportProgress.total} ảnh trong ${exportProgress.elapsed_sec}s!`
          : 'Đã hủy tiến trình xuất ảnh.'}
      </span>
      <span className="tabular-nums">{Math.round(exportProgress.percent || 0)}%</span>
    </div>
    <div className="h-2 bg-[#0D1117] rounded-full overflow-hidden">
      <div
        className={`h-full transition-all duration-200 ${isDone ? 'bg-emerald-500' : 'bg-[#3B82F6]'}`}
        style={{ width: `${exportProgress.percent || 0}%` }}
      />
    </div>
    {exportProgress.errors && exportProgress.errors.length > 0 && (
      <div className="flex items-center justify-between text-[11px] text-red-300 bg-red-500/15 border border-red-500/30 rounded-lg px-2.5 py-1.5">
        <span>{exportProgress.errors.length} ảnh gặp lỗi khi xuất.</span>
        {!isRunning && exportProgress.job_id && (
          <button
            onClick={() => api.retryExportJob(exportProgress.job_id!)}
            className="font-semibold text-red-200 underline hover:opacity-80"
          >
            Thử lại ảnh lỗi
          </button>
        )}
      </div>
    )}
    {isDone && exportProgress.output_dir && (
      <button
        onClick={() => openFolderInExplorer(exportProgress.output_dir!)}
        className="text-xs font-semibold text-[#60A5FA] hover:underline flex items-center gap-1"
      >
        <FolderOpen className="w-3.5 h-3.5" />
        Mở thư mục ảnh đã xuất
      </button>
    )}
  </div>
);

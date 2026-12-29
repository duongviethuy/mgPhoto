/**
 * Trạng thái trống của vùng hiển thị ảnh (`ViewportEmptyState`)
 * Hiển thị khi chưa mở album nào, cho phép chọn thư mục hoặc tải ảnh trực tiếp.
 */
import React from 'react';
import { FolderOpen, ImagePlus, UploadCloud } from 'lucide-react';

interface ViewportEmptyStateProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenAlbum: () => void;
  onUploadDirect: () => void;
}

export const ViewportEmptyState: React.FC<ViewportEmptyStateProps> = ({
  fileInputRef,
  onFileInputChange,
  onOpenAlbum,
  onUploadDirect,
}) => (
  <div className="flex-1 flex flex-col items-center justify-center bg-[var(--viewer-bg)] p-8 text-center">
    <input
      id="viewport-upload-input"
      name="viewport-upload-input"
      ref={fileInputRef}
      type="file"
      multiple
      accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
      onChange={onFileInputChange}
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
          onClick={onOpenAlbum}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold shadow-sm transition-colors"
        >
          <FolderOpen className="w-4 h-4" />
          Chọn thư mục Album
        </button>
        <button
          onClick={onUploadDirect}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1E2530] hover:bg-[#262F3D] text-[#F3F4F6] border border-[#364152] text-xs font-semibold shadow-sm transition-colors"
        >
          <ImagePlus className="w-4 h-4 text-[#60A5FA]" />
          Tải ảnh trực tiếp lên
        </button>
      </div>
    </div>
  </div>
);

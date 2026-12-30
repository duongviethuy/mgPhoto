/**
 * Trạng thái trống của vùng hiển thị ảnh (`ViewportEmptyState`).
 * Hiển thị khi chưa mở album nào — dẫn dắt người mới ngay lập tức qua
 * sơ đồ Lộ trình 4 bước và 2 nút bắt đầu rõ ràng (Mở thư mục Album / Tải ảnh trực tiếp).
 */
import React from 'react';
import { ArrowRight, FolderOpen, ImagePlus } from 'lucide-react';
import { MgPhotoLogo } from '../MgPhotoLogo';

interface ViewportEmptyStateProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenAlbum: () => void;
  onUploadDirect: () => void;
}

const ROUTE_STEPS = [
  { num: '1', label: 'Mở ảnh', tone: 'bg-[var(--accent)] text-white' },
  { num: '2', label: 'Bộ màu & AI', tone: 'bg-[var(--ai-accent)] text-[#04232b]' },
  { num: '3', label: 'Tinh chỉnh', tone: 'bg-[var(--panel-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]' },
  { num: '4', label: 'Xuất ảnh', tone: 'bg-emerald-500 text-[#052e16]' },
];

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
    <div className="max-w-xl w-full bg-[var(--panel-bg)] border border-[var(--border-strong)] rounded-2xl p-9 space-y-6">
      <div className="flex flex-col items-center gap-3">
        <div className="w-14 h-14 rounded-2xl bg-[var(--input-bg)] border border-[var(--border-strong)] flex items-center justify-center p-2.5">
          <MgPhotoLogo variant="mark" className="w-full h-full text-[var(--text-primary)]" />
        </div>
        <h2 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
          Chỉnh sửa ảnh chuẩn phòng lab, hoàn toàn cục bộ
        </h2>
        <p className="text-xs text-[var(--text-secondary)] max-w-md leading-relaxed">
          Mở nguyên một thư mục làm album hoặc chọn nhanh vài tấm ảnh (JPEG, PNG, RAW).
          Mọi thay đổi đều lưu riêng, tuyệt đối không làm hỏng ảnh gốc.
        </p>
      </div>

      {/* Sơ đồ 4 chặng đồng bộ với Lộ trình trên TopBar */}
      <div className="flex items-center justify-center gap-1.5 flex-wrap py-3 px-4 rounded-xl bg-[var(--input-bg)] border border-[var(--border)]">
        {ROUTE_STEPS.map((step, i) => (
          <React.Fragment key={step.num}>
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-primary)]">
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center text-[10.5px] font-bold shrink-0 ${step.tone}`}
              >
                {step.num}
              </span>
              <span>{step.label}</span>
            </div>
            {i < ROUTE_STEPS.length - 1 && (
              <span className="w-5 h-0.5 rounded-full bg-[var(--border-strong)] mx-1" aria-hidden="true" />
            )}
          </React.Fragment>
        ))}
      </div>

      <div className="flex items-center justify-center gap-3 flex-wrap pt-1">
        <button
          onClick={onOpenAlbum}
          className="mg-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-bold"
        >
          <FolderOpen className="w-4 h-4" />
          <span>Chọn thư mục Album</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onUploadDirect}
          className="mg-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border-strong)] text-xs font-semibold"
        >
          <ImagePlus className="w-4 h-4 text-[#38bdf8]" />
          <span>Tải ảnh trực tiếp lên</span>
        </button>
      </div>

      <p className="text-[11px] text-[var(--text-muted)]">
        Mẹo: Bạn có thể kéo thả trực tiếp ảnh hoặc cả thư mục từ Windows vào cửa sổ này.
      </p>
    </div>
  </div>
);

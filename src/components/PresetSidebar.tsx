/**
 * Cột Bộ màu & Bộ chỉnh sửa bên trái (`PresetSidebar`).
 *
 * NOTE (Thiết kế thoáng & mở rộng khung ảnh):
 * - Có thể thu gọn hoàn toàn thông qua `presetSidebarOpen` trong Zustand để nhường
 *   thêm 256px cho khung xem ảnh trung tâm.
 * - Dùng tab gạch chân sắc nét (`.mg-tab-underline`) và thẻ lọc dạng viên thuốc
 *   (Tất cả / Yêu thích / Gần đây) đồng bộ ngôn ngữ Lộ Trình Chỉnh Ảnh.
 * - Di chuột chỉ xem trước không phá hủy; bấm mới áp dụng bộ màu.
 */
import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderSearch,
  Layers,
  Palette,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { PresetSummary } from '../types';

export const PresetSidebar: React.FC = () => {
  const presetSidebarOpen = useAppStore((s) => s.presetSidebarOpen);
  const presets = useAppStore((s) => s.presets);
  const presetFolder = useAppStore((s) => s.presetFolder);
  const combos = useAppStore((s) => s.combos);
  const favoritePresetIds = useAppStore((s) => s.favoritePresetIds);
  const recentPresetIds = useAppStore((s) => s.recentPresetIds);
  const photos = useAppStore((s) => s.photos);
  const activePhotoId = useAppStore((s) => s.activePhotoId);
  const activePresetId = useAppStore((s) =>
    s.activePhotoId ? s.editsByPhoto[s.activePhotoId]?.preset_id ?? null : null
  );
  const activePresetName = useAppStore((s) =>
    s.activePhotoId ? s.editsByPhoto[s.activePhotoId]?.preset_name ?? null : null
  );

  const getEdit = useAppStore((s) => s.getEdit);
  const setPresets = useAppStore((s) => s.setPresets);
  const setCombos = useAppStore((s) => s.setCombos);
  const toggleFavoritePreset = useAppStore((s) => s.toggleFavoritePreset);
  const setPreviewPreset = useAppStore((s) => s.setPreviewPreset);
  const applyPresetToActive = useAppStore((s) => s.applyPresetToActive);
  const applyPresetToAlbum = useAppStore((s) => s.applyPresetToAlbum);
  const applyComboToActive = useAppStore((s) => s.applyComboToActive);
  const applyComboToAlbum = useAppStore((s) => s.applyComboToAlbum);
  const showToast = useAppStore((s) => s.showToast);

  const [tab, setTab] = useState<'xmp' | 'combo'>('xmp');
  const [filterMode, setFilterMode] = useState<'all' | 'favorites' | 'recent'>('all');
  const [search, setSearch] = useState('');
  const [loadingFolder, setLoadingFolder] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [savingCombo, setSavingCombo] = useState(false);
  const [comboName, setComboName] = useState('');

  const activePhoto = photos.find((p) => p.id === activePhotoId) || null;
  const favoriteSet = useMemo(() => new Set(favoritePresetIds), [favoritePresetIds]);

  const groupedPresets = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = presets;
    if (filterMode === 'favorites') {
      list = presets.filter((p) => favoriteSet.has(p.id));
    } else if (filterMode === 'recent') {
      const byId = new Map(presets.map((p) => [p.id, p]));
      list = recentPresetIds.map((id) => byId.get(id)).filter((p): p is PresetSummary => !!p);
    }

    const filtered = q
      ? list.filter((p) => p.name.toLowerCase().includes(q) || p.group.toLowerCase().includes(q))
      : list;

    if (filterMode === 'recent') {
      return filtered.length > 0 ? [['Đã dùng gần đây', filtered] as [string, PresetSummary[]]] : [];
    }

    const map = new Map<string, PresetSummary[]>();
    for (const p of filtered) {
      const g = p.group || 'Chung';
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(p);
    }
    return Array.from(map.entries());
  }, [presets, search, filterMode, favoriteSet, recentPresetIds]);

  // Khi thu gọn cột trái, giải phóng toàn bộ bề rộng cho vùng xem ảnh
  if (!presetSidebarOpen) return null;

  const handleLoadPresetFolder = async () => {
    const folder = await pickFolderDialog('Chọn thư mục chứa bộ màu (.xmp)');
    if (!folder) return;
    setLoadingFolder(true);
    try {
      const res = await api.scanPresets(folder);
      setPresets(res.folder, res.presets);
      showToast(`Đã nạp ${res.count} bộ màu (.xmp) từ thư mục.`, 'success');
    } catch (err: any) {
      showToast(`Không thể nạp bộ màu: ${err.message || err}`, 'error');
    } finally {
      setLoadingFolder(false);
    }
  };

  const handleSaveCombo = async () => {
    if (!comboName.trim() || !activePhotoId) return;
    const activeEdit = getEdit(activePhotoId);
    try {
      const res = await api.saveCombo({
        name: comboName.trim(),
        preset_id: activeEdit.preset_id,
        preset_name: activeEdit.preset_name,
        xmp: activeEdit.xmp,
        adjust: activeEdit.adjust,
        beauty: activeEdit.beauty,
        enhance: activeEdit.enhance,
      });
      setCombos(res.combos);
      setComboName('');
      setSavingCombo(false);
      showToast(`Đã lưu bộ chỉnh sửa "${res.combo.name}".`, 'success');
    } catch (err: any) {
      showToast(`Lỗi lưu bộ chỉnh sửa: ${err.message || err}`, 'error');
    }
  };

  const handleDeleteCombo = async (id: string) => {
    try {
      const res = await api.deleteCombo(id);
      setCombos(res.combos);
      showToast('Đã xóa bộ chỉnh sửa.');
    } catch {
      // Bỏ qua lỗi xóa không đáng kể
    }
  };

  return (
    <aside className="hidden md:flex w-[248px] xl:w-[268px] shrink-0 bg-[var(--panel-bg)] border-r border-[var(--border)] flex-col h-full overflow-hidden">
      {/* Thanh tab gạch chân sạch sẽ */}
      <div
        role="tablist"
        aria-label="Danh mục bộ màu và bộ chỉnh sửa"
        className="grid grid-cols-2 border-b border-[var(--border)] text-xs font-semibold shrink-0"
      >
        <button
          role="tab"
          aria-selected={tab === 'xmp'}
          onClick={() => setTab('xmp')}
          className={`mg-tab-underline py-3 text-center whitespace-nowrap transition-colors ${
            tab === 'xmp'
              ? 'text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Bộ màu ({presets.length})
        </button>
        <button
          role="tab"
          aria-selected={tab === 'combo'}
          onClick={() => setTab('combo')}
          className={`mg-tab-underline py-3 text-center whitespace-nowrap transition-colors ${
            tab === 'combo'
              ? 'text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Bộ chỉnh sửa ({combos.length})
        </button>
      </div>

      {tab === 'xmp' ? (
        <>
          {/* Công cụ nạp thư mục, tìm kiếm & lọc nhanh */}
          <div className="p-3.5 space-y-2.5 border-b border-[var(--border)]">
            <button
              onClick={handleLoadPresetFolder}
              className="mg-btn w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--panel-elevated)] hover:bg-[var(--surface-hover)] text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap"
              title="Chọn thư mục chứa các bộ màu (.xmp) trên máy tính của bạn"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
              <span className="truncate">
                {presetFolder ? 'Đổi thư mục bộ màu' : 'Chọn thư mục bộ màu (.xmp)'}
              </span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="preset-search-input"
                name="preset-search-input"
                aria-label="Tìm tên bộ màu"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên bộ màu..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-[var(--input-bg)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Xóa tìm kiếm bộ màu"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {presets.length > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                <button
                  onClick={() => setFilterMode('all')}
                  className={`mg-btn flex-1 py-1 rounded-full whitespace-nowrap ${
                    filterMode === 'all'
                      ? 'bg-[var(--ai-accent)] text-[#04232b]'
                      : 'bg-[var(--panel-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Tất cả
                </button>
                <button
                  onClick={() => setFilterMode('favorites')}
                  className={`mg-btn flex-1 py-1 rounded-full flex items-center justify-center gap-1 whitespace-nowrap ${
                    filterMode === 'favorites'
                      ? 'bg-amber-400 text-[#1c1202]'
                      : 'bg-[var(--panel-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Star className="w-2.5 h-2.5" />
                  <span>{favoritePresetIds.length}</span>
                </button>
                <button
                  onClick={() => setFilterMode('recent')}
                  className={`mg-btn flex-1 py-1 rounded-full flex items-center justify-center gap-1 whitespace-nowrap ${
                    filterMode === 'recent'
                      ? 'bg-[var(--ai-accent)] text-[#04232b]'
                      : 'bg-[var(--panel-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Clock className="w-2.5 h-2.5" />
                  <span>Gần đây</span>
                </button>
              </div>
            )}

            {activePresetId && (
              <div className="flex items-center justify-between text-[11px] bg-[var(--accent-soft)] border border-[var(--accent)]/40 text-[#93c5fd] px-2.5 py-1.5 rounded-lg">
                <span className="truncate font-semibold">{activePresetName}</span>
                <button
                  onClick={() => {
                    applyPresetToActive(null);
                    showToast('Đã gỡ bộ màu khỏi ảnh hiện tại.');
                  }}
                  className="text-[11px] underline ml-2 shrink-0 hover:opacity-80"
                >
                  Gỡ
                </button>
              </div>
            )}
          </div>

          {/* Danh sách Bộ màu */}
          <div
            className="flex-1 overflow-y-auto p-3 space-y-3"
            onMouseLeave={() => setPreviewPreset(null)}
          >
            {loadingFolder ? (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="rounded-xl border border-[var(--border)] overflow-hidden">
                    <div className="aspect-[4/3] mg-skeleton" />
                    <div className="h-7 px-2 flex items-center">
                      <div className="h-2.5 w-3/4 rounded mg-skeleton" />
                    </div>
                  </div>
                ))}
              </div>
            ) : groupedPresets.length === 0 ? (
              <div className="text-center py-10 px-4 text-xs text-[var(--text-secondary)] space-y-2">
                {presets.length === 0 ? (
                  <>
                    <p className="font-medium text-[var(--text-primary)]">Chưa có bộ màu nào</p>
                    <p className="text-[11px] leading-relaxed">
                      Bấm <b>Chọn thư mục bộ màu (.xmp)</b> ở trên để nạp bộ màu Lightroom của bạn.
                    </p>
                  </>
                ) : filterMode === 'favorites' ? (
                  <p>Chưa có bộ màu yêu thích. Bấm ngôi sao trên bộ màu để lưu nhanh.</p>
                ) : filterMode === 'recent' ? (
                  <p>Chưa có bộ màu nào được dùng gần đây.</p>
                ) : (
                  <p>Không tìm thấy bộ màu phù hợp với “{search}”.</p>
                )}
              </div>
            ) : (
              groupedPresets.map(([groupName, items]) => {
                const isCollapsed = !!collapsedGroups[groupName];
                return (
                  <div key={groupName} className="space-y-1.5">
                    <button
                      onClick={() =>
                        setCollapsedGroups((s) => ({ ...s, [groupName]: !s[groupName] }))
                      }
                      className="w-full flex items-center justify-between px-1 py-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <span className="flex items-center gap-1 truncate">
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{groupName}</span>
                      </span>
                      <span className="text-[10px] font-medium text-[var(--text-muted)] tabular-nums">
                        {items.length}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div className="grid grid-cols-2 gap-2">
                        {items.map((preset) => {
                          const isSelected = activePresetId === preset.id;
                          const isFav = favoriteSet.has(preset.id);
                          return (
                            <div
                              key={preset.id}
                              onMouseEnter={() => {
                                if (activePhoto && preset.params) setPreviewPreset(preset);
                              }}
                              onMouseLeave={() => setPreviewPreset(null)}
                              onClick={() => {
                                applyPresetToActive(preset);
                                showToast(`Đã áp dụng bộ màu "${preset.name}".`, 'success');
                              }}
                              title={`${preset.name} • Nhóm: ${preset.group}${
                                activePhoto ? ' — Di chuột để xem trước, bấm để áp dụng' : ''
                              }`}
                              className={`group relative rounded-xl border overflow-hidden cursor-pointer transition-all duration-150 ${
                                isSelected
                                  ? 'border-[#38bdf8] bg-[var(--accent-soft)]'
                                  : 'border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--panel-elevated)]'
                              }`}
                            >
                              <div className="aspect-[4/3] bg-[var(--input-bg)] relative overflow-hidden">
                                {activePhoto ? (
                                  <img
                                    src={api.presetPreviewUrl(activePhoto.path, preset.id, 160)}
                                    alt={preset.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-[10px] font-semibold text-[var(--text-muted)]">
                                    .XMP
                                  </div>
                                )}

                                <button
                                  type="button"
                                  aria-label={isFav ? `Bỏ yêu thích ${preset.name}` : `Yêu thích ${preset.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleFavoritePreset(preset.id);
                                  }}
                                  className={`absolute top-1.5 left-1.5 w-5 h-5 rounded-full flex items-center justify-center transition-all ${
                                    isFav
                                      ? 'bg-black/75 text-amber-400 opacity-100'
                                      : 'bg-black/60 text-white/80 opacity-0 group-hover:opacity-100 hover:text-amber-300'
                                  }`}
                                  title={isFav ? 'Bỏ khỏi Yêu thích' : 'Lưu vào Yêu thích'}
                                >
                                  <Star className={`w-2.5 h-2.5 ${isFav ? 'fill-amber-400' : ''}`} />
                                </button>

                                {isSelected && (
                                  <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[var(--accent)] text-white flex items-center justify-center">
                                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                                  </div>
                                )}

                                {photos.length > 1 && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (
                                        window.confirm(
                                          `Áp dụng bộ màu "${preset.name}" cho toàn bộ ${photos.length} ảnh trong album?`
                                        )
                                      ) {
                                        applyPresetToAlbum(preset);
                                      }
                                    }}
                                    title={`Áp dụng "${preset.name}" cho toàn bộ ${photos.length} ảnh`}
                                    className="opacity-0 group-hover:opacity-100 absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/80 hover:bg-[var(--accent)] text-white text-[10px] font-semibold flex items-center gap-0.5 transition-opacity"
                                  >
                                    <Layers className="w-2.5 h-2.5" />
                                    Cả album
                                  </button>
                                )}
                              </div>
                              <div className="px-2 py-1.5 text-[11px] font-medium text-[var(--text-primary)] truncate flex items-center justify-between gap-1">
                                <span className="truncate">{preset.name}</span>
                                {preset.grayscale && (
                                  <span className="text-[10px] px-1 rounded bg-[var(--input-bg)] text-[var(--text-secondary)] shrink-0">
                                    B&amp;W
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        /* Tab Bộ chỉnh sửa (Combos) */
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="p-3.5 border-b border-[var(--border)]">
            {savingCombo ? (
              <div className="space-y-2">
                <input
                  id="combo-name-input"
                  name="combo-name-input"
                  type="text"
                  autoFocus
                  value={comboName}
                  onChange={(e) => setComboName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSaveCombo()}
                  placeholder="VD: Tiệc Trắng Hồng + Mịn da..."
                  className="w-full px-2.5 py-1.5 text-xs bg-[var(--input-bg)] text-[var(--text-primary)] placeholder-[var(--text-muted)] border border-[var(--accent)] rounded-lg focus:outline-none"
                />
                <div className="flex gap-1.5">
                  <button
                    onClick={handleSaveCombo}
                    className="mg-btn flex-1 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:bg-[var(--accent-hover)]"
                  >
                    Lưu bộ chỉnh sửa
                  </button>
                  <button
                    onClick={() => setSavingCombo(false)}
                    className="mg-btn px-3 py-1.5 rounded-lg bg-[var(--panel-elevated)] text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            ) : (
              <button
                disabled={!activePhotoId}
                onClick={() => setSavingCombo(true)}
                className="mg-btn w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[var(--accent-soft)] hover:bg-[var(--accent)]/25 text-[#60a5fa] border border-[var(--accent)]/40 text-xs font-semibold disabled:opacity-35"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Lưu từ ảnh hiện tại
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {combos.length === 0 ? (
              <div className="text-center py-10 px-4 text-xs text-[var(--text-secondary)] space-y-2">
                <Palette className="w-5 h-5 mx-auto text-[var(--text-muted)]" />
                <p className="font-medium text-[var(--text-primary)]">Chưa có bộ chỉnh sửa nào</p>
                <p className="text-[11px] leading-relaxed">
                  Kết hợp bộ màu (.xmp) với thông số ánh sáng và làm đẹp rồi lưu lại để dùng cho các album sau.
                </p>
              </div>
            ) : (
              combos.map((combo) => (
                <div
                  key={combo.id}
                  onClick={() => applyComboToActive(combo)}
                  className="p-3 rounded-xl border border-[var(--border)] hover:border-[#38bdf8] bg-[var(--panel-elevated)] cursor-pointer transition-colors space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {combo.name}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                        {combo.preset_name || 'Ảnh gốc'}
                        {combo.beauty.enabled ? ' • Làm đẹp da' : ''}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCombo(combo.id);
                      }}
                      className="p-1 text-[var(--text-muted)] hover:text-red-400 rounded"
                      title="Xóa bộ chỉnh sửa"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {photos.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (
                          window.confirm(
                            `Áp dụng bộ chỉnh sửa "${combo.name}" cho toàn bộ ${photos.length} ảnh trong album?`
                          )
                        ) {
                          applyComboToAlbum(combo);
                        }
                      }}
                      className="w-full py-1.5 rounded-lg bg-[var(--input-bg)] hover:bg-[var(--accent-soft)] border border-[var(--border)] text-[11px] font-semibold text-[#60a5fa] flex items-center justify-center gap-1"
                    >
                      <Layers className="w-3 h-3" />
                      Áp dụng cho cả album ({photos.length} ảnh)
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </aside>
  );
};

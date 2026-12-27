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
      ? list.filter(
          (p) => p.name.toLowerCase().includes(q) || p.group.toLowerCase().includes(q)
        )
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
      // ignore
    }
  };

  return (
    <aside className="w-[240px] xl:w-[268px] shrink-0 bg-[#161B22] border-r border-[#262E3D] flex flex-col h-full overflow-hidden">
      {/* Tabs */}
      <div className="p-2.5 border-b border-[#262E3D]">
        <div className="grid grid-cols-2 bg-[#0D1117] p-1 rounded-xl border border-[#262E3D] text-xs font-medium gap-1">
          <button
            onClick={() => setTab('xmp')}
            className={`mg-btn py-1.5 rounded-lg whitespace-nowrap ${
              tab === 'xmp'
                ? 'bg-[var(--accent)] text-white shadow-sm font-bold'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530]'
            }`}
          >
            Bộ màu ({presets.length})
          </button>
          <button
            onClick={() => setTab('combo')}
            className={`mg-btn py-1.5 rounded-lg whitespace-nowrap ${
              tab === 'combo'
                ? 'bg-[var(--accent)] text-white shadow-sm font-bold'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#1E2530]'
            }`}
          >
            Bộ chỉnh sửa ({combos.length})
          </button>
        </div>
      </div>

      {tab === 'xmp' ? (
        <>
          {/* Folder Picker, Filter Pills & Search */}
          <div className="p-2.5 space-y-2 border-b border-[#262E3D]">
            <button
              onClick={handleLoadPresetFolder}
              className="mg-btn w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-[#262E3D] bg-[#1E2530] hover:bg-[#262F3D] text-xs font-medium text-[#E5E7EB] whitespace-nowrap"
              title="Chọn thư mục chứa các bộ màu (.xmp) trên máy tính của bạn"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span className="truncate">
                {presetFolder ? 'Đổi thư mục bộ màu' : 'Chọn thư mục bộ màu (.xmp)'}
              </span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="preset-search-input"
                name="preset-search-input"
                aria-label="Tìm tên bộ màu"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên hoặc nhóm bộ màu..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#3B82F6]"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Xóa tìm kiếm bộ màu"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F3F4F6]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Category Filter Pills: Tất cả / Yêu thích / Đã dùng gần đây */}
            {presets.length > 0 && (
              <div className="grid grid-cols-3 gap-1 text-[10.5px] font-medium">
                <button
                  onClick={() => setFilterMode('all')}
                  className={`mg-btn py-1 rounded-md border whitespace-nowrap ${
                    filterMode === 'all'
                      ? 'bg-[#1E3A5F]/70 text-[#93C5FD] border-[#3B82F6]/40 font-semibold'
                      : 'bg-[#0D1117] text-[#9CA3AF] border-[#262E3D] hover:text-[#F3F4F6]'
                  }`}
                >
                  Tất cả
                </button>
                <button
                  onClick={() => setFilterMode('favorites')}
                  className={`mg-btn py-1 rounded-md border flex items-center justify-center gap-1 whitespace-nowrap ${
                    filterMode === 'favorites'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 font-semibold'
                      : 'bg-[#0D1117] text-[#9CA3AF] border-[#262E3D] hover:text-[#F3F4F6]'
                  }`}
                  title="Lọc các bộ màu bạn đã đánh dấu yêu thích"
                >
                  <Star className="w-2.5 h-2.5" />
                  <span>Yêu thích ({favoritePresetIds.length})</span>
                </button>
                <button
                  onClick={() => setFilterMode('recent')}
                  className={`mg-btn py-1 rounded-md border flex items-center justify-center gap-1 whitespace-nowrap ${
                    filterMode === 'recent'
                      ? 'bg-[#1E3A5F]/70 text-[#93C5FD] border-[#3B82F6]/40 font-semibold'
                      : 'bg-[#0D1117] text-[#9CA3AF] border-[#262E3D] hover:text-[#F3F4F6]'
                  }`}
                  title="Các bộ màu bạn đã dùng gần đây"
                >
                  <Clock className="w-2.5 h-2.5" />
                  <span>Gần đây</span>
                </button>
              </div>
            )}

            {activePresetId && (
              <div className="flex items-center justify-between text-[11px] bg-[#1E3A5F]/50 border border-[#3B82F6]/30 text-[#93C5FD] px-2.5 py-1.5 rounded-lg">
                <span className="truncate font-medium">Đang áp dụng: {activePresetName}</span>
                <button
                  onClick={() => {
                    applyPresetToActive(null);
                    showToast('Đã gỡ bộ màu khỏi ảnh hiện tại.');
                  }}
                  className="text-[11px] underline ml-2 shrink-0 hover:opacity-75"
                >
                  Gỡ
                </button>
              </div>
            )}
          </div>

          {/* Preset List */}
          <div
            className="flex-1 overflow-y-auto p-2 pr-2.5 space-y-2"
            onMouseLeave={() => setPreviewPreset(null)}
          >
            {loadingFolder ? (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="rounded-lg border border-[#262E3D] overflow-hidden">
                    <div className="aspect-[4/3] mg-skeleton" />
                    <div className="h-6 px-1.5 flex items-center">
                      <div className="h-2.5 w-3/4 rounded mg-skeleton" />
                    </div>
                  </div>
                ))}
              </div>
            ) : groupedPresets.length === 0 ? (
              <div className="text-center py-10 px-4 text-xs text-[#9CA3AF] space-y-2">
                {presets.length === 0 ? (
                  <>
                    <p>Chưa có bộ màu nào được nạp.</p>
                    <p className="text-[11px] text-[#6B7280]">
                      Bấm <b className="text-[#D1D5DB]">Chọn thư mục bộ màu (.xmp)</b> để mở bộ màu của bạn.
                    </p>
                  </>
                ) : filterMode === 'favorites' ? (
                  <p>Chưa có bộ màu yêu thích. Bấm biểu tượng ngôi sao trên bộ màu để lưu nhanh.</p>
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
                  <div key={groupName} className="space-y-1">
                    <button
                      onClick={() =>
                        setCollapsedGroups((s) => ({ ...s, [groupName]: !s[groupName] }))
                      }
                      className="w-full flex items-center justify-between px-1.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#9CA3AF] hover:text-[#F3F4F6]"
                    >
                      <span className="flex items-center gap-1 truncate">
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{groupName}</span>
                      </span>
                      <span className="text-[10px] font-normal text-[#6B7280]">{items.length}</span>
                    </button>

                    {!isCollapsed && (
                      <div className="grid grid-cols-2 gap-1.5">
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
                              title={`${preset.name} • Nhóm: ${preset.group}${preset.grayscale ? ' • Đen trắng' : ''}${activePhoto ? ' — Di chuột để xem trước, bấm để áp dụng' : ''}`}
                              className={`group relative rounded-lg border overflow-hidden cursor-pointer transition-all duration-150 ${
                                isSelected
                                  ? 'border-[#3B82F6] ring-1 ring-[#3B82F6]/40 bg-[#1E3A5F]/30'
                                  : 'border-[#262E3D] hover:border-[#4B5563] bg-[#1E2530]'
                              }`}
                            >
                              <div className="aspect-[4/3] bg-[#0D1117] relative overflow-hidden">
                                {activePhoto ? (
                                  <img
                                    src={api.presetPreviewUrl(activePhoto.path, preset.id, 160)}
                                    alt={preset.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1E2530] via-[#161B22] to-[#0D1117] text-[10px] text-[#6B7280]">
                                    .XMP
                                  </div>
                                )}

                                {/* Favorite Star Toggle */}
                                <button
                                  type="button"
                                  aria-label={isFav ? `Bỏ yêu thích ${preset.name}` : `Yêu thích ${preset.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleFavoritePreset(preset.id);
                                  }}
                                  className={`absolute top-1 left-1 w-5 h-5 rounded-full flex items-center justify-center transition-all ${
                                    isFav
                                      ? 'bg-black/70 text-amber-400 opacity-100'
                                      : 'bg-black/60 text-white/75 opacity-0 group-hover:opacity-100 hover:text-amber-300'
                                  }`}
                                  title={isFav ? 'Bỏ khỏi Yêu thích' : 'Lưu vào Yêu thích'}
                                >
                                  <Star className={`w-2.5 h-2.5 ${isFav ? 'fill-amber-400' : ''}`} />
                                </button>

                                {isSelected && (
                                  <div className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#3B82F6] text-white flex items-center justify-center shadow">
                                    <Check className="w-2.5 h-2.5" />
                                  </div>
                                )}

                                {photos.length > 1 && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (window.confirm(`Áp dụng bộ màu "${preset.name}" cho toàn bộ ${photos.length} ảnh trong album?`)) {
                                        applyPresetToAlbum(preset);
                                      }
                                    }}
                                    title={`Áp dụng bộ màu "${preset.name}" cho toàn bộ ${photos.length} ảnh`}
                                    className="opacity-0 group-hover:opacity-100 absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 hover:bg-[#3B82F6] text-white text-[10px] font-medium flex items-center gap-0.5 transition-opacity"
                                  >
                                    <Layers className="w-2.5 h-2.5" />
                                    Toàn bộ album
                                  </button>
                                )}
                              </div>
                              <div className="px-1.5 py-1 text-[10.5px] font-medium text-[#E5E7EB] truncate flex items-center justify-between gap-1">
                                <span className="truncate">{preset.name}</span>
                                {preset.grayscale && (
                                  <span className="text-[9px] px-1 rounded bg-[#0D1117] text-[#9CA3AF] shrink-0">
                                    Đen trắng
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
        /* Combo Presets Tab */
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="p-2.5 border-b border-[#262E3D]">
            {savingCombo ? (
              <div className="space-y-1.5">
                <input
                  id="combo-name-input"
                  name="combo-name-input"
                  type="text"
                  autoFocus
                  value={comboName}
                  onChange={(e) => setComboName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSaveCombo()}
                  placeholder="VD: Tiệc Trắng Hồng + Mịn da..."
                  className="w-full px-2.5 py-1.5 text-xs bg-[#0D1117] text-[#F3F4F6] placeholder-[#6B7280] border border-[#3B82F6] rounded-lg focus:outline-none"
                />
                <div className="flex gap-1.5">
                  <button
                    onClick={handleSaveCombo}
                    className="flex-1 py-1 rounded-md bg-[#3B82F6] text-white text-xs font-medium hover:bg-[#2563EB]"
                  >
                    Lưu bộ chỉnh sửa
                  </button>
                  <button
                    onClick={() => setSavingCombo(false)}
                    className="px-2.5 py-1 rounded-md bg-[#1E2530] text-xs text-[#D1D5DB] hover:bg-[#262F3D]"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            ) : (
              <button
                disabled={!activePhotoId}
                onClick={() => setSavingCombo(true)}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-[#1E3A5F]/50 hover:bg-[#1E3A5F] text-[#93C5FD] border border-[#3B82F6]/30 text-xs font-medium transition-colors disabled:opacity-35"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Lưu bộ chỉnh sửa từ ảnh hiện tại
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {combos.length === 0 ? (
              <div className="text-center py-10 px-3 text-xs text-[#9CA3AF] space-y-1.5">
                <Palette className="w-5 h-5 mx-auto text-[#6B7280]" />
                <p>Chưa có bộ chỉnh sửa nào.</p>
                <p className="text-[11px] text-[#6B7280]">
                  Kết hợp bộ màu (.xmp) và các thông số chỉnh sửa rồi lưu lại để áp dụng nhanh cho những album sau.
                </p>
              </div>
            ) : (
              combos.map((combo) => (
                <div
                  key={combo.id}
                  onClick={() => applyComboToActive(combo)}
                  className="p-2.5 rounded-lg border border-[#262E3D] hover:border-[#3B82F6] bg-[#1E2530] hover:bg-[#262F3D] cursor-pointer transition-all space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F3F4F6] truncate">
                        {combo.name}
                      </div>
                      <div className="text-[11px] text-[#9CA3AF] truncate">
                        Bộ màu: {combo.preset_name || 'Ảnh gốc'}
                        {combo.beauty.enabled ? ' • Làm đẹp chân dung' : ''}
                        {combo.enhance.denoise > 0 || combo.enhance.face_restore > 0
                          ? ' • Khử nhiễu / Phục hồi nét'
                          : ''}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCombo(combo.id);
                      }}
                      className="p-1 text-[#6B7280] hover:text-red-400 rounded"
                      title="Xóa bộ chỉnh sửa"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {photos.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (window.confirm(`Áp dụng bộ chỉnh sửa "${combo.name}" cho toàn bộ ${photos.length} ảnh trong album?`)) {
                          applyComboToAlbum(combo);
                        }
                      }}
                      className="w-full py-1 rounded bg-[#0D1117] hover:bg-[#1E3A5F]/60 border border-[#262E3D] hover:border-[#3B82F6]/40 text-[11px] font-medium text-[#60A5FA] flex items-center justify-center gap-1"
                    >
                      <Layers className="w-3 h-3" />
                      Áp dụng cho toàn bộ album ({photos.length} ảnh)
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

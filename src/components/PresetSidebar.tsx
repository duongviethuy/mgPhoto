import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  FolderSearch,
  Layers,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { PresetSummary } from '../types';

export const PresetSidebar: React.FC = () => {
  const presets = useAppStore((s) => s.presets);
  const presetFolder = useAppStore((s) => s.presetFolder);
  const combos = useAppStore((s) => s.combos);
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
  const applyPresetToActive = useAppStore((s) => s.applyPresetToActive);
  const applyPresetToAlbum = useAppStore((s) => s.applyPresetToAlbum);
  const applyComboToActive = useAppStore((s) => s.applyComboToActive);
  const applyComboToAlbum = useAppStore((s) => s.applyComboToAlbum);
  const showToast = useAppStore((s) => s.showToast);

  const [tab, setTab] = useState<'xmp' | 'combo'>('xmp');
  const [search, setSearch] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [savingCombo, setSavingCombo] = useState(false);
  const [comboName, setComboName] = useState('');

  const activePhoto = photos.find((p) => p.id === activePhotoId) || null;

  const groupedPresets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? presets.filter(
          (p) => p.name.toLowerCase().includes(q) || p.group.toLowerCase().includes(q)
        )
      : presets;

    const map = new Map<string, PresetSummary[]>();
    for (const p of filtered) {
      const g = p.group || 'Chung';
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(p);
    }
    return Array.from(map.entries());
  }, [presets, search]);

  const handleLoadPresetFolder = async () => {
    const folder = await pickFolderDialog('Chọn thư mục chứa Preset Lightroom (.xmp)');
    if (!folder) return;
    try {
      const res = await api.scanPresets(folder);
      setPresets(res.folder, res.presets);
      showToast(`Đã nạp ${res.count} preset .xmp từ thư mục.`);
    } catch (err: any) {
      showToast(`Không thể nạp preset: ${err.message || err}`);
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
      showToast(`Đã lưu Combo "${res.combo.name}".`);
    } catch (err: any) {
      showToast(`Lỗi lưu Combo: ${err.message || err}`);
    }
  };

  const handleDeleteCombo = async (id: string) => {
    try {
      const res = await api.deleteCombo(id);
      setCombos(res.combos);
      showToast('Đã xóa Combo.');
    } catch {
      // ignore
    }
  };

  return (
    <aside className="w-[240px] xl:w-[268px] shrink-0 bg-[#161B22] border-r border-[#262E3D] flex flex-col h-full overflow-hidden">
      {/* Tabs */}
      <div className="p-2.5 border-b border-[#262E3D]">
        <div className="grid grid-cols-2 bg-[#0D1117] p-0.5 rounded-lg border border-[#262E3D] text-xs font-medium">
          <button
            onClick={() => setTab('xmp')}
            className={`py-1.5 rounded-md transition-all whitespace-nowrap ${
              tab === 'xmp'
                ? 'bg-[#1E2530] text-[#F3F4F6] shadow-sm font-semibold'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
            }`}
          >
            Preset ({presets.length})
          </button>
          <button
            onClick={() => setTab('combo')}
            className={`py-1.5 rounded-md transition-all whitespace-nowrap ${
              tab === 'combo'
                ? 'bg-[#1E2530] text-[#F3F4F6] shadow-sm font-semibold'
                : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
            }`}
          >
            Combo ({combos.length})
          </button>
        </div>
      </div>

      {tab === 'xmp' ? (
        <>
          {/* Folder Picker & Search */}
          <div className="p-2.5 space-y-2 border-b border-[#262E3D]">
            <button
              onClick={handleLoadPresetFolder}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-[#262E3D] bg-[#1E2530] hover:bg-[#262F3D] text-xs font-medium text-[#E5E7EB] transition-colors whitespace-nowrap"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[#60A5FA] shrink-0" />
              <span className="truncate">
                {presetFolder ? 'Đổi thư mục Preset' : 'Nạp thư mục Preset .xmp'}
              </span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="preset-search-input"
                name="preset-search-input"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên preset..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#0D1117] border border-[#262E3D] rounded-lg text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#3B82F6]"
              />
            </div>

            {activePresetId && (
              <div className="flex items-center justify-between text-[11px] bg-[#1E3A5F]/50 border border-[#3B82F6]/30 text-[#93C5FD] px-2.5 py-1.5 rounded-lg">
                <span className="truncate font-medium">Đang dùng: {activePresetName}</span>
                <button
                  onClick={() => applyPresetToActive(null)}
                  className="text-[11px] underline ml-2 shrink-0 hover:opacity-75"
                >
                  Gỡ
                </button>
              </div>
            )}
          </div>

          {/* Preset List */}
          <div className="flex-1 overflow-y-auto p-2 pr-2.5 space-y-2">
            {groupedPresets.length === 0 ? (
              <div className="text-center py-10 px-4 text-xs text-[#9CA3AF] space-y-2">
                <p>Chưa có preset nào được nạp.</p>
                <p className="text-[11px] text-[#6B7280]">
                  Bấm <b className="text-[#D1D5DB]">Nạp thư mục Preset .xmp</b> để mở bộ màu Lightroom của bạn.
                </p>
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
                          return (
                            <div
                              key={preset.id}
                              onClick={() => applyPresetToActive(preset)}
                              className={`group relative rounded-lg border overflow-hidden cursor-pointer transition-all ${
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
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1E2530] via-[#161B22] to-[#0D1117] text-[10px] text-[#6B7280]">
                                    .XMP
                                  </div>
                                )}

                                {isSelected && (
                                  <div className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#3B82F6] text-white flex items-center justify-center shadow">
                                    <Check className="w-2.5 h-2.5" />
                                  </div>
                                )}

                                {photos.length > 1 && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      applyPresetToAlbum(preset);
                                    }}
                                    title={`Áp "${preset.name}" cho cả ${photos.length} ảnh`}
                                    className="opacity-0 group-hover:opacity-100 absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 hover:bg-[#3B82F6] text-white text-[10px] font-medium flex items-center gap-0.5 transition-opacity"
                                  >
                                    <Layers className="w-2.5 h-2.5" />
                                    Cả album
                                  </button>
                                )}
                              </div>
                              <div className="px-1.5 py-1 text-[10.5px] font-medium text-[#E5E7EB] truncate">
                                {preset.name}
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
                    Lưu Combo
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
                Lưu Combo từ ảnh hiện tại
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {combos.length === 0 ? (
              <div className="text-center py-10 px-3 text-xs text-[#9CA3AF] space-y-1.5">
                <Sparkles className="w-5 h-5 mx-auto text-[#6B7280]" />
                <p>Chưa có Combo nào.</p>
                <p className="text-[11px] text-[#6B7280]">
                  Kết hợp Preset màu .xmp + Làm đẹp AI rồi lưu lại để dùng 1 chạm cho các album sau!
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
                        Màu: {combo.preset_name || 'Gốc'}
                        {combo.beauty.enabled ? ' • Làm đẹp AI' : ''}
                        {combo.enhance.denoise > 0 || combo.enhance.face_restore > 0
                          ? ' • Khử nhiễu/Nét'
                          : ''}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCombo(combo.id);
                      }}
                      className="p-1 text-[#6B7280] hover:text-red-400 rounded"
                      title="Xóa Combo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {photos.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        applyComboToAlbum(combo);
                      }}
                      className="w-full py-1 rounded bg-[#0D1117] hover:bg-[#1E3A5F]/60 border border-[#262E3D] hover:border-[#3B82F6]/40 text-[11px] font-medium text-[#60A5FA] flex items-center justify-center gap-1"
                    >
                      <Layers className="w-3 h-3" />
                      Áp cho cả Album ({photos.length} ảnh)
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

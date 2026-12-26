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
  const {
    presets,
    presetFolder,
    combos,
    photos,
    activePhotoId,
    getEdit,
    setPresets,
    setCombos,
    applyPresetToActive,
    applyPresetToAlbum,
    applyComboToActive,
    applyComboToAlbum,
    showToast,
  } = useAppStore();

  const [tab, setTab] = useState<'xmp' | 'combo'>('xmp');
  const [search, setSearch] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [savingCombo, setSavingCombo] = useState(false);
  const [comboName, setComboName] = useState('');

  const activePhoto = photos.find((p) => p.id === activePhotoId) || null;
  const activeEdit = getEdit(activePhotoId);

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
    <aside className="w-[272px] shrink-0 bg-white border-r border-[#E5E7EB] flex flex-col h-full overflow-hidden">
      {/* Tabs */}
      <div className="p-2.5 border-b border-[#E5E7EB]">
        <div className="grid grid-cols-2 bg-[#F1F3F6] p-1 rounded-lg text-xs font-medium">
          <button
            onClick={() => setTab('xmp')}
            className={`py-1.5 rounded-md transition-all ${
              tab === 'xmp'
                ? 'bg-white text-[#111827] shadow-sm font-semibold'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            Preset .xmp ({presets.length})
          </button>
          <button
            onClick={() => setTab('combo')}
            className={`py-1.5 rounded-md transition-all ${
              tab === 'combo'
                ? 'bg-white text-[#111827] shadow-sm font-semibold'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            Combo ({combos.length})
          </button>
        </div>
      </div>

      {tab === 'xmp' ? (
        <>
          {/* Folder Picker & Search */}
          <div className="p-2.5 space-y-2 border-b border-[#E5E7EB]">
            <button
              onClick={handleLoadPresetFolder}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] hover:bg-[#F1F3F6] text-xs font-medium text-[#111827] transition-colors"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[#2563EB]" />
              {presetFolder ? 'Đổi thư mục Preset' : 'Nạp thư mục Preset .xmp'}
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên preset..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#F7F8FA] border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#2563EB] focus:bg-white"
              />
            </div>

            {activeEdit.preset_id && (
              <div className="flex items-center justify-between text-[11px] bg-[#EFF6FF] text-[#1D4ED8] px-2.5 py-1.5 rounded-lg">
                <span className="truncate font-medium">Đang dùng: {activeEdit.preset_name}</span>
                <button
                  onClick={() => applyPresetToActive(null)}
                  className="text-[11px] underline ml-2 shrink-0 hover:text-[#1E40AF]"
                >
                  Gỡ
                </button>
              </div>
            )}
          </div>

          {/* Preset List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {groupedPresets.length === 0 ? (
              <div className="text-center py-10 px-4 text-xs text-[#6B7280] space-y-2">
                <p>Chưa có preset nào được nạp.</p>
                <p className="text-[11px] text-[#9CA3AF]">
                  Bấm <b>Nạp thư mục Preset .xmp</b> để mở bộ màu Lightroom của bạn.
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
                      className="w-full flex items-center justify-between px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] hover:text-[#111827]"
                    >
                      <span className="flex items-center gap-1 truncate">
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{groupName}</span>
                      </span>
                      <span className="text-[10px] font-normal text-[#9CA3AF]">{items.length}</span>
                    </button>

                    {!isCollapsed && (
                      <div className="grid grid-cols-2 gap-1.5">
                        {items.map((preset) => {
                          const isSelected = activeEdit.preset_id === preset.id;
                          return (
                            <div
                              key={preset.id}
                              onClick={() => applyPresetToActive(preset)}
                              className={`group relative rounded-lg border overflow-hidden cursor-pointer transition-all ${
                                isSelected
                                  ? 'border-[#2563EB] ring-2 ring-[#2563EB]/20 bg-[#EFF6FF]'
                                  : 'border-[#E5E7EB] hover:border-[#93C5FD] bg-[#F7F8FA]'
                              }`}
                            >
                              <div className="aspect-[4/3] bg-[#E5E7EB] relative overflow-hidden">
                                {activePhoto ? (
                                  <img
                                    src={api.presetPreviewUrl(activePhoto.path, preset.id, 160)}
                                    alt={preset.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-rose-100 via-amber-50 to-sky-100 text-[10px] text-[#6B7280]">
                                    .XMP
                                  </div>
                                )}

                                {isSelected && (
                                  <div className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#2563EB] text-white flex items-center justify-center shadow">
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
                                    className="opacity-0 group-hover:opacity-100 absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 hover:bg-[#2563EB] text-white text-[10px] font-medium flex items-center gap-0.5 transition-opacity"
                                  >
                                    <Layers className="w-2.5 h-2.5" />
                                    Cả album
                                  </button>
                                )}
                              </div>
                              <div className="px-1.5 py-1 text-[11px] font-medium text-[#111827] truncate">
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
          <div className="p-2.5 border-b border-[#E5E7EB]">
            {savingCombo ? (
              <div className="space-y-1.5">
                <input
                  type="text"
                  autoFocus
                  value={comboName}
                  onChange={(e) => setComboName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSaveCombo()}
                  placeholder="VD: Tiệc Trắng Hồng + Mịn da..."
                  className="w-full px-2.5 py-1.5 text-xs border border-[#2563EB] rounded-lg focus:outline-none"
                />
                <div className="flex gap-1.5">
                  <button
                    onClick={handleSaveCombo}
                    className="flex-1 py-1 rounded-md bg-[#2563EB] text-white text-xs font-medium hover:bg-[#1D4ED8]"
                  >
                    Lưu Combo
                  </button>
                  <button
                    onClick={() => setSavingCombo(false)}
                    className="px-2.5 py-1 rounded-md bg-[#F1F3F6] text-xs text-[#374151]"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            ) : (
              <button
                disabled={!activePhotoId}
                onClick={() => setSavingCombo(true)}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE] text-xs font-medium transition-colors disabled:opacity-40"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Lưu Combo từ ảnh hiện tại
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {combos.length === 0 ? (
              <div className="text-center py-10 px-3 text-xs text-[#6B7280] space-y-1.5">
                <Sparkles className="w-5 h-5 mx-auto text-[#9CA3AF]" />
                <p>Chưa có Combo nào.</p>
                <p className="text-[11px] text-[#9CA3AF]">
                  Kết hợp Preset màu .xmp + Làm đẹp AI rồi lưu lại để dùng 1 chạm cho các album sau!
                </p>
              </div>
            ) : (
              combos.map((combo) => (
                <div
                  key={combo.id}
                  onClick={() => applyComboToActive(combo)}
                  className="p-2.5 rounded-lg border border-[#E5E7EB] hover:border-[#2563EB] bg-[#F7F8FA] hover:bg-white cursor-pointer transition-all space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#111827] truncate">
                        {combo.name}
                      </div>
                      <div className="text-[11px] text-[#6B7280] truncate">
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
                      className="p-1 text-[#9CA3AF] hover:text-red-500 rounded"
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
                      className="w-full py-1 rounded bg-white hover:bg-[#EFF6FF] border border-[#E5E7EB] hover:border-[#BFDBFE] text-[11px] font-medium text-[#2563EB] flex items-center justify-center gap-1"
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

import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, Cpu, Download, FolderSearch, Loader2, Monitor, Moon, RotateCcw, Search, Settings2, Sparkles, Sun, Trash2, X } from 'lucide-react';
import { api, pickFolderDialog } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { AppPreferences, DEFAULT_PREFERENCES, loadPreferences, readSynchronousPreferences, resetPreferences, savePreferences, subscribePreferences } from '../store/preferences';
import { HardwareProfileMode, SystemCapabilitiesResponse } from '../types';

type Section = 'appearance' | 'workspace' | 'editing' | 'ai' | 'library' | 'system' | 'advanced';
const sections: { id: Section; title: string; icon: React.ReactNode; description: string }[] = [
  { id: 'appearance', title: 'Giao diện', icon: <Monitor />, description: 'Theme, tỷ lệ và khả năng đọc' },
  { id: 'workspace', title: 'Không gian làm việc', icon: <Settings2 />, description: 'Viewer và bố cục chỉnh sửa' },
  { id: 'editing', title: 'Chỉnh sửa ảnh', icon: <CheckCircle2 />, description: 'Hành vi preview và reset' },
  { id: 'ai', title: 'AI & Models', icon: <Sparkles />, description: 'Runtime và model cục bộ' },
  { id: 'library', title: 'Thư viện', icon: <FolderSearch />, description: 'Album và thư mục preset' },
  { id: 'system', title: 'Hệ thống & AI', icon: <Cpu />, description: 'Khả năng, runtime và benchmark' },
  { id: 'advanced', title: 'Nâng cao', icon: <Cpu />, description: 'Thông tin engine và chẩn đoán' },
];
const labels: Record<keyof AppPreferences, string> = {
  schemaVersion: 'Schema', theme: 'Theme', uiScale: 'UI scale', density: 'Mật độ giao diện', reducedMotion: 'Giảm chuyển động', tooltips: 'Tooltip', rememberWorkspace: 'Ghi nhớ workspace', showFilmstrip: 'Hiện Filmstrip', showHistogram: 'Hiện Histogram', showFaceBoxes: 'Hiện Face Detection Boxes', viewerBackground: 'Nền Viewer', autoFitOnPhotoChange: 'Tự fit khi đổi ảnh', confirmReset: 'Xác nhận reset ảnh', autoUpdatePreview: 'Tự cập nhật preview', exportFormat: 'Định dạng export mặc định', jpegQuality: 'JPEG quality', exportQuality: 'Chất lượng export', preserveExif: 'Giữ metadata',
};
const searchableText: Record<Section, string> = {
  appearance: 'theme sáng tối system light dark giao diện ui scale density animation tooltip',
  workspace: 'workspace filmstrip histogram face boxes viewer background fit layout',
  editing: 'editing preview reset export jpeg png tiff quality metadata exif icc',
  ai: 'ai model runtime gpu provider download inference',
  library: 'library album preset xmp import folder',
  system: 'system hardware cpu gpu vram ram profile quality balanced performance benchmark provider scan',
  advanced: 'advanced diagnostics backend engine cache status',
};
const Switch = ({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) => <button type="button" role="switch" aria-checked={value} aria-label={label} onClick={() => onChange(!value)} className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${value ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'}`}><span className={`pointer-events-none absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${value ? 'translate-x-[18px]' : 'translate-x-0.5'}`} /></button>;
const Choice = ({ value, options, onChange }: { value: string | number; options: [React.ReactNode, string | number][]; onChange: (v: any) => void }) => <div className="flex flex-wrap gap-1 rounded-lg border border-[var(--border)] bg-[var(--input-bg)] p-1">{options.map(([text, v]) => <button key={String(v)} onClick={() => onChange(v)} className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors ${value === v ? 'bg-[var(--accent)] text-white shadow-sm' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'}`}>{text}</button>)}</div>;

export const SettingsModal: React.FC = () => {
  const isOpen = useAppStore((s) => s.settingsModalOpen);
  const close = useAppStore((s) => s.setSettingsModalOpen);
  const gpuInfo = useAppStore((s) => s.gpuInfo);
  const aiCategories = useAppStore((s) => s.aiCategories);
  const aiModels = useAppStore((s) => s.aiModels);
  const presetFolder = useAppStore((s) => s.presetFolder);
  const setAICatalog = useAppStore((s) => s.setAICatalog);
  const setPresets = useAppStore((s) => s.setPresets);
  const toast = useAppStore((s) => s.showToast);
  const [prefs, setPrefs] = useState<AppPreferences>(() => readSynchronousPreferences());
  const [section, setSection] = useState<Section>('appearance');
  const [query, setQuery] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [testing, setTesting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [capabilities, setCapabilities] = useState<SystemCapabilitiesResponse | null>(null);
  const [capabilityBusy, setCapabilityBusy] = useState(false);
  const downloading = aiModels.some((m) => m.status === 'downloading');

  useEffect(() => { if (!isOpen) return; loadPreferences().then(setPrefs); }, [isOpen]);
  useEffect(() => { if (isOpen) api.getSystemCapabilities().then(setCapabilities).catch(() => setCapabilities(null)); }, [isOpen]);
  useEffect(() => subscribePreferences(setPrefs), []);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, close]);
  useEffect(() => {
    if (!isOpen || !downloading) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { const catalog = await api.getAIModels(); if (!cancelled) setAICatalog(catalog); } catch { /* transient backend disconnect */ }
      if (!cancelled && useAppStore.getState().aiModels.some((model) => model.status === 'downloading')) timer = setTimeout(poll, 1200);
    };
    timer = setTimeout(poll, 700);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [isOpen, downloading, setAICatalog]);

  const update = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => {
    const next = { ...prefs, [key]: value, schemaVersion: 1 as const };
    setPrefs(next); setSaveState('saving');
    savePreferences(next).then(() => setSaveState('saved')).catch(() => setSaveState('failed'));
  };
  const filtered = useMemo(() => sections.filter((s) => `${s.title} ${s.description} ${searchableText[s.id]}`.toLowerCase().includes(query.toLowerCase())), [query]);
  if (!isOpen) return null;

  const row = (key: keyof AppPreferences, description: string, control: React.ReactNode) => <div className="settings-row flex items-center justify-between gap-5 border-b border-[var(--border)] py-3 last:border-0" key={key}><div className="min-w-0"><div className="text-xs font-semibold text-[var(--text-primary)]">{labels[key]}</div><div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{description}</div></div><div className="shrink-0">{control}</div></div>;
  const group = (title: string, description: string, children: React.ReactNode) => <section className="mb-5"><div className="mb-2"><h3 className="text-sm font-bold text-[var(--text-primary)]">{title}</h3><p className="mt-1 text-[11px] text-[var(--text-secondary)]">{description}</p></div><div className="rounded-xl border border-[var(--border)] bg-[var(--panel-bg)] px-3">{children}</div></section>;
  const changePresetFolder = async () => { const folder = await pickFolderDialog('Chọn thư mục Preset Lightroom (.xmp)'); if (!folder) return; try { const result = await api.scanPresets(folder); setPresets(result.folder, result.presets); toast(`Đã nạp ${result.count} preset.`); } catch (e: any) { toast(`Không thể nạp preset: ${e.message || e}`); } };
  const selectModel = async (category: string, id: string, name: string) => { try { setAICatalog(await api.selectAIModel(category, id)); toast(`Đã chọn model “${name}”.`); } catch (e: any) { toast(`Lỗi chọn model: ${e.message || e}`); } };
  const downloadModel = async (id: string) => { try { await api.downloadAIModel(id); setAICatalog(await api.getAIModels()); } catch (e: any) { toast(`Không thể tải model: ${e.message || e}`); } };
  const deleteModel = async (id: string) => { if (!window.confirm('Xóa tệp model đã tải? Ảnh và chỉnh sửa của bạn không bị ảnh hưởng.')) return; try { setAICatalog(await api.deleteAIModel(id)); } catch (e: any) { toast(`Không thể xóa model: ${e.message || e}`); } };
  const restore = async () => { if (!window.confirm('Khôi phục thiết lập mặc định? Ảnh, chỉnh sửa, LUT và model sẽ được giữ nguyên.')) return; try { await resetPreferences(); setPrefs(DEFAULT_PREFERENCES); setSaveState('saved'); } catch { setSaveState('failed'); } };
  const clearCache = async () => { if (!confirmClear) { setConfirmClear(true); return; } try { await api.clearCaches(); setConfirmClear(false); toast('Đã xóa cache xử lý. Ảnh gốc, preset và model không bị xóa.'); } catch (e: any) { toast(`Không thể xóa cache: ${e.message || e}`); } };
  const checkBackend = async () => { setTesting(true); try { const result = await api.health(); toast(`Backend: ${result.status}; GPU: ${result.gpu?.device_label || 'không báo'}`); } catch (e: any) { toast(`Backend không phản hồi: ${e.message || e}`); } finally { setTesting(false); } };
  const scanHardware = async () => {
    setCapabilityBusy(true);
    try {
      await api.scanSystemHardware();
      const latest = await api.getSystemCapabilities();
      setCapabilities(latest);
      toast(`Đã quét phần cứng cục bộ (${latest.hardware.scan_duration_ms} ms).`);
    } catch (e: any) {
      toast(`Quét phần cứng thất bại: ${e.message || e}`);
    } finally {
      setCapabilityBusy(false);
    }
  };
  const reevaluateAI = async (profile: HardwareProfileMode) => {
    setCapabilityBusy(true);
    try {
      await api.reevaluateAI(profile);
      const latest = await api.getSystemCapabilities();
      setCapabilities(latest);
      toast(`Đã đánh giá lại cấu hình AI (${profile}); không tự tải model mới.`);
    } catch (e: any) {
      toast(`Không thể đánh giá lại AI: ${e.message || e}`);
    } finally {
      setCapabilityBusy(false);
    }
  };
  const restoreAutoAI = async () => {
    setCapabilityBusy(true);
    try {
      await api.restoreAutomaticAI();
      const latest = await api.getSystemCapabilities();
      setCapabilities(latest);
      toast(`Đã khôi phục cấu hình tự động (${latest.selection.profile}).`);
    } catch (e: any) {
      toast(`Không thể khôi phục cấu hình tự động: ${e.message || e}`);
    } finally {
      setCapabilityBusy(false);
    }
  };
  const runBenchmark = async (mode: 'quick' | 'comprehensive' = 'quick') => {
    setCapabilityBusy(true);
    try {
      const result = await api.runHardwareBenchmark(mode);
      setCapabilities((current) => (current ? { ...current, last_benchmark: result } : current));
      toast(
        result.status === 'ok'
          ? `Benchmark (${mode === 'comprehensive' ? 'Toàn diện' : 'Nhanh'}): ${result.model_name} · median ${result.inference_ms?.median} ms (${result.provider})${result.gpu_vs_cpu_speedup ? ` · nhanh hơn CPU ${result.gpu_vs_cpu_speedup}×` : ''}.`
          : result.message || 'Benchmark không thực hiện được.'
      );
    } catch (e: any) {
      toast(`Benchmark thất bại: ${e.message || e}`);
    } finally {
      setCapabilityBusy(false);
    }
  };
  const items = sections.find((s) => s.id === section);
  return <div role="dialog" aria-modal="true" aria-label="Settings Center mgPhoto" onClick={() => close(false)} className="mg-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-bg)] p-3 backdrop-blur-sm sm:p-6">
    <div onClick={(e) => e.stopPropagation()} className="mg-modal-panel flex h-[min(820px,92vh)] w-full max-w-[1040px] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--panel-elevated)] text-[var(--text-primary)] shadow-2xl">
      <aside className="flex w-[220px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--panel-bg)] max-sm:w-[155px]"><div className="border-b border-[var(--border)] px-4 py-4"><div className="text-sm font-bold">Cài đặt</div><div className="mt-1 text-[10px] text-[var(--text-secondary)]">mgPhoto Settings Center</div></div><label className="relative m-2"><Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]"/><input id="settings-search" name="settings-search" aria-label="Tìm cài đặt" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm cài đặt..." className="w-full rounded-lg border border-[var(--border)] bg-[var(--input-bg)] py-1.5 pl-8 pr-2 text-[11px] outline-none focus:border-[var(--accent)]" /></label><nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">{filtered.map((s) => <button key={s.id} onClick={() => setSection(s.id)} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold ${section === s.id ? 'bg-[var(--accent)] text-white' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'}`}><span className="[&_svg]:h-4 [&_svg]:w-4">{s.icon}</span><span className="truncate">{s.title}</span></button>)}</nav><button onClick={restore} className="m-2 flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] px-2 py-2 text-[10px] font-semibold hover:bg-[var(--surface-hover)]"><RotateCcw className="h-3.5 w-3.5"/>Mặc định</button></aside>
      <main className="flex min-w-0 flex-1 flex-col"><header className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3"><div><h2 className="text-sm font-bold">{items?.title}</h2><p className="mt-0.5 text-[10px] text-[var(--text-secondary)]">{items?.description}</p></div><div className="flex items-center gap-3"><span className={`flex items-center gap-1 text-[10px] ${saveState === 'failed' ? 'text-red-500' : 'text-[var(--text-secondary)]'}`}>{saveState === 'saving' ? <><Loader2 className="h-3 w-3 animate-spin"/>Đang lưu...</> : saveState === 'failed' ? 'Lưu thất bại' : <><Check className="h-3 w-3 text-emerald-500"/>Đã lưu</>}</span><button aria-label="Đóng" onClick={() => close(false)} className="rounded-md p-1.5 hover:bg-[var(--surface-hover)]"><X className="h-4 w-4"/></button></div></header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {section === 'appearance' && <>{group('Chế độ giao diện','Chọn giao diện phù hợp với môi trường chỉnh sửa.',row('theme','System tự theo giao diện Windows/macOS và cập nhật khi đổi theme.',<Choice value={prefs.theme} onChange={(v) => update('theme', v)} options={[[<><Sun className="mr-1 inline h-3 w-3"/>Sáng</>,'light'],[<><Moon className="mr-1 inline h-3 w-3"/>Tối</>,'dark'],['System','system']]} />))}{group('Giao diện & khả năng đọc','Thay đổi được áp dụng ngay, không cần khởi động lại.',<>{row('uiScale','Điều chỉnh tỷ lệ toàn bộ giao diện.',<Choice value={prefs.uiScale} onChange={(v) => update('uiScale', Number(v) as AppPreferences['uiScale'])} options={[["90%",90],["100%",100],["110%",110],["120%",120]]}/>)}{row('density','Mật độ các điều khiển giao diện.',<Choice value={prefs.density} onChange={(v) => update('density', v)} options={[["Thoải mái",'comfortable'],["Gọn",'compact']]}/>)}{row('reducedMotion','Giảm animation và chuyển động trên toàn ứng dụng.',<Switch label="Giảm chuyển động" value={prefs.reducedMotion} onChange={(v) => update('reducedMotion',v)}/>)}{row('tooltips','Hiển thị giải thích khi rê chuột lên điều khiển.',<Switch label="Tooltip" value={prefs.tooltips} onChange={(v) => update('tooltips',v)}/>)}</> )}</>}
        {section === 'workspace' && group('Viewer & bố cục','Các thiết lập lưu bền vững; không thay đổi dữ liệu ảnh.',<>{row('rememberWorkspace','Ghi nhớ lựa chọn giao diện giữa các phiên.',<Switch label="Ghi nhớ workspace" value={prefs.rememberWorkspace} onChange={(v)=>update('rememberWorkspace',v)}/>)}{row('showFilmstrip','Hiện dải ảnh ở cạnh dưới.',<Switch label="Filmstrip" value={prefs.showFilmstrip} onChange={(v)=>update('showFilmstrip',v)}/>)}{row('showHistogram','Ưu tiên hiển thị histogram khi có panel hỗ trợ.',<Switch label="Histogram" value={prefs.showHistogram} onChange={(v)=>update('showHistogram',v)}/>)}{row('showFaceBoxes','Hiện hộp nhận diện khuôn mặt mặc định.',<Switch label="Face boxes" value={prefs.showFaceBoxes} onChange={(v)=>update('showFaceBoxes',v)}/>)}{row('viewerBackground','Nền vùng xem ảnh (cài đặt lưu sẵn cho pipeline viewer).',<Choice value={prefs.viewerBackground} onChange={(v)=>update('viewerBackground',v)} options={[["Tối",'dark'],["Graphite",'graphite'],["Xám",'medium'],["Sáng",'light']]}/>)}{row('autoFitOnPhotoChange','Fit ảnh khi chuyển ảnh (áp dụng khi viewer hỗ trợ).',<Switch label="Tự fit ảnh" value={prefs.autoFitOnPhotoChange} onChange={(v)=>update('autoFitOnPhotoChange',v)}/>)}</>)}
        {section === 'editing' && group('Quy trình chỉnh sửa','Thiết lập an toàn, không xóa lịch sử hoặc thay đổi thuật toán ảnh.',<>{row('confirmReset','Hỏi xác nhận trước khi reset adjustment.',<Switch label="Xác nhận reset" value={prefs.confirmReset} onChange={(v)=>update('confirmReset',v)}/>)}{row('autoUpdatePreview','Tự cập nhật preview khi điều chỉnh thông số.',<Switch label="Cập nhật preview" value={prefs.autoUpdatePreview} onChange={(v)=>update('autoUpdatePreview',v)}/>)}</>)}
        {section === 'editing' && group('Mặc định xuất ảnh','Các lựa chọn này được truyền trực tiếp vào batch export.',<>{row('exportFormat','Định dạng mặc định khi mở Export.',<Choice value={prefs.exportFormat} onChange={(v)=>update('exportFormat',v)} options={[["JPEG",'jpeg'],["PNG",'png'],["TIFF",'tiff']]}/>)}{row('jpegQuality','Quality mặc định của JPEG (1–100).',<input aria-label="JPEG quality" type="number" min={1} max={100} value={prefs.jpegQuality} onChange={(e)=>update('jpegQuality',Math.max(1,Math.min(100,Number(e.target.value)||1)))} className="w-16 rounded-md border border-[var(--border)] bg-[var(--input-bg)] px-2 py-1 text-xs"/>)}{row('exportQuality','Chế độ chất lượng pipeline export.',<Choice value={prefs.exportQuality} onChange={(v)=>update('exportQuality',v)} options={[["Cân bằng",'balanced'],["Tối đa",'maximum']]}/>)}{row('preserveExif','Bảo toàn metadata nếu pipeline hỗ trợ.',<Switch label="Bảo toàn metadata" value={prefs.preserveExif} onChange={(v)=>update('preserveExif',v)}/>)}</>)}
        {section === 'ai' && <>{group('Trạng thái runtime','Đây là thông tin báo bởi engine; không khẳng định GPU đang chạy nếu backend chưa báo.',<><div className="py-3 text-xs"><b>{gpuInfo?.device_label || (useAppStore.getState().backendReady ? 'CPU / chưa báo thiết bị' : 'Backend chưa kết nối')}</b><p className="mt-1 text-[11px] text-[var(--text-secondary)]">ONNX providers: {gpuInfo?.providers?.join(', ') || 'chưa có thông tin'}</p></div>{aiCategories.map((cat)=><div key={cat.id} className="border-t border-[var(--border)] py-3"><h4 className="mb-2 text-xs font-bold">{cat.title}</h4>{aiModels.filter(m=>m.category===cat.id).map(m=><div key={m.id} className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--panel-elevated)] p-3"><div className="min-w-0"><div className="text-xs font-semibold">{m.name} {m.selected&&m.installed&&<span className="text-emerald-600">· Đang dùng</span>}</div><div className="text-[10px] text-[var(--text-secondary)]">{m.size_label} · {m.status==='downloading'?`Đang tải ${Math.round(m.progress)}%`:m.installed?'Đã cài':'Chưa cài'}</div><div className="mt-1 text-[10px] text-[var(--text-muted)]">{m.description}</div></div><div className="flex shrink-0 gap-1">{m.installed&&!m.selected&&<button onClick={()=>selectModel(cat.id,m.id,m.name)} className="rounded-md border border-[var(--border)] px-2 py-1 text-[10px] hover:bg-[var(--surface-hover)]">Chọn</button>}{m.installed&&<button title="Xóa model" onClick={()=>deleteModel(m.id)} className="rounded-md p-1.5 text-red-500 hover:bg-red-500/10"><Trash2 className="h-3.5 w-3.5"/></button>}{!m.installed&&m.status!=='downloading'&&<button onClick={()=>downloadModel(m.id)} className="flex items-center gap-1 rounded-md bg-[var(--accent)] px-2 py-1 text-[10px] text-white"><Download className="h-3 w-3"/>Tải</button>}{m.status==='downloading'&&<Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]"/>}</div></div>)}</div>)}</>)}</>}
        {section === 'library' && <>{group('Preset Lightroom (.xmp)','Thư mục đã chọn được lưu trong config backend hiện hữu.',<div className="flex items-center gap-2 py-3"><div className="min-w-0 flex-1 truncate rounded-lg border border-[var(--border)] bg-[var(--input-bg)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">{presetFolder || 'Chưa chọn thư mục'}</div><button onClick={changePresetFolder} className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-2 text-[10px] font-semibold text-white"><FolderSearch className="h-3.5 w-3.5"/>Chọn</button></div>)}</>}
        {section === 'system' && <>
          {group('SYSTEM & AI CAPABILITIES — Phần cứng & Runtime cục bộ', 'Phát hiện 100% cục bộ không gửi dữ liệu ra ngoài. Tự động tối ưu chất lượng ảnh theo tài nguyên thực tế.', <>
            {!capabilities?.hardware ? (
              <div className="py-4 text-[11px] text-[var(--text-secondary)]">
                {useAppStore.getState().backendReady ? 'Đang tải dữ liệu phần cứng...' : 'Backend chưa kết nối.'}
              </div>
            ) : (
              <>
                {capabilities.reevaluation_recommended && (
                  <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-500">
                    Phát hiện lỗi GPU/OOM lặp lại. Khuyến nghị bấm <b>Đánh giá lại cấu hình AI</b> hoặc <b>Khôi phục tự động</b>.
                  </div>
                )}
                <div className="grid grid-cols-2 gap-x-5 gap-y-3 py-3 text-[11px]">
                  <div>
                    <span className="text-[var(--text-secondary)]">CPU</span>
                    <div className="font-semibold">{capabilities.hardware.cpu.name || 'Không xác định'}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {capabilities.hardware.cpu.physical_cores ?? '?'} nhân vật lý · {capabilities.hardware.cpu.logical_threads} luồng · {capabilities.hardware.cpu.utilization_percent == null ? 'tải N/A' : `đang dùng ${capabilities.hardware.cpu.utilization_percent}%`}
                    </div>
                    {capabilities.hardware.cpu.instruction_sets.length > 0 && (
                      <div className="mt-0.5 text-[9.5px] text-[var(--text-muted)]">
                        ISA: {capabilities.hardware.cpu.instruction_sets.join(', ')}
                      </div>
                    )}
                  </div>
                  <div>
                    <span className="text-[var(--text-secondary)]">GPU</span>
                    <div className="font-semibold">
                      {capabilities.hardware.gpu.devices.length > 0
                        ? capabilities.hardware.gpu.devices.map((d) => `${d.name}${d.vendor ? ` (${d.vendor})` : ''}`).join(', ')
                        : gpuInfo?.device_label || 'Không phát hiện GPU phần cứng (CPU fallback)'}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {capabilities.hardware.gpu.devices.length > 0
                        ? capabilities.hardware.gpu.devices.map((d) =>
                            `VRAM: ${d.dedicated_vram_mb != null ? `${d.dedicated_vram_mb} MB` : 'N/A'}${d.available_vram_mb != null ? ` (trống ${d.available_vram_mb} MB)` : ''}${d.shared_memory_mb != null ? ` · Shared ${d.shared_memory_mb} MB` : ''}${d.driver_version ? ` · Driver ${d.driver_version}` : ''}${d.compute_capability ? ` · CC ${d.compute_capability}` : ''}`
                          ).join(' | ')
                        : 'VRAM: N/A (chế độ CPU)'}
                    </div>
                  </div>
                  <div>
                    <span className="text-[var(--text-secondary)]">Bộ nhớ RAM</span>
                    <div className="font-semibold">
                      {Math.round(capabilities.hardware.memory.total_mb)} MB tổng · {Math.round(capabilities.hardware.memory.available_mb)} MB khả dụng
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Áp lực: <b>{capabilities.hardware.memory.pressure}</b> · Ngân sách AI đề xuất: {capabilities.hardware.memory.recommended_ai_budget_mb} MB
                    </div>
                  </div>
                  <div>
                    <span className="text-[var(--text-secondary)]">Backend suy luận &amp; Trạng thái quét</span>
                    <div className="font-semibold">
                      {capabilities.runtime?.gpu?.device_label || `ONNX Runtime ${capabilities.hardware.software.onnxruntime.version || 'N/A'}`}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Providers: {capabilities.hardware.software.onnxruntime.providers.join(', ') || 'Không có'} · Trạng thái: {capabilities.hardware.status} ({capabilities.hardware.scan_duration_ms} ms)
                    </div>
                  </div>
                  <div>
                    <span className="text-[var(--text-secondary)]">Profile năng lực phần cứng</span>
                    <div className="font-semibold">
                      {capabilities.selection.profile} {capabilities.selection.profile_override !== 'AUTO' ? '(Thủ công)' : '(Tự động)'} · Auto Develop: {capabilities.selection.auto_develop_quality_mode.toUpperCase()}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">{capabilities.selection.profile_reason}</div>
                  </div>
                  <div>
                    <span className="text-[var(--text-secondary)]">Kế hoạch tài nguyên thích ứng</span>
                    <div className="font-semibold">
                      Tile {capabilities.selection.adaptive_plan?.tile_size ?? 384}px · Concurrency {capabilities.selection.adaptive_plan?.max_concurrency ?? 1} · {capabilities.selection.adaptive_plan?.precision ?? 'FP32'}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      PyTorch: {capabilities.hardware.software.pytorch.available ? `v${capabilities.hardware.software.pytorch.version}${capabilities.hardware.software.pytorch.cuda_available ? ' (CUDA)' : ' (CPU)'}` : 'Không cài đặt'} · Ước tính {capabilities.selection.adaptive_plan?.estimated_ram_mb ?? '?'} MB RAM
                    </div>
                  </div>
                </div>

                {capabilities.hardware.gpu.limitations.length > 0 && (
                  <div className="border-t border-[var(--border)] py-2 text-[10px] text-[var(--text-secondary)]">
                    <b>Giới hạn phát hiện:</b> {capabilities.hardware.gpu.limitations.join(' ')}
                  </div>
                )}

                <div className="border-t border-[var(--border)] py-3">
                  <div className="mb-2 text-[11px] font-semibold">Cấu hình AI Model hiện tại theo tác vụ</div>
                  {Object.entries(capabilities.selection.recommendations || {}).map(([category, item]) => (
                    <div key={category} className="mb-2 rounded-lg border border-[var(--border)] bg-[var(--panel-elevated)] px-2.5 py-1.5 text-[10px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-secondary)]">{category}</span>
                        <span className="text-right font-semibold text-[var(--text-primary)]">{item.model_name || 'Chưa có model phù hợp'}</span>
                      </div>
                      <div className="mt-0.5 text-[var(--text-muted)]">
                        {item.provider_path || item.message}
                        {item.downgrade_reason ? ` · Lưu ý: ${item.downgrade_reason}` : ''}
                      </div>
                    </div>
                  ))}
                </div>

                {capabilities.selection.registry?.evaluated_candidates && capabilities.selection.registry.evaluated_candidates.length > 0 && (
                  <div className="border-t border-[var(--border)] py-3">
                    <div className="mb-1.5 text-[11px] font-semibold">Đánh giá tương thích mô hình nghiên cứu (chưa khả dụng trên runtime hiện tại)</div>
                    <div className="space-y-1.5">
                      {capabilities.selection.registry.evaluated_candidates.map((cand) => (
                        <div key={cand.id} className="rounded-lg border border-[var(--border)] bg-[var(--input-bg)] px-2.5 py-1.5 text-[10px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)]">{cand.name}</span>
                            <span className="text-[9.5px] text-[var(--text-muted)]">{cand.category_label} · ~{cand.estimated_vram_mb ? `${cand.estimated_vram_mb} MB VRAM` : 'N/A'}</span>
                          </div>
                          <div className="mt-0.5 text-[var(--text-secondary)]">
                            {cand.compatibility?.reasons?.join(' ') || cand.compatibility_limitations.join(' ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {capabilities.last_benchmark && (
                  <div className="border-t border-[var(--border)] py-2.5 text-[10px] space-y-1">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Kết quả Benchmark gần nhất ({capabilities.last_benchmark.mode === 'comprehensive' ? 'Toàn diện' : 'Nhanh'} · {capabilities.last_benchmark.status})
                    </div>
                    {capabilities.last_benchmark.status === 'ok' ? (
                      <>
                        <div className="text-[var(--text-secondary)]">
                          Model: <b>{capabilities.last_benchmark.model_name}</b> ({capabilities.last_benchmark.provider}) · Init {capabilities.last_benchmark.initialization_ms} ms · Warmup {capabilities.last_benchmark.warmup_ms} ms · Median <b>{capabilities.last_benchmark.inference_ms?.median} ms</b> (P95 {capabilities.last_benchmark.inference_ms?.p95} ms)
                        </div>
                        <div className="text-[var(--text-muted)]">
                          {capabilities.last_benchmark.gpu_vs_cpu_speedup ? `GPU nhanh hơn CPU ${capabilities.last_benchmark.gpu_vs_cpu_speedup}× (CPU median ${capabilities.last_benchmark.cpu_comparison?.median_ms} ms) · ` : ''}
                          RSS Δ {capabilities.last_benchmark.process_rss_delta_mb} MB
                          {capabilities.last_benchmark.peak_vram_mb != null ? ` · VRAM ${capabilities.last_benchmark.peak_vram_mb} MB (Δ ${capabilities.last_benchmark.vram_delta_mb ?? 0} MB)` : ''}
                          {' · '}Độ ổn định: {capabilities.last_benchmark.stability}
                        </div>
                      </>
                    ) : (
                      <div className="text-[var(--text-secondary)]">{capabilities.last_benchmark.message || capabilities.last_benchmark.error}</div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] py-3">
              <button disabled={capabilityBusy} onClick={scanHardware} className="rounded-lg border border-[var(--border)] px-3 py-2 text-[10px] font-semibold hover:bg-[var(--surface-hover)] disabled:opacity-50">
                Quét phần cứng
              </button>
              <button disabled={capabilityBusy} onClick={() => runBenchmark('quick')} className="rounded-lg border border-[var(--border)] px-3 py-2 text-[10px] font-semibold hover:bg-[var(--surface-hover)] disabled:opacity-50">
                {capabilityBusy ? 'Đang chạy...' : 'Chạy Benchmark'}
              </button>
              <button disabled={capabilityBusy} onClick={() => runBenchmark('comprehensive')} className="rounded-lg border border-[var(--border)] px-3 py-2 text-[10px] font-semibold hover:bg-[var(--surface-hover)] disabled:opacity-50">
                Benchmark toàn diện
              </button>
              <button disabled={capabilityBusy} onClick={() => reevaluateAI(capabilities?.selection?.profile_override || 'AUTO')} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-50">
                Đánh giá lại cấu hình AI
              </button>
              <button disabled={capabilityBusy} onClick={restoreAutoAI} className="rounded-lg border border-[var(--border)] px-3 py-2 text-[10px] font-semibold hover:bg-[var(--surface-hover)] disabled:opacity-50">
                Khôi phục tự động
              </button>
              <select
                id="settings-ai-profile"
                name="settings-ai-profile"
                aria-label="Profile năng lực AI"
                disabled={capabilityBusy}
                value={capabilities?.selection?.profile_override || 'AUTO'}
                onChange={(e) => reevaluateAI(e.target.value as HardwareProfileMode)}
                className="rounded-lg border border-[var(--border)] bg-[var(--input-bg)] px-2.5 py-2 text-[10px] font-medium"
              >
                <option value="AUTO">Profile: Tự động</option>
                <option value="QUALITY">Profile: QUALITY (Chất lượng tối đa)</option>
                <option value="BALANCED">Profile: BALANCED (Cân bằng)</option>
                <option value="PERFORMANCE">Profile: PERFORMANCE (Ưu tiên tốc độ)</option>
              </select>
            </div>
          </>)}
        </>}
        {section === 'advanced' && <>{group('Engine & chẩn đoán','Chỉ hiển thị thông tin backend có thể truy xuất.',<><div className="grid grid-cols-2 gap-3 py-3 text-[11px]"><div><span className="text-[var(--text-secondary)]">Backend</span><div className="font-semibold">{useAppStore.getState().backendReady?'Đang kết nối':'Chưa kết nối'}</div></div><div><span className="text-[var(--text-secondary)]">GPU</span><div className="font-semibold">{gpuInfo?.device_label || 'Chưa báo'}</div></div><div className="col-span-2"><span className="text-[var(--text-secondary)]">ONNX Providers</span><div className="font-semibold">{gpuInfo?.providers?.join(', ') || 'Chưa có dữ liệu'}</div></div></div><div className="flex gap-2 border-t border-[var(--border)] py-3"><button disabled={testing} onClick={checkBackend} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-50">{testing?'Đang kiểm tra...':'Kiểm tra backend'}</button><button onClick={clearCache} className={`rounded-lg border px-3 py-2 text-[10px] font-semibold ${confirmClear?'border-red-500 bg-red-500 text-white':'border-[var(--border)] hover:bg-[var(--surface-hover)]'}`}>{confirmClear?'Xác nhận xóa cache':'Xóa cache'}</button>{confirmClear&&<button onClick={()=>setConfirmClear(false)} className="text-[10px] text-[var(--text-secondary)]">Hủy</button>}</div></> )}</>}
      </div><footer className="border-t border-[var(--border)] px-5 py-2 text-[10px] text-[var(--text-muted)]">Thiết lập được lưu tự động. Reset preferences không xóa ảnh, chỉnh sửa, LUT cá nhân hoặc model.</footer></main>
    </div>
  </div>;
};

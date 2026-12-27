import { loadPreferencesFromDB, savePreferencesToDB } from '../db/catalogDb';

export type ThemeMode = 'light' | 'dark' | 'system';
export interface AppPreferences {
  schemaVersion: 1;
  theme: ThemeMode;
  uiScale: 90 | 100 | 110 | 120;
  density: 'comfortable' | 'compact';
  reducedMotion: boolean;
  tooltips: boolean;
  rememberWorkspace: boolean;
  showFilmstrip: boolean;
  showHistogram: boolean;
  showFaceBoxes: boolean;
  viewerBackground: 'dark' | 'graphite' | 'medium' | 'light';
  autoFitOnPhotoChange: boolean;
  confirmReset: boolean;
  autoUpdatePreview: boolean;
  exportFormat: 'jpeg' | 'png' | 'tiff';
  jpegQuality: number;
  exportQuality: 'balanced' | 'maximum';
  preserveExif: boolean;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  schemaVersion: 1, theme: 'system', uiScale: 100, density: 'comfortable',
  reducedMotion: false, tooltips: true, rememberWorkspace: true, showFilmstrip: true,
  showHistogram: true, showFaceBoxes: false, viewerBackground: 'graphite',
  autoFitOnPhotoChange: true, confirmReset: true, autoUpdatePreview: true,
  exportFormat: 'jpeg', jpegQuality: 92, exportQuality: 'balanced', preserveExif: true,
};
const KEY = 'app-preferences';
const LOCAL_KEY = 'mgphoto.preferences.v1';

function valid(value: unknown): Partial<AppPreferences> {
  if (!value || typeof value !== 'object') return {};
  const data = value as Record<string, unknown>;
  const allowed: Partial<AppPreferences> = {};
  (Object.keys(DEFAULT_PREFERENCES) as (keyof AppPreferences)[]).forEach((key) => {
    const v = data[key];
    const d = DEFAULT_PREFERENCES[key];
    if (typeof d === typeof v) (allowed as any)[key] = v;
  });
  if (![90, 100, 110, 120].includes(Number(data.uiScale))) delete allowed.uiScale;
  if (!['light', 'dark', 'system'].includes(String(data.theme))) delete allowed.theme;
  if (!['comfortable', 'compact'].includes(String(data.density))) delete allowed.density;
  if (!['dark', 'graphite', 'medium', 'light'].includes(String(data.viewerBackground))) delete allowed.viewerBackground;
  if (!['jpeg', 'png', 'tiff'].includes(String(data.exportFormat))) delete allowed.exportFormat;
  if (!['balanced', 'maximum'].includes(String(data.exportQuality))) delete allowed.exportQuality;
  if (typeof data.jpegQuality === 'number') allowed.jpegQuality = Math.max(1, Math.min(100, Math.round(data.jpegQuality)));
  allowed.schemaVersion = 1;
  return allowed;
}

export function readSynchronousPreferences(): AppPreferences {
  try { return { ...DEFAULT_PREFERENCES, ...valid(JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}')) }; }
  catch { return DEFAULT_PREFERENCES; }
}
export function applyPreferences(p: AppPreferences): void {
  const root = document.documentElement;
  const resolved = p.theme === 'system'
    ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : p.theme;
  root.dataset.theme = resolved;
  root.dataset.themeMode = p.theme;
  const scaleFactor = String(p.uiScale / 100);
  root.style.zoom = scaleFactor;
  root.style.setProperty('--ui-scale', scaleFactor);
  root.dataset.density = p.density;
  root.dataset.motion = p.reducedMotion ? 'reduced' : 'normal';
  root.dataset.viewerBackground = p.viewerBackground;
  root.dataset.tooltips = p.tooltips ? 'enabled' : 'disabled';
  root.style.colorScheme = resolved;
  const tooltipElements = Array.from(document.querySelectorAll<HTMLElement>('[title]'));
  if (p.tooltips) tooltipElements.forEach((el) => { const title = savedTitles.get(el); if (title !== undefined) { el.title = title; savedTitles.delete(el); } });
  else tooltipElements.forEach((el) => { if (el.title) { savedTitles.set(el, el.title); el.title = ''; } });
}

const savedTitles = new WeakMap<Element, string>();
const tooltipObserver = typeof MutationObserver !== 'undefined' ? new MutationObserver((records) => {
  if (document.documentElement.dataset.tooltips !== 'disabled') return;
  for (const record of records) {
    if (record.type === 'attributes' && record.target instanceof HTMLElement && record.attributeName === 'title') {
      const el = record.target;
      if (el.title) { savedTitles.set(el, el.title); el.title = ''; }
    }
    record.addedNodes.forEach((node) => {
      if (!(node instanceof HTMLElement)) return;
      const candidates = [node, ...Array.from(node.querySelectorAll<HTMLElement>('[title]'))];
      candidates.forEach((el) => { if (el.title) { savedTitles.set(el, el.title); el.title = ''; } });
    });
  }
}) : null;
if (typeof document !== 'undefined') tooltipObserver?.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });

let writeChain = Promise.resolve();
export async function loadPreferences(): Promise<AppPreferences> {
  const local = readSynchronousPreferences();
  try {
    const stored = await loadPreferencesFromDB<unknown>(KEY);
    const merged = { ...local, ...valid(stored) };
    applyPreferences(merged);
    localStorage.setItem(LOCAL_KEY, JSON.stringify(merged));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mgphoto-preferences-changed', { detail: merged }));
    return merged;
  } catch { return local; }
}
export function savePreferences(value: AppPreferences): Promise<void> {
  const clean = { ...DEFAULT_PREFERENCES, ...valid(value), schemaVersion: 1 as const };
  applyPreferences(clean);
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(clean)); } catch { /* IndexedDB remains primary persistence */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mgphoto-preferences-changed', { detail: clean }));
  writeChain = writeChain.catch(() => undefined).then(() => savePreferencesToDB(KEY, clean));
  return writeChain;
}
export function resetPreferences(): Promise<void> { return savePreferences(DEFAULT_PREFERENCES); }

export function subscribePreferences(listener: (value: AppPreferences) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<AppPreferences>).detail);
  window.addEventListener('mgphoto-preferences-changed', handler);
  return () => window.removeEventListener('mgphoto-preferences-changed', handler);
}

if (typeof window !== 'undefined' && window.matchMedia) {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener?.('change', () => {
    const p = readSynchronousPreferences();
    if (p.theme === 'system') applyPreferences(p);
  });
}

if (typeof document !== 'undefined') applyPreferences(readSynchronousPreferences());

export const getPreferenceDefaults = () => DEFAULT_PREFERENCES;

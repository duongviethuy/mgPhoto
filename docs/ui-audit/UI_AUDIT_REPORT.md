# mgPhoto — Full UI/UX Audit, Debug & Optimization Report

**Date:** 2026-12-26  
**Scope:** Full desktop UI/UX audit, live browser debugging (`1280×720` → `1920×1080`), Dark Studio Design System unification, ColorGradientSlider integration, Batch Auto Develop API verification, and end-to-end QA.

---

## A. UI Audit

### 1. Screens & Surfaces Audited (Live Browser + Source Code)
1. **Main Workspace Shell** (`src/App.tsx`) — empty state, album-loaded state, drag-and-drop overlay, toast notifications, startup splash screen (`MgPhotoLogo`).
2. **TopBar** (`src/components/TopBar.tsx`) — brand identity, album switcher, Undo/Redo, Compare (Before/After), Crop, Export, Settings.
3. **PresetSidebar** (`src/components/PresetSidebar.tsx`) — folder import, search/filter, built-in & XMP preset list.
4. **ImageViewport** (`src/components/ImageViewport.tsx`) — WebGL2/PixiJS canvas, empty state, crop overlay, bottom status & zoom pills.
5. **Filmstrip** (`src/components/Filmstrip.tsx`) — virtualized horizontal strip, thumbnail states, AI badges, context menu, keyboard hints.
6. **AdjustPanel — Develop Tab** (`src/components/AdjustPanel.tsx`) — `LiveHistogram`, White Balance, Basic Tone, HSL Color Mixer (`Hue / Sat / Lum / All`), Tone Curve, Detail, Beauty.
7. **AdjustPanel — AI Tab** (`src/components/AdjustPanel.tsx`) — `Quick / Balanced / Deep AI` selector, style presets, Deep AI advanced settings, Single & Batch Auto Develop progress/results.
8. **ExportModal** (`src/components/ExportModal.tsx`) — output folder, format/size/quality selects, watermark, rename, batch progress & cancel/retry.
9. **SettingsModal** (`src/components/SettingsModal.tsx`) — hardware status (DirectX 12 GPU / DirectML / CPU), AI Model Manager (<=2 models/category).

### 2. Core Components Inspected
`App.tsx`, `TopBar.tsx`, `PresetSidebar.tsx`, `ImageViewport.tsx`, `Filmstrip.tsx`, `AdjustPanel.tsx`, `ColorGradientSlider.tsx`, `LiveHistogram.tsx`, `ExportModal.tsx`, `SettingsModal.tsx`, `MgPhotoLogo.tsx`, `src/styles/index.css`, `tailwind.config.js`, `index.html`, `src/data/sliderGradients.ts`.

### 3. Issues Identified in Phase 1 Live Audit
| Severity | Area | Finding |
| :--- | :--- | :--- |
| **High** | `TopBar` | At `1280×720`, the album switcher pill overlapped the Undo button by **85px** and 4 center toolbar buttons wrapped onto 2 lines (also wrapped at `1440×900`). |
| **High** | Theme / Brand | Entire UI used Light Theme (`#F7F8FA` / `#FFFFFF`), conflicting with mgPhoto's Dark Theme specification, monochrome brand identity, and color-grading simultaneous-contrast best practices. |
| **Medium** | `AdjustPanel` | Header subtext (`"Lightroom Develop • WebGL2 120 FPS"`) and `"Đặt lại"` button wrapped onto 2 lines; scroll position persisted (`scrollTop: 916`) when switching between Develop and AI tabs. |
| **Medium** | `ImageViewport` | At `1280×720`, bottom status pill wrapped `"2.3 ms GPU"` and keyboard hint onto 2 lines, creating mismatched pill heights vs. the right zoom pill. |
| **Medium** | API / Batch AI | User-reported `Lỗi tối ưu hàng loạt: {"detail":"Not Found"}` traced to a stale Python backend process lacking `/api/ai/auto-develop-batch/start` (verified live `200 OK` against current backend + 404 fallback preserved in `AdjustPanel.tsx`). |
| **Low** | `ExportModal` | `<select>` labels clipped mid-word inside the 3-column grid; modals lacked `Escape`-to-close, backdrop click-to-close, and ARIA dialog attributes. |
| **Low** | `Filmstrip` | Shortcut hint truncated mid-word at `1280×720` and `1440×900`. |
| **Low** | `AdjustPanel` AI Card | Engine summary line truncated `CLIP-IQA+`. |
| **Accessibility** | Forms | **50** `<input>`/`<select>` elements lacked `id`/`name` attributes (browser DevTools accessibility warnings). |

---

## B. Bugs Fixed

1. **TopBar Overlap & Multi-Line Wrapping (`1280×720` – `1440×900`)**
   - *Cause:* Unbounded album switcher width and buttons without `whitespace-nowrap shrink-0` or responsive label hiding.
   - *Files:* `src/components/TopBar.tsx`
   - *Result:* **0px overlap** and **0 wrapped buttons** across all 5 desktop viewports (`1280×720`, `1366×768`, `1440×900`, `1600×900`, `1920×1080`).

2. **ImageViewport Bottom Status Bar Wrapping**
   - *Cause:* Long keyboard shortcut hint shared a flex container with the GPU latency badge without `whitespace-nowrap` or breakpoint gating.
   - *Files:* `src/components/ImageViewport.tsx`
   - *Result:* Uniform `28px / 28px` pill heights across all viewports; long hint cleanly shown at `2xl`.

3. **AdjustPanel Header Wrapping & Tab Scroll Persistence**
   - *Cause:* Verbose subtitle string without `whitespace-nowrap`, and tab switching did not reset the scrollable container's `scrollTop`.
   - *Files:* `src/components/AdjustPanel.tsx`
   - *Result:* Single-line header (`16px / 20px`) across all viewports; switching between Develop and AI resets `scrollTop` from `916` to `0`.

4. **AI Result Card Engine Line Truncation**
   - *Cause:* Inline badge layout truncated long multi-model provider strings (`CLIP-IQA+`).
   - *Files:* `src/components/AdjustPanel.tsx`
   - *Result:* Full Engine line (`Engine: MUSIQ (CPU) + CLIP-IQA+ (CPU) + BiSeNet Skin (GPU) + Zero-DCE++ (CPU)`) displays with zero clipping.

5. **ExportModal `<select>` Text Clipping & Modal Keyboard UX**
   - *Cause:* Verbose option labels in a narrow 3-column grid; no `keydown` Escape listener or backdrop click handler.
   - *Files:* `src/components/ExportModal.tsx`, `src/components/SettingsModal.tsx`
   - *Result:* Zero mid-word clipping on format/size/quality dropdowns; both modals close via `Escape` and backdrop click with `role="dialog" aria-modal="true"`.

6. **Filmstrip Shortcut Hint Mid-Word Truncation**
   - *Cause:* Full keyboard hint rendered at `1280×720` and `1440×900` with insufficient horizontal space.
   - *Files:* `src/components/Filmstrip.tsx`
   - *Result:* Cleanly hidden below `2xl` and displayed untruncated (`338px / 338px`) at `1600×900` and `1920×1080`.

7. **50 Missing Form `id`/`name` Accessibility Warnings**
   - *Cause:* Sliders, numeric inputs, and selects were rendered without unique `id`/`name` attributes.
   - *Files:* `src/components/ColorGradientSlider.tsx`, `src/components/AdjustPanel.tsx`, `src/components/PresetSidebar.tsx`, `src/components/ExportModal.tsx`
   - *Result:* Reduced from **50 warnings to 0**.

8. **Batch Auto Develop `404 {"detail":"Not Found"}` Verification**
   - *Cause:* Stale Python backend daemon running from before `/api/ai/auto-develop-batch/start` was registered.
   - *Verification:* Live browser QA triggered `POST http://127.0.0.1:18765/api/ai/auto-develop-batch/start` → **HTTP `200`**, polled `GET /api/ai/auto-develop-batch/{job_id}` → **HTTP `200`**, and updated all 3 album photos cleanly.

---

## C. UX Improvements

- **Neutral Dark Studio Grading Environment:** Replaced bright white `#F7F8FA`/`#FFFFFF` chrome with `#0D1117` / `#12161D` / `#161B22` surfaces so photographers judge exposure and color without simultaneous-contrast bias.
- **Lightroom-Style `ColorGradientSlider` on Dark Surfaces:** White Balance (`Temp`, `Tint`), Basic Tone (`Exposure`–`Blacks`), and 8-channel HSL Color Mixer (`Hue`, `Sat`, `Lum`, `All`) render crisp CSS `linear-gradient` tracks visible even at `0`, with bright `#F8FAFC` thumbs, modified-value indicators, keyboard arrow support, and synchronized direct numeric entry.
- **Dark `LiveHistogram`:** Re-themed to `#0D1117` with luminous RGB & luminance curves for immediate highlight/shadow clipping inspection.
- **Predictable Modal & Tab Navigation:** `Escape` and backdrop-click dismissal on `ExportModal` and `SettingsModal`, plus automatic scroll-to-top when switching between Develop and AI tabs.
- **Targeted Zustand Selectors:** Narrowed store subscriptions in `TopBar` and `PresetSidebar` to eliminate unnecessary re-renders during 120 FPS slider drags.

---

## D. Design System

### Unified Dark Studio Tokens (`src/styles/index.css` & `tailwind.config.js`)
- `--bg-app`: `#0D1117` (root application shell)
- `--bg-canvas`: `#12161D` (neutral photo editing viewport surround)
- `--bg-surface`: `#161B22` (sidebars, modals, filmstrip)
- `--bg-elevated`: `#1E2530` (inputs, cards, hover controls)
- `--border-subtle`: `#262E3D` / `--border-strong`: `#364154`
- `--text-primary`: `#F3F4F6`, `--text-secondary`: `#9CA3AF`, `--text-muted`: `#6B7280`
- `--accent`: `#3B82F6` (focus rings, active states, modified slider values)

### Standardized Reusable Controls
- `ColorGradientSlider` (`src/components/ColorGradientSlider.tsx`) backed by centralized gradient configs (`src/data/sliderGradients.ts`)
- Unified `.studio-slider` and `.color-gradient-range` focus/hover/active styles
- Consistent dark scrollbars, monochrome `MgPhotoLogo`, dark modals with `role="dialog" aria-modal="true"`

---

## E. Extensions

Configured workspace-scoped recommendations in `.vscode/extensions.json` (zero global machine modifications, zero production dependencies added):
- `dbaeumer.vscode-eslint` — TypeScript/React linting
- `esbenp.prettier-vscode` — consistent code formatting
- `bradlc.vscode-tailwindcss` — Tailwind CSS token & utility IntelliSense
- `ms-python.python` & `ms-python.vscode-pylance` — FastAPI / AI backend type checking and debugging

---

## F. Testing & Verification Results

| Check | Command / Tool | Result |
| :--- | :--- | :--- |
| **TypeScript Typecheck** | `.\node_modules\.bin\tsc.cmd --noEmit` | **PASS** (0 errors) |
| **Electron TypeScript Build** | `.\node_modules\.bin\tsc.cmd -p tsconfig.electron.json` | **PASS** (0 errors) |
| **Vite Production Build** | `.\node_modules\.bin\vite.cmd build` | **PASS** (`✓ built in 18.87s`) |
| **Backend Test Suite** | `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -v` | **PASS** (**27/27 passed** in 49.32s) |
| **Live Browser QA (5 Viewports)** | Chrome DevTools (`1280×720`, `1366×768`, `1440×900`, `1600×900`, `1920×1080`) | **PASS** (0 console errors, 0 failed requests, 0 overlaps, 0 wraps) |
| **Live Interactive Workflows** | Album scan, Basic & HSL sliders + numeric sync, Tab scroll reset, Batch Auto Develop (`200 OK`), ExportModal & SettingsModal Escape close | **PASS** |

---

## G. Remaining Issues & Future Notes

1. **1 Minor DevTools Accessibility Notice:** After opening modals, DevTools reports 1 informational `No label associated with a form field` notice (down from 50 missing `id`/`name` warnings). Can be resolved by pairing the remaining unlabeled search/folder `<input>` with an explicit `<label htmlFor>` or `aria-label`.
2. **Vite Bundle Chunk Size Warning:** `dist/assets/index-*.js` is `1,381 kB` (gzip `421 kB`) due to bundled PixiJS/UI modules; can be split further with `rollupOptions.output.manualChunks` in a future optimization pass without affecting runtime behavior.
3. **ESLint Config:** The repository does not currently include an `eslint.config.*` / `.eslintrc.*` file; adding one alongside `.vscode/extensions.json` will enable automated CLI linting in CI.

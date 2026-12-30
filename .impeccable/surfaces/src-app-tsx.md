---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/components/TopBar.tsx","src/components/PresetSidebar.tsx","src/components/ImageViewport.tsx","src/components/AdjustPanel.tsx","src/components/Filmstrip.tsx","src/components/ExportModal.tsx","src/components/SettingsModal.tsx"]
---

# Surface Brief: mgPhoto Desktop Editing Workspace

- **Scope:** Full application UI redesign (`src/App.tsx`, `src/styles/index.css`, `src/components/TopBar.tsx`, `src/components/PresetSidebar.tsx`, `src/components/ImageViewport.tsx` + `viewport/*`, `src/components/Filmstrip.tsx`, `src/components/AdjustPanel.tsx` + `adjust/*`, `src/components/MaskPanel.tsx`, `src/components/ExportModal.tsx` + `export/*`, `src/components/SettingsModal.tsx`).
- **Mode:** Operate
- **Audience & Job:** Ordinary Vietnamese users and beginners who have never used Lightroom, opening an album of photos to pick a preset or run 1-click Auto Develop, make quick light/color tweaks, and export safely without overwriting originals.
- **Constraints:** Preserve 100% of working features (RAW 16-bit, XMP, 3D LUT, Local Masks, Local AI, 8/16-bit ICC Export, keyboard shortcuts), natural Vietnamese copy, zero purple/violet/fuchsia/indigo UI accents (preserving HSL Purple/Magenta photographic channels), full Dark + Light theme parity, and modular file line budgets tested in `backend/tests/`.

## Direction contract

- **THESIS:** Replace the cramped, developer-tool dark UI with an airy midnight-enamel wayfinding workspace ("Lộ Trình Chỉnh Ảnh") that turns photo editing into a clear 4-step journey from opening photos to exporting while reserving true neutral surround around the photograph.
- **OWN-WORLD:** Deep midnight-enamel outer navigation shell (`#0b1220` / `#0f1829` dark, `#eef2f8` / `#ffffff` light) paired with porcelain-white hairline seams (`#243454` / `#cfd9e8`), tinted slate secondary text (`#9db0cc`), strictly neutral photo mat (`#14161a` / `#e4e7ec`), and disciplined transit-line signal inks (Cobalt `#2563eb` active, Teal `#06b6d4` AI/masks/proof, Emerald `#10b981` completed/ready, Amber `#f59e0b` RAW/caution, Crimson `#ef4444` isolated destructive/error).
- **STORY:** A first-time user opens mgPhoto, immediately understands the 4-station editing route across the top bar (`1. Mở ảnh → 2. Bộ màu & AI → 3. Tinh chỉnh → 4. Xuất ảnh`), sees their photo framed generously at center with collapsible side panels, applies a preset or AI balance in one click, refines light/color/masks calmly, and exports safely with visual confirmation.
- **FIRST VIEWPORT:** A 56px midnight-enamel TopBar with brand mark left, interactive 4-station route pill centered, and Before/After + primary Cobalt Export right; collapsible 244px PresetSidebar left; wide neutral-gray ImageViewport (>68% width, expandable to >80% when left rail collapses) with crisp pill status/zoom bar and numbered 104px Filmstrip below; airy 324px AdjustPanel right with clean underline-accented 4-tab bar and flat hairline-divided sections.
- **FORM:** Wayfinding Cartography & Midnight Transit Diagram (`wayfinding-cartography-signage-midnight-transit-diagram`, competitive challenger chosen by user; `seed:0c58a442b22fe2ad`), governed by Operate mode rules (type, palette, density, and the 4-station route signature move over familiar desktop photo-editor ergonomics).
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

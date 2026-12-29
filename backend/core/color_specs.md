# mgPhoto Canonical Color Pipeline Specification (v2.0)

## 1. Audit of Previous Color Pipeline (v1.x Findings)

| Stage | Previous Frontend (`webglColorEngine.ts`) | Previous Backend (`color_engine.py`) | Identified Defects |
| :--- | :--- | :--- | :--- |
| **Input Color Management** | Browser `<img>` decoding into `RGBA8` texture without profile awareness or soft-proofing. | `pil_img.convert("RGB")` ignored embedded ICC profiles (Adobe RGB / Display P3 treated as raw sRGB numbers). | Severe desaturation & hue shifts on Adobe RGB / Display P3 / custom ICC inputs. |
| **RAW Development** | N/A (served via `/api/image/original`). | `rawpy` forced `ColorSpace.sRGB`, default BT.709 gamma `(2.222, 4.5)`, `HighlightMode.Clip`. | Wide-gamut colors clipped early; BT.709 gamma mismatched sRGB EOTF; unrecovered specular highlights. |
| **White Balance** | `colorjs.io` OKLab neutral shift multiplied directly on **gamma-encoded sRGB** and clamped `[0, 1]` before Exposure. | Linear gain formula `[1+0.26t+0.10g, 1-0.16g, 1-0.26t+0.10g]` on **gamma-encoded sRGB**, clamped `[0, 1]`. | Different formulas in GPU vs CPU; gamma-space gain distortion; pre-exposure clamp prevented highlight recovery. |
| **Exposure & Basic Tone** | 256×1 `RGBA8` LUT; `delta` computed on pre-exposure index but sampled at post-exposure luma; additive `c + toneDelta`. | 4096-entry `float32` LUT + spatially blurred `GaussianBlur` base luma; additive `out + delta`. | 8-bit LUT quantization in WebGL2; GPU/CPU mismatch; additive gamma offset washed out lifted shadows & oversaturated darkened highlights. |
| **Presence & Saturation** | Fixed `1.0` and `2.5` texel offsets on unedited `orig`; RGB luma `mix(vec3(l), c, ...)`. | Resolution-scaled `GaussianBlur` on post-tone `out`; `percentile(..., 98)` airlight; RGB luma `mix`. | Zooming changed Clarity/Texture radius in GPU; RGB luma saturation shifted perceptual lightness & hue. |
| **Tone Curve** | 256×1 `RGBA8` LUT; UI lacked interactive Point/RGB channel curve editing & presets. | 4096-entry `scipy` PCHIP `float32` LUT. | 8-bit LUT quantization banding in WebGL2; no Point Curve UI or presets. |
| **Color Mixer & Point Color** | 360×1 `RGBA8` LUT using naive HSV (`V = max(R,G,B)`). No Point Color. | 720-bin `float32` LUT using OpenCV HSV. No Point Color. | HSV `V=max` caused hue/chroma artifacts on skin tones when shifting Luminance; Point Color absent. |
| **Color Grading** | 256×1 `RGBA8` LUTs using Culori OKLCH (`L=0.72`); `cg_blending` ignored. | 1024-bin `float32` LUT using pure HSV (`S=1, V=1`) tint (`13x` luminance swing across hues!); `cg_blending` ignored. | Major visual mismatch between live WebGL2 preview and Python export. |
| **Local Masks** | Simplified RGB WB gains, gamma-space `mc * exp2(ev)` (`~4.6x` linear error at +1 EV!), HSV hue shift. | Matched simplified gamma-space math, inconsistent with global adjustments. | Local exposure/WB/tone behaved completely differently from global sliders. |
| **3D `.cube` LUT & Export ICC** | Hardware `sampler3D` in WebGL2 only. | **Missing** from backend preview/export; 16-bit TIFF dropped EXIF & ICC; output profiles unsupported. | Exported photos lost active 3D LUTs and lacked output ICC transforms (`Adobe RGB`, `Display P3`, `Custom ICC`). |

---

## 2. Canonical Color Representations

Every function in the v2.0 pipeline explicitly documents its expected representation:

1. **Scene-Linear Working Space (`Linear Rec.2020 D65`, `float32`)**:
   - Primaries: ITU-R BT.2020 (all real spectral primaries, wide gamut encompassing sRGB, Display P3, and ~99% of Adobe RGB 1998, D65 white point `(x=0.3127, y=0.3290)`).
   - Transfer function: Linear light (`1.0` = diffuse white, unbounded `[0.0, +∞)` prior to display/output gamut mapping).
2. **Linear sRGB (`Linear ITU-R BT.709 / sRGB D65`, `float32`)**:
   - Connected to `Linear Rec.2020 D65` via exact invertible 3×3 CIE XYZ D65 matrix (`M_LIN_SRGB_TO_REC2020` / `M_LIN_REC2020_TO_SRGB`).
   - Notice that any sRGB-encoded pixel transformed via `srgb_eotf -> M_LIN_SRGB_TO_REC2020` lands at the exact same `Linear Rec.2020` coordinates as a LittleCMS input transform from an sRGB file.
3. **Perceptual Chromaticity Space (`OKLab` / `OKLCH`, Björn Ottosson D65)**:
   - Computed directly from linear D65 RGB via exact 3×3 cone-response matrix `M1`, cube-root nonlinearity `cbrt`, and `M2`.
   - Used for perceptual Vibrance, Saturation, 8-Channel Color Mixer, Point Color 3D selectivity, 3-Way Color Grading, and constant-hue chroma gamut mapping.
4. **Encoded Output / Display Spaces**:
   - `sRGB IEC61966-2.1` (piecewise sRGB OETF, D65)
   - `Adobe RGB (1998)` (pure power `1 / (563/256) = 1 / 2.19921875` OETF, D65)
   - `Display P3` (piecewise sRGB OETF with DCI-P3 primaries and D65 white point)
   - `ProPhoto RGB (ROMM RGB)` (piecewise gamma `1.8` with slope `16` toe, D50 PCS adapted via Bradford from D65)
   - `Custom ICC` (arbitrary output ICC profile transformed via LittleCMS 2.19 `ImageCms`).

---

## 3. Canonical 12-Stage Pipeline Order & Mathematics

Both **WebGL2 (`src/engine/webglColorEngine.ts` + `src/engine/colorSpec.ts`)** and **Python (`backend/core/color_engine.py` + `backend/core/local_masks.py`)** execute the exact same specification:

1. **Stage 1–2 (Metadata & Source Profile Identification)**:
   - Extract dimensions, EXIF orientation, camera Make/Model, RAW WB multipliers, and embedded ICC profile.
   - Distinguish `is_tagged=True` (embedded ICC present) vs `is_tagged=False` (untagged, using explicit `assumed_input_profile`, default `srgb`).
2. **Stage 3–5 (RAW Development / Input Transform → Linear Working Space)**:
   - Standard images: convert from embedded (or assumed) ICC profile into unbounded `Linear Rec.2020 D65` (`float32`).
   - RAW images: 16-bit demosaic (`AHD`/`AMAZE` in maximum quality) with selected RAW WB (`as_shot`, `auto`, `daylight`, `custom`), `HighlightMode.Blend` highlight preservation, exact sRGB TRC `(2.4, 12.92)` in wide-gamut `ColorSpace.Rec2020`, inverted in float32 directly to `Linear Rec.2020 D65`.
3. **Stage 6 (Camera Profile & Bradford LMS Chromatic Adaptation White Balance)**:
   - Apply selected Camera Profile 3×3 linear primary matrix (`camera_standard`, `camera_neutral`, `camera_faithful`, `camera_vivid`, `camera_portrait`, `camera_landscape`).
   - Apply 3×3 **Bradford LMS Chromatic Adaptation Matrix** for `temp (-100..+100)` (mired shift along CIE Daylight/Planckian locus) and `tint (-100..+100)` (CIE 1960 `Δv` green-magenta shift), normalized to preserve D65 neutral luminance `Y = 1.0`. **No `[0, 1]` clamp** is applied here so super-white headroom remains recoverable.
4. **Stage 7 (Linear-Light Exposure, Highlight Roll-Off, & Ratio-Preserving Basic Tone)**:
   - Multiply linear RGB by `2^exposure`.
   - Apply smooth filmic highlight shoulder compression on linear luminance `Y > 0.82` (recovering up to `+4 EV` of headroom smoothly toward `1.0` while preserving hue).
   - Map perceptual luma `L = srgb_oetf(Y)` through smooth C² tonal basis functions for `Highlights`, `Shadows`, `Whites`, `Blacks`, and `Contrast` (pivoted around 18% middle gray `Y = 0.18`, `L ≈ 0.4613`).
   - Convert `L_new -> Y_new = srgb_eotf(L_new)` and scale linear RGB by ratio `Y_new / max(Y, 1e-5)` with controlled chroma stabilization.
5. **Stage 8 (Resolution-Normalized Presence & OKLab Vibrance / Saturation)**:
   - `Dehaze`, `Clarity`, and `Texture` operate on luminance detail using resolution-normalized radii (`scale = max(W, H) / 1400`) so preview Fit, 100% zoom, and full-res export match.
   - `Vibrance` (with skin-tone hue protection around OKLab `30°..75°`) and `Saturation` scale OKLab `(a, b)` chroma at constant perceptual lightness `L` and constant perceptual hue `h`.
6. **Stage 9 (Camera Calibration & Monotone PCHIP Tone Curves)**:
   - Apply 3×3 primary calibration matrix + shadow tint in linear/working space.
   - Apply fused 1024/4096-entry float Tone Curve (`Parametric` + `RGB Composite` + `R`, `G`, `B` point curves) using Fritsch-Carlson monotone PCHIP interpolation (`RGBA16F` float LUT in WebGL2).
7. **Stage 10 (8-Channel Perceptual Color Mixer + 3D Point Color)**:
   - 8-Channel HSL (`Red`, `Orange`, `Yellow`, `Green`, `Aqua`, `Blue`, `Purple`, `Magenta`) shifts perceptual hue, chroma, and lightness smoothly via 720-bin float LUT (`RGBA16F` in WebGL2).
   - Point Color (up to 8 sampled swatches) applies smooth 3D `(ΔHue, ΔSat, ΔLum)` selectivity weights with zero CPU roundtrip.
8. **Stage 11 (3-Way + Global OKLCH Color Grading & Gamut Mapping)**:
   - Evaluate Shadows, Midtones, Highlights, and Global tint vectors in **OKLab `(a, b)`** and lightness offsets `ΔL`, controlled by `split_balance (-100..+100)` and `cg_blending (0..100)`.
   - Apply constant-hue OKLab chroma compression gamut mapping to bring out-of-gamut colors cleanly inside the target gamut without hue skew.
9. **Stage 12 (Local Masks, 3D `.cube` LUT, Vignette/B&W, Soft Proofing & Output ICC Transform)**:
   - Local masks execute sequentially using the exact same linear-light WB, linear `2^EV` exposure, luminance-ratio tone, and OKLab color adjustments.
   - Custom 3D `.cube` LUTs apply via trilinear interpolation in both WebGL2 (`sampler3D`) and Python (`apply_3d_lut_trilinear`).
   - Vignette and perceptual luminance B&W conversion apply cleanly.
   - Final pixels transform from `Linear Rec.2020 D65` to the active **Soft Proof / Output ICC Profile** (`sRGB`, `Adobe RGB 1998`, `Display P3`, `ProPhoto RGB`, or `Custom ICC`) and encode to 8-bit or 16-bit with embedded ICC & EXIF.

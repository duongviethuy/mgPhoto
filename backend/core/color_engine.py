"""Ultra-fast LUT-accelerated Lightroom / Camera Raw (.xmp) float32 color grading engine (~40-70ms per 1400px frame)."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
from scipy.interpolate import PchipInterpolator

from .xmp_parser import HSL_CHANNELS, XMPPreset


@dataclass
class QuickAdjustments:
    preset_amount: float = 100.0  # 0..100
    exposure: float = 0.0  # -3.0..+3.0 EV
    contrast: float = 0.0  # -100..+100
    highlights: float = 0.0  # -100..+100
    shadows: float = 0.0  # -100..+100
    temp: float = 0.0  # -100..+100
    tint: float = 0.0  # -100..+100
    vibrance: float = 0.0  # -100..+100
    rotate_deg: float = 0.0
    crop_x: float = 0.0
    crop_y: float = 0.0
    crop_w: float = 1.0
    crop_h: float = 1.0


_HSL_CENTERS: Dict[str, Tuple[float, float]] = {
    "Red": (0.0, 30.0),
    "Orange": (30.0, 28.0),
    "Yellow": (60.0, 30.0),
    "Green": (120.0, 48.0),
    "Aqua": (180.0, 35.0),
    "Blue": (235.0, 42.0),
    "Purple": (275.0, 32.0),
    "Magenta": (315.0, 38.0),
}

# Cache compiled per-preset LUTs (tone curves, HSL table, split-toning table, calibration matrix)
_COMPILED_PRESET_LUTS: Dict[str, Dict] = {}


def _srgb_to_linear_1d(x: np.ndarray) -> np.ndarray:
    return np.where(x <= 0.04045, x / 12.92, np.power(np.clip((x + 0.055) / 1.055, 0.0, 10.0), 2.4))


def _linear_to_srgb_1d(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1.0 / 2.4) - 0.055)


def _luminance(rgb: np.ndarray) -> np.ndarray:
    # cv2.transform / dot on contiguous float32
    return (
        np.float32(0.2126) * rgb[..., 0]
        + np.float32(0.7152) * rgb[..., 1]
        + np.float32(0.0722) * rgb[..., 2]
    )


def _apply_white_balance(img: np.ndarray, temp: float, tint: float) -> np.ndarray:
    if abs(temp) < 1e-4 and abs(tint) < 1e-4:
        return img
    t = float(np.clip(temp, -100.0, 100.0)) / 100.0
    g = float(np.clip(tint, -100.0, 100.0)) / 100.0

    gains = np.array(
        [1.0 + t * 0.26 + g * 0.10, 1.0 - g * 0.16, 1.0 - t * 0.26 + g * 0.10],
        dtype=np.float32,
    )
    gains = np.clip(gains, 0.4, 2.2)
    return np.clip(img * gains, 0.0, 1.0)


def _apply_auto_tone(img: np.ndarray) -> np.ndarray:
    """Fast subsampled histogram AutoTone (< 2ms instead of 75ms!)."""
    sub = img[::6, ::6]
    lum_sub = _luminance(sub)
    p2, p50, p98 = np.percentile(lum_sub, [2.0, 50.0, 98.0])

    gain = 1.0
    if 0.02 < p50 < 0.92:
        ev_shift = float(np.clip(math.log2(0.48 / max(float(p50), 0.05)) * 0.35, -0.55, 0.75))
        gain = 2.0 ** ev_shift

    lo = max(0.0, min(0.08, float(p2) * gain * 0.6))
    hi = min(1.0, max(0.92, float(p98) * gain + 0.03))
    if hi - lo > 0.25:
        scale = np.float32(gain / (hi - lo))
        offset = np.float32(-lo / (hi - lo))
        return np.clip(img * scale + offset, 0.0, 1.0)
    if abs(gain - 1.0) > 1e-3:
        return np.clip(img * np.float32(gain), 0.0, 1.0)
    return img


def _apply_exposure_and_tone(
    img: np.ndarray,
    exposure: float,
    contrast: float,
    highlights: float,
    shadows: float,
    whites: float,
    blacks: float,
) -> np.ndarray:
    out = img
    if abs(exposure) > 1e-4 or abs(contrast) > 1e-3:
        grid = np.linspace(0.0, 1.0, 4096, dtype=np.float32)
        if abs(exposure) > 1e-4:
            lin = _srgb_to_linear_1d(grid) * np.float32(2.0 ** float(exposure))
            lin = np.where(lin > 0.85, 0.85 + 0.15 * np.tanh((lin - 0.85) / 0.35), lin)
            grid = _linear_to_srgb_1d(lin).astype(np.float32)
        if abs(contrast) > 1e-3:
            c = contrast / 100.0
            factor = np.float32(1.0 + c * 0.55 if c >= 0 else 1.0 + c * 0.45)
            grid = np.clip((grid - np.float32(0.5)) * factor + np.float32(0.5), 0.0, 1.0)
        idx = (out * np.float32(4095.0)).astype(np.int32)
        np.clip(idx, 0, 4095, out=idx)
        out = grid[idx]

    if abs(highlights) > 1e-3 or abs(shadows) > 1e-3 or abs(whites) > 1e-3 or abs(blacks) > 1e-3:
        lum = _luminance(out)
        base_lum = cv2.GaussianBlur(lum, (0, 0), sigmaX=max(3.0, min(out.shape[:2]) * 0.015))

        # Use a 1024-entry 1D LUT on base_lum for Highlights/Shadows/Whites/Blacks (eliminates per-pixel pow/sqrt!)
        g = np.linspace(0.0, 1.0, 1024, dtype=np.float32)
        d_lut = np.zeros(1024, dtype=np.float32)
        if abs(highlights) > 1e-3:
            d_lut += np.float32((highlights / 100.0) * 0.30) * (np.clip((g - 0.5) * 2.0, 0.0, 1.0) ** 1.5)
        if abs(shadows) > 1e-3:
            d_lut += np.float32((shadows / 100.0) * 0.32) * (np.clip((0.5 - g) * 2.0, 0.0, 1.0) ** 1.5)
        if abs(whites) > 1e-3:
            d_lut += np.float32((whites / 100.0) * 0.22) * (np.clip((g - 0.72) / 0.28, 0.0, 1.0) ** 1.6)
        if abs(blacks) > 1e-3:
            d_lut += np.float32((blacks / 100.0) * 0.22) * (np.clip((0.28 - g) / 0.28, 0.0, 1.0) ** 1.6)

        b_idx = np.clip((base_lum * np.float32(1023.0)).astype(np.int32), 0, 1023)
        delta = d_lut[b_idx]
        out = np.clip(out + delta[..., None], 0.0, 1.0)

    return out


def _apply_presence(
    img: np.ndarray,
    texture: float,
    clarity: float,
    dehaze: float,
    vibrance: float,
    saturation: float,
) -> np.ndarray:
    out = img

    if abs(dehaze) > 1e-3:
        d = float(dehaze) / 100.0
        dark = np.min(out, axis=2)
        dark_blur = cv2.GaussianBlur(dark, (0, 0), sigmaX=max(5.0, min(out.shape[:2]) * 0.02))
        # Subsample for percentile (< 0.3ms instead of 190ms!)
        airlight = float(np.percentile(dark_blur[::8, ::8], 98))
        if d > 0:
            inv_t = np.float32(1.0) / np.clip(
                np.float32(1.0) - np.float32(d * 0.55 / max(airlight, 0.2)) * dark_blur,
                0.35,
                1.0,
            )
            out = np.clip((out - np.float32(airlight * d * 0.18)) * inv_t[..., None], 0.0, 1.0)
        else:
            out = np.clip(out * np.float32(1.0 + d * 0.2) - np.float32(d * 0.15), 0.0, 1.0)

    if abs(clarity) > 1e-3:
        lum = _luminance(out)
        # Downsample blur 2x for huge speed boost on midtone clarity
        h, w = lum.shape
        small = cv2.resize(lum, (max(1, w // 2), max(1, h // 2)), interpolation=cv2.INTER_AREA)
        sigma = max(2.0, min(h, w) * 0.009)
        low_small = cv2.GaussianBlur(small, (0, 0), sigmaX=sigma)
        low = cv2.resize(low_small, (w, h), interpolation=cv2.INTER_LINEAR)
        mid_mask = np.float32(4.0 * (clarity / 100.0) * 0.65) * lum * (np.float32(1.0) - lum)
        detail = (lum - low) * mid_mask
        out = np.clip(out + detail[..., None], 0.0, 1.0)

    if abs(texture) > 1e-3:
        lum = _luminance(out)
        low = cv2.GaussianBlur(lum, (0, 0), sigmaX=2.0)
        detail = (lum - low) * np.float32((texture / 100.0) * 0.45)
        out = np.clip(out + detail[..., None], 0.0, 1.0)

    if abs(vibrance) > 1e-3 or abs(saturation) > 1e-3:
        lum = _luminance(out)[..., None]
        if abs(vibrance) > 1e-3:
            mx = np.max(out, axis=2, keepdims=True)
            mn = np.min(out, axis=2, keepdims=True)
            sat_est = (mx - mn) / np.maximum(mx, np.float32(1e-5))
            v = np.float32((vibrance / 100.0) * 0.65)
            weight = (np.float32(1.0) - sat_est) * (np.float32(1.0) - np.float32(0.35) * sat_est)
            out = np.clip(lum + (out - lum) * (np.float32(1.0) + v * weight), 0.0, 1.0)

        if abs(saturation) > 1e-3:
            s = np.float32(1.0 + saturation / 100.0)
            out = np.clip(lum + (out - lum) * s, 0.0, 1.0)

    return out


def _build_curve_lut(points: List[Tuple[float, float]], size: int = 4096) -> Optional[np.ndarray]:
    if not points or len(points) < 2:
        return None
    pts = sorted(points, key=lambda p: p[0])
    dedup_x: List[float] = []
    dedup_y: List[float] = []
    for x, y in pts:
        nx = float(np.clip(x / 255.0, 0.0, 1.0))
        ny = float(np.clip(y / 255.0, 0.0, 1.0))
        if not dedup_x or nx > dedup_x[-1] + 1e-6:
            dedup_x.append(nx)
            dedup_y.append(ny)
        else:
            dedup_y[-1] = ny
    if len(dedup_x) < 2:
        return None
    if dedup_x[0] > 0.0:
        dedup_x.insert(0, 0.0)
        dedup_y.insert(0, dedup_y[0])
    if dedup_x[-1] < 1.0:
        dedup_x.append(1.0)
        dedup_y.append(dedup_y[-1])

    interp = PchipInterpolator(dedup_x, dedup_y)
    grid = np.linspace(0.0, 1.0, size, dtype=np.float32)
    return np.clip(interp(grid), 0.0, 1.0).astype(np.float32)


def _hue_to_rgb_tint(hue_deg: float) -> np.ndarray:
    h = (hue_deg % 360.0) / 60.0
    x = 1.0 - abs(h % 2.0 - 1.0)
    if 0 <= h < 1:
        rgb = (1.0, x, 0.0)
    elif 1 <= h < 2:
        rgb = (x, 1.0, 0.0)
    elif 2 <= h < 3:
        rgb = (0.0, 1.0, x)
    elif 3 <= h < 4:
        rgb = (0.0, x, 1.0)
    elif 4 <= h < 5:
        rgb = (x, 0.0, 1.0)
    else:
        rgb = (1.0, 0.0, x)
    return np.array(rgb, dtype=np.float32)


def _compile_preset_luts(preset: XMPPreset) -> Dict:
    """Compile & cache combined 3-channel ToneCurve LUT, HSL table, SplitToning LUT, and Calibration matrix!"""
    if preset.id in _COMPILED_PRESET_LUTS:
        return _COMPILED_PRESET_LUTS[preset.id]

    compiled: Dict = {}

    # 1. Combined 3x4096 Tone Curve LUT (Parametric + Master RGB + Per-channel R/G/B fused into ONE lookup!)
    size = 4096
    grid = np.linspace(0.0, 1.0, size, dtype=np.float32)
    base_1d = grid.copy()

    ps, pd, pl, ph = (
        preset.parametric_shadows,
        preset.parametric_darks,
        preset.parametric_lights,
        preset.parametric_highlights,
    )
    has_curve = False
    if any(abs(v) > 1e-3 for v in (ps, pd, pl, ph)):
        has_curve = True
        s1 = preset.parametric_shadow_split / 100.0
        s2 = preset.parametric_midtone_split / 100.0
        s3 = preset.parametric_highlight_split / 100.0
        w_sh = np.exp(-0.5 * ((grid - s1 * 0.5) / max(s1 * 0.55, 0.08)) ** 2)
        w_dk = np.exp(-0.5 * ((grid - (s1 + s2) * 0.5) / max((s2 - s1) * 0.6, 0.08)) ** 2)
        w_lt = np.exp(-0.5 * ((grid - (s2 + s3) * 0.5) / max((s3 - s2) * 0.6, 0.08)) ** 2)
        w_hi = np.exp(-0.5 * ((grid - (s3 + 1.0) * 0.5) / max((1.0 - s3) * 0.55, 0.08)) ** 2)
        pin = np.sin(np.pi * grid)
        delta = ((ps / 100.0) * w_sh + (pd / 100.0) * w_dk + (pl / 100.0) * w_lt + (ph / 100.0) * w_hi) * 0.16 * pin
        base_1d = np.clip(base_1d + delta, 0.0, 1.0).astype(np.float32)

    lut_rgb = _build_curve_lut(preset.tone_curve_rgb, size)
    if lut_rgb is not None:
        has_curve = True
        idx = np.clip((base_1d * (size - 1)).astype(np.int32), 0, size - 1)
        base_1d = lut_rgb[idx]

    ch_luts = []
    for pts in (preset.tone_curve_red, preset.tone_curve_green, preset.tone_curve_blue):
        lc = _build_curve_lut(pts, size)
        if lc is not None:
            has_curve = True
            idx = np.clip((base_1d * (size - 1)).astype(np.int32), 0, size - 1)
            ch_luts.append(lc[idx])
        else:
            ch_luts.append(base_1d)
    compiled["curve_luts"] = ch_luts if has_curve else None

    # 2. Calibration 3x3 matrix
    rh, gh, bh = (preset.cal_red_hue / 100.0) * 0.32, (preset.cal_green_hue / 100.0) * 0.32, (preset.cal_blue_hue / 100.0) * 0.32
    if any(abs(v) > 1e-3 for v in (preset.cal_red_hue, preset.cal_red_sat, preset.cal_green_hue, preset.cal_green_sat, preset.cal_blue_hue, preset.cal_blue_sat)):
        m = np.array(
            [
                [1.0 - abs(rh) * 0.15, max(0.0, -gh) * 0.45, max(0.0, bh) * 0.45],
                [max(0.0, rh) * 0.45, 1.0 - abs(gh) * 0.15, max(0.0, -bh) * 0.45],
                [max(0.0, -rh) * 0.45, max(0.0, gh) * 0.45, 1.0 - abs(bh) * 0.15],
            ],
            dtype=np.float32,
        )
        m = m / np.maximum(m.sum(axis=1, keepdims=True), 1e-5)
        sats = np.array([preset.cal_red_sat, preset.cal_green_sat, preset.cal_blue_sat], dtype=np.float32) / 100.0 * 0.45
        sat_mat = np.eye(3, dtype=np.float32)
        for i in range(3):
            sat_mat[i, i] += sats[i]
            for j in range(3):
                if j != i:
                    sat_mat[i, j] -= sats[i] * 0.5
        compiled["cal_matrix"] = (sat_mat @ m).astype(np.float32)
    else:
        compiled["cal_matrix"] = None

    # 3. 720-bin HSL Table
    has_hsl = any(
        abs(preset.hsl_hue.get(ch, 0.0)) > 1e-3
        or abs(preset.hsl_sat.get(ch, 0.0)) > 1e-3
        or abs(preset.hsl_lum.get(ch, 0.0)) > 1e-3
        for ch in HSL_CHANNELS
    )
    if has_hsl:
        bins = 720
        deg_grid = np.linspace(0.0, 360.0, bins, endpoint=False, dtype=np.float32)
        dh_lut = np.zeros(bins, dtype=np.float32)
        ds_lut = np.zeros(bins, dtype=np.float32)
        dl_lut = np.zeros(bins, dtype=np.float32)
        for ch in HSL_CHANNELS:
            h_adj, s_adj, l_adj = preset.hsl_hue.get(ch, 0.0), preset.hsl_sat.get(ch, 0.0), preset.hsl_lum.get(ch, 0.0)
            if abs(h_adj) < 1e-3 and abs(s_adj) < 1e-3 and abs(l_adj) < 1e-3:
                continue
            center, width = _HSL_CENTERS[ch]
            dist = np.abs(((deg_grid - center + 180.0) % 360.0) - 180.0)
            w = 0.5 * (1.0 - np.cos(np.pi * np.clip(1.0 - dist / width, 0.0, 1.0))).astype(np.float32)
            dh_lut += w * np.float32((h_adj / 100.0) * 28.0)
            ds_lut += w * np.float32(s_adj / 100.0)
            dl_lut += w * np.float32((l_adj / 100.0) * 0.35)
        compiled["hsl_luts"] = (dh_lut, ds_lut, dl_lut)
    else:
        compiled["hsl_luts"] = None

    # 4. 1024-bin Split Toning & Color Grading Luminance LUT -> out = img * mul_lut[lum] + add_lut[lum] (< 3ms vs 293ms!)
    has_st = preset.split_shadow_sat > 1e-3 or preset.split_highlight_sat > 1e-3
    has_cg = (
        preset.cg_midtone_sat > 1e-3
        or preset.cg_global_sat > 1e-3
        or abs(preset.cg_shadow_lum) > 1e-3
        or abs(preset.cg_midtone_lum) > 1e-3
        or abs(preset.cg_highlight_lum) > 1e-3
        or abs(preset.cg_global_lum) > 1e-3
    )
    if has_st or has_cg:
        lg = np.linspace(0.0, 1.0, 1024, dtype=np.float32)
        bal = float(np.clip(preset.split_balance, -100.0, 100.0)) / 100.0
        mid_pt = 0.5 - bal * 0.25
        sh_w = np.clip((mid_pt - lg) / max(mid_pt, 0.1), 0.0, 1.0) ** 1.4
        hi_w = np.clip((lg - mid_pt) / max(1.0 - mid_pt, 0.1), 0.0, 1.0) ** 1.4
        md_w = np.clip(1.0 - np.abs(lg - 0.5) * 2.0, 0.0, 1.0) ** 1.2

        # Compute exact affine factor (mul, add) per luminance bin across all 4 tint stages!
        mul = np.ones((1024, 1), dtype=np.float32)
        add = np.zeros((1024, 3), dtype=np.float32)

        def _fold_stage(amt_1d: np.ndarray, tint_rgb: np.ndarray):
            nonlocal mul, add
            a = amt_1d[:, None]
            factor = 1.0 - 0.35 * a
            offset = 0.35 * a * tint_rgb[None, :]
            mul = mul * factor
            add = add * factor + offset

        if preset.split_shadow_sat > 1e-3:
            _fold_stage((preset.split_shadow_sat / 100.0) * 0.25 * sh_w, _hue_to_rgb_tint(preset.split_shadow_hue))
        if preset.split_highlight_sat > 1e-3:
            _fold_stage((preset.split_highlight_sat / 100.0) * 0.25 * hi_w, _hue_to_rgb_tint(preset.split_highlight_hue))
        if preset.cg_midtone_sat > 1e-3:
            _fold_stage((preset.cg_midtone_sat / 100.0) * 0.22 * md_w, _hue_to_rgb_tint(preset.cg_midtone_hue))
        if preset.cg_global_sat > 1e-3:
            _fold_stage(np.full(1024, (preset.cg_global_sat / 100.0) * 0.18, dtype=np.float32), _hue_to_rgb_tint(preset.cg_global_hue))

        lum_shift = (
            (preset.cg_shadow_lum / 100.0) * 0.12 * sh_w
            + (preset.cg_midtone_lum / 100.0) * 0.12 * md_w
            + (preset.cg_highlight_lum / 100.0) * 0.12 * hi_w
            + (preset.cg_global_lum / 100.0) * 0.10
        )
        add += lum_shift[:, None]
        compiled["split_luts"] = (mul.astype(np.float32), add.astype(np.float32))
    else:
        compiled["split_luts"] = None

    _COMPILED_PRESET_LUTS[preset.id] = compiled
    return compiled


def _apply_detail_fast(img: np.ndarray, preset: XMPPreset) -> np.ndarray:
    out = img.astype(np.float32, copy=False)

    if preset.sharpness > 2.0:
        radius = max(0.5, min(2.5, preset.sharpen_radius))
        blurred = cv2.GaussianBlur(out, (0, 0), sigmaX=radius)
        detail = out - blurred
        amount = np.float32((preset.sharpness / 150.0) * 0.80)

        if preset.sharpen_edge_masking > 1.0:
            lum = _luminance(out).astype(np.float32)
            gx = cv2.Sobel(lum, cv2.CV_32F, 1, 0, ksize=3)
            gy = cv2.Sobel(lum, cv2.CV_32F, 0, 1, ksize=3)
            mag = np.abs(gx) + np.abs(gy)
            thresh = np.float32((preset.sharpen_edge_masking / 100.0) * 0.14)
            mask = np.clip((mag - thresh) * np.float32(5.0), 0.0, 1.0)[..., None]
            out = np.clip(out + detail * (amount * mask), 0.0, 1.0)
        else:
            out = np.clip(out + detail * amount, 0.0, 1.0)

    if abs(preset.vignette_amount) > 1e-3:
        h, w = out.shape[:2]
        # Separable 1D outer-sum r^2 avoids 2D mgrid + fractional pow!
        xx = np.linspace(-1.0, 1.0, w, dtype=np.float32) ** 2
        yy = np.linspace(-1.0, 1.0, h, dtype=np.float32) ** 2
        r2 = yy[:, None] + xx[None, :]
        v = np.float32((preset.vignette_amount / 100.0) * 0.45)
        vig = np.clip(np.float32(1.0) + v * r2 * np.sqrt(np.maximum(r2, np.float32(0.01))), 0.2, 1.8)
        out = np.clip(out * vig[..., None], 0.0, 1.0)

    if preset.convert_to_grayscale:
        lum = _luminance(out)
        out = np.stack([lum, lum, lum], axis=-1)

    return out.astype(np.float32, copy=False)


def apply_xmp_preset_only(img: np.ndarray, preset: XMPPreset) -> np.ndarray:
    """Apply compiled XMP preset in ~40-65ms (cacheable before Quick Adjustments!)."""
    luts = _compile_preset_luts(preset)
    graded = img.astype(np.float32, copy=True)

    p_temp = preset.incremental_temperature
    p_tint = preset.incremental_tint
    if preset.temperature is not None and abs(p_temp) < 1e-3:
        p_temp = float(np.clip((preset.temperature - 5500.0) / 55.0, -100.0, 100.0))
    if preset.tint is not None and abs(p_tint) < 1e-3:
        p_tint = float(np.clip(preset.tint, -100.0, 100.0))
    graded = _apply_white_balance(graded, p_temp, p_tint)

    if preset.auto_tone:
        graded = _apply_auto_tone(graded)

    graded = _apply_exposure_and_tone(
        graded,
        exposure=preset.exposure,
        contrast=preset.contrast,
        highlights=preset.highlights,
        shadows=preset.shadows,
        whites=preset.whites,
        blacks=preset.blacks,
    )
    graded = _apply_presence(
        graded,
        texture=preset.texture,
        clarity=preset.clarity,
        dehaze=preset.dehaze,
        vibrance=preset.vibrance,
        saturation=preset.saturation,
    )

    cal_mat = luts["cal_matrix"]
    if cal_mat is not None:
        # cv2.transform executes 3x3 matrix multiply in C++ AVX2 SIMD (~2ms!)
        graded = np.clip(cv2.transform(graded, cal_mat), 0.0, 1.0)
    if abs(preset.shadow_tint) > 1e-3:
        lum = _luminance(graded)
        st = np.float32((preset.shadow_tint / 100.0) * 0.08) * np.clip((0.45 - lum) / 0.45, 0.0, 1.0)
        graded[..., 0] = np.clip(graded[..., 0] + st * np.float32(0.5), 0.0, 1.0)
        graded[..., 1] = np.clip(graded[..., 1] - st, 0.0, 1.0)
        graded[..., 2] = np.clip(graded[..., 2] + st * np.float32(0.5), 0.0, 1.0)

    curve_luts = luts["curve_luts"]
    if curve_luts is not None:
        idx = np.clip((graded * np.float32(4095.0)).astype(np.int32), 0, 4095)
        graded = np.stack(
            [curve_luts[0][idx[..., 0]], curve_luts[1][idx[..., 1]], curve_luts[2][idx[..., 2]]],
            axis=-1,
        )

    hsl_luts = luts["hsl_luts"]
    if hsl_luts is not None:
        dh_lut, ds_lut, dl_lut = hsl_luts
        hsv = cv2.cvtColor(graded, cv2.COLOR_RGB2HSV)
        h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
        h_idx = np.int32(h * np.float32(2.0)) % 720
        hsv[..., 0] = (h + dh_lut[h_idx]) % np.float32(360.0)
        hsv[..., 1] = np.clip(s * (np.float32(1.0) + ds_lut[h_idx]), 0.0, 1.0)
        hsv[..., 2] = np.clip(
            v + (dl_lut[h_idx] * s) * (np.float32(0.3) + np.float32(2.8) * v * (np.float32(1.0) - v)),
            0.0,
            1.0,
        )
        graded = np.clip(cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB), 0.0, 1.0)

    split_luts = luts["split_luts"]
    if split_luts is not None:
        mul_lut, add_lut = split_luts
        l_idx = np.clip((_luminance(graded) * np.float32(1023.0)).astype(np.int32), 0, 1023)
        graded = np.clip(graded * mul_lut[l_idx] + add_lut[l_idx], 0.0, 1.0)

    graded = _apply_detail_fast(graded, preset)
    return graded


def apply_quick_adjustments_only(
    base_img: np.ndarray,
    preset_graded_img: Optional[np.ndarray],
    adj: QuickAdjustments,
) -> np.ndarray:
    """Blend preset amount + apply quick adjustments in ~15-25ms!"""
    if preset_graded_img is not None and adj.preset_amount > 0.01:
        amt = np.float32(np.clip(adj.preset_amount / 100.0, 0.0, 1.0))
        if amt < 0.999:
            out = base_img * (np.float32(1.0) - amt) + preset_graded_img * amt
        else:
            out = preset_graded_img
    else:
        out = base_img

    out = _apply_white_balance(out, adj.temp, adj.tint)
    out = _apply_exposure_and_tone(
        out,
        exposure=adj.exposure,
        contrast=adj.contrast,
        highlights=adj.highlights,
        shadows=adj.shadows,
        whites=0.0,
        blacks=0.0,
    )
    if abs(adj.vibrance) > 1e-3:
        out = _apply_presence(out, 0.0, 0.0, 0.0, adj.vibrance, 0.0)
    return np.ascontiguousarray(np.clip(out, 0.0, 1.0), dtype=np.float32)


def apply_preset_and_adjustments(
    img: np.ndarray,
    preset: Optional[XMPPreset] = None,
    adjust: Optional[QuickAdjustments] = None,
) -> np.ndarray:
    adj = adjust or QuickAdjustments()
    graded = apply_xmp_preset_only(img, preset) if (preset is not None and adj.preset_amount > 0.01) else None
    return apply_quick_adjustments_only(img.astype(np.float32, copy=False), graded, adj)

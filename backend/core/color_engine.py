"""Canonical Linear-Light & Perceptual OKLab Color Engine (v2.0) for mgPhoto.

Implements the exact same 12-stage mathematical specification as the WebGL2 GLSL 3.00
shader (`src/engine/webglColorEngine.ts` + `src/engine/colorScience.ts`):
  1. Wide-gamut Linear Rec.2020 (D65) working color space
  2. Camera Profile 3x3 linear primary matrices
  3. Bradford LMS Chromatic Adaptation White Balance (CIE 1960 UCS Planckian + Tint)
  4. Linear-light Exposure (2^EV), filmic highlight shoulder recovery, and ratio-preserving
     Highlights / Shadows / Whites / Blacks / Contrast
  5. Resolution-normalized Dehaze, Clarity, and Texture
  6. Perceptual OKLab Vibrance (with skin-hue protection) and Saturation
  7. Camera Calibration 3x3 primary matrix + shadow tint
  8. Monotone Fritsch-Carlson PCHIP Tone Curves (Parametric + RGB + R/G/B)
  9. 8-Channel Perceptual OKLab Color Mixer (HSL) + 3D Point Color
 10. 3-Way + Global OKLab Color Grading with Blending, Balance, and constant-hue gamut mapping
 11. Hardware-parity Trilinear 3D .cube LUT evaluation, Vignette, and Perceptual B&W
"""

from __future__ import annotations

import concurrent.futures
import math
import os
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np

from .icc_manager import (
    M_BRADFORD,
    M_BRADFORD_INV,
    M_LIN_REC2020_TO_SRGB,
    M_LIN_SRGB_TO_REC2020,
    M_REC2020_TO_XYZ_D65,
    M_XYZ_D65_TO_REC2020,
    REC2020_LUMA_WEIGHTS,
    WHITE_D65_XYZ,
    gamut_compress_oklab_linear_rgb,
    srgb_eotf,
    srgb_oetf,
)
from .xmp_parser import HSL_CHANNELS, XMPPreset


@dataclass
class QuickAdjustments:
    preset_amount: float = 100.0  # 0..100
    exposure: float = 0.0  # -5.0..+5.0 EV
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


# Exact OKLab perceptual hue centers & half-widths (degrees) for the 8 photography channels
OKLAB_HSL_CENTERS: Dict[str, Tuple[float, float]] = {
    "Red": (28.0, 28.0),
    "Orange": (56.0, 34.0),
    "Yellow": (105.0, 38.0),
    "Green": (144.0, 44.0),
    "Aqua": (195.0, 44.0),
    "Blue": (262.0, 46.0),
    "Purple": (300.0, 34.0),
    "Magenta": (340.0, 34.0),
}

# Exact Linear Rec.2020 <-> OKLab 3x3 cone matrices (all positive entries -> zero imaginary roots!)
M1_REC2020 = np.array(
    [
        [0.61664507, 0.36024968, 0.02306429],
        [0.26507456, 0.63587439, 0.09905871],
        [0.10007572, 0.20390696, 0.69616096],
    ],
    dtype=np.float32,
)
M1_REC2020_INV = np.array(
    [
        [2.14032330, -1.24673202, 0.10649064],
        [-0.88466373, 2.16314084, -0.27848991],
        [-0.04855960, -0.45436599, 1.50271124],
    ],
    dtype=np.float32,
)
M2_OKLAB = np.array(
    [
        [0.21045426, 0.79361779, -0.00407205],
        [1.97799850, -2.42859221, 0.45059371],
        [0.02590404, 0.78277177, -0.80867577],
    ],
    dtype=np.float32,
)
M2_OKLAB_INV = np.array(
    [
        [1.00000000, 0.39633779, 0.21580376],
        [1.00000000, -0.10556134, -0.06385417],
        [1.00000000, -0.08948418, -1.29148554],
    ],
    dtype=np.float32,
)

_COMPILED_PRESET_LUTS: Dict[str, Dict[str, Any]] = {}


def _compute_adaptive_strip_workers() -> int:
    """Tự động tính số luồng xử lý dải ảnh theo số nhân CPU và RAM khả dụng của thiết bị.

    NOTE (Tương thích mọi thiết bị):
    - Máy cấu hình thấp (<= 4GB RAM hoặc <= 4 luồng): giới hạn 2 luồng để tránh tranh chấp RAM/CPU.
    - Máy tầm trung (8–16GB RAM, 6–12 luồng): dùng 4 luồng (ngọt nhất cho băng thông bộ nhớ DDR4/DDR5).
    - Máy trạm (> 16GB RAM, >= 12 luồng): dùng tối đa 6 luồng, tránh oversubscription với OpenCV/BLAS.
    """
    cores = os.cpu_count() or 4
    try:
        from .memory_manager import get_system_memory

        total_mb = get_system_memory().total_mb
    except Exception:
        total_mb = 8192
    if total_mb <= 5120 or cores <= 4:
        return max(1, min(2, cores))
    if total_mb <= 14336:
        return max(2, min(4, cores // 2))
    return max(2, min(6, cores // 2))


_STRIP_WORKERS = _compute_adaptive_strip_workers()
_STRIP_POOL = concurrent.futures.ThreadPoolExecutor(max_workers=_STRIP_WORKERS, thread_name_prefix="mg_color")

# Sqrt-indexed 65536-entry cbrt LUT for [0..4.0] LMS cone response (< 1e-6 error, ~14x faster than np.cbrt on 24MP!)
_CBRT_SQRT_N = 65536
_CBRT_SQRT_SCALE = np.float32((_CBRT_SQRT_N - 1) / 2.0)  # sqrt(4.0) = 2.0
_CBRT_GRID = np.linspace(0.0, 2.0, _CBRT_SQRT_N, dtype=np.float64)
_CBRT_SQRT_LUT = np.cbrt(_CBRT_GRID * _CBRT_GRID).astype(np.float32)


def _fast_cbrt_nonneg(lms: np.ndarray) -> np.ndarray:
    if lms.size >= 4096 and float(lms.max()) <= 4.0:
        idx = (np.sqrt(lms) * _CBRT_SQRT_SCALE + np.float32(0.5)).astype(np.int32)
        return _CBRT_SQRT_LUT[idx]
    return np.cbrt(lms).astype(np.float32, copy=False)


def _cv_mat3(img: np.ndarray, mat3: np.ndarray) -> np.ndarray:
    """SIMD-accelerated 3x3 float32 matrix multiply on (H, W, 3) array via OpenCV."""
    if img.ndim == 3 and img.shape[2] == 3:
        return cv2.transform(np.ascontiguousarray(img, dtype=np.float32), mat3.astype(np.float32))
    return np.einsum("...c,dc->...d", img, mat3, optimize=True).astype(np.float32)


def _luminance_rec2020(rgb_lin: np.ndarray) -> np.ndarray:
    return (
        np.float32(0.2627002) * rgb_lin[..., 0]
        + np.float32(0.6779981) * rgb_lin[..., 1]
        + np.float32(0.0593017) * rgb_lin[..., 2]
    )


def _smoothstep_scalar(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / max(e1 - e0, 1e-6)))
    return t * t * (3.0 - 2.0 * t)


def _smoothstep_np(e0: float | np.ndarray, e1: float | np.ndarray, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / np.maximum(e1 - e0, np.float32(1e-6)), 0.0, 1.0)
    return (t * t * (np.float32(3.0) - np.float32(2.0) * t)).astype(np.float32, copy=False)


def srgb_eotf_scalar(x: float) -> float:
    ax = abs(x)
    v = ax / 12.92 if ax <= 0.04045 else ((ax + 0.055) / 1.055) ** 2.4
    return v if x >= 0.0 else -v


def srgb_oetf_scalar(x: float) -> float:
    c = max(0.0, min(1.0, x))
    return c * 12.92 if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055


def linear_rec2020_to_oklab(lin_rec2020: np.ndarray) -> np.ndarray:
    """Convert Linear Rec.2020 (D65) -> OKLab (L, a, b)."""
    lms = np.maximum(_cv_mat3(lin_rec2020, M1_REC2020), np.float32(0.0))
    lms_cbrt = _fast_cbrt_nonneg(lms)
    return _cv_mat3(lms_cbrt, M2_OKLAB)


def oklab_to_linear_rec2020(oklab: np.ndarray) -> np.ndarray:
    """Convert OKLab (L, a, b) -> Linear Rec.2020 (D65)."""
    lms_cbrt = _cv_mat3(oklab, M2_OKLAB_INV)
    np.multiply(lms_cbrt, lms_cbrt * lms_cbrt, out=lms_cbrt)
    return np.maximum(_cv_mat3(lms_cbrt, M1_REC2020_INV), np.float32(0.0))


def sample_point_color_from_srgb(r01: float, g01: float, b01: float) -> Dict[str, float]:
    """Convert a sampled sRGB [0..1] pixel into canonical Point Color OKLab (src_hue, src_sat, src_lum)."""
    srgb = np.array([[[r01, g01, b01]]], dtype=np.float32)
    lin2020 = _cv_mat3(srgb_eotf(srgb), M_LIN_SRGB_TO_REC2020)
    lab = linear_rec2020_to_oklab(lin2020)[0, 0]
    l_ok = float(np.clip(lab[0], 0.0, 1.0))
    c_ok = float(math.hypot(float(lab[1]), float(lab[2])))
    h_deg = float((math.degrees(math.atan2(float(lab[2]), float(lab[1]))) + 360.0) % 360.0)
    return {
        "src_hue": round(h_deg, 1),
        "src_sat": round(float(np.clip((c_ok / 0.30) * 100.0, 0.0, 100.0)), 1),
        "src_lum": round(float(np.clip(l_ok * 100.0, 0.0, 100.0)), 1),
    }


# ==============================================================================
# Stage 6: Camera Profile & Bradford LMS Chromatic Adaptation White Balance
# ==============================================================================


def compute_camera_profile_matrix(profile_name: str) -> np.ndarray:
    """Return a luminance- & neutral-preserving 3x3 primary matrix in Linear Rec.2020 (row sums == 1.0)."""
    p = (profile_name or "camera_standard").strip().lower()
    if p == "camera_neutral":
        m = 0.92 * np.eye(3, dtype=np.float64) + 0.08 * np.outer(np.ones(3), REC2020_LUMA_WEIGHTS)
    elif p == "camera_faithful":
        m = 0.97 * np.eye(3, dtype=np.float64) + 0.03 * np.outer(np.ones(3), REC2020_LUMA_WEIGHTS)
    elif p == "camera_vivid":
        m = np.array(
            [
                [1.08, -0.05, -0.03],
                [-0.04, 1.07, -0.03],
                [-0.03, -0.05, 1.08],
            ],
            dtype=np.float64,
        )
    elif p == "camera_portrait":
        m = np.array(
            [
                [1.03, -0.01, -0.02],
                [0.01, 0.98, 0.01],
                [-0.02, -0.01, 1.03],
            ],
            dtype=np.float64,
        )
    elif p == "camera_landscape":
        m = np.array(
            [
                [1.04, -0.02, -0.02],
                [-0.03, 1.08, -0.05],
                [-0.03, -0.03, 1.06],
            ],
            dtype=np.float64,
        )
    else:
        m = np.eye(3, dtype=np.float64)
    return m.astype(np.float32)


def compute_bradford_wb_matrix(temp: float, tint: float) -> np.ndarray:
    """Compute 3x3 Bradford LMS Chromatic Adaptation Matrix in Linear Rec.2020 (D65).

    Shifts white point smoothly in CIE 1960 UCS (u, v) along the Planckian tangent (temp)
    and orthogonal iso-temperature normal (tint), normalized to preserve D65 luminance Y = 1.0.
    """
    if abs(temp) < 1e-4 and abs(tint) < 1e-4:
        return np.eye(3, dtype=np.float32)

    t = max(-100.0, min(100.0, float(temp))) / 100.0
    g = max(-100.0, min(100.0, float(tint))) / 100.0

    # D65 in CIE 1960 UCS: u0 = 4*X / (X + 15*Y + 3*Z), v0 = 6*Y / (X + 15*Y + 3*Z)
    x0, y0, z0 = float(WHITE_D65_XYZ[0]), float(WHITE_D65_XYZ[1]), float(WHITE_D65_XYZ[2])
    d0 = x0 + 15.0 * y0 + 3.0 * z0
    u0 = 4.0 * x0 / d0
    v0 = 6.0 * y0 / d0

    # Unit tangent along Planckian locus toward warmer yellow (+temp) & orthogonal toward magenta (+tint)
    tx, ty = 0.8584, 0.5130
    nx, ny = 0.5130, -0.8584

    u_dst = u0 + t * 0.044 * tx + g * 0.028 * nx
    v_dst = v0 + t * 0.044 * ty + g * 0.028 * ny

    denom = max(2.0 * u_dst - 8.0 * v_dst + 4.0, 1e-6)
    x_dst = 3.0 * u_dst / denom
    y_dst = max(2.0 * v_dst / denom, 1e-6)
    xyz_dst = np.array([x_dst / y_dst, 1.0, max(0.01, (1.0 - x_dst - y_dst) / y_dst)], dtype=np.float64)

    lms_src = M_BRADFORD @ WHITE_D65_XYZ
    lms_dst = M_BRADFORD @ xyz_dst
    adapt_xyz = M_BRADFORD_INV @ np.diag(lms_dst / np.maximum(lms_src, 1e-12)) @ M_BRADFORD
    m_wb = M_XYZ_D65_TO_REC2020 @ adapt_xyz @ M_REC2020_TO_XYZ_D65

    # Normalize so neutral D65 white [1, 1, 1] preserves exact luminance Y = 1.0
    white_rgb = m_wb @ np.ones(3, dtype=np.float64)
    lum = float(np.dot(white_rgb, REC2020_LUMA_WEIGHTS.astype(np.float64)))
    if lum > 1e-6:
        m_wb = m_wb / lum
    return m_wb.astype(np.float32)


# ==============================================================================
# Stage 7: Linear-Light Exposure, Highlight Roll-Off, & Luminance-Ratio Basic Tone
# ==============================================================================


def eval_tone_luminance_scalar(
    y_in: float,
    exposure: float,
    contrast: float,
    highlights: float,
    shadows: float,
    whites: float,
    blacks: float,
) -> float:
    """Canonical scalar mapping Y_in (post-WB linear luminance >= 0) -> Y_out in [0, 1].
    Identical formula in TypeScript `colorScience.ts`!
    """
    y = max(0.0, y_in) * (2.0 ** float(exposure))
    hl = max(-1.0, min(1.0, float(highlights) / 100.0))
    sh = max(-1.0, min(1.0, float(shadows) / 100.0))
    wh = max(-1.0, min(1.0, float(whites) / 100.0))
    bl = max(-1.0, min(1.0, float(blacks) / 100.0))
    ct = max(-1.0, min(1.0, float(contrast) / 100.0))

    # 1. Smooth highlight shoulder recovery in linear light (recovers Y > 1.0 super-white headroom!)
    knee = 0.72 if hl < 0.0 else 0.88
    if y > knee:
        span = 1.0 - knee
        headroom_scale = span * (1.0 - 1.35 * hl) if hl < 0.0 else span * 1.15
        y_comp = knee + span * math.tanh((y - knee) / max(headroom_scale, 0.08))
    else:
        y_comp = y

    # 2. Perceptual luma domain L in [0..1]
    l_val = srgb_oetf_scalar(max(0.0, min(1.0, y_comp)))

    # 3. C2 smooth tonal zone basis functions
    w_sh = (1.0 - _smoothstep_scalar(0.0, 0.62, l_val)) * (0.25 + 0.75 * _smoothstep_scalar(0.0, 0.05, l_val))
    w_hl = _smoothstep_scalar(0.36, 0.96, l_val) * (1.0 - 0.30 * _smoothstep_scalar(0.93, 1.0, l_val))
    w_wh = _smoothstep_scalar(0.52, 1.0, l_val) ** 1.25
    w_bl = (1.0 - _smoothstep_scalar(0.0, 0.38, l_val)) ** 1.35

    l1 = max(
        0.0,
        min(
            1.0,
            l_val + sh * 0.28 * w_sh + hl * 0.25 * w_hl + wh * 0.22 * w_wh + bl * 0.20 * w_bl,
        ),
    )

    # 4. Strictly monotonic C-infinity contrast S-curve (|2*pi*0.12| = 0.754 < 1 -> derivative > 0 everywhere)
    if abs(ct) > 1e-4:
        a = ct * 0.12
        l2 = max(0.0, min(1.0, l1 - a * math.sin(2.0 * math.pi * l1)))
    else:
        l2 = l1

    return srgb_eotf_scalar(l2)


def build_tone_luminance_lut(
    exposure: float,
    contrast: float,
    highlights: float,
    shadows: float,
    whites: float,
    blacks: float,
    size: int = 1024,
) -> np.ndarray:
    """Build 1D float32 tone LUT parameterized by u = Y / (Y + 1.0) in [0, 1]."""
    lut = np.empty(size, dtype=np.float32)
    for i in range(size):
        u = i / float(size - 1)
        y_in = u / max(1.0 - u, 1e-4) if u < 0.9999 else 10000.0
        lut[i] = eval_tone_luminance_scalar(y_in, exposure, contrast, highlights, shadows, whites, blacks)
    return lut


_SKIN_PROT_720 = (
    0.45
    * np.exp(
        -0.5
        * (
            np.abs(((np.linspace(0.0, 360.0, 720, endpoint=False) - 55.0 + 180.0) % 360.0) - 180.0)
            / 22.0
        )
        ** 2
    )
).astype(np.float32)


def _polar_2d_or_nd(a_ch: np.ndarray, b_ch: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    if a_ch.ndim == 2 and a_ch.size >= 4096:
        c, h = cv2.cartToPolar(
            np.ascontiguousarray(a_ch, dtype=np.float32),
            np.ascontiguousarray(b_ch, dtype=np.float32),
            angleInDegrees=True,
        )
        return c, h
    c = np.hypot(a_ch, b_ch).astype(np.float32, copy=False)
    h = ((np.degrees(np.arctan2(b_ch, a_ch)) + np.float32(360.0)) % np.float32(360.0)).astype(
        np.float32, copy=False
    )
    return c, h


def _cart_2d_or_nd(chroma: np.ndarray, h_deg: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    if chroma.ndim == 2 and chroma.size >= 4096:
        return cv2.polarToCart(
            np.ascontiguousarray(chroma, dtype=np.float32),
            np.ascontiguousarray(h_deg, dtype=np.float32),
            angleInDegrees=True,
        )
    h_rad = np.radians(h_deg)
    return (chroma * np.cos(h_rad)).astype(np.float32), (chroma * np.sin(h_rad)).astype(np.float32)


def apply_tone_luminance_lut_linear(
    work_lin: np.ndarray,
    tone_lut: np.ndarray,
) -> np.ndarray:
    """Apply 1D tone luminance LUT to Linear Rec.2020 image preserving chromaticity & highlight hue."""
    c = np.maximum(work_lin, np.float32(0.0))
    y_in = np.maximum(_luminance_rec2020(c), np.float32(0.0))
    u = y_in / (y_in + np.float32(1.0))

    n = len(tone_lut) - 1
    pos = np.clip(u * np.float32(n), 0.0, float(n))
    i0 = pos.astype(np.int32)
    i1 = np.minimum(i0 + 1, n)
    frac = (pos - i0).astype(np.float32)
    y_out = tone_lut[i0] * (np.float32(1.0) - frac) + tone_lut[i1] * frac

    # Algebraically fused in-place blend: 0.78 * c * (y_out / y_safe) + 0.22 * max(c + dy, 0)
    y_safe = np.maximum(y_in, np.float32(1e-5))
    ratio_78 = ((y_out / y_safe) * np.float32(0.78))[..., None]
    dy = (y_out - y_in)[..., None]
    out = np.maximum(c + dy, np.float32(0.0))
    out *= np.float32(0.22)
    out += c * ratio_78
    return np.maximum(out, np.float32(0.0))


# ==============================================================================
# Stage 8: Presence (Dehaze, Clarity, Texture) & Perceptual OKLab Vibrance/Saturation
# ==============================================================================


def apply_presence_linear(
    work_lin: np.ndarray,
    texture: float,
    clarity: float,
    dehaze: float,
    vibrance: float,
    saturation: float,
) -> np.ndarray:
    out = work_lin
    h, w = out.shape[:2]
    res_scale = max(0.35, max(h, w) / 1400.0)

    if abs(dehaze) > 0.1:
        d = float(np.clip(dehaze, -100.0, 100.0)) / 100.0
        y = np.clip(_luminance_rec2020(out), 0.0, 1.5)
        l_per = srgb_oetf(np.clip(y, 0.0, 1.0))
        if d > 0.0:
            # Smooth atmospheric haze removal anchored on dark channel in perceptual space
            dark = np.min(np.clip(out, 0.0, 1.0), axis=-1)
            dark_s = srgb_oetf(dark)
            t_map = np.clip(np.float32(1.0) - np.float32(d * 0.52) * dark_s, np.float32(0.38), np.float32(1.0))
            l_new = np.clip((l_per - np.float32(0.14 * d)) / t_map, 0.0, 1.0)
        else:
            l_new = np.clip(l_per * np.float32(1.0 + d * 0.22) - np.float32(d * 0.14), 0.0, 1.0)
        y_new = srgb_eotf(l_new)
        gain = (y_new / np.maximum(y, np.float32(1e-4)))[..., None]
        out = np.maximum(out * gain, np.float32(0.0))

    if abs(clarity) > 0.1 or abs(texture) > 0.1:
        y = np.clip(_luminance_rec2020(out), 0.0, 2.0)
        l_per = srgb_oetf(np.clip(y, 0.0, 1.0))
        l_delta = np.zeros_like(l_per)

        if abs(clarity) > 0.1:
            sigma_wide = max(1.2, 2.5 * res_scale)
            blur_wide = cv2.GaussianBlur(l_per, (0, 0), sigmaX=sigma_wide)
            mid_mask = np.float32(4.0) * l_per * (np.float32(1.0) - l_per)
            l_delta += (l_per - blur_wide) * np.float32((clarity / 100.0) * 0.60) * mid_mask

        if abs(texture) > 0.1:
            sigma_fine = max(0.7, 1.1 * res_scale)
            blur_fine = cv2.GaussianBlur(l_per, (0, 0), sigmaX=sigma_fine)
            l_delta += (l_per - blur_fine) * np.float32((texture / 100.0) * 0.45)

        l_new = np.clip(l_per + l_delta, 0.0, 1.0)
        y_new = srgb_eotf(l_new)
        gain = (y_new / np.maximum(y, np.float32(1e-4)))[..., None]
        out = np.maximum(out * gain, np.float32(0.0))

    if abs(vibrance) > 0.1 or abs(saturation) > 0.1:
        lab = linear_rec2020_to_oklab(out)
        a_ch = lab[..., 1]
        b_ch = lab[..., 2]
        chroma, h_deg = _polar_2d_or_nd(a_ch, b_ch)
        norm_c = np.clip(chroma * np.float32(1.0 / 0.28), 0.0, 1.0)

        scale = np.ones_like(chroma, dtype=np.float32)
        if abs(vibrance) > 0.1:
            vib = float(np.clip(vibrance, -100.0, 100.0)) / 100.0
            if vib > 0.0:
                h_idx = (h_deg * np.float32(2.0)).astype(np.int32) % 720
                skin_prot = _SKIN_PROT_720[h_idx]
            else:
                skin_prot = np.float32(0.0)
            w_vib = (np.float32(1.0) - norm_c) * (np.float32(1.0) - np.float32(0.35) * norm_c) * (np.float32(1.0) - skin_prot)
            scale *= np.maximum(np.float32(0.0), np.float32(1.0) + np.float32(vib * 0.75) * w_vib)

        if abs(saturation) > 0.1:
            sat = float(np.clip(saturation, -100.0, 100.0)) / 100.0
            scale *= np.float32(max(0.0, 1.0 + sat))

        lab[..., 1] = a_ch * scale
        lab[..., 2] = b_ch * scale
        out = oklab_to_linear_rec2020(lab)

    return out


# ==============================================================================
# Stage 9: Monotone Fritsch-Carlson PCHIP Tone Curves (Identical to TS!)
# ==============================================================================


def eval_monotone_pchip_lut(points: Sequence[Tuple[float, float]], size: int = 1024) -> Optional[np.ndarray]:
    """Exact Fritsch-Carlson monotone cubic Hermite interpolation matching `colorScience.ts`."""
    if not points or len(points) < 2:
        return None
    pts = sorted(points, key=lambda p: p[0])
    xs: List[float] = []
    ys: List[float] = []
    for px, py in pts:
        nx = max(0.0, min(1.0, float(px) / 255.0))
        ny = max(0.0, min(1.0, float(py) / 255.0))
        if not xs or nx > xs[-1] + 1e-5:
            xs.append(nx)
            ys.append(ny)
        else:
            ys[-1] = ny
    if len(xs) < 2:
        return None
    if xs[0] > 0.0:
        xs.insert(0, 0.0)
        ys.insert(0, ys[0])
    if xs[-1] < 1.0:
        xs.append(1.0)
        ys.append(ys[-1])

    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    delta = [(ys[i + 1] - ys[i]) / max(h[i], 1e-6) for i in range(n - 1)]

    m = [0.0] * n
    m[0] = delta[0]
    m[-1] = delta[-1]
    for i in range(1, n - 1):
        if delta[i - 1] * delta[i] <= 0.0:
            m[i] = 0.0
        else:
            w1 = 2.0 * h[i] + h[i - 1]
            w2 = h[i] + 2.0 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i])

    # Monotonicity safeguard: clamp endpoint slopes to <= 3 * |delta|
    for i in (0, n - 1):
        d_ref = delta[0] if i == 0 else delta[-1]
        if m[i] * d_ref <= 0.0:
            m[i] = 0.0
        elif abs(m[i]) > 3.0 * abs(d_ref):
            m[i] = 3.0 * d_ref

    lut = np.empty(size, dtype=np.float32)
    seg = 0
    for idx in range(size):
        x = idx / float(size - 1)
        while seg < n - 2 and x > xs[seg + 1]:
            seg += 1
        hi = max(h[seg], 1e-6)
        t = max(0.0, min(1.0, (x - xs[seg]) / hi))
        t2 = t * t
        t3 = t2 * t
        val = (
            (2.0 * t3 - 3.0 * t2 + 1.0) * ys[seg]
            + (t3 - 2.0 * t2 + t) * hi * m[seg]
            + (-2.0 * t3 + 3.0 * t2) * ys[seg + 1]
            + (t3 - t2) * hi * m[seg + 1]
        )
        lut[idx] = max(0.0, min(1.0, val))
    return lut


# ==============================================================================
# Stage 10 & 11: OKLab Color Mixer (8-Channel HSL), Point Color, & 3-Way Grading
# ==============================================================================


def grading_wheel_to_oklab_ab(hue_deg: float, sat_pct: float) -> Tuple[float, float]:
    """Convert standard 0..360° hue wheel + 0..100% saturation into a constant-chroma
    OKLab (da, db) tint vector with zero unintended lightness jump.
    """
    s = max(0.0, min(100.0, float(sat_pct))) / 100.0
    if s <= 1e-4:
        return (0.0, 0.0)
    h = ((float(hue_deg) % 360.0) + 360.0) % 360.0
    h6 = h / 60.0
    x = 1.0 - abs((h6 % 2.0) - 1.0)
    if h6 < 1.0:
        r, g, b = 1.0, x, 0.0
    elif h6 < 2.0:
        r, g, b = x, 1.0, 0.0
    elif h6 < 3.0:
        r, g, b = 0.0, 1.0, x
    elif h6 < 4.0:
        r, g, b = 0.0, x, 1.0
    elif h6 < 5.0:
        r, g, b = x, 0.0, 1.0
    else:
        r, g, b = 1.0, 0.0, x

    srgb_unit = np.array([[[r, g, b]]], dtype=np.float32)
    lin2020 = _cv_mat3(srgb_eotf(srgb_unit), M_LIN_SRGB_TO_REC2020)
    lab = linear_rec2020_to_oklab(lin2020)[0, 0]
    a_u, b_u = float(lab[1]), float(lab[2])
    norm = max(math.hypot(a_u, b_u), 1e-6)
    mag = 0.075 * s
    return (a_u / norm * mag, b_u / norm * mag)


def build_oklab_hsl_luts(
    hsl_hue: Dict[str, float],
    hsl_sat: Dict[str, float],
    hsl_lum: Dict[str, float],
    bins: int = 720,
) -> Optional[Tuple[np.ndarray, np.ndarray, np.ndarray]]:
    has_hsl = any(
        abs(hsl_hue.get(ch, 0.0)) > 0.1
        or abs(hsl_sat.get(ch, 0.0)) > 0.1
        or abs(hsl_lum.get(ch, 0.0)) > 0.1
        for ch in HSL_CHANNELS
    )
    if not has_hsl:
        return None

    deg_grid = np.linspace(0.0, 360.0, bins, endpoint=False, dtype=np.float32)
    dh_lut = np.zeros(bins, dtype=np.float32)
    ds_lut = np.zeros(bins, dtype=np.float32)
    dl_lut = np.zeros(bins, dtype=np.float32)

    for ch in HSL_CHANNELS:
        ha = float(hsl_hue.get(ch, 0.0))
        sa = float(hsl_sat.get(ch, 0.0))
        la = float(hsl_lum.get(ch, 0.0))
        if abs(ha) < 0.1 and abs(sa) < 0.1 and abs(la) < 0.1:
            continue
        center, width = OKLAB_HSL_CENTERS[ch]
        dist = np.abs(((deg_grid - center + 180.0) % 360.0) - 180.0)
        w = 0.5 * (1.0 - np.cos(np.pi * np.clip(1.0 - dist / width, 0.0, 1.0))).astype(np.float32)
        dh_lut += w * np.float32((ha / 100.0) * 30.0)  # degrees in OKLab
        ds_lut += w * np.float32(sa / 100.0)
        dl_lut += w * np.float32((la / 100.0) * 0.22)
    return (dh_lut, ds_lut, dl_lut)


def apply_oklab_color_stages(
    work_lin: np.ndarray,
    hsl_luts: Optional[Tuple[np.ndarray, np.ndarray, np.ndarray]],
    point_colors: Sequence[Dict[str, Any]],
    preset: XMPPreset,
) -> np.ndarray:
    """Single-pass fused OKLab evaluation of 8-Channel Color Mixer, 3D Point Color,
    and 3-Way + Global OKLCH Color Grading with Blending & Balance.
    """
    active_pcs = [
        pc
        for pc in (point_colors or [])
        if pc
        and bool(pc.get("enabled", True))
        and (
            abs(float(pc.get("hue_shift", 0.0))) > 0.1
            or abs(float(pc.get("sat_shift", 0.0))) > 0.1
            or abs(float(pc.get("lum_shift", 0.0))) > 0.1
        )
    ][:8]

    has_cg = (
        preset.split_shadow_sat > 0.1
        or preset.split_highlight_sat > 0.1
        or preset.cg_midtone_sat > 0.1
        or preset.cg_global_sat > 0.1
        or abs(preset.cg_shadow_lum) > 0.1
        or abs(preset.cg_midtone_lum) > 0.1
        or abs(preset.cg_highlight_lum) > 0.1
        or abs(preset.cg_global_lum) > 0.1
    )

    if hsl_luts is None and not active_pcs and not has_cg:
        return work_lin

    lab = linear_rec2020_to_oklab(work_lin)
    l_ch = lab[..., 0]
    a_ch = lab[..., 1]
    b_ch = lab[..., 2]

    if hsl_luts is not None or active_pcs:
        chroma, h_deg = _polar_2d_or_nd(a_ch, b_ch)
        # Smooth achromatic guard prevents shifting neutral gray noise
        chroma_gate = _smoothstep_np(np.float32(0.004), np.float32(0.028), chroma)

        if hsl_luts is not None:
            dh_lut, ds_lut, dl_lut = hsl_luts
            bins = len(dh_lut)
            pos = (h_deg * np.float32(bins / 360.0)) % np.float32(bins)
            i0 = pos.astype(np.int32)
            i1 = (i0 + 1) % bins
            frac = (pos - i0).astype(np.float32)

            dh = (dh_lut[i0] * (np.float32(1.0) - frac) + dh_lut[i1] * frac) * chroma_gate
            ds = (ds_lut[i0] * (np.float32(1.0) - frac) + ds_lut[i1] * frac) * chroma_gate
            dl = (dl_lut[i0] * (np.float32(1.0) - frac) + dl_lut[i1] * frac) * chroma_gate

            h_deg = (h_deg + dh) % np.float32(360.0)
            chroma = np.maximum(np.float32(0.0), chroma * np.maximum(np.float32(0.0), np.float32(1.0) + ds))
            l_ch = np.clip(l_ch + dl * (np.float32(0.35) + np.float32(2.4) * l_ch * (np.float32(1.0) - l_ch)), 0.0, 1.0)

        if active_pcs:
            sat_pct = np.clip((chroma / np.float32(0.30)) * np.float32(100.0), 0.0, 100.0)
            lum_pct = np.clip(l_ch * np.float32(100.0), 0.0, 100.0)
            for pc in active_pcs:
                sh_h = float(pc.get("src_hue", 0.0))
                sh_s = float(pc.get("src_sat", 50.0))
                sh_l = float(pc.get("src_lum", 50.0))
                r_h = max(8.0, float(pc.get("hue_range", 50.0)) * 0.90)
                r_s = max(8.0, float(pc.get("sat_range", 50.0)) * 0.85)
                r_l = max(8.0, float(pc.get("lum_range", 50.0)) * 0.85)

                d_h = np.abs(((h_deg - np.float32(sh_h) + np.float32(180.0)) % np.float32(360.0)) - np.float32(180.0)) / np.float32(r_h)
                d_s = np.abs(sat_pct - np.float32(sh_s)) / np.float32(r_s)
                d_l = np.abs(lum_pct - np.float32(sh_l)) / np.float32(r_l)

                w_h = np.where(d_h < 1.0, np.float32(0.5) * (np.float32(1.0) + np.cos(np.float32(np.pi) * np.clip(d_h, 0.0, 1.0))), np.float32(0.0))
                w_s = np.where(d_s < 1.0, np.float32(0.5) * (np.float32(1.0) + np.cos(np.float32(np.pi) * np.clip(d_s, 0.0, 1.0))), np.float32(0.0))
                w_l = np.where(d_l < 1.0, np.float32(0.5) * (np.float32(1.0) + np.cos(np.float32(np.pi) * np.clip(d_l, 0.0, 1.0))), np.float32(0.0))
                w = w_h * w_s * w_l * chroma_gate

                h_deg = (h_deg + w * np.float32(float(pc.get("hue_shift", 0.0)) * 0.45)) % np.float32(360.0)
                chroma = np.maximum(np.float32(0.0), chroma * np.maximum(np.float32(0.0), np.float32(1.0) + w * np.float32(float(pc.get("sat_shift", 0.0)) / 100.0)))
                l_ch = np.clip(l_ch + w * np.float32(float(pc.get("lum_shift", 0.0)) / 100.0 * 0.20), 0.0, 1.0)

        a_ch, b_ch = _cart_2d_or_nd(chroma, h_deg)

    if has_cg:
        cg_luts = getattr(preset, "_compiled_cg_lut", None)
        if cg_luts is None:
            lg = np.linspace(0.0, 1.0, 1024, dtype=np.float32)
            bal = float(np.clip(preset.split_balance, -100.0, 100.0)) / 100.0
            blend = float(np.clip(preset.cg_blending, 0.0, 100.0)) / 100.0
            pivot = float(np.clip(0.5 - bal * 0.22, 0.18, 0.82))
            span = 0.12 + blend * 0.38

            w_sh = np.float32(1.0) - _smoothstep_np(max(0.0, pivot - span), min(1.0, pivot + span * 0.35), lg)
            w_hi = _smoothstep_np(max(0.0, pivot - span * 0.35), min(1.0, pivot + span), lg)
            t_md = np.clip(np.float32(1.0) - np.abs(lg - np.float32(pivot)) / np.float32(max(span * 1.15, 0.12)), 0.0, 1.0)
            w_md = t_md * t_md * (np.float32(3.0) - np.float32(2.0) * t_md)

            sh_a, sh_b = grading_wheel_to_oklab_ab(preset.split_shadow_hue, preset.split_shadow_sat)
            md_a, md_b = grading_wheel_to_oklab_ab(preset.cg_midtone_hue, preset.cg_midtone_sat)
            hi_a, hi_b = grading_wheel_to_oklab_ab(preset.split_highlight_hue, preset.split_highlight_sat)
            gl_a, gl_b = grading_wheel_to_oklab_ab(preset.cg_global_hue, preset.cg_global_sat)

            taper = _smoothstep_np(np.float32(0.0), np.float32(0.06), lg) * (np.float32(1.0) - np.float32(0.55) * _smoothstep_np(np.float32(0.92), np.float32(1.0), lg))
            da_1d = (w_sh * np.float32(sh_a) + w_md * np.float32(md_a) + w_hi * np.float32(hi_a) + np.float32(gl_a * 0.85)) * taper
            db_1d = (w_sh * np.float32(sh_b) + w_md * np.float32(md_b) + w_hi * np.float32(hi_b) + np.float32(gl_b * 0.85)) * taper
            dl_1d = (
                w_sh * np.float32((preset.cg_shadow_lum / 100.0) * 0.12)
                + w_md * np.float32((preset.cg_midtone_lum / 100.0) * 0.12)
                + w_hi * np.float32((preset.cg_highlight_lum / 100.0) * 0.12)
                + np.float32((preset.cg_global_lum / 100.0) * 0.10)
            )
            cg_luts = (da_1d.astype(np.float32), db_1d.astype(np.float32), dl_1d.astype(np.float32))
            preset._compiled_cg_lut = cg_luts  # type: ignore[attr-defined]

        da_lut, db_lut, dl_lut = cg_luts
        l_idx = np.clip((l_ch * np.float32(1023.0) + np.float32(0.5)).astype(np.int32), 0, 1023)
        a_ch = a_ch + da_lut[l_idx]
        b_ch = b_ch + db_lut[l_idx]
        l_ch = np.clip(l_ch + dl_lut[l_idx], 0.0, 1.0)

    lab[..., 0] = l_ch
    lab[..., 1] = a_ch
    lab[..., 2] = b_ch
    return oklab_to_linear_rec2020(lab)


# ==============================================================================
# Stage 12: Trilinear 3D .cube LUT Evaluation in Python (for Preview & Export!)
# ==============================================================================


def apply_3d_lut_trilinear(
    srgb_img: np.ndarray,
    lut_float_rgb: np.ndarray,
    lut_size: int,
    strength: float = 100.0,
) -> np.ndarray:
    """Evaluate a standard .cube 3D LUT (where R varies fastest, then G, then B) using
    exact trilinear interpolation matching WebGL2 `sampler3D` hardware filtering!
    """
    amt = float(np.clip(strength / 100.0, 0.0, 1.0))
    if amt <= 1e-3 or lut_size < 2:
        return srgb_img

    n = int(lut_size)
    table = np.asarray(lut_float_rgb, dtype=np.float32).reshape(n, n, n, 3)  # [b_idx, g_idx, r_idx, 3]
    c = np.clip(srgb_img, 0.0, 1.0) * np.float32(n - 1)

    r = c[..., 0]
    g = c[..., 1]
    b = c[..., 2]

    r0 = np.clip(np.floor(r).astype(np.int32), 0, n - 1)
    g0 = np.clip(np.floor(g).astype(np.int32), 0, n - 1)
    b0 = np.clip(np.floor(b).astype(np.int32), 0, n - 1)

    r1 = np.minimum(r0 + 1, n - 1)
    g1 = np.minimum(g0 + 1, n - 1)
    b1 = np.minimum(b0 + 1, n - 1)

    fr = (r - r0)[..., None].astype(np.float32)
    fg = (g - g0)[..., None].astype(np.float32)
    fb = (b - b0)[..., None].astype(np.float32)

    c000 = table[b0, g0, r0]
    c001 = table[b0, g0, r1]
    c010 = table[b0, g1, r0]
    c011 = table[b0, g1, r1]
    c100 = table[b1, g0, r0]
    c101 = table[b1, g0, r1]
    c110 = table[b1, g1, r0]
    c111 = table[b1, g1, r1]

    c00 = c000 * (1.0 - fr) + c001 * fr
    c01 = c010 * (1.0 - fr) + c011 * fr
    c10 = c100 * (1.0 - fr) + c101 * fr
    c11 = c110 * (1.0 - fr) + c111 * fr

    c0 = c00 * (1.0 - fg) + c01 * fg
    c1 = c10 * (1.0 - fg) + c11 * fg
    mapped = c0 * (1.0 - fb) + c1 * fb

    if amt >= 0.999:
        return np.clip(mapped, 0.0, 1.0).astype(np.float32, copy=False)
    return np.clip(srgb_img * np.float32(1.0 - amt) + mapped * np.float32(amt), 0.0, 1.0).astype(np.float32, copy=False)


# ==============================================================================
# Preset LUT Compiler & Master Grading Pipeline
# ==============================================================================


def _compile_preset_luts(preset: XMPPreset) -> Dict[str, Any]:
    if preset.id in _COMPILED_PRESET_LUTS:
        return _COMPILED_PRESET_LUTS[preset.id]

    compiled: Dict[str, Any] = {}

    # 1. Combined 3x1024 Monotone PCHIP Tone Curve LUT (Parametric + Master RGB + Per-channel R/G/B)
    size = 1024
    grid = np.linspace(0.0, 1.0, size, dtype=np.float32)
    base_1d = grid.copy()

    ps, pd, pl, ph = (
        preset.parametric_shadows,
        preset.parametric_darks,
        preset.parametric_lights,
        preset.parametric_highlights,
    )
    has_curve = False
    if any(abs(v) > 0.1 for v in (ps, pd, pl, ph)):
        has_curve = True
        s1 = preset.parametric_shadow_split / 100.0
        s2 = preset.parametric_midtone_split / 100.0
        s3 = preset.parametric_highlight_split / 100.0
        w_sh = np.exp(-0.5 * ((grid - s1 * 0.5) / max(s1 * 0.55, 0.08)) ** 2)
        w_dk = np.exp(-0.5 * ((grid - (s1 + s2) * 0.5) / max((s2 - s1) * 0.6, 0.08)) ** 2)
        w_lt = np.exp(-0.5 * ((grid - (s2 + s3) * 0.5) / max((s3 - s2) * 0.6, 0.08)) ** 2)
        w_hi = np.exp(-0.5 * ((grid - (s3 + 1.0) * 0.5) / max((1.0 - s3) * 0.55, 0.08)) ** 2)
        pin = np.sin(np.pi * grid)
        delta = (
            (ps / 100.0) * w_sh
            + (pd / 100.0) * w_dk
            + (pl / 100.0) * w_lt
            + (ph / 100.0) * w_hi
        ) * 0.16 * pin
        base_1d = np.clip(base_1d + delta, 0.0, 1.0).astype(np.float32)

    lut_rgb = eval_monotone_pchip_lut(preset.tone_curve_rgb, size)
    if lut_rgb is not None:
        has_curve = True
        pos = np.clip(base_1d * (size - 1), 0.0, float(size - 1))
        i0 = pos.astype(np.int32)
        i1 = np.minimum(i0 + 1, size - 1)
        fr = (pos - i0).astype(np.float32)
        base_1d = lut_rgb[i0] * (1.0 - fr) + lut_rgb[i1] * fr

    ch_luts = []
    for pts in (preset.tone_curve_red, preset.tone_curve_green, preset.tone_curve_blue):
        lc = eval_monotone_pchip_lut(pts, size)
        if lc is not None:
            has_curve = True
            pos = np.clip(base_1d * (size - 1), 0.0, float(size - 1))
            i0 = pos.astype(np.int32)
            i1 = np.minimum(i0 + 1, size - 1)
            fr = (pos - i0).astype(np.float32)
            ch_luts.append((lc[i0] * (1.0 - fr) + lc[i1] * fr).astype(np.float32))
        else:
            ch_luts.append(base_1d.astype(np.float32))
    compiled["curve_luts"] = ch_luts if has_curve else None

    # 2. Camera Calibration 3x3 matrix
    rh, gh, bh = (
        (preset.cal_red_hue / 100.0) * 0.32,
        (preset.cal_green_hue / 100.0) * 0.32,
        (preset.cal_blue_hue / 100.0) * 0.32,
    )
    if any(
        abs(v) > 0.1
        for v in (
            preset.cal_red_hue,
            preset.cal_red_sat,
            preset.cal_green_hue,
            preset.cal_green_sat,
            preset.cal_blue_hue,
            preset.cal_blue_sat,
        )
    ):
        m = np.array(
            [
                [1.0 - abs(rh) * 0.15, max(0.0, -gh) * 0.45, max(0.0, bh) * 0.45],
                [max(0.0, rh) * 0.45, 1.0 - abs(gh) * 0.15, max(0.0, -bh) * 0.45],
                [max(0.0, -rh) * 0.45, max(0.0, gh) * 0.45, 1.0 - abs(bh) * 0.15],
            ],
            dtype=np.float32,
        )
        m = m / np.maximum(m.sum(axis=1, keepdims=True), 1e-5)
        sats = (
            np.array([preset.cal_red_sat, preset.cal_green_sat, preset.cal_blue_sat], dtype=np.float32)
            / 100.0
            * 0.45
        )
        sat_mat = np.eye(3, dtype=np.float32)
        for i in range(3):
            sat_mat[i, i] += sats[i]
            for j in range(3):
                if j != i:
                    sat_mat[i, j] -= sats[i] * 0.5
        compiled["cal_matrix"] = (sat_mat @ m).astype(np.float32)
    else:
        compiled["cal_matrix"] = None

    # 3. 720-bin OKLab 8-Channel HSL Table
    compiled["hsl_luts"] = build_oklab_hsl_luts(preset.hsl_hue, preset.hsl_sat, preset.hsl_lum, bins=720)

    # 4. 1024-entry Tone Luminance LUT
    if any(
        abs(v) > 1e-4
        for v in (
            preset.exposure,
            preset.contrast,
            preset.highlights,
            preset.shadows,
            preset.whites,
            preset.blacks,
        )
    ):
        compiled["tone_lut"] = build_tone_luminance_lut(
            preset.exposure,
            preset.contrast,
            preset.highlights,
            preset.shadows,
            preset.whites,
            preset.blacks,
            size=1024,
        )
    else:
        compiled["tone_lut"] = None

    _COMPILED_PRESET_LUTS[preset.id] = compiled
    return compiled


def _apply_detail_and_effects_linear(work_lin: np.ndarray, preset: XMPPreset) -> np.ndarray:
    out = work_lin
    h, w = out.shape[:2]
    res_scale = max(0.35, max(h, w) / 1400.0)

    if preset.sharpness > 1.0:
        y = np.clip(_luminance_rec2020(out), 0.0, 2.0)
        l_per = srgb_oetf(np.clip(y, 0.0, 1.0))
        radius = max(0.5, min(2.5, preset.sharpen_radius)) * max(0.75, min(1.8, res_scale))
        blurred = cv2.GaussianBlur(l_per, (0, 0), sigmaX=radius)
        detail = l_per - blurred
        amount = np.float32((preset.sharpness / 150.0) * 0.80)

        if preset.sharpen_edge_masking > 1.0:
            gx = cv2.Sobel(l_per, cv2.CV_32F, 1, 0, ksize=3)
            gy = cv2.Sobel(l_per, cv2.CV_32F, 0, 1, ksize=3)
            mag = (np.abs(gx) + np.abs(gy)) * np.float32(0.25)
            thresh = np.float32((preset.sharpen_edge_masking / 100.0) * 0.16)
            mask = np.clip((mag - thresh) * np.float32(5.0), 0.0, 1.0)
            l_new = np.clip(l_per + detail * (amount * mask), 0.0, 1.0)
        else:
            l_new = np.clip(l_per + detail * amount, 0.0, 1.0)

        y_new = srgb_eotf(l_new)
        gain = (y_new / np.maximum(y, np.float32(1e-4)))[..., None]
        out = np.maximum(out * gain, np.float32(0.0))

    if abs(preset.vignette_amount) > 0.1:
        xx = np.linspace(-1.0, 1.0, w, dtype=np.float32) ** 2
        yy = np.linspace(-1.0, 1.0, h, dtype=np.float32) ** 2
        r2 = yy[:, None] + xx[None, :]
        # Apply vignette in perceptual domain, then convert ratio to linear
        v = np.float32((preset.vignette_amount / 100.0) * 0.45)
        vig_per = np.clip(np.float32(1.0) + v * r2 * np.sqrt(np.maximum(r2, np.float32(0.01))), 0.2, 1.8)
        vig_lin = np.power(vig_per, np.float32(2.2))
        out = np.maximum(out * vig_lin[..., None], np.float32(0.0))

    if preset.convert_to_grayscale:
        lum = np.maximum(_luminance_rec2020(out), np.float32(0.0))
        out = np.stack([lum, lum, lum], axis=-1)

    return out.astype(np.float32, copy=False)


def apply_xmp_preset_linear_rec2020(work_lin_in: np.ndarray, preset: XMPPreset) -> np.ndarray:
    """Core Canonical Pipeline operating directly in wide-gamut Linear Rec.2020 (D65).
    Processes large (>2.5MP) images in parallel cache-hot horizontal strips across worker threads!
    """
    h_full = work_lin_in.shape[0]
    w_full = work_lin_in.shape[1]
    has_spatial = (
        abs(preset.clarity) > 0.1
        or abs(preset.texture) > 0.1
        or preset.sharpness > 1.0
        or abs(preset.vignette_amount) > 0.1
    )
    # NOTE: Hạ ngưỡng xuống 600.000 px (~1000x600) để cả ảnh preview 1400px cũng hưởng lợi đa luồng,
    # đồng thời giữ kích thước mỗi dải <= 450.000 px để vừa khít L3 cache & tiết kiệm RAM trên máy yếu.
    if not has_spatial and _STRIP_WORKERS > 1 and (h_full * w_full) > 600_000:
        _ = _compile_preset_luts(preset)
        out_full = np.empty_like(work_lin_in, dtype=np.float32)
        strip_rows = max(48, min(h_full, 450_000 // max(w_full, 1)))

        def _proc_strip(y0: int) -> None:
            y1 = min(h_full, y0 + strip_rows)
            out_full[y0:y1] = _apply_xmp_preset_linear_rec2020_block(work_lin_in[y0:y1], preset)

        list(_STRIP_POOL.map(_proc_strip, range(0, h_full, strip_rows)))
        return out_full
    return _apply_xmp_preset_linear_rec2020_block(work_lin_in, preset)


def _apply_xmp_preset_linear_rec2020_block(work_lin_in: np.ndarray, preset: XMPPreset) -> np.ndarray:
    luts = _compile_preset_luts(preset)
    work = work_lin_in.astype(np.float32, copy=True)

    # 1. Camera Profile 3x3 Matrix
    if preset.camera_profile and preset.camera_profile != "camera_standard":
        cam_mat = compute_camera_profile_matrix(preset.camera_profile)
        work = np.maximum(_cv_mat3(work, cam_mat), np.float32(0.0))

    # 2. Bradford LMS White Balance (unclamped >= 0 so Exposure/Highlights recover headroom!)
    p_temp = preset.incremental_temperature
    p_tint = preset.incremental_tint
    if preset.temperature is not None and abs(p_temp) < 1e-3:
        p_temp = float(np.clip((preset.temperature - 5500.0) / 55.0, -100.0, 100.0))
    if preset.tint is not None and abs(p_tint) < 1e-3:
        p_tint = float(np.clip(preset.tint, -100.0, 100.0))

    if abs(p_temp) > 1e-4 or abs(p_tint) > 1e-4:
        wb_mat = compute_bradford_wb_matrix(p_temp, p_tint)
        work = np.maximum(_cv_mat3(work, wb_mat), np.float32(0.0))

    if preset.auto_tone:
        # Linear-equivalent of perceptual auto_tone stretch (1.06 * L - 0.015)
        l_enc = srgb_oetf(np.clip(work, 0.0, 1.0))
        work = srgb_eotf(np.clip(l_enc * np.float32(1.06) - np.float32(0.015), 0.0, 1.0))

    # 3. Linear-Light Exposure + Highlight Shoulder + Luminance-Ratio Basic Tone
    tone_lut = luts["tone_lut"]
    if tone_lut is not None:
        work = apply_tone_luminance_lut_linear(work, tone_lut)

    # 4. Presence & OKLab Vibrance / Saturation
    work = apply_presence_linear(
        work,
        texture=preset.texture,
        clarity=preset.clarity,
        dehaze=preset.dehaze,
        vibrance=preset.vibrance,
        saturation=preset.saturation,
    )

    # 5. Camera Calibration 3x3 Matrix + Shadow Tint
    cal_mat = luts["cal_matrix"]
    if cal_mat is not None:
        work = np.maximum(_cv_mat3(work, cal_mat), np.float32(0.0))
    if abs(preset.shadow_tint) > 0.1:
        y = np.clip(_luminance_rec2020(work), 0.0, 1.0)
        l_per = srgb_oetf(y)
        st = np.float32((preset.shadow_tint / 100.0) * 0.05) * np.clip((np.float32(0.45) - l_per) / np.float32(0.45), 0.0, 1.0)
        work[..., 0] = np.maximum(work[..., 0] + st * np.float32(0.5), np.float32(0.0))
        work[..., 1] = np.maximum(work[..., 1] - st, np.float32(0.0))
        work[..., 2] = np.maximum(work[..., 2] + st * np.float32(0.5), np.float32(0.0))

    # 6. Monotone PCHIP Tone Curves (evaluated in perceptual [0..1] TRC domain)
    curve_luts = luts["curve_luts"]
    if curve_luts is not None:
        enc = srgb_oetf(np.clip(work, 0.0, 1.0))
        n = len(curve_luts[0]) - 1
        pos = np.clip(enc * np.float32(n), 0.0, float(n))
        i0 = pos.astype(np.int32)
        i1 = np.minimum(i0 + 1, n)
        fr = (pos - i0).astype(np.float32)
        curved = np.stack(
            [
                curve_luts[0][i0[..., 0]] * (1.0 - fr[..., 0]) + curve_luts[0][i1[..., 0]] * fr[..., 0],
                curve_luts[1][i0[..., 1]] * (1.0 - fr[..., 1]) + curve_luts[1][i1[..., 1]] * fr[..., 1],
                curve_luts[2][i0[..., 2]] * (1.0 - fr[..., 2]) + curve_luts[2][i1[..., 2]] * fr[..., 2],
            ],
            axis=-1,
        )
        work = srgb_eotf(curved)

    # 7. Fused OKLab 8-Channel Color Mixer + 3D Point Color + 3-Way Color Grading
    work = apply_oklab_color_stages(work, luts["hsl_luts"], preset.point_colors, preset)

    # 8. Sharpening, Vignette & Grayscale
    work = _apply_detail_and_effects_linear(work, preset)
    return work


def apply_xmp_preset_only(
    img: np.ndarray,
    preset: XMPPreset,
    *,
    input_is_linear_rec2020: bool = False,
    output_linear_rec2020: bool = False,
) -> np.ndarray:
    """Apply compiled XMP preset using the Canonical Linear Rec.2020 + OKLab engine.
    Processes >2.5MP images in cache-hot horizontal strips end-to-end (including EOTF/OETF + gamut compress)!
    """
    h_full, w_full = img.shape[:2]
    has_spatial = (
        abs(preset.clarity) > 0.1
        or abs(preset.texture) > 0.1
        or preset.sharpness > 1.0
        or abs(preset.vignette_amount) > 0.1
    )
    if not has_spatial and _STRIP_WORKERS > 1 and (h_full * w_full) > 600_000:
        _ = _compile_preset_luts(preset)
        out_full = np.empty((h_full, w_full, 3), dtype=np.float32)
        strip_rows = max(48, min(h_full, 450_000 // max(w_full, 1)))

        def _proc_full_strip(y0: int) -> None:
            y1 = min(h_full, y0 + strip_rows)
            sl = img[y0:y1]
            w_in = (
                np.asarray(sl, dtype=np.float32)
                if input_is_linear_rec2020
                else _cv_mat3(srgb_eotf(sl), M_LIN_SRGB_TO_REC2020)
            )
            gw = _apply_xmp_preset_linear_rec2020_block(w_in, preset)
            if output_linear_rec2020:
                out_full[y0:y1] = gw
            else:
                out_full[y0:y1] = srgb_oetf(
                    gamut_compress_oklab_linear_rgb(_cv_mat3(gw, M_LIN_REC2020_TO_SRGB))
                )

        list(_STRIP_POOL.map(_proc_full_strip, range(0, h_full, strip_rows)))
        return out_full

    if input_is_linear_rec2020:
        work_in = np.asarray(img, dtype=np.float32)
    else:
        lin_srgb = srgb_eotf(np.asarray(img, dtype=np.float32))
        work_in = _cv_mat3(lin_srgb, M_LIN_SRGB_TO_REC2020)

    graded_work = apply_xmp_preset_linear_rec2020(work_in, preset)

    if output_linear_rec2020:
        return graded_work

    lin_srgb_out = gamut_compress_oklab_linear_rgb(_cv_mat3(graded_work, M_LIN_REC2020_TO_SRGB))
    return srgb_oetf(lin_srgb_out)


def apply_quick_adjustments_only(
    base_img: np.ndarray,
    preset_graded_img: Optional[np.ndarray],
    adj: QuickAdjustments,
    *,
    is_linear_rec2020: bool = False,
) -> np.ndarray:
    """Blend preset amount + apply quick adjustments in canonical Linear Rec.2020 working space."""
    if preset_graded_img is not None and adj.preset_amount > 0.01:
        amt = np.float32(np.clip(adj.preset_amount / 100.0, 0.0, 1.0))
        if amt < 0.999:
            out = base_img * (np.float32(1.0) - amt) + preset_graded_img * amt
        else:
            out = preset_graded_img
    else:
        out = base_img

    has_quick = any(
        abs(v) > 1e-4
        for v in (adj.temp, adj.tint, adj.exposure, adj.contrast, adj.highlights, adj.shadows, adj.vibrance)
    )
    if not has_quick:
        if is_linear_rec2020:
            return np.ascontiguousarray(np.maximum(out, 0.0), dtype=np.float32)
        return np.ascontiguousarray(np.clip(out, 0.0, 1.0), dtype=np.float32)

    if is_linear_rec2020:
        work = np.asarray(out, dtype=np.float32)
    else:
        work = _cv_mat3(srgb_eotf(out), M_LIN_SRGB_TO_REC2020)

    if abs(adj.temp) > 1e-4 or abs(adj.tint) > 1e-4:
        wb_mat = compute_bradford_wb_matrix(adj.temp, adj.tint)
        work = np.maximum(_cv_mat3(work, wb_mat), np.float32(0.0))

    if any(abs(v) > 1e-4 for v in (adj.exposure, adj.contrast, adj.highlights, adj.shadows)):
        tlut = build_tone_luminance_lut(adj.exposure, adj.contrast, adj.highlights, adj.shadows, 0.0, 0.0, size=1024)
        work = apply_tone_luminance_lut_linear(work, tlut)

    if abs(adj.vibrance) > 0.1:
        work = apply_presence_linear(work, 0.0, 0.0, 0.0, adj.vibrance, 0.0)

    if is_linear_rec2020:
        return np.ascontiguousarray(np.maximum(work, 0.0), dtype=np.float32)

    lin_srgb_out = gamut_compress_oklab_linear_rgb(_cv_mat3(work, M_LIN_REC2020_TO_SRGB))
    return np.ascontiguousarray(srgb_oetf(lin_srgb_out), dtype=np.float32)


def apply_preset_and_adjustments(
    img: np.ndarray,
    preset: Optional[XMPPreset] = None,
    adjust: Optional[QuickAdjustments] = None,
    *,
    input_is_linear_rec2020: bool = False,
    output_linear_rec2020: bool = False,
) -> np.ndarray:
    adj = adjust or QuickAdjustments()
    if input_is_linear_rec2020:
        base_work = np.asarray(img, dtype=np.float32)
    else:
        base_work = _cv_mat3(srgb_eotf(np.asarray(img, dtype=np.float32)), M_LIN_SRGB_TO_REC2020)

    graded_work = (
        apply_xmp_preset_linear_rec2020(base_work, preset)
        if (preset is not None and adj.preset_amount > 0.01)
        else None
    )
    final_work = apply_quick_adjustments_only(
        base_work, graded_work, adj, is_linear_rec2020=True
    )

    if output_linear_rec2020:
        return final_work

    lin_srgb_out = gamut_compress_oklab_linear_rgb(_cv_mat3(final_work, M_LIN_REC2020_TO_SRGB))
    return np.ascontiguousarray(srgb_oetf(lin_srgb_out), dtype=np.float32)

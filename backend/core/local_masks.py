"""Non-destructive local masking engine (Radial, Rectangle, Linear Gradient) for mgPhoto.

Upgraded in v2.0 to share the EXACT same Canonical Linear Rec.2020 + OKLab color semantics
as global adjustments and the WebGL2 GLSL 3.00 fragment shader:
  - Bradford LMS Chromatic Adaptation White Balance in Linear Rec.2020
  - True linear-light Exposure (`2^EV`) with smooth highlight roll-off + luminance-ratio
    Contrast, Highlights, Shadows, Whites, and Blacks
  - Perceptual OKLab Hue rotation, Vibrance (with skin protection), and Saturation
  - Linear-light Color Overlay tinting (distinct from visualization overlay!)
  - Resolution-normalized local Texture, Clarity, and Sharpness
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from .color_engine import (
    _cv_mat3,
    _luminance_rec2020,
    apply_tone_luminance_lut_linear,
    build_tone_luminance_lut,
    compute_bradford_wb_matrix,
    linear_rec2020_to_oklab,
    oklab_to_linear_rec2020,
)
from .icc_manager import (
    M_LIN_REC2020_TO_SRGB,
    M_LIN_SRGB_TO_REC2020,
    gamut_compress_oklab_linear_rgb,
    srgb_eotf,
    srgb_oetf,
)


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    span = max(edge1 - edge0, 1e-6)
    t = np.clip((x - edge0) / span, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _hex_to_linear_rec2020(hex_color: str) -> np.ndarray:
    s = (hex_color or "#3B82F6").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        srgb = np.array([[[0.231, 0.510, 0.965]]], dtype=np.float32)
    else:
        try:
            srgb = np.array(
                [[[int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0]]],
                dtype=np.float32,
            )
        except ValueError:
            srgb = np.array([[[0.231, 0.510, 0.965]]], dtype=np.float32)
    return _cv_mat3(srgb_eotf(srgb), M_LIN_SRGB_TO_REC2020)[0, 0]


def compute_mask_coverage(
    mask: Dict[str, Any],
    height: int,
    width: int,
    u_grid: Optional[np.ndarray] = None,
    v_grid: Optional[np.ndarray] = None,
) -> np.ndarray:
    """Compute float32 [0..1] coverage map for a single LocalMask at (height, width)."""
    if u_grid is None or v_grid is None:
        u = (np.arange(width, dtype=np.float32) + 0.5) / float(max(width, 1))
        v = (np.arange(height, dtype=np.float32) + 0.5) / float(max(height, 1))
        u_grid, v_grid = np.meshgrid(u, v)

    mtype = str(mask.get("type", "radial")).lower()
    geom = mask.get("geometry") or {}
    feather = float(np.clip(float(mask.get("feather", 50.0)) / 100.0, 0.001, 1.0))
    opacity = float(np.clip(float(mask.get("opacity", 100.0)) / 100.0, 0.0, 1.0))
    inverted = bool(mask.get("inverted", False))
    aspect = float(width) / float(max(height, 1))

    if mtype == "linear":
        x1 = float(geom.get("x1", 0.5))
        y1 = float(geom.get("y1", 0.15))
        x2 = float(geom.get("x2", 0.5))
        y2 = float(geom.get("y2", 0.75))
        vx = (x2 - x1) * aspect
        vy = y2 - y1
        len2 = max(vx * vx + vy * vy, 1e-6)
        t = ((u_grid - x1) * aspect * vx + (v_grid - y1) * vy) / len2
        hw = 0.5 * feather
        cov = 1.0 - _smoothstep(0.5 - hw, 0.5 + hw, t)
    else:
        cx = float(geom.get("cx", 0.5))
        cy = float(geom.get("cy", 0.5))
        rx = max(float(geom.get("rx", 0.22)), 1e-4)
        ry = max(float(geom.get("ry", 0.22)), 1e-4)
        rot_rad = math.radians(float(geom.get("rotation", 0.0)))
        cos_r = math.cos(rot_rad)
        sin_r = math.sin(rot_rad)

        dx = (u_grid - cx) * aspect
        dy = v_grid - cy
        lx = dx * cos_r + dy * sin_r
        ly = -dx * sin_r + dy * cos_r

        hx = max(rx * aspect, 1e-4)
        hy = max(ry, 1e-4)
        if mtype == "rectangle":
            d = np.maximum(np.abs(lx) / hx, np.abs(ly) / hy)
        else:
            d = np.hypot(lx / hx, ly / hy)

        inner = max(0.0, 1.0 - feather)
        cov = 1.0 - _smoothstep(inner, 1.0, d)

    if inverted:
        cov = 1.0 - cov

    return np.clip(cov * opacity, 0.0, 1.0).astype(np.float32)


def _has_active_adjustments(adj: Dict[str, Any]) -> bool:
    for key in (
        "exposure",
        "contrast",
        "highlights",
        "shadows",
        "whites",
        "blacks",
        "temp",
        "tint",
        "hue",
        "saturation",
        "vibrance",
        "color_overlay_amount",
        "texture",
        "clarity",
        "sharpness",
    ):
        if abs(float(adj.get(key, 0.0) or 0.0)) > 1e-4:
            return True
    return False


def apply_local_masks(
    rgb_f32: np.ndarray,
    masks: Optional[List[Dict[str, Any]]],
    *,
    is_linear_rec2020: bool = False,
) -> np.ndarray:
    """Apply all enabled local masks sequentially in canonical Linear Rec.2020 working space."""
    if not masks:
        return rgb_f32

    active_masks = [
        m
        for m in masks
        if m
        and bool(m.get("enabled", True))
        and bool(m.get("visible", True))
        and float(m.get("opacity", 100.0)) > 0.05
        and _has_active_adjustments(m.get("adjustments") or {})
    ]
    if not active_masks:
        return rgb_f32

    h, w = rgb_f32.shape[:2]
    res_scale = max(0.35, max(h, w) / 1400.0)
    u = (np.arange(w, dtype=np.float32) + 0.5) / float(max(w, 1))
    v = (np.arange(h, dtype=np.float32) + 0.5) / float(max(h, 1))
    u_grid, v_grid = np.meshgrid(u, v)

    if is_linear_rec2020:
        out = np.asarray(rgb_f32, dtype=np.float32).copy()
    else:
        out = _cv_mat3(srgb_eotf(np.asarray(rgb_f32, dtype=np.float32)), M_LIN_SRGB_TO_REC2020)

    for mask in active_masks:
        cov = compute_mask_coverage(mask, h, w, u_grid=u_grid, v_grid=v_grid)
        if float(np.max(cov)) <= 0.0005:
            continue

        adj = mask.get("adjustments") or {}
        c = out.copy()

        # 1. Bradford LMS White Balance (Temp & Tint)
        temp = float(adj.get("temp", 0.0))
        tint = float(adj.get("tint", 0.0))
        if abs(temp) > 0.1 or abs(tint) > 0.1:
            wb_mat = compute_bradford_wb_matrix(temp, tint)
            c = np.maximum(_cv_mat3(c, wb_mat), np.float32(0.0))

        # 2. Linear-Light Exposure, Contrast, Highlights, Shadows, Whites, Blacks
        exp_ev = float(adj.get("exposure", 0.0))
        ct = float(adj.get("contrast", 0.0))
        hl = float(adj.get("highlights", 0.0))
        sh = float(adj.get("shadows", 0.0))
        wh = float(adj.get("whites", 0.0))
        bl = float(adj.get("blacks", 0.0))
        if any(abs(v) > 1e-4 for v in (exp_ev, ct, hl, sh, wh, bl)):
            tlut = build_tone_luminance_lut(exp_ev, ct, hl, sh, wh, bl, size=512)
            c = apply_tone_luminance_lut_linear(c, tlut)

        # 3. OKLab Hue Shift, Vibrance, and Saturation
        hue_deg = float(adj.get("hue", 0.0))
        vib = float(adj.get("vibrance", 0.0))
        sat = float(adj.get("saturation", 0.0))
        if abs(hue_deg) > 0.1 or abs(vib) > 0.1 or abs(sat) > 0.1:
            lab = linear_rec2020_to_oklab(c)
            a_ch = lab[..., 1]
            b_ch = lab[..., 2]
            chroma = np.hypot(a_ch, b_ch)

            if abs(hue_deg) > 0.1:
                rad = np.float32(math.radians(hue_deg))
                cos_h = np.cos(rad)
                sin_h = np.sin(rad)
                a_new = a_ch * cos_h - b_ch * sin_h
                b_new = a_ch * sin_h + b_ch * cos_h
                a_ch, b_ch = a_new, b_new

            scale = np.ones_like(chroma, dtype=np.float32)
            if abs(vib) > 0.1:
                v_f = float(np.clip(vib, -100.0, 100.0)) / 100.0
                norm_c = np.clip(chroma / np.float32(0.28), 0.0, 1.0)
                w_vib = (np.float32(1.0) - norm_c) * (np.float32(1.0) - np.float32(0.35) * norm_c)
                scale = scale * np.maximum(np.float32(0.0), np.float32(1.0) + np.float32(v_f * 0.75) * w_vib)

            if abs(sat) > 0.1:
                s_f = float(np.clip(sat, -100.0, 100.0)) / 100.0
                scale = scale * np.maximum(np.float32(0.0), np.float32(1.0 + s_f))

            lab[..., 1] = a_ch * scale
            lab[..., 2] = b_ch * scale
            c = oklab_to_linear_rec2020(lab)

        # 4. Real Color Overlay (blended cleanly in linear working space)
        ov_amt = float(np.clip(float(adj.get("color_overlay_amount", 0.0)) / 100.0, 0.0, 1.0))
        if ov_amt > 1e-4:
            ov_lin = _hex_to_linear_rec2020(str(adj.get("color_overlay", "#3B82F6")))
            blend = np.float32(ov_amt * 0.65)
            # Luminance-modulated tint blend keeps surface shading & texture alive under color overlay
            y_c = np.clip(_luminance_rec2020(c), 0.05, 1.5)[..., None]
            tinted = ov_lin[None, None, :] * (np.float32(0.35) + np.float32(0.65) * y_c)
            c = np.maximum(c * (np.float32(1.0) - blend) + tinted * blend, np.float32(0.0))

        # 5. Resolution-Normalized Local Detail (Texture, Clarity, Sharpness)
        tex = float(adj.get("texture", 0.0)) / 100.0
        cla = float(adj.get("clarity", 0.0)) / 100.0
        shp = float(adj.get("sharpness", 0.0)) / 150.0
        if abs(tex) > 1e-4 or abs(cla) > 1e-4 or shp > 1e-4:
            y = np.clip(_luminance_rec2020(c), 0.0, 2.0)
            l_per = srgb_oetf(np.clip(y, 0.0, 1.0))
            l_delta = np.zeros_like(l_per)
            if abs(cla) > 1e-4:
                bw = cv2.GaussianBlur(l_per, (0, 0), sigmaX=max(1.2, 2.4 * res_scale))
                mid_m = np.float32(4.0) * l_per * (np.float32(1.0) - l_per)
                l_delta += (l_per - bw) * np.float32(cla * 0.60) * mid_m
            if abs(tex) > 1e-4:
                bt = cv2.GaussianBlur(l_per, (0, 0), sigmaX=max(0.7, 1.1 * res_scale))
                l_delta += (l_per - bt) * np.float32(tex * 0.45)
            if shp > 1e-4:
                bs = cv2.GaussianBlur(l_per, (0, 0), sigmaX=max(0.5, 0.9 * res_scale))
                l_delta += (l_per - bs) * np.float32(shp * 0.80)
            l_new = np.clip(l_per + l_delta, 0.0, 1.0)
            y_new = srgb_eotf(l_new)
            gain = (y_new / np.maximum(y, np.float32(1e-4)))[..., None]
            c = np.maximum(c * gain, np.float32(0.0))

        cov3 = cov[..., None]
        out = np.maximum(out * (np.float32(1.0) - cov3) + c * cov3, np.float32(0.0))

    if is_linear_rec2020:
        return out.astype(np.float32, copy=False)

    lin_srgb_out = gamut_compress_oklab_linear_rgb(_cv_mat3(out, M_LIN_REC2020_TO_SRGB))
    return np.ascontiguousarray(srgb_oetf(lin_srgb_out), dtype=np.float32)

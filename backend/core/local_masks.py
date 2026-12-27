"""Non-destructive local masking engine (Radial, Rectangle, Linear Gradient) for mgPhoto.

Mathematically aligned with the WebGL2 GLSL 3.00 shader in `src/engine/webglColorEngine.ts`
so live GPU preview and full-resolution CPU export produce consistent results.

Blend order & opacity behavior:
  - Masks are evaluated sequentially in list order (masks[0], masks[1], ...) AFTER global
    Lightroom XMP & 3D LUT adjustments.
  - For each enabled & visible mask with opacity > 0:
      1. Compute analytic soft coverage cov in [0, 1] using smoothstep falloff controlled
         by `feather` (0..100), in aspect-corrected normalized [0..1] image coordinates.
      2. If `inverted` is True, replace cov with (1.0 - cov).
      3. Multiply cov by (opacity / 100.0).
      4. Apply local tonal, color, color-overlay, and detail adjustments to pixels where
         cov > 0 and alpha-blend: out = base * (1 - cov) + adjusted * cov.
  - The UI visualization overlay (`show_overlay`) is NEVER baked into rendered pixels.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    span = max(edge1 - edge0, 1e-6)
    t = np.clip((x - edge0) / span, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _hex_to_rgb01(hex_color: str) -> Tuple[float, float, float]:
    s = (hex_color or "#3B82F6").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        return (0.231, 0.510, 0.965)
    try:
        r = int(s[0:2], 16) / 255.0
        g = int(s[2:4], 16) / 255.0
        b = int(s[4:6], 16) / 255.0
        return (r, g, b)
    except ValueError:
        return (0.231, 0.510, 0.965)


def _rgb_to_hsv_np(rgb: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    d = maxc - minc
    h = np.zeros_like(maxc)
    nz = d > 1e-6
    rm = nz & (maxc == r)
    gm = nz & (maxc == g) & (~rm)
    bm = nz & (~rm) & (~gm)
    h[rm] = ((g[rm] - b[rm]) / d[rm]) % 6.0
    h[gm] = ((b[gm] - r[gm]) / d[gm]) + 2.0
    h[bm] = ((r[bm] - g[bm]) / d[bm]) + 4.0
    h = (h / 6.0) % 1.0
    s = np.where(maxc > 1e-6, d / np.maximum(maxc, 1e-6), 0.0)
    return h, s, maxc


def _hsv_to_rgb_np(h: np.ndarray, s: np.ndarray, v: np.ndarray) -> np.ndarray:
    h6 = (h % 1.0) * 6.0
    r = np.clip(np.abs(h6 - 3.0) - 1.0, 0.0, 1.0)
    g = np.clip(2.0 - np.abs(h6 - 2.0), 0.0, 1.0)
    b = np.clip(2.0 - np.abs(h6 - 4.0), 0.0, 1.0)
    rgb = np.stack([r, g, b], axis=-1)
    return (v[..., None] * (1.0 + (rgb - 1.0) * s[..., None])).astype(np.float32)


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
) -> np.ndarray:
    """Apply all enabled local masks sequentially to a float32 RGB image in [0..1]."""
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
    u = (np.arange(w, dtype=np.float32) + 0.5) / float(max(w, 1))
    v = (np.arange(h, dtype=np.float32) + 0.5) / float(max(h, 1))
    u_grid, v_grid = np.meshgrid(u, v)

    out = rgb_f32.astype(np.float32, copy=True)

    for mask in active_masks:
        cov = compute_mask_coverage(mask, h, w, u_grid=u_grid, v_grid=v_grid)
        if float(np.max(cov)) <= 0.0005:
            continue

        adj = mask.get("adjustments") or {}
        c = out.copy()

        # 1. White Balance (Temp & Tint)
        temp = float(adj.get("temp", 0.0)) / 100.0
        tint = float(adj.get("tint", 0.0)) / 100.0
        if abs(temp) > 1e-4 or abs(tint) > 1e-4:
            gains = np.array(
                [
                    1.0 + temp * 0.18 + tint * 0.06,
                    1.0 - tint * 0.12,
                    1.0 - temp * 0.18 + tint * 0.06,
                ],
                dtype=np.float32,
            )
            c = np.clip(c * gains[None, None, :], 0.0, 1.0)

        # 2. Exposure
        exp_ev = float(adj.get("exposure", 0.0))
        if abs(exp_ev) > 1e-4:
            c = np.clip(c * np.float32(2.0 ** exp_ev), 0.0, 1.0)

        # 3. Contrast
        contrast = float(adj.get("contrast", 0.0)) / 100.0
        if abs(contrast) > 1e-4:
            c = np.clip((c - 0.5) * (1.0 + contrast * 0.65) + 0.5, 0.0, 1.0)

        # 4. Highlights, Shadows, Whites, Blacks
        hl = float(adj.get("highlights", 0.0)) / 100.0
        sh = float(adj.get("shadows", 0.0)) / 100.0
        wh = float(adj.get("whites", 0.0)) / 100.0
        bl = float(adj.get("blacks", 0.0)) / 100.0
        if abs(hl) > 1e-4 or abs(sh) > 1e-4 or abs(wh) > 1e-4 or abs(bl) > 1e-4:
            lum = 0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2]
            w_hl = _smoothstep(0.45, 0.95, lum)
            w_sh = 1.0 - _smoothstep(0.05, 0.55, lum)
            w_wh = _smoothstep(0.70, 1.0, lum)
            w_bl = 1.0 - _smoothstep(0.0, 0.30, lum)
            delta = hl * 0.30 * w_hl + sh * 0.35 * w_sh + wh * 0.25 * w_wh + bl * 0.25 * w_bl
            c = np.clip(c + delta[..., None], 0.0, 1.0)

        # 5. Hue Shift
        hue_deg = float(adj.get("hue", 0.0))
        if abs(hue_deg) > 0.1:
            hh, ss, vv = _rgb_to_hsv_np(c)
            hh = (hh + hue_deg / 360.0) % 1.0
            c = np.clip(_hsv_to_rgb_np(hh, ss, vv), 0.0, 1.0)

        # 6. Vibrance & Saturation
        vib = float(adj.get("vibrance", 0.0)) / 100.0
        sat = float(adj.get("saturation", 0.0)) / 100.0
        if abs(vib) > 1e-4 or abs(sat) > 1e-4:
            lum = (0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2])[..., None]
            if abs(vib) > 1e-4:
                mx = np.max(c, axis=-1, keepdims=True)
                mn = np.min(c, axis=-1, keepdims=True)
                sat_est = (mx - mn) / np.maximum(mx, 1e-5)
                w_vib = (1.0 - sat_est) * (1.0 - 0.35 * sat_est)
                c = np.clip(lum + (c - lum) * (1.0 + vib * 0.65 * w_vib), 0.0, 1.0)
            if abs(sat) > 1e-4:
                c = np.clip(lum + (c - lum) * (1.0 + sat), 0.0, 1.0)

        # 7. Real Color Overlay (color picker tint applied to photo)
        ov_amt = float(np.clip(float(adj.get("color_overlay_amount", 0.0)) / 100.0, 0.0, 1.0))
        if ov_amt > 1e-4:
            ov_rgb = np.array(_hex_to_rgb01(str(adj.get("color_overlay", "#3B82F6"))), dtype=np.float32)
            blend = ov_amt * 0.65
            c = np.clip(c * (1.0 - blend) + ov_rgb[None, None, :] * blend, 0.0, 1.0)

        # 8. Local Detail: Texture, Clarity, Sharpness
        tex = float(adj.get("texture", 0.0)) / 100.0
        cla = float(adj.get("clarity", 0.0)) / 100.0
        shp = float(adj.get("sharpness", 0.0)) / 150.0
        if abs(tex) > 1e-4 or abs(cla) > 1e-4 or shp > 1e-4:
            blur_wide = cv2.GaussianBlur(c, (0, 0), sigmaX=2.2)
            diff_wide = c - blur_wide
            if abs(cla) > 1e-4:
                l_now = (0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2])[..., None]
                mid_mask = 4.0 * l_now * (1.0 - l_now)
                c = np.clip(c + diff_wide * (cla * 0.65) * mid_mask, 0.0, 1.0)
            if abs(tex) > 1e-4:
                c = np.clip(c + diff_wide * (tex * 0.45), 0.0, 1.0)
            if shp > 1e-4:
                blur_fine = cv2.GaussianBlur(c, (0, 0), sigmaX=0.9)
                c = np.clip(c + (c - blur_fine) * (shp * 0.85), 0.0, 1.0)

        cov3 = cov[..., None]
        out = np.clip(out * (1.0 - cov3) + c * cov3, 0.0, 1.0)

    return out

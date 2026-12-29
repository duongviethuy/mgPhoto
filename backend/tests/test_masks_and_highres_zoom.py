"""Automated tests for Part A (Local Masking) and Part B (Resolution-Aware High-Res Zoom)."""

from __future__ import annotations

import io
import sys
from pathlib import Path

_BACKEND_DIR = str(Path(__file__).resolve().parents[1])
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

import cv2
import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from core.local_masks import apply_local_masks, compute_mask_coverage
from main import (
    AdjustPayload,
    BeautyPayload,
    EnhancePayload,
    LocalMaskPayload,
    MaskAdjustmentsPayload,
    MaskGeometryPayload,
    _process_single_image,
    app,
)


def _make_mask(
    mtype: str = "radial",
    *,
    cx: float = 0.5,
    cy: float = 0.5,
    rx: float = 0.25,
    ry: float = 0.25,
    rotation: float = 0.0,
    x1: float = 0.0,
    y1: float = 0.5,
    x2: float = 1.0,
    y2: float = 0.5,
    feather: float = 50.0,
    opacity: float = 100.0,
    inverted: bool = False,
    enabled: bool = True,
    visible: bool = True,
    show_overlay: bool = True,
    **adj_overrides,
):
    adj = {
        "exposure": 0.0,
        "contrast": 0.0,
        "highlights": 0.0,
        "shadows": 0.0,
        "whites": 0.0,
        "blacks": 0.0,
        "temp": 0.0,
        "tint": 0.0,
        "hue": 0.0,
        "saturation": 0.0,
        "vibrance": 0.0,
        "color_overlay": "#3B82F6",
        "color_overlay_amount": 0.0,
        "texture": 0.0,
        "clarity": 0.0,
        "sharpness": 0.0,
    }
    adj.update(adj_overrides)
    return {
        "id": "m1",
        "name": "Test Mask",
        "type": mtype,
        "enabled": enabled,
        "visible": visible,
        "inverted": inverted,
        "opacity": opacity,
        "feather": feather,
        "show_overlay": show_overlay,
        "geometry": {
            "cx": cx,
            "cy": cy,
            "rx": rx,
            "ry": ry,
            "rotation": rotation,
            "x1": x1,
            "y1": y1,
            "x2": x2,
            "y2": y2,
        },
        "adjustments": adj,
    }


def test_radial_rectangle_linear_masks_and_feather():
    base = np.full((200, 300, 3), 0.4, dtype=np.float32)

    # Radial mask: center brightened by +1.0 EV in linear light (srgb_oetf(2 * srgb_eotf(0.4)) ≈ 0.5523), corner untouched
    radial = _make_mask("radial", cx=0.5, cy=0.5, rx=0.2, ry=0.2, feather=20, exposure=1.0)
    out_r = apply_local_masks(base, [radial])
    assert 0.53 < out_r[100, 150, 0] < 0.58
    assert abs(float(out_r[5, 5, 0]) - 0.4) < 1e-4

    # Feather comparison: feather=0 has sharper transition than feather=100
    cov_sharp = compute_mask_coverage(_make_mask("radial", feather=0), 200, 300)
    cov_soft = compute_mask_coverage(_make_mask("radial", feather=100), 200, 300)
    # Halfway from center to edge (r ~ 0.5): sharp is still 1.0, soft is already attenuated
    assert cov_sharp[100, 188] > 0.99
    assert 0.2 < cov_soft[100, 188] < 0.8

    # Rectangle mask: inside brightened (+1 EV linear), outside untouched
    rect = _make_mask("rectangle", cx=0.5, cy=0.5, rx=0.2, ry=0.2, feather=0, exposure=1.0)
    out_rect = apply_local_masks(base, [rect])
    assert 0.53 < out_rect[100, 150, 0] < 0.58
    assert abs(float(out_rect[5, 5, 0]) - 0.4) < 1e-4

    # Linear gradient mask: left side (x=0.05) affected, right side (x=0.95) untouched
    lin = _make_mask("linear", x1=0.1, y1=0.5, x2=0.9, y2=0.5, feather=100, exposure=1.0)
    out_lin = apply_local_masks(base, [lin])
    assert 0.53 < out_lin[100, 10, 0] < 0.58
    assert abs(float(out_lin[100, 290, 0]) - 0.4) < 1e-4
    assert 0.44 < out_lin[100, 150, 0] < 0.52


def test_invert_opacity_overlap_and_color_overlay():
    base = np.full((120, 120, 3), 0.4, dtype=np.float32)

    # Invert: corner brightened (+1 EV linear), center untouched
    inv = _make_mask("radial", cx=0.5, cy=0.5, rx=0.2, ry=0.2, feather=0, inverted=True, exposure=1.0)
    out_inv = apply_local_masks(base, [inv])
    assert abs(float(out_inv[60, 60, 0]) - 0.4) < 1e-4
    assert 0.53 < out_inv[5, 5, 0] < 0.58

    # Opacity scaling in linear light: 50% produces exact midpoint in linear radiance
    from core.icc_manager import srgb_eotf
    m100 = _make_mask("radial", cx=0.5, cy=0.5, rx=0.3, ry=0.3, feather=0, opacity=100, exposure=1.0)
    m50 = _make_mask("radial", cx=0.5, cy=0.5, rx=0.3, ry=0.3, feather=0, opacity=50, exposure=1.0)
    lin_base = float(srgb_eotf(np.array([0.4], dtype=np.float32))[0])
    lin_100 = float(srgb_eotf(apply_local_masks(base, [m100])[60:61, 60:61, 0])[0, 0])
    lin_50 = float(srgb_eotf(apply_local_masks(base, [m50])[60:61, 60:61, 0])[0, 0])
    assert abs((lin_50 - lin_base) - (lin_100 - lin_base) * 0.5) < 1e-3

    # Overlapping masks combine sequentially
    m_a = _make_mask("radial", cx=0.5, cy=0.5, rx=0.3, ry=0.3, feather=0, exposure=0.5)
    m_b = _make_mask("rectangle", cx=0.5, cy=0.5, rx=0.2, ry=0.2, feather=0, exposure=0.5)
    out_ab = apply_local_masks(base, [m_a, m_b])
    out_a = apply_local_masks(base, [m_a])
    assert out_ab[60, 60, 0] > out_a[60, 60, 0]

    # Real Color Overlay tints image while show_overlay alone NEVER alters pixels
    m_vis_only = _make_mask("radial", show_overlay=True, color_overlay="#FF0000", color_overlay_amount=0)
    assert np.allclose(apply_local_masks(base, [m_vis_only]), base, atol=1e-4)

    m_tint = _make_mask("radial", show_overlay=False, color_overlay="#FF0000", color_overlay_amount=100, feather=0)
    out_tint = apply_local_masks(base, [m_tint])
    assert out_tint[60, 60, 0] > out_tint[60, 60, 2] + 0.18


def test_mask_crop_rotate_and_preview_export_consistency(tmp_path: Path):
    # Create a 600x400 test image
    img = np.full((400, 600, 3), 100, dtype=np.uint8)
    img_path = tmp_path / "mask_parity.jpg"
    cv2.imwrite(str(img_path), img, [cv2.IMWRITE_JPEG_QUALITY, 98])

    mask_payload = LocalMaskPayload(
        id="m_exp",
        name="Center Lift",
        type="radial",
        enabled=True,
        visible=True,
        inverted=False,
        opacity=100.0,
        feather=30.0,
        show_overlay=True,
        geometry=MaskGeometryPayload(cx=0.5, cy=0.5, rx=0.25, ry=0.25, rotation=15.0),
        adjustments=MaskAdjustmentsPayload(exposure=1.0, temp=20.0),
    )
    adj = AdjustPayload(rotate_deg=90.0, crop_x=0.1, crop_y=0.1, crop_w=0.8, crop_h=0.8)

    prev_img, _ = _process_single_image(
        str(img_path),
        preset_id=None,
        adjust_p=adj,
        beauty_p=BeautyPayload(),
        enhance_p=EnhancePayload(),
        local_masks=[mask_payload],
        max_edge=400,
        use_cache=False,
        skip_color=False,
    )
    exp_img, _ = _process_single_image(
        str(img_path),
        preset_id=None,
        adjust_p=adj,
        beauty_p=BeautyPayload(),
        enhance_p=EnhancePayload(),
        local_masks=[mask_payload],
        max_edge=0,
        use_cache=False,
        skip_color=False,
    )
    # Center vs corner parity between preview and full-res export (+1 EV linear + warm WB)
    ph, pw = prev_img.shape[:2]
    eh, ew = exp_img.shape[:2]
    assert prev_img[ph // 2, pw // 2, 0] > prev_img[5, 5, 0] + 0.14
    assert exp_img[eh // 2, ew // 2, 0] > exp_img[5, 5, 0] + 0.14
    assert abs(float(prev_img[ph // 2, pw // 2, 0] - exp_img[eh // 2, ew // 2, 0])) < 0.03


def test_highres_zoom_endpoints_and_tile(tmp_path: Path):
    """Verify /api/image/info, /api/image/original (>3200px & native 0), and /api/image/tile."""
    # Create a 4000x3000 high-resolution test JPEG with fine checkerboard detail in center
    hi = np.full((3000, 4000, 3), 90, dtype=np.uint8)
    hi[1400:1600, 1900:2100] = (220, 180, 120)
    hi_path = tmp_path / "highres_4000x3000.jpg"
    cv2.imwrite(str(hi_path), cv2.cvtColor(hi, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 95])

    client = TestClient(app)

    # 1. /api/image/info returns exact source dimensions
    r_info = client.get("/api/image/info", params={"path": str(hi_path)})
    assert r_info.status_code == 200
    info = r_info.json()
    assert info["width"] == 4000 and info["height"] == 3000
    assert info["megapixels"] == 12.0

    # 2. Fit proxy (1200) vs high-res (3840) vs native (0 -> 4000)
    r_fit = client.get("/api/image/original", params={"path": str(hi_path), "max_edge": 1200})
    assert r_fit.status_code == 200
    im_fit = Image.open(io.BytesIO(r_fit.content))
    assert max(im_fit.size) == 1200

    r_hi = client.get("/api/image/original", params={"path": str(hi_path), "max_edge": 3840})
    assert r_hi.status_code == 200
    im_hi = Image.open(io.BytesIO(r_hi.content))
    assert max(im_hi.size) == 3840

    r_native = client.get("/api/image/original", params={"path": str(hi_path), "max_edge": 0})
    assert r_native.status_code == 200
    im_native = Image.open(io.BytesIO(r_native.content))
    assert im_native.size == (4000, 3000)

    # 3. Viewport-aware region tile endpoint
    r_tile = client.get(
        "/api/image/tile",
        params={"path": str(hi_path), "x": 0.45, "y": 0.45, "w": 0.1, "h": 0.1, "out_w": 512, "out_h": 512},
    )
    assert r_tile.status_code == 200
    im_tile = Image.open(io.BytesIO(r_tile.content))
    assert im_tile.size == (400, 300)

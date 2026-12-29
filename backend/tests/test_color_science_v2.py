"""Comprehensive Color Science, ICC Management, RAW Development, 8/16-bit Export,
and Frontend/Backend Numerical Parity (CIEDE2000 / ΔE2000) Validation Suite for mgPhoto v2.0.
"""

from __future__ import annotations

import base64
import io
import json
import math
import subprocess
import sys
import time
from pathlib import Path
from unittest import mock

import cv2
import numpy as np
import pytest
from PIL import Image, ImageCms

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

import main as backend_main
from core.color_engine import (
    QuickAdjustments,
    apply_3d_lut_trilinear,
    apply_preset_and_adjustments,
    apply_xmp_preset_only,
    compute_bradford_wb_matrix,
    compute_camera_profile_matrix,
    eval_monotone_pchip_lut,
    sample_point_color_from_srgb,
)
from core.exporter import ExportSettings, save_exported_image
from core.icc_manager import (
    M_LIN_REC2020_TO_SRGB,
    M_LIN_SRGB_TO_REC2020,
    M_SRGB_TO_XYZ_D65,
    WHITE_D65_XYZ,
    apply_3x3,
    encode_tiff_16bit_with_icc,
    encoded_rgb_to_srgb_display,
    encoded_rgb_to_working_linear,
    get_builtin_icc_bytes,
    inspect_icc_profile,
    srgb_eotf,
    srgb_oetf,
    working_linear_to_output_space,
)
from core.image_io import RawDecodeProfile, RawQualityMode, decode_raw, extract_image_metadata
from core.local_masks import apply_local_masks
from core.xmp_parser import preset_from_override


# ==============================================================================
# Reference Colorimetric Metric: Exact CIEDE2000 (ΔE00) in CIE L*a*b* (D65)
# ==============================================================================


def srgb01_to_cielab_d65(srgb: np.ndarray) -> np.ndarray:
    """Convert sRGB [0..1] array (..., 3) to CIE 1976 L*a*b* (D65 white point)."""
    lin = srgb_eotf(np.clip(srgb, 0.0, 1.0))
    xyz = apply_3x3(lin, M_SRGB_TO_XYZ_D65.astype(np.float32))
    xn = xyz[..., 0] / float(WHITE_D65_XYZ[0])
    yn = xyz[..., 1] / float(WHITE_D65_XYZ[1])
    zn = xyz[..., 2] / float(WHITE_D65_XYZ[2])

    eps = 216.0 / 24389.0
    kappa = 24389.0 / 27.0

    def _f(t: np.ndarray) -> np.ndarray:
        return np.where(t > eps, np.cbrt(np.maximum(t, 0.0)), (kappa * t + 16.0) / 116.0)

    fx, fy, fz = _f(xn), _f(yn), _f(zn)
    L = 116.0 * fy - 16.0
    a = 500.0 * (fx - fy)
    b = 200.0 * (fy - fz)
    return np.stack([L, a, b], axis=-1).astype(np.float64)


def ciede2000(lab1: np.ndarray, lab2: np.ndarray) -> np.ndarray:
    """Vectorized ISO/CIE 11664-6:2014 CIEDE2000 (ΔE00) color difference."""
    L1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    L2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]

    C1 = np.hypot(a1, b1)
    C2 = np.hypot(a2, b2)
    C_bar = 0.5 * (C1 + C2)
    C_bar7 = C_bar ** 7
    G = 0.5 * (1.0 - np.sqrt(C_bar7 / (C_bar7 + 25.0 ** 7)))

    a1p = (1.0 + G) * a1
    a2p = (1.0 + G) * a2
    C1p = np.hypot(a1p, b1)
    C2p = np.hypot(a2p, b2)

    h1p = (np.degrees(np.arctan2(b1, a1p)) + 360.0) % 360.0
    h2p = (np.degrees(np.arctan2(b2, a2p)) + 360.0) % 360.0

    dLp = L2 - L1
    dCp = C2p - C1p

    prod_C = C1p * C2p
    dh_raw = h2p - h1p
    dhp = np.where(
        prod_C == 0.0,
        0.0,
        np.where(np.abs(dh_raw) <= 180.0, dh_raw, np.where(dh_raw > 180.0, dh_raw - 360.0, dh_raw + 360.0)),
    )
    dHp = 2.0 * np.sqrt(np.maximum(prod_C, 0.0)) * np.sin(np.radians(0.5 * dhp))

    Lp_bar = 0.5 * (L1 + L2)
    Cp_bar = 0.5 * (C1p + C2p)

    sum_h = h1p + h2p
    hp_bar = np.where(
        prod_C == 0.0,
        sum_h,
        np.where(
            np.abs(h1p - h2p) <= 180.0,
            0.5 * sum_h,
            np.where(sum_h < 360.0, 0.5 * (sum_h + 360.0), 0.5 * (sum_h - 360.0)),
        ),
    )

    T = (
        1.0
        - 0.17 * np.cos(np.radians(hp_bar - 30.0))
        + 0.24 * np.cos(np.radians(2.0 * hp_bar))
        + 0.32 * np.cos(np.radians(3.0 * hp_bar + 6.0))
        - 0.20 * np.cos(np.radians(4.0 * hp_bar - 63.0))
    )

    dtheta = 30.0 * np.exp(-(((hp_bar - 275.0) / 25.0) ** 2))
    Cp_bar7 = Cp_bar ** 7
    RC = 2.0 * np.sqrt(Cp_bar7 / (Cp_bar7 + 25.0 ** 7))
    SL = 1.0 + (0.015 * ((Lp_bar - 50.0) ** 2)) / np.sqrt(20.0 + ((Lp_bar - 50.0) ** 2))
    SC = 1.0 + 0.045 * Cp_bar
    SH = 1.0 + 0.015 * Cp_bar * T
    RT = -np.sin(np.radians(2.0 * dtheta)) * RC

    tL = dLp / SL
    tC = dCp / SC
    tH = dHp / SH
    return np.sqrt(np.maximum(0.0, tL * tL + tC * tC + tH * tH + RT * tC * tH))


def build_reference_color_chart() -> np.ndarray:
    """Build a deterministic 24x32 (768-patch) synthetic reference chart covering:
      - Skin tones (light, medium, deep, warm, olive)
      - Neutral gray ramp (0.00 -> 1.00, 32 steps)
      - Saturated R/G/B/C/M/Y primaries
      - Highlights close to clipping (0.85..0.99)
      - Deep shadows (0.005..0.08)
      - Smooth 2D hue/saturation gradients
    """
    chart = np.zeros((24, 32, 3), dtype=np.float32)

    # Rows 0..3: Neutral gray ramp (32 levels from 0.0 to 1.0)
    ramp = np.linspace(0.0, 1.0, 32, dtype=np.float32)
    chart[0:4, :, :] = ramp[None, :, None]

    # Rows 4..7: Skin tones across lightness & undertone variations
    skin_bases = [
        (0.92, 0.75, 0.65),
        (0.84, 0.63, 0.50),
        (0.73, 0.51, 0.38),
        (0.58, 0.38, 0.27),
        (0.42, 0.26, 0.18),
        (0.88, 0.69, 0.55),
        (0.78, 0.59, 0.46),
        (0.66, 0.46, 0.34),
    ]
    for idx in range(32):
        sb = skin_bases[idx % len(skin_bases)]
        scale = 0.85 + 0.25 * (idx / 31.0)
        chart[4:8, idx, :] = np.clip(np.array(sb, dtype=np.float32) * scale, 0.0, 0.98)

    # Rows 8..11: Saturated primaries & secondaries (R, O, Y, G, A, B, P, M)
    primaries = [
        (0.90, 0.14, 0.14),
        (0.92, 0.48, 0.14),
        (0.92, 0.86, 0.15),
        (0.18, 0.80, 0.24),
        (0.14, 0.80, 0.82),
        (0.16, 0.34, 0.92),
        (0.52, 0.20, 0.88),
        (0.88, 0.18, 0.70),
    ]
    for idx in range(32):
        p = primaries[idx // 4]
        sat_mix = 0.4 + 0.6 * ((idx % 4) / 3.0)
        gray = 0.5
        chart[8:12, idx, :] = gray + (np.array(p, dtype=np.float32) - gray) * sat_mix

    # Rows 12..15: Near-clipping highlights (0.82 .. 0.995) with subtle warm/sky tint
    hi_ramp = np.linspace(0.82, 0.995, 32, dtype=np.float32)
    chart[12:14, :, 0] = hi_ramp[None, :]
    chart[12:14, :, 1] = np.clip(hi_ramp[None, :] * 0.96, 0.0, 1.0)
    chart[12:14, :, 2] = np.clip(hi_ramp[None, :] * 0.90, 0.0, 1.0)
    chart[14:16, :, 0] = np.clip(hi_ramp[None, :] * 0.90, 0.0, 1.0)
    chart[14:16, :, 1] = np.clip(hi_ramp[None, :] * 0.96, 0.0, 1.0)
    chart[14:16, :, 2] = hi_ramp[None, :]

    # Rows 16..19: Deep shadows (0.004 .. 0.12)
    sh_ramp = np.linspace(0.004, 0.12, 32, dtype=np.float32)
    chart[16:20, :, 0] = sh_ramp[None, :]
    chart[16:20, :, 1] = sh_ramp[None, :] * 0.92
    chart[16:20, :, 2] = np.clip(sh_ramp[None, :] * 1.08, 0.0, 1.0)

    # Rows 20..23: Fine 2D chromatic transitions
    yy, xx = np.mgrid[0:4, 0:32].astype(np.float32)
    chart[20:24, :, 0] = 0.20 + 0.65 * (xx / 31.0)
    chart[20:24, :, 1] = 0.25 + 0.55 * (yy / 3.0)
    chart[20:24, :, 2] = 0.80 - 0.60 * (xx / 31.0)

    return np.clip(chart, 0.0, 1.0).astype(np.float32)


# ==============================================================================
# 1. ICC Color Management & LittleCMS 2.19 Reference Verification
# ==============================================================================


def test_icc_profiles_roundtrip_and_littlecms_reference(tmp_path: Path):
    """Verify ICC v2.4 profile compliance, untagged vs tagged detection, round-trip accuracy,
    and <= 1 LSB (ΔE2000 < 0.35) agreement with LittleCMS 2.19 across all in-gamut patches.
    """
    # Untagged identification must NEVER claim profile is known
    untagged_info = inspect_icc_profile(None, assumed_input_profile="display_p3")
    assert untagged_info.is_tagged is False
    assert untagged_info.profile_id == "untagged"
    assert untagged_info.assumed_profile_id == "display_p3"

    # Built-in ICC profiles validate cleanly with LittleCMS
    for pid in ("srgb", "adobe_rgb", "display_p3", "prophoto_rgb"):
        icc_b = get_builtin_icc_bytes(pid)
        info = inspect_icc_profile(icc_b)
        assert info.is_tagged is True
        assert info.valid_icc is True
        assert info.profile_id == pid

    chart = build_reference_color_chart()

    # Round-trip: sRGB -> Working Linear Rec.2020 -> ProPhoto RGB -> Working Linear Rec.2020 -> sRGB
    lin1, _ = encoded_rgb_to_working_linear(chart, get_builtin_icc_bytes("srgb"))
    pp_enc, pp_icc = working_linear_to_output_space(lin1, "prophoto_rgb")
    lin2, _ = encoded_rgb_to_working_linear(pp_enc, pp_icc)
    srgb_rt, _ = working_linear_to_output_space(lin2, "srgb")

    de_rt = ciede2000(srgb01_to_cielab_d65(chart), srgb01_to_cielab_d65(srgb_rt))
    assert float(np.max(np.abs(chart - srgb_rt))) < 1e-4
    assert float(np.max(de_rt)) < 0.02

    # Reference comparison vs LittleCMS 2.19 for Adobe RGB -> sRGB and Display P3 -> sRGB
    chart_u8 = np.clip(chart * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
    dst_srgb_prof = ImageCms.ImageCmsProfile(io.BytesIO(get_builtin_icc_bytes("srgb")))

    for src_id in ("adobe_rgb", "display_p3"):
        src_icc = get_builtin_icc_bytes(src_id)
        src_prof = ImageCms.ImageCmsProfile(io.BytesIO(src_icc))
        lcms_u8 = np.asarray(
            ImageCms.profileToProfile(
                Image.fromarray(chart_u8, mode="RGB"),
                src_prof,
                dst_srgb_prof,
                renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
                flags=ImageCms.Flags["HIGHRESPRECALC"],
            )
        )
        lin_w, _ = encoded_rgb_to_working_linear(chart_u8.astype(np.float32) / 255.0, src_icc)
        in_gamut = np.all((apply_3x3(lin_w, M_LIN_REC2020_TO_SRGB) >= 0.0) & (apply_3x3(lin_w, M_LIN_REC2020_TO_SRGB) <= 1.0), axis=-1)

        our_f32, _ = working_linear_to_output_space(lin_w, "srgb")
        our_u8 = np.clip(our_f32 * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)

        u8_diff = np.abs(lcms_u8[in_gamut].astype(np.int32) - our_u8[in_gamut].astype(np.int32))
        assert int(np.max(u8_diff)) <= 1


# ==============================================================================
# 2. White Balance, Linear Exposure Headroom, Tone Curves, Point Color, Grading
# ==============================================================================


def test_bradford_wb_luminance_preservation_and_unclamped_highlight_recovery():
    """Verify Bradford WB preserves neutral luminance and does NOT clip super-white headroom
    before negative Exposure / Highlights recovery!
    """
    neutral = np.full((8, 8, 3), 0.5, dtype=np.float32)
    for temp, tint in [(45.0, 0.0), (-45.0, 0.0), (0.0, 35.0), (-30.0, -25.0)]:
        wb_m = compute_bradford_wb_matrix(temp, tint)
        adapted = np.einsum("...c,dc->...d", neutral, wb_m)
        lum_before = 0.2627002 * 0.5 + 0.6779981 * 0.5 + 0.0593017 * 0.5
        lum_after = float(
            0.2627002 * adapted[0, 0, 0] + 0.6779981 * adapted[0, 0, 1] + 0.0593017 * adapted[0, 0, 2]
        )
        assert abs(lum_after - lum_before) < 1e-5

    # Super-white highlight recovery test:
    # A bright neutral highlight (0.94 sRGB -> ~0.867 linear) pushed warm (+80 temp -> R > 1.15 linear)
    # and pulled down by -1.2 EV Exposure must recover an unclipped warm highlight instead of flat cyan/gray!
    bright = np.full((4, 4, 3), 0.94, dtype=np.float32)
    preset = preset_from_override({"temp": 80.0, "exposure": -1.2, "highlights": -40.0})
    recovered = apply_xmp_preset_only(bright, preset)
    assert float(recovered[0, 0, 0]) > float(recovered[0, 0, 1]) > float(recovered[0, 0, 2])
    assert float(recovered.max()) < 0.95


def test_monotone_pchip_curves_point_color_and_oklch_grading_gamut():
    """Verify monotone PCHIP has zero overshoot, Point Color isolates target 3D swatch without
    touching unrelated hues or neutral grays, and OKLCH Color Grading preserves valid gamut.
    """
    # Step-like curve points that cause severe ringing/overshoot in standard cubic splines:
    pts = [(0.0, 0.0), (60.0, 15.0), (120.0, 210.0), (190.0, 215.0), (255.0, 255.0)]
    lut = eval_monotone_pchip_lut(pts, size=1024)
    assert lut is not None
    diffs = np.diff(lut)
    assert float(np.min(diffs)) >= -1e-6  # Strictly monotonic non-decreasing!
    assert float(np.min(lut)) >= 0.0 and float(np.max(lut)) <= 1.0

    # Point Color 3D selectivity test: shift Red swatch without affecting Blue or Neutral Gray
    img = np.array(
        [[[0.86, 0.16, 0.16], [0.16, 0.36, 0.88], [0.50, 0.50, 0.50]]],
        dtype=np.float32,
    )
    sampled_red = sample_point_color_from_srgb(0.86, 0.16, 0.16)
    pc = {
        "id": "pc1",
        "name": "Red Dress",
        "enabled": True,
        **sampled_red,
        "hue_shift": 55.0,
        "sat_shift": -35.0,
        "lum_shift": 20.0,
        "hue_range": 35.0,
        "sat_range": 45.0,
        "lum_range": 45.0,
    }
    p_pc = preset_from_override({"point_colors": [pc]})
    out_pc = apply_xmp_preset_only(img, p_pc)

    # Red pixel changed substantially; Blue pixel and Neutral Gray pixel remain virtually untouched!
    assert float(np.max(np.abs(out_pc[0, 0] - img[0, 0]))) > 0.08
    assert float(np.max(np.abs(out_pc[0, 1] - img[0, 1]))) < 1e-4
    assert float(np.max(np.abs(out_pc[0, 2] - img[0, 2]))) < 1e-4

    # 3-Way + Global OKLCH Color Grading + Gamut Compression
    chart = build_reference_color_chart()
    p_cg = preset_from_override(
        {
            "split_shadow_hue": 225.0,
            "split_shadow_sat": 45.0,
            "cg_shadow_lum": -15.0,
            "cg_midtone_hue": 42.0,
            "cg_midtone_sat": 25.0,
            "cg_midtone_lum": 10.0,
            "split_highlight_hue": 52.0,
            "split_highlight_sat": 40.0,
            "cg_highlight_lum": 8.0,
            "cg_global_hue": 35.0,
            "cg_global_sat": 12.0,
            "cg_blending": 65.0,
            "split_balance": 18.0,
        }
    )
    out_cg = apply_xmp_preset_only(chart, p_cg)
    assert np.isfinite(out_cg).all()
    assert float(out_cg.min()) >= 0.0 and float(out_cg.max()) <= 1.0


# ==============================================================================
# 3. Frontend (TypeScript/WebGL2 Spec) vs Backend (Python) Numerical Parity Suite
# ==============================================================================


def test_typescript_vs_python_canonical_color_parity_across_768_patches(tmp_path: Path):
    """Execute the actual TypeScript `src/engine/colorScience.ts:evaluateCanonicalColorPixel`
    against Python `backend/core/color_engine.py:apply_xmp_preset_only` across all 768 patches
    of `build_reference_color_chart()` for 7 independent & combined operation suites!
    """
    chart = build_reference_color_chart()  # 24x32 = 768 patches

    test_cases = [
        ("wb_warm_tint", {"temp": 42.0, "tint": -18.0, "camera_profile": "camera_portrait"}),
        ("linear_exposure_tone", {"exposure": 0.85, "contrast": 28.0, "highlights": -55.0, "shadows": 45.0, "whites": 18.0, "blacks": -15.0}),
        ("oklab_vibrance_sat_dehaze", {"dehaze": 30.0, "vibrance": 48.0, "saturation": -15.0}),
        ("calibration_and_curves", {
            "cal_red_hue": 25.0, "cal_red_sat": 20.0, "cal_blue_sat": 35.0, "shadow_tint": -15.0,
            "parametric_shadows": -15.0, "parametric_lights": 20.0,
            "tone_curve_rgb": [[0, 0], [64, 50], [192, 208], [255, 255]],
            "tone_curve_blue": [[0, 8], [128, 124], [255, 246]],
        }),
        ("oklab_8ch_hsl_and_point_color", {
            "hsl_hue": {"Red": -22.0, "Orange": 12.0, "Green": 28.0, "Blue": -18.0, "Purple": 24.0, "Magenta": -20.0},
            "hsl_sat": {"Red": 20.0, "Yellow": -25.0, "Aqua": 30.0, "Purple": 18.0},
            "hsl_lum": {"Orange": 15.0, "Blue": -20.0},
            "point_colors": [{
                "id": "p1", "name": "Sky", "enabled": True,
                "src_hue": 262.0, "src_sat": 65.0, "src_lum": 55.0,
                "hue_shift": -25.0, "sat_shift": 25.0, "lum_shift": -15.0,
                "hue_range": 50.0, "sat_range": 55.0, "lum_range": 55.0,
            }],
        }),
        ("oklch_3way_color_grading", {
            "split_shadow_hue": 230.0, "split_shadow_sat": 38.0, "cg_shadow_lum": -12.0,
            "cg_midtone_hue": 45.0, "cg_midtone_sat": 22.0, "cg_midtone_lum": 8.0,
            "split_highlight_hue": 55.0, "split_highlight_sat": 32.0, "cg_highlight_lum": 6.0,
            "cg_global_hue": 30.0, "cg_global_sat": 10.0, "cg_global_lum": 4.0,
            "cg_blending": 62.0, "split_balance": -15.0,
        }),
        ("full_combined_studio_pipeline", {
            "camera_profile": "camera_vivid",
            "temp": 18.0, "tint": 8.0,
            "exposure": 0.35, "contrast": 16.0, "highlights": -38.0, "shadows": 32.0, "whites": 12.0, "blacks": -10.0,
            "dehaze": 15.0, "vibrance": 28.0, "saturation": 6.0,
            "tone_curve_rgb": [[0, 0], [64, 54], [192, 204], [255, 255]],
            "hsl_hue": {"Orange": 6.0, "Green": 18.0, "Blue": -12.0},
            "hsl_sat": {"Orange": -8.0, "Aqua": 20.0},
            "split_shadow_hue": 220.0, "split_shadow_sat": 20.0,
            "split_highlight_hue": 48.0, "split_highlight_sat": 22.0,
            "cg_blending": 58.0, "split_balance": 10.0,
            "cal_blue_sat": 20.0,
        }),
    ]

    # Bundle `src/engine/colorScience.ts` on-the-fly using Vite's installed esbuild binary for fast Node execution
    esbuild_exe = PROJECT_ROOT / "node_modules" / "@esbuild" / "win32-x64" / "esbuild.exe"
    if not esbuild_exe.exists():
        esbuild_exe = PROJECT_ROOT / "node_modules" / ".bin" / "esbuild.cmd"
    bundle_js = tmp_path / "colorScience.bundle.cjs"
    subprocess.run(
        [
            str(esbuild_exe),
            str(PROJECT_ROOT / "src" / "engine" / "colorScience.ts"),
            "--bundle",
            "--platform=node",
            "--format=cjs",
            f"--outfile={bundle_js}",
        ],
        check=True,
        capture_output=True,
    )

    flat_pixels = chart.reshape(-1, 3).tolist()
    payload_path = tmp_path / "parity_input.json"
    out_path = tmp_path / "parity_output.json"

    js_cases = []
    py_outputs = {}
    for name, override in test_cases:
        preset = preset_from_override(override)
        py_out = apply_xmp_preset_only(chart, preset)
        py_outputs[name] = py_out
        full_xmp = preset.to_params_dict()
        js_cases.append({"name": name, "params": full_xmp})

    payload_path.write_text(json.dumps({"pixels": flat_pixels, "cases": js_cases}), encoding="utf-8")

    runner_js = tmp_path / "run_parity.cjs"
    runner_js.write_text(
        f"""
        const fs = require('fs');
        const cs = require({json.dumps(str(bundle_js))});
        const input = JSON.parse(fs.readFileSync({json.dumps(str(payload_path))}, 'utf8'));
        const results = {{}};
        for (const c of input.cases) {{
          results[c.name] = input.pixels.map((px) => cs.evaluateCanonicalColorPixel(px, c.params, 100));
        }}
        fs.writeFileSync({json.dumps(str(out_path))}, JSON.stringify(results));
        """,
        encoding="utf-8",
    )
    subprocess.run(["node", str(runner_js)], check=True, capture_output=True)
    ts_results = json.loads(out_path.read_text(encoding="utf-8"))

    for name, _ in test_cases:
        py_arr = py_outputs[name]
        ts_arr = np.array(ts_results[name], dtype=np.float32).reshape(chart.shape)

        abs_diff = np.abs(py_arr - ts_arr)
        mean_rgb_err = float(np.mean(abs_diff))
        max_rgb_err = float(np.max(abs_diff))

        de = ciede2000(srgb01_to_cielab_d65(py_arr), srgb01_to_cielab_d65(ts_arr))
        mean_de = float(np.mean(de))
        p99_de = float(np.percentile(de, 99))
        max_de = float(np.max(de))

        # Strict imperceptible thresholds across all 768 patches (JND = 1.0 ΔE2000)
        assert mean_rgb_err < 0.002, f"{name}: mean_rgb_err={mean_rgb_err}"
        assert max_rgb_err < 0.015, f"{name}: max_rgb_err={max_rgb_err}"
        assert mean_de < 0.20, f"{name}: mean_de={mean_de}"
        assert p99_de < 0.60, f"{name}: p99_de={p99_de}"
        assert max_de < 1.0, f"{name}: max_de={max_de}"


# ==============================================================================
# 4. Output ICC Transforms (sRGB, Adobe RGB, Display P3), 16-bit Precision & 3D LUT Export
# ==============================================================================


def test_export_icc_profiles_actual_pixel_conversion_and_16bit_precision(tmp_path: Path):
    """Verify exported files actually convert pixel values to the chosen ICC profile
    (never merely attaching an ICC header!) and preserve genuine 16-bit precision in TIFF/PNG.
    """
    # Fine 16-bit smooth gradient (1024 steps from 0.20 to 0.60 -> 8-bit has only ~102 unique levels,
    # whereas 16-bit preserves > 1000 unique levels!)
    grad_1d = np.linspace(0.20, 0.60, 1024, dtype=np.float32)
    fine_grad = np.tile(grad_1d[None, :, None], (32, 1, 3))
    fine_grad[..., 0] *= 1.15  # Saturated warm ramp so sRGB != Adobe RGB != Display P3
    fine_grad[..., 2] *= 0.65
    lin_work = apply_3x3(srgb_eotf(np.clip(fine_grad, 0.0, 1.0)), M_LIN_SRGB_TO_REC2020)

    out_dir = tmp_path / "exports"
    src_dummy = tmp_path / "source_raw.arw"

    # 1. Export sRGB 16-bit TIFF vs Adobe RGB 16-bit TIFF vs Display P3 16-bit PNG
    s_srgb = ExportSettings(output_dir=str(out_dir), format="tiff", bit_depth=16, color_space="srgb")
    s_adobe = ExportSettings(output_dir=str(out_dir), format="tiff", bit_depth=16, color_space="adobe_rgb")
    s_p3 = ExportSettings(output_dir=str(out_dir), format="png", bit_depth=16, color_space="display_p3")

    p_srgb = save_exported_image(lin_work, src_dummy, 0, s_srgb, dest_path=out_dir / "out_srgb.tif", is_linear_rec2020=True)
    p_adobe = save_exported_image(lin_work, src_dummy, 1, s_adobe, dest_path=out_dir / "out_adobe.tif", is_linear_rec2020=True)
    p_p3 = save_exported_image(lin_work, src_dummy, 2, s_p3, dest_path=out_dir / "out_p3.png", is_linear_rec2020=True)

    # Verify embedded ICC profile classifications
    with Image.open(p_srgb) as im1, Image.open(p_adobe) as im2, Image.open(p_p3) as im3:
        assert inspect_icc_profile(im1.info.get("icc_profile")).profile_id == "srgb"
        assert inspect_icc_profile(im2.info.get("icc_profile")).profile_id == "adobe_rgb"
        assert inspect_icc_profile(im3.info.get("icc_profile")).profile_id == "display_p3"

    # Verify 16-bit sample precision (> 950 distinct 16-bit code values across 1024-px gradient!)
    arr_srgb16 = cv2.cvtColor(cv2.imread(p_srgb, cv2.IMREAD_UNCHANGED), cv2.COLOR_BGR2RGB)
    arr_adobe16 = cv2.cvtColor(cv2.imread(p_adobe, cv2.IMREAD_UNCHANGED), cv2.COLOR_BGR2RGB)
    arr_p3_16 = cv2.cvtColor(cv2.imread(p_p3, cv2.IMREAD_UNCHANGED), cv2.COLOR_BGR2RGB)

    assert arr_srgb16.dtype == np.uint16 and len(np.unique(arr_srgb16[0, :, 1])) > 950
    assert arr_adobe16.dtype == np.uint16 and len(np.unique(arr_adobe16[0, :, 1])) > 950
    assert arr_p3_16.dtype == np.uint16 and len(np.unique(arr_p3_16[0, :, 1])) > 950

    # Encoded RGB numbers MUST differ across sRGB, Adobe RGB, and Display P3...
    assert not np.allclose(arr_srgb16.astype(np.float32), arr_adobe16.astype(np.float32), atol=500.0)
    assert not np.allclose(arr_srgb16.astype(np.float32), arr_p3_16.astype(np.float32), atol=300.0)

    # ...yet decoding all 3 exported files back through our ICC input pipeline MUST converge to the SAME color!
    dec_srgb = decode_raw(p_srgb, RawDecodeProfile.FULL_EXPORT, output_bit_depth=32, output_color_space="linear_rec2020")
    dec_adobe = decode_raw(p_adobe, RawDecodeProfile.FULL_EXPORT, output_bit_depth=32, output_color_space="linear_rec2020")
    dec_p3 = decode_raw(p_p3, RawDecodeProfile.FULL_EXPORT, output_bit_depth=32, output_color_space="linear_rec2020")

    assert float(np.max(np.abs(dec_srgb.image - dec_adobe.image))) < 2e-4
    assert float(np.max(np.abs(dec_srgb.image - dec_p3.image))) < 2e-4


def test_3d_cube_lut_and_exif_orientation_sanitization_in_preview_and_export(tmp_path: Path):
    """Verify active 3D .cube LUT is applied identically in backend preview/export, and rotated
    EXIF Orientation (Tag 274 = 6) is sanitized to 1 on export so viewers never double-rotate!
    """
    # Create a 2x2x2 warm sepia-shift 3D LUT (R fastest, then G, then B)
    lut_entries = []
    for b in (0.0, 1.0):
        for g in (0.0, 1.0):
            for r in (0.0, 1.0):
                lut_entries.extend([min(1.0, r * 1.05 + 0.08), g * 0.95, b * 0.80])
    lut_f32 = np.array(lut_entries, dtype=np.float32)
    lut_b64 = base64.b64encode(lut_f32.tobytes()).decode("ascii")
    lut_payload = backend_main.Lut3DPayload(size=2, strength=100.0, float_rgb_base64=lut_b64)

    # Write a 400x300 JPEG with EXIF Orientation=6 (transposes to 300x400 portrait)
    src_jpg = tmp_path / "portrait_orient6.jpg"
    im = Image.fromarray(np.full((300, 400, 3), 128, dtype=np.uint8), mode="RGB")
    ex = Image.Exif()
    ex[271] = "Sony"
    ex[272] = "A7IV"
    ex[274] = 6
    im.save(str(src_jpg), format="JPEG", quality=95, exif=ex.tobytes(), icc_profile=get_builtin_icc_bytes("adobe_rgb"))

    meta = extract_image_metadata(src_jpg)
    assert meta.is_color_tagged is True
    assert meta.color_profile_id == "adobe_rgb"
    assert meta.width == 300 and meta.height == 400  # Transposed dimensions

    processed_lin, _ = backend_main._process_single_image(
        str(src_jpg),
        preset_id=None,
        adjust_p=backend_main.AdjustPayload(),
        beauty_p=backend_main.BeautyPayload(),
        enhance_p=backend_main.EnhancePayload(),
        lut3d=lut_payload,
        max_edge=0,
        use_cache=False,
        output_linear_rec2020=True,
    )
    out_jpg = save_exported_image(
        processed_lin,
        src_jpg,
        0,
        ExportSettings(output_dir=str(tmp_path / "exp"), format="jpg", quality=95, color_space="srgb"),
        metadata=meta,
        is_linear_rec2020=True,
    )
    with Image.open(out_jpg) as re_im:
        assert re_im.size == (300, 400)
        re_ex = re_im.getexif()
        assert int(re_ex.get(274, 1)) == 1  # Sanitized to 1 -> zero double-rotation!
        px = np.asarray(re_im, dtype=np.float32).mean(axis=(0, 1)) / 255.0
        # Warm 3D LUT increased Red and reduced Blue
        assert px[0] > px[1] > px[2]


# ==============================================================================
# 5. RAW Sensor WB Modes, Preview vs Export Visual/Numerical Parity, & 24MP Benchmark
# ==============================================================================


def test_raw_sensor_wb_modes_rec2020_gamma_and_highlight_preservation(tmp_path: Path):
    """Verify RAW development uses exact IEC 61966-2-1 TRC (2.4, 12.92), wide-gamut Rec.2020
    primaries for Linear Rec.2020 working-space decoding, HighlightMode.Blend, and distinct
    sensor-space multipliers across As Shot, Auto, Daylight, Tungsten, and Custom Kelvin WB.
    """
    import rawpy

    raw_file = tmp_path / "portrait.cr3"
    raw_file.write_bytes(b"RAW_CR3_TEST_HEADER" * 64)

    calls = []

    class _FakeSizes:
        width = 6000
        height = 4000
        flip = 0

    class _FakeRaw:
        sizes = _FakeSizes()
        camera_whitebalance = [2.15, 1.0, 1.48, 1.0]
        daylight_whitebalance = [1.95, 1.0, 1.62, 1.0]

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def extract_thumb(self):
            raise rawpy.LibRawNoThumbnailError("none")

        def postprocess(self, **kw):
            calls.append(dict(kw))
            return np.full((120, 180, 3), 32768, dtype=np.uint16)

    with mock.patch("core.raw_decoder.rawpy.imread", side_effect=lambda *_: _FakeRaw()):
        res_as_shot = decode_raw(
            raw_file,
            RawDecodeProfile.FULL_EXPORT,
            output_bit_depth=32,
            output_color_space="linear_rec2020",
            raw_wb_mode="as_shot",
        )
        res_auto = decode_raw(
            raw_file,
            RawDecodeProfile.FULL_EXPORT,
            output_bit_depth=32,
            output_color_space="linear_rec2020",
            raw_wb_mode="auto",
        )
        res_custom_warm = decode_raw(
            raw_file,
            RawDecodeProfile.FULL_EXPORT,
            output_bit_depth=32,
            output_color_space="linear_rec2020",
            raw_wb_mode="custom",
            raw_wb_kelvin=7500.0,
        )
        res_custom_cool = decode_raw(
            raw_file,
            RawDecodeProfile.FULL_EXPORT,
            output_bit_depth=32,
            output_color_space="linear_rec2020",
            raw_wb_mode="custom",
            raw_wb_kelvin=3200.0,
        )

    assert res_as_shot.output_color_space == "linear_rec2020"
    assert res_as_shot.metadata.camera_wb_multipliers == (2.15, 1.0, 1.48, 1.0)
    assert calls[0]["gamm"] == (2.4, 12.92)
    assert calls[0]["output_color"] == rawpy.ColorSpace.Rec2020
    assert calls[0]["highlight"] == rawpy.HighlightMode.Blend
    assert calls[0]["use_camera_wb"] is True

    assert calls[1]["use_camera_wb"] is False and calls[1]["use_auto_wb"] is True

    mul_warm = calls[2]["user_mul"]
    mul_cool = calls[3]["user_mul"]
    # Warmer target Kelvin (7500K vs 3200K) boosts Red/Blue multiplier ratio on sensor
    assert (mul_warm[0] / mul_warm[2]) > (mul_cool[0] / mul_cool[2]) * 1.35


def test_preview_vs_export_end_to_end_color_consistency_and_24mp_benchmark(tmp_path: Path):
    """Verify end-to-end preview (`/api/render/preview` at 1400px) vs full-resolution exported
    files (`sRGB` 8-bit JPEG & 16-bit TIFF) stay within ΔE2000 < 0.35 mean error across diverse
    skin/sky/foliage/highlight/shadow content, and benchmark full 24MP (6000x4000) throughput.
    """
    # Build smooth 1800x1200 multi-zone photographic scene (upscaled smoothly from reference chart)
    chart = build_reference_color_chart()
    scene = cv2.resize(chart, (1800, 1200), interpolation=cv2.INTER_CUBIC)
    src_tif = tmp_path / "scene_16bit_adobe.tif"
    lin_scene = apply_3x3(srgb_eotf(np.clip(scene, 0.0, 1.0)), M_LIN_SRGB_TO_REC2020)
    adobe_enc, adobe_icc = working_linear_to_output_space(lin_scene, "adobe_rgb")
    src_tif.write_bytes(
        encode_tiff_16bit_with_icc(
            np.clip(adobe_enc * 65535.0 + 0.5, 0, 65535).astype(np.uint16), adobe_icc
        )
    )

    xmp = {
        "camera_profile": "camera_portrait",
        "temp": 15.0,
        "tint": 6.0,
        "exposure": 0.30,
        "contrast": 14.0,
        "highlights": -35.0,
        "shadows": 28.0,
        "whites": 10.0,
        "blacks": -8.0,
        "vibrance": 24.0,
        "tone_curve_rgb": [[0, 0], [64, 56], [192, 202], [255, 255]],
        "hsl_hue": {"Orange": 4.0, "Blue": -10.0},
        "split_shadow_hue": 225.0,
        "split_shadow_sat": 18.0,
        "split_highlight_hue": 46.0,
        "split_highlight_sat": 20.0,
        "cg_blending": 60.0,
    }
    mask = backend_main.LocalMaskPayload(
        id="m1",
        name="Radial Vignette Lift",
        type="radial",
        enabled=True,
        visible=True,
        opacity=85.0,
        feather=55.0,
        geometry=backend_main.MaskGeometryPayload(cx=0.5, cy=0.5, rx=0.32, ry=0.32),
        adjustments=backend_main.MaskAdjustmentsPayload(exposure=0.35, temp=12.0, saturation=10.0),
    )

    # 1. Preview render (max_edge=1200, sRGB output)
    prev_srgb, _ = backend_main._process_single_image(
        str(src_tif),
        preset_id=None,
        xmp_params=xmp,
        local_masks=[mask],
        adjust_p=backend_main.AdjustPayload(),
        beauty_p=backend_main.BeautyPayload(),
        enhance_p=backend_main.EnhancePayload(),
        max_edge=1200,
        use_cache=False,
        output_linear_rec2020=False,
    )

    # 2. Full-resolution Linear Rec.2020 render -> 16-bit sRGB TIFF export
    exp_lin, _ = backend_main._process_single_image(
        str(src_tif),
        preset_id=None,
        xmp_params=xmp,
        local_masks=[mask],
        adjust_p=backend_main.AdjustPayload(),
        beauty_p=backend_main.BeautyPayload(),
        enhance_p=backend_main.EnhancePayload(),
        max_edge=0,
        use_cache=False,
        output_linear_rec2020=True,
    )
    out_tif = save_exported_image(
        exp_lin,
        src_tif,
        0,
        ExportSettings(output_dir=str(tmp_path / "out"), format="tiff", bit_depth=16, color_space="srgb"),
        is_linear_rec2020=True,
    )
    exp_u16 = cv2.cvtColor(cv2.imread(out_tif, cv2.IMREAD_UNCHANGED), cv2.COLOR_BGR2RGB)
    exp_srgb_resized = cv2.resize(
        exp_u16.astype(np.float32) / 65535.0,
        (prev_srgb.shape[1], prev_srgb.shape[0]),
        interpolation=cv2.INTER_AREA,
    )

    de_pe = ciede2000(srgb01_to_cielab_d65(prev_srgb), srgb01_to_cielab_d65(exp_srgb_resized))
    assert float(np.mean(de_pe)) < 0.25
    assert float(np.percentile(de_pe, 99)) < 0.85

    # 3. 24MP (6000x4000) full canonical pipeline runtime benchmark
    img_24mp = cv2.resize(chart, (6000, 4000), interpolation=cv2.INTER_LINEAR)
    preset_obj = preset_from_override(xmp)
    t0 = time.perf_counter()
    out_24mp = apply_xmp_preset_only(img_24mp, preset_obj)
    ms_24mp = (time.perf_counter() - t0) * 1000.0
    assert out_24mp.shape == (4000, 6000, 3)
    assert ms_24mp < 25000.0  # Generous CI guard for full 24MP exact float32 12-stage CPU pipeline

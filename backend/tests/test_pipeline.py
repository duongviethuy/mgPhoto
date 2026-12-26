"""Automated tests for mgPhoto XMP parser, color engine, AI pipeline, and batch exporter."""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from ai.portrait_beauty import PortraitBeautySettings, apply_portrait_beauty
from ai.restore_denoise import AIEnhanceSettings, apply_ai_enhance
from core.color_engine import QuickAdjustments, apply_preset_and_adjustments
from core.crop_transform import apply_crop_and_rotate
from core.exporter import ExportSettings, WatermarkConfig, format_export_filename, save_exported_image
from core.xmp_parser import parse_xmp_file, scan_preset_folder

SAMPLE_XMP = Path(r"g:\Preset màu Lightroom\Preset Màu Siêu Víp\TRẮNG HỒNG 1.xmp")
SAMPLE_PRESET_DIR = Path(r"g:\Preset màu Lightroom\Preset Màu Siêu Víp")


def _make_test_image(h: int = 800, w: int = 1200) -> np.ndarray:
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    r = np.clip(0.35 + 0.45 * (xx / w), 0.0, 1.0)
    g = np.clip(0.25 + 0.40 * (yy / h), 0.0, 1.0)
    b = np.clip(0.20 + 0.50 * (1.0 - xx / w), 0.0, 1.0)
    return np.stack([r, g, b], axis=-1).astype(np.float32)


def test_parse_real_trang_hong_xmp():
    if not SAMPLE_XMP.exists():
        pytest.skip("Sample XMP preset not present on this machine")
    preset = parse_xmp_file(SAMPLE_XMP)
    assert preset.name == "TRẮNG HỒNG 1"
    assert preset.group == "MÀU TIỆC"
    assert preset.auto_tone is True
    assert preset.incremental_temperature == 1.0
    assert preset.incremental_tint == 14.0
    assert preset.cal_red_hue == 41.0
    assert preset.cal_green_hue == 77.0
    assert preset.cal_blue_sat == 46.0
    assert preset.hsl_hue["Red"] == -40.0
    assert preset.hsl_sat["Aqua"] == -66.0
    assert preset.split_shadow_hue == 44.0
    assert preset.split_highlight_hue == 215.0
    assert len(preset.tone_curve_rgb) == 5
    assert len(preset.tone_curve_red) == 4
    assert len(preset.tone_curve_blue) == 4


def test_scan_real_preset_folder():
    if not SAMPLE_PRESET_DIR.exists():
        pytest.skip("Sample preset folder not present")
    presets = scan_preset_folder(SAMPLE_PRESET_DIR)
    assert len(presets) >= 10
    names = {p.name for p in presets}
    assert "TRẮNG HỒNG 1" in names


def test_color_engine_speed_and_validity():
    img = _make_test_image(1000, 1500)
    preset = parse_xmp_file(SAMPLE_XMP) if SAMPLE_XMP.exists() else None
    adj = QuickAdjustments(preset_amount=100.0, exposure=0.25, contrast=10.0, temp=5.0, tint=2.0)

    t0 = time.perf_counter()
    out = apply_preset_and_adjustments(img, preset=preset, adjust=adj)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    assert out.shape == img.shape
    assert out.dtype == np.float32
    assert np.isfinite(out).all()
    assert float(out.min()) >= 0.0 and float(out.max()) <= 1.0
    assert elapsed_ms < 2500.0  # Generous CI cap; typically ~100-350ms


def test_crop_rotate_and_ai_pipelines():
    img = _make_test_image(480, 640)
    cropped = apply_crop_and_rotate(img, rotate_deg=90.0, crop_x=0.1, crop_y=0.1, crop_w=0.8, crop_h=0.8)
    assert cropped.shape[0] > 0 and cropped.shape[1] > 0

    beauty_out, faces, _ = apply_portrait_beauty(
        img,
        PortraitBeautySettings(
            enabled=True,
            skin_smooth=50,
            skin_brighten=30,
            blemish_remove=20,
            eye_teeth_brighten=25,
        ),
    )
    assert beauty_out.shape == img.shape
    assert np.isfinite(beauty_out).all()
    assert isinstance(faces, list)

    enh_out = apply_ai_enhance(
        beauty_out,
        AIEnhanceSettings(denoise=20, face_restore=25, sharpen=35),
        cached_faces=faces,
    )
    assert enh_out.shape == img.shape
    assert np.isfinite(enh_out).all()


def test_batch_export_rename_resize_watermark(tmp_path: Path):
    img = _make_test_image(900, 1200)
    # Create a tiny transparent logo PNG
    logo_path = tmp_path / "logo.png"
    Image.new("RGBA", (120, 40), (37, 99, 235, 220)).save(str(logo_path))

    out_dir = tmp_path / "exported"
    settings_text = ExportSettings(
        output_dir=str(out_dir),
        format="jpg",
        quality=90,
        max_long_edge=800,
        rename_enabled=True,
        rename_template="TiecCuoi_{001}",
        start_index=1,
        watermark=WatermarkConfig(mode="text", text="mgPhoto Studio", position="bottom-right"),
    )
    assert format_export_filename("DSC_0999.ARW", 0, settings_text) == "TiecCuoi_001.jpg"
    saved1 = save_exported_image(img, "DSC_0999.ARW", 0, settings_text)
    assert os.path.exists(saved1)
    with Image.open(saved1) as im:
        assert max(im.size) == 800

    settings_logo = ExportSettings(
        output_dir=str(out_dir),
        format="png",
        max_long_edge=600,
        rename_enabled=True,
        rename_template="LogoTest_{001}",
        watermark=WatermarkConfig(mode="logo", logo_path=str(logo_path), position="top-left"),
    )
    saved2 = save_exported_image(img, "DSC_1000.ARW", 1, settings_logo)
    assert os.path.exists(saved2)
    with Image.open(saved2) as im:
        assert max(im.size) == 600

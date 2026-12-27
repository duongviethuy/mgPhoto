"""Measured benchmark for High-Resolution Zoom loading & Local Mask rendering across
real JPEG uploads, 24MP (6000x4000), and 45MP (8192x5464) high-resolution images.
"""

from __future__ import annotations

import json
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict

_BACKEND_DIR = str(Path(__file__).resolve().parents[1])
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

import cv2
import numpy as np

from core.image_io import RawDecodeProfile, RawQualityMode, extract_image_metadata, load_image_rgb_float
from core.local_masks import apply_local_masks
from core.memory_manager import get_system_memory


def _bench_image(label: str, path: Path, gpu_max_tex: int = 8192) -> Dict[str, Any]:
    meta = extract_image_metadata(path)
    src_w, src_h = meta.width, meta.height
    src_long = max(src_w, src_h)

    # Fit preview (1200px)
    t0 = time.perf_counter()
    fit_img = load_image_rgb_float(path, max_edge=1200, use_cache=True, profile=RawDecodeProfile.PREVIEW, quality_mode="balanced")
    fit_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    # 100% native / high-res preview (bounded by gpu_max_tex)
    edge_100 = min(src_long, gpu_max_tex)
    t1 = time.perf_counter()
    hi_img = load_image_rgb_float(path, max_edge=edge_100, use_cache=True, profile=RawDecodeProfile.PREVIEW, quality_mode="maximum")
    hi_ms = round((time.perf_counter() - t1) * 1000.0, 1)

    # Warm cache hit at 100%
    t1c = time.perf_counter()
    _ = load_image_rgb_float(path, max_edge=edge_100, use_cache=True, profile=RawDecodeProfile.PREVIEW, quality_mode="maximum")
    hi_cached_ms = round((time.perf_counter() - t1c) * 1000.0, 1)

    # 200%+ zoom tile / full resolution check
    edge_200 = min(src_long, gpu_max_tex)

    # Mask render timing on preview & high-res
    masks = [
        {
            "id": "m1",
            "type": "radial",
            "enabled": True,
            "visible": True,
            "inverted": False,
            "opacity": 100.0,
            "feather": 45.0,
            "geometry": {"cx": 0.5, "cy": 0.5, "rx": 0.25, "ry": 0.25, "rotation": 15.0},
            "adjustments": {"exposure": 0.65, "contrast": 15.0, "temp": 12.0, "clarity": 18.0},
        },
        {
            "id": "m2",
            "type": "linear",
            "enabled": True,
            "visible": True,
            "inverted": False,
            "opacity": 80.0,
            "feather": 80.0,
            "geometry": {"x1": 0.5, "y1": 0.0, "x2": 0.5, "y2": 0.55},
            "adjustments": {"exposure": -0.45, "highlights": -30.0},
        },
    ]
    tm0 = time.perf_counter()
    _ = apply_local_masks(fit_img, masks)
    mask_fit_ms = round((time.perf_counter() - tm0) * 1000.0, 1)

    tm1 = time.perf_counter()
    _ = apply_local_masks(hi_img, masks)
    mask_hi_ms = round((time.perf_counter() - tm1) * 1000.0, 1)

    return {
        "label": label,
        "source_dims": f"{src_w}x{src_h}",
        "megapixels": round((src_w * src_h) / 1_000_000.0, 2),
        "fit_preview_dims": f"{fit_img.shape[1]}x{fit_img.shape[0]}",
        "native_100_preview_dims": f"{hi_img.shape[1]}x{hi_img.shape[0]}",
        "zoom_200_preview_edge": edge_200,
        "exceeds_8192_gpu_tex": src_long > gpu_max_tex,
        "fit_load_ms": fit_ms,
        "hires_load_ms": hi_ms,
        "hires_cached_ms": hi_cached_ms,
        "two_masks_fit_cpu_ms": mask_fit_ms,
        "two_masks_hires_cpu_ms": mask_hi_ms,
        "rss_mb": get_system_memory().process_rss_mb,
    }


def main() -> None:
    results = []
    uploads = Path(_BACKEND_DIR) / "storage" / "uploads"
    real_jpg = uploads / "IMG_0638.JPG"
    if real_jpg.exists():
        results.append(_bench_image("real_jpeg_IMG_0638", real_jpg))

    with tempfile.TemporaryDirectory(prefix="mgphoto_zoom_bench_") as tmp:
        # 24MP synthetic high-detail image (6000x4000)
        p24 = Path(tmp) / "synthetic_24mp.jpg"
        arr24 = np.random.default_rng(42).integers(40, 200, size=(4000, 6000, 3), dtype=np.uint8)
        cv2.imwrite(str(p24), arr24, [cv2.IMWRITE_JPEG_QUALITY, 92])
        results.append(_bench_image("synthetic_24mp_6000x4000", p24))

        # 45MP synthetic high-detail image (8192x5464)
        p45 = Path(tmp) / "synthetic_45mp.jpg"
        arr45 = np.random.default_rng(43).integers(40, 200, size=(5464, 8192, 3), dtype=np.uint8)
        cv2.imwrite(str(p45), arr45, [cv2.IMWRITE_JPEG_QUALITY, 90])
        results.append(_bench_image("synthetic_45mp_8192x5464", p45))

    out = Path(__file__).resolve().parent / "mask_zoom_benchmark_report.json"
    out.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()

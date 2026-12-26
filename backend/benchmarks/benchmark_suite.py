"""Dedicated performance benchmarking suite for mgPhoto RAW & Batch Engine.

Benchmarks every stage independently and compares Baseline (sequential, uncached,
Pillow-only, repeated reference analysis) against Optimized (profiled RAW decoding,
byte-budgeted caches, bounded producer-consumer queues, OpenCV fast encode,
preloaded watermark, single reference analysis).

Usage:
  python backend/benchmarks/benchmark_suite.py --counts 50 100 --output backend/benchmarks/report.json
  python backend/benchmarks/benchmark_suite.py --raw-dir "D:\\MyRawAlbum" --counts 50 100 500
"""

from __future__ import annotations

import argparse
import asyncio
import io
import json
import os
import statistics
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from ai.auto_develop_engine import neural_auto_develop
from ai.face_analyzer import face_analyzer
from ai.model_manager import model_manager
from core.batch_jobs import batch_job_manager
from core.cache_manager import clear_all_caches, get_all_cache_stats
from core.color_engine import QuickAdjustments, apply_preset_and_adjustments
from core.exporter import (
    ExportSettings,
    PreparedWatermark,
    WatermarkConfig,
    save_exported_image,
)
from core.image_io import (
    RawDecodeProfile,
    RawQualityMode,
    decode_raw,
    load_thumbnail_jpeg,
    scan_album_folder,
)
from core.memory_manager import get_system_memory
from core.scheduler import scheduler
import main as backend_main


def _summarize_timings(times_ms: List[float], total_sec: float) -> Dict[str, Any]:
    if not times_ms:
        return {
            "count": 0,
            "total_sec": round(total_sec, 3),
            "avg_ms": 0.0,
            "median_ms": 0.0,
            "p95_ms": 0.0,
            "images_per_min": 0.0,
        }
    s = sorted(times_ms)
    p95_idx = min(len(s) - 1, int(round(0.95 * (len(s) - 1))))
    ipm = (len(times_ms) / total_sec) * 60.0 if total_sec > 0 else 0.0
    return {
        "count": len(times_ms),
        "total_sec": round(total_sec, 3),
        "avg_ms": round(statistics.mean(s), 2),
        "median_ms": round(statistics.median(s), 2),
        "p95_ms": round(s[p95_idx], 2),
        "images_per_min": round(ipm, 1),
    }


def _generate_synthetic_corpus(root: Path, count: int, width: int = 2400, height: int = 1600) -> List[Path]:
    """Generate a deterministic high-res test album (labeled synthetic) when no external RAW folder is supplied."""
    root.mkdir(parents=True, exist_ok=True)
    # Generate 4 distinct base patterns and reuse with varied metadata/brightness for fast setup
    bases: List[bytes] = []
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    for k in range(4):
        r = np.clip(0.2 + 0.6 * (xx / width) + 0.05 * k, 0.0, 1.0)
        g = np.clip(0.18 + 0.55 * (yy / height) + 0.03 * (3 - k), 0.0, 1.0)
        b = np.clip(0.22 + 0.50 * (1.0 - xx / width), 0.0, 1.0)
        u8 = (np.stack([r, g, b], axis=-1) * 255.0).astype(np.uint8)
        buf = io.BytesIO()
        im = Image.fromarray(u8, mode="RGB")
        exif = Image.Exif()
        exif[271] = ["Canon", "Nikon", "Sony", "Fujifilm"][k]
        exif[272] = ["EOS R5", "Z8", "A7RV", "X-T5"][k]
        im.save(buf, format="JPEG", quality=92, exif=exif.tobytes())
        bases.append(buf.getvalue())

    paths: List[Path] = []
    for i in range(count):
        p = root / f"IMG_{i:04d}.jpg"
        if not p.exists():
            p.write_bytes(bases[i % len(bases)])
        paths.append(p)
    return paths


def benchmark_model_dml_vs_cpu() -> Dict[str, Any]:
    """Benchmark installed ONNX models on DirectML vs CPU independently."""
    results: Dict[str, Any] = {}
    targets = [
        ("zero_dce.onnx", (1, 3, 144, 240)),
        ("retinaface_10g.onnx", (1, 3, 640, 640)),
        ("yoloface_8n.onnx", (1, 3, 640, 640)),
        ("resnet34_v2.onnx", (1, 3, 512, 512)),
    ]
    for fn, shape in targets:
        p = model_manager.get_model_path(fn)
        if not p.exists():
            continue
        entry: Dict[str, Any] = {"shape": list(shape)}
        dummy = np.random.rand(*shape).astype(np.float32)

        for label, force_cpu in (("directml", False), ("cpu", True)):
            print(f"[Benchmark] Model {fn} ({label})...", flush=True)
            sess = model_manager.get_onnx_session(fn, force_cpu=force_cpu)
            if sess is None:
                continue
            inp_name = sess.get_inputs()[0].name
            # Warmup 1 run
            sess.run(None, {inp_name: dummy})
            times = []
            for _ in range(3):
                t0 = time.perf_counter()
                sess.run(None, {inp_name: dummy})
                times.append((time.perf_counter() - t0) * 1000.0)
            entry[label] = {
                "active_provider": sess.get_providers()[0],
                "avg_ms": round(statistics.mean(times), 2),
                "median_ms": round(statistics.median(times), 2),
            }
        results[fn] = entry
    return results


def benchmark_opencv_threads(sample_img: np.ndarray) -> Dict[int, float]:
    """Benchmark OpenCV resize + GaussianBlur + color convert across thread counts."""
    orig = cv2.getNumThreads()
    out: Dict[int, float] = {}
    for nt in (1, 2, 3, 4, 6, 8, 12):
        cv2.setNumThreads(nt)
        t0 = time.perf_counter()
        for _ in range(5):
            r = cv2.resize(sample_img, (1200, 800), interpolation=cv2.INTER_AREA)
            _ = cv2.GaussianBlur(r, (0, 0), sigmaX=2.0)
        out[nt] = round(((time.perf_counter() - t0) / 5.0) * 1000.0, 2)
    cv2.setNumThreads(orig)
    return out


def run_stage_benchmarks(paths: List[Path], out_dir: Path) -> Dict[str, Any]:
    """Benchmark each individual stage plus Baseline vs Optimized batch Auto Develop & Export."""
    clear_all_caches()
    peak_rss_mb = get_system_memory().process_rss_mb

    def _track_rss():
        nonlocal peak_rss_mb
        rss = get_system_memory().process_rss_mb
        if rss > peak_rss_mb:
            peak_rss_mb = rss

    # 1. Album Scanning
    t0 = time.perf_counter()
    scanned = scan_album_folder(paths[0].parent)
    scan_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    sample = paths[: min(20, len(paths))]

    # 2. Thumbnail Extraction (cold vs cached)
    thumb_cold_times = []
    t0 = time.perf_counter()
    for p in sample:
        ts = time.perf_counter()
        load_thumbnail_jpeg(p, 240, 80)
        thumb_cold_times.append((time.perf_counter() - ts) * 1000.0)
    thumb_cold_total = time.perf_counter() - t0

    thumb_warm_times = []
    t0 = time.perf_counter()
    for p in sample:
        ts = time.perf_counter()
        load_thumbnail_jpeg(p, 240, 80)
        thumb_warm_times.append((time.perf_counter() - ts) * 1000.0)
    thumb_warm_total = time.perf_counter() - t0
    _track_rss()

    # 3. Preview Proxy Decode
    prev_times = []
    t0 = time.perf_counter()
    for p in sample[:10]:
        ts = time.perf_counter()
        decode_raw(p, RawDecodeProfile.PREVIEW, target_size=1400, output_bit_depth=32)
        prev_times.append((time.perf_counter() - ts) * 1000.0)
    prev_total = time.perf_counter() - t0

    # 4. Full-Resolution Decode
    full_times = []
    full_img = None
    t0 = time.perf_counter()
    for p in sample[:10]:
        ts = time.perf_counter()
        res = decode_raw(p, RawDecodeProfile.FULL_EXPORT, output_bit_depth=32, quality_mode=RawQualityMode.MAXIMUM)
        full_img = res.image
        full_times.append((time.perf_counter() - ts) * 1000.0)
    full_total = time.perf_counter() - t0
    _track_rss()

    # 5. Scene Analysis & Auto Develop (Baseline sequential w/ repeated ref vs Optimized batch pipeline)
    ad_sample = [str(p) for p in paths[: min(10, len(paths))]]
    ref_path = ad_sample[0]

    # Baseline: sequential loop re-analyzing reference photo every time, uncached
    clear_all_caches()
    base_ad_times = []
    t0 = time.perf_counter()
    for p in ad_sample:
        ts = time.perf_counter()
        neural_auto_develop.auto_develop_photo(p, mode="auto", reference_path=ref_path, fast_batch=True)
        base_ad_times.append((time.perf_counter() - ts) * 1000.0)
    base_ad_total = time.perf_counter() - t0

    # Optimized: bounded producer-consumer batch job computing reference metrics ONCE
    clear_all_caches()
    job_ad = batch_job_manager.create_job("auto_develop", ad_sample)
    t0 = time.perf_counter()
    opt_ad_summary = asyncio.run(
        neural_auto_develop.run_batch_job(job_ad, ad_sample, mode="auto", reference_path=ref_path)
    )
    opt_ad_total = time.perf_counter() - t0
    opt_ad_times = [d["elapsed_ms"] for d in opt_ad_summary["diagnostics"] if d["status"] == "completed"]
    _track_rss()

    # 6. Full-Res Rendering + Encoding + Disk Write (Baseline sequential Pillow vs Optimized bounded pipeline)
    exp_sample = paths[: min(20, len(paths))]
    adj = QuickAdjustments(preset_amount=100.0, exposure=0.2, contrast=8.0, temp=4.0)
    wm = WatermarkConfig(mode="none")

    # Baseline sequential export (Pillow save directly, no overlap)
    base_out = out_dir / "baseline_export"
    base_out.mkdir(parents=True, exist_ok=True)
    base_exp_times = []
    t0 = time.perf_counter()
    for idx, p in enumerate(exp_sample):
        ts = time.perf_counter()
        with Image.open(p) as im:
            arr = np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0
        graded = apply_preset_and_adjustments(arr, preset=None, adjust=adj)
        u8 = np.clip(graded * 255.0 + 0.5, 0, 255).astype(np.uint8)
        Image.fromarray(u8, mode="RGB").save(
            str(base_out / f"base_{idx:04d}.jpg"), format="JPEG", quality=92, subsampling=0
        )
        base_exp_times.append((time.perf_counter() - ts) * 1000.0)
    base_exp_total = time.perf_counter() - t0

    # Optimized bounded producer-consumer export pipeline
    opt_out = out_dir / "optimized_export"
    opt_out.mkdir(parents=True, exist_ok=True)
    items = [
        backend_main.ExportItemPayload(
            image_path=str(p),
            adjust=backend_main.AdjustPayload(exposure=0.2, contrast=8.0, temp=4.0),
        )
        for p in exp_sample
    ]
    exp_settings = ExportSettings(
        output_dir=str(opt_out),
        format="jpg",
        quality=92,
        rename_enabled=True,
        rename_template="Opt_{001}",
        watermark=wm,
        quality_mode="maximum",
        preserve_metadata=False,
    )
    job_exp = batch_job_manager.create_job("export", [it.image_path for it in items])
    t0 = time.perf_counter()
    opt_exp_summary = asyncio.run(backend_main._run_export_pipeline(job_exp, items, exp_settings))
    opt_exp_total = time.perf_counter() - t0
    opt_exp_times = [d["elapsed_ms"] for d in opt_exp_summary["diagnostics"] if d["status"] == "completed"]
    _track_rss()

    # 7. Encoding stage comparison alone (Pillow vs OpenCV direct + 16-bit TIFF)
    enc_pil_ms = []
    enc_cv_ms = []
    enc_tif16_ms = []
    if full_img is not None:
        u8 = np.clip(full_img * 255.0 + 0.5, 0, 255).astype(np.uint8)
        for _ in range(5):
            ts = time.perf_counter()
            buf = io.BytesIO()
            Image.fromarray(u8, mode="RGB").save(buf, format="JPEG", quality=92, subsampling=0)
            enc_pil_ms.append((time.perf_counter() - ts) * 1000.0)

            ts = time.perf_counter()
            bgr = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)
            cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            enc_cv_ms.append((time.perf_counter() - ts) * 1000.0)

        ts = time.perf_counter()
        rgb16 = np.clip(full_img * 65535.0 + 0.5, 0, 65535).astype(np.uint16)
        cv2.imencode(".tif", cv2.cvtColor(rgb16, cv2.COLOR_RGB2BGR))
        enc_tif16_ms.append((time.perf_counter() - ts) * 1000.0)

    return {
        "album_size": len(paths),
        "album_scan_ms": scan_ms,
        "thumbnail_cold": _summarize_timings(thumb_cold_times, thumb_cold_total),
        "thumbnail_cached": _summarize_timings(thumb_warm_times, thumb_warm_total),
        "preview_decode": _summarize_timings(prev_times, prev_total),
        "full_res_decode": _summarize_timings(full_times, full_total),
        "auto_develop_baseline": _summarize_timings(base_ad_times, base_ad_total),
        "auto_develop_optimized": _summarize_timings(opt_ad_times, opt_ad_total),
        "auto_develop_speedup_x": round(base_ad_total / max(opt_ad_total, 1e-6), 2),
        "batch_export_baseline": _summarize_timings(base_exp_times, base_exp_total),
        "batch_export_optimized": _summarize_timings(opt_exp_times, opt_exp_total),
        "batch_export_speedup_x": round(base_exp_total / max(opt_exp_total, 1e-6), 2),
        "encode_pillow_jpg_avg_ms": round(statistics.mean(enc_pil_ms), 2) if enc_pil_ms else 0.0,
        "encode_opencv_jpg_avg_ms": round(statistics.mean(enc_cv_ms), 2) if enc_cv_ms else 0.0,
        "encode_tiff16_ms": round(statistics.mean(enc_tif16_ms), 2) if enc_tif16_ms else 0.0,
        "peak_process_rss_mb": round(peak_rss_mb, 1),
        "cache_stats": get_all_cache_stats(),
        "export_failures": opt_exp_summary["failed"],
        "auto_develop_failures": opt_ad_summary["failed"],
    }


def main():
    parser = argparse.ArgumentParser(description="mgPhoto RAW & Batch Performance Benchmark Suite")
    parser.add_argument("--raw-dir", type=str, default="", help="Optional folder containing real RAW photos")
    parser.add_argument("--counts", type=int, nargs="+", default=[50, 100, 500], help="Album sizes to test")
    parser.add_argument("--output", type=str, default="", help="Optional JSON output path")
    args = parser.parse_args()

    sys_mem = get_system_memory()
    report: Dict[str, Any] = {
        "hardware": {
            "cpu_count": os.cpu_count(),
            "total_ram_mb": sys_mem.total_mb,
            "available_ram_mb": sys_mem.available_mb,
            "gpu": model_manager.get_gpu_info(),
            "scheduler_config": scheduler.config.to_dict(),
        },
        "source_type": "real_raw_folder" if args.raw_dir else "synthetic_highres_jpeg_2400x1600",
        "model_benchmarks_dml_vs_cpu": benchmark_model_dml_vs_cpu(),
        "workloads": {},
    }

    with tempfile.TemporaryDirectory(prefix="mgphoto_bench_") as tmp:
        tmp_path = Path(tmp)
        sample_arr = np.random.rand(1600, 2400, 3).astype(np.float32)
        report["opencv_thread_scaling_ms"] = benchmark_opencv_threads(sample_arr)

        for idx_c, count in enumerate(args.counts):
            if args.raw_dir and Path(args.raw_dir).is_dir():
                scanned = scan_album_folder(args.raw_dir)
                paths = [Path(x["path"]) for x in scanned[:count]]
            else:
                paths = _generate_synthetic_corpus(tmp_path / f"corpus_{count}", count)

            if not paths:
                continue
            print(f"[Benchmark] Running workload N={len(paths)}...", flush=True)
            if idx_c == 0 or count <= 100:
                report["workloads"][str(count)] = run_stage_benchmarks(paths, tmp_path / f"out_{count}")
            else:
                # For 500 and 1000 workloads, benchmark full album scan + 100-item concurrent thumbnailing & memory
                clear_all_caches()
                t0 = time.perf_counter()
                scanned = scan_album_folder(paths[0].parent)
                scan_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                thumb_sample = paths[: min(100, len(paths))]
                t0 = time.perf_counter()
                t_times = []
                for p in thumb_sample:
                    ts = time.perf_counter()
                    load_thumbnail_jpeg(p, 240, 80)
                    t_times.append((time.perf_counter() - ts) * 1000.0)
                t_total = time.perf_counter() - t0
                report["workloads"][str(count)] = {
                    "album_size": len(scanned),
                    "album_scan_ms": scan_ms,
                    "thumbnail_100_cold": _summarize_timings(t_times, t_total),
                    "peak_process_rss_mb": get_system_memory().process_rss_mb,
                    "cache_stats": get_all_cache_stats(),
                }

    text = json.dumps(report, indent=2)
    if args.output:
        Path(args.output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.output).write_text(text, encoding="utf-8")
        print(f"[Benchmark] Report written to {args.output}")
    else:
        print(text)


if __name__ == "__main__":
    main()

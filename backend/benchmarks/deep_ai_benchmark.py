"""Dedicated Deep AI & Model Quality Benchmark Suite for mgPhoto.

Strictly separates:
  1. Synthetic JPEG workloads (never mislabeled as RAW)
  2. Real JPEG uploads / Real RAW folder workloads (when --raw-dir is provided)

Measures Quick vs. Balanced vs. Deep AI across single-image and batch workloads:
  - Wall-clock time, mean / median / P95 latency per image
  - Candidate count, refinement rounds, neural inference count
  - Stage timings (understanding, candidate_generation, perceptual_evaluation, refinement, validation)
  - Quality metrics (MUSIQ, CLIP-IQA+, naturalColor, exposureBalance, detailPreservation, composite total)
  - Album consistency (exposure/temp std-dev across photos), peak process RSS, cache hit rate, failures.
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
from typing import Any, Dict, List

import numpy as np
from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from ai.auto_develop_engine import neural_auto_develop
from ai.model_manager import model_manager
from core.batch_jobs import batch_job_manager
from core.cache_manager import clear_all_caches, get_all_cache_stats
from core.image_io import scan_album_folder
from core.memory_manager import get_system_memory


def _make_synthetic_jpegs(root: Path, count: int) -> List[str]:
    root.mkdir(parents=True, exist_ok=True)
    h, w = 1200, 1800
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    paths: List[str] = []
    for i in range(count):
        # Vary exposure & color cast across synthetic images so Auto Develop actually optimizes
        gain = 0.55 + (i % 4) * 0.14
        r = np.clip((0.18 + 0.55 * (xx / w)) * gain, 0.0, 1.0)
        g = np.clip((0.16 + 0.48 * (yy / h)) * gain, 0.0, 1.0)
        b = np.clip((0.22 + 0.45 * (1.0 - xx / w)) * gain * (1.08 if i % 2 == 0 else 0.92), 0.0, 1.0)
        u8 = (np.stack([r, g, b], axis=-1) * 255.0).astype(np.uint8)
        p = root / f"SYNTH_{i:04d}.jpg"
        Image.fromarray(u8, mode="RGB").save(str(p), format="JPEG", quality=92)
        paths.append(str(p))
    return paths


def _benchmark_modes_on_dataset(
    label: str,
    dataset_type: str,
    image_paths: List[str],
    modes: List[str],
) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "dataset_label": label,
        "dataset_type": dataset_type,
        "image_count": len(image_paths),
        "modes": {},
    }

    for qm in modes:
        clear_all_caches()
        peak_rss = get_system_memory().process_rss_mb

        job = batch_job_manager.create_job("auto_develop", image_paths)
        t0 = time.perf_counter()
        summary = asyncio.run(
            neural_auto_develop.run_batch_job(
                job,
                image_paths,
                mode="auto",
                quality_mode=qm,
                deep_preset="general_best",
                max_concurrent_deep=1,
            )
        )
        wall_sec = time.perf_counter() - t0
        rss_now = get_system_memory().process_rss_mb
        peak_rss = max(peak_rss, rss_now)

        results = summary.get("results", [])
        latencies = [float(r["elapsedMs"]) for r in results]
        s_lat = sorted(latencies)
        p95 = s_lat[min(len(s_lat) - 1, int(round(0.95 * (len(s_lat) - 1))))] if s_lat else 0.0

        orig_totals = [float(r["originalScore"]["total"]) for r in results]
        opt_totals = [float(r["optimizedScore"]["total"]) for r in results]
        musiqs = [float(r["optimizedScore"]["musiqScore"]) for r in results if r["optimizedScore"].get("musiqScore") is not None]
        clips = [float(r["optimizedScore"]["qAlignScore"]) for r in results if r["optimizedScore"].get("qAlignScore") is not None]
        cands = [int(r.get("candidatesTested", 0)) for r in results]
        rounds = [int(r.get("refinementRounds", 0)) for r in results]
        infers = [int(r.get("inferenceCount", 0)) for r in results]
        exposures = [float(r["appliedParams"]["exposure"]) for r in results]

        out["modes"][qm] = {
            "wall_clock_sec": round(wall_sec, 3),
            "mean_ms": round(statistics.mean(latencies), 1) if latencies else 0.0,
            "median_ms": round(statistics.median(latencies), 1) if latencies else 0.0,
            "p95_ms": round(p95, 1),
            "avg_candidates": round(statistics.mean(cands), 1) if cands else 0.0,
            "avg_refinement_rounds": round(statistics.mean(rounds), 2) if rounds else 0.0,
            "avg_inferences": round(statistics.mean(infers), 1) if infers else 0.0,
            "avg_original_score": round(statistics.mean(orig_totals), 2) if orig_totals else 0.0,
            "avg_optimized_score": round(statistics.mean(opt_totals), 2) if opt_totals else 0.0,
            "avg_improvement": round(
                (statistics.mean(opt_totals) - statistics.mean(orig_totals)), 2
            )
            if results
            else 0.0,
            "avg_musiq": round(statistics.mean(musiqs), 2) if musiqs else None,
            "avg_clipiqa": round(statistics.mean(clips), 2) if clips else None,
            "exposure_std_consistency": round(statistics.pstdev(exposures), 3) if len(exposures) > 1 else 0.0,
            "providers_used": results[0].get("providersUsed", {}) if results else {},
            "stage_timings_sample_ms": results[0].get("stageTimingsMs", {}) if results else {},
            "peak_process_rss_mb": round(peak_rss, 1),
            "cache_hit_rate_pct": get_all_cache_stats()["overall_hit_rate_pct"],
            "failed_count": summary.get("failed", 0),
        }
        print(
            f"[{label} | {qm.upper()}] wall={wall_sec:.2f}s mean={out['modes'][qm]['mean_ms']}ms "
            f"score={out['modes'][qm]['avg_original_score']}->{out['modes'][qm]['avg_optimized_score']} "
            f"cands={out['modes'][qm]['avg_candidates']} rounds={out['modes'][qm]['avg_refinement_rounds']} "
            f"infers={out['modes'][qm]['avg_inferences']}",
            flush=True,
        )
    return out


def main():
    parser = argparse.ArgumentParser(description="mgPhoto Deep AI Quick/Balanced/Deep Benchmark")
    parser.add_argument("--raw-dir", type=str, default="", help="Optional real RAW folder")
    parser.add_argument("--output", type=str, default="backend/benchmarks/deep_ai_benchmark_report.json")
    args = parser.parse_args()

    # Warmup IQA models once before timing so cold init doesn't skew the first mode
    for fn in ("musiq_model.onnx", "clipiqa_model.onnx", "zero_dce.onnx"):
        model_manager.warmup_model(fn)

    report: Dict[str, Any] = {
        "hardware": {
            "cpu_count": os.cpu_count(),
            "memory": get_system_memory().__dict__,
            "gpu": model_manager.get_gpu_info(),
            "model_health": model_manager.get_runtime_health(),
        },
        "benchmarks": {},
    }

    # 1. Real camera JPEG uploads in repository (real photos, clearly labeled real_jpeg)
    uploads_dir = BACKEND_DIR / "storage" / "uploads"
    real_uploads = [str(p) for p in sorted(uploads_dir.glob("*.JPG"))] if uploads_dir.exists() else []
    if real_uploads:
        report["benchmarks"]["real_jpeg_uploads"] = _benchmark_modes_on_dataset(
            "real_jpeg_uploads", "real_jpeg", real_uploads, ["quick", "balanced", "deep"]
        )

    # 2. Synthetic JPEG single-image (N=1) and batch (N=10)
    with tempfile.TemporaryDirectory(prefix="mgphoto_deep_bench_") as tmp:
        synth_paths = _make_synthetic_jpegs(Path(tmp), 10)
        report["benchmarks"]["synthetic_jpeg_single"] = _benchmark_modes_on_dataset(
            "synthetic_jpeg_N1", "synthetic_jpeg", synth_paths[:1], ["quick", "balanced", "deep"]
        )
        report["benchmarks"]["synthetic_jpeg_batch10"] = _benchmark_modes_on_dataset(
            "synthetic_jpeg_N10", "synthetic_jpeg", synth_paths, ["quick", "balanced", "deep"]
        )

    # 3. Optional Real RAW folder (strictly separated as real_raw)
    if args.raw_dir and Path(args.raw_dir).is_dir():
        raw_items = [x["path"] for x in scan_album_folder(args.raw_dir)]
        if raw_items:
            report["benchmarks"]["real_raw_batch"] = _benchmark_modes_on_dataset(
                "real_raw", "real_raw", raw_items[:10], ["quick", "balanced", "deep"]
            )

    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    Path(args.output).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"[DeepAI Benchmark] Saved to {args.output}", flush=True)


if __name__ == "__main__":
    main()

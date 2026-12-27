"""Representative multi-scene AI & performance benchmark for mgPhoto.

Measures cold vs warm latency, median/P95, per-stage timings, peak RSS memory,
actual models used, actual execution providers, candidate counts, and inference counts
across real uploads and diverse representative scenes (single-photo and batch paths).
"""

from __future__ import annotations

import json
import statistics
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List

_BACKEND_DIR = str(Path(__file__).resolve().parents[1])
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

import cv2
import numpy as np

from ai.auto_develop_engine import neural_auto_develop
from ai.model_manager import model_manager
from core.memory_manager import get_system_memory


def _save_rgb(path: Path, rgb_u8: np.ndarray) -> str:
    cv2.imwrite(str(path), cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 94])
    return str(path)


def _create_representative_dataset(tmp_dir: Path) -> List[Dict[str, str]]:
    dataset: List[Dict[str, str]] = []
    uploads = Path(_BACKEND_DIR) / "storage" / "uploads"
    for name, label in [("IMG_0638.JPG", "real_church_event_0638"), ("IMG_0657.JPG", "real_event_0657")]:
        p = uploads / name
        if p.exists():
            dataset.append({"id": label, "path": str(p)})

    # 1. Church interior (warm amber wood + vertical pillars)
    church = np.full((640, 960, 3), (88, 64, 38), dtype=np.uint8)
    for x in range(60, 920, 110):
        cv2.rectangle(church, (x, 20), (x + 28, 620), (138, 102, 58), -1)
    cv2.rectangle(church, (360, 80), (600, 220), (225, 200, 165), -1)
    dataset.append({"id": "synthetic_church_interior", "path": _save_rgb(tmp_dir / "church.jpg", church)})

    # 2. Stage spotlight (dark surround + bright spotlight)
    stage = np.full((640, 960, 3), (12, 14, 22), dtype=np.uint8)
    cv2.circle(stage, (480, 290), 140, (235, 215, 195), -1)
    cv2.circle(stage, (480, 290), 85, (250, 245, 238), -1)
    dataset.append({"id": "synthetic_stage_spotlight", "path": _save_rgb(tmp_dir / "stage.jpg", stage)})

    # 3. Landscape (blue sky + green foliage)
    land = np.zeros((640, 960, 3), dtype=np.uint8)
    land[:340, :] = (78, 142, 218)
    land[340:, :] = (54, 128, 62)
    dataset.append({"id": "synthetic_landscape", "path": _save_rgb(tmp_dir / "landscape.jpg", land)})

    # 4. Architecture (neutral concrete + strong orthogonal grid)
    arch = np.full((640, 960, 3), (145, 148, 152), dtype=np.uint8)
    for x in range(40, 920, 80):
        cv2.line(arch, (x, 0), (x, 640), (45, 48, 52), 4)
    for y in range(40, 620, 80):
        cv2.line(arch, (0, y), (960, y), (45, 48, 52), 4)
    dataset.append({"id": "synthetic_architecture", "path": _save_rgb(tmp_dir / "architecture.jpg", arch)})

    # 5. Night / Low-light
    night = np.full((640, 960, 3), (22, 26, 36), dtype=np.uint8)
    cv2.circle(night, (220, 180), 30, (240, 200, 120), -1)
    cv2.circle(night, (740, 200), 24, (220, 190, 140), -1)
    dataset.append({"id": "synthetic_night_lowlight", "path": _save_rgb(tmp_dir / "night.jpg", night)})

    # 6. High Dynamic Range (bright sky + dark foreground)
    hdr = np.zeros((640, 960, 3), dtype=np.uint8)
    hdr[:320, :] = (242, 244, 248)
    hdr[320:, :] = (28, 30, 34)
    dataset.append({"id": "synthetic_hdr_scene", "path": _save_rgb(tmp_dir / "hdr.jpg", hdr)})

    return dataset


def main() -> None:
    report: Dict[str, Any] = {
        "hardware_gpu": model_manager.get_gpu_info(),
        "initial_rss_mb": get_system_memory().process_rss_mb,
        "single_photo": {},
        "batch": {},
        "diagnostics": [],
    }

    with tempfile.TemporaryDirectory(prefix="mgphoto_bench_") as tmp:
        dataset = _create_representative_dataset(Path(tmp))

        # Cold run (first run loads ONNX sessions)
        t_cold = time.perf_counter()
        cold_rep = neural_auto_develop.auto_develop_photo(
            dataset[0]["path"], mode="natural", quality_mode="balanced"
        )
        cold_ms = round((time.perf_counter() - t_cold) * 1000.0, 1)
        report["cold_first_run"] = {
            "image_id": dataset[0]["id"],
            "elapsed_ms": cold_ms,
            "models_used": cold_rep.get("modelsUsed", []),
            "providers_used": cold_rep.get("providersUsed", {}),
            "stage_timings_ms": cold_rep.get("stageTimingsMs", {}),
        }

        # Warm single-photo benchmarks across quality modes
        for qmode in ("quick", "balanced", "deep"):
            latencies: List[float] = []
            items: List[Dict[str, Any]] = []
            peak_rss = get_system_memory().process_rss_mb

            for entry in dataset:
                t0 = time.perf_counter()
                rep = neural_auto_develop.auto_develop_photo(
                    entry["path"], mode="natural", quality_mode=qmode
                )
                dt = round((time.perf_counter() - t0) * 1000.0, 1)
                latencies.append(dt)
                rss = get_system_memory().process_rss_mb
                if rss > peak_rss:
                    peak_rss = rss
                items.append(
                    {
                        "id": entry["id"],
                        "genre": rep["analysis"]["genre"],
                        "genre_vi": rep["analysis"]["genreLabelVi"],
                        "scene_confidence": rep["analysis"].get("sceneConfidence"),
                        "face_count": rep["analysis"]["faceCount"],
                        "orig_score": rep["originalScore"]["total"],
                        "opt_score": rep["optimizedScore"]["total"],
                        "improvement": rep["improvement"],
                        "preserved_original": rep["preservedOriginal"],
                        "candidates_tested": rep["candidatesTested"],
                        "inference_count": rep.get("inferenceCount", 0),
                        "elapsed_ms": dt,
                        "stage_timings_ms": rep.get("stageTimingsMs", {}),
                        "providers_used": rep.get("providersUsed", {}),
                        "applied_ev": rep["appliedParams"]["exposure"],
                        "applied_temp": rep["appliedParams"]["temp"],
                    }
                )

            sorted_lat = sorted(latencies)
            p95_idx = min(len(sorted_lat) - 1, int(round(0.95 * (len(sorted_lat) - 1))))
            report["single_photo"][qmode] = {
                "count": len(items),
                "median_ms": round(statistics.median(latencies), 1),
                "p95_ms": sorted_lat[p95_idx],
                "peak_rss_mb": peak_rss,
                "items": items,
            }

        # Batch path benchmark (balanced mode)
        t_batch = time.perf_counter()
        batch_res = neural_auto_develop.auto_develop_batch(
            [e["path"] for e in dataset],
            mode="natural",
            quality_mode="balanced",
        )
        batch_ms = round((time.perf_counter() - t_batch) * 1000.0, 1)
        report["batch"]["balanced"] = {
            "count": batch_res["count"],
            "failed_count": batch_res["failed_count"],
            "total_ms": batch_ms,
            "avg_ms_per_photo": round(batch_ms / max(1, batch_res["count"]), 1),
            "peak_rss_mb": get_system_memory().process_rss_mb,
        }

        report["diagnostics"] = model_manager.get_truthful_diagnostics()

    out_path = Path(__file__).resolve().parent / "ux_ai_audit_benchmark_report.json"
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Benchmark written to {out_path}")
    print(json.dumps({
        "cold_first_run_ms": report["cold_first_run"]["elapsed_ms"],
        "quick_median_ms": report["single_photo"]["quick"]["median_ms"],
        "quick_p95_ms": report["single_photo"]["quick"]["p95_ms"],
        "balanced_median_ms": report["single_photo"]["balanced"]["median_ms"],
        "balanced_p95_ms": report["single_photo"]["balanced"]["p95_ms"],
        "deep_median_ms": report["single_photo"]["deep"]["median_ms"],
        "deep_p95_ms": report["single_photo"]["deep"]["p95_ms"],
        "batch_balanced_total_ms": report["batch"]["balanced"]["total_ms"],
        "peak_rss_mb": report["batch"]["balanced"]["peak_rss_mb"],
    }, indent=2))


if __name__ == "__main__":
    main()

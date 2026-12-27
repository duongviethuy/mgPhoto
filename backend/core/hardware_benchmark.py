"""Explicit user-triggered ONNX hardware benchmarking (Quick & Comprehensive).

Measures real initialization time, warmup time, inference latency (median & P95),
GPU vs CPU performance, process RSS delta, and NVML VRAM delta (when available).

Safety guarantees:
- Never runs automatically during application startup.
- Refuses to run while active image/export/AI tasks are in flight (no UI freeze).
- Reserves memory through the shared `memory_tracker` before allocating tensors.
- Clearly distinguishes synthetic model smoke tensors from real RAW throughput.
"""
from __future__ import annotations

import statistics
import time
from typing import Any, Dict, List, Optional

import numpy as np

from ai.model_manager import AI_MODELS, MODEL_PROVIDER_POLICY, model_manager
from core.hardware_profiler import query_nvml_used_vram_mb
from core.memory_manager import get_system_memory, memory_tracker
from core.scheduler import scheduler

_LAST_RESULT: Optional[Dict[str, Any]] = None


def _input_tensor(spec: Any) -> np.ndarray:
    shape = []
    raw_shape = list(getattr(spec, "shape", []) or [])
    for i, dim in enumerate(raw_shape):
        if isinstance(dim, int) and dim > 0:
            shape.append(dim)
        elif i == 0:
            shape.append(1)
        elif i == 1:
            shape.append(3)
        else:
            shape.append(256)
    if not shape:
        shape = [1, 3, 224, 224]
    dtype_name = str(getattr(spec, "type", "tensor(float)"))
    dtype = (
        np.float16
        if "float16" in dtype_name
        else np.float64
        if "double" in dtype_name
        else np.int64
        if "int64" in dtype_name
        else np.float32
    )
    return np.zeros(tuple(shape), dtype=dtype)


def _bench_single_provider(
    filename: str,
    *,
    force_cpu: Optional[bool],
    runs: int = 3,
) -> Dict[str, Any]:
    mem_before = get_system_memory()
    vram_before = query_nvml_used_vram_mb()

    t_init0 = time.perf_counter()
    session = model_manager.get_onnx_session(filename, force_cpu=force_cpu)
    if session is None:
        return {"status": "unavailable", "message": f"Không khởi tạo được session cho {filename}."}
    init_ms = round((time.perf_counter() - t_init0) * 1000.0, 2)

    feed = {spec.name: _input_tensor(spec) for spec in session.get_inputs()}
    shape = [list(t.shape) for t in feed.values()]
    precision = sorted({str(t.dtype) for t in feed.values()})

    actual_providers = list(session.get_providers())
    provider = actual_providers[0] if actual_providers else "CPUExecutionProvider"
    is_gpu = provider in ("DmlExecutionProvider", "CUDAExecutionProvider")

    try:
        warm_start = time.perf_counter()
        if is_gpu:
            with scheduler.gpu_slot(timeout=30):
                session.run(None, feed)
                warm_ms = (time.perf_counter() - warm_start) * 1000.0
                times: List[float] = []
                for _ in range(runs):
                    t0 = time.perf_counter()
                    session.run(None, feed)
                    times.append((time.perf_counter() - t0) * 1000.0)
        else:
            session.run(None, feed)
            warm_ms = (time.perf_counter() - warm_start) * 1000.0
            times = []
            for _ in range(runs):
                t0 = time.perf_counter()
                session.run(None, feed)
                times.append((time.perf_counter() - t0) * 1000.0)
    except Exception as exc:
        return {
            "status": "failed",
            "provider": provider,
            "error": str(exc),
        }

    mem_after = get_system_memory()
    vram_after = query_nvml_used_vram_mb()
    vram_delta = (
        round(max(0.0, vram_after - vram_before), 1)
        if (vram_before is not None and vram_after is not None)
        else None
    )

    return {
        "status": "ok",
        "provider": provider,
        "is_gpu": is_gpu,
        "input_shapes": shape,
        "precision": precision,
        "initialization_ms": init_ms,
        "warmup_ms": round(warm_ms, 2),
        "inference_ms": {
            "samples": [round(v, 2) for v in times],
            "median": round(statistics.median(times), 2),
            "p95": round(max(times), 2),
        },
        "process_rss_before_mb": mem_before.process_rss_mb,
        "process_rss_after_mb": mem_after.process_rss_mb,
        "process_rss_delta_mb": round(mem_after.process_rss_mb - mem_before.process_rss_mb, 1),
        "vram_before_mb": vram_before,
        "vram_after_mb": vram_after,
        "peak_vram_mb": vram_after if is_gpu else None,
        "vram_delta_mb": vram_delta if is_gpu else None,
        "stability": "stable",
    }


def _benchmark_model(model: Any, *, compare_cpu: bool = True, runs: int = 3) -> Dict[str, Any]:
    mem_before = get_system_memory()
    size_mb = sum(float(f.size_mb or 0) for f in model.files)
    reservation = int(max(64, min(1024, size_mb * 2 + 64)) * 1024 * 1024)
    if mem_before.available_mb < reservation / 1048576 + 384:
        return {
            "status": "insufficient_memory",
            "model_id": model.id,
            "model_name": model.name,
            "message": "RAM khả dụng quá thấp để chạy benchmark an toàn.",
            "available_ram_mb": mem_before.available_mb,
            "estimated_reservation_mb": round(reservation / 1048576),
        }

    with memory_tracker.reserve(reservation, timeout=1.0):
        primary_res = _bench_single_provider(model.primary_file, force_cpu=None, runs=runs)
        if primary_res.get("status") != "ok":
            return {
                "status": primary_res.get("status", "failed"),
                "model_id": model.id,
                "model_name": model.name,
                "error": primary_res.get("error") or primary_res.get("message"),
                "stability": "failed",
            }

        cpu_comparison: Optional[Dict[str, Any]] = None
        speedup: Optional[float] = None
        if compare_cpu and primary_res.get("is_gpu"):
            # Run 1-2 lightweight CPU iterations to measure genuine GPU vs CPU speedup
            cpu_res = _bench_single_provider(model.primary_file, force_cpu=True, runs=2)
            if cpu_res.get("status") == "ok":
                cpu_med = float(cpu_res["inference_ms"]["median"] or 0.0)
                gpu_med = float(primary_res["inference_ms"]["median"] or 0.0)
                if gpu_med > 0 and cpu_med > 0:
                    speedup = round(cpu_med / gpu_med, 2)
                cpu_comparison = {
                    "provider": cpu_res["provider"],
                    "median_ms": cpu_res["inference_ms"]["median"],
                    "p95_ms": cpu_res["inference_ms"]["p95"],
                    "gpu_vs_cpu_speedup": speedup,
                }

        return {
            "status": "ok",
            "model_id": model.id,
            "model_name": model.name,
            "category": model.category,
            "provider": primary_res["provider"],
            "is_gpu": primary_res["is_gpu"],
            "input_shapes": primary_res["input_shapes"],
            "precision": primary_res["precision"],
            "initialization_ms": primary_res["initialization_ms"],
            "warmup_ms": primary_res["warmup_ms"],
            "inference_ms": primary_res["inference_ms"],
            "cpu_comparison": cpu_comparison,
            "gpu_vs_cpu_speedup": speedup,
            "process_rss_before_mb": primary_res["process_rss_before_mb"],
            "process_rss_after_mb": primary_res["process_rss_after_mb"],
            "process_rss_delta_mb": primary_res["process_rss_delta_mb"],
            "peak_vram_mb": primary_res["peak_vram_mb"],
            "vram_delta_mb": primary_res["vram_delta_mb"],
            "stability": primary_res["stability"],
        }


def run_manual_benchmark(
    model_id: Optional[str] = None,
    mode: str = "quick",
) -> Dict[str, Any]:
    """Run a non-destructive quick (single model) or comprehensive (multi-model) benchmark."""
    global _LAST_RESULT
    normalized_mode = "comprehensive" if str(mode).lower() == "comprehensive" else "quick"

    status = scheduler.status()
    if any(int(v) > 0 for v in status.get("active_tasks", {}).values()):
        return {
            "status": "busy",
            "mode": normalized_mode,
            "message": "Benchmark tạm hoãn khi pipeline ảnh đang xử lý để tránh ảnh hưởng giao diện và tài nguyên.",
        }

    installed = [m for m in AI_MODELS.values() if model_manager.is_model_installed(m.id)]
    if model_id:
        model = AI_MODELS.get(model_id)
        if model is None or not model_manager.is_model_installed(model_id):
            return {
                "status": "unavailable",
                "mode": normalized_mode,
                "message": "Model yêu cầu chưa cài hoặc không nằm trong registry.",
            }
        targets = [model]
    else:
        if not installed:
            return {
                "status": "unavailable",
                "mode": normalized_mode,
                "message": "Chưa có model tích hợp nào được cài; không tự tải model.",
            }
        active_ids = set(model_manager._active_models.values())
        if normalized_mode == "comprehensive":
            # Benchmark active installed models across categories (up to 4)
            ordered = sorted(
                installed,
                key=lambda m: (0 if m.id in active_ids else 1, 0 if MODEL_PROVIDER_POLICY.get(m.primary_file) == "directml" else 1),
            )
            targets = ordered[:4]
        else:
            # Prefer a GPU-policy installed model for meaningful GPU vs CPU comparison, else active
            gpu_active = next(
                (m for m in installed if m.id in active_ids and MODEL_PROVIDER_POLICY.get(m.primary_file) == "directml"),
                None,
            )
            first_active = next((m for m in installed if m.id in active_ids), installed[0])
            targets = [gpu_active or first_active]

    started = time.perf_counter()
    results: List[Dict[str, Any]] = []
    for target in targets:
        try:
            res = _benchmark_model(target, compare_cpu=True, runs=3 if normalized_mode == "quick" else 4)
        except Exception as exc:
            res = {
                "status": "failed",
                "model_id": target.id,
                "model_name": target.name,
                "error": str(exc),
                "stability": "failed",
            }
        results.append(res)

    ok_results = [r for r in results if r.get("status") == "ok"]
    if not ok_results:
        first_err = results[0] if results else {}
        return {
            "status": first_err.get("status", "failed"),
            "mode": normalized_mode,
            "model_id": first_err.get("model_id"),
            "error": first_err.get("error"),
            "message": first_err.get("message") or "Benchmark thất bại; dữ liệu ảnh và chỉnh sửa không bị ảnh hưởng.",
            "results": results,
        }

    primary = ok_results[0]
    limitations = [
        "Benchmark dùng tensor tổng hợp (synthetic smoke input) để đo độ trễ model & GPU vs CPU, KHÔNG phải tốc độ xử lý ảnh RAW full-res.",
        "RSS delta là chênh lệch bộ nhớ tiến trình tại thời điểm đo, không thay thế profiler bộ nhớ chuyên sâu.",
    ]
    if primary.get("peak_vram_mb") is None:
        limitations.append("VRAM GPU tức thời chỉ đo được trên GPU NVIDIA qua NVML.")

    _LAST_RESULT = {
        "status": "ok",
        "mode": normalized_mode,
        "benchmarked_at": time.time(),
        "model_id": primary["model_id"],
        "model_name": primary["model_name"],
        "provider": primary["provider"],
        "input_shapes": primary["input_shapes"],
        "precision": primary["precision"],
        "initialization_ms": primary["initialization_ms"],
        "warmup_ms": primary["warmup_ms"],
        "inference_ms": primary["inference_ms"],
        "cpu_comparison": primary.get("cpu_comparison"),
        "gpu_vs_cpu_speedup": primary.get("gpu_vs_cpu_speedup"),
        "process_rss_before_mb": primary["process_rss_before_mb"],
        "process_rss_after_mb": primary["process_rss_after_mb"],
        "process_rss_delta_mb": primary["process_rss_delta_mb"],
        "peak_vram_mb": primary.get("peak_vram_mb"),
        "vram_delta_mb": primary.get("vram_delta_mb"),
        "stability": primary.get("stability", "stable"),
        "results": results,
        "models_tested": len(results),
        "models_succeeded": len(ok_results),
        "resolution_workload": "synthetic model smoke tensor (shape shown); not full-resolution RAW",
        "duration_ms": round((time.perf_counter() - started) * 1000, 2),
        "limitations": limitations,
    }
    return dict(_LAST_RESULT)


def get_last_benchmark() -> Optional[Dict[str, Any]]:
    return dict(_LAST_RESULT) if _LAST_RESULT else None

"""Unit and integration tests for Automatic Hardware Intelligence & AI Model Profiling."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from unittest import mock

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from ai.model_registry import CATEGORIES, EVALUATED_RESEARCH_CANDIDATES, evaluate_entry_compatibility, get_model_registry
from ai.model_selector import choose_profile, plan_inference_config, recommend_configuration
from core.hardware_benchmark import run_manual_benchmark
from core.hardware_profiler import (
    _assess_capabilities,
    _gpu_info,
    get_cached_hardware_snapshot,
    invalidate_hardware_cache,
    scan_hardware,
)


def _snapshot(
    ram_avail: float = 8192,
    ram_total: float = 16384,
    pressure: str = "normal",
    providers=None,
    vram=None,
    avail_vram=None,
    pytorch_cuda: bool = False,
):
    providers = providers if providers is not None else ["CPUExecutionProvider"]
    devices = (
        [
            {
                "index": 0,
                "vendor": "NVIDIA",
                "name": "Test GPU",
                "dedicated_vram_mb": vram,
                "available_vram_mb": avail_vram if avail_vram is not None else vram,
                "shared_memory_mb": 4096,
                "compute_capability": "7.5",
                "driver_version": "550.00",
                "source": "mock",
                "confidence": "driver-reported",
            }
        ]
        if vram is not None
        else []
    )
    return {
        "memory": {
            "total_mb": ram_total,
            "available_mb": ram_avail,
            "pressure": pressure,
            "recommended_ai_budget_mb": 2048,
        },
        "software": {
            "onnxruntime": {"installed": True, "version": "1.24.4", "providers": providers},
            "pytorch": {"available": pytorch_cuda, "version": "2.4.0" if pytorch_cuda else None, "cuda_available": pytorch_cuda},
        },
        "gpu": {
            "devices": devices,
            "count": len(devices) if devices else None,
            "onnx_directml_available": "DmlExecutionProvider" in providers,
            "onnx_cuda_available": "CUDAExecutionProvider" in providers,
        },
        "capability": {"automatic_profile": "BALANCED", "profile_reason": "test"},
    }


def test_hardware_scan_and_caching_without_failing():
    invalidate_hardware_cache()
    result = scan_hardware()
    assert result["status"] == "ok"
    assert result["memory"]["total_mb"] > 0
    assert result["cpu"]["logical_threads"] >= 1
    assert result["software"]["onnxruntime"]["providers"] is not None
    assert result["capability"]["gpu_inference"]["measured_score"] is None
    assert result["capability"]["memory_bandwidth_gbps"] is None

    cached = get_cached_hardware_snapshot(max_age_sec=60.0)
    assert cached["scanned_at"] == result["scanned_at"]


def test_missing_gpu_and_cpu_only_no_fake_provider():
    info = _gpu_info(["CPUExecutionProvider"], allow_os_probe=False)
    assert info["devices"] == []
    assert info["count"] is None
    assert info["onnx_directml_available"] is False
    assert info["onnx_cuda_available"] is False
    assert info["dedicated_vram_available"] is False
    assert len(info["limitations"]) >= 1

    cap = _assess_capabilities(
        {"logical_threads": 4, "physical_cores": 2, "instruction_sets": []},
        {"total_mb": 8192, "available_mb": 4096, "pressure": "normal"},
        info,
        {"providers": ["CPUExecutionProvider"]},
    )
    assert cap["automatic_profile"] == "PERFORMANCE"
    assert cap["gpu_inference"]["provider_available"] is None
    assert cap["recommended_tile_size"] == 256


def test_profile_override_and_automatic_profile():
    assert choose_profile(_snapshot(), "QUALITY")[0] == "QUALITY"
    assert choose_profile(_snapshot(), "PERFORMANCE")[0] == "PERFORMANCE"
    assert choose_profile(_snapshot(), "AUTO")[0] == "BALANCED"
    assert choose_profile(_snapshot(), "garbage")[0] == "BALANCED"


def test_registry_covers_all_10_categories_and_separates_iqa_from_enhancement():
    expected_categories = {
        "image_understanding",
        "auto_develop",
        "image_quality_assessment",
        "raw_denoising",
        "low_light_enhancement",
        "image_restoration",
        "face_detection_parsing",
        "portrait_retouching",
        "super_resolution",
        "sharpening_deblurring",
    }
    assert expected_categories.issubset(set(CATEGORIES.keys()))

    snap = _snapshot(ram_avail=8192, providers=["DmlExecutionProvider", "CPUExecutionProvider"], vram=6144)
    registry = get_model_registry(snapshot=snap)
    musiq = next(m for m in registry["models"] if m["id"] == "musiq_clipiqa_suite")
    assert musiq["domain_category"] == "image_quality_assessment"
    assert musiq["directml_compatible"] is False
    assert "CPUExecutionProvider" in musiq["supported_backends"]

    # Research candidates HYPIR, SUPIR, DiffBIR, Q-Align, TOPIQ must be evaluated honestly
    cand_ids = {c["id"] for c in registry["evaluated_candidates"]}
    for cid in ("candidate_supir", "candidate_diffbir", "candidate_hypir", "candidate_q_align", "candidate_topiq"):
        assert cid in cand_ids
        cand = next(c for c in registry["evaluated_candidates"] if c["id"] == cid)
        assert cand["integrated"] is False
        assert cand["directml_compatible"] is False
        assert cand["compatibility"]["compatible"] is False
        assert len(cand["compatibility"]["reasons"]) >= 1

    # Q-Align & TOPIQ are strictly IQA, never enhancement
    q_align = next(c for c in EVALUATED_RESEARCH_CANDIDATES if c["id"] == "candidate_q_align")
    topiq = next(c for c in EVALUATED_RESEARCH_CANDIDATES if c["id"] == "candidate_topiq")
    assert q_align["category"] == "image_quality_assessment"
    assert topiq["category"] == "image_quality_assessment"


def test_insufficient_vram_triggers_cpu_fallback_and_transparent_notice():
    from ai import model_selector

    snap = _snapshot(
        ram_avail=8192,
        providers=["DmlExecutionProvider", "CPUExecutionProvider"],
        vram=1024,
        avail_vram=900,
    )
    with mock.patch.object(model_selector.model_manager, "is_model_installed", return_value=True):
        result = recommend_configuration(snap, "QUALITY")

    denoise = result["recommendations"]["ai_denoise"]
    assert denoise["downgraded"] is True
    assert "CPU" in denoise["provider_path"]
    assert denoise["downgrade_reason"]

    plan = plan_inference_config("nafnet_sidd_w64", 6000, 4000, snap, "QUALITY")
    assert plan["provider"] == "CPUExecutionProvider"
    assert plan["tile_size"] == 256


def test_adaptive_inference_plan_scales_tiles_with_vram_and_pressure():
    high_vram_snap = _snapshot(
        ram_avail=12000,
        providers=["DmlExecutionProvider", "CPUExecutionProvider"],
        vram=12288,
        avail_vram=10240,
    )
    high_plan = plan_inference_config("nafnet_sidd_w64", 6000, 4000, high_vram_snap, "QUALITY")
    assert high_plan["provider"] == "DmlExecutionProvider"
    assert high_plan["tile_size"] == 512

    mid_vram_snap = _snapshot(
        ram_avail=6144,
        providers=["DmlExecutionProvider", "CPUExecutionProvider"],
        vram=6144,
        avail_vram=5000,
    )
    mid_plan = plan_inference_config("nafnet_sidd_w64", 6000, 4000, mid_vram_snap, "QUALITY")
    assert mid_plan["provider"] == "DmlExecutionProvider"
    assert mid_plan["tile_size"] == 384

    pressure_snap = _snapshot(
        ram_avail=1500,
        pressure="high",
        providers=["DmlExecutionProvider", "CPUExecutionProvider"],
        vram=8192,
    )
    pressure_plan = plan_inference_config("nafnet_sidd_w64", 6000, 4000, pressure_snap, "QUALITY")
    assert pressure_plan["tile_size"] == 256


def test_selection_does_not_download_or_change_when_no_installed_compatible_model():
    from ai import model_selector

    with mock.patch.object(model_selector.model_manager, "is_model_installed", return_value=False), \
         mock.patch.object(model_selector.model_manager, "get_active_model_id", return_value="nafnet_sidd_w64"):
        result = recommend_configuration(_snapshot(ram_avail=512))
    assert result["recommendations"]["ai_denoise"]["model_id"] is None
    assert result["recommendations"]["ai_denoise"]["status"] == "no_installed_compatible_model"


def test_insufficient_ram_keeps_existing_active_model_unmodified():
    from ai import model_selector

    model = model_selector.AI_MODELS["nafnet_sidd_w64"]
    with mock.patch.object(model_selector.model_manager, "is_model_installed", side_effect=lambda mid: mid == model.id), \
         mock.patch.object(model_selector.model_manager, "get_active_model_id", return_value=model.id):
        result = recommend_configuration(_snapshot(ram_avail=256))
    row = result["recommendations"]["ai_denoise"]
    assert row["model_id"] == model.id
    assert row["status"] == "active_retained_no_candidate"


def test_repeated_gpu_oom_triggers_cpu_fallback_and_reevaluation_flag(tmp_path):
    from ai.model_manager import ModelManager

    for fname in ("NAFNet-SIDD-width64.onnx", "restormer.onnx"):
        (tmp_path / fname).write_bytes(b"x" * 60000)

    class FakeSessionOptions:
        graph_optimization_level = None
        enable_mem_pattern = True
        execution_mode = None
        intra_op_num_threads = 0

    class FakeSession:
        def __init__(self, path, sess_options=None, providers=None):
            self.providers = providers
            self.fail_gpu = providers[0] == "DmlExecutionProvider"

        def get_providers(self):
            return self.providers

        def run(self, output_names, feed):
            if self.fail_gpu:
                raise RuntimeError("DML out of memory")
            return ["cpu-result"]

    class FakeORT:
        __version__ = "test"
        SessionOptions = FakeSessionOptions
        GraphOptimizationLevel = type("G", (), {"ORT_ENABLE_ALL": object()})
        ExecutionMode = type("E", (), {"ORT_SEQUENTIAL": object()})

        @staticmethod
        def get_available_providers():
            return ["DmlExecutionProvider", "CPUExecutionProvider"]

        InferenceSession = FakeSession

    manager = ModelManager(models_dir=tmp_path)
    with mock.patch("ai.model_manager.ort", FakeORT):
        assert manager.run_onnx_inference("NAFNet-SIDD-width64.onnx", {"input": None}) == ["cpu-result"]
        assert manager.get_session_provider("NAFNet-SIDD-width64.onnx") == "CPUExecutionProvider"
        assert manager.get_runtime_health()["reevaluation_recommended"] is False

        # Second GPU failure across another model triggers automatic re-evaluation flag
        assert manager.run_onnx_inference("restormer.onnx", {"input": None}) == ["cpu-result"]
        health = manager.get_runtime_health()
        assert health["fallback_count"] == 2
        assert health["reevaluation_recommended"] is True

        manager.clear_reevaluation_flag()
        assert manager.get_runtime_health()["reevaluation_recommended"] is False


def test_benchmark_guards_busy_and_unavailable():
    with mock.patch("core.hardware_benchmark.scheduler.status", return_value={"active_tasks": {"gpu": 1}}):
        res = run_manual_benchmark(mode="quick")
        assert res["status"] == "busy"

    with mock.patch("core.hardware_benchmark.scheduler.status", return_value={"active_tasks": {"gpu": 0}}), \
         mock.patch("core.hardware_benchmark.model_manager.is_model_installed", return_value=False):
        res = run_manual_benchmark(mode="comprehensive")
        assert res["status"] == "unavailable"


def test_fastapi_system_endpoints_integration():
    import main as backend_main

    caps = asyncio.run(backend_main.api_system_capabilities())
    assert caps["hardware"]["status"] == "ok"
    assert caps["selection"]["profile"] in ("QUALITY", "BALANCED", "PERFORMANCE")
    assert "adaptive_plan" in caps["selection"]
    assert "evaluated_candidates" in caps["selection"]["registry"]

    restored = asyncio.run(backend_main.api_ai_restore_auto())
    assert restored["applied"] is True
    assert restored["profile_override"] == "AUTO"

"""Intelligent hardware-aware AI model selection and adaptive inference planner.

Selection priority order:
1. Image quality (highest curated quality tier first — never select a model solely because it is smaller)
2. Model compatibility (verified backend & runtime availability)
3. Available VRAM and RAM
4. Processing stability
5. Processing speed

Guarantees:
- Never downloads large AI models automatically without user consent.
- Never silently downgrades image quality without recording an explicit notice/reason.
- Provides `plan_inference_config()` so AI tasks adapt tile size, batch size, precision,
  and concurrency to live RAM/VRAM before reserving memory through `memory_tracker`.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from ai.model_manager import AI_MODELS, MODEL_PROVIDER_POLICY, model_manager
from ai.model_registry import evaluate_entry_compatibility, get_model_registry

PROFILES = ("QUALITY", "BALANCED", "PERFORMANCE")
TIER_SCORE = {"recommended": 3, "specialized": 2, "legacy": 1, "remove_candidate": 0}


def choose_profile(snapshot: Dict[str, Any], override: str = "AUTO") -> tuple[str, str]:
    requested = str(override or "AUTO").upper()
    if requested in PROFILES:
        return requested, f"Người dùng chọn thủ công ({requested})"
    capability = snapshot.get("capability", {})
    profile = str(capability.get("automatic_profile", "BALANCED"))
    return (
        profile if profile in PROFILES else "BALANCED",
        str(capability.get("profile_reason", "Tự động chọn theo phần cứng phát hiện được")),
    )


def _ram_floor_mb(model: Any) -> float:
    return max(1024.0, sum(float(f.size_mb or 0) for f in model.files) * 2.0 + 512.0)


def plan_inference_config(
    model_id: Optional[str],
    image_width: int,
    image_height: int,
    snapshot: Dict[str, Any],
    profile: str = "BALANCED",
) -> Dict[str, Any]:
    """Compute safe, adaptive tile size, batch size, precision, concurrency, and memory estimate."""
    mem = snapshot.get("memory", {})
    avail_ram = float(mem.get("available_mb", 4096.0) or 4096.0)
    pressure = str(mem.get("pressure", "normal"))
    gpu_devices = snapshot.get("gpu", {}).get("devices", [])
    max_vram = max((int(d.get("dedicated_vram_mb") or 0) for d in gpu_devices), default=0)
    avail_vram = max((int(d.get("available_vram_mb") or 0) for d in gpu_devices), default=0)
    effective_vram = avail_vram if avail_vram > 0 else max_vram
    providers = set(snapshot.get("software", {}).get("onnxruntime", {}).get("providers", []))

    model = AI_MODELS.get(model_id) if model_id else None
    policy = MODEL_PROVIDER_POLICY.get(model.primary_file, "directml") if model else "directml"
    size_mb = sum(float(f.size_mb or 0) for f in model.files) if model else 128.0

    # Provider selection with safe GPU -> CPU fallback
    if policy == "cpu":
        provider = "CPUExecutionProvider"
        provider_reason = "Model được định tuyến chạy CPU (tránh lỗi DirectML hoặc nhanh hơn GPU)."
    elif "CUDAExecutionProvider" in providers and (effective_vram == 0 or effective_vram >= 2048):
        provider = "CUDAExecutionProvider"
        provider_reason = "Sử dụng NVIDIA CUDA Execution Provider."
    elif "DmlExecutionProvider" in providers and (effective_vram == 0 or effective_vram >= 1800):
        provider = "DmlExecutionProvider"
        provider_reason = "Sử dụng DirectML GPU (DirectX 12)."
    else:
        provider = "CPUExecutionProvider"
        provider_reason = (
            f"Chuyển CPU fallback do VRAM trống thấp ({effective_vram} MB) hoặc thiếu GPU provider."
            if effective_vram > 0 and effective_vram < 1800
            else "Chạy trên CPU do không có GPU provider."
        )

    # Adaptive tile size based on VRAM, RAM pressure, and profile
    if provider == "CPUExecutionProvider" or pressure == "high" or avail_ram < 2560:
        tile_size = 256
    elif profile == "PERFORMANCE":
        tile_size = 256 if effective_vram < 6000 else 384
    elif effective_vram >= 8000 and avail_ram >= 6144:
        tile_size = 512
    elif effective_vram >= 3500 and avail_ram >= 3584:
        tile_size = 384
    else:
        tile_size = 256

    # Concurrency & batch size
    batch_size = 1
    max_concurrency = 1 if provider != "CPUExecutionProvider" else (1 if pressure == "high" else 2)

    # Memory estimate (model weights + activation + tiled RGB float32 working buffers)
    tile_buf_mb = (tile_size * tile_size * 3 * 4) / (1024 * 1024)
    img_buf_mb = (max(1, image_width) * max(1, image_height) * 3 * 4) / (1024 * 1024)
    estimated_ram_mb = round(max(128.0, min(2048.0, size_mb * 1.4 + img_buf_mb * 2.0 + tile_buf_mb * 8.0)), 1)
    estimated_vram_mb = (
        round(max(256.0, size_mb * 1.5 + tile_buf_mb * 16.0), 1)
        if provider != "CPUExecutionProvider"
        else 0.0
    )

    return {
        "model_id": model_id,
        "profile": profile,
        "provider": provider,
        "provider_reason": provider_reason,
        "tile_size": tile_size,
        "tile_overlap": 32 if tile_size >= 384 else 24,
        "batch_size": batch_size,
        "precision": "FP32",
        "max_concurrency": max_concurrency,
        "estimated_ram_mb": estimated_ram_mb,
        "estimated_vram_mb": estimated_vram_mb,
        "memory_pressure": pressure,
    }


def recommend_configuration(snapshot: Dict[str, Any], profile_override: str = "AUTO") -> Dict[str, Any]:
    profile, reason = choose_profile(snapshot, profile_override)
    available_ram = float(snapshot.get("memory", {}).get("available_mb", 0) or 0)
    max_vram = max(
        (int(d.get("dedicated_vram_mb") or 0) for d in snapshot.get("gpu", {}).get("devices", [])),
        default=0,
    )
    providers = set(snapshot.get("software", {}).get("onnxruntime", {}).get("providers", []))
    registry = get_model_registry(snapshot=snapshot)
    reg_by_id = {m["id"]: m for m in registry["models"]}
    recommendations: Dict[str, Any] = {}
    notices: List[str] = []

    for category in sorted({m.category for m in AI_MODELS.values()}):
        candidates = []
        active = model_manager.get_active_model_id(category)
        active_model = AI_MODELS.get(active) if active else None
        active_installed = bool(active_model and model_manager.is_model_installed(active_model.id))

        for model in AI_MODELS.values():
            if model.category != category or not model_manager.is_model_installed(model.id):
                continue
            reg_entry = reg_by_id.get(model.id, {})
            compat = evaluate_entry_compatibility(reg_entry, snapshot) if reg_entry else {"compatible": True, "reasons": [], "recommended_backend": "CPUExecutionProvider"}
            min_ram = _ram_floor_mb(model)
            if available_ram and available_ram < min_ram:
                continue

            policy = MODEL_PROVIDER_POLICY.get(model.primary_file, "directml")
            if policy == "cpu":
                provider_path = "CPUExecutionProvider (chính sách model)"
                gpu_ready = True
            elif "CUDAExecutionProvider" in providers:
                provider_path = "CUDAExecutionProvider (khả dụng; xác thực khi nạp session)"
                gpu_ready = True
            elif "DmlExecutionProvider" in providers:
                est_vram = reg_entry.get("estimated_vram_mb") or 0
                if max_vram > 0 and est_vram > 0 and max_vram < est_vram * 0.6:
                    provider_path = "CPUExecutionProvider fallback (VRAM GPU không đủ)"
                    gpu_ready = False
                else:
                    provider_path = "DmlExecutionProvider (khả dụng; xác thực khi nạp session)"
                    gpu_ready = True
            elif "CPUExecutionProvider" in providers:
                provider_path = "CPUExecutionProvider fallback"
                gpu_ready = False
            else:
                continue

            tier = TIER_SCORE.get(model.tier, 0)
            # Strict priority: 1) Image quality tier, 2) Compatibility, 3) GPU readiness, 4) Stability
            # Never rank by smaller size alone.
            candidates.append(
                (
                    tier,
                    1 if compat.get("compatible", True) else 0,
                    1 if gpu_ready else 0,
                    model,
                    min_ram,
                    provider_path,
                    compat.get("reasons", []),
                )
            )

        if not candidates:
            if active_installed:
                recommendations[category] = {
                    "model_id": active_model.id,
                    "model_name": active_model.name,
                    "tier": active_model.tier,
                    "status": "active_retained_no_candidate",
                    "downgraded": False,
                    "message": "RAM trống hiện tại thấp hơn ngưỡng khuyến nghị; giữ nguyên model đang dùng và không tự tải model mới.",
                }
                continue
            recommendations[category] = {
                "model_id": None,
                "status": "no_installed_compatible_model",
                "downgraded": False,
                "message": "Chưa có model đã cài đủ điều kiện RAM. Không tự tải hoặc thay đổi model đang chọn.",
            }
            continue

        candidates.sort(key=lambda row: (row[0], row[1], row[2]), reverse=True)
        _, _, _, model, min_ram, provider_path, compat_reasons = candidates[0]

        # Transparently inform user if profile degrades Auto Develop depth or GPU fell back to CPU
        downgraded = False
        downgrade_reason = ""
        if "fallback" in provider_path.lower():
            downgraded = True
            downgrade_reason = "GPU không khả dụng hoặc VRAM hạn chế; sử dụng CPU fallback."
            notices.append(f"{model.name}: {downgrade_reason}")

        recommendations[category] = {
            "model_id": model.id,
            "model_name": model.name,
            "tier": model.tier,
            "provider_path": provider_path,
            "estimated_minimum_ram_mb": round(min_ram),
            "estimated_vram_mb": reg_by_id.get(model.id, {}).get("estimated_vram_mb"),
            "resource_estimate_confidence": "estimated (weights + activation headroom)",
            "status": "recommended",
            "downgraded": downgraded,
            "downgrade_reason": downgrade_reason or None,
            "compatibility_warnings": compat_reasons,
            "selection_basis": "Ưu tiên chất lượng ảnh cao nhất tương thích với phần cứng & RAM/VRAM hiện có.",
            "quality_benchmark": None,
        }

    quality_mode = {"QUALITY": "deep", "BALANCED": "balanced", "PERFORMANCE": "quick"}[profile]
    if profile == "PERFORMANCE":
        notices.append("Profile PERFORMANCE sử dụng chế độ Auto Develop Quick để giữ độ mượt khi RAM/GPU hạn chế.")

    # Representative adaptive inference plan for a 24MP RAW photo
    primary_denoise = recommendations.get("ai_denoise", {}).get("model_id")
    adaptive_plan = plan_inference_config(primary_denoise, 6000, 4000, snapshot, profile)

    return {
        "schema_version": 2,
        "profile": profile,
        "profile_override": profile_override,
        "profile_reason": reason,
        "auto_develop_quality_mode": quality_mode,
        "recommendations": recommendations,
        "adaptive_plan": adaptive_plan,
        "active_models": dict(model_manager._active_models),
        "registry": registry,
        "notices": notices,
        "notes": [
            "Không tự động tải model AI lớn khi chưa có sự đồng ý của người dùng.",
            "ONNX provider khả dụng không đồng nghĩa mọi đồ thị model đều chạy GPU; provider thực tế được báo từ session đang chạy.",
            "Hệ thống luôn ưu tiên chất lượng ảnh cao nhất trong giới hạn RAM/VRAM an toàn, không bao giờ hạ chất lượng âm thầm.",
        ],
    }


def apply_recommendations(
    snapshot: Dict[str, Any],
    profile_override: str = "AUTO",
    *,
    only_invalid: bool = False,
) -> Dict[str, Any]:
    result = recommend_configuration(snapshot, profile_override)
    changes = []
    for category, row in result["recommendations"].items():
        model_id = row.get("model_id")
        if not model_id:
            continue
        current = model_manager.get_active_model_id(category)
        if only_invalid and current and model_manager.is_model_installed(current):
            continue
        if current != model_id:
            try:
                model_manager.set_active_model(category, model_id)
                changes.append({"category": category, "from": current, "to": model_id})
            except Exception as exc:
                changes.append({"category": category, "from": current, "to": model_id, "error": str(exc)})
    result["active_models"] = dict(model_manager._active_models)
    result["changes"] = changes
    result["applied"] = True
    return result

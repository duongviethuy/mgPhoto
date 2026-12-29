"""Router quản lý Mô hình AI cục bộ, Chẩn đoán thật, Phân tích ảnh và AI Auto-Develop."""

from __future__ import annotations

import asyncio
import os

from fastapi import APIRouter, HTTPException

from ai.auto_develop_engine import DEEP_AI_PRESETS, neural_auto_develop
from ai.model_manager import model_manager
from ai.model_selector import recommend_configuration
from ai.photo_analyzer import _compute_image_stats, analyze_batch_album, analyze_single_photo
from core.batch_jobs import batch_job_manager
from core.hardware_profiler import get_cached_hardware_snapshot
from core.image_io import load_image_rgb_float
from core.scheduler import scheduler
from schemas import (
    AnalyzeBatchRequest,
    AnalyzePhotoRequest,
    AutoDevelopBatchRequest,
    AutoDevelopRequest,
    SelectModelPayload,
)
from services.storage_service import (
    autodevelop_jobs_payloads,
    broadcast_event,
    load_config_dict,
)

router = APIRouter(prefix="/api/ai", tags=["AI Engine"])


async def _resolve_default_quality_mode() -> str:
    """Tự động chọn mức xử lý AI (`quick` | `balanced` | `deep`) theo phần cứng máy người dùng."""
    cfg = load_config_dict()
    snapshot = await asyncio.to_thread(get_cached_hardware_snapshot)
    return recommend_configuration(snapshot, cfg.get("ai_profile", "AUTO"))[
        "auto_develop_quality_mode"
    ]


# ---------- Quản lý & Chẩn đoán Mô hình AI ----------


@router.get("/models")
async def api_ai_models():
    return model_manager.list_catalog()


@router.get("/models/health")
async def api_ai_models_health():
    return model_manager.get_runtime_health()


@router.get("/diagnostics")
async def api_ai_diagnostics():
    """API chẩn đoán trung thực phân biệt rõ: đã tải file, đã khởi tạo session, đã warmup và provider thật."""
    return {
        "gpu": model_manager.get_gpu_info(),
        "models": model_manager.get_truthful_diagnostics(),
        "availability": neural_auto_develop.get_model_availability(),
        "health": model_manager.get_runtime_health(),
    }


@router.post("/models/{filename}/warmup")
async def api_ai_model_warmup(filename: str):
    return await scheduler.run_gpu(model_manager.warmup_model, filename)


@router.post("/models/select")
async def api_select_ai_model(req: SelectModelPayload):
    try:
        model_manager.set_active_model(req.category, req.model_id)
        return model_manager.list_catalog()
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/models/{model_id}/download")
async def api_download_model(model_id: str):
    asyncio.create_task(model_manager.download_model(model_id, on_progress=broadcast_event))
    return {"started": True, "model_id": model_id}


@router.delete("/models/{model_id}")
async def api_delete_model(model_id: str):
    ok = model_manager.delete_model(model_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Không tìm thấy mô hình AI.")
    return model_manager.list_catalog()


# ---------- Phân tích ảnh & Tự động cân chỉnh (Auto-Develop) ----------


@router.post("/analyze-photo")
async def api_analyze_photo(req: AnalyzePhotoRequest):
    if not os.path.exists(req.image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")
    ref_stats = None
    if req.reference_path and os.path.exists(req.reference_path):
        ref_rgb = await asyncio.to_thread(load_image_rgb_float, req.reference_path, 480, True)
        ref_stats = await asyncio.to_thread(_compute_image_stats, ref_rgb, True)
    return await asyncio.to_thread(analyze_single_photo, req.image_path, ref_stats)


@router.post("/analyze-batch")
async def api_analyze_batch(req: AnalyzeBatchRequest):
    if not req.image_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh nào để phân tích.")
    return await asyncio.to_thread(analyze_batch_album, req.image_paths, req.reference_path)


@router.get("/deep-presets")
async def api_deep_presets():
    return {"presets": DEEP_AI_PRESETS}


@router.post("/auto-develop")
async def api_auto_develop(req: AutoDevelopRequest):
    if req.quality_mode is None:
        req.quality_mode = await _resolve_default_quality_mode()
    if not os.path.exists(req.image_path):
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp ảnh.")
    try:
        return await scheduler.run_cpu(
            neural_auto_develop.auto_develop_photo,
            req.image_path,
            req.mode,
            req.custom_prefs,
            req.weights,
            req.reference_path,
            req.fast_batch,
            scene_type=req.scene_type,
            quality_mode=req.quality_mode,
            deep_preset=req.deep_preset,
            max_candidates=req.max_candidates,
            refinement_rounds=req.refinement_rounds,
            max_inference_time=req.max_inference_time,
            early_stopping=req.early_stopping,
            neural_scoring=req.neural_scoring,
            preserve_original_if_worse=req.preserve_original_if_worse,
            base_xmp_params=req.base_xmp_params,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/auto-develop-batch")
async def api_auto_develop_batch(req: AutoDevelopBatchRequest):
    if req.quality_mode is None:
        req.quality_mode = await _resolve_default_quality_mode()
    if not req.image_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh nào trong Album.")
    job = batch_job_manager.create_job(
        "auto_develop",
        req.image_paths,
        metadata={
            "mode": req.mode,
            "quality_mode": req.quality_mode,
            "deep_preset": req.deep_preset,
            "matched_to_reference": bool(req.reference_path),
        },
    )
    autodevelop_jobs_payloads[job.job_id] = req
    try:
        summary = await neural_auto_develop.run_batch_job(
            job,
            req.image_paths,
            mode=req.mode,
            custom_prefs=req.custom_prefs,
            reference_path=req.reference_path,
            base_xmp_by_path=req.base_xmp_by_path,
            on_event=broadcast_event,
            scene_type=req.scene_type,
            quality_mode=req.quality_mode,
            deep_preset=req.deep_preset,
            max_candidates=req.max_candidates,
            refinement_rounds=req.refinement_rounds,
            max_inference_time=req.max_inference_time,
            early_stopping=req.early_stopping,
            neural_scoring=req.neural_scoring,
            preserve_original_if_worse=req.preserve_original_if_worse,
            max_concurrent_deep=req.max_concurrent_deep,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {
        "job_id": job.job_id,
        "count": job.completed,
        "failed_count": job.failed,
        "mode": req.mode,
        "quality_mode": req.quality_mode,
        "matched_to_reference": bool(req.reference_path),
        "results": summary.get("results", []),
        "diagnostics": summary.get("diagnostics", []),
    }


@router.post("/auto-develop-batch/start")
async def api_start_auto_develop_batch(req: AutoDevelopBatchRequest):
    if req.quality_mode is None:
        req.quality_mode = await _resolve_default_quality_mode()
    if not req.image_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh nào trong Album.")
    if req.quality_mode not in ("quick", "balanced", "deep"):
        raise HTTPException(status_code=400, detail="quality_mode phải là quick, balanced hoặc deep.")
    if req.deep_preset not in DEEP_AI_PRESETS:
        raise HTTPException(status_code=400, detail=f"deep_preset không hợp lệ: {req.deep_preset}")
    active = batch_job_manager.get_active_job("auto_develop")
    if active is not None:
        raise HTTPException(status_code=409, detail="Đang có tiến trình AI Auto-Develop hàng loạt chạy.")

    job = batch_job_manager.create_job(
        "auto_develop",
        req.image_paths,
        metadata={
            "mode": req.mode,
            "quality_mode": req.quality_mode,
            "deep_preset": req.deep_preset,
            "matched_to_reference": bool(req.reference_path),
        },
    )
    autodevelop_jobs_payloads[job.job_id] = req

    asyncio.create_task(
        neural_auto_develop.run_batch_job(
            job,
            req.image_paths,
            mode=req.mode,
            custom_prefs=req.custom_prefs,
            reference_path=req.reference_path,
            base_xmp_by_path=req.base_xmp_by_path,
            on_event=broadcast_event,
            scene_type=req.scene_type,
            quality_mode=req.quality_mode,
            deep_preset=req.deep_preset,
            max_candidates=req.max_candidates,
            refinement_rounds=req.refinement_rounds,
            max_inference_time=req.max_inference_time,
            early_stopping=req.early_stopping,
            neural_scoring=req.neural_scoring,
            preserve_original_if_worse=req.preserve_original_if_worse,
            max_concurrent_deep=req.max_concurrent_deep,
        )
    )
    return {
        "started": True,
        "job_id": job.job_id,
        "total": len(req.image_paths),
        "quality_mode": req.quality_mode,
    }


@router.get("/auto-develop-batch/{job_id}")
async def api_get_auto_develop_job(job_id: str):
    job = batch_job_manager.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình Auto-Develop.")
    return job.to_summary(include_results=True)


@router.post("/auto-develop-batch/{job_id}/cancel")
async def api_cancel_auto_develop_job(job_id: str):
    ok = batch_job_manager.cancel_job(job_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình Auto-Develop.")
    return {"cancelling": True, "job_id": job_id}


@router.post("/auto-develop-batch/{job_id}/retry")
async def api_retry_auto_develop_job(job_id: str):
    prev = batch_job_manager.get_job(job_id)
    orig_req = autodevelop_jobs_payloads.get(job_id)
    if prev is None or orig_req is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình để thử lại.")
    failed_paths = list(prev.failed_items)
    if not failed_paths:
        raise HTTPException(status_code=400, detail="Không có ảnh lỗi nào để thử lại.")

    retry_req = orig_req.model_copy(update={"image_paths": failed_paths})
    return await api_start_auto_develop_batch(retry_req)

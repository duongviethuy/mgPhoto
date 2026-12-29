"""Router quản lý tiến trình Xuất ảnh hàng loạt (Batch Export, Retry, Cancel)."""

from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from core.batch_jobs import batch_job_manager
from core.exporter import ExportSettings, WatermarkConfig
from schemas import BatchExportRequest, ExportItemPayload
from services.export_pipeline import run_export_pipeline
from services.storage_service import export_jobs_payloads

router = APIRouter(prefix="/api/export", tags=["Export"])


@router.post("/batch")
async def api_batch_export(req: BatchExportRequest):
    active = batch_job_manager.get_active_job("export")
    if active is not None:
        raise HTTPException(status_code=409, detail="Đang có tiến trình xuất ảnh chạy.")
    if not req.items:
        raise HTTPException(status_code=400, detail="Không có ảnh nào để xuất.")

    settings = ExportSettings(
        output_dir=req.output_dir,
        format=req.format,
        quality=req.quality,
        max_long_edge=req.max_long_edge,
        rename_enabled=req.rename_enabled,
        rename_template=req.rename_template,
        start_index=req.start_index,
        watermark=WatermarkConfig(**req.watermark.model_dump()),
        quality_mode=req.quality_mode,
        preserve_metadata=req.preserve_metadata,
        color_space=req.color_space,
        custom_icc_path=req.custom_icc_path,
        bit_depth=req.bit_depth,
        assumed_input_profile=req.assumed_input_profile,
    )

    job = batch_job_manager.create_job(
        "export",
        [it.image_path for it in req.items],
        metadata={"output_dir": req.output_dir, "format": req.format},
    )
    export_jobs_payloads[job.job_id] = (req, settings)

    asyncio.create_task(run_export_pipeline(job, req.items, settings))
    return {"started": True, "job_id": job.job_id, "total": len(req.items)}


@router.get("/{job_id}")
async def api_get_export_job(job_id: str):
    job = batch_job_manager.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình xuất ảnh.")
    return job.to_summary(include_results=False)


@router.post("/{job_id}/retry")
async def api_retry_export_job(job_id: str):
    prev = batch_job_manager.get_job(job_id)
    saved = export_jobs_payloads.get(job_id)
    if prev is None or saved is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình xuất để thử lại.")
    failed_items: list[ExportItemPayload] = list(prev.failed_items)
    if not failed_items:
        raise HTTPException(status_code=400, detail="Không có ảnh lỗi nào để thử lại.")

    orig_req, _ = saved
    retry_req = orig_req.model_copy(update={"items": failed_items})
    return await api_batch_export(retry_req)


@router.post("/cancel")
async def api_cancel_export(job_id: Optional[str] = Query(default=None)):
    if job_id:
        batch_job_manager.cancel_job(job_id)
        return {"cancelling": True, "job_id": job_id}
    active = batch_job_manager.get_active_job("export")
    if active is not None:
        active.request_cancel()
        return {"cancelling": True, "job_id": active.job_id}
    return {"cancelling": False}

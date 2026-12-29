"""Router quản lý sức khỏe hệ thống, phần cứng, cấu hình, bộ nhớ đệm, hồ sơ màu và WebSocket.

NOTE (Bảo trì):
- Mọi thao tác quét phần cứng (`scan_hardware`) hoặc benchmark đều đẩy sang `asyncio.to_thread()`
  để không bao giờ chặn vòng lặp sự kiện FastAPI (event loop) khi giao diện đang tải ảnh.
"""

from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ai.model_manager import model_manager
from ai.model_selector import apply_recommendations, recommend_configuration
from core.batch_jobs import batch_job_manager
from core.cache_manager import clear_all_caches, get_all_cache_stats
from core.hardware_benchmark import get_last_benchmark, run_manual_benchmark
from core.hardware_profiler import get_cached_hardware_snapshot, scan_hardware
from core.icc_manager import (
    PROFILE_LABELS_VI,
    SUPPORTED_ASSUMED_INPUT_PROFILES,
    SUPPORTED_OUTPUT_PROFILES,
)
from core.memory_manager import memory_tracker
from core.scheduler import scheduler
from schemas import AIProfilePayload, BenchmarkPayload, ConfigPayload
from services.storage_service import CONFIG_FILE, load_config_dict, save_json, ws_clients

router = APIRouter(tags=["System & Config"])


@router.get("/api/health")
async def health():
    return {
        "status": "ok",
        "gpu": model_manager.get_gpu_info(),
        "memory": memory_tracker.stats(),
    }


@router.get("/api/system/status")
async def api_system_status():
    return {
        "scheduler": scheduler.status(),
        "models": model_manager.get_runtime_health(),
        "jobs": batch_job_manager.list_jobs(),
    }


@router.get("/api/system/capabilities")
async def api_system_capabilities():
    """Trả về thông số phần cứng thực tế, đề xuất AI thích ứng và trạng thái provider đang nạp."""
    snapshot = await asyncio.to_thread(get_cached_hardware_snapshot)
    cfg = await get_config()
    selection = recommend_configuration(snapshot, cfg.get("ai_profile", "AUTO"))
    runtime = model_manager.get_runtime_health()
    return {
        "hardware": snapshot,
        "selection": selection,
        "runtime": runtime,
        "last_benchmark": get_last_benchmark(),
        "reevaluation_recommended": bool(runtime.get("reevaluation_recommended", False)),
    }


@router.post("/api/system/hardware/scan")
async def api_hardware_scan():
    return await asyncio.to_thread(scan_hardware)


@router.post("/api/system/ai/re-evaluate")
async def api_ai_reevaluate(req: AIProfilePayload):
    cfg = await get_config()
    cfg["ai_profile"] = req.profile
    cfg["schema_version"] = 1
    save_json(CONFIG_FILE, cfg)
    snapshot = await asyncio.to_thread(scan_hardware)
    model_manager.clear_reevaluation_flag()
    return apply_recommendations(snapshot, req.profile, only_invalid=False)


@router.post("/api/system/ai/restore-auto")
async def api_ai_restore_auto():
    """Khôi phục chế độ chọn mô hình AI tự động theo phần cứng."""
    cfg = await get_config()
    cfg["ai_profile"] = "AUTO"
    cfg["schema_version"] = 1
    save_json(CONFIG_FILE, cfg)
    snapshot = await asyncio.to_thread(scan_hardware)
    model_manager.clear_reevaluation_flag()
    return apply_recommendations(snapshot, "AUTO", only_invalid=False)


@router.post("/api/system/benchmark")
async def api_hardware_benchmark(req: Optional[BenchmarkPayload] = None):
    mode = req.mode if req is not None else "quick"
    model_id = req.model_id if req is not None else None
    return await asyncio.to_thread(run_manual_benchmark, model_id, mode)


@router.post("/api/system/shutdown")
async def api_system_shutdown():
    """Hook tắt sạch do Electron gọi trước khi kết thúc tiến trình backend."""
    cancelled = batch_job_manager.cancel_all_active()
    clear_all_caches()
    model_manager.unload_all_sessions()
    return {"ok": True, "cancelled_jobs": cancelled}


@router.post("/api/system/caches/clear")
async def api_clear_caches():
    clear_all_caches()
    return {"ok": True, "caches": get_all_cache_stats()}


@router.get("/api/config")
async def get_config():
    return load_config_dict()


@router.post("/api/config")
async def update_config(req: ConfigPayload):
    cfg = await get_config()
    cfg["schema_version"] = 1
    if req.preset_folder is not None:
        cfg["preset_folder"] = req.preset_folder
    if req.last_album_folder is not None:
        cfg["last_album_folder"] = req.last_album_folder
    if req.export_format is not None:
        cfg["export_format"] = req.export_format
    if req.export_quality is not None:
        cfg["export_quality"] = req.export_quality
    if req.export_quality_mode is not None:
        cfg["export_quality_mode"] = req.export_quality_mode
    if req.preserve_metadata is not None:
        cfg["preserve_metadata"] = req.preserve_metadata
    if req.ai_profile is not None:
        cfg["ai_profile"] = req.ai_profile
    save_json(CONFIG_FILE, cfg)
    return cfg


@router.get("/api/color/profiles")
async def api_color_profiles():
    """Trả về danh sách không gian màu làm việc và các hồ sơ ICC xuất/nhập được hỗ trợ."""
    return {
        "working_space": "linear_rec2020",
        "working_space_label": PROFILE_LABELS_VI["linear_rec2020"],
        "output_profiles": [
            {"id": pid, "label": PROFILE_LABELS_VI.get(pid, pid)}
            for pid in SUPPORTED_OUTPUT_PROFILES
        ],
        "assumed_input_profiles": [
            {"id": pid, "label": PROFILE_LABELS_VI.get(pid, pid)}
            for pid in SUPPORTED_ASSUMED_INPUT_PROFILES
        ],
    }


@router.websocket("/ws/events")
async def ws_events(websocket: WebSocket):
    """Kênh WebSocket đẩy tiến độ xuất ảnh, Auto-Develop và tải mô hình AI theo thời gian thực."""
    await websocket.accept()
    ws_clients.add(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_clients.discard(websocket)
    except Exception:
        ws_clients.discard(websocket)

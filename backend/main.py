"""Điểm khởi chạy FastAPI Local Processing & AI Engine cho mgPhoto (kiến trúc mô-đun hóa).

Cấu trúc mô-đun sau khi refactor (từ 1.770 dòng -> 115 dòng gọn nhẹ, dễ bảo trì):
  - `schemas/api_models.py`      : Toàn bộ Pydantic request/response schemas
  - `services/storage_service.py`: Lưu cấu hình JSON nguyên tử, bộ đệm XMP, kênh WebSocket
  - `services/render_pipeline.py`: Pipeline xử lý ảnh đơn (AI + Linear Rec.2020 + Mask + 3D LUT)
  - `services/export_pipeline.py`: Pipeline xuất hàng loạt 3 tầng có giới hạn RAM
  - `routers/system_router.py`   : Sức khỏe hệ thống, phần cứng, cấu hình, ICC & WebSocket
  - `routers/album_router.py`    : Quét album, album gần đây, tải ảnh trực tiếp
  - `routers/image_router.py`    : Thumbnail, metadata EXIF/ICC, zoom đa độ phân giải, tile & preview
  - `routers/preset_router.py`   : Bộ màu (.xmp) & Bộ chỉnh sửa (Combos)
  - `routers/ai_router.py`       : Mô hình AI, chẩn đoán thật, phân tích ảnh & Auto-Develop
  - `routers/export_router.py`   : Xuất ảnh hàng loạt, thử lại ảnh lỗi & hủy tiến trình

NOTE (Tương thích ngược):
- Re-export các lớp/hàm cũ (`_process_single_image`, `_run_export_pipeline`, `api_system_capabilities`,
  `api_ai_restore_auto`, các Pydantic Payload...) để toàn bộ test hiện hữu và PyInstaller hoạt động ổn định.
"""

from __future__ import annotations

import asyncio
import multiprocessing
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ai.model_manager import model_manager
from ai.model_selector import apply_recommendations
from core.batch_jobs import batch_job_manager
from core.hardware_profiler import scan_hardware
from core.scheduler import scheduler

# Routers phân tách theo miền chức năng
from routers import (
    ai_router,
    album_router,
    export_router,
    image_router,
    preset_router,
    system_router,
)
from routers.system_router import api_ai_restore_auto, api_system_capabilities

# Re-exports tương thích ngược cho bộ test và các caller nội bộ
from schemas import (
    AdjustPayload,
    AIProfilePayload,
    AnalyzeBatchRequest,
    AnalyzePhotoRequest,
    AutoDevelopBatchRequest,
    AutoDevelopRequest,
    BatchExportRequest,
    BeautyPayload,
    BenchmarkPayload,
    ComboPayload,
    ConfigPayload,
    EnhancePayload,
    ExportItemPayload,
    FaceBoxPayload,
    FilePathsRequest,
    FolderRequest,
    LocalMaskPayload,
    Lut3DPayload,
    MaskAdjustmentsPayload,
    MaskGeometryPayload,
    RecentAlbumRemoveRequest,
    RenderPreviewRequest,
    SelectModelPayload,
    WatermarkPayload,
)
from services.export_pipeline import run_export_pipeline as _run_export_pipeline
from services.render_pipeline import (
    decode_lut3d_payload as _decode_lut3d_payload,
    extract_raw_wb_from_xmp as _extract_raw_wb_from_xmp,
    process_single_image as _process_single_image,
)
from services.storage_service import (
    COMBOS_FILE,
    CONFIG_FILE,
    broadcast_event,
    get_cached_preset as _get_preset,
    load_json as _load_json,
    save_json as _save_json,
)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    """Khởi động gọn nhẹ: chỉ quét nhanh phần cứng cục bộ, KHÔNG tải hay nạp model AI lúc khởi động."""
    try:
        snapshot = await asyncio.to_thread(scan_hardware)
        saved = _load_json(CONFIG_FILE, {})
        profile = saved.get("ai_profile", "AUTO") if isinstance(saved, dict) else "AUTO"
        apply_recommendations(snapshot, profile, only_invalid=True)
    except Exception:
        pass
    yield
    # Dọn sạch job đang chạy, thread pool và phiên ONNX/DirectML khi đóng ứng dụng
    batch_job_manager.cancel_all_active()
    scheduler.shutdown(wait=False)
    model_manager.unload_all_sessions()


app = FastAPI(title="mgPhoto Local Engine", version="2.1.0", lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Gắn toàn bộ router chuyên biệt vào ứng dụng FastAPI
app.include_router(system_router)
app.include_router(album_router)
app.include_router(image_router)
app.include_router(preset_router)
app.include_router(ai_router)
app.include_router(export_router)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    import uvicorn

    port = int(os.environ.get("MGPHOTO_PORT", "18765"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")

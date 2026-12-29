"""
Bộ kiểm thử kiến trúc module hóa, an toàn đa thiết bị và độ nhất quán xử lý song song.
"""
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from fastapi import APIRouter

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from backend.core import color_engine, memory_manager  # noqa: E402
from backend.core.xmp_parser import XMPPreset  # noqa: E402


def test_modular_backend_architecture_and_routes():
    """Đảm bảo backend đã tách module chuẩn (schemas, services, routers) và đăng ký đủ route."""
    import backend.main as main_mod
    from backend.routers import (
        ai_router,
        album_router,
        export_router,
        image_router,
        preset_router,
        system_router,
    )
    from backend.schemas import api_models
    from backend.services import export_pipeline, render_pipeline, storage_service

    assert api_models is not None
    assert storage_service is not None
    assert render_pipeline is not None
    assert export_pipeline is not None
    for router_obj in (
        system_router,
        album_router,
        image_router,
        preset_router,
        ai_router,
        export_router,
    ):
        assert isinstance(router_obj, APIRouter)

    main_lines = (BACKEND_DIR / "main.py").read_text(encoding="utf-8").splitlines()
    assert len(main_lines) < 200, f"backend/main.py phải gọn nhẹ (<200 dòng), hiện tại: {len(main_lines)}"

    registered_paths = set()
    for r in main_mod.app.routes:
        if hasattr(r, "path"):
            registered_paths.add(r.path)
        orig_router = getattr(r, "original_router", None)
        if orig_router is not None:
            for sub in getattr(orig_router, "routes", []):
                if hasattr(sub, "path"):
                    registered_paths.add(sub.path)
    required_paths = {
        "/api/health",
        "/api/config",
        "/api/album/scan",
        "/api/image/original",
        "/api/image/info",
        "/api/render/preview",
        "/api/presets/scan",
        "/api/ai/models",
        "/api/ai/auto-develop",
        "/api/export/batch",
        "/ws/events",
    }
    missing = required_paths - registered_paths
    assert not missing, f"Thiếu route sau khi tách router: {missing}"


def test_adaptive_strip_workers_across_device_profiles(monkeypatch):
    """Kiểm tra cơ chế tự điều chỉnh số luồng xử lý strip theo CPU và RAM của thiết bị."""
    # 1. Máy cấu hình thấp (2 nhân, 4GB RAM) -> tối đa 2 luồng để tránh tràn RAM
    monkeypatch.setattr(color_engine.os, "cpu_count", lambda: 2)
    monkeypatch.setattr(
        memory_manager,
        "get_system_memory",
        lambda: SimpleNamespace(total_mb=4096, available_mb=1536),
    )
    assert color_engine._compute_adaptive_strip_workers() == 2

    # 1b. Máy siêu yếu 1 nhân -> 1 luồng
    monkeypatch.setattr(color_engine.os, "cpu_count", lambda: 1)
    assert color_engine._compute_adaptive_strip_workers() == 1

    # 2. Laptop tầm trung (8 nhân, 12GB RAM) -> 4 luồng
    monkeypatch.setattr(color_engine.os, "cpu_count", lambda: 8)
    monkeypatch.setattr(
        memory_manager,
        "get_system_memory",
        lambda: SimpleNamespace(total_mb=12288, available_mb=6144),
    )
    assert color_engine._compute_adaptive_strip_workers() == 4

    # 3. Máy trạm cao cấp (16 nhân, 32GB RAM) -> trần 6 luồng tránh oversubscription
    monkeypatch.setattr(color_engine.os, "cpu_count", lambda: 16)
    monkeypatch.setattr(
        memory_manager,
        "get_system_memory",
        lambda: SimpleNamespace(total_mb=32768, available_mb=22000),
    )
    assert color_engine._compute_adaptive_strip_workers() == 6


def test_parallel_strip_color_pipeline_consistency(monkeypatch):
    """Đảm bảo chế độ xử lý song song theo dải (> 600k px) cho kết quả khớp tuyệt đối với đơn luồng."""
    h, w = 800, 1000  # 800,000 px > ngưỡng 600,000 px
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    img = np.stack(
        [
            (xx / max(w - 1, 1)),
            (yy / max(h - 1, 1)),
            0.5 * (1.0 - xx / max(w - 1, 1)) + 0.5 * (yy / max(h - 1, 1)),
        ],
        axis=-1,
    )
    preset = XMPPreset(
        id="test_strip_parity",
        name="Strip Parity",
        group="Test",
        path="",
        exposure=0.45,
        contrast=18.0,
        highlights=-25.0,
        shadows=30.0,
        incremental_temperature=14.0,
        incremental_tint=-6.0,
        vibrance=22.0,
        saturation=8.0,
        hsl_hue={"Red": 10.0, "Blue": -12.0},
        hsl_sat={"Green": 15.0},
        hsl_lum={"Orange": 12.0},
        split_shadow_hue=220.0,
        split_shadow_sat=18.0,
        split_highlight_hue=45.0,
        split_highlight_sat=14.0,
    )

    # Chạy song song theo dải
    monkeypatch.setattr(color_engine, "_STRIP_WORKERS", max(2, color_engine._STRIP_WORKERS))
    out_parallel = color_engine.apply_xmp_preset_only(img.copy(), preset)

    # Chạy đơn luồng trên toàn ảnh
    monkeypatch.setattr(color_engine, "_STRIP_WORKERS", 1)
    out_single = color_engine.apply_xmp_preset_only(img.copy(), preset)

    max_diff = float(np.max(np.abs(out_parallel - out_single)))
    assert max_diff < 1e-5, f"Sai lệch giữa parallel strips và single-thread quá lớn: {max_diff}"


def test_frontend_modular_file_budgets_and_no_monoliths():
    """Đảm bảo các file frontend chính đã được giảm kích thước rõ rệt và tách đủ submodule."""
    refactored_budgets = {
        "src/store/useAppStore.ts": 80,          # trước: 1,558 dòng
        "src/engine/webglColorEngine.ts": 800,   # trước: 1,164 dòng
        "src/components/AdjustPanel.tsx": 420,   # trước: 2,687 dòng
        "src/components/ImageViewport.tsx": 1250, # trước: 1,710 dòng
        "src/components/ExportModal.tsx": 750,   # trước: 877 dòng
    }
    for rel, max_lines in refactored_budgets.items():
        p = REPO_ROOT / rel
        assert p.exists(), f"Thiếu file {rel}"
        n = len(p.read_text(encoding="utf-8").splitlines())
        assert n <= max_lines, f"{rel} vượt ngưỡng {max_lines} dòng (hiện tại: {n} dòng)"

    required_submodules = [
        "src/engine/deviceProfile.ts",
        "src/engine/shaders/canonicalColorShaders.ts",
        "src/store/slices/types.ts",
        "src/store/slices/albumSlice.ts",
        "src/store/slices/editSlice.ts",
        "src/store/slices/aiAndFaceSlice.ts",
        "src/store/slices/maskAndColorSlice.ts",
        "src/store/slices/uiSlice.ts",
        "src/components/adjust/AdjustPrimitives.tsx",
        "src/components/adjust/BasicAdjustTab.tsx",
        "src/components/adjust/AdvancedAdjustTab.tsx",
        "src/components/adjust/AutoDevelopTab.tsx",
        "src/components/viewport/ViewportEmptyState.tsx",
        "src/components/viewport/ViewportCropToolbar.tsx",
        "src/components/viewport/ViewportMaskOverlay.tsx",
        "src/components/viewport/ViewportFaceOverlay.tsx",
        "src/components/viewport/ViewportStatusBar.tsx",
        "src/components/export/ExportWatermarkSection.tsx",
        "src/components/export/ExportProgressView.tsx",
    ]
    for rel in required_submodules:
        p = REPO_ROOT / rel
        assert p.exists() and p.stat().st_size > 100, f"Thiếu submodule {rel}"

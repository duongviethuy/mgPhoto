"""Dịch vụ lưu trữ cấu hình JSON, bộ đệm XMP preset và kênh phát sóng WebSocket thời gian thực.

NOTE (An toàn dữ liệu):
- Mọi thao tác ghi file JSON đều ghi ra file `.tmp` rồi `replace()` nguyên tử (atomic)
  để tránh hỏng tệp cấu hình nếu ứng dụng bị đóng đột ngột giữa chừng.
- Tập kết nối WebSocket (`ws_clients`) tự động dọn dẹp socket hỏng để tránh rò rỉ bộ nhớ.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, Optional, Set, Tuple

from fastapi import WebSocket

from ai.model_manager import STORAGE_DIR
from ai.model_selector import PROFILES
from core.exporter import ExportSettings
from core.xmp_parser import XMPPreset, parse_xmp_file
from schemas import AutoDevelopBatchRequest, BatchExportRequest

STORAGE_DIR.mkdir(parents=True, exist_ok=True)
COMBOS_FILE = STORAGE_DIR / "combos.json"
CONFIG_FILE = STORAGE_DIR / "config.json"

# Bộ đệm XMP preset đã parse theo đường dẫn tuyệt đối
preset_cache: Dict[str, XMPPreset] = {}

# Tập WebSocket client đang kết nối nhận tiến độ Export / Auto-Develop / Download AI Model
ws_clients: Set[WebSocket] = set()

# Lưu payload job gần nhất để hỗ trợ nút "Thử lại ảnh lỗi" (Retry Failed Items)
export_jobs_payloads: Dict[str, Tuple[BatchExportRequest, ExportSettings]] = {}
autodevelop_jobs_payloads: Dict[str, AutoDevelopBatchRequest] = {}


async def broadcast_event(payload: Dict[str, Any]) -> None:
    """Phát sự kiện tiến độ JSON tới toàn bộ cửa sổ frontend đang kết nối WebSocket."""
    dead = []
    for ws in list(ws_clients):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        ws_clients.discard(ws)


def load_json(path: Path, default: Any) -> Any:
    """Đọc file JSON an toàn, trả về `default` nếu file chưa tồn tại hoặc bị lỗi định dạng."""
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def save_json(path: Path, data: Any) -> None:
    """Ghi file JSON nguyên tử (temp file + os.replace) để chống mất dữ liệu khi crash."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)


def get_cached_preset(preset_id: Optional[str]) -> Optional[XMPPreset]:
    """Lấy XMPPreset từ bộ đệm hoặc đọc từ đĩa nếu chưa có."""
    if not preset_id:
        return None
    if preset_id in preset_cache:
        return preset_cache[preset_id]
    p = Path(preset_id)
    if p.exists() and p.suffix.lower() == ".xmp":
        parsed = parse_xmp_file(p)
        preset_cache[parsed.id] = parsed
        return parsed
    return None


def load_config_dict() -> Dict[str, Any]:
    """Đọc cấu hình ứng dụng và chuẩn hóa toàn bộ giá trị mặc định hợp lệ."""
    cfg = load_json(CONFIG_FILE, {})
    if not isinstance(cfg, dict):
        cfg = {}
    defaults: Dict[str, Any] = {
        "schema_version": 1,
        "preset_folder": "",
        "last_album_folder": "",
        "recent_albums": [],
        "export_format": "jpeg",
        "export_quality": 92,
        "export_quality_mode": "maximum",
        "preserve_metadata": True,
        "ai_profile": "AUTO",
    }
    for key, default in defaults.items():
        if key not in cfg:
            cfg[key] = default
    if cfg.get("export_format") not in {"jpeg", "png", "tiff"}:
        cfg["export_format"] = defaults["export_format"]
    if (
        not isinstance(cfg.get("export_quality"), int)
        or isinstance(cfg.get("export_quality"), bool)
        or not 1 <= cfg["export_quality"] <= 100
    ):
        cfg["export_quality"] = defaults["export_quality"]
    if cfg.get("export_quality_mode") not in {"balanced", "maximum"}:
        cfg["export_quality_mode"] = defaults["export_quality_mode"]
    if not isinstance(cfg.get("preserve_metadata"), bool):
        cfg["preserve_metadata"] = defaults["preserve_metadata"]
    if cfg.get("ai_profile") not in {"AUTO", *PROFILES}:
        cfg["ai_profile"] = "AUTO"
    return cfg

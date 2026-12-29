"""Gói FastAPI routers phân tách theo từng miền chức năng của mgPhoto."""

from .ai_router import router as ai_router
from .album_router import router as album_router
from .export_router import router as export_router
from .image_router import router as image_router
from .preset_router import router as preset_router
from .system_router import router as system_router

__all__ = [
    "ai_router",
    "album_router",
    "export_router",
    "image_router",
    "preset_router",
    "system_router",
]

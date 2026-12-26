"""Thread-safe, byte-budgeted LRU cache system for mgPhoto.

Replaces item-count-only caches with memory-aware caches that track exact byte
usage, enforce configurable budgets, report hit/miss/eviction statistics,
invalidate by file identity, and protect cached NumPy arrays from mutation.
"""

from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Any, Callable, Dict, Hashable, Optional

import numpy as np

from core.memory_manager import processing_config


def estimate_object_bytes(obj: Any) -> int:
    """Estimate memory footprint in bytes for cached values (NumPy arrays, bytes, tuples, dicts)."""
    if obj is None:
        return 0
    if isinstance(obj, np.ndarray):
        return int(obj.nbytes)
    if isinstance(obj, (bytes, bytearray, memoryview)):
        return len(obj)
    if isinstance(obj, str):
        return len(obj.encode("utf-8"))
    if isinstance(obj, dict):
        return sum(estimate_object_bytes(k) + estimate_object_bytes(v) for k, v in obj.items()) + 128
    if isinstance(obj, (tuple, list)):
        return sum(estimate_object_bytes(v) for v in obj) + 64
    return 128


def _freeze_arrays(obj: Any) -> None:
    """Mark cached NumPy arrays read-only to prevent accidental caller mutation."""
    if isinstance(obj, np.ndarray):
        try:
            obj.flags.writeable = False
        except Exception:
            pass
    elif isinstance(obj, dict):
        for v in obj.values():
            _freeze_arrays(v)
    elif isinstance(obj, (tuple, list)):
        for v in obj:
            _freeze_arrays(v)


class ByteBudgetLRUCache:
    """Thread-safe LRU cache bounded by total memory in bytes (and optional max_items)."""

    def __init__(
        self,
        name: str,
        max_bytes: int,
        max_items: int = 512,
        freeze_numpy: bool = True,
    ):
        self.name = name
        self._lock = threading.RLock()
        self._max_bytes = max(1024 * 1024, int(max_bytes))
        self._max_items = max(1, int(max_items))
        self._freeze_numpy = freeze_numpy
        self._data: OrderedDict[Hashable, tuple[Any, int]] = OrderedDict()
        self._current_bytes = 0
        self._hits = 0
        self._misses = 0
        self._evictions = 0

    @property
    def max_bytes(self) -> int:
        return self._max_bytes

    @property
    def current_bytes(self) -> int:
        with self._lock:
            return self._current_bytes

    def set_max_bytes(self, max_bytes: int) -> None:
        with self._lock:
            self._max_bytes = max(1024 * 1024, int(max_bytes))
            self._evict_if_needed()

    def get(self, key: Hashable, *, copy_array: bool = False) -> Optional[Any]:
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                self._misses += 1
                return None
            self._hits += 1
            self._data.move_to_end(key)
            val = entry[0]
            if copy_array and isinstance(val, np.ndarray):
                return val.copy()
            return val

    def put(self, key: Hashable, value: Any, *, size_bytes: Optional[int] = None) -> bool:
        nbytes = int(size_bytes) if size_bytes is not None else estimate_object_bytes(value)
        if nbytes > self._max_bytes:
            # Never store a single item larger than the entire cache budget (e.g. full-res 540MB array)
            return False

        if self._freeze_numpy:
            _freeze_arrays(value)

        with self._lock:
            if key in self._data:
                _, old_bytes = self._data.pop(key)
                self._current_bytes = max(0, self._current_bytes - old_bytes)

            self._data[key] = (value, nbytes)
            self._current_bytes += nbytes
            self._data.move_to_end(key)
            self._evict_if_needed()
            return True

    def _evict_if_needed(self) -> None:
        while (self._current_bytes > self._max_bytes or len(self._data) > self._max_items) and self._data:
            _, (_, evicted_bytes) = self._data.popitem(last=False)
            self._current_bytes = max(0, self._current_bytes - evicted_bytes)
            self._evictions += 1

    def invalidate(self, key: Hashable) -> bool:
        with self._lock:
            entry = self._data.pop(key, None)
            if entry is not None:
                self._current_bytes = max(0, self._current_bytes - entry[1])
                return True
            return False

    def invalidate_where(self, predicate: Callable[[Hashable], bool]) -> int:
        removed = 0
        with self._lock:
            keys = [k for k in self._data.keys() if predicate(k)]
            for k in keys:
                entry = self._data.pop(k, None)
                if entry is not None:
                    self._current_bytes = max(0, self._current_bytes - entry[1])
                    removed += 1
        return removed

    def clear(self) -> None:
        with self._lock:
            self._data.clear()
            self._current_bytes = 0

    def trim_to_ratio(self, ratio: float = 0.5) -> int:
        """Evict oldest entries under memory pressure until usage <= max_bytes * ratio."""
        target = int(self._max_bytes * max(0.0, min(1.0, ratio)))
        evicted = 0
        with self._lock:
            while self._current_bytes > target and self._data:
                _, (_, evicted_bytes) = self._data.popitem(last=False)
                self._current_bytes = max(0, self._current_bytes - evicted_bytes)
                self._evictions += 1
                evicted += 1
        return evicted

    def __len__(self) -> int:
        with self._lock:
            return len(self._data)

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            total = self._hits + self._misses
            hit_rate = round((self._hits / total) * 100.0, 1) if total > 0 else 0.0
            return {
                "name": self.name,
                "items": len(self._data),
                "current_mb": round(self._current_bytes / (1024 * 1024), 2),
                "max_mb": round(self._max_bytes / (1024 * 1024), 2),
                "hits": self._hits,
                "misses": self._misses,
                "evictions": self._evictions,
                "hit_rate_pct": hit_rate,
            }


# Centralized application caches (byte-budgeted from hardware-adaptive ProcessingConfig)
MB = 1024 * 1024

thumbnail_cache = ByteBudgetLRUCache(
    name="thumbnail_cache",
    max_bytes=processing_config.thumbnail_cache_budget_mb * MB,
    max_items=2000,
    freeze_numpy=False,
)
preview_proxy_cache = ByteBudgetLRUCache(
    name="preview_proxy_cache",
    max_bytes=processing_config.preview_cache_budget_mb * MB,
    max_items=32,
)
analysis_proxy_cache = ByteBudgetLRUCache(
    name="analysis_proxy_cache",
    max_bytes=processing_config.analysis_cache_budget_mb * MB,
    max_items=64,
)
face_mask_cache = ByteBudgetLRUCache(
    name="face_mask_cache",
    max_bytes=max(64, processing_config.ai_layer_cache_budget_mb // 3) * MB,
    max_items=24,
)
denoise_layer_cache = ByteBudgetLRUCache(
    name="denoise_layer_cache",
    max_bytes=max(96, processing_config.ai_layer_cache_budget_mb // 2) * MB,
    max_items=10,
)
face_restore_cache = ByteBudgetLRUCache(
    name="face_restore_cache",
    max_bytes=max(96, processing_config.ai_layer_cache_budget_mb // 2) * MB,
    max_items=12,
)
preset_render_cache = ByteBudgetLRUCache(
    name="preset_render_cache",
    max_bytes=max(96, processing_config.preview_cache_budget_mb // 2) * MB,
    max_items=16,
)
scene_analysis_cache = ByteBudgetLRUCache(
    name="scene_analysis_cache",
    max_bytes=32 * MB,
    max_items=512,
    freeze_numpy=False,
)

ALL_CACHES = [
    thumbnail_cache,
    preview_proxy_cache,
    analysis_proxy_cache,
    face_mask_cache,
    denoise_layer_cache,
    face_restore_cache,
    preset_render_cache,
    scene_analysis_cache,
]


def get_all_cache_stats() -> Dict[str, Any]:
    total_mb = sum(c.current_bytes for c in ALL_CACHES) / MB
    total_hits = sum(c._hits for c in ALL_CACHES)
    total_misses = sum(c._misses for c in ALL_CACHES)
    total_req = total_hits + total_misses
    return {
        "total_cached_mb": round(total_mb, 2),
        "overall_hit_rate_pct": round((total_hits / total_req) * 100.0, 1) if total_req > 0 else 0.0,
        "caches": {c.name: c.stats() for c in ALL_CACHES},
    }


def trim_caches_on_pressure(ratio: float = 0.4) -> Dict[str, int]:
    """Trim caches gracefully when OS memory pressure is detected."""
    return {c.name: c.trim_to_ratio(ratio) for c in ALL_CACHES}


def clear_all_caches() -> None:
    for c in ALL_CACHES:
        c.clear()

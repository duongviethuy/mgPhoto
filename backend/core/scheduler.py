"""Central hardware-adaptive processing scheduler and bounded producer-consumer pipeline.

Separates RAW decoding, CPU image processing, DirectML GPU inference, and
encoding/disk I/O into explicit bounded ThreadPoolExecutors with memory-aware
backpressure and tuned OpenCV thread counts to prevent oversubscription.
"""

from __future__ import annotations

import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from typing import Any, Callable, Dict, Iterator, Optional, TypeVar

import cv2

from core.cache_manager import get_all_cache_stats, trim_caches_on_pressure
from core.memory_manager import (
    ProcessingConfig,
    detect_processing_config,
    memory_tracker,
    processing_config,
)

T = TypeVar("T")


class ProcessingScheduler:
    """Manages bounded worker pools, GPU serialization, and OpenCV thread tuning."""

    def __init__(self, config: Optional[ProcessingConfig] = None):
        self.config: ProcessingConfig = config or processing_config
        self._lock = threading.RLock()
        self._shutdown = False

        # Tune OpenCV internal thread pool to prevent oversubscription with worker threads
        try:
            cv2.setNumThreads(int(self.config.opencv_threads))
        except Exception:
            pass

        self._raw_pool = ThreadPoolExecutor(
            max_workers=max(1, self.config.max_concurrent_raw_decodes),
            thread_name_prefix="mg-raw-decode",
        )
        self._cpu_pool = ThreadPoolExecutor(
            max_workers=max(1, self.config.max_concurrent_cpu_tasks),
            thread_name_prefix="mg-cpu-work",
        )
        self._encode_pool = ThreadPoolExecutor(
            max_workers=max(1, self.config.max_concurrent_raw_decodes),
            thread_name_prefix="mg-encode-io",
        )
        self._gpu_pool = ThreadPoolExecutor(
            max_workers=max(1, self.config.max_concurrent_gpu_inference),
            thread_name_prefix="mg-gpu-dml",
        )

        # Explicit synchronization for DirectML GPU inference (serialized by default)
        self._gpu_sem = threading.BoundedSemaphore(max(1, self.config.max_concurrent_gpu_inference))
        self._active_counts: Dict[str, int] = {
            "raw_decode": 0,
            "cpu": 0,
            "gpu": 0,
            "encode_io": 0,
        }
        self._gpu_wait_ms_total = 0.0
        self._gpu_runs = 0

    def _inc(self, bucket: str, delta: int) -> None:
        with self._lock:
            self._active_counts[bucket] = max(0, self._active_counts.get(bucket, 0) + delta)

    @contextmanager
    def gpu_slot(self, timeout: Optional[float] = None) -> Iterator[None]:
        """Acquire exclusive (or bounded) GPU inference slot for DirectML safety."""
        t0 = time.perf_counter()
        acquired = (
            self._gpu_sem.acquire(timeout=timeout) if timeout is not None else self._gpu_sem.acquire()
        )
        if not acquired:
            raise TimeoutError("Timed out waiting for GPU inference slot.")
        wait_ms = (time.perf_counter() - t0) * 1000.0
        with self._lock:
            self._gpu_wait_ms_total += wait_ms
            self._gpu_runs += 1
            self._active_counts["gpu"] += 1
        try:
            yield
        finally:
            with self._lock:
                self._active_counts["gpu"] = max(0, self._active_counts["gpu"] - 1)
            self._gpu_sem.release()

    def check_memory_pressure(self) -> bool:
        """Trim caches if OS memory pressure is high; returns True if under pressure."""
        if memory_tracker.is_under_memory_pressure():
            trim_caches_on_pressure(0.35)
            return True
        return False

    def effective_raw_concurrency(self) -> int:
        return memory_tracker.effective_concurrency(self.config.max_concurrent_raw_decodes)

    def effective_cpu_concurrency(self) -> int:
        return memory_tracker.effective_concurrency(self.config.max_concurrent_cpu_tasks)

    def effective_in_flight_limit(self) -> int:
        return memory_tracker.effective_concurrency(self.config.max_in_flight_images)

    async def run_raw_decode(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        loop = asyncio.get_running_loop()
        self._inc("raw_decode", 1)
        try:
            return await loop.run_in_executor(self._raw_pool, lambda: fn(*args, **kwargs))
        finally:
            self._inc("raw_decode", -1)

    async def run_cpu(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        loop = asyncio.get_running_loop()
        self._inc("cpu", 1)
        try:
            return await loop.run_in_executor(self._cpu_pool, lambda: fn(*args, **kwargs))
        finally:
            self._inc("cpu", -1)

    async def run_gpu(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        loop = asyncio.get_running_loop()

        def _guarded() -> T:
            with self.gpu_slot():
                return fn(*args, **kwargs)

        return await loop.run_in_executor(self._gpu_pool, _guarded)

    async def run_encode_io(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        loop = asyncio.get_running_loop()
        self._inc("encode_io", 1)
        try:
            return await loop.run_in_executor(self._encode_pool, lambda: fn(*args, **kwargs))
        finally:
            self._inc("encode_io", -1)

    def status(self) -> Dict[str, Any]:
        with self._lock:
            avg_gpu_wait = (
                round(self._gpu_wait_ms_total / self._gpu_runs, 2) if self._gpu_runs > 0 else 0.0
            )
            active = dict(self._active_counts)
            gpu_runs = self._gpu_runs

        return {
            "config": self.config.to_dict(),
            "opencv_threads": cv2.getNumThreads(),
            "active_tasks": active,
            "gpu_runs": gpu_runs,
            "avg_gpu_queue_wait_ms": avg_gpu_wait,
            "memory": memory_tracker.stats(),
            "caches": get_all_cache_stats(),
        }

    def shutdown(self, wait: bool = False) -> None:
        with self._lock:
            if self._shutdown:
                return
            self._shutdown = True
        for pool in (self._raw_pool, self._cpu_pool, self._encode_pool, self._gpu_pool):
            try:
                pool.shutdown(wait=wait, cancel_futures=True)
            except TypeError:
                pool.shutdown(wait=wait)
            except Exception:
                pass


scheduler = ProcessingScheduler(processing_config)

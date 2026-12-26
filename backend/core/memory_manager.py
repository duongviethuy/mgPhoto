"""Memory-aware image pipeline management and hardware-adaptive configuration.

Tracks system RAM, estimates decoded buffer sizes, enforces configurable memory
budgets, and throttles concurrency gracefully under memory pressure.
"""

from __future__ import annotations

import ctypes
import os
import sys
import threading
import time
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Dict, Iterator, Optional, Tuple

from core.raw_decoder import RawDecodeProfile, is_raw_file

try:
    import psutil
except ImportError:
    psutil = None


@dataclass
class SystemMemorySnapshot:
    total_mb: float
    available_mb: float
    used_percent: float
    process_rss_mb: float


def get_system_memory() -> SystemMemorySnapshot:
    """Read real OS memory metrics without requiring psutil (Windows GlobalMemoryStatusEx)."""
    process_rss_mb = 0.0

    if psutil is not None:
        try:
            vm = psutil.virtual_memory()
            proc = psutil.Process(os.getpid())
            return SystemMemorySnapshot(
                total_mb=round(vm.total / (1024 * 1024), 1),
                available_mb=round(vm.available / (1024 * 1024), 1),
                used_percent=round(float(vm.percent), 1),
                process_rss_mb=round(proc.memory_info().rss / (1024 * 1024), 1),
            )
        except Exception:
            pass

    if sys.platform == "win32":
        try:
            class _MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = _MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(stat)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                total_mb = stat.ullTotalPhys / (1024 * 1024)
                avail_mb = stat.ullAvailPhys / (1024 * 1024)
                used_pct = float(stat.dwMemoryLoad)

                # Query current process working set via GetProcessMemoryInfo
                try:
                    class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                        _fields_ = [
                            ("cb", ctypes.c_ulong),
                            ("PageFaultCount", ctypes.c_ulong),
                            ("PeakWorkingSetSize", ctypes.c_size_t),
                            ("WorkingSetSize", ctypes.c_size_t),
                            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                            ("QuotaPagedPoolUsage", ctypes.c_size_t),
                            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                            ("PagefileUsage", ctypes.c_size_t),
                            ("PeakPagefileUsage", ctypes.c_size_t),
                        ]

                    pmc = _PROCESS_MEMORY_COUNTERS()
                    pmc.cb = ctypes.sizeof(pmc)
                    get_proc = ctypes.windll.kernel32.GetCurrentProcess
                    get_proc.restype = ctypes.c_void_p
                    get_mem = ctypes.windll.psapi.GetProcessMemoryInfo
                    get_mem.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_ulong]
                    get_mem.restype = ctypes.c_int
                    handle = get_proc()
                    if get_mem(handle, ctypes.byref(pmc), pmc.cb):
                        process_rss_mb = pmc.WorkingSetSize / (1024 * 1024)
                except Exception:
                    pass

                return SystemMemorySnapshot(
                    total_mb=round(total_mb, 1),
                    available_mb=round(avail_mb, 1),
                    used_percent=round(used_pct, 1),
                    process_rss_mb=round(process_rss_mb, 1),
                )
        except Exception:
            pass

    # Safe conservative fallback
    return SystemMemorySnapshot(
        total_mb=8192.0,
        available_mb=4096.0,
        used_percent=50.0,
        process_rss_mb=round(process_rss_mb, 1),
    )


@dataclass
class ProcessingConfig:
    """Hardware-adaptive processing & memory budget configuration."""

    max_concurrent_raw_decodes: int = 2
    max_concurrent_cpu_tasks: int = 3
    max_concurrent_gpu_inference: int = 1
    max_in_flight_images: int = 4
    max_memory_budget_mb: int = 2048
    preview_cache_budget_mb: int = 384
    analysis_cache_budget_mb: int = 128
    export_buffer_budget_mb: int = 1536
    ai_layer_cache_budget_mb: int = 320
    thumbnail_cache_budget_mb: int = 64
    opencv_threads: int = 4

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def detect_processing_config() -> ProcessingConfig:
    """Derive safe, hardware-adaptive concurrency and memory budgets from CPU & RAM."""
    cpu_count = os.cpu_count() or 4
    mem = get_system_memory()
    total_mb = mem.total_mb
    avail_mb = mem.available_mb

    # Leave generous headroom for OS, Electron renderer, and DirectML driver
    if total_mb >= 30000:
        max_mem = min(6144, int(avail_mb * 0.55))
        raw_workers = min(4, max(2, cpu_count // 3))
        cpu_workers = min(6, max(2, cpu_count // 2))
        in_flight = 8
        preview_mb = 640
        analysis_mb = 192
        ai_layer_mb = 512
        export_mb = min(4096, int(max_mem * 0.75))
    elif total_mb >= 14000:
        max_mem = min(3072, max(1280, int(avail_mb * 0.50)))
        raw_workers = min(3, max(2, cpu_count // 4))
        cpu_workers = min(4, max(2, cpu_count // 3))
        in_flight = 5
        preview_mb = 384
        analysis_mb = 128
        ai_layer_mb = 320
        export_mb = min(2048, int(max_mem * 0.72))
    else:
        max_mem = min(1536, max(768, int(avail_mb * 0.45)))
        raw_workers = 2
        cpu_workers = 2
        in_flight = 3
        preview_mb = 192
        analysis_mb = 64
        ai_layer_mb = 160
        export_mb = min(1024, int(max_mem * 0.70))

    # Tune OpenCV thread count to avoid thread oversubscription with ThreadPoolExecutors
    cv_threads = max(2, min(4, cpu_count // max(1, cpu_workers)))

    return ProcessingConfig(
        max_concurrent_raw_decodes=raw_workers,
        max_concurrent_cpu_tasks=cpu_workers,
        max_concurrent_gpu_inference=1,  # Start with 1 active DirectML GPU task for stability
        max_in_flight_images=in_flight,
        max_memory_budget_mb=max(512, max_mem),
        preview_cache_budget_mb=preview_mb,
        analysis_cache_budget_mb=analysis_mb,
        export_buffer_budget_mb=max(512, export_mb),
        ai_layer_cache_budget_mb=ai_layer_mb,
        thumbnail_cache_budget_mb=64,
        opencv_threads=cv_threads,
    )


def estimate_image_bytes(
    width: int,
    height: int,
    channels: int = 3,
    bit_depth: int = 32,
) -> int:
    """Estimate memory footprint in bytes for an image buffer."""
    bytes_per_channel = 4 if bit_depth == 32 else (2 if bit_depth == 16 else 1)
    return max(0, int(width) * int(height) * int(channels) * bytes_per_channel)


def estimate_file_memory_bytes(
    path: str | Path,
    profile: RawDecodeProfile = RawDecodeProfile.FULL_EXPORT,
    target_size: Optional[int | Tuple[int, int]] = None,
    working_copies: float = 2.0,
) -> int:
    """Estimate peak working memory (in bytes) required to decode and process a file."""
    if profile == RawDecodeProfile.THUMBNAIL:
        edge = int(target_size) if isinstance(target_size, int) and target_size > 0 else 320
        return int(estimate_image_bytes(edge, edge, 3, 8) * working_copies)

    if profile == RawDecodeProfile.AI_ANALYSIS:
        edge = int(target_size) if isinstance(target_size, int) and target_size > 0 else 480
        return int(estimate_image_bytes(edge, edge, 3, 32) * working_copies)

    if profile == RawDecodeProfile.PREVIEW:
        edge = int(target_size) if isinstance(target_size, int) and target_size > 0 else 1400
        return int(estimate_image_bytes(edge, int(edge * 0.75), 3, 32) * working_copies)

    # FULL_EXPORT: estimate from target_size or file size heuristic
    if isinstance(target_size, int) and target_size > 0:
        est_w = target_size
        est_h = int(target_size * 0.75)
        return int(estimate_image_bytes(est_w, est_h, 3, 32) * working_copies)

    try:
        file_bytes = Path(path).stat().st_size
    except OSError:
        file_bytes = 25 * 1024 * 1024

    if is_raw_file(path):
        # Typical 14-bit RAW: ~1 MB file size ≈ 0.8–1.1 MP; 45MP RAW (~45-55MB) -> ~540MB float32
        est_mp = max(6.0, min(100.0, (file_bytes / (1024 * 1024)) * 0.95))
        single_buf = int(est_mp * 1_000_000 * 3 * 4)
    else:
        # JPEG: ~5MB JPEG ≈ 24MP -> ~288MB float32
        est_mp = max(2.0, min(60.0, (file_bytes / (1024 * 1024)) * 4.5))
        single_buf = int(est_mp * 1_000_000 * 3 * 4)

    return int(single_buf * working_copies)


class MemoryBudgetTracker:
    """Thread-safe active processing memory tracker with backpressure & pressure throttling."""

    def __init__(self, max_budget_mb: int):
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._max_bytes = max(64, int(max_budget_mb)) * 1024 * 1024
        self._active_bytes = 0
        self._peak_bytes = 0
        self._active_reservations = 0
        self._waits = 0

    @property
    def max_bytes(self) -> int:
        return self._max_bytes

    @property
    def active_bytes(self) -> int:
        with self._lock:
            return self._active_bytes

    @property
    def peak_bytes(self) -> int:
        with self._lock:
            return self._peak_bytes

    def set_budget_mb(self, budget_mb: int) -> None:
        with self._cond:
            self._max_bytes = max(64, int(budget_mb)) * 1024 * 1024
            self._cond.notify_all()

    def is_under_memory_pressure(self) -> bool:
        """Check if OS available RAM is low (< 15% free or < 1024 MB free)."""
        snap = get_system_memory()
        return snap.used_percent >= 86.0 or snap.available_mb < 1024.0

    def effective_concurrency(self, base_limit: int) -> int:
        """Reduce workload concurrency gracefully when system RAM is under pressure."""
        snap = get_system_memory()
        if snap.used_percent >= 92.0 or snap.available_mb < 768.0:
            return 1
        if snap.used_percent >= 85.0 or snap.available_mb < 1536.0:
            return max(1, base_limit // 2)
        return max(1, base_limit)

    def acquire(
        self,
        bytes_needed: int,
        timeout: Optional[float] = 60.0,
        cancel_event: Optional[threading.Event] = None,
    ) -> int:
        """Reserve memory bytes; blocks until budget allows or at least 0 other tasks are active.

        A single oversized image (larger than max_bytes) is still permitted to run
        alone so processing never deadlocks on 60MP+ RAW files.
        """
        req = max(0, int(bytes_needed))
        deadline = (time.monotonic() + timeout) if timeout is not None else None

        with self._cond:
            while True:
                if cancel_event is not None and cancel_event.is_set():
                    raise InterruptedError("Memory reservation cancelled.")

                # Allow if fits within budget OR nothing else is currently active (avoid deadlock)
                if self._active_reservations == 0 or (self._active_bytes + req <= self._max_bytes):
                    self._active_bytes += req
                    self._active_reservations += 1
                    if self._active_bytes > self._peak_bytes:
                        self._peak_bytes = self._active_bytes
                    return req

                self._waits += 1
                if deadline is not None:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        # Proceed gracefully rather than deadlocking indefinitely
                        self._active_bytes += req
                        self._active_reservations += 1
                        if self._active_bytes > self._peak_bytes:
                            self._peak_bytes = self._active_bytes
                        return req
                    self._cond.wait(timeout=min(0.25, remaining))
                else:
                    self._cond.wait(timeout=0.25)

    def release(self, reserved_bytes: int) -> None:
        with self._cond:
            self._active_bytes = max(0, self._active_bytes - max(0, int(reserved_bytes)))
            self._active_reservations = max(0, self._active_reservations - 1)
            self._cond.notify_all()

    @contextmanager
    def reserve(
        self,
        bytes_needed: int,
        timeout: Optional[float] = 60.0,
        cancel_event: Optional[threading.Event] = None,
    ) -> Iterator[int]:
        granted = self.acquire(bytes_needed, timeout=timeout, cancel_event=cancel_event)
        try:
            yield granted
        finally:
            self.release(granted)

    def stats(self) -> Dict[str, Any]:
        sys_mem = get_system_memory()
        with self._lock:
            return {
                "max_budget_mb": round(self._max_bytes / (1024 * 1024), 1),
                "active_mb": round(self._active_bytes / (1024 * 1024), 1),
                "peak_mb": round(self._peak_bytes / (1024 * 1024), 1),
                "active_reservations": self._active_reservations,
                "backpressure_waits": self._waits,
                "system_total_mb": sys_mem.total_mb,
                "system_available_mb": sys_mem.available_mb,
                "system_used_percent": sys_mem.used_percent,
                "process_rss_mb": sys_mem.process_rss_mb,
            }


processing_config = detect_processing_config()
memory_tracker = MemoryBudgetTracker(processing_config.max_memory_budget_mb)

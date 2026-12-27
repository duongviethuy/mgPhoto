"""Local-only hardware detection, software environment inspection, and capability assessment.

Uses native Windows APIs (DXGI, NVML, Registry, Kernel32) with safe cross-platform
fallbacks so GPU/VRAM/CPU details are detected accurately even without PyTorch.

Design guarantees:
- 100% local: never transmits hardware specs or telemetry externally.
- Never assumes an installed ONNX execution provider guarantees a specific model graph works.
- Clearly separates theoretical hardware specs, software compatibility, and measured benchmarks.
- Reports confidence levels and explicit limitations for any unavailable measurements.
"""
from __future__ import annotations

import ctypes
import importlib.util
import os
import platform
import sys
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from core.memory_manager import get_system_memory, processing_config

_CACHE_LOCK = threading.Lock()
_CACHED_SNAPSHOT: Optional[Dict[str, Any]] = None
_CACHED_AT: float = 0.0
_PREV_CPU_TIMES: Optional[Tuple[int, int, int]] = None

_PCI_VENDORS: Dict[int, str] = {
    0x10DE: "NVIDIA",
    0x1002: "AMD",
    0x1022: "AMD",
    0x8086: "Intel",
    0x5143: "Qualcomm",
    0x1414: "Microsoft",
}


def invalidate_hardware_cache() -> None:
    """Force the next cached hardware lookup to perform a fresh local scan."""
    global _CACHED_SNAPSHOT, _CACHED_AT
    with _CACHE_LOCK:
        _CACHED_SNAPSHOT = None
        _CACHED_AT = 0.0


def _module_version(name: str, dist_name: Optional[str] = None) -> Dict[str, Any]:
    """Check package availability & version via importlib.metadata without importing heavy modules."""
    if importlib.util.find_spec(name) is None:
        return {"available": False, "version": None}
    try:
        from importlib import metadata as importlib_metadata

        ver = importlib_metadata.version(dist_name or name)
        return {"available": True, "version": str(ver)}
    except Exception:
        return {"available": True, "version": "installed"}


def _onnx_info() -> Dict[str, Any]:
    try:
        import onnxruntime as ort

        return {
            "installed": True,
            "version": str(ort.__version__),
            "providers": list(ort.get_available_providers()),
        }
    except Exception as exc:
        return {
            "installed": False,
            "version": None,
            "providers": [],
            "reason": type(exc).__name__,
        }


def _win32_cpu_brand() -> Optional[str]:
    if sys.platform != "win32":
        return None
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_LOCAL_MACHINE,
            r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
        ) as key:
            brand = winreg.QueryValueEx(key, "ProcessorNameString")[0]
            cleaned = " ".join(str(brand).strip().split())
            return cleaned or None
    except Exception:
        return None


def _win32_physical_cores() -> Optional[int]:
    """Query exact physical CPU core count via Win32 GetLogicalProcessorInformation."""
    if sys.platform != "win32":
        return None
    try:
        class _CACHE_DESCRIPTOR(ctypes.Structure):
            _fields_ = [
                ("Level", ctypes.c_ubyte),
                ("Associativity", ctypes.c_ubyte),
                ("LineSize", ctypes.c_ushort),
                ("Size", ctypes.c_uint32),
                ("Type", ctypes.c_int),
            ]

        class _INFO_UNION(ctypes.Union):
            _fields_ = [
                ("Flags", ctypes.c_ubyte),
                ("NodeNumber", ctypes.c_uint32),
                ("Cache", _CACHE_DESCRIPTOR),
                ("Reserved", ctypes.c_uint64 * 2),
            ]

        class _SYSTEM_LOGICAL_PROCESSOR_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("ProcessorMask", ctypes.c_size_t),
                ("Relationship", ctypes.c_int),
                ("Union", _INFO_UNION),
            ]

        k32 = ctypes.windll.kernel32
        buf_len = ctypes.c_uint32(0)
        k32.GetLogicalProcessorInformation(None, ctypes.byref(buf_len))
        if buf_len.value <= 0:
            return None
        elem_size = ctypes.sizeof(_SYSTEM_LOGICAL_PROCESSOR_INFORMATION)
        count = buf_len.value // elem_size
        if count <= 0:
            return None
        arr = (_SYSTEM_LOGICAL_PROCESSOR_INFORMATION * count)()
        if not k32.GetLogicalProcessorInformation(ctypes.byref(arr), ctypes.byref(buf_len)):
            return None
        # Relationship == 0 is RelationProcessorCore
        cores = sum(1 for item in arr if item.Relationship == 0)
        return cores if cores > 0 else None
    except Exception:
        return None


def _win32_cpu_instruction_sets() -> List[str]:
    """Query supported x86/x64 SIMD instruction sets via Win32 IsProcessorFeaturePresent."""
    if sys.platform != "win32":
        return []
    try:
        k32 = ctypes.windll.kernel32
        feature_map = {
            10: "SSE2",
            13: "SSE3",
            36: "SSSE3",
            37: "SSE4.1",
            38: "SSE4.2",
            39: "AVX",
            40: "AVX2",
            41: "AVX-512F",
        }
        return [label for code, label in feature_map.items() if k32.IsProcessorFeaturePresent(code)]
    except Exception:
        return []


def _win32_cpu_utilization() -> Optional[float]:
    """Read real OS CPU utilization via Win32 GetSystemTimes without blocking."""
    global _PREV_CPU_TIMES
    if sys.platform != "win32":
        return None
    try:
        class _FILETIME(ctypes.Structure):
            _fields_ = [("dwLowDateTime", ctypes.c_uint32), ("dwHighDateTime", ctypes.c_uint32)]

        def _ft_to_int(ft: _FILETIME) -> int:
            return (ft.dwHighDateTime << 32) | ft.dwLowDateTime

        def _sample() -> Tuple[int, int, int]:
            idle, kernel, user = _FILETIME(), _FILETIME(), _FILETIME()
            if not ctypes.windll.kernel32.GetSystemTimes(
                ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)
            ):
                raise OSError("GetSystemTimes failed")
            return _ft_to_int(idle), _ft_to_int(kernel), _ft_to_int(user)

        t1 = _sample()
        with _CACHE_LOCK:
            prev = _PREV_CPU_TIMES
            _PREV_CPU_TIMES = t1

        if prev is None:
            # First call: brief 35ms sample for an immediate real reading
            time.sleep(0.035)
            t2 = _sample()
            with _CACHE_LOCK:
                _PREV_CPU_TIMES = t2
            prev, t1 = t1, t2

        d_idle = t1[0] - prev[0]
        d_kernel = t1[1] - prev[1]
        d_user = t1[2] - prev[2]
        total = d_kernel + d_user
        if total <= 0:
            return None
        busy = max(0, total - d_idle)
        return round(min(100.0, max(0.0, (busy / total) * 100.0)), 1)
    except Exception:
        return None


def _cpu_info() -> Dict[str, Any]:
    logical = os.cpu_count() or 1
    physical: Optional[int] = None
    utilization: Optional[float] = None
    try:
        import psutil

        physical = psutil.cpu_count(logical=False)
        utilization = round(float(psutil.cpu_percent(interval=0.0)), 1)
    except Exception:
        pass

    if physical is None:
        physical = _win32_physical_cores()
    if utilization is None:
        utilization = _win32_cpu_utilization()

    name = _win32_cpu_brand() or platform.processor() or platform.machine() or "Unknown CPU"
    architecture = platform.machine() or "unknown"
    flags: List[str] = _win32_cpu_instruction_sets()
    confidence = "native-win32" if (sys.platform == "win32" and (physical or flags)) else "basic"

    if not flags:
        try:
            import cpuinfo  # optional py-cpuinfo; never required

            info = cpuinfo.get_cpu_info()
            name = info.get("brand_raw") or name
            flags = sorted(set(info.get("flags") or []))
            confidence = "detailed"
        except Exception:
            pass

    available_threads = max(
        1,
        round(logical * (1.0 - (utilization / 100.0))) if utilization is not None else logical,
    )
    return {
        "name": name,
        "architecture": architecture,
        "physical_cores": physical,
        "logical_threads": logical,
        "utilization_percent": utilization,
        "available_threads_estimate": available_threads,
        "instruction_sets": flags,
        "instruction_sets_available": bool(flags),
        "confidence": confidence,
    }


def _win32_registry_gpu_drivers() -> Dict[str, str]:
    """Read installed GPU driver versions from Windows Display Class registry."""
    drivers: Dict[str, str] = {}
    if sys.platform != "win32":
        return drivers
    try:
        import winreg

        base = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, base) as root:
            for i in range(32):
                try:
                    sub = winreg.EnumKey(root, i)
                except OSError:
                    break
                if not sub.isdigit():
                    continue
                try:
                    with winreg.OpenKey(root, sub) as sk:
                        desc = str(winreg.QueryValueEx(sk, "DriverDesc")[0]).strip()
                        ver = str(winreg.QueryValueEx(sk, "DriverVersion")[0]).strip()
                        if desc and ver:
                            drivers[desc.lower()] = ver
                except OSError:
                    continue
    except Exception:
        pass
    return drivers


def query_nvml_devices() -> List[Dict[str, Any]]:
    """Query NVIDIA GPUs via native nvml.dll (driver version, total/free VRAM, compute capability)."""
    devices: List[Dict[str, Any]] = []
    lib_names = ("nvml.dll",) if sys.platform == "win32" else ("libnvidia-ml.so.1", "libnvidia-ml.so")
    nvml = None
    for lib in lib_names:
        try:
            nvml = ctypes.CDLL(lib)
            break
        except OSError:
            continue
    if nvml is None:
        return devices

    initialized = False
    try:
        if nvml.nvmlInit_v2() != 0:
            return devices
        initialized = True

        driver_buf = ctypes.create_string_buffer(80)
        driver_ver = (
            driver_buf.value.decode("utf-8", errors="ignore").strip()
            if nvml.nvmlSystemGetDriverVersion(driver_buf, 80) == 0
            else None
        )

        cnt = ctypes.c_uint(0)
        if nvml.nvmlDeviceGetCount_v2(ctypes.byref(cnt)) != 0:
            return devices

        class _NVMLMemory(ctypes.Structure):
            _fields_ = [
                ("total", ctypes.c_ulonglong),
                ("free", ctypes.c_ulonglong),
                ("used", ctypes.c_ulonglong),
            ]

        for idx in range(int(cnt.value)):
            handle = ctypes.c_void_p()
            if nvml.nvmlDeviceGetHandleByIndex_v2(idx, ctypes.byref(handle)) != 0:
                continue
            name_buf = ctypes.create_string_buffer(128)
            name = (
                name_buf.value.decode("utf-8", errors="ignore").strip()
                if nvml.nvmlDeviceGetName(handle, name_buf, 128) == 0
                else f"NVIDIA GPU {idx}"
            )
            mem = _NVMLMemory()
            has_mem = nvml.nvmlDeviceGetMemoryInfo(handle, ctypes.byref(mem)) == 0
            maj, mino = ctypes.c_int(0), ctypes.c_int(0)
            has_cc = (
                hasattr(nvml, "nvmlDeviceGetCudaComputeCapability")
                and nvml.nvmlDeviceGetCudaComputeCapability(handle, ctypes.byref(maj), ctypes.byref(mino)) == 0
            )
            devices.append(
                {
                    "index": idx,
                    "vendor": "NVIDIA",
                    "name": name,
                    "dedicated_vram_mb": round(mem.total / 1048576) if has_mem else None,
                    "available_vram_mb": round(mem.free / 1048576) if has_mem else None,
                    "used_vram_mb": round(mem.used / 1048576) if has_mem else None,
                    "shared_memory_mb": None,
                    "compute_capability": f"{maj.value}.{mino.value}" if has_cc else None,
                    "driver_version": driver_ver,
                    "source": "nvml",
                    "confidence": "driver-reported",
                }
            )
    except Exception:
        return devices
    finally:
        if initialized:
            try:
                nvml.nvmlShutdown()
            except Exception:
                pass
    return devices


def query_nvml_used_vram_mb() -> Optional[float]:
    """Return current used VRAM in MB for GPU 0 via NVML, or None if unavailable."""
    devs = query_nvml_devices()
    if not devs:
        return None
    val = devs[0].get("used_vram_mb")
    return float(val) if val is not None else None


def _win32_dxgi_gpus() -> List[Dict[str, Any]]:
    """Enumerate hardware GPUs (NVIDIA, AMD, Intel) via native Windows DXGI COM API."""
    if sys.platform != "win32":
        return []
    devices: List[Dict[str, Any]] = []
    factory = ctypes.c_void_p()
    try:
        dxgi = ctypes.WinDLL("dxgi.dll")

        class _GUID(ctypes.Structure):
            _fields_ = [
                ("Data1", ctypes.c_ulong),
                ("Data2", ctypes.c_ushort),
                ("Data3", ctypes.c_ushort),
                ("Data4", ctypes.c_ubyte * 8),
            ]

        class _LUID(ctypes.Structure):
            _fields_ = [("LowPart", ctypes.c_ulong), ("HighPart", ctypes.c_long)]

        class _DXGI_ADAPTER_DESC1(ctypes.Structure):
            _fields_ = [
                ("Description", ctypes.c_wchar * 128),
                ("VendorId", ctypes.c_uint),
                ("DeviceId", ctypes.c_uint),
                ("SubSysId", ctypes.c_uint),
                ("Revision", ctypes.c_uint),
                ("DedicatedVideoMemory", ctypes.c_size_t),
                ("DedicatedSystemMemory", ctypes.c_size_t),
                ("SharedSystemMemory", ctypes.c_size_t),
                ("AdapterLuid", _LUID),
                ("Flags", ctypes.c_uint),
            ]

        iid = _GUID(
            0x770AAE78,
            0xF26F,
            0x4DBA,
            (ctypes.c_ubyte * 8)(0xA8, 0x29, 0x25, 0x3C, 0x83, 0xD1, 0xB3, 0x87),
        )
        hr = dxgi.CreateDXGIFactory1(ctypes.byref(iid), ctypes.byref(factory))
        if hr != 0 or not factory.value:
            return []

        vtable = ctypes.cast(
            ctypes.cast(factory, ctypes.POINTER(ctypes.c_void_p))[0],
            ctypes.POINTER(ctypes.c_void_p),
        )
        enum_adapters1 = ctypes.WINFUNCTYPE(
            ctypes.c_long, ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p)
        )(vtable[12])
        release_factory = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtable[2])

        idx = 0
        hw_idx = 0
        while idx < 16:
            adapter = ctypes.c_void_p()
            if enum_adapters1(factory, idx, ctypes.byref(adapter)) != 0 or not adapter.value:
                break
            avt = ctypes.cast(
                ctypes.cast(adapter, ctypes.POINTER(ctypes.c_void_p))[0],
                ctypes.POINTER(ctypes.c_void_p),
            )
            get_desc1 = ctypes.WINFUNCTYPE(
                ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(_DXGI_ADAPTER_DESC1)
            )(avt[10])
            release_adapter = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(avt[2])
            desc = _DXGI_ADAPTER_DESC1()
            try:
                if get_desc1(adapter, ctypes.byref(desc)) == 0:
                    # Skip DXGI_ADAPTER_FLAG_SOFTWARE (0x2) such as Microsoft Basic Render Driver
                    is_software = bool(desc.Flags & 0x2) or desc.VendorId == 0x1414
                    if not is_software:
                        vendor = _PCI_VENDORS.get(int(desc.VendorId), f"PCI:{hex(desc.VendorId)}")
                        devices.append(
                            {
                                "index": hw_idx,
                                "vendor": vendor,
                                "name": str(desc.Description).strip(),
                                "dedicated_vram_mb": round(desc.DedicatedVideoMemory / 1048576),
                                "available_vram_mb": None,
                                "shared_memory_mb": round(desc.SharedSystemMemory / 1048576),
                                "compute_capability": None,
                                "driver_version": None,
                                "source": "dxgi",
                                "confidence": "os-reported",
                            }
                        )
                        hw_idx += 1
            finally:
                release_adapter(adapter)
            idx += 1

        release_factory(factory)
    except Exception:
        return devices
    return devices


def _gpu_info(providers: List[str], *, allow_os_probe: bool = True) -> Dict[str, Any]:
    devices: List[Dict[str, Any]] = []
    dml = "DmlExecutionProvider" in providers
    cuda = "CUDAExecutionProvider" in providers

    # 1. Native Windows DXGI enumeration (works for NVIDIA, AMD, Intel without PyTorch)
    dxgi_devices = _win32_dxgi_gpus() if allow_os_probe else []
    nvml_devices = query_nvml_devices() if allow_os_probe else []
    reg_drivers = _win32_registry_gpu_drivers() if allow_os_probe else {}

    if dxgi_devices:
        for dev in dxgi_devices:
            key = dev["name"].lower()
            if key in reg_drivers and not dev.get("driver_version"):
                dev["driver_version"] = reg_drivers[key]
            # Enrich NVIDIA DXGI entries with NVML exact VRAM, free VRAM, driver & compute capability
            if dev["vendor"] == "NVIDIA":
                match = next(
                    (n for n in nvml_devices if n["name"].lower() in key or key in n["name"].lower()),
                    nvml_devices[0] if len(nvml_devices) == 1 else None,
                )
                if match:
                    if match.get("dedicated_vram_mb"):
                        dev["dedicated_vram_mb"] = match["dedicated_vram_mb"]
                    dev["available_vram_mb"] = match.get("available_vram_mb")
                    dev["compute_capability"] = match.get("compute_capability")
                    dev["driver_version"] = match.get("driver_version") or dev.get("driver_version")
                    dev["source"] = "dxgi+nvml"
                    dev["confidence"] = "driver-reported"
            devices.append(dev)
    elif nvml_devices:
        devices.extend(nvml_devices)

    # 2. Fallback to PyTorch CUDA if native OS probes found nothing
    if not devices and allow_os_probe:
        try:
            import torch

            if torch.cuda.is_available():
                for index in range(torch.cuda.device_count()):
                    props = torch.cuda.get_device_properties(index)
                    free_mb = None
                    try:
                        free_bytes, _ = torch.cuda.mem_get_info(index)
                        free_mb = round(free_bytes / 1048576)
                    except Exception:
                        pass
                    devices.append(
                        {
                            "index": index,
                            "vendor": "NVIDIA",
                            "name": props.name,
                            "dedicated_vram_mb": round(props.total_memory / 1048576),
                            "available_vram_mb": free_mb,
                            "shared_memory_mb": None,
                            "compute_capability": f"{props.major}.{props.minor}",
                            "driver_version": None,
                            "source": "torch.cuda",
                            "confidence": "device-reported",
                        }
                    )
        except Exception:
            pass

    # 3. Fallback to torch-directml
    if not devices and allow_os_probe:
        try:
            import torch_directml

            count = int(torch_directml.device_count())
            for index in range(count):
                name = str(torch_directml.device_name(index))
                upper = name.upper()
                vendor = (
                    "NVIDIA"
                    if "NVIDIA" in upper or "GEFORCE" in upper or "RTX" in upper or "GTX" in upper
                    else "AMD"
                    if "AMD" in upper or "RADEON" in upper
                    else "Intel"
                    if "INTEL" in upper or "ARC" in upper
                    else "Unknown"
                )
                devices.append(
                    {
                        "index": index,
                        "vendor": vendor,
                        "name": name,
                        "dedicated_vram_mb": None,
                        "available_vram_mb": None,
                        "shared_memory_mb": None,
                        "compute_capability": None,
                        "driver_version": reg_drivers.get(name.lower()),
                        "source": "torch-directml",
                        "confidence": "name-only",
                    }
                )
        except Exception:
            pass

    if not devices and cuda:
        devices.append(
            {
                "index": 0,
                "vendor": "NVIDIA/unknown",
                "name": "CUDA device (name unavailable)",
                "dedicated_vram_mb": None,
                "available_vram_mb": None,
                "shared_memory_mb": None,
                "compute_capability": None,
                "driver_version": None,
                "source": "onnxruntime-provider",
                "confidence": "provider-only",
            }
        )

    limitations: List[str] = []
    if not devices:
        limitations.append(
            "Không phát hiện GPU phần cứng (hoặc runtime không có quyền truy vấn); hệ thống sẽ dùng CPU fallback."
        )
    else:
        if not any(d.get("available_vram_mb") is not None for d in devices):
            limitations.append(
                "Dung lượng VRAM trống tức thời không được driver cung cấp (chỉ có trên GPU NVIDIA qua NVML hoặc CUDA)."
            )
        if not any(d.get("compute_capability") is not None for d in devices):
            limitations.append("Compute capability chỉ áp dụng cho GPU NVIDIA CUDA.")
    if not dml and not cuda:
        limitations.append(
            "Không có ONNX GPU provider (DirectML/CUDA) được cài đặt; suy luận AI sẽ chạy trên CPU."
        )

    # Sort discrete GPUs with more VRAM first so primary GPU is devices[0]
    devices.sort(key=lambda d: (d.get("dedicated_vram_mb") or 0), reverse=True)

    return {
        "devices": devices,
        "count": len(devices) if devices else None,
        "primary_gpu": devices[0] if devices else None,
        "onnx_directml_available": dml,
        "onnx_cuda_available": cuda,
        "dedicated_vram_available": any(d.get("dedicated_vram_mb") is not None for d in devices),
        "available_vram_measurable": any(d.get("available_vram_mb") is not None for d in devices),
        "shared_memory_available": any(d.get("shared_memory_mb") is not None for d in devices),
        "limitations": limitations,
    }


def _assess_capabilities(
    cpu: Dict[str, Any],
    memory: Dict[str, Any],
    gpu: Dict[str, Any],
    onnx: Dict[str, Any],
) -> Dict[str, Any]:
    """Assess practical hardware capability without fabricating arbitrary GPU model-name scores."""
    providers = onnx.get("providers", [])
    gpu_provider = (
        "CUDAExecutionProvider"
        if "CUDAExecutionProvider" in providers
        else "DmlExecutionProvider"
        if "DmlExecutionProvider" in providers
        else None
    )
    max_vram_mb = max((int(d.get("dedicated_vram_mb") or 0) for d in gpu.get("devices", [])), default=0)
    avail_vram_mb = max((int(d.get("available_vram_mb") or 0) for d in gpu.get("devices", [])), default=0)
    avail_ram_mb = float(memory.get("available_mb", 0) or 0)
    total_ram_mb = float(memory.get("total_mb", 0) or 0)
    pressure = str(memory.get("pressure", "normal"))
    logical_threads = int(cpu.get("logical_threads", 4) or 4)

    # Practical profile derivation based on real VRAM + RAM + pressure
    if pressure == "high" or avail_ram_mb < 2048:
        automatic_profile = "PERFORMANCE"
        profile_reason = (
            f"RAM khả dụng thấp ({round(avail_ram_mb)} MB, pressure={pressure}); ưu tiên ổn định và tiết kiệm bộ nhớ."
        )
    elif gpu_provider and max_vram_mb >= 6000 and total_ram_mb >= 14000 and avail_ram_mb >= 4096:
        automatic_profile = "QUALITY"
        profile_reason = (
            f"GPU hỗ trợ {gpu_provider} với {max_vram_mb} MB VRAM chuyên dụng và {round(avail_ram_mb)} MB RAM trống — đủ khả năng chạy profile QUALITY."
        )
    elif gpu_provider and max_vram_mb >= 3500 and avail_ram_mb >= 3072:
        automatic_profile = "BALANCED"
        profile_reason = (
            f"GPU hỗ trợ {gpu_provider} ({max_vram_mb} MB VRAM) và {round(avail_ram_mb)} MB RAM trống — khuyến nghị BALANCED."
        )
    elif not gpu_provider:
        automatic_profile = "PERFORMANCE" if logical_threads < 8 or total_ram_mb < 12000 else "BALANCED"
        profile_reason = (
            "Không có GPU provider (DirectML/CUDA); suy luận AI chạy trên CPU đa luồng."
        )
    else:
        automatic_profile = "BALANCED"
        profile_reason = (
            "Cấu hình phần cứng/runtime ở mức trung bình; khuyến nghị BALANCED để giữ chất lượng ổn định."
        )

    # Safe tile size & resolution guidance from real VRAM/RAM
    if gpu_provider and max_vram_mb >= 8000:
        max_recommended_tile = 512
        resolution_guidance = "Hỗ trợ ảnh RAW độ phân giải cao (45MP+) với tiling 512px trên GPU."
    elif gpu_provider and max_vram_mb >= 4000:
        max_recommended_tile = 384
        resolution_guidance = "Hỗ trợ ảnh RAW 24–45MP với tiling 384px trên GPU để tránh tràn VRAM."
    elif gpu_provider and max_vram_mb > 0:
        max_recommended_tile = 256
        resolution_guidance = "VRAM hạn chế (<4 GB); tự động giảm tile xuống 256px hoặc chuyển CPU khi cần."
    else:
        max_recommended_tile = 256
        resolution_guidance = "Chế độ CPU: xử lý theo tile 256px để giữ độ ổn định và tránh treo UI."

    gpu_concurrency = 1
    if gpu_provider and max_vram_mb >= 12000 and avail_ram_mb >= 8192:
        gpu_concurrency = 1  # Keep DirectML serialized unless benchmark proves safe overlap

    return {
        "automatic_profile": automatic_profile,
        "profile_reason": profile_reason,
        "theoretical_tier": (
            "high-vram-gpu"
            if max_vram_mb >= 8000
            else "mid-vram-gpu"
            if max_vram_mb >= 4000
            else "entry-gpu"
            if max_vram_mb > 0
            else "cpu-only"
        ),
        "cpu_inference": {
            "available": "CPUExecutionProvider" in providers,
            "physical_cores": cpu.get("physical_cores"),
            "logical_threads": logical_threads,
            "instruction_sets": cpu.get("instruction_sets", []),
            "measured_score": None,
        },
        "gpu_inference": {
            "provider_available": gpu_provider,
            "dedicated_vram_mb": max_vram_mb if max_vram_mb > 0 else None,
            "available_vram_mb": avail_vram_mb if avail_vram_mb > 0 else None,
            "model_graph_tested": False,
            "measured_score": None,
        },
        "resolution_handling": resolution_guidance,
        "recommended_tile_size": max_recommended_tile,
        "recommended_concurrency": {
            "raw_decode": processing_config.max_concurrent_raw_decodes,
            "cpu_tasks": processing_config.max_concurrent_cpu_tasks,
            "gpu_inference": gpu_concurrency,
            "in_flight_images": processing_config.max_in_flight_images,
        },
        "memory_bandwidth_gbps": None,
        "benchmark_results": None,
        "confidence": (
            "native-os-hardware+runtime"
            if gpu.get("dedicated_vram_available")
            else "hardware/runtime facts only; no model benchmark run"
        ),
    }


def scan_hardware() -> Dict[str, Any]:
    """Return a fresh, local-only hardware/software snapshot; no model sessions are loaded."""
    global _CACHED_SNAPSHOT, _CACHED_AT
    started = time.perf_counter()
    mem = get_system_memory()
    onnx = _onnx_info()
    providers = onnx["providers"]
    cpu = _cpu_info()
    gpu = _gpu_info(providers, allow_os_probe=True)

    pytorch = _module_version("torch")
    if pytorch.get("available"):
        try:
            import torch

            pytorch["cuda_available"] = bool(torch.cuda.is_available())
        except Exception:
            pytorch["cuda_available"] = False
    else:
        pytorch["cuda_available"] = False

    dependencies = {
        "numpy": _module_version("numpy", "numpy"),
        "opencv": _module_version("cv2", "opencv-python"),
        "rawpy": _module_version("rawpy", "rawpy"),
        "pillow": _module_version("PIL", "pillow"),
        "mediapipe": _module_version("mediapipe", "mediapipe"),
    }

    budget = min(float(processing_config.max_memory_budget_mb), max(0.0, mem.available_mb * 0.45))
    if mem.available_mb < 2048 or mem.used_percent >= 90:
        pressure = "high"
    elif mem.available_mb < 4096 or mem.used_percent >= 80:
        pressure = "moderate"
    else:
        pressure = "normal"

    memory_block = {
        "total_mb": mem.total_mb,
        "available_mb": mem.available_mb,
        "used_percent": mem.used_percent,
        "process_rss_mb": mem.process_rss_mb,
        "pressure": pressure,
        "recommended_ai_budget_mb": round(budget),
    }

    capability = _assess_capabilities(cpu, memory_block, gpu, onnx)

    snapshot = {
        "schema_version": 2,
        "scanned_at": time.time(),
        "scan_duration_ms": round((time.perf_counter() - started) * 1000, 2),
        "status": "ok",
        "cpu": cpu,
        "memory": memory_block,
        "gpu": gpu,
        "software": {
            "os": platform.platform(),
            "windows_version": platform.version() if sys.platform == "win32" else None,
            "python_version": platform.python_version(),
            "pytorch": pytorch,
            "onnxruntime": onnx,
            "cuda_provider_available": "CUDAExecutionProvider" in providers,
            "directml_provider_available": "DmlExecutionProvider" in providers,
            "dependencies": dependencies,
        },
        "capability": capability,
    }

    with _CACHE_LOCK:
        _CACHED_SNAPSHOT = snapshot
        _CACHED_AT = time.monotonic()

    return snapshot


def get_cached_hardware_snapshot(max_age_sec: float = 60.0) -> Dict[str, Any]:
    """Return a recent cached hardware snapshot to avoid expensive repeated scans."""
    with _CACHE_LOCK:
        if _CACHED_SNAPSHOT is not None and (time.monotonic() - _CACHED_AT) < max_age_sec:
            # Refresh lightweight RAM telemetry without re-probing DXGI/NVML
            snap = dict(_CACHED_SNAPSHOT)
            mem = get_system_memory()
            memory_block = dict(snap["memory"])
            memory_block["available_mb"] = mem.available_mb
            memory_block["used_percent"] = mem.used_percent
            memory_block["process_rss_mb"] = mem.process_rss_mb
            snap["memory"] = memory_block
            return snap
    return scan_hardware()

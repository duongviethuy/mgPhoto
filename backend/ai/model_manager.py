"""Multi-model AI manager: Universal Windows DirectML GPU (NVIDIA/AMD/Intel, zero CUDA required) & standalone EXE paths."""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import httpx
import numpy as np

try:
    import onnxruntime as ort
except ImportError:
    ort = None


def get_app_data_dir() -> Path:
    """Store models & user preferences in %LOCALAPPDATA%/mgPhoto when packaged, or backend/ in dev."""
    if getattr(sys, "frozen", False) or os.environ.get("MGPHOTO_PORTABLE_DATA") == "1":
        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))) / "mgPhoto"
        base.mkdir(parents=True, exist_ok=True)
        return base
    return Path(__file__).resolve().parent.parent


APP_DATA_DIR = get_app_data_dir()
MODELS_DIR = APP_DATA_DIR / "models"
STORAGE_DIR = APP_DATA_DIR / "storage"
AI_PREFS_FILE = STORAGE_DIR / "ai_models_prefs.json"


@dataclass
class ModelFileSpec:
    filename: str
    url: str
    fallback_urls: List[str] = field(default_factory=list)
    size_mb: float = 0.0


@dataclass
class AIModelSpec:
    id: str
    category: str  # "face_parsing" | "face_restore" | "ai_denoise" | "auto_develop_iqa"
    name: str
    badge: str
    description: str
    size_label: str
    primary_file: str
    files: List[ModelFileSpec]
    tier: str = "recommended"  # "recommended" | "specialized" | "legacy" | "remove_candidate"
    tier_reason: str = ""


# Benchmark-verified provider routing (measured on Windows ORT-DirectML 1.24.4):
# - MUSIQ & CLIP-IQA+: DirectML fails on Reshape node (80070057); CPU is reliable (36-45ms).
# - Zero-DCE++: CPU (2.96ms) is 2.2x faster than DirectML (6.48ms) and avoids GPU queue wait.
# - Heavy CNN/Transformer models: DirectML is 4x-30x faster than CPU.
MODEL_PROVIDER_POLICY: Dict[str, str] = {
    "musiq_model.onnx": "cpu",
    "clipiqa_model.onnx": "cpu",
    "zero_dce.onnx": "cpu",
    "resnet34_v2.onnx": "directml",
    "resnet18_v2.onnx": "directml",
    "retinaface_10g.onnx": "directml",
    "yoloface_8n.onnx": "directml",
    "face_detection_yunet_2023mar.onnx": "directml",
    "restoreformer_plus_plus.onnx": "directml",
    "gpen_bfr_1024.onnx": "directml",
    "codeformer.onnx": "directml",
    "gfpgan_1.4.onnx": "directml",
    "nafnet-sidd-w32.onnx": "directml",
    "NAFNet-SIDD-width64.onnx": "directml",
    "scunet_color_real_psnr.onnx": "directml",
    "restormer.onnx": "directml",
    "retinexformer.onnx": "directml",
    "realesr-general-x4v3.onnx": "directml",
}


CATEGORY_META: List[Dict[str, str]] = [
    {
        "id": "face_parsing",
        "title": "1. Nhận diện khuôn mặt & Tách da (Làm đẹp chân dung)",
        "subtitle": "Chạy 1 lần duy nhất khi mở ảnh rồi lưu đệm mặt nạ — kéo thanh mịn da, trắng hồng, xóa thâm tức thì (~20ms).",
    },
    {
        "id": "face_restore",
        "title": "2. Phục hồi nét mặt AI (Căn chỉnh FFHQ 5 điểm • DirectX 12 GPU)",
        "subtitle": "Chạy ~0.28s/mặt trên GPU DirectML (NVIDIA / AMD / Intel) và lưu đệm tầng nét — kéo thanh cường độ 0ms!",
    },
    {
        "id": "ai_denoise",
        "title": "3. Khử nhiễu & Tăng nét ảnh thiếu sáng AI (DirectX 12 GPU)",
        "subtitle": "Chạy trên mọi GPU Windows qua DirectML không cần cài CUDA; tự động lưu đệm giúp đổi Preset màu tức thì.",
    },
    {
        "id": "auto_develop_iqa",
        "title": "4. Tự động Cân sáng, Màu sắc & Chấm điểm Chất lượng AI (Auto-Develop)",
        "subtitle": "Kết hợp Google MUSIQ + CLIP-IQA+ + Zero-DCE++ & Retinexformer để phân tích, chấm điểm thẩm mỹ và tối ưu màu sắc Lightroom.",
    },
]

_MEDIAPIPE_FILE = ModelFileSpec(
    filename="face_landmarker.task",
    url="https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
    size_mb=3.6,
)

AI_MODELS: Dict[str, AIModelSpec] = {
    # --- Category 1: Face Parsing (Flagship strongest model only — no lightweight/flash models) ---
    "bisenet_r34_v2": AIModelSpec(
        id="bisenet_r34_v2",
        category="face_parsing",
        name="BiSeNet ResNet-34 v2 + MediaPipe 478",
        badge="Mạnh nhất • Chính xác nhất",
        description="Mạng sâu ResNet-34 bám sát viền tóc, lông mi, gọng kính và vùng cổ — tối ưu làm mịn da giữ vân chuẩn studio.",
        size_label="~93 MB",
        primary_file="resnet34_v2.onnx",
        tier="recommended",
        tier_reason="44.2ms trên DirectML (nhanh gấp 4.2× CPU), tách da 19 lớp chuẩn xác nhất.",
        files=[
            _MEDIAPIPE_FILE,
            ModelFileSpec(
                filename="resnet34_v2.onnx",
                url="https://github.com/yakhyo/face-parsing/releases/download/weights/resnet34_v2.onnx",
                size_mb=89.5,
            ),
        ],
    ),
    # --- Category 2: Face Restoration (Top 2 strongest models) ---
    "restoreformer_pp": AIModelSpec(
        id="restoreformer_pp",
        category="face_restore",
        name="RestoreFormer++ (SOTA)",
        badge="Khuyên dùng • Tự nhiên nhất",
        description="Xử lý cực tốt ảnh góc nghiêng, giữ đúng gương mặt thật tự nhiên nhất (~294ms/khuôn mặt trên GPU DirectX 12).",
        size_label="~281 MB",
        primary_file="restoreformer_plus_plus.onnx",
        tier="recommended",
        tier_reason="294ms trên DirectML (nhanh gấp 19× CPU), giữ nét mặt tự nhiên nhất.",
        files=[
            ModelFileSpec(
                filename="restoreformer_plus_plus.onnx",
                url="https://huggingface.co/maze/faceX/resolve/main/restoreformer_plus_plus.onnx",
                size_mb=280.6,
            ),
        ],
    ),
    "codeformer": AIModelSpec(
        id="codeformer",
        category="face_restore",
        name="CodeFormer (NTU)",
        badge="Mạnh nhất cứu ảnh mờ / Rung tay",
        description="Mạnh nhất khi ảnh bị out nét nặng hoặc rung tay nhờ Transformer Codebook kèm thanh trượt giữ nét mặt gốc.",
        size_label="~360 MB",
        primary_file="codeformer.onnx",
        tier="specialized",
        tier_reason="Chuyên cứu ảnh mờ nặng/out nét có thanh điều chỉnh fidelity.",
        files=[
            ModelFileSpec(
                filename="codeformer.onnx",
                url="https://huggingface.co/facefusion/models-3.0.0/resolve/main/codeformer.onnx",
                fallback_urls=[
                    "https://github.com/facefusion/facefusion-assets/releases/download/models-3.0.0/codeformer.onnx",
                ],
                size_mb=359.5,
            ),
        ],
    ),
    # --- Category 3: AI Denoise & Detail (Top 2 strongest models) ---
    "nafnet_sidd_w64": AIModelSpec(
        id="nafnet_sidd_w64",
        category="ai_denoise",
        name="NAFNet-SIDD Width-64 (Flagship)",
        badge="Khuyên dùng • Chất lượng tối đa",
        description="Phiên bản mạnh nhất 446 MB cho ảnh tiệc tối & RAW ISO cao; khử nhiễu cảm biến sạch sâu trên GPU DirectX 12.",
        size_label="~446 MB",
        primary_file="NAFNet-SIDD-width64.onnx",
        tier="recommended",
        tier_reason="120.5ms/tile trên DirectML (15.6× nhanh hơn CPU), khử nhiễu cảm biến mạnh nhất.",
        files=[
            ModelFileSpec(
                filename="NAFNet-SIDD-width64.onnx",
                url="https://huggingface.co/deepghs/image_restoration/resolve/main/NAFNet-SIDD-width64.onnx",
                size_mb=446.1,
            ),
        ],
    ),
    "restormer_real": AIModelSpec(
        id="restormer_real",
        category="ai_denoise",
        name="Restormer Transformer Restoration",
        badge="Transformer • Bảo toàn chi tiết",
        description="Mạng Transformer Restormer chuyên khử nhiễu cảm biến và giữ chi tiết cấu trúc tự nhiên cho ảnh thiếu sáng.",
        size_label="~102 MB",
        primary_file="restormer.onnx",
        tier="specialized",
        tier_reason="Transformer chuyên khử nhiễu bảo toàn chi tiết cấu trúc kiến trúc/vải.",
        files=[
            ModelFileSpec(
                filename="restormer.onnx",
                url="https://huggingface.co/bihanikeshav/selects-onnx/resolve/main/restormer.onnx",
                size_mb=102.2,
            ),
        ],
    ),
    # --- Category 4: AI Auto-Develop, IQA & Low-Light Curve (Top 2 strongest models) ---
    "musiq_clipiqa_suite": AIModelSpec(
        id="musiq_clipiqa_suite",
        category="auto_develop_iqa",
        name="Google MUSIQ + CLIP-IQA+ + Zero-DCE++",
        badge="Khuyên dùng • Chấm điểm Kỹ thuật & Thẩm mỹ",
        description="Bộ 3 mô hình Neural ONNX: Google MUSIQ (chất lượng kỹ thuật), CLIP-IQA+ (thẩm mỹ nhiếp ảnh) và Zero-DCE++ (đo đường cong cứu sáng 2.5ms).",
        size_label="~255 MB",
        primary_file="musiq_model.onnx",
        tier="recommended",
        tier_reason="Bộ IQA chuẩn cho Balanced & Deep AI: MUSIQ (35.8ms CPU), CLIP-IQA+ (45.0ms CPU), Zero-DCE++ (2.96ms CPU).",
        files=[
            ModelFileSpec(
                filename="zero_dce.onnx",
                url="https://huggingface.co/bihanikeshav/selects-onnx/resolve/main/zero_dce.onnx",
                size_mb=0.07,
            ),
            ModelFileSpec(
                filename="zero_dce.onnx.data",
                url="https://huggingface.co/bihanikeshav/selects-onnx/resolve/main/zero_dce.onnx.data",
                size_mb=0.04,
            ),
            ModelFileSpec(
                filename="musiq_model.onnx",
                url="https://huggingface.co/86Cao/IQA-ONNX-Models/resolve/main/musiq_model.onnx",
                size_mb=1.18,
            ),
            ModelFileSpec(
                filename="musiq_model.onnx.data",
                url="https://huggingface.co/86Cao/IQA-ONNX-Models/resolve/main/musiq_model.onnx.data",
                size_mb=103.5,
            ),
            ModelFileSpec(
                filename="clipiqa_model.onnx",
                url="https://huggingface.co/86Cao/IQA-ONNX-Models/resolve/main/clipiqa_model.onnx",
                size_mb=0.41,
            ),
            ModelFileSpec(
                filename="clipiqa_model.onnx.data",
                url="https://huggingface.co/86Cao/IQA-ONNX-Models/resolve/main/clipiqa_model.onnx.data",
                size_mb=145.7,
            ),
        ],
    ),
    "retinexformer_lowlight": AIModelSpec(
        id="retinexformer_lowlight",
        category="auto_develop_iqa",
        name="Retinexformer Low-Light Transformer",
        badge="Siêu nhẹ 6.8 MB • Ảnh tối / Ngược sáng",
        description="Mô hình Retinexformer Transformer tách thành phần chiếu sáng (Illumination) và phản xạ (Reflectance) cho ảnh thiếu sáng nặng.",
        size_label="~6.8 MB",
        primary_file="retinexformer.onnx",
        tier="specialized",
        tier_reason="74.1ms trên DirectML (12.6× nhanh hơn CPU); chuyên biệt cho ảnh thiếu sáng nặng.",
        files=[
            ModelFileSpec(
                filename="retinexformer.onnx",
                url="https://huggingface.co/bihanikeshav/selects-onnx/resolve/main/retinexformer.onnx",
                size_mb=6.8,
            ),
        ],
    ),
}

DEFAULT_ACTIVE_MODELS: Dict[str, str] = {
    "face_parsing": "bisenet_r34_v2",
    "face_restore": "restoreformer_pp",
    "ai_denoise": "nafnet_sidd_w64",
    "auto_develop_iqa": "musiq_clipiqa_suite",
}


class ModelManager:
    def __init__(self, models_dir: Path = MODELS_DIR):
        self.models_dir = models_dir
        self.models_dir.mkdir(parents=True, exist_ok=True)
        STORAGE_DIR.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._download_state: Dict[str, Dict[str, Any]] = {}
        self._sessions: Dict[str, Any] = {}
        self._session_meta: Dict[str, Dict[str, Any]] = {}
        self._fallback_count = 0
        self._consecutive_gpu_failures = 0
        self._reevaluation_recommended = False
        self._runtime_cpu_fallbacks: set[str] = set()
        self._last_errors: Dict[str, str] = {}
        self._active_models: Dict[str, str] = self._load_prefs()

    def _load_prefs(self) -> Dict[str, str]:
        prefs = dict(DEFAULT_ACTIVE_MODELS)
        if AI_PREFS_FILE.exists():
            try:
                saved = json.loads(AI_PREFS_FILE.read_text(encoding="utf-8"))
                if isinstance(saved, dict):
                    for k, v in saved.items():
                        if k in prefs and v in AI_MODELS:
                            prefs[k] = v
            except Exception:
                pass
        return prefs

    def _save_prefs(self) -> None:
        AI_PREFS_FILE.write_text(
            json.dumps(self._active_models, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def get_gpu_info(self) -> Dict[str, Any]:
        providers: List[str] = []
        dml_available = False
        cuda_available = False
        if ort is not None:
            providers = ort.get_available_providers()
            dml_available = "DmlExecutionProvider" in providers
            cuda_available = "CUDAExecutionProvider" in providers

        with self._lock:
            loaded_providers: Dict[str, str] = {
                fn: meta.get("active_provider", "CPUExecutionProvider")
                for fn, meta in self._session_meta.items()
            }
            any_gpu_loaded = any(
                p in ("DmlExecutionProvider", "CUDAExecutionProvider")
                for p in loaded_providers.values()
            )
            all_cpu_fallback = bool(loaded_providers) and not any_gpu_loaded

        gpu_accelerated = (dml_available or cuda_available) and not all_cpu_fallback
        if all_cpu_fallback:
            label = "CPU (Fallback — DirectML không khả dụng cho session hiện tại)"
        elif dml_available:
            label = "DirectX 12 GPU (DirectML — Mọi dòng máy)"
        elif cuda_available:
            label = "NVIDIA CUDA GPU"
        else:
            label = "CPU (Đa luồng)"

        return {
            "onnxruntime_installed": ort is not None,
            "cuda_available": gpu_accelerated,
            "dml_available": dml_available and not all_cpu_fallback,
            "providers": providers,
            "device_label": label,
            "loaded_sessions": loaded_providers,
            "cpu_fallback_count": self._fallback_count,
        }

    def get_runtime_health(self) -> Dict[str, Any]:
        with self._lock:
            sessions_info = {}
            for fn, meta in self._session_meta.items():
                runs = meta.get("runs", 0)
                avg_ms = round(meta.get("total_ms", 0.0) / runs, 2) if runs > 0 else 0.0
                sessions_info[fn] = {
                    "active_provider": meta.get("active_provider"),
                    "policy_provider": meta.get("policy_provider"),
                    "providers": meta.get("providers", []),
                    "is_gpu": meta.get("active_provider") in ("DmlExecutionProvider", "CUDAExecutionProvider"),
                    "init_ms": meta.get("init_ms", 0.0),
                    "warmup_ms": meta.get("warmup_ms", 0.0),
                    "runs": runs,
                    "avg_ms": avg_ms,
                    "last_used_ago_sec": round(max(0.0, time.time() - meta.get("last_used", time.time())), 1),
                    "warmed_up": meta.get("warmed_up", False),
                }
        return {
            "gpu": self.get_gpu_info(),
            "loaded_count": len(sessions_info),
            "fallback_count": self._fallback_count,
            "consecutive_gpu_failures": self._consecutive_gpu_failures,
            "reevaluation_recommended": self._reevaluation_recommended,
            "sessions": sessions_info,
        }

    def clear_reevaluation_flag(self) -> None:
        with self._lock:
            self._consecutive_gpu_failures = 0
            self._reevaluation_recommended = False

    def get_model_path(self, filename: str) -> Path:
        return self.models_dir / filename

    def is_model_installed(self, model_id: str) -> bool:
        spec = AI_MODELS.get(model_id)
        if not spec:
            return False
        for f in spec.files:
            p = self.get_model_path(f.filename)
            min_bytes = 20_000 if f.size_mb < 0.2 else 100_000
            if not p.exists() or p.stat().st_size < min_bytes:
                return False
        return True

    def get_active_model_id(self, category: str) -> Optional[str]:
        chosen = self._active_models.get(category)
        if chosen and self.is_model_installed(chosen):
            return chosen
        # Prefer recommended -> specialized -> legacy -> remove_candidate
        tier_order = {"recommended": 0, "specialized": 1, "legacy": 2, "remove_candidate": 3}
        candidates = [
            (tier_order.get(spec.tier, 9), mid)
            for mid, spec in AI_MODELS.items()
            if spec.category == category and self.is_model_installed(mid)
        ]
        if candidates:
            candidates.sort(key=lambda x: x[0])
            return candidates[0][1]
        return None

    def set_active_model(self, category: str, model_id: str) -> Dict[str, str]:
        spec = AI_MODELS.get(model_id)
        if not spec or spec.category != category:
            raise ValueError("Model không thuộc nhóm chức năng này.")
        self._active_models[category] = model_id
        self._save_prefs()
        return dict(self._active_models)

    def get_active_onnx_session(self, category: str) -> tuple[Optional[str], Optional[Any]]:
        mid = self.get_active_model_id(category)
        if not mid:
            return None, None
        spec = AI_MODELS[mid]
        sess = self.get_onnx_session(spec.primary_file)
        return mid, sess

    def get_onnx_session(
        self,
        filename: str,
        *,
        force_cpu: Optional[bool] = None,
        explicit_path: Optional[Path] = None,
    ) -> Optional[Any]:
        """Thread-safe lazy ONNX session initializer with benchmark-driven provider routing & CPU fallback."""
        if ort is None:
            return None
        path = explicit_path if explicit_path is not None else self.get_model_path(filename)
        min_bytes = 20_000 if filename == "zero_dce.onnx" else 50_000
        if not path.exists() or path.stat().st_size < min_bytes:
            return None

        policy = MODEL_PROVIDER_POLICY.get(filename, "directml")
        use_cpu_only = ((policy == "cpu") or filename in self._runtime_cpu_fallbacks) if force_cpu is None else bool(force_cpu)
        cache_key = f"{filename}:cpu" if use_cpu_only else filename

        with self._lock:
            if cache_key in self._sessions:
                if cache_key in self._session_meta:
                    self._session_meta[cache_key]["last_used"] = time.time()
                return self._sessions[cache_key]

            t0 = time.perf_counter()
            try:
                from core.memory_manager import memory_tracker
                if memory_tracker.is_under_memory_pressure():
                    self.unload_unused_sessions(max_idle_sec=300.0)
            except Exception:
                pass
            avail = ort.get_available_providers()
            sess_opts = ort.SessionOptions()
            sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

            chosen: List[Any] = []
            want_gpu = not use_cpu_only
            if want_gpu and "DmlExecutionProvider" in avail:
                sess_opts.enable_mem_pattern = False
                sess_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                chosen.append("DmlExecutionProvider")
            elif want_gpu and "CUDAExecutionProvider" in avail:
                chosen.append(
                    (
                        "CUDAExecutionProvider",
                        {
                            "arena_extend_strategy": "kSameAsRequested",
                            "gpu_mem_limit": 4 * 1024 * 1024 * 1024,
                        },
                    )
                )
            else:
                # Tuned intra-op threads for CPU sessions (MUSIQ, CLIP-IQA+, Zero-DCE++)
                cpu_cnt = os.cpu_count() or 4
                sess_opts.intra_op_num_threads = max(2, min(6, cpu_cnt // 2))
            chosen.append("CPUExecutionProvider")

            fell_back = False
            try:
                sess = ort.InferenceSession(str(path), sess_options=sess_opts, providers=chosen)
            except Exception as init_exc:
                fell_back = want_gpu and len(chosen) > 1
                if fell_back:
                    self._fallback_count += 1
                    self._last_errors[filename] = f"GPU init fallback: {init_exc}"
                cpu_opts = ort.SessionOptions()
                cpu_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                sess = ort.InferenceSession(
                    str(path), sess_options=cpu_opts, providers=["CPUExecutionProvider"]
                )

            actual_providers = list(sess.get_providers())
            active_provider = actual_providers[0] if actual_providers else "CPUExecutionProvider"
            if want_gpu and active_provider == "CPUExecutionProvider" and not fell_back:
                if "DmlExecutionProvider" in avail or "CUDAExecutionProvider" in avail:
                    self._fallback_count += 1

            init_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            self._sessions[cache_key] = sess
            self._session_meta[cache_key] = {
                "filename": filename,
                "policy_provider": policy,
                "active_provider": active_provider,
                "providers": actual_providers,
                "init_ms": init_ms,
                "warmup_ms": 0.0,
                "runs": 0,
                "total_ms": 0.0,
                "last_used": time.time(),
                "warmed_up": False,
            }
            return sess

    def run_onnx_inference(
        self,
        filename: str,
        input_feed: Dict[str, np.ndarray],
        output_names: Optional[List[str]] = None,
        *,
        explicit_path: Optional[Path] = None,
    ) -> Any:
        """Run through the shared session manager; retry a failed GPU session once on CPU.

        OOM/device-lost recovery is model-local and sticky for this process so a
        known-bad GPU session is not recreated on every photo. Editing data is
        never changed by the retry.
        """
        session = self.get_onnx_session(filename, explicit_path=explicit_path)
        if session is None:
            raise RuntimeError(f"ONNX model is not installed or could not be loaded: {filename}")
        t0 = time.perf_counter()
        try:
            result = session.run(output_names, input_feed)
            self.record_inference(filename, (time.perf_counter() - t0) * 1000.0)
            if self.get_session_provider(filename) in ("DmlExecutionProvider", "CUDAExecutionProvider"):
                with self._lock:
                    self._consecutive_gpu_failures = 0
            return result
        except Exception as exc:
            provider = self.get_session_provider(filename)
            is_gpu = provider in ("DmlExecutionProvider", "CUDAExecutionProvider")
            if not is_gpu:
                raise
            self.unload_session(filename)
            with self._lock:
                self._runtime_cpu_fallbacks.add(filename)
                self._fallback_count += 1
                self._consecutive_gpu_failures += 1
                self._last_errors[filename] = f"GPU runtime fallback: {exc}"
                if self._consecutive_gpu_failures >= 2:
                    self._reevaluation_recommended = True
                    try:
                        from core.hardware_profiler import invalidate_hardware_cache
                        invalidate_hardware_cache()
                    except Exception:
                        pass
            cpu_session = self.get_onnx_session(filename, force_cpu=True, explicit_path=explicit_path)
            if cpu_session is None:
                raise RuntimeError(f"GPU inference failed and CPU fallback was unavailable for {filename}: {exc}") from exc
            try:
                result = cpu_session.run(output_names, input_feed)
                self.record_inference(filename, (time.perf_counter() - t0) * 1000.0)
                return result
            except Exception as cpu_exc:
                raise RuntimeError(f"GPU inference failed; CPU fallback also failed for {filename}: {cpu_exc}") from cpu_exc

    def get_session_provider(self, filename: str) -> str:
        """Return the actual active execution provider for a loaded model (never fabricated)."""
        with self._lock:
            for key in (filename, f"{filename}:cpu"):
                meta = self._session_meta.get(key)
                if meta is not None:
                    return str(meta.get("active_provider", "CPUExecutionProvider"))
        return "unloaded"

    def is_session_initialized(self, filename: str) -> bool:
        with self._lock:
            return filename in self._sessions or f"{filename}:cpu" in self._sessions

    def get_truthful_diagnostics(self, used_models: Optional[set[str]] = None) -> List[Dict[str, Any]]:
        """Authoritative per-model diagnostics distinguishing installed vs initialized vs warmed up vs active provider."""
        role_map = {
            "musiq_model.onnx": "Đánh giá chất lượng kỹ thuật",
            "clipiqa_model.onnx": "Đánh giá thẩm mỹ",
            "zero_dce.onnx": "Phân tích cứu sáng thiếu sáng",
            "resnet34_v2.onnx": "Tách vùng da khuôn mặt",
            "retinaface_10g.onnx": "Nhận diện khuôn mặt chính",
            "yoloface_8n.onnx": "Nhận diện khuôn mặt bổ sung",
            "restoreformer_plus_plus.onnx": "Phục hồi chi tiết khuôn mặt",
            "codeformer.onnx": "Phục hồi khuôn mặt mờ nặng",
            "NAFNet-SIDD-width64.onnx": "Khử nhiễu cảm biến",
            "restormer.onnx": "Khử nhiễu bảo toàn chi tiết",
            "retinexformer.onnx": "Cân sáng ảnh tối",
        }
        used = used_models or set()
        items: List[Dict[str, Any]] = []
        with self._lock:
            for fn, role in role_map.items():
                p = self.get_model_path(fn)
                min_bytes = 20_000 if fn == "zero_dce.onnx" else 50_000
                installed = p.exists() and p.stat().st_size >= min_bytes
                meta = self._session_meta.get(fn) or self._session_meta.get(f"{fn}:cpu")
                initialized = meta is not None
                actual_provider = str(meta.get("active_provider", "unloaded")) if meta else "unloaded"
                policy = MODEL_PROVIDER_POLICY.get(fn, "directml")
                cpu_fallback = bool(
                    fn in self._runtime_cpu_fallbacks
                    or (policy != "cpu" and initialized and actual_provider == "CPUExecutionProvider")
                )
                items.append(
                    {
                        "filename": fn,
                        "role": role,
                        "installed": installed,
                        "session_initialized": initialized,
                        "warmed_up": bool(meta.get("warmed_up", False)) if meta else False,
                        "used_in_task": fn in used,
                        "actual_provider": actual_provider,
                        "cpu_fallback": cpu_fallback,
                        "last_error": self._last_errors.get(fn),
                    }
                )
        return items

    def record_inference(self, filename: str, elapsed_ms: float) -> None:
        with self._lock:
            key = filename if filename in self._session_meta else f"{filename}:cpu"
            meta = self._session_meta.get(key)
            if meta is not None:
                meta["runs"] = meta.get("runs", 0) + 1
                meta["total_ms"] = meta.get("total_ms", 0.0) + float(elapsed_ms)
                meta["last_used"] = time.time()

    def warmup_model(self, filename: str, dummy_shape: Optional[tuple[int, ...]] = None) -> Dict[str, Any]:
        """Run a tiny dummy forward pass to compile DirectML/ORT kernels ahead of batch work."""
        sess = self.get_onnx_session(filename)
        if sess is None:
            return {"ok": False, "filename": filename, "reason": "not_installed"}
        t0 = time.perf_counter()
        try:
            feed: Dict[str, np.ndarray] = {}
            for inp in sess.get_inputs():
                if dummy_shape is not None and len(feed) == 0:
                    shape = list(dummy_shape)
                else:
                    shape = [
                        (d if isinstance(d, int) and d > 0 else (1 if i == 0 else 256))
                        for i, d in enumerate(inp.shape)
                    ]
                dtype = np.float64 if "double" in inp.type else np.float32
                feed[inp.name] = np.zeros(shape, dtype=dtype)
            sess.run(None, feed)
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            with self._lock:
                meta_key = filename if filename in self._session_meta else f"{filename}:cpu"
                if meta_key in self._session_meta:
                    self._session_meta[meta_key]["warmed_up"] = True
                    self._session_meta[meta_key]["warmup_ms"] = elapsed_ms
                    self._session_meta[meta_key]["last_used"] = time.time()
            return {
                "ok": True,
                "filename": filename,
                "elapsed_ms": elapsed_ms,
                "active_provider": self.get_session_provider(filename),
            }
        except Exception as e:
            return {"ok": False, "filename": filename, "reason": str(e)}

    def unload_session(self, filename: str) -> bool:
        with self._lock:
            removed = self._sessions.pop(filename, None) is not None
            self._session_meta.pop(filename, None)
            removed_cpu = self._sessions.pop(f"{filename}:cpu", None) is not None
            self._session_meta.pop(f"{filename}:cpu", None)
            return removed or removed_cpu

    def unload_unused_sessions(self, max_idle_sec: float = 300.0) -> int:
        """Release idle ONNX sessions to free RAM/VRAM under memory pressure."""
        now = time.time()
        unloaded = 0
        with self._lock:
            stale = [
                key
                for key, meta in self._session_meta.items()
                if (now - meta.get("last_used", now)) >= max_idle_sec
            ]
            for key in stale:
                self._sessions.pop(key, None)
                self._session_meta.pop(key, None)
                unloaded += 1
        return unloaded

    def unload_all_sessions(self) -> int:
        with self._lock:
            n = len(self._sessions)
            self._sessions.clear()
            self._session_meta.clear()
            return n

    def list_catalog(self) -> Dict[str, Any]:
        models_list = []
        for mid, spec in AI_MODELS.items():
            installed = self.is_model_installed(mid)
            dl = self._download_state.get(mid, {})
            status = dl.get("status")
            if not status:
                status = "ready" if installed else "not_installed"
            models_list.append(
                {
                    "id": spec.id,
                    "category": spec.category,
                    "name": spec.name,
                    "badge": spec.badge,
                    "description": spec.description,
                    "size_label": spec.size_label,
                    "tier": spec.tier,
                    "tier_reason": spec.tier_reason,
                    "provider_policy": MODEL_PROVIDER_POLICY.get(spec.primary_file, "directml"),
                    "installed": installed,
                    "selected": self._active_models.get(spec.category) == spec.id,
                    "status": status,
                    "progress": dl.get("progress", 100.0 if installed else 0.0),
                    "error": dl.get("error", ""),
                }
            )
        return {
            "gpu": self.get_gpu_info(),
            "categories": CATEGORY_META,
            "active_models": dict(self._active_models),
            "models": models_list,
        }

    def delete_model(self, model_id: str) -> bool:
        spec = AI_MODELS.get(model_id)
        if not spec:
            return False
        # Core lightweight face detectors are always kept so detection stays accurate
        protected_core = {
            "face_landmarker.task",
            "face_detection_yunet_2023mar.onnx",
            "retinaface_10g.onnx",
            "yoloface_8n.onnx",
        }
        for f in spec.files:
            if f.filename in protected_core:
                continue
            self._sessions.pop(f.filename, None)
            p = self.get_model_path(f.filename)
            if p.exists():
                try:
                    p.unlink()
                except OSError:
                    pass
        self._download_state[model_id] = {"status": "not_installed", "progress": 0.0, "error": ""}
        return True

    async def download_model(
        self,
        model_id: str,
        on_progress: Optional[Callable[[Dict[str, Any]], Any]] = None,
    ) -> Dict[str, Any]:
        spec = AI_MODELS.get(model_id)
        if not spec:
            raise ValueError(f"Không tìm thấy mô hình AI: {model_id}")

        self._download_state[model_id] = {"status": "downloading", "progress": 0.0, "error": ""}
        total_files = len(spec.files)

        try:
            timeout = httpx.Timeout(connect=30.0, read=180.0, write=30.0, pool=30.0)
            headers = {"User-Agent": "mgPhoto/1.2 (Windows; ONNX-DirectML)"}
            async with httpx.AsyncClient(
                follow_redirects=True, timeout=timeout, headers=headers
            ) as client:
                for idx, fspec in enumerate(spec.files):
                    dest = self.get_model_path(fspec.filename)
                    min_bytes = 20_000 if fspec.size_mb < 0.2 else 100_000
                    if dest.exists() and dest.stat().st_size > min_bytes:
                        overall = ((idx + 1) / total_files) * 100.0
                        self._download_state[model_id]["progress"] = round(overall, 1)
                        continue

                    tmp = self.get_model_path(fspec.filename + ".part")
                    urls = [fspec.url] + list(fspec.fallback_urls)
                    downloaded_ok = False
                    last_err = ""

                    for url in urls:
                        for attempt in range(2):
                            try:
                                last_emit = 0.0
                                async with client.stream("GET", url) as resp:
                                    resp.raise_for_status()
                                    total_bytes = int(resp.headers.get("content-length", 0))
                                    received = 0
                                    with open(tmp, "wb") as fp:
                                        async for chunk in resp.aiter_bytes(chunk_size=262144):
                                            fp.write(chunk)
                                            received += len(chunk)
                                            file_pct = (
                                                (received / total_bytes)
                                                if total_bytes > 0
                                                else min(
                                                    0.95,
                                                    received / max(fspec.size_mb * 1024 * 1024, 1),
                                                )
                                            )
                                            overall = round(
                                                ((idx + file_pct) / total_files) * 100.0, 1
                                            )
                                            self._download_state[model_id]["progress"] = overall
                                            if on_progress and (overall - last_emit >= 1.5 or overall >= 99.5):
                                                last_emit = overall
                                                await on_progress(
                                                    {
                                                        "type": "model_progress",
                                                        "model_id": model_id,
                                                        "status": "downloading",
                                                        "progress": overall,
                                                        "file": fspec.filename,
                                                    }
                                                )
                                if tmp.exists() and tmp.stat().st_size > min_bytes:
                                    os.replace(tmp, dest)
                                    downloaded_ok = True
                                    break
                            except Exception as e:
                                last_err = str(e)
                                if tmp.exists():
                                    try:
                                        tmp.unlink()
                                    except OSError:
                                        pass
                                continue
                        if downloaded_ok:
                            break

                    if not downloaded_ok:
                        raise RuntimeError(f"Không thể tải {fspec.filename}: {last_err}")

            self._active_models[spec.category] = model_id
            self._save_prefs()

            self._download_state[model_id] = {"status": "ready", "progress": 100.0, "error": ""}
            if on_progress:
                await on_progress(
                    {
                        "type": "model_progress",
                        "model_id": model_id,
                        "category": spec.category,
                        "status": "ready",
                        "progress": 100.0,
                    }
                )
            return self._download_state[model_id]

        except Exception as e:
            self._download_state[model_id] = {
                "status": "error",
                "progress": 0.0,
                "error": str(e),
            }
            if on_progress:
                await on_progress(
                    {
                        "type": "model_progress",
                        "model_id": model_id,
                        "status": "error",
                        "progress": 0.0,
                        "error": str(e),
                    }
                )
            return self._download_state[model_id]


model_manager = ModelManager()

"""Centralized AI Model Compatibility Registry for mgPhoto.

Catalogs both:
1. Production-integrated ONNX/MediaPipe models shipped in mgPhoto's ModelManager.
2. Evaluated research candidates (HYPIR, SUPIR, DiffBIR, Q-Align, TOPIQ) with honest
   compatibility assessments (VRAM, PyTorch/CUDA requirements, DirectML status, license).

Rules enforced:
- Quality assessment models (MUSIQ, CLIP-IQA+, Q-Align, TOPIQ) are strictly separated
  from image enhancement/restoration models and are never treated as interchangeable.
- CUDA-only PyTorch repositories are never falsely marked DirectML or ONNX compatible.
- Official repositories, licenses, and resource requirements are explicitly documented.
"""
from __future__ import annotations

from typing import Any, Dict, List
from urllib.parse import urlparse

from ai.model_manager import AI_MODELS, MODEL_PROVIDER_POLICY

# All 10 domain categories required by mgPhoto AI architecture
CATEGORIES: Dict[str, str] = {
    "image_understanding": "Image understanding and scene analysis",
    "auto_develop": "Automatic photo development",
    "image_quality_assessment": "Image quality assessment (IQA)",
    "raw_denoising": "RAW & high-ISO denoising",
    "low_light_enhancement": "Low-light enhancement",
    "image_restoration": "Image restoration",
    "face_detection_parsing": "Face detection and semantic parsing",
    "portrait_retouching": "Portrait retouching & face restoration",
    "super_resolution": "Super-resolution",
    "sharpening_deblurring": "Sharpening and deblurring",
}

# Mapping from ModelManager operational category IDs to canonical registry categories
_APP_CATEGORY_MAP: Dict[str, str] = {
    "face_parsing": "face_detection_parsing",
    "face_restore": "portrait_retouching",
    "ai_denoise": "raw_denoising",
    "auto_develop_iqa": "image_quality_assessment",
}

# Verified metadata for models integrated in AI_MODELS
_INTEGRATED_METADATA: Dict[str, Dict[str, Any]] = {
    "bisenet_r34_v2": {
        "domain_category": "face_detection_parsing",
        "role": "face_parsing",
        "architecture": "BiSeNet ResNet-34 v2 + MediaPipe FaceLandmarker 478",
        "official_repository": "https://github.com/yakhyo/face-parsing",
        "official_pretrained_weights": "https://github.com/yakhyo/face-parsing/releases/tag/weights",
        "license": "MIT (BiSeNet weights) / Apache-2.0 (MediaPipe)",
        "license_verified": True,
        "estimated_vram_mb": 512,
        "minimum_ram_mb": 1536,
        "input_resolutions": ["512x512 (face crop)"],
        "precision": ["FP32"],
        "quality_benchmark": {
            "application_tier": "recommended",
            "measured_dml_ms": 44.2,
            "measured_cpu_ms": 185.0,
            "note": "Measured on GTX 1660 Ti (ORT-DirectML 1.24.4); 19-class semantic skin/hair/eyes mask.",
        },
        "compatibility_limitations": [
            "Requires MediaPipe face_landmarker.task for 478-point landmark alignment.",
        ],
    },
    "restoreformer_pp": {
        "domain_category": "portrait_retouching",
        "role": "face_restoration",
        "architecture": "RestoreFormer++ (Multi-Head Cross-Attention VQ-VAE)",
        "official_repository": "https://github.com/wzhouxiff/RestoreFormerPlusPlus",
        "official_pretrained_weights": "https://huggingface.co/maze/faceX/resolve/main/restoreformer_plus_plus.onnx",
        "license": "Apache-2.0 (research & commercial subject to upstream terms)",
        "license_verified": True,
        "estimated_vram_mb": 1536,
        "minimum_ram_mb": 2048,
        "input_resolutions": ["512x512 (FFHQ 5-point aligned face)"],
        "precision": ["FP32"],
        "quality_benchmark": {
            "application_tier": "recommended",
            "measured_dml_ms": 294.0,
            "measured_cpu_ms": 5580.0,
            "note": "19x faster on DirectML than CPU; best natural identity retention on angled portraits.",
        },
        "compatibility_limitations": [
            "Fixed 512x512 FFHQ aligned face input; requires face detector upstream.",
        ],
    },
    "codeformer": {
        "domain_category": "portrait_retouching",
        "role": "face_restoration",
        "architecture": "CodeFormer (Codebook Lookup Transformer)",
        "official_repository": "https://github.com/sczhou/CodeFormer",
        "official_pretrained_weights": "https://huggingface.co/facefusion/models-3.0.0/resolve/main/codeformer.onnx",
        "license": "S-Lab License 1.0 (non-commercial research unless licensed separately)",
        "license_verified": True,
        "estimated_vram_mb": 1792,
        "minimum_ram_mb": 2560,
        "input_resolutions": ["512x512 (FFHQ 5-point aligned face)"],
        "precision": ["FP32"],
        "quality_benchmark": {
            "application_tier": "specialized",
            "note": "Strongest recovery for severe motion blur/defocus with adjustable fidelity weight w.",
        },
        "compatibility_limitations": [
            "S-Lab License 1.0 restricts commercial redistribution without separate permission.",
            "Higher memory footprint than RestoreFormer++ (~360 MB weights).",
        ],
    },
    "nafnet_sidd_w64": {
        "domain_category": "raw_denoising",
        "role": "denoising",
        "architecture": "NAFNet-SIDD Width-64 (Nonlinear Activation Free Network)",
        "official_repository": "https://github.com/megvii-research/NAFNet",
        "official_pretrained_weights": "https://huggingface.co/deepghs/image_restoration/resolve/main/NAFNet-SIDD-width64.onnx",
        "license": "MIT",
        "license_verified": True,
        "estimated_vram_mb": 2048,
        "minimum_ram_mb": 3072,
        "input_resolutions": ["Tiled 256x256 / 384x384 / 512x512"],
        "precision": ["FP32"],
        "quality_benchmark": {
            "application_tier": "recommended",
            "measured_dml_ms": 120.5,
            "measured_cpu_ms": 1880.0,
            "note": "15.6x faster on DirectML than CPU; flagship sensor noise suppression for high-ISO RAW.",
        },
        "compatibility_limitations": [
            "Requires tiling (256-512px) on GPUs with <= 6 GB VRAM to prevent DirectML OOM.",
        ],
    },
    "restormer_real": {
        "domain_category": "image_restoration",
        "role": "denoising_restoration",
        "architecture": "Restormer (Efficient Multi-Dconv Head Transposed Attention)",
        "official_repository": "https://github.com/swz30/Restormer",
        "official_pretrained_weights": "https://huggingface.co/bihanikeshav/selects-onnx/resolve/main/restormer.onnx",
        "license": "MIT",
        "license_verified": True,
        "estimated_vram_mb": 1792,
        "minimum_ram_mb": 2560,
        "input_resolutions": ["Tiled 256x256 / 384x384"],
        "precision": ["FP32"],
        "quality_benchmark": {
            "application_tier": "specialized",
            "note": "Strong structural/fabric texture preservation on architectural & low-light scenes.",
        },
        "compatibility_limitations": [
            "Transformer attention memory scales quadratically with tile size; keep tiles <= 384px on <= 6 GB VRAM.",
        ],
    },
    "musiq_clipiqa_suite": {
        "domain_category": "image_quality_assessment",
        "role": "quality_assessment_and_exposure_curve",
        "architecture": "Google MUSIQ (IQA) + CLIP-IQA+ (Aesthetic IQA) + Zero-DCE++ (Curve)",
        "official_repository": "https://github.com/google-research/google-research/tree/master/musiq",
        "official_pretrained_weights": "https://huggingface.co/86Cao/IQA-ONNX-Models",
        "license": "Apache-2.0 (MUSIQ) / MIT (CLIP-IQA+, Zero-DCE++)",
        "license_verified": True,
        "estimated_vram_mb": 0,
        "minimum_ram_mb": 1536,
        "input_resolutions": ["384x384 (MUSIQ)", "224x224 (CLIP-IQA+)", "512x512 (Zero-DCE++)"],
        "precision": ["FP32"],
        "quality_benchmark": {
            "application_tier": "recommended",
            "measured_cpu_ms": 83.8,
            "note": "IQA evaluation suite ONLY (not an image restoration filter). CPU policy avoids DirectML Reshape 80070057 bug.",
        },
        "compatibility_limitations": [
            "MUSIQ and CLIP-IQA+ fail on ORT-DirectML Reshape node (HRESULT 80070057); pinned to CPUExecutionProvider.",
            "Quality assessment model — cannot be substituted for denoising, restoration, or super-resolution.",
        ],
    },
    "retinexformer_lowlight": {
        "domain_category": "low_light_enhancement",
        "role": "low_light_enhancement",
        "architecture": "Retinexformer (One-Stage Retinex-based Transformer)",
        "official_repository": "https://github.com/caiyuanhao1998/Retinexformer",
        "official_pretrained_weights": "https://huggingface.co/bihanikeshav/selects-onnx/resolve/main/retinexformer.onnx",
        "license": "MIT",
        "license_verified": True,
        "estimated_vram_mb": 1024,
        "minimum_ram_mb": 1536,
        "input_resolutions": ["Tiled 256x256 / 512x512"],
        "precision": ["FP32"],
        "quality_benchmark": {
            "application_tier": "specialized",
            "measured_dml_ms": 74.1,
            "measured_cpu_ms": 934.0,
            "note": "12.6x faster on DirectML than CPU; lightweight illumination/reflectance recovery for severely underexposed photos.",
        },
        "compatibility_limitations": [
            "Best used on genuinely underexposed scenes; can lift shadow noise if applied aggressively to well-lit images.",
        ],
    },
}

# Evaluated high-quality research candidates (explicitly NOT marked DirectML/ONNX-supported until verified)
EVALUATED_RESEARCH_CANDIDATES: List[Dict[str, Any]] = [
    {
        "id": "candidate_supir",
        "name": "SUPIR (Scaling-Up Image Restoration)",
        "category": "image_restoration",
        "app_category": None,
        "category_label": CATEGORIES["image_restoration"],
        "role": "generative_image_restoration",
        "architecture": "SDXL-based Diffusion Restoration + ControlNet",
        "official_repository": "https://github.com/Fanghua-Yu/SUPIR",
        "official_pretrained_weights": "https://huggingface.co/ashleykleynhans/SUPIR",
        "license": "SUPIR Non-Commercial License (restricted)",
        "license_verified": True,
        "size_mb": 10500.0,
        "required_dependencies": ["torch", "cuda", "diffusers", "transformers", "xformers"],
        "provider_policy": ["cuda-pytorch"],
        "supported_backends": ["PyTorch CUDA (FP16/BF16)"],
        "directml_compatible": False,
        "onnx_available": False,
        "integrated": False,
        "estimated_vram_mb": 16384,
        "minimum_ram_mb": 24576,
        "input_resolutions": ["512x512", "1024x1024 (tiled)"],
        "precision": ["FP16", "BF16"],
        "quality_information": {
            "application_tier": "research_candidate",
            "note": "Very high perceptual restoration quality, but generative diffusion can hallucinate facial/fine details.",
        },
        "compatibility_limitations": [
            "Requires PyTorch + NVIDIA CUDA (>= 12-16 GB VRAM); no verified ONNX or DirectML export.",
            "Non-commercial license restricts commercial desktop bundling.",
        ],
        "installed": False,
        "primary_file": None,
    },
    {
        "id": "candidate_diffbir",
        "name": "DiffBIR (Blind Image Restoration via Diffusion)",
        "category": "image_restoration",
        "app_category": None,
        "category_label": CATEGORIES["image_restoration"],
        "role": "blind_image_restoration",
        "architecture": "SwinIR Stage-1 + Latent Diffusion Stage-2",
        "official_repository": "https://github.com/XPixelGroup/DiffBIR",
        "official_pretrained_weights": "https://huggingface.co/lxq007/DiffBIR-v2",
        "license": "Apache-2.0 (code) / Stable Diffusion v2.1 OpenRAIL-M (base weights)",
        "license_verified": True,
        "size_mb": 5600.0,
        "required_dependencies": ["torch", "cuda", "diffusers", "accelerate"],
        "provider_policy": ["cuda-pytorch"],
        "supported_backends": ["PyTorch CUDA (FP16)"],
        "directml_compatible": False,
        "onnx_available": False,
        "integrated": False,
        "estimated_vram_mb": 10240,
        "minimum_ram_mb": 16384,
        "input_resolutions": ["512x512 (tiled)"],
        "precision": ["FP16", "FP32"],
        "quality_information": {
            "application_tier": "research_candidate",
            "note": "Strong blind restoration and deblurring; requires iterative diffusion sampling (20-50 steps).",
        },
        "compatibility_limitations": [
            "Requires PyTorch + NVIDIA CUDA (>= 10 GB VRAM); not compatible with mgPhoto's ONNX-DirectML runtime.",
        ],
        "installed": False,
        "primary_file": None,
    },
    {
        "id": "candidate_hypir",
        "name": "HYPIR (Harnessing Diffusion-Yielded Score Priors for Image Restoration)",
        "category": "super_resolution",
        "app_category": None,
        "category_label": CATEGORIES["super_resolution"],
        "role": "one_step_diffusion_restoration_sr",
        "architecture": "Single-Step Score-Distilled Diffusion Restoration",
        "official_repository": "https://github.com/XPixelGroup/HYPIR",
        "official_pretrained_weights": "https://huggingface.co/lxq007/HYPIR",
        "license": "Research / Apache-2.0 (verify base diffusion checkpoint terms)",
        "license_verified": False,
        "size_mb": 4200.0,
        "required_dependencies": ["torch", "cuda", "diffusers"],
        "provider_policy": ["cuda-pytorch"],
        "supported_backends": ["PyTorch CUDA (FP16/BF16)"],
        "directml_compatible": False,
        "onnx_available": False,
        "integrated": False,
        "estimated_vram_mb": 8192,
        "minimum_ram_mb": 16384,
        "input_resolutions": ["512x512", "1024x1024"],
        "precision": ["FP16", "BF16"],
        "quality_information": {
            "application_tier": "research_candidate",
            "note": "Promising single-step diffusion restoration/SR; faster than multi-step SUPIR/DiffBIR on CUDA GPUs.",
        },
        "compatibility_limitations": [
            "Requires PyTorch + NVIDIA CUDA (>= 8 GB VRAM); no verified ONNX/DirectML conversion available yet.",
        ],
        "installed": False,
        "primary_file": None,
    },
    {
        "id": "candidate_q_align",
        "name": "Q-Align (One-Align MLLM Image Quality & Aesthetics Scorer)",
        "category": "image_quality_assessment",
        "app_category": None,
        "category_label": CATEGORIES["image_quality_assessment"],
        "role": "quality_assessment_only",
        "architecture": "mPLUG-Owl2 / LLaVA 7B Multimodal LLM Scorer",
        "official_repository": "https://github.com/Q-Future/Q-Align",
        "official_pretrained_weights": "https://huggingface.co/q-future/one-align",
        "license": "Apache-2.0 (code) / LLaMA-2 Community License (backbone weights)",
        "license_verified": True,
        "size_mb": 14500.0,
        "required_dependencies": ["torch", "cuda", "transformers", "accelerate"],
        "provider_policy": ["cuda-pytorch"],
        "supported_backends": ["PyTorch CUDA (FP16/INT4)"],
        "directml_compatible": False,
        "onnx_available": False,
        "integrated": False,
        "estimated_vram_mb": 16384,
        "minimum_ram_mb": 24576,
        "input_resolutions": ["448x448"],
        "precision": ["FP16", "INT4"],
        "quality_information": {
            "application_tier": "research_candidate",
            "note": "State-of-the-art perceptual IQA/IAA scorer; strictly an evaluation model (NOT an enhancement/restoration model).",
        },
        "compatibility_limitations": [
            "7B-parameter multimodal LLM requires PyTorch + CUDA (>= 16 GB VRAM FP16); unsuitable for ONNX-DirectML desktop CPU/6GB GPU.",
            "Strictly IQA — cannot denoise, sharpen, or enhance images.",
        ],
        "installed": False,
        "primary_file": None,
    },
    {
        "id": "candidate_topiq",
        "name": "TOPIQ (Top-Down Approach from Semantics to Distortions for IQA)",
        "category": "image_quality_assessment",
        "app_category": None,
        "category_label": CATEGORIES["image_quality_assessment"],
        "role": "quality_assessment_only",
        "architecture": "CFANet (ResNet-50 + Cross-Scale Attention)",
        "official_repository": "https://github.com/chaofengc/IQA-PyTorch",
        "official_pretrained_weights": "https://github.com/chaofengc/IQA-PyTorch/releases",
        "license": "Apache-2.0",
        "license_verified": True,
        "size_mb": 195.0,
        "required_dependencies": ["torch", "pyiqa"],
        "provider_policy": ["pytorch-cpu", "cuda-pytorch"],
        "supported_backends": ["PyTorch CUDA", "PyTorch CPU"],
        "directml_compatible": False,
        "onnx_available": False,
        "integrated": False,
        "estimated_vram_mb": 1024,
        "minimum_ram_mb": 2048,
        "input_resolutions": ["384x384", "Variable (short edge 384)"],
        "precision": ["FP32", "FP16"],
        "quality_information": {
            "application_tier": "research_candidate",
            "note": "Compact, strong top-down IQA scorer (future ONNX export candidate to complement MUSIQ/CLIP-IQA+). Strictly IQA only.",
        },
        "compatibility_limitations": [
            "Currently requires PyTorch + pyiqa; not yet exported/validated as an ONNX graph for DirectML.",
            "Strictly IQA — cannot be used as an image enhancement or restoration model.",
        ],
        "installed": False,
        "primary_file": None,
    },
]


def _architecture(model_id: str, category: str) -> str:
    meta = _INTEGRATED_METADATA.get(model_id)
    if meta and meta.get("architecture"):
        return str(meta["architecture"])
    text = (model_id + " " + category).lower()
    if "retinex" in text:
        return "Retinexformer"
    if "nafnet" in text:
        return "NAFNet"
    if "restormer" in text:
        return "Restormer"
    if "musiq" in text:
        return "MUSIQ image-quality assessment"
    if "clipiqa" in text:
        return "CLIP-IQA+ image-quality assessment"
    if "codeformer" in text:
        return "CodeFormer"
    if "restoreformer" in text:
        return "RestoreFormer++"
    if "bisenet" in text or "face_parsing" in text:
        return "BiSeNet face parsing"
    return "Architecture not declared"


def evaluate_entry_compatibility(
    entry: Dict[str, Any],
    snapshot: Dict[str, Any],
) -> Dict[str, Any]:
    """Check whether a registry entry can realistically run on the detected hardware/software."""
    sw = snapshot.get("software", {})
    ort_providers = set(sw.get("onnxruntime", {}).get("providers", []))
    pytorch_avail = bool(sw.get("pytorch", {}).get("available", False))
    pytorch_cuda = bool(sw.get("pytorch", {}).get("cuda_available", False))
    avail_ram = float(snapshot.get("memory", {}).get("available_mb", 0) or 0)
    total_ram = float(snapshot.get("memory", {}).get("total_mb", 0) or 0)
    max_vram = max(
        (int(d.get("dedicated_vram_mb") or 0) for d in snapshot.get("gpu", {}).get("devices", [])),
        default=0,
    )

    reasons: List[str] = []
    if not entry.get("integrated", True):
        reasons.append("Chưa tích hợp ONNX trong mgPhoto (mô hình nghiên cứu đã đánh giá).")
        if "cuda" in entry.get("required_dependencies", []) and not pytorch_cuda:
            reasons.append("Yêu cầu PyTorch + NVIDIA CUDA (không khả dụng trên runtime hiện tại).")
        elif "torch" in entry.get("required_dependencies", []) and not pytorch_avail:
            reasons.append("Yêu cầu PyTorch (chưa được cài đặt trong môi trường mgPhoto).")
        est_vram = entry.get("estimated_vram_mb") or 0
        if est_vram > 0 and max_vram < est_vram:
            reasons.append(f"Cần tối thiểu ~{est_vram} MB VRAM (GPU hiện tại: {max_vram or 'không có'} MB).")
        return {"compatible": False, "reasons": reasons, "recommended_backend": None}

    # Integrated ONNX model checks
    if not ort_providers:
        reasons.append("ONNX Runtime chưa có execution provider khả dụng.")
        return {"compatible": False, "reasons": reasons, "recommended_backend": None}

    min_ram = float(entry.get("minimum_ram_mb") or 1024)
    if total_ram > 0 and total_ram < min_ram:
        reasons.append(f"Tổng RAM ({round(total_ram)} MB) thấp hơn mức tối thiểu ({round(min_ram)} MB).")
    elif avail_ram > 0 and avail_ram < min_ram * 0.65:
        reasons.append(f"RAM trống hiện tại thấp ({round(avail_ram)} MB < {round(min_ram * 0.65)} MB).")

    policy = entry.get("provider_policy", ["directml"])
    if policy == ["cpu"]:
        backend = "CPUExecutionProvider" if "CPUExecutionProvider" in ort_providers else None
    elif "CUDAExecutionProvider" in ort_providers:
        backend = "CUDAExecutionProvider"
    elif "DmlExecutionProvider" in ort_providers:
        est_vram = entry.get("estimated_vram_mb") or 0
        if max_vram > 0 and est_vram > 0 and max_vram < est_vram * 0.6:
            backend = "CPUExecutionProvider"
            reasons.append(
                f"VRAM chuyên dụng ({max_vram} MB) thấp so với mức ước tính ({est_vram} MB); khuyến nghị CPU fallback hoặc tile nhỏ."
            )
        else:
            backend = "DmlExecutionProvider"
    elif "CPUExecutionProvider" in ort_providers:
        backend = "CPUExecutionProvider"
    else:
        backend = None
        reasons.append("Không tìm thấy ONNX provider tương thích.")

    compatible = backend is not None and not any("Tổng RAM" in r for r in reasons)
    return {
        "compatible": compatible,
        "reasons": reasons,
        "recommended_backend": backend,
    }


def get_model_registry(
    manager: Any = None,
    snapshot: Dict[str, Any] | None = None,
    *,
    include_candidates: bool = True,
) -> Dict[str, Any]:
    from ai.model_manager import model_manager

    manager = manager or model_manager
    entries: List[Dict[str, Any]] = []

    for model in AI_MODELS.values():
        meta = _INTEGRATED_METADATA.get(model.id, {})
        size_mb = sum(float(file.size_mb or 0) for file in model.files)
        urls = [file.url for file in model.files if file.url]
        repos = sorted(
            {
                f"{urlparse(url).scheme}://{urlparse(url).netloc}{'/'.join(urlparse(url).path.split('/')[:2])}"
                for url in urls
            }
        )
        file_policies = {
            MODEL_PROVIDER_POLICY.get(file.filename, "directml")
            for file in model.files
            if file.filename.endswith(".onnx")
        }
        providers = sorted(file_policies) if file_policies else ["cpu"]
        domain_cat = meta.get("domain_category") or _APP_CATEGORY_MAP.get(model.category, model.category)
        entry: Dict[str, Any] = {
            "id": model.id,
            "name": model.name,
            "category": model.category,
            "domain_category": domain_cat,
            "category_label": CATEGORIES.get(domain_cat, model.category),
            "role": meta.get("role", model.category),
            "architecture": _architecture(model.id, model.category),
            "official_repository": meta.get("official_repository"),
            "official_pretrained_weights": meta.get("official_pretrained_weights"),
            "configured_repository_urls": repos,
            "configured_weight_urls": urls,
            "license": meta.get("license", "unknown"),
            "license_verified": bool(meta.get("license_verified", False)),
            "size_mb": round(size_mb, 2),
            "required_dependencies": ["onnxruntime"]
            + (["mediapipe"] if any(".task" in f.filename for f in model.files) else []),
            "provider_policy": providers,
            "supported_backends": (
                ["DmlExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider"]
                if "directml" in providers
                else ["CPUExecutionProvider"]
            ),
            "directml_compatible": "directml" in providers,
            "onnx_available": True,
            "integrated": True,
            "estimated_vram_mb": meta.get("estimated_vram_mb"),
            "minimum_ram_mb": meta.get("minimum_ram_mb", round(max(1024, size_mb * 3))),
            "input_resolutions": meta.get("input_resolutions", ["Dynamic / tiled"]),
            "precision": meta.get("precision", ["FP32"]),
            "quality_information": meta.get(
                "quality_benchmark",
                {
                    "application_tier": model.tier,
                    "tier_reason": model.tier_reason,
                },
            ),
            "compatibility_limitations": list(meta.get("compatibility_limitations", [])),
            "installed": bool(manager.is_model_installed(model.id)),
            "primary_file": model.primary_file,
        }
        if snapshot is not None:
            entry["compatibility"] = evaluate_entry_compatibility(entry, snapshot)
        entries.append(entry)

    candidates: List[Dict[str, Any]] = []
    if include_candidates:
        for cand in EVALUATED_RESEARCH_CANDIDATES:
            item = dict(cand)
            if snapshot is not None:
                item["compatibility"] = evaluate_entry_compatibility(item, snapshot)
            candidates.append(item)

    return {
        "schema_version": 2,
        "categories": CATEGORIES,
        "models": entries,
        "evaluated_candidates": candidates,
        "registry_limitations": [
            "Integrated models are validated on ONNX Runtime (DirectML/CPU); research candidates (HYPIR, SUPIR, DiffBIR, Q-Align, TOPIQ) are evaluated transparently and marked unavailable until ONNX/DirectML compatibility is verified.",
            "Quality assessment models (MUSIQ, CLIP-IQA+, Q-Align, TOPIQ) are strictly separated from image enhancement/restoration models.",
        ],
    }

"""Định nghĩa tập trung toàn bộ Pydantic request/response schemas của backend mgPhoto.

NOTE (Bảo trì):
- Toàn bộ cấu trúc dữ liệu trao đổi giữa Frontend (TypeScript `src/types.ts` + `src/api/client.ts`)
  và Backend (FastAPI routers) đều đặt tại đây để dễ kiểm soát tương thích ngược.
- Khi thêm tham số chỉnh màu / mặt nạ / xuất ảnh mới, luôn gán giá trị mặc định an toàn
  để không làm lỗi các bản lưu chỉnh sửa cũ trong IndexedDB hoặc yêu cầu từ client cũ.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


# ==============================================================================
# 1. Album & File Discovery Payloads
# ==============================================================================


class FolderRequest(BaseModel):
    folder_path: str


class FilePathsRequest(BaseModel):
    file_paths: List[str]


class RecentAlbumRemoveRequest(BaseModel):
    folder_path: Optional[str] = None


# ==============================================================================
# 2. Image Editing, Beauty, Enhance, Local Masks & 3D LUT Payloads
# ==============================================================================


class AdjustPayload(BaseModel):
    """Thông số cắt/xoay và cân chỉnh nhanh (đồng bộ với `AdjustState` ở frontend)."""

    preset_amount: float = 100.0
    exposure: float = 0.0
    contrast: float = 0.0
    highlights: float = 0.0
    shadows: float = 0.0
    temp: float = 0.0
    tint: float = 0.0
    vibrance: float = 0.0
    rotate_deg: float = 0.0
    crop_x: float = 0.0
    crop_y: float = 0.0
    crop_w: float = 1.0
    crop_h: float = 1.0


class FaceBoxPayload(BaseModel):
    """Khung khuôn mặt theo tọa độ chuẩn hóa [0..1] của ảnh sau khi cắt/xoay."""

    x: float
    y: float
    w: float
    h: float


class BeautyPayload(BaseModel):
    """Cấu hình làm đẹp chân dung AI & danh sách khuôn mặt chọn/loại thủ công."""

    enabled: bool = False
    preserve_identity: bool = True
    detector_mode: str = "ensemble_sota"
    face_confidence: float = 60.0
    skin_smooth: float = 0.0
    skin_brighten: float = 0.0
    blemish_remove: float = 0.0
    dark_circle_remove: float = 0.0
    eye_teeth_brighten: float = 0.0
    lip_tint: float = 0.0
    manual_faces: List[FaceBoxPayload] = Field(default_factory=list)
    excluded_faces: List[FaceBoxPayload] = Field(default_factory=list)
    unselected_faces: List[FaceBoxPayload] = Field(default_factory=list)


class EnhancePayload(BaseModel):
    """Cấu hình AI khử nhiễu, phục hồi khuôn mặt và tăng nét thông minh."""

    denoise: float = 0.0
    face_restore: float = 0.0
    face_restore_fidelity: float = 65.0
    preserve_identity: bool = True
    sharpen: float = 0.0


class MaskGeometryPayload(BaseModel):
    """Hình học mặt nạ cục bộ theo tọa độ chuẩn hóa [0..1] (không phụ thuộc zoom/DPR)."""

    cx: float = 0.5
    cy: float = 0.5
    rx: float = 0.22
    ry: float = 0.22
    rotation: float = 0.0
    x1: float = 0.5
    y1: float = 0.15
    x2: float = 0.5
    y2: float = 0.75


class MaskAdjustmentsPayload(BaseModel):
    """Thông số ánh sáng, màu sắc, màu phủ thực tế và chi tiết riêng cho từng mặt nạ."""

    exposure: float = 0.0
    contrast: float = 0.0
    highlights: float = 0.0
    shadows: float = 0.0
    whites: float = 0.0
    blacks: float = 0.0
    temp: float = 0.0
    tint: float = 0.0
    hue: float = 0.0
    saturation: float = 0.0
    vibrance: float = 0.0
    color_overlay: str = "#3B82F6"
    color_overlay_amount: float = 0.0
    texture: float = 0.0
    clarity: float = 0.0
    sharpness: float = 0.0


class LocalMaskPayload(BaseModel):
    """Định nghĩa một lớp mặt nạ không phá hủy (Radial / Rectangle / Linear Gradient)."""

    id: str = ""
    name: str = ""
    type: str = "radial"
    enabled: bool = True
    visible: bool = True
    inverted: bool = False
    opacity: float = 100.0
    feather: float = 50.0
    show_overlay: bool = False  # NOTE: Chỉ hiển thị UI, tuyệt đối không render vào ảnh xuất
    geometry: MaskGeometryPayload = Field(default_factory=MaskGeometryPayload)
    adjustments: MaskAdjustmentsPayload = Field(default_factory=MaskAdjustmentsPayload)


class Lut3DPayload(BaseModel):
    """Dữ liệu bảng màu 3D .cube (float32 RGB đóng gói Base64 để gửi khi xuất ảnh)."""

    size: int = 0
    strength: float = 100.0
    float_rgb_base64: str = ""


class RenderPreviewRequest(BaseModel):
    """Yêu cầu render preview từ backend (dùng khi có AI/crop hoặc cần đối chiếu CPU)."""

    image_path: str
    preset_id: Optional[str] = None
    xmp_params: Optional[Dict[str, Any]] = None
    adjust: AdjustPayload = Field(default_factory=AdjustPayload)
    beauty: BeautyPayload = Field(default_factory=BeautyPayload)
    enhance: EnhancePayload = Field(default_factory=EnhancePayload)
    masks: List[LocalMaskPayload] = Field(default_factory=list)
    lut3d: Optional[Lut3DPayload] = None
    assumed_input_profile: str = "srgb"
    max_edge: int = 1400
    detect_faces: bool = False
    skip_color: bool = False  # NOTE: True khi WebGL2 GPU frontend đang chỉnh màu 120 FPS


class ComboPayload(BaseModel):
    """Bộ chỉnh sửa kết hợp (Preset màu + AI Beauty + Enhance)."""

    id: Optional[str] = None
    name: str
    preset_id: Optional[str] = None
    preset_name: Optional[str] = None
    xmp_params: Optional[Dict[str, Any]] = None
    adjust: AdjustPayload = Field(default_factory=AdjustPayload)
    beauty: BeautyPayload = Field(default_factory=BeautyPayload)
    enhance: EnhancePayload = Field(default_factory=EnhancePayload)


# ==============================================================================
# 3. Export Payloads
# ==============================================================================


class WatermarkPayload(BaseModel):
    mode: str = "none"
    text: str = "mgPhoto Studio"
    font_size_pct: float = 3.0
    logo_path: Optional[str] = None
    logo_scale_pct: float = 15.0
    opacity: float = 65.0
    position: str = "bottom-right"
    margin_pct: float = 3.0


class ExportItemPayload(BaseModel):
    image_path: str
    preset_id: Optional[str] = None
    xmp_params: Optional[Dict[str, Any]] = None
    adjust: AdjustPayload = Field(default_factory=AdjustPayload)
    beauty: BeautyPayload = Field(default_factory=BeautyPayload)
    enhance: EnhancePayload = Field(default_factory=EnhancePayload)
    masks: List[LocalMaskPayload] = Field(default_factory=list)
    lut3d: Optional[Lut3DPayload] = None


class BatchExportRequest(BaseModel):
    """Cấu hình xuất hàng loạt hỗ trợ không gian màu ICC & độ sâu 8/16-bit."""

    items: List[ExportItemPayload]
    output_dir: str
    format: str = "jpg"  # "jpg" | "png" | "tiff"
    quality: int = 92
    max_long_edge: int = 0
    rename_enabled: bool = False
    rename_template: str = "Album_{001}"
    start_index: int = 1
    watermark: WatermarkPayload = Field(default_factory=WatermarkPayload)
    quality_mode: str = "maximum"  # "maximum" | "balanced"
    preserve_metadata: bool = True
    color_space: str = "srgb"  # "srgb" | "adobe_rgb" | "display_p3" | "prophoto_rgb" | "custom_icc" | "preserve"
    custom_icc_path: Optional[str] = None
    bit_depth: int = 8  # 8 | 16
    assumed_input_profile: str = "srgb"


# ==============================================================================
# 4. System, Config & AI Payloads
# ==============================================================================


class ConfigPayload(BaseModel):
    schema_version: int = Field(default=1, ge=1, le=1)
    preset_folder: Optional[str] = None
    last_album_folder: Optional[str] = None
    export_format: Optional[str] = Field(default=None, pattern="^(jpeg|png|tiff)$")
    export_quality: Optional[int] = Field(default=None, ge=1, le=100)
    export_quality_mode: Optional[str] = Field(default=None, pattern="^(balanced|maximum)$")
    preserve_metadata: Optional[bool] = None
    ai_profile: Optional[str] = Field(default=None, pattern="^(AUTO|QUALITY|BALANCED|PERFORMANCE)$")


class AIProfilePayload(BaseModel):
    profile: str = Field(pattern="^(AUTO|QUALITY|BALANCED|PERFORMANCE)$")


class BenchmarkPayload(BaseModel):
    mode: str = Field(default="quick", pattern="^(quick|comprehensive)$")
    model_id: Optional[str] = None


class SelectModelPayload(BaseModel):
    category: str
    model_id: str


class AnalyzePhotoRequest(BaseModel):
    image_path: str
    reference_path: Optional[str] = None


class AnalyzeBatchRequest(BaseModel):
    image_paths: List[str]
    reference_path: Optional[str] = None


class AutoDevelopRequest(BaseModel):
    image_path: str
    mode: str = "auto"
    scene_type: str = "auto"
    custom_prefs: Optional[Dict[str, float]] = None
    weights: Optional[Dict[str, float]] = None
    reference_path: Optional[str] = None
    fast_batch: bool = False
    base_xmp_params: Optional[Dict[str, Any]] = None
    quality_mode: Optional[str] = None  # "quick" | "balanced" | "deep"; None -> theo cấu hình phần cứng
    deep_preset: str = "general_best"
    max_candidates: Optional[int] = Field(default=None, ge=1, le=16)
    refinement_rounds: Optional[int] = Field(default=None, ge=0, le=4)
    max_inference_time: Optional[float] = Field(default=None, ge=1.0, le=120.0)
    early_stopping: bool = True
    neural_scoring: Optional[bool] = None
    preserve_original_if_worse: bool = True


class AutoDevelopBatchRequest(BaseModel):
    image_paths: List[str]
    mode: str = "auto"
    scene_type: str = "auto"
    custom_prefs: Optional[Dict[str, float]] = None
    reference_path: Optional[str] = None
    base_xmp_by_path: Optional[Dict[str, Dict[str, Any]]] = None
    quality_mode: Optional[str] = None
    deep_preset: str = "general_best"
    max_candidates: Optional[int] = Field(default=None, ge=1, le=16)
    refinement_rounds: Optional[int] = Field(default=None, ge=0, le=4)
    max_inference_time: Optional[float] = Field(default=None, ge=1.0, le=120.0)
    early_stopping: bool = True
    neural_scoring: Optional[bool] = None
    preserve_original_if_worse: bool = True
    max_concurrent_deep: int = Field(default=1, ge=1, le=4)

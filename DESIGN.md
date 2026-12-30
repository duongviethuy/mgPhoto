---
name: mgPhoto
description: See More. Create Better. — Phòng tối tinh gọn bằng tiếng Việt cho chỉnh sửa ảnh phi phá hủy và AI cục bộ.
colors:
  studio-blue: "#3b82f6"
  studio-blue-deep: "#2563eb"
  ai-teal: "#06b6d4"
  ai-teal-deep: "#0891b2"
  ai-tint: "#11222b"
  obsidian-canvas: "#0d1117"
  viewer-slate: "#12161d"
  panel-slate: "#161b22"
  elevated-slate: "#1e2530"
  hover-slate: "#262f3d"
  hairline-slate: "#262e3d"
  border-strong-slate: "#364152"
  chalk-primary: "#f3f4f6"
  pewter-secondary: "#9ca3af"
  ash-muted: "#6b7280"
  emerald-ok: "#10b981"
  amber-caution: "#f59e0b"
  crimson-alert: "#ef4444"
  daylight-canvas: "#f2f4f7"
  daylight-panel: "#ffffff"
  daylight-elevated: "#f7f8fa"
  daylight-ink: "#202630"
typography:
  brand-title:
    fontFamily: "\"Be Vietnam Pro\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  modal-heading:
    fontFamily: "\"Be Vietnam Pro\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  section-heading:
    fontFamily: "\"Be Vietnam Pro\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
    fontSize: "0.71875rem"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "0em"
  body-control:
    fontFamily: "\"Be Vietnam Pro\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
  slider-label:
    fontFamily: "\"Be Vietnam Pro\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0em"
  micro-label:
    fontFamily: "\"Be Vietnam Pro\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
    fontSize: "0.625rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.02em"
  tabular-value:
    fontFamily: "\"Be Vietnam Pro\", \"Segoe UI\", system-ui, -apple-system, sans-serif"
    fontSize: "0.65625rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0em"
    fontFeature: "\"tnum\" 1"
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary:
    backgroundColor: "{colors.studio-blue}"
    textColor: "#ffffff"
    typography: "{typography.body-control}"
    rounded: "{rounded.md}"
    padding: "6px 14px"
  button-primary-hover:
    backgroundColor: "{colors.studio-blue-deep}"
  button-secondary:
    backgroundColor: "{colors.elevated-slate}"
    textColor: "{colors.chalk-primary}"
    typography: "{typography.body-control}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  button-secondary-hover:
    backgroundColor: "{colors.hover-slate}"
  button-ai:
    backgroundColor: "{colors.ai-teal}"
    textColor: "#04232b"
    typography: "{typography.body-control}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  button-ai-hover:
    backgroundColor: "{colors.ai-teal-deep}"
  input-field:
    backgroundColor: "{colors.obsidian-canvas}"
    textColor: "{colors.chalk-primary}"
    typography: "{typography.slider-label}"
    rounded: "{rounded.md}"
    padding: "4px 10px"
  tab-active:
    backgroundColor: "{colors.studio-blue}"
    textColor: "#ffffff"
    typography: "{typography.micro-label}"
    rounded: "{rounded.md}"
    padding: "6px 8px"
  tab-ai-active:
    backgroundColor: "{colors.ai-teal}"
    textColor: "#ffffff"
    typography: "{typography.micro-label}"
    rounded: "{rounded.md}"
    padding: "6px 8px"
  modal-surface:
    backgroundColor: "{colors.panel-slate}"
    textColor: "{colors.chalk-primary}"
    rounded: "{rounded.xl}"
    padding: "20px"
  toast-surface:
    backgroundColor: "{colors.elevated-slate}"
    textColor: "{colors.chalk-primary}"
    typography: "{typography.body-control}"
    rounded: "{rounded.lg}"
    padding: "8px 14px"
---

# Design System: mgPhoto

## Overview

**Creative North Star: "Phòng Tối Tinh Gọn (The Calm Darkroom)"**

mgPhoto được thiết kế như một phòng tối kỹ thuật số trầm tĩnh, trung tính và gọn gàng, nơi toàn bộ khung giao diện lùi lại phía sau để nhường sân khấu cho màu sắc và ánh sáng trung thực của bức ảnh. Thay vì phô diễn sự phức tạp kiểu phần mềm công nghiệp nặng hay các dải màu neon trang trí, mỗi bảng điều khiển được tổ chức theo nhịp điệu rõ ràng, mở dần tính năng theo đúng trình tự tư duy của người mới chỉnh ảnh bằng tiếng Việt tự nhiên.

Bảng màu giao diện tách bạch rành mạch hai luồng chức năng: xanh dương studio dẫn dắt mọi thao tác chính và trạng thái đang chọn, còn xanh ngọc dịu dành riêng cho các hoạt động xử lý tự động bằng AI, xem thử màu in và đường dẫn mặt nạ cục bộ. Hệ thống kiên quyết loại bỏ hoàn toàn màu tím khỏi giao diện người dùng, tránh các bóng đổ nặng nề trên panel cố định và không bao giờ đưa hiệu ứng chuyển động vào vùng hiển thị ảnh làm sai lệch cảm nhận màu sắc.

**Key Characteristics:**
- Bề mặt tối trung tính không ám sắc (cool neutral slate) giúp mắt đánh giá cân bằng trắng và tông da chính xác ở cả chế độ tối lẫn chế độ sáng.
- Phân tách vai trò màu sắc nghiêm ngặt: xanh dương cho điều khiển thủ công/chính, xanh ngọc cho AI/xem thử/mặt nạ, tuyệt đối không dùng màu tím cho UI.
- Thanh trượt phổ màu trực quan kiểu phòng tối luôn hiển thị dải gradient thực ngay cả tại điểm `0` để người mới đoán trước tác động trước khi kéo.
- Mở dần tính năng (progressive disclosure) qua 4 tab chính (`Cơ bản`, `Nâng cao`, `Mặt nạ`, `Tự động`) và các nhóm gấp/mở gọn gàng.
- Phản hồi tương tác sắc nét, nhanh gọn (`120ms–220ms`, đường cong `cubic-bezier(0.22, 1, 0.36, 1)`) và tôn trọng hoàn toàn tùy chọn giảm chuyển động (`prefers-reduced-motion`).

## Colors

Bảng màu của mgPhoto dựa trên nền than chì trung tính có độ chênh sắc độ tinh tế giữa các lớp panel, kết hợp đúng hai màu nhấn có ngữ nghĩa rõ ràng và đầy đủ chế độ sáng tương ứng.

### Primary
- **Studio Blue** (`#3b82f6` / `--accent`): Hành động chính (Xuất ảnh, Mở thư mục chính), tab đang chọn, chấm báo thông số đã thay đổi, vòng focus bàn phím và đường viền khung mặt nạ/khuôn mặt đang chọn. Trong chế độ sáng tự động chuyển sang `#2563eb` để giữ đủ độ tương phản trên nền trắng.
- **Studio Blue Deep** (`#2563eb` / `--accent-hover`): Trạng thái di chuột (hover) cho nút chính và thanh trượt so sánh Trước/Sau.

### Secondary
- **AI Teal** (`#06b6d4` / `--ai-accent`): Dành riêng cho hệ sinh thái tự động và công cụ chọn mẫu thông minh — tab `Tự động`, nút Tự động cân chỉnh, trạng thái đang xử lý AI, ống hút Điểm màu 3D, tay xoay mặt nạ cục bộ và cảnh báo vượt dải màu khi xem thử màu in (Soft Proofing).
- **AI Teal Deep** (`#0891b2` / `--ai-accent-hover`): Trạng thái hover của nút AI và màu nhấn AI trên giao diện sáng.
- **AI Tint Surface** (`#11222b` / `--ai-surface`): Nền thẻ nhẹ cho khối Tự động cân chỉnh AI và banner chế độ vẽ mặt nạ/ống hút (chuyển sang `#ecfeff` ở chế độ sáng).

### Neutral
- **Obsidian Canvas** (`#0d1117` / `--app-bg`, `--input-bg`): Nền ứng dụng sâu nhất, ô nhập liệu, thanh tìm kiếm, khay chứa segmented tab và chân bảng công cụ.
- **Viewer Slate** (`#12161d` / `--viewer-bg`): Nền mặc định phía sau bức ảnh trong `ImageViewport` (người dùng có thể đổi sang 4 mức trung tính: Tối `#111318`, Than chì `#24282f`, Xám trung `#747b84`, Sáng `#e6e9ee` để đối chiếu ảnh sáng/tối).
- **Panel Slate** (`#161b22` / `--panel-bg`): Bề mặt chính cho thanh trên cùng (`TopBar`), cột Bộ màu (`PresetSidebar`), bảng Chỉnh sửa (`AdjustPanel`), dải ảnh (`Filmstrip`) và hộp thoại.
- **Elevated Slate** (`#1e2530` / `--panel-elevated`): Nút thứ cấp, thẻ nhóm chức năng, chip công cụ và thông báo Toast.
- **Hover Slate** (`#262f3d` / `--surface-hover`): Trạng thái di chuột cho nút thứ cấp, dòng danh sách và ô số khi di chuột qua.
- **Hairline Slate** (`#262e3d` / `--border`): Đường viền phân tách mảnh `1px` giữa các khu vực làm việc, thẻ và hàng Accordion.
- **Border Strong Slate** (`#364152` / `--border-strong`): Đường viền nhấn rõ hơn cho hộp thoại nổi, menu thả xuống và thanh công cụ cắt ảnh trên nền ảnh.
- **Chalk Primary** (`#f3f4f6` / `--text-primary`): Văn bản chính, tiêu đề nhóm và nhãn của các thông số đang được chỉnh khác mặc định.
- **Pewter Secondary** (`#9ca3af` / `--text-secondary`): Nhãn thông số ở giá trị mặc định, mô tả phụ và thông tin thanh trạng thái.
- **Ash Muted** (`#6b7280` / `--text-muted`): Văn bản gợi ý (placeholder), đơn vị đo (`EV`, `%`, `°`) và mẹo phím tắt phụ.

### Semantic & Light Theme
- **Emerald OK** (`#10b981` / `--success`): Thông báo hoàn tất, trạng thái GPU sẵn sàng, ảnh đã xuất thành công và khung khoanh mặt thủ công.
- **Amber Caution** (`#f59e0b` / `--warning`): Cảnh báo ghi đè ảnh gốc, nhãn tệp `RAW`, cảnh báo fallback CPU và biểu tượng thư mục album.
- **Crimson Alert** (`#ef4444` / `--danger`): Nút hủy tiến trình đang chạy, thông báo lỗi xuất ảnh/AI và hành động xóa mặt nạ hoặc bộ màu 3D.
- **Daylight Palette** (`#f2f4f7` canvas, `#ffffff` panel, `#f7f8fa` elevated, `#202630` ink, `#dce1e8` border): Chế độ sáng đầy đủ được ánh xạ qua `[data-theme='light']`, giữ nguyên hoàn toàn cặp nhấn Xanh dương / Xanh ngọc và không có bất kỳ sắc tím nào.

### Named Rules
**The Zero-Purple Chrome Rule.** Tuyệt đối không sử dụng bất kỳ sắc tím, tím than hay cánh sen nào (`purple`, `violet`, `fuchsia`, `indigo`, `#8B5CF6`, `#A855F7`, `#9333EA`) cho nút bấm, tab, viền chọn, badge hay gradient giao diện. Ngoại lệ duy nhất là hai kênh màu ảnh học **Tím (Purple)** và **Hồng tím (Magenta)** bên trong Bộ trộn màu HSL vì đó là dữ liệu màu của bức ảnh.

**The Two-Signal Accent Rule.** Xanh dương (`#3b82f6`) chỉ dùng cho ý định chỉnh sửa thủ công và vị trí đang chọn; xanh ngọc (`#06b6d4`) chỉ dùng cho tính năng AI, ống hút chọn màu và công cụ xem thử/mặt nạ. Không bao giờ gộp hai màu này thành gradient hỗn hợp trên cùng một nút bấm.

## Typography

**Display / Body / Label-Mono Fonts:** `"Be Vietnam Pro", "Segoe UI", system-ui, -apple-system, sans-serif` (nạp trọng số `400`, `500`, `600`, `700` với bộ dấu tiếng Việt đầy đủ, cân đối chiều cao chữ ở kích thước nhỏ `10px–14px`).

Giao diện của mgPhoto ưu tiên độ rõ của dấu tiếng Việt và khả năng quét số liệu nhanh trong không gian bảng công cụ gọn (`312px–336px`), tránh hoàn toàn chữ cỡ lớn trang trí gây lãng phí diện tích xem ảnh. Mọi giá trị số biến đổi theo thời gian thực (EV, phần trăm zoom, mili-giây GPU, bộ đếm ảnh) bắt buộc dùng chữ số đều cột (`tabular-nums`) để thanh công cụ không bị rung ngang khi kéo trượt.

### Hierarchy
- **Brand Title** (`700`, `14px` / `0.875rem`, line-height `1.2`, tracking `-0.015em`): Tên ứng dụng `mgPhoto` ở góc trái thanh trên cùng.
- **Modal Heading** (`700`, `14px` / `0.875rem`, line-height `1.35`, tracking `-0.01em`): Tiêu đề hộp thoại Xuất ảnh, Cài đặt, Phím tắt và trạng thái trống.
- **Section Heading** (`700`, `11.5px` / `0.71875rem`, line-height `1.35`): Tiêu đề từng nhóm gấp/mở Accordion (`Ánh sáng`, `Cân bằng trắng`, `Bộ trộn màu`, `Phân màu`).
- **Body Control** (`500–600`, `12px` / `0.75rem`, line-height `1.4`): Văn bản nút bấm trên `TopBar`, hộp thoại, thông báo Toast và mô tả hướng dẫn ngắn.
- **Slider Label** (`500`, `11px` / `0.6875rem`, line-height `1.35`): Nhãn thanh trượt chỉnh sửa, mục chọn trong danh sách và ô tìm kiếm công cụ.
- **Tabular Value** (`600`, `10.5px` / `0.65625rem`, line-height `1.25`, `font-variant-numeric: tabular-nums`): Giá trị số bên phải thanh trượt (`-0.15 EV`, `+28`, `100%`) có thể bấm vào để gõ trực tiếp.
- **Micro Label** (`600`, `10px` / `0.625rem`, line-height `1.3`, tracking `0.02em`): Nhãn tab nhỏ, huy hiệu `RAW`, tiêu đề phụ in hoa trong dropdown và khẩu hiệu `See More. Create Better.` (`9px`).

### Named Rules
**The Steady-Number Rule.** Mọi con số cập nhật động (giá trị thanh trượt, tỷ lệ phóng đại, thời gian xử lý GPU, tiến trình xuất hàng loạt) đều áp dụng `tabular-nums` và độ rộng hộp số cố định (`44px` trên thanh trượt) để bố cục đứng yên hoàn toàn khi người dùng kéo mượt ở 60–120 FPS.

## Layout

mgPhoto vận hành theo bố cục phòng tối toàn màn hình không cuộn trang (`100vw × 100vh`, `overflow: hidden`), chia cố định thành 4 vùng làm việc cộng hưởng quanh bức ảnh trung tâm:

- **TopBar:** Chiều cao cố định `50px`, chia 3 cụm rõ ràng (Quản lý Album trái → Lịch sử Hoàn tác/Làm lại & Công cụ ảnh giữa → Trạng thái hệ thống, Cài đặt & Xuất ảnh phải), không bao giờ rớt dòng hoặc chồng lấn ở bề rộng `1280px–1920px`.
- **PresetSidebar (Trái):** Cột quản lý Bộ màu (`.xmp`) và Bộ chỉnh sửa (Combo), có bộ lọc Tất cả / Yêu thích / Gần đây và thanh tìm kiếm cố định trên đầu.
- **Workspace Trung tâm:** Chiếm toàn bộ phần rộng còn lại (`flex-1 min-w-0`), gồm `ImageViewport` phía trên (đệm xung quanh ảnh `20px`) và `Filmstrip` phía dưới (ảnh thu nhỏ rộng `90px`, khoảng cách `8px`, đệm ngang `12px`, ảo hóa cuộn mượt với overscan 6 ảnh).
- **AdjustPanel (Phải):** Chiều rộng cố định `312px` ở màn hình tiêu chuẩn và mở rộng lên `336px` từ mốc `1280px` (`xl`), gồm thanh 4 tab cố định trên đầu, vùng cuộn độc lập ở giữa và nút đồng bộ toàn album ghim ở đáy.
- **Nhịp khoảng cách & Tỷ lệ phóng giao diện:** Dùng lưới `4px` nhất quán (`4px` khoảng cách nội bộ, `8px` giữa các nút/nhóm nhỏ, `12px` đệm chuẩn bên trong panel và thẻ, `16px–20px` đệm trong hộp thoại). Hỗ trợ tỷ lệ phóng giao diện toàn cục `--ui-scale` ở 4 mức `90%`, `100%`, `110%`, `120%` và hai mức mật độ `comfortable` / `compact`.

## Elevation & Depth

Hệ thống áp dụng triết lý **Phân lớp phẳng theo sắc độ (Layered Tonal Surfaces)**: các panel cố định không dùng đổ bóng chồng chéo gây nặng nề mà phân tầng rõ ràng nhờ 4 bậc sắc độ nền (`#0d1117` → `#12161d` → `#161b22` → `#1e2530`) kết hợp đường viền mảnh `1px` (`#262e3d`). Bóng đổ chỉ xuất hiện trên các thành phần thực sự nổi lên trên bề mặt bức ảnh hoặc lớp nền phủ mờ (`backdrop-filter: blur(3px)`).

### Shadow Vocabulary
- **Control Thumb Shadow** (`0 1px 4px rgba(0, 0, 0, 0.55)`): Tạo độ nổi sắc nét cho núm tròn thanh trượt trên dải màu gradient sáng và tối.
- **Focus Glow** (`0 0 0 3px rgba(59, 130, 246, 0.35)`): Vòng phản hồi xanh dương nhẹ khi di chuột hoặc focus bàn phím vào núm thanh trượt.
- **Floating Toolbar / Pill Shadow** (`0 10px 15px -3px rgba(0, 0, 0, 0.35), 0 4px 6px -4px rgba(0, 0, 0, 0.25)`): Dành cho thanh trạng thái đáy, banner chế độ vẽ mặt nạ và thanh công cụ cắt ảnh nổi trên `ImageViewport`.
- **Modal & Dropdown Shadow** (`0 25px 50px -12px rgba(0, 0, 0, 0.55)`): Tách biệt hộp thoại Xuất ảnh, Cài đặt, Phím tắt và menu chuyển Album khỏi nền tối phía sau.

### Named Rules
**The Quiet-Chrome Depth Rule.** Không bao giờ thêm bóng đổ trên các panel cố định (`TopBar`, `PresetSidebar`, `AdjustPanel`, `Filmstrip`); chỉ dùng chênh lệch sắc độ nền và đường viền `1px` để giữ khung làm việc tĩnh lặng và không tạo cảm giác viền tối giả quanh bức ảnh.

## Shapes

Ngôn ngữ hình khối dùng góc bo vừa phải, tinh tế theo thang kích thước thành phần, tạo cảm giác chính xác của công cụ chuyên nghiệp nhưng thân thiện với người mới:

- **Small (`6px` / `--radius-sm`):** Nút công cụ phụ nhỏ, thẻ lọc nhanh (jump pills), huy hiệu trạng thái `RAW` và nhãn khung khuôn mặt.
- **Medium (`8px` / `--radius-md`):** Nút tiêu chuẩn trên `TopBar`, ô nhập liệu, ô chọn `<select>`, nút tab bên trong khay segmented và hộp thanh trạng thái nổi.
- **Large (`12px` / `--radius-lg`):** Khay chứa segmented tab, thẻ nhóm AI/Làm đẹp, menu thả xuống, nút hành động chính ở chân panel và thông báo Toast.
- **Extra Large (`16px` / `--radius-xl`):** Hộp thoại (`ExportModal`, `SettingsModal`, `ShortcutsModal`) và thẻ trạng thái trống.
- **Full Pill (`9999px` / `--radius-pill`):** Rãnh thanh trượt (`4px`), núm tròn kéo thanh trượt (`13px`), chấm chỉ báo thông số đã chỉnh (`6px`), thanh cuộn mảnh (`6px`) và banner xem trước bộ màu.
- **Đồ họa mặt nạ chính xác 1:1:** Lớp phủ SVG mặt nạ cục bộ dựng trên `viewBox` theo đúng kích thước pixel hiển thị thực tế để đường viền luôn mảnh (`1.25px`), nét đứt chuyển biên sắc sảo (`1px`) và các chấm tay cầm (`r = 4.5px–5px`) tròn đều tuyệt đối trên mọi tỉ lệ ảnh ngang/dọc.

## Components

Mọi thành phần tương tác chuẩn đều dùng lớp chuyển động `.mg-btn` với phản hồi nhấn nhẹ (`scale(0.97)` trong `120ms`), đường cong `cubic-bezier(0.22, 1, 0.36, 1)` và vòng focus bàn phím rõ ràng (`outline: 2px solid var(--accent)`, `outline-offset: 1px`).

### Primary & Action Buttons
Nút chính có độ tương phản cao, kết hợp biểu tượng Lucide (`14px`) và nhãn tiếng Việt ngắn gọn, không rớt dòng (`whitespace-nowrap`).
- **Primary Button (`button-primary`):** Nền `#3b82f6`, chữ trắng `#ffffff`, bo góc `8px` (hoặc `12px` ở chân hộp thoại), đệm `6px 14px`. Hover chuyển `#2563eb`; disabled giảm độ mờ còn `35%`.
- **Secondary Studio Button (`button-secondary`):** Nền `#1e2530`, viền `1px solid #262e3d`, chữ `#e5e7eb`, biểu tượng xanh `#60a5fa`, bo góc `8px`, đệm `6px 10px`. Hover chuyển nền `#262f3d`.
- **AI Action Button (`button-ai`):** Nền `#06b6d4`, chữ đậm tương phản cao `#04232b`, bo góc `8px`, đệm `8px 12px`. Hover chuyển `#0891b2`.

### Segmented Tab Switcher
Khay chọn tab nằm trong hộp nền sâu `#0d1117` có viền `1px solid #262e3d`, bo góc `12px` và đệm trong `4px`.
- Tab chưa chọn dùng chữ `#9ca3af`, hover sáng lên `#f3f4f6` trên nền `#1e2530`.
- Tab chỉnh sửa đang chọn dùng nền `#3b82f6`, chữ trắng đậm `700`; riêng tab `Tự động` (AI) khi kích hoạt dùng nền `#06b6d4` để báo hiệu tách biệt luồng AI.

### Color Gradient Slider (Signature Component)
Thanh trượt trực quan đặc trưng cho Ánh sáng, Cân bằng trắng, Độ rực màu, Bộ trộn màu 8 kênh và Điểm màu.
- Luôn hiển thị dải CSS `linear-gradient` đầy đủ trên rãnh ngang cao `6px` bo tròn toàn phần ngay cả ở giá trị `0`, có vạch tâm `0` mảnh khi thanh trượt hai chiều (`min < 0 < max`).
- Núm kéo màu trắng sáng nổi bật có viền tối và bóng đổ nhẹ, phóng to `1.12×` khi hover và hiện vòng xanh dương `3px` khi focus bàn phím.
- Hàng tiêu đề phía trên hiển thị nhãn tiếng Việt (chuyển từ `#9ca3af` sang `#f3f4f6` kèm chấm xanh `#3b82f6` `6px` khi giá trị khác mặc định) và ô số `44px` nhập tay trực tiếp; nhấp đúp vào nhãn để đặt lại giá trị gốc.

### Studio Range Slider
Thanh trượt trung tính dùng cho thông số tỷ lệ/phần trăm (`Cường độ bộ màu`, `Độ nét`, `Mặt nạ biên`, `Làm đẹp chân dung`, `Khử nhiễu`).
- Rãnh cao `4px` nền `#2b3444` (hover `#3b475c`, chế độ sáng `#cbd5e1`), núm tròn `13px` nền `#f8fafc` viền `2px solid #3b82f6` và bóng `0 1px 4px rgba(0,0,0,0.55)`.

### Inputs, Selects & Accordion Headers
- **Input & Select (`input-field`):** Nền `#0d1117`, viền `1px solid #262e3d`, chữ `#f3f4f6`, placeholder `#6b7280`, bo góc `8px`, đệm `4px 10px`. Khi focus viền chuyển `#3b82f6`.
- **Accordion Header:** Nền `#1a202b` (hover `#222a38`), đệm `8px 12px`, gồm mũi tên chevron `14px`, biểu tượng nhóm, tiêu đề đậm `11.5px`, chấm xanh `#3b82f6` nếu nhóm đang có chỉnh sửa và huy hiệu giá trị nhỏ nền `#0d1117` bên phải.

### Modals, Floating Status Bar & Toast Notifications
- **Modal (`modal-surface`):** Lớp nền phủ `rgba(8, 12, 18, 0.68)` kèm `backdrop-filter: blur(3px)`, hộp thoại nền `#161b22`, viền `1px solid #364152`, bo góc `16px`, chiều rộng tối đa `520px–660px`, đóng an toàn bằng phím `Esc`, hoạt ảnh vào `mgModalIn` `200ms`.
- **Floating Viewport Status Bar:** Chiều cao đồng nhất `28px`, nền bán trong suốt `#161b22/90` kèm blur, viền `1px solid #262e3d`, bo góc `8px`, hiển thị tên tệp, huy hiệu `RAW`, thời gian vẽ GPU (`ms`), độ phân giải texture và cụm chọn tỷ lệ `Vừa khung` / `Lấp đầy` / `100%–400%`.
- **Toast Notification (`toast-surface`):** Ghim cố định ở `top: 60px` chính giữa phía dưới `TopBar` để không bao giờ che `Filmstrip` hay nút điều khiển, phân 4 sắc thái rõ ràng (`info`, `success`, `warning`, `error`) và tự ẩn sau `3.2s`.

## Do's and Don'ts

### Do:
- **Do** sử dụng đúng cặp màu nhấn Studio Blue (`#3b82f6`) cho điều khiển chỉnh sửa chính và AI Teal (`#06b6d4`) cho mọi tính năng tự động, ống hút màu, xem thử màu in và đường dẫn mặt nạ.
- **Do** đặt nhãn tiếng Việt dễ hiểu đi kèm biểu tượng Lucide nhất quán cho mọi hành động chính, và luôn bổ sung `title` giải thích công dụng cho nút chỉ có biểu tượng hoặc thanh trượt.
- **Do** hiển thị chấm chỉ báo xanh dương (`6px`, `#3b82f6`) cạnh nhãn thông số và tiêu đề nhóm Accordion mỗi khi giá trị khác mặc định, đồng thời hỗ trợ nhấp đúp để đặt lại nhanh.
- **Do** dùng `tabular-nums` trên toàn bộ chỉ số động (`EV`, `%`, `ms`, kích thước ảnh, tiến độ xuất) và giữ các nút trên thanh công cụ không rớt dòng (`whitespace-nowrap`).
- **Do** yêu cầu xác nhận rõ ràng trước mọi thao tác hàng loạt (áp toàn bộ album, đặt lại khi bật tùy chọn xác nhận) và luôn tôn trọng chế độ giảm chuyển động (`data-motion='reduced'`).
- **Do** duy trì cả hai chế độ Tối (`dark`) và Sáng (`light`) thông qua CSS custom properties trong `src/styles/index.css` để thành phần mới tự động thích ứng không bị vỡ tương phản.

### Don't:
- **Don't** đưa màu tím (`purple`, `violet`, `fuchsia`, `indigo`, `#8B5CF6`, `#A855F7`, `#9333EA`) vào bất kỳ màu nhấn, viền chọn, nút bấm hay gradient giao diện nào — chỉ giữ kênh màu ảnh học Tím và Hồng tím trong Bộ trộn màu HSL.
- **Don't** phơi bày tên kỹ thuật của mô hình AI hay runtime (`BiSeNet`, `MUSIQ`, `CLIP-IQA+`, `RetinaFace`, `ONNX Runtime`) trong giao diện mặc định; chỉ hiển thị chúng bên trong mục Chẩn đoán nâng cao.
- **Don't** thêm hiệu ứng chuyển động mờ/co giãn vào bản thân canvas hiển thị ảnh hoặc dùng biểu tượng `Sparkles` giống nhau cho mọi tính năng AI (phân biệt rõ Nhận diện mặt `ScanFace`, Tự động cân chỉnh `WandSparkles`, Phục hồi/Khử nhiễu `ShieldCheck`).
- **Don't** tự động áp bộ màu chỉ vì người dùng di chuột qua (chỉ xem trước tạm thời không phá hủy và chỉ áp khi bấm chọn), và không bao giờ nhầm lẫn tỷ lệ `Vừa khung (Fit)` với tỷ lệ gốc `100% (1:1 pixel)`.
- **Don't** thêm bóng đổ nặng vào các panel cố định (`TopBar`, `PresetSidebar`, `AdjustPanel`, `Filmstrip`) làm phá vỡ nền phòng tối phẳng phân tầng sắc độ.

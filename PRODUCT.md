# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary user:** Người dùng phổ thông và người mới chưa từng sử dụng Adobe Lightroom, muốn tự chỉnh sửa ảnh và album ảnh đẹp ngay trên máy tính cá nhân bằng giao diện tiếng Việt tự nhiên, dễ hiểu.
- **Core job:** Mở nhanh một thư mục ảnh (album) hoặc ảnh đơn lẻ (JPEG, PNG, WebP, RAW), áp bộ màu (`.xmp` / `.cube`), tự động cân chỉnh sáng-màu hoặc làm đẹp chân dung mà không phải nhớ tên thuật toán hay mô hình AI, tinh chỉnh cục bộ khi cần, và xuất ảnh chất lượng cao an toàn mà không làm hỏng tệp gốc.

## Product Purpose

- Giúp người dùng phổ thông đạt được chất lượng ảnh chuẩn phòng lab/studio (quản lý màu ICC, không gian làm việc ánh sáng tuyến tính, giải mã RAW 16-bit, mặt nạ cục bộ không phá hủy, AI tự động cân chỉnh và làm đẹp da tự nhiên) mà không gặp rào cản học tập nặng nề như phần mềm chuyên nghiệp truyền thống.
- Thành công đồng nghĩa với việc người mới hiểu ngay mỗi thanh trượt làm gì (qua nhãn tiếng Việt chính xác và chú thích hướng dẫn rõ ràng), ảnh xuất ra khớp với ảnh xem trước, xử lý mượt mà trên nhiều cấu hình máy Windows từ phổ thông đến cao cấp, và ảnh gốc luôn được bảo vệ tuyệt đối.

## Positioning

- **100% cục bộ, không cần Internet, không phí thuê bao:** Toàn bộ quá trình giải mã ảnh, cân màu, xử lý AI (tự động cân chỉnh, nhận diện khuôn mặt, làm đẹp chân dung, phục hồi mặt, khử nhiễu) và xuất ảnh đều chạy trực tiếp trên máy người dùng — không tải ảnh gốc lên đám mây.
- **Tương thích trực tiếp hệ sinh thái Preset Lightroom (`.xmp`) & Bộ màu 3D (`.cube`)** kết hợp trải nghiệm AI tiếng Việt minh bạch, dễ hiểu (ẩn tên kỹ thuật mô hình AI ở giao diện mặc định, giải thích kết quả bằng ngôn ngữ đời thường và luôn trung thực về trạng thái CPU/GPU).

## Operating Context

- **Môi trường vận hành:** Ứng dụng desktop Windows x64 (Electron bọc giao diện web React/Vite + lõi xử lý cục bộ Python/FastAPI/ONNX/LittleCMS), chạy trên dải phần cứng rộng từ laptop cấu hình trung bình/yếu đến máy trạm có GPU rời.
- **Quy trình sử dụng chính:** Mở thư mục album hoặc kéo thả tệp ảnh → duyệt filmstrip → chọn bộ màu (`.xmp` / `.cube`) hoặc chạy Tự động cân chỉnh → tinh chỉnh Cơ bản / Nâng cao / Mặt nạ cục bộ → so sánh Trước/Sau → đồng bộ chọn lọc sang nhiều ảnh → xuất ảnh ra thư mục riêng (JPG 8-bit, PNG/TIFF 8/16-bit có nhúng hồ sơ ICC).
- **Trợ giúp tại chỗ:** Hỗ trợ phím tắt phổ biến, xem trước bộ màu không phá hủy, giải thích kết quả AI và trạng thái chẩn đoán phần cứng/mô hình AI ở mục nâng cao dành cho người dùng chuyên sâu.

## Capabilities and Constraints

- **Chỉnh sửa phi phá hủy (Non-destructive):** Mọi thông số chỉnh sửa, lịch sử Hoàn tác/Làm lại và mặt nạ cục bộ được lưu riêng trong IndexedDB; tuyệt đối không ghi đè tệp ảnh gốc; thao tác gỡ ảnh khỏi danh sách album phải tách biệt rõ ràng với việc xóa tệp trên đĩa.
- **Pipeline màu & tương thích định dạng:** Hỗ trợ JPEG, PNG, WebP và các định dạng RAW (`.cr2`, `.cr3`, `.nef`, `.arw`, `.dng`, `.raf`, `.orf`, `.rw2`); pipeline màu chuẩn hóa Linear Rec.2020 + OKLab đồng nhất giữa xem trước WebGL2 và xuất ảnh Python CPU; hỗ trợ mặt nạ cục bộ (Tròn/Elip, Chữ nhật, Chuyển sắc tuyến tính), Điểm màu 3D, Đường cong ánh sáng 4 kênh, Phân màu 3 vùng + Toàn cục, Xem thử màu xuất/in (Soft Proofing) và xuất 8/16-bit nhúng ICC (`sRGB`, `Adobe RGB`, `Display P3`, `ProPhoto RGB`, ICC tùy chỉnh).
- **Thuật ngữ chuẩn tiếng Việt (ưu tiên dễ hiểu nhưng chính xác nhiếp ảnh):**
  - Preset → Bộ màu; Combo → Bộ chỉnh sửa; Develop → Chỉnh sửa; Basic → Cơ bản; Advanced → Nâng cao; Auto Develop → Tự động cân chỉnh; Crop → Cắt ảnh; HSL → Bộ trộn màu / Điều chỉnh màu; Tone Curve → Đường cong ánh sáng; Color Grading → Phân màu; 3D LUT → Bộ màu 3D; Exposure → Phơi sáng; Highlights → Vùng sáng; Shadows → Vùng tối; Vibrance → Độ rực màu; Saturation → Độ bão hòa; Clarity → Độ trong; Texture → Kết cấu; Sharpness → Độ nét; Noise Reduction → Khử nhiễu.
- **Ràng buộc ngôn ngữ & nền tảng:** Ưu tiên tiếng Việt tự nhiên cho giao diện chính (đa ngôn ngữ chưa nằm trong phạm vi hiện tại); nền tảng mục tiêu là desktop Windows (Electron/web); chưa có yêu cầu mở rộng macOS hoặc web thuần trình duyệt ở giai đoạn hiện tại.
- **Trung thực về AI & hiệu năng:** Không bịa đặt điểm số hay trạng thái GPU; ẩn tên kỹ thuật của mô hình AI (BiSeNet, MUSIQ, CLIP-IQA+, RetinaFace, ONNX Runtime...) khỏi luồng người dùng phổ thông và chỉ hiển thị trong khu vực Chẩn đoán nâng cao.

## Brand Commitments

- **Tên sản phẩm:** `mgPhoto`
- **Khẩu hiệu (Tagline):** `See More. Create Better.`
- **Tài sản thương hiệu hiện hữu:** Logo vector đầy đủ tại `src/assets/mgPhotoLogo.svg`, biểu tượng rút gọn tại `src/assets/mgPhotoMark.svg` (component `src/components/MgPhotoLogo.tsx`).
- **Ràng buộc nhận diện bắt buộc:** Tuyệt đối không sử dụng màu tím (purple, violet, fuchsia, indigo) làm màu nhấn giao diện ở cả chế độ tối và chế độ sáng. Ngoại lệ duy nhất: giữ nguyên vẹn hai kênh ảnh học **Tím (Purple)** và **Hồng tím (Magenta)** trong Bộ trộn màu HSL.
- **Giọng điệu sản phẩm:** Gần gũi, rõ ràng, trung thực, tôn trọng ý đồ chụp gốc của bức ảnh và tránh thuật ngữ kỹ thuật không cần thiết.

## Evidence on Hand

- Ứng dụng hoạt động thực tế gồm giao diện React/TypeScript/WebGL2 (`src/`) và lõi xử lý cục bộ Python/FastAPI (`backend/`).
- Tài liệu đặc tả khoa học màu chuẩn hóa tại `backend/core/color_specs.md`.
- Bộ kiểm thử tự động tại `backend/tests/` (xác minh độ khớp màu GPU/CPU, chuyển đổi ICC LittleCMS, mặt nạ cục bộ, zoom độ phân giải cao, quy tắc không màu tím giao diện và kiến trúc mô-đun).
- **Không tự tạo bằng chứng giả:** Chưa có bộ lời chứng thực khách hàng, báo giá, hay bảng so sánh công khai với phần mềm thương mại khác — tuyệt đối không tự bịa khi thiết kế bề mặt giới thiệu sau này.

## Product Principles

1. **Dễ hiểu cho người mới, đủ sâu cho nhu cầu chuyên nghiệp:** Áp dụng mở dần tính năng (progressive disclosure) — mặc định gọn gàng bằng tiếng Việt dễ hiểu, các thông số chuyên sâu và chẩn đoán kỹ thuật được thu gọn có chủ đích.
2. **Trung thực tuyệt đối với ảnh gốc và kết quả AI:** Không ghi đè tệp gốc, không làm biến dạng đường nét khuôn mặt ngoài ý muốn, giữ nguyên không khí ánh sáng tự nhiên và chỉ báo cáo đúng mô hình/thiết bị xử lý thực tế.
3. **Nhất quán giữa xem trước và ảnh xuất:** Mọi thao tác màu, bộ lọc, 3D LUT và mặt nạ cục bộ đều dùng chung đặc tả toán học giữa màn hình xem trước và tệp xuất độ phân giải gốc.
4. **Mượt mà và riêng tư trên mọi thiết bị Windows:** Chạy 100% cục bộ, tự động thích ứng bộ nhớ/luồng xử lý/độ phân giải theo phần cứng thực tế để máy cấu hình phổ thông vẫn thao tác trơn tru.

## Accessibility & Inclusion

- Tôn trọng thiết lập giảm chuyển động (`prefers-reduced-motion` / tùy chọn Reduced Motion) để tránh gây mỏi mắt và không cản trở việc đánh giá màu sắc chính xác.
- Cung cấp chú thích giải thích rõ ràng khi di chuột (tooltip) cho các công cụ chỉnh sửa và nút chỉ có biểu tượng, kết hợp hỗ trợ bàn phím cho các thao tác chính (phím tắt, đóng hộp thoại bằng `Esc`, xác nhận trước thao tác hàng loạt).

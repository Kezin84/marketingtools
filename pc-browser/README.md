# Trạm Trình Duyệt Ảo PC — SUPER SONAI

Chạy riêng trên máy tính Windows khi bật máy, **không đụng tới worker trên điện thoại**.
Mỗi hồ sơ nick là 1 thư mục trình duyệt **Camoufox** tách biệt, khóa cố định 1 dấu vân tay thiết bị Windows riêng và gắn được proxy riêng.

## Cách bật nhanh
1. Bấm đúp file `bat-trinh-duyet-ao.bat` trong thư mục `C:\marketingtool\pc-browser\`.
   *(Lần đầu nếu chưa tải lõi trình duyệt, chạy `yarn setup` hoặc bấm nút **Tải lõi Camoufox** ngay trên web.)*
2. Cửa sổ đen sẽ hiện **Địa chỉ kết nối** (`http://127.0.0.1:3849`) và **Mã kết nối**.
3. Mở web **SUPER SONAI** → mục **Dùng chung** → **Trình duyệt ảo (PC)** → dán **Mã kết nối** 1 lần là dùng được ngay.

## Lưu ý bảo mật
- Toàn bộ hồ sơ đăng nhập nằm trong `pc-browser/profiles/` và cấu hình nằm trong `pc-browser/data/` — cả hai thư mục đều đã chặn trong `.gitignore`, không bao giờ bị đẩy lên GitHub.
- Để tắt trạm trình duyệt, chỉ cần đóng cửa sổ đen (hoặc bấm `Ctrl+C`); mọi phiên đang mở sẽ tự lưu gọn trước khi tắt.

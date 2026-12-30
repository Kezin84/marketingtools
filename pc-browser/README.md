# Trạm Trình Duyệt Ảo PC — SUPER SONAI

Chạy riêng trên máy tính Windows khi bật máy, **không đụng tới worker trên điện thoại**.
Mỗi hồ sơ là 1 máy ảo trình duyệt **Camoufox** độc lập (dấu vân tay cố định, tùy chỉnh OS/GPU/màn hình/CPU/ngôn ngữ/múi giờ, Kho Proxy dùng chung).

## Các file bấm nhanh trong thư mục này
- `cai-tu-chay-ngam.bat`: **Khuyên dùng** — bấm 1 lần để Trạm PC **tự chạy ngầm mỗi khi mở Windows** (không hiện cửa sổ đen) và khởi động luôn ngay lúc đó.
- `tat-tu-chay-ngam.bat`: Tắt hẳn Trạm PC đang chạy ngầm và gỡ khỏi khởi động Windows.
- `xem-ma-ket-noi.bat`: Xem trạng thái, địa chỉ máy tính / địa chỉ Tailscale cho điện thoại, và tự copy **Mã kết nối** vào Clipboard.
- `bat-tailscale-dien-thoai.bat`: Bật đường dẫn HTTPS riêng qua Tailscale (`https://<ten-may>.ts.net:8443`) để cầm điện thoại điều khiển Trạm PC từ xa.
- `bat-trinh-duyet-ao.bat`: Bật thủ công có cửa sổ đen để xem nhật ký trực tiếp nếu cần.

## Kết nối với web SUPER SONAI
1. Mở web **SUPER SONAI** → nhóm **Dùng chung** → **Trình duyệt ảo (PC)**.
2. **Trên máy tính:** Dùng địa chỉ `http://127.0.0.1:3849` + dán **Mã kết nối**.
3. **Trên điện thoại (qua Tailscale):** Bật Tailscale trên điện thoại, nhập địa chỉ `https://<ten-may>.ts.net:8443` + dán **Mã kết nối** 1 lần.

## Lưu ý bảo mật
- Toàn bộ hồ sơ (`pc-browser/profiles/`) và cấu hình/mã kết nối (`pc-browser/data/`) đều bị chặn trong `.gitignore`, không bao giờ đẩy lên GitHub.

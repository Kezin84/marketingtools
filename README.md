# SUPER SONAI — Quản lý 11 Tài khoản Telegram (Vue 3 + Firebase + Node.js MTProto Worker)

Hệ thống quản trị tập trung cho nhiều tài khoản Telegram cá nhân (**MTProto / Userbot**) với kiến trúc lai tối ưu cho **Cloudflare Pages + Firebase + Node.js Worker**:

- **Đăng bài chuẩn Telegram (Layer 237 / Teleproto)**: Bold, Italic, Underline, Strikethrough, Spoiler (`<tg-spoiler>`), Blockquote & Expandable Quote, Code/Pre, Inline Link, Album tối đa 10 ảnh/video, hỗ trợ Forum Topic, Live Preview sáng/tối.
- **Lên lịch 2 chế độ**:
  1. **Telegram Native Schedule**: Đẩy lịch hẹn trực tiếp lên server Telegram (tắt máy tính / tắt Worker bài vẫn tự lên đúng giờ; đồng bộ 2 chiều để xem, gửi ngay, hoặc xoá lịch).
  2. **Lịch lặp định kỳ & Đa nhóm**: Lặp hàng ngày, hàng tuần theo thứ, định kỳ X phút, hoặc hẹn 1 lần đa nhóm có giãn cách tự nhiên, tự xử lý `SlowMode` / `FloodWait` và lưu log chi tiết.
- **Hộp thư tập trung (Unified Inbox) & Thông báo**: Gom tin nhắn riêng (DM), người Reply/Tag bài mình trong nhóm, từ khoá bắt khách và các nhóm quan trọng của cả 11 acc về 1 màn hình; hỗ trợ Quote Reply, dán ảnh `Ctrl+V`, mẫu trả lời nhanh (`/menu`, `/stk`, `/ship`), âm thanh chuông, Web Push (FCM) và tuỳ chọn chuyển tiếp về Telegram cá nhân qua Bot phụ.

---

## Cấu trúc thư mục

```text
C:\marketingtool\
├── firebase/
│   ├── firestore.rules           # Quy tắc bảo mật Firestore
│   └── firestore.indexes.json    # Composite indexes cho Inbox & Scheduler
├── web/                          # Vue 3 + TypeScript + Tailwind CSS (host Cloudflare Pages)
└── worker/                       # Node.js + Teleproto (MTProto) + Firebase Admin SDK + Media Proxy
    └── data/                     # (gitignored) Vault AES-256-GCM chứa session & api_hash
```

---

## Bước 1: Thiết lập trên Firebase Console (`marketingtool-9b258`)

Mở [Firebase Console](https://console.firebase.google.com/) → chọn project **`marketingtool-9b258`** và bật 3 mục sau:

1. **Authentication**:
   - Vào **Build → Authentication → Get Started**.
   - Bật **Email/Password** (và tuỳ chọn **Google**).
   - Sau khi deploy lên Cloudflare Pages, thêm domain của bạn (VD: `telehub.pages.dev` hoặc `tool.yourdomain.com`) vào **Settings → Authorized domains**.
2. **Cloud Firestore**:
   - Vào **Build → Firestore Database → Create database** (chọn region **`asia-southeast1` Singapore**).
   - Vào tab **Rules** → copy toàn bộ nội dung file `firebase/firestore.rules` dán vào và bấm **Publish**.
3. **Tải Service Account Key cho Node.js Worker**:
   - Vào biểu tượng bánh răng ⚙️ → **Project settings → Service accounts**.
   - Bấm **Generate new private key** → tải file JSON về.
   - Đổi tên file thành **`serviceAccountKey.json`** và đặt vào **`C:\marketingtool\worker\serviceAccountKey.json`**.
4. *(Tuỳ chọn — để nhận Push Notification cả khi đóng trình duyệt)*:
   - Vào **Project settings → Cloud Messaging → Web Push certificates → Generate key pair**.
   - Copy Key dán vào `VITE_FIREBASE_VAPID_KEY` trong `web/.env.local` (và biến môi trường trên Cloudflare Pages).

---

## Bước 2: Chạy Local trên máy Windows

11 tài khoản của bạn đã được mã hoá AES-256-GCM sẵn vào `worker/data/vault.enc` (và cấu hình Web Firebase đã điền sẵn trong `web/.env.local`).

Chạy **1 lệnh duy nhất** tại thư mục gốc để bật cả **Node.js Worker (cổng 3847)** lẫn **Web Vue 3 (cổng 5173)**:

```powershell
cd C:\marketingtool
yarn dev
```

*(Hoặc chạy riêng từng phần trong 2 cửa sổ PowerShell nếu muốn:)*

- **Terminal 1 — Chạy Node.js Worker (giữ kết nối 11 acc Telegram + Media Server cổng 3847):**
  ```powershell
  cd C:\marketingtool\worker
  yarn dev
  ```
- **Terminal 2 — Chạy Web Vue 3 (cổng 5173):**
  ```powershell
  cd C:\marketingtool\web
  yarn dev
  ```

Mở trình duyệt tại **http://localhost:5173**:
1. Bấm *"Lần đầu cài đặt? Tạo tài khoản Email/Password"* để tạo nick Admin quản trị.
2. Vào mục **Tài khoản** → đăng nhập OTP tuần tự từng acc (nếu acc đầu số `+1` / `+63` cần Proxy riêng, bấm biểu tượng quả cầu 🌐 gắn Proxy trước khi bấm *Đăng nhập OTP*).
3. Đăng nhập xong bấm **Đồng bộ nhóm** để nạp toàn bộ nhóm, kênh và Forum Topic của từng acc.
4. *(Nên làm sau khi chắc chắn đã nạp đủ 11 acc)*: Xoá file `worker/data/accounts.seed.json` vì toàn bộ đã được mã hoá trong `worker/data/vault.enc`.

---

## Bước 3: Deploy Web lên Cloudflare Pages & nối Worker qua Cloudflare Tunnel

### 1. Deploy giao diện Vue (`web/`) lên Cloudflare Pages
- Push repo lên GitHub (file `.gitignore` đã chặn toàn bộ `.env*`, `serviceAccountKey.json` và `worker/data/`).
- Vào **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**:
  - **Root directory**: `web`
  - **Build command**: `yarn build`
  - **Build output directory**: `dist`
- Thêm các biến môi trường `VITE_FIREBASE_*` (giống trong `web/.env.example`) + `VITE_WORKER_URL` (trỏ về URL Cloudflare Tunnel bên dưới).
- SPA routing đã được cấu hình sẵn bằng `"not_found_handling": "single-page-application"` trong `wrangler.jsonc` (Cloudflare Pages cũng tự động fallback SPA khi không có `404.html`).

### 2. Mở đường hầm HTTPS miễn phí cho Worker (Cloudflare Tunnel)
Để web trên Cloudflare Pages có thể tải ảnh/video trực tiếp từ Worker chạy trên máy Windows hoặc VPS mà **không cần mở port / không lộ IP**:

```powershell
# Cài cloudflared (hoặc tải từ developers.cloudflare.com)
cloudflared tunnel --url http://localhost:3847
```
*(Hoặc tạo Named Tunnel cố định trỏ domain `https://worker.yourdomain.com` → `http://localhost:3847` trong Cloudflare Zero Trust → Networks → Tunnels).*

Sau đó vào trang **Cài đặt** trên Web Vue → nhập URL Tunnel vào mục **Worker Media Server** → bấm **Kiểm tra kết nối**.

---

## Bảo mật khuyến nghị
- Trong `firebase/firestore.rules`, sau khi tạo xong nick Admin đầu tiên, nên siết dòng `isSignedIn()` thành:
  ```js
  return request.auth != null && request.auth.token.email == 'email-cua-ban@gmail.com';
  ```
- Điền thêm `ALLOWED_ADMIN_EMAIL=email-cua-ban@gmail.com` vào `worker/.env`.
- Trên Cloudflare Pages, bạn có thể bật thêm **Cloudflare Access (Zero Trust)** miễn phí để chặn người ngoài ngay từ tầng edge.

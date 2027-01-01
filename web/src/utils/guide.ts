/**
 * Nội dung trang Hướng dẫn. Tệp này nằm trong web nên ai có địa chỉ web cũng tải được:
 * KHÔNG ghi IP, email, mật khẩu, khoá hay mã đường hầm thật vào đây, chỉ dùng các chỗ {điền} bên dưới.
 *
 * Chữ dùng được **đậm**, `lệnh` và [chữ](đường dẫn).
 * {ip} {user} {email} {web} {ban} được thay bằng giá trị của người đang xem.
 */
export type GuideBlock =
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: string[]; ordered?: boolean }
  /** where: gõ lệnh ở đâu */
  | { kind: 'code'; where: string; code: string; note?: string }
  | { kind: 'warn'; text: string }
  | { kind: 'title'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] };

export interface GuideStep {
  id: string;
  title: string;
  /** Làm xong bước này thì được gì */
  goal: string;
  blocks: GuideBlock[];
}

/** Bản gói điện thoại mới nhất lúc viết */
export const GUIDE_PACKAGE = '100';

const text = (t: string): GuideBlock => ({ kind: 'text', text: t });
const title = (t: string): GuideBlock => ({ kind: 'title', text: t });
const warn = (t: string): GuideBlock => ({ kind: 'warn', text: t });
const steps = (...items: string[]): GuideBlock => ({ kind: 'list', items, ordered: true });
const list = (...items: string[]): GuideBlock => ({ kind: 'list', items });
const code = (where: string, c: string, note?: string): GuideBlock => ({
  kind: 'code',
  where,
  code: c,
  note,
});

const PC = 'Máy tính, PowerShell';
const PHONE = 'Điện thoại, Termux';

/** Các bước cài, làm lần lượt từ trên xuống */
export const SETUP_STEPS: GuideStep[] = [
  {
    id: 'chuan-bi',
    title: 'Chuẩn bị',
    goal: 'Có đủ máy, tài khoản và tệp trước khi bắt đầu.',
    blocks: [
      list(
        '**Một điện thoại Android để riêng**, luôn cắm sạc và có Wi-Fi. Máy này giữ các nick và gửi, nhận tin. Đừng dùng máy cá nhân hay tắt.',
        '**Một máy tính Windows** đã cài [Node.js](https://nodejs.org/), chỉ cần lúc cài và lúc cập nhật.',
        'Tài khoản **Google** (cho Firebase), **GitHub** và **Cloudflare**.',
        'Thư mục code `C:\\marketingtool` trên máy tính, và code đó đã nằm trên GitHub của bạn, để chế độ riêng tư.',
        'Gói cài đầy đủ `telehub-full-v{ban}.tar.gz` trong thư mục Downloads.'
      ),
      text(
        'Đang có điện thoại chạy sẵn và chỉ muốn đổi sang máy mới thì bỏ qua bước 2 và 3, làm bước 4 rồi xem phần **Chuyển từ điện thoại cũ** ở bước 5.'
      ),
    ],
  },
  {
    id: 'firebase',
    title: 'Tạo Firebase',
    goal: 'Có chỗ đăng nhập, chỗ lưu cài đặt, bản dự phòng tin Telegram và đường gửi thông báo về máy bạn.',
    blocks: [
      steps(
        'Mở [Firebase Console](https://console.firebase.google.com/), tạo một dự án.',
        'Vào **Authentication**, bấm **Get started**, bật **Email/Password**. Muốn đăng nhập bằng Google thì bật thêm **Google**.',
        'Vào **Firestore Database**, bấm **Create database**, chọn vùng **asia-southeast1 (Singapore)**.',
        'Vẫn ở Firestore, mở tab **Rules**, dán toàn bộ nội dung tệp `firebase/firestore.rules` trong thư mục code. Tìm dòng `return request.auth != null;` và đổi thành dòng bên dưới, rồi bấm **Publish**.'
      ),
      code(
        'Firebase, tab Rules',
        "return request.auth != null && request.auth.token.email == '{email}';"
      ),
      warn(
        'Đừng bỏ qua bước đổi Rules. Để nguyên thì ai tạo được tài khoản cũng đọc được tin nhắn của khách.'
      ),
      title('Lấy ba thứ để dùng ở các bước sau'),
      list(
        '**Khoá cho điện thoại:** Project settings, tab **Service accounts**, bấm **Generate new private key**. Đổi tên tệp tải về thành `serviceAccountKey.json` và để vào `C:\\marketingtool\\worker`. Tệp này mở được toàn bộ dữ liệu, không gửi cho ai.',
        '**Khoá thông báo:** Project settings, tab **Cloud Messaging**, mục **Web Push certificates**, bấm **Generate key pair** rồi chép lại.',
        '**Thông số web:** Project settings, tab **General**, mục **Your apps**, thêm một app **Web** rồi chép phần `firebaseConfig`.'
      ),
      title('Tạo chỉ mục cho Firestore'),
      text(
        'Dự án mới phải làm một lần, thiếu thì mục Tin nhắn Telegram báo lỗi. Thay MA_DU_AN bằng Project ID.'
      ),
      code(
        PC,
        'cd C:\\marketingtool; npx firebase-tools login',
        'Trình duyệt mở ra thì đăng nhập đúng tài khoản Google của dự án.'
      ),
      code(PC, 'npx firebase-tools deploy --only firestore:indexes --project MA_DU_AN'),
    ],
  },
  {
    id: 'cloudflare',
    title: 'Đưa web lên Cloudflare',
    goal: 'Có địa chỉ web riêng, và đường nối từ web tới điện thoại.',
    blocks: [
      title('Tạo đường nối tới điện thoại'),
      steps(
        'Mở [Cloudflare](https://dash.cloudflare.com/), vào **Workers VPC**, tab **Tunnels**, bấm **Create**, đặt tên rồi lưu.',
        'Cloudflare hiện một lệnh cài có chuỗi rất dài bắt đầu bằng `eyJ`. Chép riêng chuỗi đó, bước 5 cần dùng. Đây là chìa khoá của đường nối, không gửi cho ai.',
        'Sang tab **VPC Services**, bấm **Create**: loại **HTTP**, chọn tunnel vừa tạo, host ghi `localhost`, chọn tự nhập cổng và ghi cổng HTTP `3847`.',
        'Chép **Service ID** vừa có, dán vào chỗ `service_id` trong cả hai tệp `wrangler.jsonc` và `web/wrangler.jsonc`, rồi đẩy code lên GitHub.'
      ),
      title('Nối web với GitHub'),
      steps(
        'Vào **Workers & Pages**, bấm **Create application**, chọn **GitHub** rồi chọn kho code của bạn.',
        'Tên ứng dụng phải là `marketingtools`, giống dòng `name` trong `wrangler.jsonc`. Các ô lệnh để như Cloudflare điền sẵn.',
        'Dự án Firebase mới thì thêm các biến bên dưới vào **Build variables and secrets**, lấy từ `firebaseConfig` ở bước 2. Thiếu thì web vẫn nối vào dự án cũ.',
        'Bấm **Save and Deploy**, chờ vài phút là có địa chỉ web.'
      ),
      code(
        'Cloudflare, Build variables and secrets',
        'VITE_FIREBASE_API_KEY\nVITE_FIREBASE_AUTH_DOMAIN\nVITE_FIREBASE_DATABASE_URL\nVITE_FIREBASE_PROJECT_ID\nVITE_FIREBASE_STORAGE_BUCKET\nVITE_FIREBASE_MESSAGING_SENDER_ID\nVITE_FIREBASE_APP_ID\nVITE_FIREBASE_MEASUREMENT_ID'
      ),
      text(
        'Có địa chỉ web rồi thì quay lại Firebase, vào **Authentication**, tab **Settings**, mục **Authorized domains**, thêm tên miền đó. Thiếu bước này thì đăng nhập bằng Google bị báo lỗi.'
      ),
    ],
  },
  {
    id: 'dien-thoai',
    title: 'Chuẩn bị điện thoại',
    goal: 'Máy tính vào được điện thoại, và điện thoại không tự tắt phần chạy ngầm.',
    blocks: [
      title('Cài ba app'),
      list(
        '[Termux](https://f-droid.org/packages/com.termux/): nơi phần mềm chạy.',
        '[Termux:Boot](https://f-droid.org/packages/com.termux.boot/): tự chạy lại khi điện thoại khởi động. Cài xong phải **mở app này một lần**.',
        '**Tailscale** trên CH Play: cho điện thoại một địa chỉ cố định, đổi Wi-Fi vẫn vào được.'
      ),
      warn(
        'Termux và Termux:Boot phải tải cùng một chỗ, ở đây là F-Droid. Tải lẫn lộn thì Termux:Boot không cài được.'
      ),
      title('Để điện thoại không tự tắt'),
      list(
        'Cài đặt, Ứng dụng, **Termux**, **Termux:Boot** và **Tailscale**: phần Pin chọn **Không hạn chế**, cho tự khởi chạy và chạy nền.',
        'Cài đặt, VPN, **Tailscale**: bật **VPN luôn bật**. Đừng bật "Chặn kết nối không có VPN".'
      ),
      title('Mở đường cho máy tính vào'),
      text('Chạy từng khung một, xong khung này mới dán khung sau.'),
      code(
        PHONE,
        'pkg update && pkg upgrade -y && pkg install -y nodejs-lts openssh cloudflared',
        'Máy hỏi gì thì bấm Enter để giữ như cũ.'
      ),
      code(
        PHONE,
        'passwd',
        'Đặt mật khẩu để máy tính vào được. Máy hỏi hai lần, gõ không hiện chữ là bình thường.'
      ),
      code(PHONE, 'sshd && whoami', 'Dòng in ra là tên người dùng, điền vào ô ở đầu trang.'),
      steps(
        'Mở Tailscale trên điện thoại, đăng nhập, bật kết nối. Chép địa chỉ dạng `100.x.x.x` và điền vào ô ở đầu trang.',
        'Cài Tailscale trên máy tính bằng lệnh bên dưới, đăng nhập **cùng tài khoản**.'
      ),
      code(PC, 'winget install --id Tailscale.Tailscale -e'),
      text('Thử vào điện thoại. Lần đầu máy hỏi thì gõ `yes`, rồi nhập mật khẩu vừa đặt.'),
      code(PC, 'ssh -p 8022 {user}@{ip} "echo VAO DUOC ROI"'),
    ],
  },
  {
    id: 'cai-phan-mem',
    title: 'Cài phần mềm lên điện thoại',
    goal: 'Điện thoại chạy phần mềm và nối được với web.',
    blocks: [
      title('Tạo tệp cấu hình'),
      text(
        'Trên máy tính, tạo tệp `C:\\marketingtool\\worker\\.env` với nội dung bên dưới. **VAULT_SECRET** lấy bằng lệnh ở khung kế tiếp.'
      ),
      code(
        'Nội dung tệp .env',
        'FIREBASE_SERVICE_ACCOUNT_PATH=./serviceAccountKey.json\nFIREBASE_PROJECT_ID=MA_DU_AN\nVAULT_SECRET=DAN_CHUOI_64_KY_TU\nMEDIA_SERVER_PORT=3847\nALLOWED_ADMIN_EMAIL={email}'
      ),
      code(PC, "node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""),
      warn(
        'Cất VAULT_SECRET ở chỗ an toàn và đừng đổi. Mất hoặc đổi chuỗi này thì mọi nick phải đăng nhập lại từ đầu.'
      ),
      title('Chép sang và cài'),
      code(
        PC,
        'scp -P 8022 "$HOME\\Downloads\\telehub-full-v{ban}.tar.gz" C:\\marketingtool\\worker\\.env C:\\marketingtool\\worker\\serviceAccountKey.json {user}@{ip}:',
        'Chờ cả ba tệp chạy đủ 100% rồi mới sang lệnh sau.'
      ),
      code(
        PC,
        "ssh -p 8022 {user}@{ip} 'tar xzf telehub-full-v{ban}.tar.gz && sh telehub/setup.sh && telehub start && sleep 20 && telehub status'",
        'Thấy "Worker: DANG CHAY" là được.'
      ),
      title('Bật đường nối tới web'),
      text(
        'Thay MA_TUNNEL bằng chuỗi `eyJ` đã chép ở bước 3, không còn giữ thì mở lại tunnel đó trên Cloudflare để lấy. Làm một lần, sau này điện thoại tự bật lại.'
      ),
      code(
        PHONE,
        "printf '#!/data/data/com.termux/files/usr/bin/sh\\ntermux-wake-lock\\nwhile :; do cloudflared tunnel run --token MA_TUNNEL; sleep 10; done\\n' > ~/.termux/boot/tunnel.sh\nchmod 700 ~/.termux/boot/tunnel.sh\nnohup sh ~/.termux/boot/tunnel.sh > ~/tunnel.log 2>&1 &"
      ),
      text(
        'Máy đang chạy sẵn thì gõ `pgrep -l cloudflared` trước. Hiện ra một dòng nghĩa là đường nối đã bật, đừng bật thêm.'
      ),
      title('Chuyển từ điện thoại cũ'),
      text(
        'Làm bước 4 trên điện thoại mới, rồi lấy dữ liệu từ máy cũ. Nick vẫn còn đăng nhập, không phải làm lại. Thay IP_MAY_CU và TEN_MAY_CU bằng thông tin của máy cũ.'
      ),
      code(
        PC,
        "ssh -p 8022 TEN_MAY_CU@IP_MAY_CU 'telehub stop && tar czf telehub-data.tar.gz --exclude=data/cache -C telehub .env serviceAccountKey.json data'"
      ),
      code(PC, 'scp -P 8022 TEN_MAY_CU@IP_MAY_CU:telehub-data.tar.gz "$HOME\\Downloads"'),
      code(
        PC,
        'scp -P 8022 "$HOME\\Downloads\\telehub-data.tar.gz" "$HOME\\Downloads\\telehub-full-v{ban}.tar.gz" {user}@{ip}:',
        'Sau đó chạy tiếp lệnh cài và lệnh bật đường nối ở trên.'
      ),
      warn(
        'Không bao giờ chạy hai máy cùng lúc, kể cả chạy trên máy tính. Cùng một nick mở ở hai nơi có thể bị Telegram đăng xuất. Tắt hẳn Termux trên máy cũ trước.'
      ),
    ],
  },
  {
    id: 'mo-web',
    title: 'Mở web lần đầu',
    goal: 'Vào được web, thấy điện thoại đang chạy và nhận được thông báo.',
    blocks: [
      steps(
        'Mở địa chỉ web, bấm **Lần đầu cài đặt? Tạo tài khoản**. Dùng đúng email đã ghi ở Rules và ở `ALLOWED_ADMIN_EMAIL`.',
        'Vào Firebase, **Authentication**, tab **Settings**, mục **User actions**, bỏ tick **Enable create (sign-up)** để người khác không tự tạo tài khoản được.',
        'Vào [Cài đặt](/settings), mở mục **Kết nối điện thoại, máy tính**, thấy đang chạy là web đã nối được điện thoại.',
        'Vẫn ở Cài đặt, mở mục **Thông báo trên máy này**, dán khoá thông báo đã chép ở bước 2 rồi bấm **Lưu**. Sau đó bấm **Bật** và **Gửi thử**.'
      ),
      text(
        'Trên iPhone phải mở web bằng Safari, bấm Chia sẻ, chọn **Thêm vào MH chính**, rồi mở app từ màn hình chính mới bật được thông báo.'
      ),
    ],
  },
  {
    id: 'them-nick',
    title: 'Thêm nick và Trang',
    goal: 'Tin nhắn của các nick chạy về web.',
    blocks: [
      {
        kind: 'table',
        head: ['Nền tảng', 'Cách thêm', 'Mở trang'],
        rows: [
          [
            '**Telegram**',
            'Lấy api_id và api_hash ở [my.telegram.org](https://my.telegram.org/). Bấm Thêm nick Telegram, điền số điện thoại, rồi bấm Đăng nhập và điền mã Telegram gửi về.',
            '[Nick Telegram](/accounts)',
          ],
          [
            '**Trang Facebook**',
            'Tạo app ở [developers.facebook.com](https://developers.facebook.com/), dán App ID và App Secret, rồi đăng nhập và tick Trang cần dùng. Hoặc bấm **Lấy Trang** trực tiếp từ nick cá nhân đã dán cookie (không cần API cho đăng tường, bình luận, đi nhóm, bình luận dạo, up bài).',
            '[Trang & kết nối](/facebook/pages)',
          ],
          [
            '**Nick Facebook**',
            'Quét mã QR bằng điện thoại đang vào sẵn nick. Không được thì dán cookie.',
            '[Nick cá nhân](/facebook/personal)',
          ],
          ['**Zalo**', 'Quét mã QR bằng app Zalo.', '[Nick Zalo](/zalo)'],
          [
            '**Instagram, Threads**',
            'Dán cookie lấy bằng tiện ích Cookie-Editor, trang có hướng dẫn từng bước.',
            '[Instagram](/instagram), [Threads](/threads)',
          ],
          [
            '**WhatsApp**',
            'Trong app WhatsApp vào Thiết bị đã liên kết, quét mã QR.',
            '[Nick WhatsApp](/whatsapp)',
          ],
        ],
      },
      title('Riêng app Facebook'),
      list(
        'Địa chỉ quay lại sau khi đăng nhập là `{web}/facebook/pages`. Thêm vào ô **URI chuyển hướng OAuth hợp lệ** của app.',
        'App để ở chế độ thử nghiệm thì bài đăng lên Trang chỉ mình bạn thấy. Phải chuyển app sang **Live** khách mới thấy.',
        'Muốn Trang bình luận bài ngoài Trang, gửi video hay nhãn dán thì cần thêm một nick cá nhân đang quản lý Trang đó.'
      ),
      warn(
        'Trừ Trang Facebook, các cách đăng nhập trên đều không chính thức và có thể làm nick bị khoá. Thử bằng nick phụ trước. Từ 2 nick trở lên thì nên gắn Proxy riêng cho từng nick, riêng Zalo chưa gắn được.'
      ),
    ],
  },
  {
    id: 'ai',
    title: 'Bật AI và trả lời tự động',
    goal: 'Khách nhắn là có người trả lời, kể cả lúc bạn không ở máy.',
    blocks: [
      steps(
        'Vào [Cài đặt AI](/ai-settings), bấm **Thêm model**, dán lệnh curl của bên cung cấp. App tự lấy địa chỉ, khoá và tên model. Ghi số token được miễn phí để app tự dừng trước khi hết.',
        'Vào [Trả lời tự động, tab AI](/ai-reply), ghi **Thông tin shop**: hàng bán, giá, phí giao, giờ làm. AI chỉ trả lời theo phần này.',
        'Bật AI cho từng nick. Mới dùng thì chọn **Chờ duyệt** để bạn xem trước khi gửi, thấy ổn hãy chuyển sang **Tự gửi**.',
        'Sang tab [Theo mẫu](/auto-reply) để đặt lời chào khách mới và menu chọn nhanh. Phần này không tốn token.',
        'Muốn đổi riêng một khách thì mở cuộc trò chuyện, bấm nút cạnh tên khách: chọn **Theo mẫu**, **AI**, **Cả hai** hoặc **Tôi**, tắt từng phần, hay cho máy tạm nghỉ.'
      ),
      text(
        'Facebook, Zalo, Instagram, Threads và WhatsApp có trang riêng, chọn nền tảng ở sáu ô đầu cột nick (điện thoại thì bấm nút Nick ở thanh dưới).'
      ),
    ],
  },
];

/** Tra cứu sau khi đã cài xong */
export const DAILY_STEPS: GuideStep[] = [
  {
    id: 'viec-hang-ngay',
    title: 'Muốn làm gì thì vào đâu',
    goal: 'Các việc hay dùng và trang tương ứng.',
    blocks: [
      {
        kind: 'table',
        head: ['Việc', 'Telegram', 'Facebook', 'Zalo'],
        rows: [
          [
            '**Trả lời khách**',
            '[Tin nhắn](/inbox)',
            '[Tin nhắn](/facebook), [Bình luận](/facebook/comments)',
            '[Tin nhắn](/zalo/chat)',
          ],
          [
            '**Đăng bài**',
            '[Đăng bài](/composer)',
            '[Đăng bài](/facebook/posts)',
            '[Đăng bài](/zalo/posts)',
          ],
          [
            '**Đưa bài vào nhóm**',
            '[Đăng bài](/composer)',
            '[Đăng bài](/facebook/posts), chọn Vào nhóm',
            '[Đăng bài](/zalo/posts)',
          ],
          ['**Làm bài cũ nổi lên**', '', '[Up bài](/facebook/bump)', ''],
          [
            '**Bình luận dạo và thả cảm xúc**',
            '',
            '[Bình luận dạo](/facebook/roam) (Dán link, Chọn nhóm, chọn câu riêng từng nick)',
            '',
          ],
          ['**Đăng story**', '[Đăng Story](/stories)', '[Đăng Story](/facebook/stories)', ''],
          [
            '**Nhắn lời chào cho nhiều người**',
            '[Nhắn hàng loạt](/outreach)',
            '[Nhắn hàng loạt](/facebook/outreach)',
            '[Nhắn hàng loạt](/zalo/outreach)',
          ],
          [
            '**Tìm khách**',
            '[Tìm khách trong nhóm](/monitor)',
            '[Tìm người, kết bạn](/facebook/people) (quét người từ bài viết hoặc nhóm rồi mời kết bạn)',
            '[Quét nhóm](/zalo/groups), [Kết bạn](/zalo/friends)',
          ],
          [
            '**Trả lời tự động**',
            '[Trả lời tự động](/auto-reply)',
            '[Trả lời tự động](/facebook/auto-reply)',
            '[Trả lời tự động](/zalo/auto-reply)',
          ],
          [
            '**Chăm khách cũ**',
            '[Khách hàng](/customers)',
            '[Khách hàng](/facebook/customers)',
            '[Khách hàng](/zalo/customers)',
          ],
          [
            '**Theo dõi đơn**',
            '[Đơn hàng](/orders)',
            '[Đơn hàng](/facebook/orders)',
            '[Đơn hàng](/zalo/orders)',
          ],
          [
            '**Ghi việc cần làm**',
            '[Việc cần làm](/todos)',
            '[Việc cần làm](/facebook/todos)',
            '[Việc cần làm](/zalo/todos)',
          ],
        ],
      },
      text(
        'Ở hầu hết ô soạn chữ, bôi đen một đoạn rồi bấm nút **Spin AI** hiện cạnh đó để AI viết thêm vài cách nói khác.'
      ),
      text(
        'Gửi **icon, nhãn dán, GIF** ở mọi khung chat: bấm nút mặt cười cạnh ô nhắn tin (Threads chỉ có icon). Telegram, Zalo và WhatsApp có dấu cộng để thêm bộ nhãn dán mới. Muốn giữ nhãn dán hay GIF khách gửi thì bấm chuột phải vào nó, trên điện thoại bấm nút ba chấm.'
      ),
      text(
        'Trong khung chat, bấm hình chiếc nhãn ở góc trên để mở **Hồ sơ khách**: chọn khách đang ở bước nào, lưu số điện thoại, địa chỉ, hẹn giờ nhắn lại và tạo đơn. Riêng Telegram trên điện thoại thì bấm nút ba chấm rồi chọn **Hồ sơ khách**. Mọi khách đã lưu nằm chung ở trang [Khách hàng](/customers), kéo thẻ sang cột khác là đổi bước, bấm vào thẻ là xem và sửa hồ sơ ngay tại đó.'
      ),
      text(
        'Trong hồ sơ khách, bạn tự gõ tên, username, ngày sinh, số điện thoại, địa chỉ, hoặc bấm **Lấy từ tài khoản** để điền các ô còn trống. Ô bạn đã ghi thì giữ nguyên. Telegram và Zalo chỉ cho xem ngày sinh, số điện thoại khi khách để công khai. WhatsApp cho biết tên và thường có số điện thoại. Instagram, Threads cho biết tên và username. Facebook chỉ cho biết tên và UID.'
      ),
      text(
        'Muốn sắp lịch giao hàng thì vào [Đơn hàng](/orders), bấm hình **quyển lịch** ở góc trên. Lịch xem được theo **Tháng**, **Tuần** hoặc **Ngày**. Tuần và Ngày chia theo giờ: kéo đơn vào ô giờ muốn giao, trên điện thoại thì giữ tay vào đơn rồi kéo. Thả vào tên ngày thì đổi ngày, giữ nguyên giờ. Bấm vào ô trống để chọn đơn, bấm vào đơn để đổi giờ lẻ. Đơn màu đỏ là đã quá giờ mà chưa giao. Trước giờ giao 30 phút, điện thoại sẽ báo.'
      ),
      text(
        'Trang [Việc cần làm](/todos) gom ba loại, mỗi loại một nhãn màu: **Việc** tự ghi, **Hẹn nhắc khách** và **Đơn giao** đã xếp giờ. Kéo thẻ qua ba cột Cần làm, Đang làm, Xong, trên điện thoại thì bấm vào thẻ rồi chọn cột. Mỗi việc để chung hoặc gắn với một nick, có các bước nhỏ, hẹn giờ, lặp hằng ngày hoặc hằng tuần, tới giờ điện thoại sẽ báo. Trong khung chat, mở menu của một tin nhắn rồi chọn **Thêm vào Việc cần làm** để ghi nhanh. Việc xong hiện trong 7 ngày.'
      ),
      text(
        'Bấm **cái chuông** ở góc trên để xem một lượt tin mới của mọi nền tảng và việc phải xong hôm nay. Bấm mục **Đơn hàng** để chỉ xem các đơn phải giao. Bấm ô tròn là xong việc, bấm vào việc để xem chi tiết. Số đỏ trên chuông chỉ đếm tin nhắn, **chấm vàng** nghĩa là có việc quá hạn.'
      ),
      text(
        'Muốn **đổi tên cuộc trò chuyện** thì bấm hình **cây bút** cạnh tên ở đầu khung chat. Đổi luôn trên app gốc được với khách Telegram, bạn bè Zalo (chỉ nick đó thấy) và nhóm Telegram, Zalo, Facebook, Instagram, WhatsApp (cả nhóm đều thấy, có nhóm chỉ quản trị viên mới đổi được). Chỗ khác thì tên mới chỉ hiện trên SUPER SONAI. Bấm **Về tên gốc** để bỏ.'
      ),
      text(
        'Trong nhóm, bấm hình **hai người** ở góc trên để xem **thành viên**: tìm theo tên, tag hoặc nhắn riêng từng người.'
      ),
      text(
        'Trong nhóm, gõ **@** rồi chọn tên để **tag thành viên**. Có ở Telegram, Facebook cá nhân, Zalo, Instagram và WhatsApp, chưa có ở Threads.'
      ),
    ],
  },
  {
    id: 'chia-man-hinh',
    title: 'Chat nhiều khách cùng lúc',
    goal: 'Mở tới 16 khách của mọi nền tảng trên một màn hình.',
    blocks: [
      text(
        'Vào [Chia màn hình](/split) ở nhóm **Dùng chung**. Chọn số ô ở góc trên bên phải, bấm chọn một ô rồi bấm khách ở cột trái. Kéo khách thả vào ô cũng được.'
      ),
      list(
        '**Ô có viền màu** là ô đang chọn. Chỉ ô này tính là đã xem, ô khác có tin mới thì hiện số đỏ.',
        '**Chờ trả lời** ở cột trái xếp khách chờ lâu nhất lên đầu, tính tin riêng trong 3 ngày qua. Khách không cần trả lời thì bấm dấu tích để bỏ ra.',
        '**Khách chờ** (hình người màu vàng) trong ô: bấm là khách chờ lâu nhất hiện ngay ở ô đó. Trả lời xong bấm tiếp để qua khách sau.',
        '**Nút ba chấm** trong ô: gọi điện, hồ sơ khách, hẹn nhắc.',
        '**Dấu cộng** ở góc trên bên trái: thêm màn khác, ví dụ một màn khách sỉ, một màn khách lẻ. Bấm đúp vào tên màn để đổi tên.',
        '**Kéo vạch giữa hai cột** để đổi độ rộng, bấm đúp để chia đều.'
      ),
      text(
        'Trên điện thoại mỗi lúc xem một khách, các khách đang mở nằm thành hàng ảnh tròn ở trên, bấm vào để chuyển qua lại.'
      ),
      text('Cách xếp ô được nhớ riêng trên từng máy, đóng web mở lại vẫn còn.'),
    ],
  },
  {
    id: 'kho-noi-dung',
    title: 'Soạn sẵn nội dung để gửi nhanh',
    goal: 'Số tài khoản, bảng giá, ảnh hàng chỉ soạn một lần, lúc chat bấm là có.',
    blocks: [
      text(
        'Trong khung chat của nền tảng nào cũng vậy, bấm hình **thư mục** ở góc trên để mở **Kho nội dung** bên phải (điện thoại thì nút này nằm trong ô nhắn tin). Bấm một mục là chữ và ảnh vào ô nhắn, xem lại rồi mới gửi.'
      ),
      list(
        '**Mỗi nick có kho riêng**, thêm một phần **Chung** nick nào cũng thấy.',
        '**Xem kho nick khác**: bấm vào tên nick ở đầu cột rồi chọn. Khi lấy nội dung của nick khác, trên ô nhắn có dòng vàng để nhắc.',
        '**Gửi nhiều ảnh**: bấm lần lượt từng ảnh, số trên ảnh là thứ tự gửi. Bấm lại để bỏ.',
        '**Gõ tắt**: đặt chữ gõ tắt cho mục, ví dụ stk. Lúc chat gõ **/stk** rồi Enter.',
        '**Lưu từ tin nhắn**: bấm chuột phải vào tin (điện thoại bấm nút ba chấm), chọn **Lưu vào kho**.',
        '**Sửa, xoá, chép sang nick khác**: bấm nút ba chấm cạnh mục đó.'
      ),
      text(
        'Muốn xem hết kho của mọi nick thì vào [Cài đặt, Kho nội dung](/settings?muc=quick). Threads chỉ gửi được chữ nên ảnh và ghi âm trong kho bị mờ.'
      ),
    ],
  },
  {
    id: 'nhan-hang-loat',
    title: 'Nhắn cho nhiều khách một lượt',
    goal: 'Soạn một lần, máy tự gửi lần lượt cho từng khách.',
    blocks: [
      text(
        'Vào mục **Nhắn hàng loạt** của từng nền tảng. Trang có ba phần làm từ trên xuống: gửi cho ai, nhắn gì, gửi thế nào.'
      ),
      list(
        '**Chọn khách**: lấy từ người đã nhắn, từ nhãn trong mục Khách hàng, từ nhóm hoặc dán danh sách. Mỗi nền tảng có các nguồn khác nhau.',
        '**Nhiều mẫu tin**: soạn vài mẫu, máy đổi mẫu qua từng khách để tin đỡ giống nhau.',
        '**Gửi thử**: gửi trước cho chính bạn để xem tin trông ra sao.',
        '**Hẹn giờ**: chọn ngày giờ, tới lúc đó điện thoại tự gửi, không cần mở web.',
        '**Khách trả lời**: lúc đang gửi và sau khi gửi xong, trang đếm có bao nhiêu khách đã nhắn lại.'
      ),
      text(
        'Trang Facebook chỉ nhắn được cho khách đã nhắn tới trong 24 giờ qua, đây là quy định của Facebook. Với nick cá nhân thì đừng nhắn quá nhiều người lạ một ngày để tránh bị khoá.'
      ),
    ],
  },
  {
    id: 'kich-ban',
    title: 'Cho máy tự làm việc trên trang web',
    goal: 'Ghép từng bước để máy tự mở trang, bấm, gõ, đọc giá, ghi bảng rồi báo cho bạn.',
    blocks: [
      text(
        'Vào [Trình duyệt ảo](/browser), mục **Kịch bản**. Máy tính phải đang bật vì việc chạy trên máy tính, điện thoại chỉ để xem và sửa.'
      ),
      title('Ghép kịch bản'),
      steps(
        'Bấm **Tạo kịch bản**, ghi địa chỉ trang ở bước đầu.',
        'Bấm **Thêm bước**, rồi bấm **Chỉ vào trang**. Trang web hiện ra, chạm vào nút, giá hay ô cần làm rồi chọn việc.',
        'Chưa hiểu bước nào thì xem **ảnh mẫu** của bước đó, có ghi chú trước và sau khi máy làm.',
        'Bấm **Chạy thử**, chọn **Chạy từng bước**. Máy làm một bước rồi dừng cho bạn xem, sai chỗ nào thì bấm **Chỉ lại**.',
        'Chọn hồ sơ và giờ chạy rồi bấm **Chạy**.'
      ),
      title('Ví dụ theo dõi giá đối thủ'),
      steps(
        'Vào mục **Bảng dữ liệu**, tạo bảng có cột Sản phẩm, Link và Giá mới, hoặc đưa tệp Excel vào.',
        'Trong kịch bản thêm **Lấy từng dòng** của bảng đó. Bên trong là: mở Link, đọc giá, **So với lần trước**.',
        'Trong nhánh **Đúng thì**, thêm **Báo qua Telegram** và **Ghi vào bảng**.',
        'Đặt giờ chạy lặp lại là xong.'
      ),
      title('Nên biết'),
      list(
        '**Nhật ký** ghi lại từng lượt chạy. Bước hỏng có ảnh chụp đúng lúc hỏng, bấm **Sửa bước này** để tới thẳng chỗ cần sửa.',
        '**Ô mật khẩu** (hình ổ khoá) cất mật khẩu trên máy tính, chỉ gõ được ở đúng trang đã ghi và cất rồi không xem lại được.',
        '**Sao chép và dán** trong kịch bản dùng bộ nhớ riêng, không đụng tới thứ bạn đang chép trên máy tính.',
        'Gặp mã xác minh thì máy đứng chờ 15 phút và báo qua Telegram. Bạn vào hồ sơ đó, bấm **Điều khiển**, nhập mã rồi bấm **Chạy tiếp**. Nút trả tiền máy cũng không tự bấm.'
      ),
    ],
  },
  {
    id: 'dieu-khien-ho-so',
    title: 'Điều khiển hồ sơ từ điện thoại',
    goal: 'Ngồi đâu cũng bấm, gõ được vào trang đang mở trên máy tính.',
    blocks: [
      text(
        'Vào [Trình duyệt ảo](/browser), chọn hồ sơ rồi bấm **Điều khiển**. Hồ sơ đang tắt thì mở ẩn, trên máy tính không hiện cửa sổ. Máy tính phải đang bật.'
      ),
      list(
        '**Chạm** để bấm, **vuốt lên xuống** để cuộn, **vuốt ngang** để xem phần khuất, **hai ngón** để phóng to. Muốn kéo thả thì giữ nửa giây rồi kéo.',
        '**Gõ chữ**: chạm vào ô cần gõ, bàn phím hiện ra, gõ tới đâu chữ lên trang tới đó.',
        '**Xoay ngang**: thấy cả trang mà không cần tắt khoá xoay của điện thoại.',
        '**Hồ sơ**: nhảy qua lại giữa các hồ sơ mà không phải thoát ra.',
        '**Kịch bản đang chạy** thì chỉ xem được. Bấm **Tạm dừng để tự làm**, làm xong bấm **Chạy tiếp**.'
      ),
      text(
        'Thoát ra thì hồ sơ vẫn mở ẩn, 10 phút không ai xem thì tự đóng. Muốn để mở luôn thì tắt **Tự đóng khi bỏ quên** trong Cài đặt chạy.'
      ),
    ],
  },
  {
    id: 'tat-mo-may',
    title: 'Tắt mở máy tính từ xa',
    goal: 'Ở ngoài vẫn bật được máy tính ở nhà, xong việc thì cho máy ngủ.',
    blocks: [
      steps(
        'Vào [Điều khiển máy tính](/pc-power), bấm **Bật máy tính** rồi chờ khoảng nửa phút. Điện thoại chạy app phải bật và nối Wi-Fi ở nhà.',
        'Muốn cho máy ngủ hay tắt máy thì bật Tailscale trên thiết bị bạn đang cầm, rồi bấm **Nguồn máy tính**.',
        'Hằng ngày nên **Cho máy ngủ**, bật lại chỉ vài giây. **Tắt máy** khi nghỉ lâu, còn tệp chưa lưu thì máy dừng lại chờ. **Tắt luôn** là ép đóng hết, tệp chưa lưu sẽ mất.'
      ),
      text(
        'Lần đầu phải chỉnh máy tính vài chỗ. Bấm **Cài đặt và hướng dẫn** ở trang Điều khiển máy tính, ở đó ghi sẵn từng bước, có lệnh để chép và tự đánh dấu bước nào đã xong.'
      ),
    ],
  },
  {
    id: 'dieu-khien-may-tinh',
    title: 'Điều khiển cả máy tính từ xa',
    goal: 'Thấy màn hình máy tính ở nhà, bấm và gõ như đang ngồi trước máy.',
    blocks: [
      steps(
        'Lần đầu: ngồi ở máy tính, vào [Điều khiển máy tính](/pc-power), bấm **Tạo mã PIN** rồi chọn 6 số.',
        'Trên iPhone hoặc máy tính khác: bật Tailscale, vào [Điều khiển máy tính](/pc-power), bấm **Vào điều khiển** rồi nhập mã PIN. Ở máy tính không cần ai bấm đồng ý.',
        'Ngay ngoài trang cũng xem được hình, **Chụp**, **Gửi tệp**, **Lấy tệp**. Nhập mã một lần, 10 phút không dùng tới mới hỏi lại.',
        'Muốn đổi mã thì bấm dòng **Mã PIN** ở cùng trang. Quên mã thì ngồi ở máy tính đặt mã mới, không cần mã cũ.'
      ),
      list(
        '**Điện thoại, kiểu Chạm**: chạm để bấm, chạm hai cái để mở, giữ rồi nhấc là chuột phải, giữ rồi kéo là kéo thả, hai ngón để phóng to.',
        '**Điện thoại, kiểu Chuột**: bấm nút **Chuột** để dùng cả màn hình như bàn di chuột, hợp với nút nhỏ.',
        '**Nhiều màn hình**: bấm **Màn 1** để đổi sang màn khác, hoặc **Tất cả màn** để thấy hết cùng lúc. Trên điện thoại nên xoay ngang cho dễ nhìn.',
        '**Xem đầy màn hình trên điện thoại**: bấm **Xoay ngang** rồi cầm ngang máy. Công cụ nằm trong nút ba chấm ở góc trái.',
        '**Máy tính khác**: dùng chuột và bàn phím thật. Bấm **Toàn màn hình** để dùng được cả phím Windows, Alt Tab.',
        '**Chụp màn hình**: bấm **Bàn phím** rồi **Chụp màn hình**. Chụp để dán ngay trên máy tính, chụp một vùng, hoặc lưu ảnh về điện thoại.',
        '**Chép và dán** chữ qua lại được. Kéo tệp thả vào màn hình là gửi sang Downloads.'
      ),
      text(
        'Lúc có người vào, máy tính hiện bảng báo ở góc phải dưới, bấm **Ngắt** là dừng ngay, bấm **Ngắt và không cho vào nữa** là xoá luôn mã PIN. Nhập sai mã 5 lần thì phải chờ 5 phút. Bảng hỏi quyền quản trị và màn hình khoá của Windows thì không bấm từ xa được.'
      ),
    ],
  },
  {
    id: 'mo-link',
    title: 'Bấm link là mở ngay trong app',
    goal: 'Khách gửi link người, nhóm hay kênh thì xem và nhắn luôn, không bị đẩy ra web khác.',
    blocks: [
      text(
        'Bấm link trong tin nhắn, app tự mở cuộc trò chuyện đó. Link cùng nền tảng thì mở bằng nick đang chat, link của nền tảng khác thì app hỏi mở bằng nick nào.'
      ),
      {
        kind: 'table',
        head: ['Nền tảng', 'Link mở được'],
        rows: [
          [
            '**Telegram**',
            'Người, bot, nhóm, kênh, đúng bài trong kênh, link mời vào nhóm, bộ nhãn dán.',
          ],
          ['**Zalo**', 'Link số điện thoại và link mời vào nhóm.'],
          ['**Facebook, Instagram, Threads**', 'Trang cá nhân và link nhắn tin.'],
          ['**WhatsApp**', 'Link số điện thoại và link mời vào nhóm.'],
        ],
      },
      list(
        '**Link mời vào nhóm** chỉ hiện tên nhóm và số thành viên trước. Bạn bấm **Vào nhóm** thì nick mới vào.',
        '**Bài viết, video, trang web khác** vẫn mở ra tab mới như thường.',
        'Muốn mở ra ngoài thì giữ phím **Ctrl** rồi bấm link.'
      ),
    ],
  },
  {
    id: 'thiet-bi-khac',
    title: 'Dùng trên thiết bị khác',
    goal: 'Đăng nhập ở điện thoại hay máy khác là dùng được ngay, kể cả Trình duyệt ảo.',
    blocks: [
      steps(
        'Mở **{web}** trên thiết bị kia, đăng nhập bằng {email}. Nhắn tin, đăng bài và các trang khác dùng được luôn.',
        'Muốn dùng [Trình duyệt ảo](/browser) thì cài thêm Tailscale trên thiết bị kia, đăng nhập đúng tài khoản Tailscale của máy tính rồi bật lên.',
        'Vào [Trình duyệt ảo](/browser) là tự nối với máy tính.'
      ),
      text(
        'Tài khoản Tailscale, địa chỉ và mã kết nối ghi sẵn trong [Cài đặt](/settings), mục **Kết nối điện thoại, máy tính**. Chưa thấy thì mở trang Trình duyệt ảo trên máy tính một lần để app tự ghi.'
      ),
    ],
  },
  {
    id: 'goi-dien',
    title: 'Gọi điện cho khách',
    goal: 'Gọi và nghe máy ngay trên web, không phải mở app.',
    blocks: [
      text(
        'Mở khung chat với khách, bấm hình **điện thoại** để gọi thoại hoặc hình **máy quay** để gọi video. Trên điện thoại chỉ có một nút, bấm vào rồi chọn. Có người gọi tới thì web tự hiện khung **Trả lời** và **Từ chối**.'
      ),
      {
        kind: 'table',
        head: ['Nền tảng', 'Gọi thế nào'],
        rows: [
          ['**Telegram**', 'Gọi thoại và video ngay trên web. Đang gọi thoại vẫn bật được camera.'],
          [
            '**Zalo**',
            'Gọi thoại và video ngay trên web. Muốn thấy hình thì phải gọi video từ đầu.',
          ],
          ['**WhatsApp**', 'Gọi thoại và video ngay trên web.'],
          [
            '**Trang Facebook**',
            'Bật ở [Trang & kết nối](/facebook/pages), mục **Gọi điện với khách**. Muốn gọi khách trước thì gửi lời xin phép, khách đồng ý thì gọi được trong 7 ngày.',
          ],
          [
            '**Nick Facebook, Instagram**',
            'Nút gọi mở khung chat đó trên Facebook hoặc Instagram để bạn gọi ở đấy.',
          ],
          ['**Threads**', 'Threads không có gọi điện.'],
        ],
      },
      title('Trước khi gọi'),
      list(
        'Dùng Chrome, mở web bằng địa chỉ https. Lần đầu trình duyệt hỏi micro và camera thì bấm **Cho phép**.',
        'Phải đang mở SUPER SONAI thì mới nghe máy được. Đang đóng mà bật thông báo đẩy thì có thông báo, bấm vào là mở web.',
        'Mỗi lúc chỉ một cuộc gọi, và chỉ gọi từng người, chưa gọi nhóm.',
        'Tiếng của Zalo và WhatsApp đi qua điện thoại chạy phần mềm, nên điện thoại đó cần Wi-Fi khỏe.'
      ),
      warn(
        'Gọi bằng Zalo và WhatsApp là cách không chính thức, thử bằng nick phụ trước. Proxy của nick không áp dụng cho tiếng và hình cuộc gọi: Telegram đi bằng mạng của máy bạn đang ngồi, Zalo và WhatsApp đi bằng mạng của điện thoại chạy phần mềm.'
      ),
      warn(
        'Bật gọi điện cho Trang thì chuông reo ở SUPER SONAI, không còn reo ở Meta Business Suite. Muốn nghe lại ở đó thì tắt công tắc của Trang.'
      ),
    ],
  },
  {
    id: 'cap-nhat',
    title: 'Cập nhật bản mới',
    goal: 'Web và điện thoại cập nhật riêng, thường nên cập nhật điện thoại trước.',
    blocks: [
      list(
        '**Web:** code lên GitHub là Cloudflare tự làm, chờ vài phút rồi tải lại trang.',
        '**Điện thoại:** làm hai lệnh bên dưới. Điền số bản mới ở đầu trang, và để gói trong thư mục Downloads.'
      ),
      code(
        PC,
        'scp -P 8022 "$HOME\\Downloads\\telehub-phone-v{ban}.tar.gz" {user}@{ip}:',
        'Chờ 100% rồi mới chạy lệnh sau.'
      ),
      code(
        PC,
        "ssh -p 8022 {user}@{ip} 'telehub stop; if pgrep -f [d]ist/index.js; then echo CHUA TAT HAN; else rm -rf telehub/dist-cu; cp -r telehub/dist telehub/dist-cu && tar xzf telehub-phone-v{ban}.tar.gz && telehub start && sleep 45 && telehub status; fi'",
        'Hiện CHUA TAT HAN thì chờ một phút rồi chạy lại lệnh này. Nick và dữ liệu giữ nguyên.'
      ),
      title('Bản mới bị lỗi thì quay về bản trước'),
      code(
        PC,
        "ssh -p 8022 {user}@{ip} 'telehub stop && test -d telehub/dist-cu && rm -rf telehub/dist && cp -r telehub/dist-cu telehub/dist && telehub start'"
      ),
    ],
  },
  {
    id: 'sao-luu',
    title: 'Sao lưu',
    goal: 'Điện thoại hỏng hay mất vẫn dựng lại được, không phải đăng nhập lại từng nick.',
    blocks: [
      text('Nên làm mỗi tuần một lần. Trong lúc nén, phần mềm tạm nghỉ khoảng một phút.'),
      code(
        PC,
        "ssh -p 8022 {user}@{ip} 'telehub stop; tar czf telehub-data.tar.gz --exclude=data/cache -C telehub .env serviceAccountKey.json data; telehub start'"
      ),
      code(
        PC,
        'scp -P 8022 {user}@{ip}:telehub-data.tar.gz "$HOME\\Downloads"',
        'Lần chép sau ghi đè tệp cũ. Muốn giữ nhiều bản thì đổi tên tệp vừa tải.'
      ),
      warn(
        'Tệp này chứa đủ thứ để vào mọi nick của bạn. Cất kỹ, đừng gửi qua chat hay để trên Drive chia sẻ.'
      ),
    ],
  },
  {
    id: 'loi',
    title: 'Gặp lỗi thì làm gì',
    goal: 'Các lỗi hay gặp và cách xử lý.',
    blocks: [
      {
        kind: 'table',
        head: ['Thấy gì', 'Làm gì'],
        rows: [
          [
            '**Điện thoại không chạy**',
            'Xem điện thoại còn pin và Wi-Fi không. Mở Termux gõ `telehub status`, đang tắt thì gõ `telehub start`.',
          ],
          [
            '**Không kết nối được điện thoại**',
            'Phần mềm có thể vẫn chạy nhưng đường nối bị rớt. Trong Termux gõ `pgrep -l cloudflared`, không hiện gì thì gõ `nohup sh ~/.termux/boot/tunnel.sh > ~/tunnel.log 2>&1 &`.',
          ],
          [
            '**Điện thoại chưa có phần này**',
            'Web mới hơn điện thoại. Làm mục **Cập nhật bản mới**.',
          ],
          [
            '**Gửi tin, gửi ảnh chậm**',
            'Vào [Cài đặt](/settings), mục **Kết nối điện thoại, máy tính**, bật **Đi thẳng tới điện thoại** (máy phải mở Tailscale). Tin nào chậm thì dưới tin có ghi chậm ở đâu.',
          ],
          [
            '**Connection timed out** khi chạy lệnh',
            'Mở Tailscale trên cả điện thoại lẫn máy tính.',
          ],
          ['**Connection refused** khi chạy lệnh', 'Mở Termux gõ `sshd` rồi thử lại.'],
          [
            '**Permission denied** khi chạy lệnh',
            'Sai mật khẩu. Mở Termux gõ `passwd` để đặt lại.',
          ],
          [
            '**Hết Quota Firebase**',
            'Hết lượt miễn phí trong ngày. Từ gói 76, tin Telegram đi thẳng từ điện thoại nên vẫn nhắn bình thường. Chỉ phần cài đặt, lịch đăng và bài mẫu phải chờ qua 15 giờ mới có lại, hoặc nâng gói Blaze.',
          ],
          [
            '**Zalo hay mất kết nối**',
            'Đừng mở chat.zalo.me của nick đó ở nơi khác, mỗi nick chỉ giữ được một chỗ.',
          ],
          [
            '**Facebook đòi xác minh**',
            'Mở Facebook trên điện thoại, xác minh xong thì đăng nhập lại nick trong app.',
          ],
          [
            '**Trang không bình luận được**',
            'Trong [Up bài](/facebook/bump), bấm **Ai chấm**, rồi **Kiểm tra nick nào quản lý** và chọn nick có nhãn **Quản lý Trang**.',
          ],
          [
            '**Gọi không có tiếng**',
            'Bấm hình ổ khoá cạnh địa chỉ web, cho phép **Micro**. Kiểm tra máy đang chọn đúng micro và loa.',
          ],
          [
            '**Hai máy không nối được với nhau**',
            'Mạng đang chặn cuộc gọi. Đổi sang Wi-Fi khác hoặc 4G rồi gọi lại.',
          ],
          [
            '**Meta chưa mở tính năng gọi điện cho Trang này**',
            'Meta mở dần cho từng Trang, chưa tới lượt thì chưa bật được.',
          ],
          [
            '**Không nhận được thông báo**',
            'Vào [Cài đặt](/settings), mục **Thông báo trên máy này**, bấm **Gửi thử** và làm theo dòng báo lỗi.',
          ],
        ],
      },
      text(
        'Vẫn không được thì lấy nhật ký bằng lệnh này rồi gửi người hỗ trợ. Xem qua trước, che số điện thoại và mã nếu có.'
      ),
      code(PC, "ssh -p 8022 {user}@{ip} 'tail -n 60 telehub/worker.log'"),
    ],
  },
];

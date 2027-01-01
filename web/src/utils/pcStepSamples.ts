import { kindOf, PICKABLE, type StepParams } from '@/utils/pcStepKinds';
import type { PcWorkflowStepType } from '@/utils/pcWorkflowApi';

/**
 * Ảnh mẫu của từng bước, app tự vẽ từ vài dòng mô tả nên không phải tải ảnh nào.
 * Mỗi dòng là "loại:chữ", có dấu * sau loại là chỗ máy đang làm.
 */
export interface StepSample {
  /** Trước khi làm, bỏ trống thì lấy khung giữa bỏ phần đánh dấu */
  before?: string[];
  act: string[];
  after: string[];
  /** Ghi chú cho ba khung: trước, máy làm, sau */
  notes: [string, string, string];
  when: string;
  oops: string;
}

const ITEM = 'item:Áo khoác dạ|389.000đ';
/** Mỗi kiểu chuột của bước Bấm có ảnh riêng, tên là `click-` kèm kiểu chuột */
export const STEP_SAMPLES: Record<string, StepSample | undefined> = {
  open_url: {
    before: ['blank:Thẻ trống'],
    act: ['url*:shopmau.vn', 'wait:Đang mở'],
    after: ['url:shopmau.vn', ITEM, 'item:Áo gió|345.000đ'],
    notes: [
      'Trình duyệt vừa mở, chưa có gì',
      'Gõ địa chỉ bạn đã ghi',
      'Trang hiện ra, làm bước sau được',
    ],
    when: 'bắt đầu kịch bản, hoặc sang trang khác. Ghi nhiều địa chỉ thì chọn được cách mở lần lượt.',
    oops: 'trang nặng thì thêm bước Chờ tới khi hiện ra ở ngay sau.',
  },
  click: {
    act: [ITEM, 'btn*:Thêm vào giỏ'],
    after: [ITEM, 'btn:Thêm vào giỏ', 'ok:Đã thêm vào giỏ'],
    notes: [
      'Trang có nút cần bấm',
      'Đưa chuột tới nút bạn đã chỉ rồi bấm',
      'Trang làm đúng như khi bạn tự bấm',
    ],
    when: 'bấm nút, mở link. Đổi Kiểu chuột để bấm đúp, chuột phải, rê vào menu, hoặc giữ và kéo.',
    oops: 'nút trả tiền, đặt hàng thì máy không tự bấm, bạn phải tự làm.',
  },
  'click-double': {
    act: ['label:Tên bảng', 'field*:Giá đối thủ', 'keys:Bấm+Bấm'],
    after: ['label:Tên bảng', 'select:Giá đối thủ'],
    notes: ['Chữ đang nằm yên', 'Bấm hai cái liền nhau', 'Chữ được chọn, hoặc ô mở ra để sửa'],
    when: 'chỗ nào bạn vẫn phải bấm hai cái mới mở, ví dụ ô trong bảng tính.',
    oops: 'nút bình thường mà bấm đúp thì có thể gửi hai lần.',
  },
  'click-right': {
    act: [ITEM, 'keys:Chuột phải'],
    after: [ITEM, 'menu:Mở|Đổi tên|Xoá'],
    notes: [
      'Một mục trong danh sách',
      'Bấm nút bên phải của chuột',
      'Bảng việc hiện ra, thêm bước Bấm để chọn',
    ],
    when: 'trang có bảng việc riêng khi bấm chuột phải.',
    oops: 'chỉ dùng được bảng do trang làm ra, không bấm được bảng của chính trình duyệt.',
  },
  'click-hover': {
    before: ['tabs:Áo|Quần|Giày'],
    act: ['tabs:*Áo|Quần|Giày', 'down*:Rê chuột vào, không bấm'],
    after: ['tabs:*Áo|Quần|Giày', 'menu:Áo khoác|Áo thun|Áo sơ mi'],
    notes: ['Danh mục đang đóng', 'Đưa chuột vào rồi để yên', 'Danh mục con xổ ra, bấm tiếp được'],
    when: 'menu chỉ hiện khi đưa chuột vào, hoặc nút chỉ hiện khi rê qua ảnh.',
    oops: 'bước ngay sau phải bấm vào thứ vừa hiện, làm việc khác thì nó đóng lại.',
  },
  'click-drag': {
    before: ['menu:Ảnh bìa|Ảnh 2|Ảnh 3'],
    act: ['menu:Ảnh bìa|Ảnh 2|*Ảnh 3', 'keys:Giữ+Kéo lên'],
    after: ['menu:*Ảnh 3|Ảnh bìa|Ảnh 2'],
    notes: ['Ba ảnh theo thứ tự cũ', 'Giữ chuột ở Ảnh 3, kéo tới chỗ thả', 'Ảnh 3 đã lên đầu'],
    when: 'đổi thứ tự, kéo thẻ sang cột khác, kéo thanh chọn giá.',
    oops: 'kéo mảnh ghép để xác minh thì máy không làm, nó dừng lại và báo bạn.',
  },
  type_text: {
    act: ['label:Họ tên', 'field*:Nguyễn Văn A|'],
    before: ['label:Họ tên', 'field:'],
    after: ['label:Họ tên', 'field:Nguyễn Văn A', 'btn:Gửi'],
    notes: ['Ô đang trống', 'Bấm vào ô rồi gõ từng chữ', 'Chữ nằm trong ô'],
    when: 'điền biểu mẫu, tìm kiếm, viết bài. Mật khẩu thì chọn từ ô mật khẩu đã cất.',
    oops: 'máy xoá chữ cũ trong ô trước khi gõ. Muốn viết nối thêm thì tắt mục đó.',
  },
  scroll: {
    before: [ITEM, 'item:Áo gió|345.000đ'],
    act: ['item:Áo gió|345.000đ', 'down*:Cuộn từ từ'],
    after: ['item:Áo phao|459.000đ', 'item:Áo nỉ|215.000đ'],
    notes: ['Mới thấy phần đầu trang', 'Lăn chuột từng nhịp', 'Thấy thêm phần bên dưới'],
    when: 'trang phải cuộn mới hiện thêm, hoặc muốn lướt như người đang đọc.',
    oops: 'trang cuộn mãi không hết thì đặt giờ tối đa, đừng chờ tới cuối.',
  },
  wait_for: {
    act: ['h:Áo khoác dạ', 'wait*:Đang tải giá'],
    after: ['h:Áo khoác dạ', 'price:389.000đ'],
    notes: [
      'Trang mở rồi nhưng giá chưa hiện',
      'Đứng chờ, cứ thấy là đi tiếp',
      'Giá hiện ra, bước sau đọc được',
    ],
    when: 'sau khi mở trang hoặc bấm nút mà trang cần vài giây mới xong.',
    oops: 'dùng bước này thay cho Nghỉ, vì mạng chậm thì Nghỉ vài giây có khi chưa đủ.',
  },
  select_option: {
    before: ['label:Tỉnh', 'pick:Chọn tỉnh'],
    act: ['label:Tỉnh', 'menu:Hà Nội|*Đà Nẵng|Cần Thơ'],
    after: ['label:Tỉnh', 'pick:Đà Nẵng'],
    notes: ['Ô danh sách chưa chọn gì', 'Mở ra, tìm mục có chữ bạn ghi', 'Đã chọn xong'],
    when: 'ô có mũi tên bấm vào mới xổ ra các lựa chọn.',
    oops: 'chỉ vào ô danh sách, không chỉ vào mục bên trong vì lúc đó nó chưa hiện.',
  },
  check_box: {
    before: ['check:off|Nhận tin khuyến mãi'],
    act: ['check*:off|Nhận tin khuyến mãi'],
    after: ['check:on|Nhận tin khuyến mãi'],
    notes: ['Ô chưa tích', 'Xem ô đang thế nào rồi mới bấm', 'Ô đã tích'],
    when: 'cần ô đó chắc chắn đã tích hoặc chắc chắn bỏ tích.',
    oops: 'khác bước Bấm: ô đã đúng sẵn thì máy để yên, không bấm ngược lại.',
  },
  tab: {
    before: ['tabs:*Shop A', ITEM],
    act: ['tabs:Shop A|*Thẻ mới', 'wait:Đang mở'],
    after: ['tabs:Shop A|*Shop B', 'item:Áo khoác|410.000đ'],
    notes: ['Đang có một thẻ', 'Mở thêm thẻ bên cạnh', 'Hai thẻ cùng mở, chuyển qua lại được'],
    when: 'cần giữ trang đang mở mà vẫn xem trang khác.',
    oops: 'bấm link tự mở thẻ mới thì máy đã tự đi theo, không cần thêm bước này.',
  },
  go_back: {
    act: ['url*:shopmau.vn/ao-khoac', 'h:Áo khoác dạ'],
    after: ['url:shopmau.vn', ITEM, 'item:Áo gió|345.000đ'],
    notes: ['Đang ở trang một món', 'Bấm nút quay lại của trình duyệt', 'Về lại danh sách'],
    when: 'xem xong một món rồi quay ra, hoặc tải lại để thấy số mới.',
    oops: 'trang mở ở thẻ mới thì không quay lại được, hãy dùng Thẻ trang để đóng thẻ.',
  },
  close_overlay: {
    before: ['cover:Nhận ưu đãi 10%|Để sau'],
    act: ['cover*:Nhận ưu đãi 10%|Để sau'],
    after: [ITEM, 'btn:Thêm vào giỏ'],
    notes: [
      'Bảng quảng cáo che mất trang',
      'Tìm nút Đóng, Để sau, Từ chối',
      'Trang thoáng, bấm tiếp được',
    ],
    when: 'trang hay hiện quảng cáo, hỏi cookie, hỏi nhận thông báo.',
    oops: 'đặt ngay sau bước Mở trang web. Không có bảng nào thì máy tự bỏ qua.',
  },
  press_key: {
    before: ['field:áo khoác dạ'],
    act: ['field:áo khoác dạ', 'keys:Enter'],
    after: ['label:Kết quả cho áo khoác dạ', ITEM],
    notes: ['Đã gõ chữ vào ô tìm', 'Nhấn Enter trên bàn phím', 'Trang tìm ra kết quả'],
    when: 'gửi ô tìm kiếm, nhảy ô bằng Tab, đóng bảng bằng Esc.',
    oops: 'phím chỉ có tác dụng trong trang web, không đụng tới máy tính của bạn.',
  },
  hotkey: {
    before: ['field:Hàng mới về'],
    act: ['field*:Hàng mới về', 'keys:Ctrl+A'],
    after: ['select:Hàng mới về'],
    notes: ['Ô có sẵn chữ', 'Giữ phím đầu, nhấn phím sau', 'Cả câu được bôi đen'],
    when: 'chọn hết, in đậm, gửi bằng Ctrl Enter, phím tắt riêng của trang.',
    oops: 'Ctrl C và Ctrl V dùng bộ nhớ riêng của kịch bản, không lẫn với thứ bạn đang chép.',
  },
  hold_click: {
    before: ['menu:Ảnh 1|Ảnh 2|Ảnh 3'],
    act: ['menu:*Ảnh 1|Ảnh 2|*Ảnh 3', 'keys:Ctrl+Bấm'],
    after: ['menu:*Ảnh 1|Ảnh 2|*Ảnh 3', 'ok:Đã chọn 2 mục'],
    notes: ['Danh sách chưa chọn gì', 'Giữ phím rồi bấm từng mục', 'Chọn được nhiều mục một lúc'],
    when: 'chọn nhiều ảnh, nhiều dòng để làm một lần.',
    oops: 'giữ Shift là chọn cả dải từ mục đầu tới mục cuối, giữ Ctrl là chọn rời từng mục.',
  },
  copy: {
    act: ['h*:Áo khoác dạ dáng dài', 'price:389.000đ'],
    after: ['memo:Vừa chép=Áo khoác dạ dáng dài'],
    notes: ['Chữ nằm trên trang', 'Chép đúng chỗ bạn đã chỉ', 'Kịch bản nhớ, bước Dán dùng được'],
    when: 'mang chữ, link hoặc ảnh từ trang này sang trang khác.',
    oops: 'chỉ cần lấy số để tính thì dùng Đọc chữ hoặc số.',
  },
  paste: {
    before: ['memo:Ảnh giá=pic', 'field:Hàng mới về, giá tốt'],
    act: ['field*:Hàng mới về, giá tốt', 'keys:Ctrl+V'],
    after: ['field:Hàng mới về, giá tốt', 'shot:389.000đ'],
    notes: [
      'Máy đang nhớ sẵn Ảnh giá',
      'Bấm vào ô rồi nhấn Ctrl V',
      'Ảnh nằm trong bài, như bạn tự dán',
    ],
    when: 'đăng bài kèm ảnh, trả lời bằng câu có sẵn, điền mã giảm giá.',
    oops: 'phía trước phải có bước Sao chép, Chụp màn hình hoặc Đọc thì mới có thứ để dán.',
  },
  screenshot: {
    act: ['line:70', 'price*:389.000đ', 'line:55'],
    after: ['shot:389.000đ', 'memo:Ảnh giá=pic'],
    notes: [
      'Trang đang mở',
      'Chụp cái khung bạn khoanh',
      'Ảnh được nhớ để gửi, dán hoặc lưu vào bảng',
    ],
    when: 'làm bằng chứng giá, gửi ảnh qua Telegram, đăng kèm bài.',
    oops: 'chụp một khung thì gọn hơn, chụp cả trang dài ảnh sẽ rất cao.',
  },
  read_value: {
    act: ['h:Áo khoác dạ', 'price*:389.000đ', 'line:60'],
    after: ['memo:Giá mới=389000'],
    notes: ['Giá nằm trên trang', 'Đọc chỗ bạn đã chỉ', 'Chỉ lấy số, đặt tên để bước sau gọi lại'],
    when: 'theo dõi giá, xem còn hàng không, lấy tên khách.',
    oops: 'muốn lấy nhiều món cùng lúc thì chọn Đọc cả danh sách.',
  },
  read_list: {
    act: ['item*:Áo khoác dạ|389.000đ', 'item*:Áo gió|345.000đ', 'item*:Áo nỉ|215.000đ'],
    after: ['table:Tên|Giá;Áo khoác dạ|389000;Áo gió|345000;Áo nỉ|215000'],
    notes: [
      'Trang có nhiều món giống nhau',
      'Bạn chỉ một món, máy tự nhận ra các món còn lại',
      'Mỗi món thành một dòng',
    ],
    when: 'gom sản phẩm của shop, gom bài đăng, gom danh sách nhà cung cấp.',
    oops: 'chỉ vào chữ hoặc giá của một món, đừng chỉ vào khoảng trống giữa các món.',
  },
  each_row: {
    before: ['table:Tên|Giá;Áo khoác|;Áo gió|;Áo nỉ|'],
    act: ['table:Tên|Giá;Áo khoác|389000;*Áo gió|;Áo nỉ|', 'tag:Dòng 2 trên 3'],
    after: ['table:Tên|Giá;Áo khoác|389000;Áo gió|345000;Áo nỉ|215000'],
    notes: [
      'Bảng có sẵn danh sách cần làm',
      'Lấy từng dòng, làm hết các bước bên trong',
      'Xong cả bảng',
    ],
    when: 'có danh sách link, số điện thoại, bài viết cần làm lần lượt.',
    oops: 'mỗi cột thành một tên dùng được bên trong, ví dụ cột Link thì bước Mở trang ghi {{Link}}.',
  },
  write_row: {
    before: ['memo:Giá mới=389000', 'table:Tên|Giá mới;Áo khoác|'],
    act: ['table:Tên|Giá mới;*Áo khoác|389000'],
    after: ['table:Tên|Giá mới;Áo khoác|389000', 'ok:Đã lưu'],
    notes: [
      'Máy đang nhớ Giá mới',
      'Điền vào đúng cột bạn chọn',
      'Lưu trên máy tính, mở mục Bảng dữ liệu là thấy',
    ],
    when: 'lưu lại kết quả để xem sau hoặc xuất Excel.',
    oops: 'chọn Dòng đang làm thì bước này phải nằm bên trong Lấy từng dòng.',
  },
  calc: {
    before: ['memo:Giá mới=389000', 'memo:Giá cũ=432000'],
    act: ['sum*:432000 - 389000'],
    after: ['memo:Chênh lệch=43000'],
    notes: ['Máy đang nhớ hai số', 'Tính theo phép bạn ghi', 'Kết quả được nhớ với tên mới'],
    when: 'tính tiền lời, phần trăm giảm, ghép tên và giá thành một câu.',
    oops: 'bấm vào tên đang nhớ để chèn, đừng tự gõ tay kẻo sai một chữ là không nhận.',
  },
  random_pick: {
    before: ['menu:Chào bạn|Shop chào mình|Xin chào ạ'],
    act: ['menu:Chào bạn|*Shop chào mình|Xin chào ạ'],
    after: ['memo:Câu đã chọn=Shop chào mình'],
    notes: ['Bạn ghi sẵn vài câu', 'Mỗi lần chọn một câu bất kỳ', 'Bước Gõ hoặc Dán dùng câu đó'],
    when: 'gửi nhiều nơi mà không muốn câu nào cũng y hệt nhau.',
    oops: 'mỗi dòng là một câu, câu dài thì vẫn viết trên một dòng.',
  },
  export_table: {
    before: ['table:Tên|Giá;Áo khoác|389000;Áo gió|345000'],
    act: ['table*:Tên|Giá;Áo khoác|389000;Áo gió|345000', 'wait:Đang ghi tệp'],
    after: ['file:Giá đối thủ 2027-01-01.xlsx'],
    notes: [
      'Bảng đã có dữ liệu',
      'Ghi cả bảng ra tệp Excel',
      'Tệp nằm trong Downloads, mục SUPER SONAI',
    ],
    when: 'cuối kịch bản, cần tệp để gửi cho người khác.',
    oops: 'muốn tải về máy đang dùng thì vào mục Bảng dữ liệu bấm Xuất Excel.',
  },
  if: {
    before: ['memo:Giá mới=389000', 'memo:Giá cũ=432000'],
    act: ['ask*:Giá mới nhỏ hơn Giá cũ?'],
    after: ['fork:Đúng: báo Telegram|Không: làm tiếp'],
    notes: [
      'Máy đang nhớ hai số',
      'Xem điều bạn hỏi đúng hay không',
      'Đúng đi ngả trên, không đúng đi ngả dưới',
    ],
    when: 'mỗi trường hợp làm một kiểu, ví dụ hết hàng thì ghi Hết hàng.',
    oops: 'nhớ bỏ bước vào bên trong, để trống cả hai ngả thì không có gì để làm.',
  },
  changed: {
    before: ['memo:Hôm qua=432000'],
    act: ['memo:Hôm nay=389000', 'ask*:Có khác hôm qua?'],
    after: ['say:Áo khoác dạ giảm còn 389.000đ'],
    notes: [
      'Lần chạy trước máy đã nhớ',
      'So số vừa đọc với lần trước',
      'Có khác mới báo, không khác thì im',
    ],
    when: 'theo dõi giá, số lượng, bài mới. Máy tự nhớ giữa các lần chạy.',
    oops: 'lần chạy đầu chưa có gì để so nên chỉ ghi nhớ, từ lần hai mới báo.',
  },
  loop: {
    before: ['down:Cuộn', 'btn:Xem thêm'],
    act: ['down:Cuộn', 'btn*:Xem thêm', 'tag:Lần 3 trên 5'],
    after: ['ok:Đủ 5 lần, làm bước sau'],
    notes: [
      'Vài bước cần làm nhiều lần',
      'Làm từ trên xuống rồi quay lại',
      'Đủ số lần thì đi tiếp',
    ],
    when: 'bấm Xem thêm nhiều lần, lướt trang trong vài phút.',
    oops: 'có danh sách sẵn thì dùng Lấy từng dòng, khỏi phải đếm số lần.',
  },
  wait: {
    act: [ITEM, 'wait*:Nghỉ 6 giây'],
    after: [ITEM, 'ok:Làm tiếp'],
    notes: ['Vừa xong một việc', 'Đứng yên vài giây, mỗi lần một khác', 'Làm bước sau'],
    when: 'giãn cách giữa các việc cho giống người thật.',
    oops: 'chờ trang tải thì dùng Chờ tới khi hiện ra sẽ chắc hơn.',
  },
  stop: {
    before: ['ask:Hết hàng rồi?'],
    act: ['stop*:Dừng tại đây'],
    after: ['ok:Đóng trình duyệt'],
    notes: [
      'Gặp trường hợp không cần làm nữa',
      'Ngưng, không làm các bước sau',
      'Lượt này tính là xong',
    ],
    when: 'đặt trong Nếu, thì để dừng sớm hoặc bỏ qua một dòng.',
    oops: 'chọn Qua dòng sau thì các dòng còn lại vẫn được làm.',
  },
  upload_file: {
    before: ['btn:Thêm ảnh'],
    act: ['btn*:Thêm ảnh', 'file:ao-khoac.jpg'],
    after: ['pic:', 'ok:Đã đưa lên 1 tệp'],
    notes: ['Trang có nút thêm ảnh', 'Đưa tệp trên máy tính vào', 'Ảnh hiện trong trang'],
    when: 'đăng bài kèm ảnh, video, gửi hồ sơ.',
    oops: 'tệp phải nằm trên máy tính. Ở điện thoại thì bấm Gửi tệp lên máy tính trước.',
  },
  download_file: {
    act: ['btn*:Tải báo cáo'],
    after: ['file:bao-cao.csv', 'ok:Đã lưu'],
    notes: [
      'Trang có nút tải về',
      'Bấm nút rồi chờ tệp',
      'Tệp nằm trong Downloads, mục SUPER SONAI',
    ],
    when: 'tải báo cáo, hoá đơn, lưu ảnh sản phẩm.',
    oops: 'tệp cài đặt như .exe thì máy không tải, tránh dính mã độc.',
  },
  notify: {
    before: ['memo:Giá mới=389000', 'memo:Ảnh giá=pic'],
    act: ['wait*:Đang gửi'],
    after: ['shot:389.000đ', 'say:Áo khoác dạ còn 389.000đ'],
    notes: ['Máy đang nhớ giá và ảnh', 'Điền vào câu bạn đã soạn', 'Tin tới Telegram của bạn'],
    when: 'có giá đổi, có bài mới, hoặc kịch bản vừa xong.',
    oops: 'cần cài bot Telegram trước, ở mục Bài đã bắt được. Chạy từng bước thì không gửi thật.',
  },
  scan_keywords: {
    before: ['post:Lan|Cần tìm áo khoác dạ', 'post:Huy|Hôm nay trời đẹp'],
    act: ['post*:Lan|Cần tìm áo khoác dạ', 'post:Huy|Hôm nay trời đẹp'],
    after: ['say:Lan cần tìm áo khoác dạ'],
    notes: [
      'Bảng tin đang hiện',
      'Đọc từng bài, tìm chữ bạn ghi',
      'Bài khớp được lưu và báo qua Telegram',
    ],
    when: 'tìm khách đang hỏi mua trên bảng tin hoặc trong nhóm.',
    oops: 'chỉ đọc những bài đang thấy, nên đặt trong Lặp lại cùng với Cuộn xuống.',
  },
  surf_feed: {
    before: ['post:Lan|Quán mới mở'],
    act: ['post*:Lan|Quán mới mở', 'down:Đọc và cuộn'],
    after: ['post:Huy|Đi Đà Lạt', 'tag:Đã lướt 4 phút'],
    notes: ['Mở bảng tin Facebook', 'Đọc bài, xem ảnh, nghỉ giữa chừng', 'Hết giờ thì ngưng'],
    when: 'giữ cho nick hoạt động đều.',
    oops: 'bước này tự mở Facebook, không cần thêm bước Mở trang web.',
  },
  view_photo: {
    before: ['post:Lan|Ảnh đi chơi', 'pic:'],
    act: ['pic*:'],
    after: ['post:Lan|Ảnh đi chơi', 'pic:'],
    notes: ['Bài có ảnh', 'Mở ảnh to, xem vài giây', 'Đóng ảnh, về lại bảng tin'],
    when: 'lướt Facebook cho tự nhiên hơn.',
    oops: 'không thấy ảnh nào thì bỏ qua, không báo lỗi.',
  },
};
export const sampleKey = (type: PcWorkflowStepType, params: StepParams = {}): string => {
  const own = `${type}-${String(params.mouse || '')}`;
  return STEP_SAMPLES[own] ? own : type;
};
const MOUSE: Record<string, string> = {
  'click-double': 'Bấm đúp',
  'click-right': 'Bấm chuột phải',
  'click-hover': 'Rê chuột vào',
  'click-drag': 'Giữ và kéo',
};
export const sampleName = (key: string): string =>
  MOUSE[key] || kindOf(key as PcWorkflowStepType).name;
/** Thứ tự xem lần lượt: theo bảng chọn bước, các kiểu chuột nằm sau bước Bấm */
export const SAMPLE_KEYS = PICKABLE.flatMap((k) =>
  k.type === 'click' ? ['click', ...Object.keys(MOUSE)] : [k.type as string]
).filter((k) => STEP_SAMPLES[k]);

/** Khung "trước" bỏ dấu đánh dấu và phím của khung giữa */
export const beforeOf = (s: StepSample): string[] =>
  s.before || s.act.filter((x) => !/^(keys|wait)/.test(x)).map((x) => x.replace(/^(\w+)\*/, '$1'));

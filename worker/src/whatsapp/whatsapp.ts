import crypto from 'node:crypto';
import { resolveProxyInput } from '../facebook/facebookPersonal';
import type { InboxCallEvent, LinkEvent } from '../inbox/nickInbox';
import {
  cleanNote,
  createNicks,
  type NickRecord,
  type NickView,
  type ProxyInput,
} from '../inbox/nicks';
import { normalizePhone } from '../utils/phone';

/**
 * Nick WhatsApp vào như một thiết bị đã liên kết: quét mã QR hoặc gõ mã 8 ký tự trên điện thoại.
 * Mỗi lúc chỉ có một mã chờ quét, xin mã mới thì mã cũ bị hủy.
 */
export interface WhatsAppLinkInput {
  /** Rỗng = thêm nick, có = đăng nhập lại nick đó */
  id: string;
  /** Rỗng = quét mã QR, có = xin mã 8 ký tự cho số này */
  phone: string;
  note?: string;
  proxy?: ProxyInput;
}

export interface WhatsAppLinkView {
  key: string;
  status: 'waiting' | 'done' | 'failed';
  kind: 'qr' | 'code';
  /** Nội dung mã QR hoặc mã 8 ký tự */
  data: string;
  error: string;
  account: NickView | null;
}

interface Job extends WhatsAppLinkView {
  record: NickRecord;
}

const RELOGIN = 'Bấm Đăng nhập lại ở trang Nick WhatsApp để quét mã mới.';
const LOST = 'Mất kết nối tới WhatsApp, đang tự nối lại.';

const reasons: Array<[RegExp, string]> = [
  [
    /^OTHER_NUMBER$/,
    'Số vừa quét không phải số của nick đang đăng nhập lại. Hãy quét bằng đúng điện thoại của nick đó.',
  ],
  [/^KNOWN_NUMBER$/, 'Số này đã có trong SUPER SONAI rồi.'],
  [
    /^PASSKEY$/,
    'WhatsApp bắt số này xác nhận bằng khóa truy cập (passkey), app chưa làm được bước đó. Hãy xóa khóa truy cập trong WhatsApp > Cài đặt > Tài khoản rồi thử lại.',
  ],
  [/LOGIN_TIMED_OUT/, 'Hết giờ chờ, hãy lấy mã mới.'],
  [
    /LOGIN_DISCONNECTED|LOGIN_UNEXPECTED_EVENT|PAIR_ERROR/,
    'WhatsApp ngắt giữa chừng, hãy lấy mã mới.',
  ],
  [/PHONE_NUMBER_/, 'Số điện thoại chưa đúng.'],
  [
    /WHATSAPP\.RATE_LIMITED|rate limited by WhatsApp/i,
    'WhatsApp đang chặn vì thao tác quá nhanh. Chờ khoảng 1 giờ rồi thử lại.',
  ],
  [/CLIENT_OUTDATED|wa-client-outdated/, 'WhatsApp vừa đổi phiên bản, cần cài bản worker mới.'],
  [/wa-logged-out/, `Điện thoại đã gỡ SUPER SONAI khỏi Thiết bị đã liên kết. ${RELOGIN}`],
  [/wa-main-device-gone/, `Điện thoại đã đăng xuất WhatsApp. ${RELOGIN}`],
  [/wa-not-logged-in|wa-unknown-logout/, `Nick đã bị đăng xuất. ${RELOGIN}`],
  [
    /wa-temporary-ban/,
    'WhatsApp đang tạm khóa số này. Ngưng gửi hàng loạt, mở WhatsApp trên điện thoại xem khi nào hết khóa rồi bấm Nối lại.',
  ],
  [
    /wa-phone-offline/,
    'Điện thoại đã hơn 12 ngày chưa mở WhatsApp. Hãy mở app WhatsApp trên điện thoại, không thì nick sẽ bị đăng xuất.',
  ],
  [/wa-stream-replaced/, 'Nick này đang chạy ở một worker khác. Tắt bên kia rồi bấm Nối lại.'],
  [/^wa-/, LOST],
  [
    /restricted your account/i,
    'WhatsApp đang tạm chặn số này nhắn cho người mới. Ngưng chào khách vài ngày, khách cũ vẫn nhắn được.',
  ],
  [/invite link has been revoked/i, 'Link mời này đã bị trưởng nhóm thu hồi.'],
  [/invite link is not valid/i, 'Link mời này không đúng.'],
  [/^GROUP_NOT_READY$/, 'Đã vào nhóm. Nhóm sẽ hiện trong danh sách tin nhắn sau ít phút.'],
  [/is not on WhatsApp/i, 'Số này chưa dùng WhatsApp.'],
  [/no longer available on WhatsApp|M_NOT_FOUND|MEDIA_RELOAD/i, 'Tệp này không còn trên WhatsApp.'],
  [/you don't have permission/i, 'WhatsApp không cho nick này gửi vào đây.'],
  [
    /no response from WhatsApp|didn't respond in time/i,
    'WhatsApp chưa trả lời, chưa rõ tin đã tới chưa.',
  ],
  [/not connected to WhatsApp|websocket/i, 'Nick chưa nối được tới WhatsApp.'],
  [
    /WhatsApp (rejected|returned)|unexpected error from WhatsApp|Request to WhatsApp failed/i,
    'WhatsApp không nhận tin này.',
  ],
];

let current: Job | null = null;

type CallHook = (id: string, event: InboxCallEvent | null) => void;
let callHook: CallHook | null = null;
export const setWhatsAppCallHook = (hook: CallHook): void => {
  callHook = hook;
};

const nicks = createNicks({
  platform: 'whatsapp',
  name: 'WhatsApp',
  dir: 'wamsg',
  alertTag: 'wam',
  maxText: 65_536,
  cookieHelp: RELOGIN,
  reasons,
  cookies() {
    throw new Error(`Nick chưa liên kết xong. ${RELOGIN}`);
  },
  onLink,
  onCall: (id, event) => callHook?.(id, event),
  async beforeRemove(id) {
    if (current?.record.id === id) await cancel(current);
    await nicks.inbox.unlinkInbox(id);
  },
});

const view = ({ record: _record, ...job }: Job): WhatsAppLinkView => job;

function finish(job: Job, change: Partial<WhatsAppLinkView>): void {
  Object.assign(job, { data: '', ...change });
  const { id } = job.record;
  nicks.forgetEarly(id);
  void nicks.inbox
    .endLink(id, job.status === 'done')
    .catch((err) => console.warn('[WhatsApp] Lỗi dọn mã liên kết:', (err as Error).message));
}

function onLink(id: string, ev: LinkEvent): void {
  const job = current;
  // ref rỗng = chương trình của nick vừa dừng
  if (!job || job.record.id !== id || job.status !== 'waiting' || (ev.ref && ev.ref !== job.key)) {
    return;
  }
  if (ev.step === 'qr' || ev.step === 'code') {
    Object.assign(job, { kind: ev.step, data: ev.data || '' });
  } else if (ev.step === 'failed') {
    finish(job, { status: 'failed', error: ev.error || 'WhatsApp không hoàn tất, hãy lấy mã mới' });
  } else {
    const uid = ev.uid || job.record.uid;
    nicks.saveLogin({
      ...job.record,
      uid,
      username: job.record.username || `+${uid}`,
      cookieUpdatedAt: Date.now(),
    });
    const saved = nicks.get(id);
    finish(job, { status: 'done', account: saved ? nicks.view(saved) : null });
  }
}

async function cancel(job: Job): Promise<void> {
  if (current === job) current = null;
  if (job.status !== 'waiting') return;
  job.status = 'failed';
  nicks.forgetEarly(job.record.id);
  await nicks.inbox.endLink(job.record.id, false);
}

async function startLink(input: WhatsAppLinkInput): Promise<WhatsAppLinkView> {
  const old = input.id ? nicks.get(input.id) : undefined;
  if (input.id && !old) throw new Error('Không tìm thấy nick WhatsApp này');
  const phone = input.phone.trim() && normalizePhone(input.phone);
  if (phone && old && phone !== old.uid)
    throw new Error('Đây không phải số của nick đang đăng nhập lại');
  if (phone && !old && nicks.records().some((r) => r.uid === phone)) {
    throw new Error('Số này đã có trong SUPER SONAI rồi');
  }
  const proxy = resolveProxyInput(input.proxy, old?.proxy);
  if (current) await cancel(current);
  const now = Date.now();
  const record: NickRecord = old || {
    id: `wa_${crypto.randomBytes(6).toString('hex')}`,
    uid: '',
    name: '',
    username: '',
    chatUid: '',
    avatar: '',
    note: cleanNote(input.note || ''),
    cookie: '',
    proxy,
    inboxEnabled: true,
    addedAt: now,
    cookieUpdatedAt: now,
  };
  const job: Job = {
    key: crypto.randomUUID(),
    status: 'waiting',
    kind: phone ? 'code' : 'qr',
    data: '',
    error: '',
    account: null,
    record,
  };
  current = job;
  try {
    const first = await nicks.inbox.startLink(record, {
      ref: job.key,
      phone: phone && `+${phone}`,
      expect: old?.uid || '',
      known: nicks
        .records()
        .filter((r) => r.id !== record.id)
        .map((r) => r.uid),
    });
    if (job.status === 'waiting') Object.assign(job, { kind: first.step, data: first.data });
  } catch (err) {
    if (current === job) current = null;
    throw err;
  }
  return view(job);
}

function linkStatus(key: string): WhatsAppLinkView {
  if (!current || current.key !== key)
    throw new Error('Mã này không còn dùng được, hãy lấy mã mới');
  return view(current);
}

async function cancelLink(key: string): Promise<void> {
  if (current?.key === key) await cancel(current);
}

/** Gõ số kiểu 0912 345 678 cũng tìm được, chữ thì tìm theo tên trong danh bạ */
const inboxSearch: typeof nicks.inbox.inboxSearch = (id, query) =>
  nicks.inbox.inboxSearch(
    id,
    /^[\d\s.()+-]+$/.test(query) && query.replace(/\D/g, '').length >= 8
      ? `+${normalizePhone(query)}`
      : query
  );

export const whatsappNicks = {
  ...nicks,
  inbox: { ...nicks.inbox, inboxSearch },
  startLink,
  linkStatus,
  cancelLink,
};

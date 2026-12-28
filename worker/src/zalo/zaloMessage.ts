import type { AttachmentSource, Message } from 'zca-js';
import { ThreadType } from 'zca-js';
import { callText, isHeard, makeCall, type CallInfo } from '../utils/callInfo';

/** Đổi tin của Zalo sang dạng khung chat trên web dùng, giống tin Messenger cá nhân. */
export type ZaloKind = 'text' | 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'notice';

export interface ZaloReaction {
  uid: string;
  name: string;
  emoji: string;
  mine: boolean;
}

export interface ZaloMessage {
  id: string;
  ts: number;
  sender: string;
  senderName: string;
  mine: boolean;
  kind: ZaloKind;
  text: string;
  media?: string;
  fileName?: string;
  size?: number;
  width?: number;
  height?: number;
  gif?: boolean;
  replyTo?: string;
  /** Nội dung tin được trả lời, dùng khi tin gốc không còn trong SUPER SONAI */
  replyText?: string;
  deleted?: boolean;
  forwarded?: boolean;
  reactions?: ZaloReaction[];
  call?: CallInfo;
  /** Mã cuộc gọi thực hiện bằng SUPER SONAI, để tin Zalo báo về không thành dòng thứ hai */
  callRef?: number;
  /** Lúc bắt đầu cuộc gọi đó */
  callAt?: number;
  /** Nhãn dán chỉ có mã, phải hỏi Zalo mới ra ảnh */
  stickerId?: number;
  /** Phần Zalo đòi khi trả lời, thu hồi, báo đã xem. Chưa có = tin vừa gửi, chờ Zalo báo lại */
  raw?: Pick<
    Message['data'],
    'cliMsgId' | 'msgType' | 'uidFrom' | 'idTo' | 'content' | 'propertyExt' | 'ttl' | 'ts'
  >;
}

/** Mã cảm xúc của Zalo và emoji tương ứng. Sáu cái đầu là bộ mặc định của app. */
const ICONS: Record<string, string> = {
  '/-heart': '❤️',
  '/-strong': '👍',
  ':>': '😆',
  ':o': '😮',
  ':-((': '😢',
  ':-h': '😡',
  ":')": '😂',
  ':-*': '😘',
  ';xx': '😍',
  '/-weak': '👎',
  '/-rose': '🌹',
  '/-break': '💔',
  '/-ok': '👌',
  '_()_': '🙏',
  '/-beer': '🍺',
  ':handclap': '👏',
  '/-shit': '💩',
};
export const emojiOf = (icon: string): string => (icon ? ICONS[icon] || '🙂' : '');
export const iconOf = (emoji: string): string | undefined =>
  Object.keys(ICONS).find((icon) => ICONS[icon] === emoji);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | undefined => (Number(v) > 0 ? Number(v) : undefined);
const link = (v: unknown): string => (/^https?:\/\//.test(str(v)) ? str(v).replace(/^http:/, 'https:') : '');

function readParams(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(str(raw));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Cuộc gọi tới như một tin giới thiệu, phân biệt bằng "action" (Zalo viết sai chính tả từ này).
 * Zalo không công bố dạng tin này nên chỉ nhận đúng các tên đã biết.
 */
export function callOfZalo(content: unknown): CallInfo | null {
  if (!content || typeof content !== 'object') return null;
  const c = content as Record<string, unknown>;
  const kind = /^recommend?ed\.(misscall|calltime|groupcall|calling|receivecall)$/i
    .exec(str(c.action))?.[1]
    ?.toLowerCase();
  if (!kind && c.title !== 'sendBubbleMessage') return null;
  const p = readParams(c.params);
  const seconds = p.duration ?? p.dur;
  const group = kind === 'groupcall';
  const missed = kind === 'misscall' || (!group && seconds !== undefined && Number(seconds) === 0);
  return makeCall({
    video: Number(p.calltype ?? p.callType) === 1,
    group,
    seconds,
    result: !missed ? undefined : Number(p.reason) === REASON_DECLINED ? 'declined' : 'missed',
  });
}
/** Zalo ghi lý do không nối máy: 1 máy bận, 2 không nghe, 3 từ chối */
const REASON_DECLINED = 3;

const callFields = (call: CallInfo, mine: boolean) => ({
  // Mình nghe rồi hoặc tự tay từ chối thì không tính chưa đọc
  kind:
    isHeard(call, mine) || (!mine && call.result === 'declined')
      ? ('notice' as const)
      : ('text' as const),
  text: callText(call, mine),
  call,
});

export interface OwnCall {
  ref: number;
  /** Lúc bắt đầu gọi */
  at: number;
  mine: boolean;
  sender: string;
  video: boolean;
  /** Không có = đã nghe ở máy khác, không biết nói bao lâu */
  result?: CallInfo['result'];
  seconds: number;
}
/** Dòng cuộc gọi tự ghi, vì Zalo để ứng dụng đang gọi tự ghi lấy */
export function ownCallMessage(c: OwnCall): ZaloMessage {
  const fields = callFields(makeCall(c), c.mine);
  return {
    ...fields,
    ...(c.mine || c.result ? {} : { kind: 'notice' as const }),
    id: `call_${c.ref}`,
    ts: Date.now(),
    sender: c.sender,
    senderName: '',
    mine: c.mine,
    callRef: c.ref,
    callAt: c.at,
  };
}

function readContent(msgType: string, content: Message['data']['content']): Partial<ZaloMessage> {
  if (typeof content === 'string') return { kind: 'text', text: content };
  const c = (content || {}) as Record<string, unknown>;
  const p = readParams(c.params);
  const title = str(c.title);
  const href = link(c.href);
  switch (msgType) {
    case 'chat.photo':
    case 'chat.gif':
    case 'chat.doodle':
      return {
        kind: 'image',
        text: title,
        media: href || link(c.thumb),
        width: num(p.width),
        height: num(p.height),
        ...(msgType === 'chat.gif' ? { gif: true } : {}),
      };
    case 'chat.video.msg':
      return { kind: 'video', text: title, media: href };
    case 'chat.voice':
      return { kind: 'audio', text: '', media: href };
    case 'chat.sticker':
      return { kind: 'sticker', text: '', stickerId: num(c.id) };
    case 'share.file':
      return { kind: 'file', text: '', media: href, fileName: title, size: num(p.fileSize) };
    case 'chat.location.new': {
      const at = num(p.latitude) && num(p.longitude) ? `${num(p.latitude)},${num(p.longitude)}` : '';
      return {
        kind: 'text',
        text: ['📍 Vị trí', title, at && `https://www.google.com/maps?q=${at}`].filter(Boolean).join('\n'),
      };
    }
  }
  if (str(c.action).startsWith('recommened.user'))
    return { kind: 'text', text: `[Danh thiếp] ${title}`.trim() };
  const lines = [
    ...new Set([title || str(c.msg) || str(c.message), str(c.description), href]),
  ].filter(Boolean);
  return { kind: 'text', text: lines.join('\n') || '[Tin này chỉ xem được trên Zalo]' };
}

/**
 * Zalo không công bố cách đánh dấu tin chuyển tiếp. Lúc gửi, app kèm "fwLvl" (đã chuyển mấy lần)
 * và "reference" (tin gốc), nên tìm các dấu đó trong phần phụ của tin nhận được.
 */
function hasForwardMark(value: unknown, depth = 0): boolean {
  let v = value;
  if (typeof v === 'string' && /^\s*[{[]/.test(v)) v = readParams(v);
  if (!v || typeof v !== 'object' || depth > 5) return false;
  return Object.entries(v).some(([key, x]) => {
    if (/^(fwd?_?lvl|fwd?_?level|is_?forward(ed)?)$/i.test(key)) return x === true || Number(x) > 0;
    return hasForwardMark(x, depth + 1);
  });
}
function isForwarded(d: Message['data']): boolean {
  // Chữ người dùng gõ không tính, chỉ xem phần phụ. Tin được trả lời cũng có dấu của riêng nó.
  const { content, quote: _quote, ...rest } = d;
  return hasForwardMark(rest) || (typeof content === 'object' && hasForwardMark(content));
}

/** Bỏ các trường rỗng để tệp lưu gọn */
const compact = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;

export const chatIdOf = (threadId: string, type: ThreadType): string =>
  `${type === ThreadType.Group ? 'g' : 'u'}${threadId}`;

export function parseChatId(chat: string): { threadId: string; type: ThreadType } {
  if (!/^[ug]\d{1,30}$/.test(chat)) throw new Error('Cuộc trò chuyện không hợp lệ');
  return { threadId: chat.slice(1), type: chat[0] === 'g' ? ThreadType.Group : ThreadType.User };
}

export function fromZalo(msg: Message): ZaloMessage {
  const d = msg.data;
  const call = callOfZalo(d.content);
  const parsed: Partial<ZaloMessage> = call
    ? callFields(call, msg.isSelf)
    : readContent(d.msgType, d.content);
  return {
    ...compact(parsed),
    id: String(d.msgId),
    ts: Number(d.ts) || Date.now(),
    sender: String(d.uidFrom),
    senderName: d.dName || '',
    mine: msg.isSelf,
    kind: parsed.kind || 'text',
    text: parsed.text || '',
    ...(isForwarded(d) ? { forwarded: true } : {}),
    ...(d.quote
      ? { replyTo: String(d.quote.globalMsgId), replyText: str(d.quote.msg) || '[Tệp đính kèm]' }
      : {}),
    raw: {
      cliMsgId: String(d.cliMsgId),
      msgType: d.msgType,
      uidFrom: String(d.uidFrom),
      idTo: String(d.idTo),
      content: d.content,
      propertyExt: d.propertyExt,
      ttl: d.ttl || 0,
      ts: d.ts,
    },
  };
}

/** Cuộc gọi lưu từ bản cũ chỉ có một dòng chữ, đọc lại từ phần gốc của tin */
export function restoreCall(m: ZaloMessage): void {
  if (m.call || m.deleted) return;
  const call = callOfZalo(m.raw?.content);
  if (!call) return;
  Object.assign(m, callFields(call, m.mine));
}

const KIND_LABEL: Partial<Record<ZaloKind, string>> = {
  image: '[Ảnh]',
  video: '[Video]',
  audio: '[Tin thoại]',
  file: '[Tệp]',
  sticker: '[Nhãn dán]',
};
export const previewOf = (m: ZaloMessage): string => m.text || KIND_LABEL[m.kind] || '[Tin nhắn]';

/** Kích thước ảnh, Zalo bắt buộc phải có khi gửi. Không đọc được thì trả về null. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString('latin1', 0, 3) === 'GIF') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const format = b.toString('latin1', 12, 16);
    if (format === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    if (format === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (b.readUInt16BE(0) !== 0xffd8) return null;
  // JPEG: nhảy qua từng đoạn tới đoạn ghi kích thước
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) {
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    }
  }
  return null;
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
};

/** Tệp để gửi. Ảnh không đọc được kích thước thì gửi như tệp thường. */
export function toAttachment(data: Buffer, name: string, mime: string): Exclude<AttachmentSource, string> {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name) || 'tep';
  let ext = EXTENSIONS[mime] || (dot > 0 ? name.slice(dot + 1).toLowerCase() : '') || 'bin';
  const isImage = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext);
  const size = isImage ? imageSize(data) : null;
  if (isImage && !size) ext = 'bin';
  return { data, filename: `${base}.${ext}`, metadata: { totalSize: data.length, ...(size || {}) } };
}

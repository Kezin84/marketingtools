import { arr, num, obj, text, type Json } from './threadsPage';

/** Đổi dữ liệu tin nhắn của Threads sang dạng chung của hộp thư. */

export interface Person {
  id: string;
  name: string;
  username: string;
  picture: string;
}

export interface ThreadsMessage {
  id: string;
  ts: number;
  sender: string;
  senderName: string;
  /** Ảnh người gửi, tin của mình thì không có */
  senderAvatar?: string;
  mine: boolean;
  kind: 'text' | 'image' | 'video' | 'audio' | 'notice';
  text: string;
  media?: string;
  width?: number;
  height?: number;
  replyTo?: string;
  replyText?: string;
  status?: 'sent';
  edited?: boolean;
  forwarded?: boolean;
  deleted?: boolean;
  reactions?: Array<{ emoji: string; name: string; mine: boolean }>;
}

export interface ThreadsChat {
  id: string;
  name: string;
  avatar: string;
  /** Nhóm: ảnh vài thành viên để ghép khi chưa có ảnh nhóm */
  faces?: string[];
  dm: boolean;
  muted: boolean;
  /** Khách lạ, còn nằm trong mục Yêu cầu */
  request: boolean;
  ts: number;
  unread: number;
  otherReadTs: number;
  /** Từng người đã xem tới giờ nào */
  seen: Record<string, number>;
  people: Map<string, Person>;
  messages: ThreadsMessage[];
}

/** Đổi link ảnh thành mã ngắn để tải qua worker */
export type KeepMedia = (url: string) => string;

/** Threads để phần dùng chung với các app khác của Meta vào một ngăn riêng */
export const flat = (v: unknown): Json => {
  const node = obj(v);
  return { ...node, ...obj(node.as_micg_interface) };
};

export interface Page {
  nodes: Json[];
  /** Rỗng = hết */
  next: string;
}

export function readList(v: unknown): Page {
  const list = obj(v);
  const info = obj(list.page_info);
  return {
    // Threads trả mới trước, đảo lại để hai tin cùng lúc vẫn đúng thứ tự
    nodes: arr(list.edges)
      .map((e) => obj(e).node)
      .filter(Boolean)
      .map(flat)
      .reverse(),
    next: info.has_next_page ? text(info.end_cursor) : '',
  };
}

const personOf = (v: Json): Person => ({
  id: text(v.id),
  name: text(v.name) || text(v.username),
  username: text(v.username),
  picture: text(v.profile_pic_uri),
});

/** Mã tin gồm cả cuộc trò chuyện, để cảm xúc và thu hồi biết tin nằm ở đâu */
export const messageKey = (chat: string, id: string, part = 0): string =>
  `${chat}|${id}${part ? `#${part}` : ''}`;
export function splitKey(key: string): { chat: string; id: string } {
  const m = /^(\d{5,40})\|(.+?)(?:#\d+)?$/.exec(key);
  if (!m) throw new Error('Không tìm thấy tin nhắn này');
  return { chat: m[1], id: m[2] };
}

const isAdmin = (raw: Json): boolean =>
  obj(raw.content).__typename === 'THMessageXMATContent' || /ADMIN/.test(text(raw.content_type));

const words = (content: Json): string =>
  text(content.text_body) ||
  text(content.xma_text_body) ||
  text(content.threads_post_share_text_body) ||
  arr(content.text_fragments)
    .map((f) => text(obj(f).plaintext))
    .join('');

const join = (parts: string[]): string =>
  [...new Set(parts.map((p) => p.trim()).filter(Boolean))].join('\n');

function sharedPost(content: Json): string {
  const raw = text(content.threads_post_json) || text(obj(content.parent_post).threads_post_json);
  const code = /"code"\s*:\s*"([\w-]+)"/.exec(raw)?.[1];
  const user = /"username"\s*:\s*"([\w.]+)"/.exec(raw)?.[1];
  const link = code && user ? `https://www.threads.com/@${user}/post/${code}` : '';
  return join([text(content.threads_post_share_text_body), `[Bài viết Threads] ${link}`]);
}

type Piece = Pick<ThreadsMessage, 'kind' | 'text' | 'media' | 'width' | 'height'>;

const picture = (v: unknown, keep: KeepMedia): Piece => {
  const a = obj(v);
  const url = text(a.attachment_cdn_url) || text(a.preview_cdn_url);
  return {
    kind: 'image',
    text: '',
    ...(url ? { media: keep(url) } : {}),
    ...(num(a.width) ? { width: num(a.width), height: num(a.height) } : {}),
  };
};
const film = (v: unknown, keep: KeepMedia): Piece => {
  const a = obj(v);
  const url = text(a.attachment_cdn_url) || text(a.attachment_cdn_fallback_url);
  return { kind: 'video', text: '', ...(url ? { media: keep(url) } : {}) };
};

function pieces(raw: Json, keep: KeepMedia): Piece[] {
  const content = obj(raw.content);
  const type = text(content.__typename);
  const said = words(content);
  if (isAdmin(raw)) return said ? [{ kind: 'notice', text: said }] : [];
  const media: Piece[] = [
    ...arr(content.images).map((v) => picture(v, keep)),
    ...arr(content.videos).map((v) => film(v, keep)),
    ...arr(content.animated_media).map((v): Piece => {
      const a = obj(v);
      const url = text(a.attachment_webp_url) || text(a.preview_cdn_url);
      return { kind: 'image', text: '', ...(url ? { media: keep(url) } : {}) };
    }),
    ...arr(content.ordered_images_videos).map((v) =>
      /Video/.test(text(obj(v).__typename)) ? film(v, keep) : picture(v, keep)
    ),
  ];
  if (media.length > 0) {
    media[0].text = said;
    return media;
  }
  if (type === 'THTextPostAppLinkXMA') return [{ kind: 'text', text: sharedPost(content) }];
  const card = obj(content.xma);
  if (card.__typename) {
    const thread = text(obj(card.thread).thread_name);
    const all = join([
      said,
      text(card.header_title_text),
      text(card.title_text),
      text(card.caption_body_text) || text(card.subtitle_text),
      thread,
      text(card.target_url),
    ]);
    return [{ kind: 'text', text: all || '[Thẻ chia sẻ, mở Threads để xem]' }];
  }
  if (said) return [{ kind: 'text', text: said }];
  if (/AUDIO/i.test(`${type} ${text(raw.content_type)}`)) {
    return [{ kind: 'text', text: '[Tin thoại, mở Threads để nghe]' }];
  }
  const gone = obj(content.placeholder);
  const why = join([text(gone.title), text(gone.description), text(gone.text_body)]);
  return [{ kind: 'text', text: why || '[Tin này chỉ xem được trên Threads]' }];
}

export function readMessage(
  raw: Json,
  chat: string,
  me: string,
  people: Map<string, Person>,
  keep: KeepMedia
): ThreadsMessage[] {
  const id = text(raw.message_id);
  const ts = num(raw.timestamp_ms);
  if (!id || !ts || obj(raw.content).should_hide_for_viewer) return [];
  const from = text(raw.sender_fbid) || text(obj(raw.sender).id);
  const writer = personOf(obj(raw.sender));
  if (from && writer.name) {
    const known = people.get(from)?.picture || '';
    people.set(from, { ...writer, id: from, picture: writer.picture || known });
  }
  const mine = Boolean(me) && from === me;
  const face = mine ? '' : people.get(from)?.picture;
  const replied = flat(raw.replied_to_message);
  const base = {
    ts,
    sender: `@threads_${from || '0'}:threads`,
    senderName: people.get(from)?.name || writer.name,
    ...(face ? { senderAvatar: keep(face) } : {}),
    mine,
    ...(mine ? { status: 'sent' as const } : {}),
    ...(raw.is_forwarded ? { forwarded: true } : {}),
    ...(arr(raw.msg_edit_history).length > 0 ? { edited: true } : {}),
  };
  const reactions = arr(raw.reactions ?? raw.msg_reactions)
    .map(obj)
    .filter((r) => text(r.reaction))
    .map((r) => ({
      emoji: text(r.reaction),
      name: people.get(text(r.sender_fbid))?.name || '',
      mine: text(r.sender_fbid) === me,
    }));
  return pieces(raw, keep).map((piece, i) => ({
    id: messageKey(chat, id, i),
    ...base,
    ...piece,
    ...(i === 0 && text(replied.message_id)
      ? {
          replyTo: messageKey(chat, text(replied.message_id)),
          replyText: words(obj(replied.content)) || '[Tin nhắn]',
        }
      : {}),
    ...(i === 0 && reactions.length > 0 ? { reactions } : {}),
  }));
}

/** Cũ trước, mới sau */
export const byTime = (a: ThreadsMessage, b: ThreadsMessage): number => a.ts - b.ts;

/** null = không phải cuộc trò chuyện riêng hay nhóm (vd. phòng chat công khai của cộng đồng) */
export function readChat(
  thread: Json,
  me: string,
  keep: KeepMedia,
  now: number
): ThreadsChat | null {
  const id = text(thread.id);
  const type = `${text(thread.__typename)} ${text(obj(thread.as_micg_interface).__typename)}`;
  if (!/^\d{5,40}$/.test(id) || /LiveChat/.test(type)) return null;
  const people = new Map<string, Person>();
  for (const v of arr(obj(thread.members ?? thread.participants).nodes)) {
    const p = personOf(flat(v));
    if (p.id) people.set(p.id, p);
  }
  const others = [...people.values()].filter((p) => p.id !== me);
  const dm = !/Group/.test(type);
  const messages = readList(thread.messages)
    .nodes.flatMap((raw) => readMessage(raw, id, me, people, keep))
    .sort(byTime);
  const image =
    text(obj(thread.thread_image_with_fallback).uri) || (dm && others[0]?.picture) || '';
  const mute = num(thread.mute_until_ms);
  const seen = arr(thread.read_receipts)
    .map(obj)
    .map((r) => [text(r.participant_fbid), num(r.watermark_timestamp_ms)] as const)
    .filter(([person]) => person && person !== me);
  return {
    id,
    name:
      text(thread.thread_name) ||
      others
        .slice(0, 5)
        .map((p) => p.name)
        .join(', ') ||
      'Người dùng Threads',
    avatar: image ? keep(image) : '',
    ...(dm ? {} : { faces: others.flatMap((p) => (p.picture ? keep(p.picture) : [])).slice(0, 2) }),
    dm,
    muted: mute < 0 || mute > now,
    request: text(thread.folder) === 'PENDING',
    ts: num(thread.timestamp_ms),
    unread: thread.is_unread ? Math.max(1, num(thread.unread_count)) : 0,
    otherReadTs: Math.max(0, ...seen.map(([, ts]) => ts)),
    seen: Object.fromEntries(seen),
    people,
    messages,
  };
}

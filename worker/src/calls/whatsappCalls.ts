import crypto from 'node:crypto';
import { getNotificationSettings } from '../db/firebase';
import type { InboxCallEvent } from '../inbox/nickInbox';
import { setWhatsAppCallHook, whatsappNicks } from '../whatsapp/whatsapp';
import {
  addCall,
  pushCallNote,
  pushIncomingCall,
  registerCallDriver,
  type CallEnd,
  type CallHandle,
  type LiveCall,
} from './callHub';
import { MEDIA, MediaLink } from './mediaLink';

/**
 * Gọi thoại và video WhatsApp cho từng người. Chương trình tin nhắn (messenger/whatsapp_calls.go) nói chuyện
 * với WhatsApp, micro, loa và camera là của trang SUPER SONAI đang mở, nối với worker qua MediaLink.
 */
interface Ongoing {
  account: string;
  ref: string;
  chat: string;
  out: boolean;
  handle: CallHandle;
  media: MediaLink;
  /** Lần gần nhất xin bên kia gửi lại hình đầy đủ */
  askedAt: number;
}

/** Xin hình đầy đủ liên tục chỉ làm nghẽn thêm */
const ASK_KEY_MS = 700;
const ENDS = new Set<CallEnd>(['hangup', 'missed', 'declined', 'busy', 'failed', 'elsewhere']);
const ongoing = new Map<string, Ongoing>();
const { inbox } = whatsappNicks;
const keyOf = (account: string, ref: string): string => `${account}|${ref}`;

const nickOf = (id: string): string => {
  const r = whatsappNicks.get(id);
  return r?.note || r?.name || r?.username || 'WhatsApp';
};
const quiet =
  (what: string) =>
  (err: Error): void =>
    console.warn(`[Call][whatsapp] ${what}: ${err.message}`);

const act = (c: Ongoing, action: string, on = false): Promise<unknown> =>
  inbox.inboxAsk(c.account, 'call-do', { call: c.ref, action, on });
const sendMedia = (c: Ongoing, kind: number, ms = 0, data?: Buffer): void =>
  inbox.inboxTell(c.account, 'call-media', {
    call: c.ref,
    kind,
    ms,
    ...(data ? { data: data.toString('base64') } : {}),
  });

function askTheirKey(c: Ongoing): void {
  const now = Date.now();
  if (now - c.askedAt < ASK_KEY_MS) return;
  c.askedAt = now;
  sendMedia(c, MEDIA.askKey);
}

function fromPage(c: Ongoing, type: number, body: Buffer): void {
  if (type === MEDIA.audio) sendMedia(c, type, 0, body);
  else if (type === MEDIA.askKey) askTheirKey(c);
  else if ((type === MEDIA.key || type === MEDIA.delta) && body.length > 4) {
    sendMedia(c, type, body.readUInt32LE(0), body.subarray(4));
  }
}

function onSignal(c: Ongoing, data: unknown): void {
  const { type, on } = (data || {}) as { type?: string; on?: boolean };
  if (type === 'muted') act(c, 'mute', on === true).catch(quiet('Báo tắt micro lỗi'));
  else if (type === 'camera') {
    act(c, 'camera', on === true).catch((err: Error) => {
      quiet('Bật tắt camera lỗi')(err);
      if (on) c.handle.signal({ type: 'refused' });
    });
  }
}

function track(
  c: Pick<Ongoing, 'account' | 'ref' | 'chat' | 'out'>,
  who: { name: string; avatar: string; video: boolean; owner?: string }
): Ongoing {
  const media = new MediaLink((type, body) => fromPage(call, type, body));
  const call: Ongoing = {
    ...c,
    media,
    askedAt: 0,
    handle: addCall({
      ref: c.ref,
      platform: 'whatsapp',
      account: c.account,
      nick: nickOf(c.account),
      chat: c.chat,
      ...who,
      link: {
        accept: () => act(call, 'answer').then(() => undefined),
        finish: (end) => finish(call, end),
        receive: (data) => onSignal(call, data),
      },
    }),
  };
  call.handle.signal({ type: 'media', key: media.key });
  ongoing.set(keyOf(c.account, c.ref), call);
  return call;
}

function drop(c: Ongoing): void {
  ongoing.delete(keyOf(c.account, c.ref));
  c.media.close();
}

// ---- Gọi đi ----

async function start(input: {
  account: string;
  chat: string;
  video: boolean;
  owner: string;
}): Promise<LiveCall> {
  const { account, chat, video, owner } = input;
  const chats = (await inbox.inboxChats(account)) as Array<{
    id: string;
    name: string;
    avatar: string;
    dm: boolean;
  }>;
  const to = chats.find((c) => c.id === chat);
  if (to && !to.dm) throw new Error('Chỉ gọi được cho từng người');
  const c = track(
    { account, ref: crypto.randomUUID(), chat, out: true },
    { name: to?.name || 'Người dùng WhatsApp', avatar: to?.avatar || '', video, owner }
  );
  // Bấm số mất vài giây, trang web theo dõi kết quả qua trạng thái cuộc gọi
  inbox.inboxAsk(account, 'call', { call: c.ref, chat, video }).catch((err: Error) => {
    drop(c);
    c.handle.end('failed', err.message);
  });
  return c.handle.view;
}

// ---- Gọi đến ----

const placeOf = (c: Ongoing) => ({
  platform: 'whatsapp' as const,
  tag: `${whatsappNicks.alertTag}_${c.account}_${c.chat}`,
  url: `/whatsapp/chat?acc=${encodeURIComponent(c.account)}&chat=${encodeURIComponent(c.chat)}`,
  ref: { c: c.chat },
});

function ring(account: string, ev: InboxCallEvent): void {
  const c = track(
    { account, ref: ev.call, chat: ev.chat || '', out: false },
    {
      name: ev.name || 'Người dùng WhatsApp',
      avatar: ev.avatar || '',
      video: ev.video === true,
    }
  );
  if (!getNotificationSettings().notifyDm) return;
  pushIncomingCall(c.handle.view, placeOf(c));
}

/** Thay thông báo "Đang gọi" bằng cuộc gọi nhỡ, để mở điện thoại ra là thấy */
function tellMissed(c: Ongoing): void {
  if (!getNotificationSettings().notifyDm) return;
  const { view } = c.handle;
  pushCallNote(view, view.video ? '📹 Cuộc gọi video nhỡ' : '📞 Cuộc gọi thoại nhỡ', placeOf(c));
}

// ---- Hết cuộc gọi ----

async function finish(c: Ongoing, end: CallEnd): Promise<void> {
  drop(c);
  const missed = end === 'missed' && !c.out;
  if (missed) tellMissed(c);
  // Đổ chuông mãi không ai nghe thì bên gọi tự tắt
  await act(c, missed ? 'miss' : 'hangup');
}

function onEvent(account: string, ev: InboxCallEvent): void {
  if (ev.step === 'incoming') return ring(account, ev);
  const c = ongoing.get(keyOf(account, ev.call));
  if (!c) return;
  const { handle } = c;
  switch (ev.step) {
    case 'ringing':
      if (handle.view.phase === 'calling') handle.update({ phase: 'ringing' });
      break;
    case 'accepted':
      if (handle.view.phase !== 'talking') handle.update({ phase: 'connecting' });
      break;
    case 'ready':
      handle.update({ phase: 'talking' });
      handle.signal({ type: 'ready' });
      break;
    case 'muted':
      handle.signal({ type: 'muted', on: ev.on === true });
      break;
    case 'video':
      handle.update({ video: true });
      break;
    case 'refused':
      handle.signal({ type: 'refused' });
      break;
    case 'ended': {
      const end = ENDS.has(ev.end as CallEnd) ? (ev.end as CallEnd) : 'hangup';
      drop(c);
      handle.end(end, ev.note);
      if (end === 'missed' && !c.out) tellMissed(c);
    }
  }
}

function onMedia(account: string, ev: InboxCallEvent): void {
  const c = ongoing.get(keyOf(account, ev.call));
  if (!c) return;
  if (ev.kind === MEDIA.askKey) return c.media.askKey();
  const data = Buffer.from(ev.data || '', 'base64');
  if (ev.kind === MEDIA.audio) c.media.sendAudio(data);
  else if (!c.media.sendVideo(ev.kind === MEDIA.key, ev.ms || 0, data, ev.turn)) askTheirKey(c);
}

export function registerWhatsAppCalls(): void {
  registerCallDriver('whatsapp', { start });
  setWhatsAppCallHook((account, ev) => {
    if (ev?.event === 'call-media') onMedia(account, ev);
    else if (ev) onEvent(account, ev);
    else {
      // Chương trình tin nhắn của nick vừa dừng
      for (const c of [...ongoing.values()].filter((x) => x.account === account)) {
        drop(c);
        c.handle.end('failed', 'Phần tin nhắn WhatsApp vừa dừng');
      }
    }
  });
}

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  aiHasDraft,
  aiIncoming,
  aiOutgoing,
  registerAiChannel,
  type AiLine,
  type AiPlatform,
} from '../ai/aiReply';
import { registerChatSwitch } from '../autoReply/chatSwitch';
import {
  createAutoReplyEngine,
  type AutoReplySnapshot,
  type MsgId,
  type OutgoingPart,
  type PeerAutoReplyState,
} from '../autoReply/engine';
import {
  collectIds,
  createNewsReader,
  createNickGuard,
  createSerial,
  escapeHtml,
  matchAuto,
  readEncrypted,
  sendParts,
  splitText,
  wait,
  withFileLabel,
  writeEncrypted,
} from '../autoReply/plainSend';
import { env } from '../config/env';
import type { UploadedFile } from '../facebook/facebookService';
import type { AutoReplySettingsDoc } from '../types';
import type { InboxMessage, NickInbox } from './nickInbox';

/**
 * Tự động trả lời và phản hồi AI cho tin riêng của nick Instagram, Threads và WhatsApp. Không có nút bấm nên
 * menu gửi dạng danh sách số. Chỉ chạy với nick được bật riêng.
 */
export const nickAutoReplyTiming = {
  /** Chờ lịch sử của khách mới về đủ rồi mới xét có phải khách mới không */
  settle: 1_500,
  change: 800,
  fresh: 60_000,
  /** Khoảng cách tối thiểu giữa hai tin tự gửi của một nick */
  nickGap: 4_000,
  nickPause: 30 * 60_000,
};

export interface NickAutoReplyOptions {
  platform: AiPlatform;
  name: string;
  inbox: NickInbox;
  list: () => Array<{ id: string; name: string; note: string }>;
  /** Người gửi này là một nick khác của mình: hai bên đều tự trả lời thì lặp mãi */
  isOurs: (uid: string) => boolean;
}

/** WhatsApp dùng thêm mã ẩn dạng lid-123 */
export const senderUid = (sender: string): string => /_((?:lid-)?\d+):/.exec(sender)?.[1] || '';

export function createNickAutoReply(opt: NickAutoReplyOptions) {
  const { platform, name, inbox } = opt;
  const settingsFile = path.join(env.dataDir, `${platform}-auto-reply.enc`);
  const stateFile = path.join(env.dataDir, `${platform}-auto-reply-state.enc`);
  const guard = createNickGuard(nickAutoReplyTiming);
  const serial = createSerial();
  const { takeNew } = createNewsReader();
  const changeTimers = new Map<string, NodeJS.Timeout>();
  let startedAt = 0;

  const label = (id: string): string => {
    const r = opt.list().find((x) => x.id === id);
    return r?.note || r?.name || name;
  };
  const chatUrl = (id: string, chat: string): string =>
    `/${platform}/chat?acc=${encodeURIComponent(id)}&chat=${encodeURIComponent(chat)}`;
  const match = (m: InboxMessage) => matchAuto({ id: m.id, text: m.text, at: m.ts });

  const read = async (id: string, chat: string): Promise<InboxMessage[]> =>
    ((await inbox.inboxMessages(id, chat, 0, '')) as InboxMessage[]).filter(
      (m) => m.kind !== 'notice' && m.status !== 'failed'
    );

  async function sendOne(
    id: string,
    chat: string,
    text: string,
    file?: UploadedFile
  ): Promise<string> {
    const res = (await inbox.inboxSend(id, { chat, text, replyTo: '', file })) as InboxMessage;
    if (res.status === 'failed') throw new Error(res.error || `${name} không nhận tin`);
    return res.id;
  }

  const sendAuto = (
    id: string,
    chat: string,
    part: OutgoingPart,
    onSent: (ids: MsgId[]) => void
  ): Promise<void> =>
    guard.run(id, async (turn) => {
      const send = async (text: string, file?: UploadedFile): Promise<string> => {
        await turn();
        return sendOne(id, chat, text, file);
      };
      await sendParts(
        part,
        onSent,
        { file: (file) => send('', file), text: (text) => send(text) },
        inbox.maxText
      );
    });

  const engine = createAutoReplyEngine({
    tag: `[${name} AutoReply]`,
    optIn: true,
    excludeByName: true,
    keepIds: 60,
    store: {
      loadSettings: () => readEncrypted(settingsFile),
      saveSettings: (settings) => writeEncrypted(settingsFile, settings),
      loadState() {
        const saved = readEncrypted<{
          peers: Record<string, PeerAutoReplyState>;
          sends: Record<string, number[]>;
        }>(stateFile);
        guard.load(saved?.sends);
        return saved?.peers || null;
      },
      saveState: (peers) => writeEncrypted(stateFile, { peers, sends: guard.dump() }),
    },
    maxAgeMs: () => 3 * 60_000,
    minDelaySec: () => 5,
    nick: label,
    isArchived: () => false,
    recent: async (id, chat, limit) =>
      (await read(id, chat))
        .map((m) => ({ mine: m.mine, at: m.ts, isAuto: match(m) }))
        .reverse()
        .slice(0, limit),
    typing: async () => undefined,
    send: sendAuto,
    pushTarget: (id, chat) => ({ conversationId: '', accountId: id, url: chatUrl(id, chat) }),
    isBlocked: (error) => /giới hạn|đang chặn|rate.?limit|spam|blocked/i.test(error),
  });
  registerChatSwitch(platform, engine);

  registerAiChannel(platform, {
    label: name,
    accounts: () =>
      opt.list().map((r) => ({ id: r.id, name: label(r.id), ready: inbox.inboxReady(r.id) })),
    history: async (id, chat, limit) =>
      (await read(id, chat)).slice(-limit).map((m): AiLine => ({
        id: m.id,
        mine: m.mine,
        auto: engine.isAuto(id, chat, match(m)),
        at: m.ts,
        text: withFileLabel(m.text, [m.kind]),
        ...(m.kind === 'audio' && m.media
          ? {
              voice: {
                key: `${platform}:${id}:${m.id}`,
                load: async () => {
                  const file = await inbox.inboxMedia(id, m.media!);
                  return fs.readFile(file.path);
                },
              },
            }
          : {}),
      })),
    async send(id, chat, text, approved) {
      // Chủ nick tự bấm gửi thì như nhắn tay, không tính vào giới hạn tự gửi
      if (approved) {
        const ids: string[] = [];
        for (const piece of splitText(text, inbox.maxText))
          ids.push(await sendOne(id, chat, piece));
        return ids;
      }
      return collectIds((onSent) =>
        sendAuto(id, chat, { html: escapeHtml(text), attachments: [], buttons: [] }, onSent)
      );
    },
    busy: engine.isBusy,
    url: chatUrl,
  });

  /** Có tin gửi đi mà không phải máy gửi, tức là chủ nick vừa tự rep */
  function noticeReplies(id: string, chat: string, list: InboxMessage[]): void {
    for (const m of takeNew(`${id}|${chat}`, startedAt, list, (x) => x.ts)) {
      if (!m.mine || !engine.knows(id, chat)) continue;
      // Tin gửi từ trước thì noteManualAt ghi theo đúng giờ của nó
      if (Date.now() - m.ts <= nickAutoReplyTiming.fresh) engine.manual(id, chat, match(m));
    }
  }

  function onMessage(id: string, chat: string, m: InboxMessage): void {
    if (m.call) return; // Khách gọi thì chủ nick tự gọi lại, không để máy trả lời thay
    const ours = opt.isOurs(senderUid(m.sender));
    if (!ours) aiIncoming(platform, id, chat, { name: m.senderName || 'Khách', at: m.ts });
    const enabled = engine.isEnabled(id);
    if (!enabled && !engine.knows(id, chat)) return;
    void serial(`${id}|${chat}`, async () => {
      let earlier: InboxMessage[] | null = null;
      if (enabled) {
        await wait(nickAutoReplyTiming.settle);
        const list = await read(id, chat).catch(() => null);
        if (list) noticeReplies(id, chat, list);
        earlier = list && list.filter((x) => x.id !== m.id && x.ts <= m.ts);
        // Chủ đã tự rep trước tin này, kể cả lúc worker tắt: để menu không chen vào giữa câu chuyện
        const replied = [...(earlier || [])]
          .reverse()
          .find((x) => x.mine && !engine.isAuto(id, chat, match(x)));
        if (replied) engine.noteManualAt(id, chat, replied.ts);
      }
      await engine.incoming({
        accountId: id,
        chatId: chat,
        text: m.text,
        hasPhoto: m.kind === 'image',
        at: m.ts,
        describe: async () =>
          ours ? null : { peerName: m.senderName || 'bạn', username: senderUid(m.sender) || null },
        async olderAt() {
          if (!earlier) throw new Error('Chưa đọc được tin cũ');
          const last = earlier.at(-1);
          if (!last && !inbox.inboxHasHistory(id)) throw new Error('Chưa có tin cũ để đối chiếu');
          return last ? last.ts : null;
        },
      });
    }).catch((err) =>
      console.warn(`[${name} AutoReply] Lỗi xử lý tin của khách:`, (err as Error).message)
    );
  }

  function onChange(id: string, chat: string): void {
    const forAi = aiHasDraft(platform, id, chat);
    if (!forAi && (!engine.isEnabled(id) || !engine.knows(id, chat))) return;
    const key = `${id}|${chat}`;
    if (changeTimers.has(key)) return;
    changeTimers.set(
      key,
      setTimeout(() => {
        changeTimers.delete(key);
        void read(id, chat)
          .then((list) => {
            const last = list.at(-1);
            if (last?.mine && aiHasDraft(platform, id, chat)) aiOutgoing(platform, id, chat, last);
            if (engine.isEnabled(id)) noticeReplies(id, chat, list);
          })
          .catch(() => undefined);
      }, nickAutoReplyTiming.change)
    );
  }

  return {
    snapshot: (): AutoReplySnapshot => engine.snapshot(),
    save(raw: unknown): AutoReplySettingsDoc {
      const doc = (raw && typeof raw === 'object' ? raw : {}) as Partial<AutoReplySettingsDoc>;
      if (!doc.defaultRule || typeof doc.defaultRule !== 'object') throw new Error('Thiếu cài đặt');
      const known = new Set(opt.list().map((a) => a.id));
      return engine.applySettings({
        defaultRule: doc.defaultRule,
        byAccount: Object.fromEntries(
          Object.entries(doc.byAccount || {}).filter(([id]) => known.has(id))
        ),
        updatedAt: Date.now(),
      });
    },
    start(): void {
      startedAt = Date.now();
      engine.load();
      inbox.setInboxListener({ onMessage, onChange });
    },
    stop(): void {
      inbox.setInboxListener(null);
      for (const t of changeTimers.values()) clearTimeout(t);
      changeTimers.clear();
      engine.stop();
    },
  };
}
export type NickAutoReply = ReturnType<typeof createNickAutoReply>;

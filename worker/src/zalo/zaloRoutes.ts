import { Router, type Request, type Response } from 'express';
import { readFile, readMentions } from '../inbox/inboxRoutes';
import {
  checkZaloAccount,
  listZaloAccounts,
  loginZalo,
  noteZaloAccount,
  removeZaloAccount,
} from './zaloAccounts';
import {
  deleteZaloChat,
  deleteZaloMessage,
  flagZaloChat,
  isZaloLocked,
  lockZaloHidden,
  openZaloChat,
  reactZalo,
  readZalo,
  reconnectZalo,
  removeZaloMessage,
  sendZalo,
  unlockZaloHidden,
  waitForZaloEvents,
  zaloChats,
  zaloContacts,
  zaloMessages,
  zaloPresence,
  type ZaloMute,
} from './zaloChat';
import { getZaloAutoReply, saveZaloAutoReply } from './zaloAutoReply';
import {
  addFriendBatch,
  controlFriendQueue,
  dropFriendItems,
  listFriendQueues,
  type FriendQueueAction,
} from './zaloFriendQueue';
import { acceptZaloFriend, addZaloFriend, findZaloPerson } from './zaloFriends';
import { zaloGroupMembers, zaloGroups, zaloPeople, zaloTagList } from './zaloGroups';
import {
  controlZaloPost,
  keepMessageFile,
  listZaloPosts,
  readZaloPost,
  saveZaloPost,
  type NewZaloPost,
  type ZaloPostAction,
} from './zaloPosts';
import { cancelZaloQr, startZaloQr, zaloQrStatus } from './zaloQr';

const MUTES: ZaloMute[] = ['1h', '4h', '8am', 'forever', 'off'];
const QUEUE_ACTIONS: FriendQueueAction[] = ['pause', 'resume', 'retry', 'clear'];
const POST_ACTIONS: ZaloPostAction[] = ['pause', 'resume', 'now', 'retry', 'stop', 'delete'];
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function createZaloRouter(): Router {
  const router = Router();
  const handle =
    (fn: (req: Request) => unknown) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        res.json({ ok: true, result: (await fn(req)) ?? null });
      } catch (err) {
        res.status(400).json({ ok: false, error: (err as Error).message });
      }
    };

  router.get(
    '/accounts',
    handle(() => listZaloAccounts())
  );
  router.post(
    '/login',
    handle((req) =>
      loginZalo({
        id: str(req.body?.id),
        raw: str(req.body?.raw),
        note: str(req.body?.note),
      })
    )
  );
  router.post(
    '/qr/start',
    handle((req) => startZaloQr(str(req.body?.id), str(req.body?.note)))
  );
  router.post(
    '/qr/status',
    handle((req) => zaloQrStatus(str(req.body?.job)))
  );
  router.post(
    '/qr/cancel',
    handle((req) => cancelZaloQr(str(req.body?.job)))
  );
  router.post(
    '/check',
    handle((req) => checkZaloAccount(str(req.body?.id)))
  );
  router.post(
    '/note',
    handle((req) => noteZaloAccount(str(req.body?.id), str(req.body?.note)))
  );
  router.post(
    '/delete',
    handle((req) => removeZaloAccount(str(req.body?.id)))
  );

  // Kết bạn qua số điện thoại
  router.post(
    '/friend/find',
    handle((req) => findZaloPerson(str(req.body?.id), str(req.body?.phone)))
  );
  router.post(
    '/friend/add',
    handle((req) => addZaloFriend(str(req.body?.id), str(req.body?.uid), str(req.body?.message)))
  );
  router.post(
    '/friend/accept',
    handle((req) => acceptZaloFriend(str(req.body?.id), str(req.body?.uid)))
  );
  router.get(
    '/friend/queue',
    handle(() => listFriendQueues())
  );
  router.post(
    '/friend/queue/add',
    handle((req) =>
      addFriendBatch({
        id: str(req.body?.id),
        phones: strings(req.body?.phones),
        message: str(req.body?.message),
        minMinutes: Number(req.body?.minMinutes),
        maxMinutes: Number(req.body?.maxMinutes),
      })
    )
  );
  router.post(
    '/friend/queue/control',
    handle((req) => {
      const action = QUEUE_ACTIONS.find((a) => a === req.body?.action);
      if (!action) throw new Error('Lệnh không hợp lệ');
      return controlFriendQueue(str(req.body?.id), action);
    })
  );
  router.post(
    '/friend/queue/drop',
    handle((req) => dropFriendItems(str(req.body?.id), strings(req.body?.items)))
  );

  // Quét thành viên nhóm
  router.get(
    '/groups',
    handle((req) => zaloGroups(str(req.query.id)))
  );
  router.get(
    '/groups/members',
    handle((req) => zaloGroupMembers(str(req.query.id), str(req.query.chat)))
  );

  // Đăng bài và chia sẻ tin vào nhiều nhóm
  router.get(
    '/posts',
    handle(() => listZaloPosts())
  );
  router.get(
    '/posts/one',
    handle((req) => readZaloPost(str(req.query.post)))
  );
  router.post(
    '/posts/save',
    handle((req) => {
      const from = (req.body?.from || null) as Record<string, unknown> | null;
      if (from && isZaloLocked(str(from.id), str(from.chat), str(from.key))) {
        throw new Error('Cuộc trò chuyện này đang ẩn. Mở tab Ẩn và nhập mã PIN trước.');
      }
      return saveZaloPost((req.body || {}) as NewZaloPost);
    })
  );
  router.post(
    '/posts/control',
    handle((req) => {
      const action = POST_ACTIONS.find((a) => a === req.body?.action);
      if (!action) throw new Error('Lệnh không hợp lệ');
      return controlZaloPost(str(req.body?.post), action, str(req.body?.target));
    })
  );

  // Tự động trả lời
  router.get(
    '/auto-reply',
    handle(() => getZaloAutoReply())
  );
  router.post(
    '/auto-reply/settings',
    handle((req) => saveZaloAutoReply(req.body?.settings))
  );

  /** Các lệnh lên một cuộc trò chuyện: đang ẩn thì phải kèm chìa khóa lấy được khi nhập đúng mã PIN */
  const onChat = (fn: (req: Request) => unknown) =>
    handle((req) => {
      const { id, chat, key } = (req.method === 'GET' ? req.query : req.body || {}) as Record<
        string,
        unknown
      >;
      if (isZaloLocked(str(id), str(chat), str(key))) {
        throw new Error('Cuộc trò chuyện này đang ẩn. Mở tab Ẩn và nhập mã PIN trước.');
      }
      return fn(req);
    });

  // Tin nhắn
  router.get(
    '/chat/events',
    handle((req) =>
      waitForZaloEvents(
        Number(req.query.since) || 0,
        str(req.query.boot),
        (fn) => void req.res?.once('close', fn),
        req.query.wait !== '0'
      )
    )
  );
  router.get(
    '/chat/chats',
    handle((req) => zaloChats(str(req.query.id), str(req.query.key)))
  );
  router.post(
    '/chat/unlock',
    handle((req) => unlockZaloHidden(str(req.body?.id), str(req.body?.pin)))
  );
  router.post(
    '/chat/lock',
    handle((req) => lockZaloHidden(str(req.body?.key)))
  );
  router.get(
    '/chat/messages',
    onChat((req) =>
      zaloMessages(
        str(req.query.id),
        str(req.query.chat),
        Number(req.query.before) || 0,
        str(req.query.beforeId)
      )
    )
  );
  router.get(
    '/chat/presence',
    handle((req) => {
      const [id, chat, key] = [str(req.query.id), str(req.query.chat), str(req.query.key)];
      return zaloPresence(id, isZaloLocked(id, chat, key) ? '' : chat);
    })
  );
  router.get(
    '/chat/contacts',
    handle((req) => zaloContacts(str(req.query.id)))
  );
  router.post(
    '/chat/open',
    onChat((req) => openZaloChat(str(req.body?.id), str(req.body?.chat)))
  );
  router.post(
    '/chat/reconnect',
    handle((req) => reconnectZalo(str(req.body?.id)))
  );
  router.get(
    '/chat/people',
    onChat((req) => zaloPeople(str(req.query.id), str(req.query.chat), req.query.full === '1'))
  );
  router.get(
    '/chat/members',
    onChat((req) => zaloTagList(str(req.query.id), str(req.query.chat)))
  );
  router.post(
    '/chat/send',
    onChat((req) => {
      const text = String(req.body?.text ?? '');
      const mentions = readMentions(req.body?.mentions, text).filter((m) => /^\d+$/.test(m.id));
      return sendZalo(str(req.body?.id), {
        chat: str(req.body?.chat),
        text,
        replyTo: str(req.body?.replyTo),
        ...(mentions.length ? { mentions } : {}),
        ...(req.body?.file ? { file: readFile(req.body.file) } : {}),
      });
    })
  );
  // Cất tệp của tin vào Kho nội dung
  router.post(
    '/chat/keep',
    onChat((req) =>
      keepMessageFile({
        id: str(req.body?.id),
        chat: str(req.body?.chat),
        message: str(req.body?.message),
      })
    )
  );
  router.post(
    '/chat/react',
    onChat((req) =>
      reactZalo(str(req.body?.id), str(req.body?.chat), str(req.body?.message), str(req.body?.emoji))
    )
  );
  router.post(
    '/chat/remove',
    onChat((req) =>
      removeZaloMessage(
        str(req.body?.id),
        str(req.body?.chat),
        str(req.body?.message),
        req.body?.all === true
      )
    )
  );
  router.post(
    '/chat/delete-message',
    onChat((req) => deleteZaloMessage(str(req.body?.id), str(req.body?.chat), str(req.body?.message)))
  );
  router.post(
    '/chat/delete-chat',
    onChat((req) => deleteZaloChat(str(req.body?.id), str(req.body?.chat)))
  );
  router.post(
    '/chat/flag',
    onChat((req) =>
      flagZaloChat(str(req.body?.id), str(req.body?.chat), {
        pinned: bool(req.body?.pinned),
        hidden: bool(req.body?.hidden),
        blocked: bool(req.body?.blocked),
        unread: bool(req.body?.unread),
        mute: MUTES.find((m) => m === req.body?.mute),
      })
    )
  );
  router.post(
    '/chat/read',
    onChat((req) => readZalo(str(req.body?.id), str(req.body?.chat), req.body?.seen === true))
  );
  return router;
}

import { Router, type Request, type Response } from 'express';
import { editChat, getChat, isBookReady, latestMessages, listChats } from './chatBook';
import { loadDialogs } from './chatBookStart';
import { groupMembers } from './groupMembers';
import { localVault } from '../db/localStore';

const text = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
const MAX_NOTE = 5_000;

const handle =
  (work: (req: Request) => unknown) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      res.json({ ok: true, result: (await work(req)) ?? null });
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  };

function accountOf(req: Request): string {
  const id = text(req.query.account);
  if (!localVault.getById(id)) throw new Error('Không thấy nick này');
  return id;
}

/** Web đọc tin Telegram thẳng từ điện thoại, xem chatBook.ts */
export function createChatBookRouter(): Router {
  const router = Router();
  router.get(
    '/chats',
    handle((req) => listChats(text(req.query.account)))
  );
  router.get(
    '/chat',
    handle((req) => getChat(text(req.query.id)))
  );
  router.get(
    '/messages',
    handle((req) => latestMessages(text(req.query.chat)))
  );
  router.get(
    '/dialogs',
    handle((req) => loadDialogs(accountOf(req)))
  );
  router.get(
    '/members',
    handle((req) =>
      groupMembers(
        accountOf(req),
        text(req.query.chat),
        text(req.query.q),
        Math.max(0, Math.floor(Number(req.query.offset)) || 0)
      )
    )
  );
  // Ghi chú, và đặt lại số chưa đọc khi mở bằng "Xem ẩn"
  router.post(
    '/chat',
    handle((req) => {
      if (!isBookReady()) throw new Error('Danh sách đang được lập, thử lại sau ít phút');
      const { id, note, unreadCount } = (req.body || {}) as Record<string, unknown>;
      const count = Number(unreadCount);
      editChat(text(id), {
        ...(typeof note === 'string' ? { note: note.slice(0, MAX_NOTE) } : {}),
        ...(Number.isInteger(count) && count >= 0 && unreadCount !== null
          ? { unreadCount: count }
          : {}),
        updatedAt: Date.now(),
      });
      return getChat(text(id));
    })
  );
  return router;
}

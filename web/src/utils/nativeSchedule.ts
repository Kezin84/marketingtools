import { ref } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import type { NativeScheduledItem } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { sayMoment } from '@/utils/postCalendar';
import { postRunApi } from '@/utils/postRunApi';

/** Bài hẹn nằm trên Telegram: lấy về, đăng ngay, xoá. */
export function useNativeSchedule() {
  const accounts = useAccountsStore();
  const confirm = useConfirmStore();
  const toast = useToastStore();
  const loading = ref(false);
  const busy = ref<string | null>(null);
  const removing = ref(false);

  const setItems = (id: string, items: NativeScheduledItem[]): void => {
    accounts.nativeScheduledByAccount = { ...accounts.nativeScheduledByAccount, [id]: items };
  };
  const itemsOf = (id: string): NativeScheduledItem[] =>
    accounts.nativeScheduledByAccount[id] || [];

  /** Telegram chỉ cho hỏi từng nhóm một. */
  async function sync(accountId: string, chatId: string, chatTitle: string): Promise<void> {
    loading.value = true;
    try {
      const res = await dispatchWorkerCommand<{ count: number; items?: NativeScheduledItem[] }>(
        'fetch_native_scheduled',
        { chatId, chatTitle },
        accountId
      );
      if (Array.isArray(res.items)) {
        setItems(
          accountId,
          [...itemsOf(accountId).filter((i) => i.chatId !== chatId), ...res.items].sort(
            (a, b) => a.scheduleDate - b.scheduleDate
          )
        );
      }
      toast.success(
        res.count
          ? `${chatTitle}: có ${res.count} bài đang hẹn.`
          : `${chatTitle}: chưa hẹn bài nào.`
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      loading.value = false;
    }
  }

  async function sendNow(i: NativeScheduledItem): Promise<void> {
    if (busy.value) return;
    busy.value = i.id;
    try {
      await dispatchWorkerCommand(
        'send_native_now',
        { chatId: i.chatId, messageIds: [i.telegramMsgId] },
        i.accountId
      );
      setItems(
        i.accountId,
        itemsOf(i.accountId).filter((x) => x.id !== i.id)
      );
      toast.success(`Đã đăng vào ${i.chatTitle}.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      busy.value = null;
    }
  }

  /** Dời giờ hẹn, các nhóm vẫn cách nhau như cũ */
  async function move(items: NativeScheduledItem[], by: number): Promise<boolean> {
    if (!items.length || loading.value) return false;
    loading.value = true;
    const spots = new Map<string, NativeScheduledItem[]>();
    for (const i of items) {
      const key = `${i.accountId}|${i.chatId}|${i.scheduleDate}`;
      spots.set(key, [...(spots.get(key) || []), i]);
    }
    let failed = 0;
    let why = '';
    for (const list of spots.values()) {
      const [i] = list;
      try {
        const fresh = await postRunApi.move(
          i!.accountId,
          i!.chatId,
          i!.chatTitle,
          list.map((x) => x.telegramMsgId),
          Math.round(i!.scheduleDate + by / 1000)
        );
        setItems(i!.accountId, [
          ...itemsOf(i!.accountId).filter((x) => x.chatId !== i!.chatId),
          ...fresh,
        ]);
      } catch (err) {
        failed++;
        why =
          err instanceof WorkerOutdatedError
            ? 'Điện thoại chưa có phần đổi giờ. Cài gói cập nhật mới rồi thử lại.'
            : (err as Error).message;
        if (err instanceof WorkerOutdatedError) break;
      }
    }
    loading.value = false;
    if (failed) toast.error(spots.size > 1 ? `${failed} nhóm chưa đổi được giờ. ${why}` : why);
    else toast.success(`Đã chuyển sang ${sayMoment(items[0]!.scheduleDate * 1000 + by)}.`);
    return !failed;
  }

  async function remove(items: NativeScheduledItem[]): Promise<void> {
    if (!items.length || removing.value) return;
    const one = items.length === 1 ? items[0]! : null;
    const chats = new Set(items.map((i) => i.chatId)).size;
    const ok = await confirm.ask({
      title: one ? 'Xoá bài hẹn này?' : `Xoá ${items.length} bài hẹn?`,
      message: one
        ? `Bài hẹn trong ${one.chatTitle} sẽ không đăng nữa.`
        : `${items.length} bài hẹn ở ${chats} nhóm sẽ không đăng nữa.`,
      detail: 'Bài bị gỡ khỏi Telegram, không lấy lại được.',
      confirmText: one ? 'Xoá bài' : `Xoá ${items.length} bài`,
      variant: 'danger',
    });
    if (!ok) return;
    removing.value = true;
    let done = 0;
    let failed = 0;
    let why = '';
    try {
      for (const id of new Set(items.map((i) => i.accountId))) {
        const mine = items.filter((i) => i.accountId === id);
        const byChat = new Map<string, number[]>();
        for (const i of mine)
          byChat.set(i.chatId, [...(byChat.get(i.chatId) || []), i.telegramMsgId]);
        const groups = [...byChat].map(([chatId, messageIds]) => ({ chatId, messageIds }));
        try {
          if (groups.length === 1) {
            await dispatchWorkerCommand('delete_native_scheduled', groups[0]!, id);
            const gone = new Set(mine.map((i) => i.id));
            setItems(
              id,
              itemsOf(id).filter((x) => !gone.has(x.id))
            );
            done += mine.length;
          } else {
            const res = await dispatchWorkerCommand<{ deletedKeys?: string[] }>(
              'delete_all_native_scheduled',
              { groups },
              id,
              Math.max(45_000, groups.length * 3_500)
            );
            const gone = new Set(res.deletedKeys || []);
            setItems(
              id,
              itemsOf(id).filter((x) => !gone.has(`${x.chatId}__${x.telegramMsgId}`))
            );
            done += gone.size;
            failed += Math.max(0, mine.length - gone.size);
          }
        } catch (err) {
          failed += mine.length;
          why = (err as Error).message;
        }
      }
      if (!failed) toast.success(`Đã xoá ${done} bài hẹn.`);
      else if (done) toast.info(`Đã xoá ${done} bài, còn ${failed} bài chưa xoá được.`);
      else toast.error(why || 'Chưa xoá được bài hẹn.');
    } finally {
      removing.value = false;
    }
  }

  return { loading, busy, removing, sync, sendNow, move, remove };
}

import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { useZaloStore } from '@/stores/zalo';
import { useToastStore } from '@/stores/toast';
import { createPersonalChat, type PersonalChatRow } from '@/utils/personalChat';
import { zaloChatApi, type ZaloChatState, type ZaloFlagPatch } from '@/utils/zaloApi';

/** Tin nhắn của các nick Zalo. */
export const useZaloChatStore = defineStore('zaloChat', () => {
  const zalo = useZaloStore();
  const toast = useToastStore();
  const reconnecting = ref('');
  let phases = '';
  let boot = '';

  const chat = createPersonalChat<ZaloChatState>({
    api: zaloChatApi,
    stickers: 'zalo',
    nickName: (id) => {
      const a = zalo.accounts.find((x) => x.id === id);
      return a?.note || a?.name || 'Nick Zalo';
    },
    path: '/zalo/chat',
    alertTag: 'zalo',
    tooBig: 'Mỗi tệp gửi qua Zalo tối đa 25 MB',
    hiddenPollMs: 10_000,
    // Nhóm ít tin thì worker phải hỏi Zalo để kéo thêm tin cũ
    autoWarm: (row) => row.dm,
    // Thêm, xóa nick hoặc nick đổi trạng thái: tải lại tên, ảnh và tình trạng đăng nhập
    onEvents: ({ states, boot: now }) => {
      // Worker chạy lại thì mất hết chìa khóa, phải nhập mã PIN lại
      if (boot && boot !== now) lock();
      boot = now;
      const next = JSON.stringify(Object.entries(states).map(([id, s]) => [id, s.phase]));
      if (next === phases) return;
      phases = next;
      void zalo.load();
    },
  });

  /** Nick không nhận được tin và phải tự tay xử lý */
  const troubles = computed(() =>
    chat.enabledIds.value
      .filter((id) => ['logged_out', 'error'].includes(chat.states.value[id].phase))
      .map((id) => ({
        id,
        name: chat.nickName(id),
        error: chat.states.value[id].error,
        expired: zalo.accounts.find((a) => a.id === id)?.status === 'expired',
      }))
  );

  async function reconnect(id: string): Promise<void> {
    reconnecting.value = id;
    try {
      await zaloChatApi.reconnect(id);
    } finally {
      reconnecting.value = '';
      chat.nudge();
    }
  }

  /** Mở cuộc trò chuyện từ danh bạ, kể cả khi chưa nhắn lần nào */
  async function open(account: string, chatId: string): Promise<void> {
    await zaloChatApi.open(account, chatId);
    await chat.loadChats(account);
    chat.select({ account, chat: chatId });
  }

  /** Chạy một lệnh lên cuộc trò chuyện rồi tải lại danh sách của nick đó */
  async function change(
    account: string,
    fn: () => Promise<unknown>,
    done: string
  ): Promise<boolean> {
    try {
      await fn();
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
    toast.success(done);
    await chat.loadChats(account).catch(() => {});
    return true;
  }
  const isActive = (row: PersonalChatRow): boolean =>
    chat.activeKey.value === `${row.account}|${row.id}`;

  // ---- Trò chuyện ẩn ----

  /** Các nick đã nhập đúng mã PIN, mỗi nick một mã riêng */
  const unlocked = ref<string[]>([]);
  const isUnlocked = (account: string): boolean => unlocked.value.includes(account);
  const hasHidden = (account: string): boolean =>
    chat.states.value[account]?.hasHidden ??
    (chat.chats.value[account] || []).some((c) => c.hidden);

  async function unlock(account: string, pin: string): Promise<void> {
    await zaloChatApi.unlock(account, pin);
    await chat.loadChats(account).catch(() => {});
    if (!isUnlocked(account)) unlocked.value = [...unlocked.value, account];
  }

  /** Khóa lại: đóng cuộc trò chuyện ẩn đang mở và bỏ tin khỏi màn hình. Không truyền gì = mọi nick */
  function lock(account?: string): void {
    const ids = unlocked.value.filter((id) => !account || id === account);
    if (ids.length === 0) return;
    const open = chat.activeRow.value;
    if (open?.hidden && ids.includes(open.account)) chat.select(null);
    unlocked.value = unlocked.value.filter((id) => !ids.includes(id));
    for (const id of ids) {
      zaloChatApi.lock(id);
      chat.chats.value = {
        ...chat.chats.value,
        [id]: (chat.chats.value[id] || []).filter((c) => !c.hidden),
      };
    }
  }

  // Đang mở mà bị ẩn, bị xóa ở nơi khác thì đóng lại, không để khung chat trống
  watch(chat.activeRow, (row, old) => {
    if (!row && old && isActive(old)) chat.select(null);
  });

  async function flag(row: PersonalChatRow, patch: ZaloFlagPatch, done: string): Promise<void> {
    // Đang mở thì số chưa đọc bị xóa ngay, nên phải đóng trước
    if (patch.unread && isActive(row)) chat.select(null);
    // Ẩn rồi thì chưa nhập mã PIN là không xem được nữa
    if (patch.hidden && isActive(row) && !isUnlocked(row.account)) chat.select(null);
    await change(row.account, () => zaloChatApi.flag(row.account, row.id, patch), done);
  }

  async function removeChat(row: PersonalChatRow): Promise<void> {
    const ok = await change(
      row.account,
      () => zaloChatApi.removeChat(row.account, row.id),
      'Đã xóa cuộc trò chuyện'
    );
    if (ok && isActive(row)) chat.select(null);
  }

  function stop(): void {
    lock();
    chat.stop();
    phases = '';
  }

  return {
    ...chat,
    troubles,
    reconnecting,
    reconnect,
    open,
    flag,
    hasHidden,
    isUnlocked,
    unlock,
    lock,
    removeChat,
    stop,
  };
});

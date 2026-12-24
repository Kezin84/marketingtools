import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useZaloStore } from '@/stores/zalo';
import { createPersonalChat, type PersonalChatState } from '@/utils/personalChat';
import { zaloChatApi } from '@/utils/zaloApi';

/** Tin nhắn của các nick Zalo. */
export const useZaloChatStore = defineStore('zaloChat', () => {
  const zalo = useZaloStore();
  const reconnecting = ref('');
  let phases = '';

  const chat = createPersonalChat<PersonalChatState>({
    api: zaloChatApi,
    nickName: (id) => {
      const a = zalo.accounts.find((x) => x.id === id);
      return a?.note || a?.name || 'Nick Zalo';
    },
    path: '/zalo/chat',
    alertTag: 'zalo',
    tooBig: 'Mỗi tệp gửi qua Zalo tối đa 25 MB',
    hiddenPollMs: 10_000,
    // Thêm, xóa nick hoặc nick đổi trạng thái: tải lại tên, ảnh và tình trạng đăng nhập
    onStates: (states) => {
      const now = JSON.stringify(Object.entries(states).map(([id, s]) => [id, s.phase]));
      if (now === phases) return;
      phases = now;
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

  function stop(): void {
    chat.stop();
    phases = '';
  }

  return { ...chat, troubles, reconnecting, reconnect, open, stop };
});

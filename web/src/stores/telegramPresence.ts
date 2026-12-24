import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { useInboxStore } from '@/stores/inbox';
import type { ConversationDoc } from '@/types';
import { callWorker, WorkerOutdatedError } from '@/utils/facebookApi';

interface ChatPresence {
  on: boolean;
  /** Ví dụ "Truy cập 5 phút trước", rỗng = không rõ */
  text: string;
  typing: boolean;
}

/** Worker trả lời từ bộ nhớ, mỗi nick chỉ hỏi Telegram 45 giây một lần. Hỏi dày để kịp thấy "đang nhập". */
const POLL_MS = 5_000;
const RETRY_MS = 30_000;
const OUTDATED_RETRY_MS = 5 * 60_000;
const MAX_CHATS = 150;

/** Trạng thái hoạt động của người đang chat trên Telegram, chỉ hỏi khi đang mở trang Inbox. */
export const useTelegramPresenceStore = defineStore('telegramPresence', () => {
  const inbox = useInboxStore();
  /** Các cuộc trò chuyện đang hiện trong danh sách */
  const listed = ref<ConversationDoc[]>([]);
  const viewing = ref(false);
  const map = ref<Record<string, ChatPresence>>({});
  let timer: number | null = null;
  let run = 0;

  const targets = computed(() => {
    const open = inbox.activeConversation;
    const all = open ? [open, ...listed.value] : listed.value;
    return [...new Map(all.map((c) => [c.id, c])).values()]
      .filter((c) => c.chatType === 'private')
      .slice(0, MAX_CHATS)
      .map(({ accountId, chatId }) => ({ accountId, chatId }));
  });
  const targetsKey = computed(() =>
    targets.value.map((t) => `${t.accountId}__${t.chatId}`).join('|')
  );

  const of = (convId: string): ChatPresence | undefined => map.value[convId];
  /** Dòng trạng thái ở đầu khung chat, text rỗng = không rõ */
  const activity = computed((): { text: string; on: boolean } => {
    const p = of(inbox.activeConversationId || '');
    if (p?.typing) return { text: 'Đang nhập...', on: true };
    return { text: p?.text || '', on: p?.on || false };
  });

  async function load(): Promise<void> {
    if (timer) window.clearTimeout(timer);
    timer = null;
    const mine = ++run;
    if (!viewing.value) return;
    let next = POLL_MS;
    if (!document.hidden && targets.value.length > 0) {
      try {
        const res = await callWorker<Record<string, ChatPresence>>(
          'telegram/presence',
          { items: targets.value },
          15_000
        );
        if (mine !== run) return;
        map.value = res;
      } catch (err) {
        if (mine !== run) return;
        map.value = {};
        next = err instanceof WorkerOutdatedError ? OUTDATED_RETRY_MS : RETRY_MS;
      }
    }
    timer = window.setTimeout(() => void load(), next);
  }

  function schedule(ms: number): void {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), ms);
  }
  // Danh sách đổi thứ tự liên tục khi có tin mới, gom lại một nhịp rồi mới hỏi
  watch(targetsKey, () => {
    if (viewing.value) schedule(300);
  });

  function setViewing(on: boolean): void {
    viewing.value = on;
    if (on) return void load();
    run++;
    if (timer) window.clearTimeout(timer);
    timer = null;
    map.value = {};
    listed.value = [];
  }

  return { listed, of, activity, setViewing };
});

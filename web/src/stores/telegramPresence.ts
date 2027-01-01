import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowReactive, watch } from 'vue';
import { useInboxStore } from '@/stores/inbox';
import type { ConversationDoc } from '@/types';
import { callWorker, WorkerOutdatedError } from '@/utils/facebookApi';
import { bookMode, openTelegramBook } from '@/utils/telegramBook';
import { createTypingBook, typingText, type Typer } from '@/utils/typing';

interface ChatPresence {
  on: boolean;
  /** Ví dụ "Truy cập 5 phút trước", rỗng = không rõ */
  text: string;
  typing: boolean;
}

/** Worker chỉ gửi câu chữ, đổi lại thành mốc thời gian. 0 = không rõ */
function activeAt(text: string): number {
  if (text === 'Vừa mới truy cập') return Date.now();
  const min = text.match(/^Truy cập (\d+) phút trước$/);
  if (min) return Date.now() - Number(min[1]) * 60_000;
  // "Truy cập lần cuối 22:43 25-12", giờ Việt Nam và không kèm năm
  const m = text.match(/^Truy cập lần cuối (\d+):(\d+)\D+(\d+)\D+(\d+)/);
  if (!m) return 0;
  const [hour, minute, day, month] = m.slice(1).map(Number);
  const year = new Date().getFullYear();
  const at = Date.UTC(year, month - 1, day, hour - 7, minute);
  return at > Date.now() + 60_000 ? Date.UTC(year - 1, month - 1, day, hour - 7, minute) : at;
}

/** Worker trả lời từ bộ nhớ, mỗi nick chỉ hỏi Telegram 45 giây một lần. Hỏi dày để kịp thấy "đang nhập". */
const POLL_MS = 5_000;
const RETRY_MS = 30_000;
const OUTDATED_RETRY_MS = 5 * 60_000;
const MAX_CHATS = 150;
/** Điện thoại bản cũ chỉ cho biết người kia đang gõ */
const SOMEONE: Typer[] = [{ id: '', name: '', avatar: '' }];

/** Trạng thái hoạt động của người đang chat trên Telegram, chỉ hỏi khi đang mở trang Inbox. */
export const useTelegramPresenceStore = defineStore('telegramPresence', () => {
  const inbox = useInboxStore();
  /** Các cuộc trò chuyện đang hiện trong danh sách */
  const listed = ref<ConversationDoc[]>([]);
  const viewing = ref(false);
  const map = ref<Record<string, ChatPresence>>({});
  /** Các cuộc đang mở trong khung chat, trang chia màn hình có nhiều khung */
  const open = shallowReactive(new Map<symbol, ConversationDoc>());
  const typing = createTypingBook();
  /** Điện thoại báo ngay ai đang gõ, không phải chờ lượt hỏi 5 giây một lần */
  const typingLive = ref(false);
  let closeBook: (() => void) | null = null;
  let timer: number | null = null;
  let run = 0;

  const targets = computed(() => {
    const active = inbox.activeConversation;
    const opened = [...(active ? [active] : []), ...open.values()];
    // Nhóm thì chỉ hỏi khi đang mở, để biết ai đang gõ
    const all = [...opened, ...listed.value.filter((c) => c.chatType === 'private')];
    return [...new Map(all.map((c) => [c.id, c])).values()]
      .filter((c) => c.chatType !== 'channel')
      .slice(0, MAX_CHATS)
      .map(({ accountId, chatId }) => ({ accountId, chatId }));
  });
  const targetsKey = computed(() =>
    targets.value.map((t) => `${t.accountId}__${t.chatId}`).join('|')
  );

  const of = (convId: string): ChatPresence | undefined => map.value[convId];
  /** Lần cuối hoạt động của người kia, 0 = không rõ */
  const lastActive = (convId: string): number => activeAt(of(convId)?.text || '');
  /** Nhóm và kênh có mã số âm */
  const isDm = (convId: string): boolean => !/_-\d+$/.test(convId);
  const typersOf = (convId = ''): Typer[] => {
    const now = typing.of(convId);
    if (now.length || (typingLive.value && bookMode.value === 'direct')) return now;
    return of(convId)?.typing ? SOMEONE : now;
  };
  const typingLine = (convId: string): string => typingText(typersOf(convId), isDm(convId));
  /** Khung chat báo cuộc đang mở, rời khung thì tự thôi */
  function useOpen(conv: () => ConversationDoc | null | undefined): void {
    const key = Symbol();
    watch(
      conv,
      (c) => {
        if (c) open.set(key, c);
        else open.delete(key);
      },
      { immediate: true }
    );
    onScopeDispose(() => open.delete(key));
  }
  /** Dòng trạng thái ở đầu khung chat, text rỗng = không rõ */
  const activityOf = (convId = ''): { text: string; on: boolean } => {
    const p = of(convId);
    const typers = typersOf(convId);
    if (typers.length) return { text: typingText(typers, isDm(convId)), on: true };
    return { text: p?.text || '', on: p?.on || false };
  };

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
    closeBook?.();
    closeBook = null;
    typing.clear();
    if (on) {
      closeBook = openTelegramBook({
        onTyping: (list) => {
          typingLive.value = Boolean(list);
          for (const { conv, id, name, on } of list || []) {
            if (on) typing.start(conv, { id, name, avatar: '' });
            else typing.stop(conv, id);
          }
        },
      });
      return void load();
    }
    run++;
    if (timer) window.clearTimeout(timer);
    timer = null;
    map.value = {};
    listed.value = [];
  }

  return { listed, of, lastActive, activityOf, typersOf, typingLine, useOpen, setViewing };
});

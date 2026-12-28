import { defineStore } from 'pinia';
import { ref, shallowRef, watch } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { dispatchWorkerCommand } from '@/utils/commands';
import type { CrmTarget } from '@/utils/crmTarget';

/** Tên riêng mình đặt cho cuộc trò chuyện, điện thoại giữ bản chính nên máy nào cũng thấy giống nhau */
export interface ChatName {
  name: string;
  /** Tên lúc chưa đổi */
  was: string;
  /** Nền tảng cũng đang giữ tên này */
  shared?: boolean;
}
type Names = Record<string, ChatName>;
export interface Renamed {
  /** Đã đổi trên nền tảng */
  changed: boolean;
  /** Nền tảng không cho đổi thì vì sao, có thể trống */
  reason: string;
}

const KEY = 'telehub_chat_names';
const POLL_MS = 60_000;
/** Nền tảng trả lời chậm thì chờ tới chừng này */
const RENAME_MS = 60_000;
const isOldPackage = (message: string): boolean => message.includes('không được hỗ trợ');

function saved(): Names {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as Names;
  } catch {
    return {};
  }
}

export const useChatNamesStore = defineStore('chatNames', () => {
  const accounts = useAccountsStore();
  const names = shallowRef<Names>(saved());
  /** Cuộc trò chuyện đang mở hộp đổi tên */
  const asking = shallowRef<CrmTarget | null>(null);
  const oldPackage = ref(false);
  let timer: number | null = null;
  let unwatch: (() => void) | null = null;
  /** Lần tải bắt đầu trước khi mình vừa đổi thì kết quả đã cũ, bỏ đi */
  let revision = 0;

  /** Tên riêng, chưa đặt thì trống */
  const own = (convId: string): string => names.value[convId]?.name || '';
  const of = (convId: string, fallback: string): string => own(convId) || fallback;

  function put(next: Names): void {
    const text = JSON.stringify(next);
    // Không đổi gì thì thôi, khỏi vẽ lại mọi danh sách
    if (text === JSON.stringify(names.value)) return;
    names.value = next;
    localStorage.setItem(KEY, text);
  }

  async function load(): Promise<void> {
    const started = revision;
    try {
      const res = await dispatchWorkerCommand<{ names: Names }>(
        'get_chat_names',
        {},
        undefined,
        10_000
      );
      if (started === revision && timer !== null) put(res.names);
      oldPackage.value = false;
    } catch (err) {
      oldPackage.value = isOldPackage((err as Error).message);
    }
  }
  function poll(): void {
    // Không gọi thẳng được điện thoại thì lệnh đi vòng qua Firebase, hỏi đều đặn sẽ tốn hạn mức
    if (!document.hidden && accounts.workerHealthOnline && !oldPackage.value) void load();
  }
  function start(): void {
    if (timer !== null) return;
    timer = window.setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    unwatch = watch(
      () => accounts.workerHealthOnline,
      (on) => {
        if (on) void load();
      },
      { immediate: true }
    );
  }
  function stop(): void {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
    unwatch?.();
    unwatch = null;
    document.removeEventListener('visibilitychange', poll);
    revision++;
    asking.value = null;
    names.value = {};
    localStorage.removeItem(KEY);
  }

  /** Để trống tên là về tên gốc. everywhere = đổi luôn trên nền tảng */
  async function rename(target: CrmTarget, name: string, everywhere: boolean): Promise<Renamed> {
    revision++;
    try {
      const res = await dispatchWorkerCommand<Renamed & { names: Names }>(
        'rename_chat',
        {
          platform: /^([a-z]+):/.exec(target.convId)?.[1] || 'telegram',
          accountId: target.accountId,
          chatId: target.chatId,
          name,
          was: target.chatTitle,
          everywhere,
        },
        undefined,
        RENAME_MS
      );
      revision++;
      put(res.names);
      return { changed: res.changed, reason: res.reason };
    } catch (err) {
      throw isOldPackage((err as Error).message)
        ? new Error('Cần cài gói mới trên điện thoại để đổi tên.')
        : err;
    }
  }

  return { names, asking, own, of, start, stop, rename };
});

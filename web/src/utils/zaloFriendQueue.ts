import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { formatDateTimeVN } from '@/utils/time';
import { zaloFriendApi, type ZaloFriendItem, type ZaloFriendQueue } from '@/utils/zaloApi';
import { friendError } from '@/utils/zaloFriend';

const POLL_MS = 5_000;
const isOpen = (i: ZaloFriendItem): boolean => i.state === 'waiting' || i.state === 'sending';

/** Hàng chờ gửi lời mời kết bạn của mọi nick. Điện thoại gửi lần lượt, tắt web vẫn chạy. */
export function useZaloFriendQueues(nickId: () => string) {
  const queues = ref<ZaloFriendQueue[]>([]);
  const busy = ref(false);
  const error = ref('');
  let timer = 0;

  const queue = computed(() => queues.value.find((q) => q.account === nickId()));
  const items = computed(() => queue.value?.items || []);
  /** Số đang chờ, theo đúng thứ tự gửi */
  const open = computed(() => items.value.filter(isOpen));
  /** Số đã xong, mới nhất trước */
  const done = computed(() => items.value.filter((i) => !isOpen(i)).reverse());
  const waiting = computed(() => items.value.filter((i) => i.state === 'waiting').length);
  const failed = computed(() => items.value.filter((i) => i.retry).length);
  const waitingByNick = computed(() =>
    Object.fromEntries(queues.value.map((q) => [q.account, q.items.filter(isOpen).length]))
  );
  const status = computed(() => {
    const q = queue.value;
    if (!q || !open.value.length) return '';
    if (q.paused) return q.pauseReason || 'Đang tạm dừng';
    if (q.offline) return `Đang chờ nick kết nối: ${q.offline}`;
    if (items.value.some((i) => i.state === 'sending')) return 'Đang gửi';
    return q.nextAt > Date.now()
      ? `Số tiếp theo gửi lúc ${formatDateTimeVN(q.nextAt)}`
      : 'Sắp gửi số tiếp theo';
  });

  async function run(fn: () => Promise<ZaloFriendQueue[]>): Promise<boolean> {
    if (busy.value) return false;
    busy.value = true;
    error.value = '';
    try {
      queues.value = await fn();
      return true;
    } catch (err) {
      error.value = friendError(err);
      return false;
    } finally {
      busy.value = false;
    }
  }
  async function poll(): Promise<void> {
    if (busy.value || document.hidden) return;
    try {
      const list = await zaloFriendApi.queues();
      // Vừa bấm một lệnh thì kết quả của lệnh đó mới hơn
      if (!busy.value) queues.value = list;
    } catch (err) {
      if (!queues.value.length && !error.value) error.value = friendError(err);
    }
  }
  onMounted(() => {
    void poll();
    timer = window.setInterval(() => void poll(), POLL_MS);
  });
  onBeforeUnmount(() => window.clearInterval(timer));

  return { queue, open, done, waiting, failed, waitingByNick, status, busy, error, run };
}
export type FriendQueues = ReturnType<typeof useZaloFriendQueues>;

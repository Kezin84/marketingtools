import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useChatNamesStore } from '@/stores/chatNames';
import { useConfirmStore } from '@/stores/confirm';
import { useCrmStore } from '@/stores/crm';
import { orderConvId, useOrdersStore, type OrderDoc } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import type { CrmReminderDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { crmPlatformOf, customerName, type CrmPlatform, type CrmTarget } from '@/utils/crmTarget';
import { dayStart, isRunning, orderTitle } from '@/utils/orderCalendar';

export type TodoColumn = 'todo' | 'doing' | 'done';
export type TodoRepeat = '' | 'daily' | 'weekly';
/** Việc tự ghi, hẹn nhắc khách, đơn giao */
export type TodoKind = 'viec' | 'nhac' | 'don';

export interface TodoStep {
  id: string;
  text: string;
  done: boolean;
}
export type TodoWho = Pick<
  CrmTarget,
  'convId' | 'accountId' | 'chatId' | 'chatTitle' | 'chatUsername' | 'chatType'
>;

export interface TodoDoc {
  id: string;
  title: string;
  note: string;
  /** Rỗng là việc chung */
  platform: CrmPlatform | '';
  /** Rỗng là việc của cả nền tảng */
  accountId: string;
  accountNick: string;
  who: TodoWho | null;
  /** 0 là không hẹn ngày */
  dueAt: number;
  /** Báo điện thoại trước bao nhiêu phút, -1 là không báo */
  alertMinutes: number;
  urgent: boolean;
  repeat: TodoRepeat;
  steps: TodoStep[];
  status: TodoColumn;
  doneAt: number;
  createdAt: number;
  updatedAt: number;
}
export type TodoInput = Partial<Omit<TodoDoc, 'doneAt' | 'createdAt' | 'updatedAt'>>;

/** Một thẻ trên bảng, dù là việc, hẹn nhắc hay đơn giao */
export interface TodoItem {
  key: string;
  kind: TodoKind;
  column: TodoColumn;
  title: string;
  platform: CrmPlatform | '';
  accountId: string;
  nick: string;
  who: TodoWho | null;
  whoName: string;
  dueAt: number;
  doneAt: number;
  todo?: TodoDoc;
  reminder?: CrmReminderDoc;
  order?: OrderDoc;
}

const POLL_MS = 20_000;
/** Việc xong lâu hơn thì thôi hiện, cho cột Xong khỏi dài mãi */
const DONE_DAYS = 7;

export const useTodosStore = defineStore('todos', () => {
  const accounts = useAccountsStore();
  const confirm = useConfirmStore();
  const crm = useCrmStore();
  const names = useChatNamesStore();
  const orders = useOrdersStore();
  const toast = useToastStore();

  const todos = ref<TodoDoc[]>([]);
  /** Hẹn nhắc và đơn giao đang làm dở */
  const doing = ref<string[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  const loadError = ref('');
  /** Điện thoại đang chạy gói chưa có phần này */
  const oldPackage = ref(false);
  const now = ref(Date.now());
  let timer: number | null = null;
  let clock: number | null = null;
  let unwatch: (() => void) | null = null;
  /** Đã hỏi cả việc lẫn đơn ít nhất một lần */
  const ready = ref(false);
  /** Lần tải bắt đầu trước khi mình vừa sửa thì kết quả đã cũ, bỏ đi */
  let revision = 0;

  async function load(): Promise<void> {
    if (loading.value) return;
    loading.value = true;
    const started = revision;
    try {
      const res = await dispatchWorkerCommand<{ todos: TodoDoc[]; doing: string[] }>(
        'get_todos',
        {},
        undefined,
        10_000
      );
      if (started === revision) {
        todos.value = res.todos;
        doing.value = res.doing;
      }
      loaded.value = true;
      loadError.value = '';
      oldPackage.value = false;
    } catch (err) {
      const message = (err as Error).message;
      oldPackage.value = message.includes('không được hỗ trợ');
      loadError.value = oldPackage.value
        ? 'Điện thoại đang chạy bản cũ, chưa ghi được việc mới. Hãy cài gói cập nhật mới.'
        : message;
    } finally {
      loading.value = false;
    }
  }

  /** Việc và đơn giao cho cái chuông và menu. Hẹn nhắc thì crm tự tải */
  async function refresh(): Promise<void> {
    if (ready.value && !accounts.workerHealthOnline) return;
    await Promise.all([load(), orders.load()]);
    ready.value = true;
  }
  function poll(): void {
    // Điện thoại không gọi trực tiếp được thì lệnh đi vòng qua Firestore, hỏi đều đặn sẽ tốn hạn mức
    if (!document.hidden && accounts.workerHealthOnline && !oldPackage.value) void load();
  }
  function start(): void {
    if (timer !== null) return;
    timer = window.setInterval(poll, POLL_MS);
    clock = window.setInterval(() => (now.value = Date.now()), 30_000);
    document.addEventListener('visibilitychange', poll);
    // Có số ngay khi nối được điện thoại, khỏi đợi nhịp hỏi đầu tiên
    unwatch = watch(
      () => accounts.workerHealthOnline,
      (on) => {
        if (on && !ready.value) void refresh();
      },
      { immediate: true }
    );
  }
  function stop(): void {
    if (timer !== null) window.clearInterval(timer);
    if (clock !== null) window.clearInterval(clock);
    timer = clock = null;
    unwatch?.();
    unwatch = null;
    ready.value = false;
    document.removeEventListener('visibilitychange', poll);
    todos.value = [];
    doing.value = [];
    loaded.value = false;
    draft.value = null;
    openKey.value = '';
  }

  const nameOf = (convId: string, fallback: string): string => {
    const c = crm.customers[convId];
    return c ? customerName(c) : names.of(convId, fallback);
  };

  const items = computed<TodoItem[]>(() => {
    const since = dayStart(now.value, -DONE_DAYS);
    const linked = (key: string, done: boolean): TodoColumn =>
      done ? 'done' : doing.value.includes(key) ? 'doing' : 'todo';
    const list: TodoItem[] = todos.value.map((t) => ({
      key: `viec:${t.id}`,
      kind: 'viec',
      column: t.status,
      title: t.title,
      platform: t.platform,
      accountId: t.accountId,
      nick: t.accountNick,
      who: t.who,
      whoName: t.who ? nameOf(t.who.convId, t.who.chatTitle) : '',
      dueAt: t.dueAt,
      doneAt: t.doneAt,
      todo: t,
    }));
    for (const r of crm.reminders) {
      const key = `nhac:${r.id}`;
      const whoName = nameOf(r.convId, r.chatTitle);
      const said = r.note.includes(r.chatTitle) || r.note.includes(whoName);
      list.push({
        key,
        kind: 'nhac',
        column: linked(key, r.status === 'done'),
        title: said ? r.note : `${whoName}: ${r.note}`,
        platform: crmPlatformOf(r.convId),
        accountId: r.accountId,
        nick: r.accountNick,
        who: r,
        whoName,
        dueAt: r.dueAt,
        doneAt: r.status === 'done' ? r.updatedAt : 0,
        reminder: r,
      });
    }
    for (const o of orders.orders) {
      // Đơn chưa xếp giờ giao thì nằm ở trang Đơn hàng
      if (!o.deliverAt || (!isRunning(o) && o.status !== 'delivered')) continue;
      const key = `don:${o.id}`;
      list.push({
        key,
        kind: 'don',
        column: linked(key, o.status === 'delivered'),
        title: `${orderTitle(o)}, giao ${o.customerName}`,
        platform: o.platform || 'telegram',
        accountId: o.accountId,
        nick: o.accountNick,
        who: {
          convId: orderConvId(o),
          accountId: o.accountId,
          chatId: o.chatId,
          chatTitle: o.customerName,
          chatType: 'private',
        },
        whoName: o.customerName,
        dueAt: o.deliverAt,
        doneAt: o.status === 'delivered' ? o.updatedAt : 0,
        order: o,
      });
    }
    return list
      .filter((i) => i.column !== 'done' || i.doneAt >= since)
      .sort((a, b) =>
        a.column === 'done' && b.column === 'done'
          ? b.doneAt - a.doneAt
          : (a.dueAt || Infinity) - (b.dueAt || Infinity) ||
            Number(b.todo?.urgent || 0) - Number(a.todo?.urgent || 0) ||
            (b.todo?.createdAt || 0) - (a.todo?.createdAt || 0)
      );
  });
  /** Việc trễ và việc phải xong trong hôm nay */
  const today = computed(() => {
    const end = dayStart(now.value, 1);
    return items.value.filter((i) => i.column !== 'done' && i.dueAt && i.dueAt < end);
  });
  const todayCount = computed(() => today.value.length);

  async function save(todo: TodoInput): Promise<TodoDoc> {
    try {
      const res = await dispatchWorkerCommand<{ todo: TodoDoc; todos: TodoDoc[] }>('save_todo', {
        todo,
      });
      revision++;
      todos.value = res.todos;
      return res.todo;
    } catch (err) {
      if (!(err as Error).message.includes('không được hỗ trợ')) throw err;
      throw new Error('Cần cài gói mới trên điện thoại để ghi việc cần làm.');
    }
  }
  async function remove(id: string): Promise<void> {
    await dispatchWorkerCommand('delete_todo', { id });
    revision++;
    todos.value = todos.value.filter((t) => t.id !== id);
  }
  async function setDoing(key: string, on: boolean): Promise<void> {
    if (doing.value.includes(key) === on) return;
    try {
      const res = await dispatchWorkerCommand<{ doing: string[] }>('set_todo_doing', { key, on });
      revision++;
      doing.value = res.doing;
    } catch (err) {
      if (!(err as Error).message.includes('không được hỗ trợ')) throw err;
      throw new Error('Cần cài gói mới trên điện thoại để dùng cột Đang làm.');
    }
  }

  const moving = ref('');
  /** Chuyển thẻ sang cột khác. true là đã chuyển */
  async function move(item: TodoItem, to: TodoColumn): Promise<boolean> {
    if (item.column === to || moving.value) return false;
    const { order, reminder } = item;
    if (order && to === 'done' && order.status !== 'confirmed') {
      toast.info('Khách chưa chốt đơn này. Mở đơn để làm tiếp rồi mới đánh dấu đã giao.');
      return false;
    }
    if (order && item.column === 'done') {
      toast.info('Đơn này đã giao. Muốn làm lại thì mở đơn rồi bấm Mở lại đơn.');
      return false;
    }
    if (order && to === 'done') {
      const sure = await confirm.ask({
        title: 'Đã giao đơn này?',
        message: `${orderTitle(order)}, khách ${order.customerName}. Đơn sẽ chuyển sang Đã giao, không nhắn gì cho khách.`,
        confirmText: 'Đã giao',
      });
      if (!sure) return false;
    }
    moving.value = item.key;
    try {
      if (item.todo) await save({ id: item.todo.id, status: to });
      else {
        if (reminder && to === 'done') await crm.markReminderDone(reminder.id);
        else if (reminder && item.column === 'done') {
          await crm.updateReminder(reminder.id, {
            status: reminder.dueAt > Date.now() ? 'pending' : 'due',
          });
        }
        if (order && to === 'done') await orders.act(order.id, 'deliver');
        await setDoing(item.key, to === 'doing');
      }
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      moving.value = '';
    }
  }

  /** Bảng chi tiết nằm ở App.vue nên mở được từ mọi trang */
  const openKey = ref('');
  const opened = computed(() => items.value.find((i) => i.key === openKey.value));
  const draft = ref<TodoInput | null>(null);
  function open(key: string): void {
    draft.value = null;
    openKey.value = key;
  }
  function add(preset: TodoInput = {}): void {
    openKey.value = '';
    draft.value = { ...preset };
  }
  /** Tạo việc từ một tin nhắn: nhớ luôn khách và nick */
  function addFromMessage(target: CrmTarget, text: string): void {
    const said = text.trim();
    const line = said.split('\n')[0]!.trim();
    const title = line.length > 90 ? `${line.slice(0, 90).trimEnd()}...` : line;
    add({
      title,
      note: said === title ? '' : said.slice(0, 2000),
      platform: crmPlatformOf(target.convId),
      accountId: target.accountId,
      accountNick: target.accountNick,
      who: {
        convId: target.convId,
        accountId: target.accountId,
        chatId: target.chatId,
        chatTitle: target.chatTitle,
        chatUsername: target.chatUsername ?? null,
        chatType: target.chatType,
      },
    });
  }
  function close(): void {
    draft.value = null;
    openKey.value = '';
  }

  return {
    todos,
    items,
    now,
    loading,
    loaded,
    ready,
    loadError,
    today,
    todayCount,
    moving,
    openKey,
    opened,
    draft,
    load,
    refresh,
    start,
    stop,
    save,
    remove,
    move,
    open,
    add,
    addFromMessage,
    close,
  };
});

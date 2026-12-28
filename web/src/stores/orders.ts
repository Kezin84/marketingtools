import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { dispatchWorkerCommand } from '@/utils/commands';
import { crmConvId, type CrmPlatform } from '@/utils/crmTarget';

export type OrderStatus =
  | 'draft'
  | 'asking'
  | 'offered'
  | 'confirmed'
  | 'delivered'
  | 'out'
  | 'cancelled';
export type OrderAction = 'asked' | 'in_stock' | 'out' | 'confirm' | 'deliver' | 'cancel' | 'reopen';

export interface OrderDoc {
  id: string;
  /** Đơn cũ không có, là Telegram */
  platform?: CrmPlatform;
  accountId: string;
  accountNick: string;
  chatId: string;
  customerName: string;
  item: string;
  quantity: string;
  address: string;
  phone: string;
  supplierId: string;
  price: string;
  note: string;
  status: OrderStatus;
  step: 'quantity' | 'address' | 'phone' | '';
  source: 'bot' | 'manual';
  askedAt: number;
  remindedAt: number;
  /** Hẹn giao lúc nào, không có hoặc 0 là chưa xếp lịch */
  deliverAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface OrderSupplier {
  id: string;
  name: string;
  link: string;
  template: string;
}

export interface OrderConfig {
  suppliers: OrderSupplier[];
  bot: {
    enabled: boolean;
    accountIds: string[];
    askQuantity: string;
    askAddress: string;
    askPhone: string;
    done: string;
  };
  remindMinutes: number;
  waitEnabled: boolean;
  waitText: string;
}

export type OrderInput = Partial<
  Pick<
    OrderDoc,
    | 'id' | 'platform' | 'accountId' | 'chatId' | 'customerName' | 'item' | 'quantity'
    | 'address' | 'phone' | 'supplierId' | 'price' | 'note'
  >
>;

/** Mã hồ sơ của khách đặt đơn này */
export const orderConvId = (o: OrderDoc): string =>
  crmConvId(o.platform || 'telegram', o.accountId, o.chatId);

const POLL_MS = 20_000;
export const ORDER_OPEN: OrderStatus[] = ['draft', 'asking', 'offered'];

export const useOrdersStore = defineStore('orders', () => {
  const accountsStore = useAccountsStore();
  const orders = ref<OrderDoc[]>([]);
  const config = ref<OrderConfig | null>(null);
  const loadError = ref('');
  const loading = ref(false);
  let timer: number | null = null;
  /** Lần tải bắt đầu trước khi mình vừa sửa thì kết quả đã cũ, bỏ đi */
  let revision = 0;

  /** Đơn đang tới lượt mình: chưa hỏi NCC, hoặc NCC lâu chưa trả lời */
  const todoCount = computed(
    () => orders.value.filter((o) => (o.status === 'draft' && !o.step) || (o.status === 'asking' && o.remindedAt)).length
  );

  async function load(): Promise<void> {
    if (loading.value) return;
    loading.value = true;
    const started = revision;
    try {
      const res = await dispatchWorkerCommand<{ orders: OrderDoc[]; config: OrderConfig }>(
        'get_orders', {}, undefined, 10_000
      );
      if (started === revision) {
        orders.value = res.orders;
        config.value = res.config;
      }
      loadError.value = '';
    } catch (err) {
      const message = (err as Error).message;
      loadError.value = message.includes('không được hỗ trợ')
        ? 'Điện thoại đang chạy bản cũ, chưa có phần đơn hàng. Hãy cài gói cập nhật mới.'
        : message;
    } finally {
      loading.value = false;
    }
  }

  function poll(): void {
    // Worker không gọi trực tiếp được thì lệnh sẽ đi vòng qua Firestore, hỏi đều đặn sẽ tốn hạn mức
    if (!document.hidden && accountsStore.workerHealthOnline) void load();
  }

  function start(): void {
    if (timer !== null) return;
    timer = window.setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
  }

  function stop(): void {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
    document.removeEventListener('visibilitychange', poll);
    orders.value = [];
    config.value = null;
  }

  function put(order: OrderDoc): OrderDoc {
    revision++;
    const i = orders.value.findIndex((o) => o.id === order.id);
    if (i >= 0) orders.value[i] = order;
    else orders.value.unshift(order);
    return order;
  }

  async function saveOrder(order: OrderInput): Promise<OrderDoc> {
    return put((await dispatchWorkerCommand<{ order: OrderDoc }>('save_order', { order })).order);
  }

  /** at = 0 là bỏ khỏi lịch */
  async function schedule(id: string, at: number): Promise<OrderDoc> {
    const { order } = await dispatchWorkerCommand<{ order: OrderDoc }>('save_order', {
      order: { id, deliverAt: at },
    });
    // Gói cũ trên điện thoại bỏ qua giờ giao mà không báo gì
    if ((order.deliverAt || 0) !== at) {
      throw new Error('Cần cài gói mới trên điện thoại để xếp lịch giao hàng.');
    }
    return put(order);
  }

  async function act(
    id: string,
    action: OrderAction,
    opts: { message?: string; price?: string; supplierId?: string } = {}
  ): Promise<OrderDoc> {
    return put((await dispatchWorkerCommand<{ order: OrderDoc }>('order_action', { id, action, ...opts })).order);
  }

  async function remove(id: string): Promise<void> {
    await dispatchWorkerCommand('delete_order', { id });
    revision++;
    orders.value = orders.value.filter((o) => o.id !== id);
  }

  async function saveConfig(next: OrderConfig): Promise<void> {
    const res = await dispatchWorkerCommand<{ config: OrderConfig }>('save_order_config', { config: next });
    revision++;
    config.value = res.config;
  }

  return { orders, config, loadError, loading, todoCount, load, start, stop, saveOrder, schedule, act, remove, saveConfig };
});

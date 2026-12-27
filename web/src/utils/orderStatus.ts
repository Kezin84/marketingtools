import type { OrderDoc, OrderStatus } from '@/stores/orders';

const GOOD = 'bg-[#1f7a45]/35 text-[#7ee0a0]';
const WAIT = 'bg-[#8a5d10]/40 text-[#ffd685]';
const PLAIN = 'bg-white/8 text-[#c9d4df]';

export const ORDER_STATUS: Record<OrderStatus, { label: string; cls: string }> = {
  draft: { label: 'Chưa hỏi nguồn', cls: WAIT },
  asking: { label: 'Chờ nguồn trả lời', cls: PLAIN },
  offered: { label: 'Chờ khách chốt', cls: PLAIN },
  confirmed: { label: 'Đã chốt, chờ giao', cls: GOOD },
  delivered: { label: 'Đã giao', cls: GOOD },
  out: { label: 'Hết hàng', cls: PLAIN },
  cancelled: { label: 'Đã huỷ', cls: PLAIN },
};

/** Nhãn của một đơn, kể cả lúc bot đang hỏi khách hoặc nguồn để lâu chưa trả lời */
export function orderState(o: OrderDoc): { label: string; cls: string } {
  if (o.status === 'draft' && o.step) return { label: 'Bot đang hỏi khách', cls: PLAIN };
  if (o.status === 'asking' && o.remindedAt) {
    return { label: 'Nguồn lâu chưa trả lời', cls: 'bg-[#a03434]/40 text-[#ffb4a8]' };
  }
  return ORDER_STATUS[o.status];
}

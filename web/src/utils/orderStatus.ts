import type { OrderStatus } from '@/stores/orders';

export const ORDER_STATUS: Record<OrderStatus, { label: string; cls: string }> = {
  draft: { label: 'Chưa hỏi NCC', cls: 'bg-amber-500/15 text-amber-300' },
  asking: { label: 'Chờ NCC trả lời', cls: 'bg-violet-500/15 text-violet-300' },
  offered: { label: 'Chờ khách chốt', cls: 'bg-sky-500/15 text-sky-300' },
  confirmed: { label: 'Đã chốt', cls: 'bg-emerald-500/15 text-emerald-300' },
  delivered: { label: 'Đã giao', cls: 'bg-slate-700 text-slate-200' },
  out: { label: 'Hết hàng', cls: 'bg-slate-700 text-slate-300' },
  cancelled: { label: 'Đã hủy', cls: 'bg-slate-700 text-slate-300' },
};

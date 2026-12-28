import { BellRing, SquareCheckBig, Truck } from 'lucide-vue-next';
import type { TodoColumn, TodoItem, TodoKind } from '@/stores/todos';
import { CRM_PLATFORM_NAMES } from '@/utils/crmTarget';
import { clockOf, dayName, dayStart } from '@/utils/orderCalendar';

/** Nhãn phân biệt từng loại trên trang Việc cần làm. */
export const TODO_KINDS = {
  viec: { label: 'Việc', icon: SquareCheckBig, ink: 'text-[#a9d6ff]', cls: 'bg-[#5288c1]/32' },
  nhac: { label: 'Hẹn nhắc khách', icon: BellRing, ink: 'text-[#ffd685]', cls: 'bg-[#f5c451]/17' },
  don: { label: 'Đơn giao', icon: Truck, ink: 'text-[#8be6ad]', cls: 'bg-[#5fd38a]/17' },
} as const satisfies Record<TodoKind, unknown>;

export const TODO_COLUMNS: Array<{ id: TodoColumn; label: string; color: string }> = [
  { id: 'todo', label: 'Cần làm', color: '#8fd0ff' },
  { id: 'doing', label: 'Đang làm', color: '#f5c451' },
  { id: 'done', label: 'Xong', color: '#5fd38a' },
];

/** "14:30" nếu là hôm nay, không thì "Ngày mai, 09:00" */
export function todoTime(ms: number, now: number): string {
  if (!ms) return '';
  return dayStart(ms) === dayStart(now) ? clockOf(ms) : `${dayName(ms, now)}, ${clockOf(ms)}`;
}
export const isTodoLate = (i: TodoItem, now: number): boolean =>
  i.column !== 'done' && i.dueAt > 0 && i.dueAt < now;
/** Việc của khách nào, nick nào. Hẹn nhắc và đơn đã có tên khách ở tiêu đề */
export function todoPlace({ kind, whoName, nick, platform }: TodoItem): string {
  const place = nick || (platform ? `Mọi nick ${CRM_PLATFORM_NAMES[platform]}` : 'Chung');
  return kind === 'viec' && whoName ? `${whoName}, ${place}` : place;
}

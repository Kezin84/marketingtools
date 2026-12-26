import { computed, ref } from 'vue';
import { AlarmClock, Tag } from 'lucide-vue-next';
import { useCrmStore } from '@/stores/crm';
import type { ListChip } from '@/utils/listChips';

/** Lọc danh sách tin nhắn theo nhãn khách và hẹn nhắc, dùng cho mọi nền tảng ngoài Telegram */
export function useCrmFilter(convIds: () => string[]) {
  const crm = useCrmStore();
  const tag = ref('');
  const due = ref(false);
  const tagsOpen = ref(false);

  const chips = computed<ListChip[]>(() => [
    {
      id: 'tag',
      label: 'Nhãn',
      icon: Tag,
      on: tagsOpen.value || Boolean(tag.value),
      title: 'Lọc theo bước và nhãn của khách',
    },
    {
      id: 'due',
      label: 'Có hẹn',
      icon: AlarmClock,
      on: due.value,
      count: convIds().filter((id) => crm.getConvReminders(id).length > 0).length,
      title: 'Khách đang có hẹn nhắc',
    },
  ]);

  /** Trả về true nếu nút bấm thuộc phần này */
  function pick(id: string): boolean {
    if (id === 'due') due.value = !due.value;
    else if (id === 'tag') {
      // Đang lọc mà bấm lại thì bỏ lọc và đóng
      tagsOpen.value = !(tagsOpen.value || tag.value);
      if (!tagsOpen.value) tag.value = '';
    } else return false;
    return true;
  }
  const matches = (convId: string): boolean =>
    (!due.value || crm.getConvReminders(convId).length > 0) &&
    (!tag.value || Boolean(crm.getCustomer(convId)?.tags.includes(tag.value)));
  /** Số điện thoại, địa chỉ, ghi chú để ô tìm tìm được */
  const text = (convId: string): string => {
    const c = crm.getCustomer(convId);
    return c ? `${c.phone || ''} ${c.address || ''} ${c.note || ''}` : '';
  };
  const on = computed(() => due.value || Boolean(tag.value));
  function clear(): void {
    due.value = false;
    tag.value = '';
    tagsOpen.value = false;
  }

  return { tag, tagsOpen, chips, pick, matches, text, on, clear };
}

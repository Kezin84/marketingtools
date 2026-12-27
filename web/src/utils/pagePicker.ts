import { onBeforeUnmount, onMounted, shallowRef } from 'vue';
import type { Picker } from '@/utils/nickPicker';

/** Trang tự nhớ nick riêng thì đưa danh sách của mình vào nút Nick ở thanh dưới điện thoại. */
export const pagePicker = shallowRef<(() => Picker) | null>(null);

export function usePagePicker(get: () => Picker): void {
  onMounted(() => (pagePicker.value = get));
  onBeforeUnmount(() => {
    if (pagePicker.value === get) pagePicker.value = null;
  });
}

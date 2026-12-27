import { onBeforeUnmount, onMounted } from 'vue';
import { useLayoutStore } from '@/stores/layout';

/** Trang dùng chung cho mọi nền tảng có hàng lọc riêng, nên không hiện hàng ô nền tảng ở đầu trang. */
export function useNoPlatformBar(): void {
  const layout = useLayoutStore();
  onMounted(() => layout.railCount++);
  onBeforeUnmount(() => layout.railCount--);
}

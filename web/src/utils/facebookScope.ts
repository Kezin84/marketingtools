import { computed, ref, type Ref } from 'vue';
import { useFacebookStore } from '@/stores/facebook';

/** Đang xem mọi Trang (all), một Trang (page:ID) hay một nick (nick:ID), nhớ lần chọn gần nhất. */
export function useFacebookScope(storageKey: string, nicks: Ref<Array<{ id: string }>>) {
  const fb = useFacebookStore();
  const picked = ref(localStorage.getItem(storageKey) || 'all');

  /** Trang vừa tắt hoặc nick vừa xóa thì quay về mọi Trang */
  const scope = computed(() => {
    const [kind, id] = [picked.value.slice(0, 5), picked.value.slice(5)];
    const list = kind === 'page:' ? fb.enabledPages : kind === 'nick:' ? nicks.value : [];
    return list.some((x) => x.id === id) ? picked.value : 'all';
  });
  const nickId = computed(() => (scope.value.startsWith('nick:') ? scope.value.slice(5) : ''));
  const pageId = computed(() => (scope.value.startsWith('page:') ? scope.value.slice(5) : ''));

  function setScope(next: string): void {
    picked.value = next;
    localStorage.setItem(storageKey, next);
  }
  return { scope, nickId, pageId, setScope };
}

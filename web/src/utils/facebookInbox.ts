import { computed } from 'vue';
import { useFacebookStore } from '@/stores/facebook';
import { useMessengerStore } from '@/stores/messenger';

/** Hộp thư chung: đang xem tất cả, một Trang (`page:ID`) hay một nick cá nhân (`nick:ID`). */
export function useFacebookInbox() {
  const fb = useFacebookStore();
  const messenger = useMessengerStore();

  const scope = computed({
    get: () => {
      if (messenger.selectedAccount !== 'all') return `nick:${messenger.selectedAccount}`;
      return fb.selectedPageId === 'all' ? 'all' : `page:${fb.selectedPageId}`;
    },
    set: (v: string) => {
      fb.selectedPageId = v.startsWith('page:') ? v.slice(5) : 'all';
      messenger.selectedAccount = v.startsWith('nick:') ? v.slice(5) : 'all';
    },
  });
  const showPages = computed(() => fb.apiEnabledPages.length > 0 && !scope.value.startsWith('nick:'));
  const showNicks = computed(
    () => messenger.enabledIds.length > 0 && !scope.value.startsWith('page:')
  );

  return { scope, showPages, showNicks };
}

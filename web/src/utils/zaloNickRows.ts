import { computed, onMounted, ref } from 'vue';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { phaseNickState } from '@/utils/nickState';
import type { PickRow } from '@/utils/nickPicker';

/** Cột nick của các trang Zalo, mỗi trang nhớ nick đang chọn riêng. */
export function useZaloNickRows(key: string) {
  const zalo = useZaloStore();
  const chat = useZaloChatStore();
  const rows = computed<PickRow[]>(() =>
    zalo.accounts.map((a) => ({
      ...(chat.states[a.id]
        ? phaseNickState(chat.states[a.id].phase)
        : { live: false, off: true, sub: 'Đang tắt' }),
      id: a.id,
      name: chat.nickName(a.id),
      count: 0,
      src: a.avatarUrl,
    }))
  );
  const picked = ref(localStorage.getItem(key) || '');
  const nick = computed(
    () =>
      rows.value.find((r) => r.id === picked.value) ||
      rows.value.find((r) => r.live) ||
      rows.value[0]
  );
  function pick(id: string): void {
    picked.value = id;
    localStorage.setItem(key, id);
  }
  onMounted(() => {
    if (zalo.loadState === 'idle') void zalo.load();
  });
  return { rows, nick, pick };
}

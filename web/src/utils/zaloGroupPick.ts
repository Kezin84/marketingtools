import { computed, ref, watch, type Ref } from 'vue';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import { foldText } from '@/utils/listChips';
import type { ZaloGroup, ZaloPostGroup } from '@/utils/zaloApi';

/** Chọn nhiều nhóm của một nick, dùng ở trang Đăng bài và bảng chia sẻ tin. */
export function useZaloGroupPick(
  nickId: () => string,
  picked: Ref<ZaloPostGroup[]>,
  except: () => string = () => ''
) {
  const store = useZaloPostsStore();
  const search = ref('');
  const adminOnly = ref(false);
  watch(nickId, (id) => id && void store.loadGroups(id), { immediate: true });

  const source = computed(() => store.groups[nickId()]);
  const all = computed(() => (source.value?.list || []).filter((g) => g.chat !== except()));
  const shown = computed(() => {
    const q = foldText(search.value.trim());
    return all.value.filter(
      (g) => (!adminOnly.value || g.admin) && (!q || foldText(g.name).includes(q))
    );
  });
  const mine = computed(
    () => new Set(picked.value.filter((t) => t.account === nickId()).map((t) => t.chat))
  );
  /** Nhóm đã chọn bằng nick khác, chọn nữa là nhóm đó nhận hai lần */
  const others = computed(
    () =>
      new Map(picked.value.filter((t) => t.account !== nickId()).map((t) => [t.chat, t.account]))
  );
  /** Nhóm mà nick khác đã nhận thì bỏ qua, muốn gửi trùng thì bấm từng nhóm */
  const free = computed(() =>
    shown.value.filter((g) => mine.value.has(g.chat) || !others.value.has(g.chat))
  );
  const allOn = computed(
    () => free.value.length > 0 && free.value.every((g) => mine.value.has(g.chat))
  );

  const toTarget = (g: ZaloGroup): ZaloPostGroup => ({
    account: nickId(),
    chat: g.chat,
    name: g.name,
  });
  function toggle(g: ZaloGroup): void {
    picked.value = mine.value.has(g.chat)
      ? picked.value.filter((t) => t.account !== nickId() || t.chat !== g.chat)
      : [...picked.value, toTarget(g)];
  }
  function toggleAll(): void {
    const chats = new Set(free.value.map((g) => g.chat));
    const rest = picked.value.filter((t) => t.account !== nickId() || !chats.has(t.chat));
    picked.value = allOn.value ? rest : [...rest, ...free.value.map(toTarget)];
  }
  const reload = (): void => void (nickId() && store.loadGroups(nickId(), true));
  return {
    source,
    all,
    shown,
    mine,
    others,
    free,
    allOn,
    search,
    adminOnly,
    toggle,
    toggleAll,
    reload,
  };
}
export type ZaloGroupPick = ReturnType<typeof useZaloGroupPick>;

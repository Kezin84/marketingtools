import { onScopeDispose, ref, watch } from 'vue';
import { useToastStore } from '@/stores/toast';
import { zaloPostApi, type ZaloPost, type ZaloPostDetail } from '@/utils/zaloApi';

/** Danh sách từng nhóm của một bài, tự tải lại khi số đã đăng thay đổi */
export function useZaloPostDetail(post: () => ZaloPost) {
  const toast = useToastStore();
  const detail = ref<ZaloPostDetail | null>(null);
  const loading = ref(false);
  let turn = 0;
  watch(
    () => {
      const { id, state, startAt, rounds, count: c } = post();
      return [id, state, startAt, rounds, c.sent, c.failed, c.waiting].join();
    },
    async () => {
      const { id } = post();
      const my = ++turn;
      if (detail.value?.id !== id) detail.value = null;
      loading.value = true;
      try {
        const got = await zaloPostApi.one(id);
        if (my === turn) detail.value = got;
      } catch (err) {
        if (my === turn && !detail.value) toast.error((err as Error).message);
      } finally {
        if (my === turn) loading.value = false;
      }
    },
    { immediate: true }
  );
  onScopeDispose(() => turn++);
  return { detail, loading };
}

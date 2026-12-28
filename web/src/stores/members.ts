import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { useCrmStore } from '@/stores/crm';
import { useKhoStore } from '@/stores/kho';

/** Cột thành viên nhóm, chung chỗ với hồ sơ khách và kho nội dung nên mỗi lúc chỉ mở một. */
export const useMembersStore = defineStore('members', () => {
  const crm = useCrmStore();
  const kho = useKhoStore();
  const open = ref(false);
  watch(open, (on) => {
    if (on) crm.panelOpen = kho.open = false;
  });
  watch(
    () => crm.panelOpen || kho.open,
    (on) => on && (open.value = false)
  );
  return { open };
});

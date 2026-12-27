import { computed, ref } from 'vue';

/**
 * Nick đang xem ở trang Nick. Máy tính luôn mở sẵn nick đầu, điện thoại thì chờ bấm.
 * `adding`: đang mở phần thêm nick thay cho chi tiết.
 */
export function usePickedNick(ids: () => string[]) {
  const picked = ref('');
  const open = ref(false);
  const adding = ref(false);
  const current = computed(() => (ids().includes(picked.value) ? picked.value : ids()[0] || ''));
  const row = computed({
    get: () => (adding.value ? '' : current.value),
    set: (id: string) => {
      picked.value = id;
      adding.value = false;
      open.value = true;
    },
  });
  return {
    /** Dòng đang sáng trong danh sách */
    row,
    current,
    adding,
    /** Điện thoại đang hiện phần chi tiết */
    open,
    add: () => {
      adding.value = true;
      open.value = true;
    },
    back: () => {
      open.value = false;
      adding.value = false;
    },
  };
}

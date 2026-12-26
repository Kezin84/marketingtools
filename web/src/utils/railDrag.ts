import { ref } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';

/** Kéo thả để xếp thứ tự trong cột nick. `v-bind="drag(id)"` lên từng dòng. */
export function useRailDrag(drop: (from: string, to: string) => void) {
  const from = ref('');
  const over = ref('');
  const end = (): void => {
    from.value = '';
    over.value = '';
  };
  return (id: string) => ({
    draggable: true,
    class: [
      from.value === id ? 'opacity-40' : '',
      over.value === id && from.value !== id ? 'ring-2 ring-(--chat-accent) ring-inset' : '',
    ],
    onDragstart: (e: DragEvent) => {
      from.value = id;
      if (!e.dataTransfer) return;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    },
    onDragover: (e: DragEvent) => {
      if (!from.value) return;
      e.preventDefault();
      over.value = id;
    },
    onDragleave: () => {
      if (over.value === id) over.value = '';
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (from.value && from.value !== id) drop(from.value, id);
      end();
    },
    onDragend: end,
  });
}

/** Xếp nick Telegram, thứ tự lưu chung cho mọi trang */
export function useTelegramRailDrag() {
  const accounts = useAccountsStore();
  const toast = useToastStore();
  return useRailDrag((from, to) => {
    const ids = accounts.orderedAccounts.map((a) => a.id);
    const at = ids.indexOf(to);
    if (!ids.includes(from) || at < 0) return;
    ids.splice(ids.indexOf(from), 1);
    ids.splice(at, 0, from);
    accounts.saveAccountOrder(ids).catch((err: Error) => toast.error(err.message));
  });
}

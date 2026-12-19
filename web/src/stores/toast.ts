import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export const useToastStore = defineStore('toast', () => {
  const items = ref<ToastItem[]>([]);
  let counter = 1;

  function push(message: string, type: ToastItem['type'] = 'info', duration = 4200): void {
    const id = counter++;
    items.value.push({ id, type, message });
    window.setTimeout(() => {
      dismiss(id);
    }, duration);
  }

  function success(message: string): void {
    push(message, 'success');
  }

  function error(message: string): void {
    push(message, 'error', 6000);
  }

  function info(message: string): void {
    push(message, 'info');
  }

  function dismiss(id: number): void {
    items.value = items.value.filter((i) => i.id !== id);
  }

  return { items, push, success, error, info, dismiss };
});

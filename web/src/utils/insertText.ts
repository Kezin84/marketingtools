import { nextTick } from 'vue';

/** Chèn chữ vào đúng chỗ con trỏ của ô nhập rồi trả lại con trỏ. */
export function insertAtCursor(
  el: HTMLTextAreaElement | null,
  value: string,
  text: string,
  apply: (next: string) => void
): void {
  const start = el?.selectionStart ?? value.length;
  const end = el?.selectionEnd ?? value.length;
  apply(value.slice(0, start) + text + value.slice(end));
  void nextTick(() => {
    el?.focus();
    el?.setSelectionRange(start + text.length, start + text.length);
  });
}

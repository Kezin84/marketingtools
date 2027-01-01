<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { ArrowRight, ClipboardPaste, CornerDownLeft, Delete, KeyboardOff } from 'lucide-vue-next';

/**
 * Thanh gõ chữ. Gõ ở đây thì chữ hiện luôn trên trang: mỗi lần đổi, chỉ gửi số chữ cần xoá và phần
 * chữ mới, nên bộ gõ tiếng Việt sửa lại chữ trước đó vẫn đúng.
 */
const props = defineProps<{
  open: boolean;
  /** Chỗ hẹp, bỏ hàng nút phụ */
  tight?: boolean;
  send: (body: Record<string, unknown>) => Promise<unknown>;
  hint?: string;
}>();
const emit = defineEmits<{ open: []; close: []; paste: [] }>();

const DATES = ['date', 'time', 'month', 'week', 'datetime-local'];
const box = ref<HTMLInputElement | null>(null);
const text = ref('');
const kind = ref('text');
const isDate = computed(() => DATES.includes(kind.value));
let dateAt = { x: 0, y: 0 };
/** Phần chữ trang đã nhận */
let sent = '';
let busy: Promise<void> | null = null;

const cut = (s: string): string[] =>
  typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter('vi').segment(s)].map((x) => x.segment)
    : Array.from(s);

function flush(): Promise<void> {
  busy ??= (async () => {
    while (text.value.normalize('NFC') !== sent) {
      const now = text.value.normalize('NFC');
      const a = cut(sent);
      const b = cut(now);
      let same = 0;
      while (same < a.length && same < b.length && a[same] === b[same]) same++;
      const ok = await props.send({
        do: 'type',
        del: a.length - same,
        text: b.slice(same).join(''),
      });
      // Không gửi được thì bỏ, đừng gửi lại mãi
      sent = ok === null ? text.value.normalize('NFC') : now;
    }
  })().finally(() => (busy = null));
  return busy;
}
function onInput(): void {
  if (isDate.value) void props.send({ do: 'fill', ...dateAt, text: text.value });
  else void flush();
}
function reset(): void {
  text.value = '';
  sent = '';
}
async function press(key: string): Promise<void> {
  if (!isDate.value) await flush();
  reset();
  await props.send({ do: 'key', key });
  box.value?.focus({ preventScroll: true });
}
function onKey(e: KeyboardEvent): void {
  if (e.isComposing) return;
  if (e.key === 'Enter' || e.key === 'Tab' || /^Arrow/.test(e.key)) {
    if (/^Arrow/.test(e.key) && text.value) return;
    e.preventDefault();
    void press(e.key);
  } else if (e.key === 'Backspace' && !text.value) {
    // Ô này trống thì xoá tiếp chữ có sẵn trên trang
    void props.send({ do: 'key', key: 'Backspace' });
  } else if (e.key === 'Escape') {
    e.stopPropagation();
    close();
  }
}
async function clear(): Promise<void> {
  await flush();
  reset();
  await props.send({ do: 'clear' });
  box.value?.focus({ preventScroll: true });
}
function close(): void {
  box.value?.blur();
  reset();
  emit('close');
}

const inputMode = (k: string) =>
  k === 'number' ? 'decimal' : k === 'tel' || k === 'email' || k === 'url' ? k : 'text';
/** Đổi kiểu ô ngay lập tức, vì iPhone chỉ bật bàn phím khi trỏ vào ô đúng lúc chạm */
function dress(k: string): void {
  kind.value = k;
  const el = box.value;
  if (!el) return;
  el.type = DATES.includes(k) ? k : k === 'password' ? 'password' : 'text';
  el.inputMode = inputMode(k);
}
function start(k: string, at = { x: 0, y: 0 }): void {
  reset();
  dateAt = at;
  dress(k);
  box.value?.focus({ preventScroll: true });
  emit('open');
  void nextTick(() => box.value?.focus({ preventScroll: true }));
}
/** Nhảy sang ô khác trên trang thì đổi theo, ví dụ ô mật khẩu phải che chữ */
function follow(k: string): void {
  if (!props.open || !k || text.value || isDate.value || k === kind.value || k === 'select') return;
  if (!DATES.includes(k)) dress(k);
}
const focus = (): void => box.value?.focus({ preventScroll: true });
defineExpose({ start, focus, follow, close, reset, flush, press });
</script>

<template>
  <div
    class="shrink-0 bg-[#17212b]"
    :class="
      open
        ? 'space-y-2 px-2.5 py-2.5'
        : 'pointer-events-none absolute bottom-0 left-0 h-px w-full overflow-hidden opacity-0'
    "
    :aria-hidden="!open"
  >
    <div class="flex gap-2">
      <input
        ref="box"
        v-model="text"
        type="text"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="enter"
        aria-label="Chữ gõ vào trang"
        :placeholder="kind === 'password' ? 'Gõ mật khẩu' : hint || 'Gõ ở đây, chữ hiện trên trang'"
        :tabindex="open ? 0 : -1"
        class="h-12 min-w-0 flex-1 appearance-none rounded-2xl bg-[#0e1621] px-3.5 text-base text-white outline-none placeholder:text-[#8899a9] focus:ring-1 focus:ring-(--chat-tick)"
        @input="onInput"
        @keydown="onKey"
      />
      <button
        type="button"
        class="pbtn is-main !min-h-12"
        :tabindex="open ? 0 : -1"
        @pointerdown.prevent
        @click="press('Enter')"
      >
        <CornerDownLeft class="h-4 w-4" />
        Enter
      </button>
    </div>
    <slot v-if="open && $slots.default" />
    <div v-else-if="open && !tight" class="flex gap-2">
      <button type="button" class="key" @pointerdown.prevent @click="emit('paste')">
        <ClipboardPaste class="h-4 w-4" />
        Dán
      </button>
      <button type="button" class="key" @pointerdown.prevent @click="clear">
        <Delete class="h-4 w-4" />
        Xoá hết
      </button>
      <button type="button" class="key" @pointerdown.prevent @click="press('Tab')">
        <ArrowRight class="h-4 w-4" />
        Ô tiếp
      </button>
      <button type="button" class="key" aria-label="Ẩn bàn phím" @click="close">
        <KeyboardOff class="h-4 w-4" />
        Ẩn
      </button>
    </div>
  </div>
</template>

<style scoped>
.key {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  height: 44px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 12px;
  background: #2b3a49;
  color: #e8edf3;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
</style>

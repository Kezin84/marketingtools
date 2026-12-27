<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Loader2, RefreshCw, Undo2, WandSparkles, X } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';
import { aiApi, type SpinTone } from '@/utils/aiApi';
import { aiSettingsPath } from '@/utils/platform';
import {
  hasSpinText,
  readSpinSelection,
  SPIN_EVENT,
  spinField,
  type SpinSelection,
} from '@/utils/spinSelection';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';

/** Bôi đen chữ trong ô soạn thì hiện nút Spin AI: viết lại đoạn đó thành nhiều câu khác nhau. */
const SAVED_KEY = 'telehub_spin';
const UNDO_MS = 10_000;
const COUNTS = [2, 3, 4, 5, 6];
const TONES: Array<{ id: SpinTone; label: string }> = [
  { id: 'same', label: 'Giữ giọng cũ' },
  { id: 'friendly', label: 'Thân mật' },
  { id: 'polite', label: 'Lịch sự' },
  { id: 'short', label: 'Ngắn gọn' },
];

const toast = useToastStore();
const route = useRoute();

// ---- Nút nổi cạnh chỗ bôi đen ----
const button = ref<{ left: number; top: number } | null>(null);
const WIDTH = 104;
const HEIGHT = 36;
/** Chỗ đặt nút tính từ góc trên bên trái của ô. Chốt một lần khi bôi xong, nên nút không chạy theo chuột */
let anchor: { field: HTMLElement; x: number; y: number } | null = null;
/** Đang giữ chuột kéo bôi trong ô này */
let dragging: HTMLElement | null = null;
let timer = 0;

/** Phần của ô còn nhìn thấy, sau khi bị các khung cuộn che bớt */
function visibleBox(field: HTMLElement): { top: number; bottom: number } | null {
  const own = field.getBoundingClientRect();
  let top = Math.max(0, own.top);
  let bottom = Math.min(window.innerHeight, own.bottom);
  for (let el = field.parentElement; el && el !== document.body; el = el.parentElement) {
    if (getComputedStyle(el).overflowY === 'visible') continue;
    const box = el.getBoundingClientRect();
    top = Math.max(top, box.top);
    bottom = Math.min(bottom, box.bottom);
  }
  return bottom - top > 8 ? { top, bottom } : null;
}

function place(): void {
  const field = spinField();
  if (target.value || dragging || !field || !hasSpinText(field)) {
    button.value = null;
    if (!dragging && !target.value) anchor = null;
    return;
  }
  const seen = visibleBox(field);
  if (!seen) {
    button.value = null;
    return;
  }
  const box = field.getBoundingClientRect();
  // Bôi bằng bàn phím hoặc chạm tay: để nút ở góc ô, vì menu của điện thoại hiện ngay chỗ bôi
  if (anchor?.field !== field) anchor = { field, x: box.width - WIDTH, y: -HEIGHT - 6 };
  const top = Math.min(seen.bottom, Math.max(seen.top - HEIGHT - 6, box.top + anchor.y));
  button.value = {
    left: Math.min(window.innerWidth - WIDTH - 8, Math.max(8, box.left + anchor.x)),
    top: Math.min(window.innerHeight - HEIGHT - 8, Math.max(8, top)),
  };
}
function plan(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(place, 120);
}
function onPointerDown(e: PointerEvent): void {
  const field = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-spin]') : null;
  if (e.pointerType !== 'mouse' || e.button !== 0 || !field) return;
  dragging = field;
  anchor = null;
  button.value = null;
}
function onPointerUp(e: PointerEvent): void {
  if (dragging) {
    const box = dragging.getBoundingClientRect();
    // Thả chuột ngoài ô thì lấy chỗ gần nhất trong ô
    anchor = {
      field: dragging,
      x: Math.min(box.width, Math.max(0, e.clientX - box.left)) + 8,
      y: Math.min(box.height, Math.max(0, e.clientY - box.top)) + 14,
    };
    dragging = null;
  }
  plan();
}
function onDragLost(): void {
  dragging = null;
  plan();
}
/** Cuộn hoặc đổi cỡ màn hình thì nút đi theo ô ngay, không chờ */
function follow(): void {
  if (button.value || anchor) place();
}

// ---- Hộp chọn câu ----
interface Option {
  text: string;
  on: boolean;
}
const target = ref<SpinSelection | null>(null);
const options = ref<Option[]>([]);
const busy = ref(false);
const error = ref('');
const dialog = ref<HTMLElement | null>(null);
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(SAVED_KEY) || '{}') as {
      count?: number;
      tone?: SpinTone;
    };
  } catch {
    return {};
  }
})();
const count = ref(COUNTS.includes(saved.count || 0) ? saved.count! : 3);
const tone = ref<SpinTone>(TONES.some((t) => t.id === saved.tone) ? saved.tone! : 'same');
let version = 0;

const chosen = computed(() => options.value.filter((o) => o.on));
const shown = (text: string): string => renderTelegramHtmlSafe(text);

function open(): void {
  const field = spinField();
  if (!field) {
    toast.info('Bôi đen đoạn muốn đổi câu trong ô soạn trước đã');
    return;
  }
  try {
    target.value = readSpinSelection(field);
  } catch (err) {
    toast.info((err as Error).message);
    return;
  }
  button.value = null;
  options.value = [];
  void generate();
  void nextTick(() => dialog.value?.focus());
}
function close(): void {
  version++;
  busy.value = false;
  const field = target.value?.field;
  target.value = null;
  if (field?.isConnected) field.focus();
  plan();
}
async function generate(): Promise<void> {
  const t = target.value;
  if (!t || busy.value) return;
  localStorage.setItem(SAVED_KEY, JSON.stringify({ count: count.value, tone: tone.value }));
  const at = ++version;
  busy.value = true;
  error.value = '';
  try {
    const { options: list } = await aiApi.spin({
      text: t.source,
      count: count.value,
      tone: tone.value,
      html: t.html,
      oneLine: t.oneLine,
      many: t.many,
      max: t.max,
      avoid: options.value.slice(t.many ? 1 : 0).map((o) => o.text),
    });
    if (at !== version) return;
    options.value = [...(t.many ? [t.source] : []), ...list].map((text) => ({ text, on: true }));
  } catch (err) {
    if (at === version) error.value = (err as Error).message;
  } finally {
    if (at === version) busy.value = false;
  }
}

const undo = ref<(() => boolean) | null>(null);
let undoTimer = 0;
function apply(text: string): void {
  try {
    const back = target.value?.replace(text);
    if (!back) {
      toast.error('Nội dung trong ô vừa bị đổi. Bôi lại đoạn đó rồi thử lại.');
    } else {
      undo.value = back;
      window.clearTimeout(undoTimer);
      undoTimer = window.setTimeout(() => (undo.value = null), UNDO_MS);
    }
    close();
  } catch (err) {
    error.value = (err as Error).message;
  }
}
const applyAll = (): void => apply(`{${chosen.value.map((o) => o.text).join('|')}}`);
function runUndo(): void {
  if (!undo.value?.()) toast.info('Nội dung đã sửa tiếp nên không hoàn tác được');
  undo.value = null;
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !target.value) return;
  // Đừng để hộp thoại bên dưới đóng theo
  e.stopPropagation();
  e.preventDefault();
  close();
}
onMounted(() => {
  document.addEventListener('selectionchange', plan);
  document.addEventListener('select', plan, true);
  document.addEventListener('focusout', plan);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onDragLost, true);
  document.addEventListener('scroll', follow, { capture: true, passive: true });
  window.addEventListener('resize', follow);
  window.addEventListener('blur', onDragLost);
  window.addEventListener('keydown', onKeydown, true);
  window.addEventListener(SPIN_EVENT, open);
});
onBeforeUnmount(() => {
  window.clearTimeout(timer);
  window.clearTimeout(undoTimer);
  document.removeEventListener('selectionchange', plan);
  document.removeEventListener('select', plan, true);
  document.removeEventListener('focusout', plan);
  document.removeEventListener('pointerdown', onPointerDown, true);
  document.removeEventListener('pointerup', onPointerUp, true);
  document.removeEventListener('pointercancel', onDragLost, true);
  document.removeEventListener('scroll', follow, { capture: true });
  window.removeEventListener('resize', follow);
  window.removeEventListener('blur', onDragLost);
  window.removeEventListener('keydown', onKeydown, true);
  window.removeEventListener(SPIN_EVENT, open);
});

const pill =
  'cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-default disabled:opacity-50';
const pillOf = (on: boolean): string =>
  `${pill} ${on ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`;
</script>

<template>
  <Teleport to="body">
    <button
      v-if="button"
      type="button"
      class="fixed z-[75] inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-violet-600 px-3.5 text-xs font-bold text-white shadow-lg shadow-black/40 transition-colors hover:bg-violet-500"
      :style="{ left: `${button.left}px`, top: `${button.top}px` }"
      @pointerdown.prevent
      @mousedown.prevent
      @click="open"
    >
      <WandSparkles class="h-4 w-4" /> Spin AI
    </button>

    <div
      v-if="undo && !target"
      class="pointer-events-none fixed inset-x-0 bottom-36 z-[75] flex justify-center px-4 lg:bottom-6"
    >
      <p
        role="status"
        class="pointer-events-auto flex items-center gap-3 rounded-full border border-slate-700 bg-slate-900 py-1.5 pr-1.5 pl-4 text-xs text-slate-200 shadow-lg shadow-black/40"
      >
        Đã đổi nội dung
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-slate-700 px-3 py-1.5 font-semibold text-white hover:bg-slate-600"
          @click="runUndo"
        >
          <Undo2 class="h-3.5 w-3.5" /> Hoàn tác
        </button>
      </p>
    </div>

    <div
      v-if="target"
      class="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      @click.self="close"
    >
      <section
        ref="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Spin AI"
        tabindex="-1"
        class="flex max-h-[88dvh] w-full max-w-xl flex-col rounded-t-3xl border border-slate-800 bg-slate-900 text-sm text-slate-200 outline-none sm:rounded-3xl"
      >
        <header class="flex items-center gap-2 px-4 pt-4 pb-3">
          <WandSparkles class="h-4 w-4 text-violet-300" />
          <h2 class="flex-1 font-bold text-white">Spin AI</h2>
          <button
            type="button"
            aria-label="Đóng"
            class="cursor-pointer rounded-full p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
            @click="close"
          >
            <X class="h-4 w-4" />
          </button>
        </header>

        <div
          class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-800 px-4 pb-3"
        >
          <div role="group" aria-label="Số câu mới" class="flex items-center gap-0.5">
            <span class="mr-1 text-xs text-slate-400">Số câu</span>
            <button
              v-for="n in COUNTS"
              :key="n"
              type="button"
              :aria-pressed="count === n"
              :disabled="busy"
              :class="pillOf(count === n)"
              @click="count = n"
            >
              {{ n }}
            </button>
          </div>
          <div role="group" aria-label="Giọng văn" class="flex flex-wrap items-center gap-0.5">
            <button
              v-for="t in TONES"
              :key="t.id"
              type="button"
              :aria-pressed="tone === t.id"
              :disabled="busy"
              :class="pillOf(tone === t.id)"
              @click="tone = t.id"
            >
              {{ t.label }}
            </button>
          </div>
        </div>

        <div class="min-h-40 flex-1 space-y-2 overflow-y-auto p-4">
          <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
            {{ error }}
            <RouterLink
              v-if="error.includes('Cài đặt AI') || error.includes('Chưa nhập khóa API')"
              :to="aiSettingsPath(route.path)"
              class="font-semibold underline"
              @click="close"
              >Mở trang Cài đặt AI</RouterLink
            >
          </p>
          <p v-if="busy" class="flex items-center justify-center gap-2 py-6 text-slate-400">
            <Loader2 class="h-4 w-4 animate-spin text-violet-300" /> AI đang viết...
          </p>
          <template v-else>
            <div
              v-for="(o, i) in options"
              :key="i"
              class="flex items-start gap-3 rounded-2xl border p-3 transition"
              :class="
                o.on || !target.many
                  ? 'border-slate-700 bg-slate-950/60'
                  : 'border-slate-800 opacity-50'
              "
            >
              <input
                v-if="target.many"
                v-model="o.on"
                type="checkbox"
                :aria-label="`Dùng câu ${i + 1}`"
                class="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-violet-500"
              />
              <div class="min-w-0 flex-1">
                <p v-if="target.many && i === 0" class="mb-0.5 text-[11px] text-slate-400">
                  Câu gốc
                </p>
                <!-- eslint-disable-next-line vue/no-v-html -->
                <p
                  v-if="target.html"
                  class="break-words whitespace-pre-wrap"
                  v-html="shown(o.text)"
                />
                <p v-else class="break-words whitespace-pre-wrap">{{ o.text }}</p>
              </div>
              <button
                v-if="!target.many || i > 0"
                type="button"
                class="shrink-0 cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold transition hover:bg-slate-800"
                @click="apply(o.text)"
              >
                {{ target.many ? 'Chỉ dùng câu này' : 'Dùng câu này' }}
              </button>
            </div>
          </template>
        </div>

        <footer
          class="flex flex-wrap items-center gap-2 border-t border-slate-800 p-4"
          style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
        >
          <button
            v-if="target.many && options.length"
            type="button"
            :disabled="busy || chosen.length < 2"
            class="cursor-pointer rounded-xl bg-violet-600 px-4 py-2 font-semibold text-white transition hover:bg-violet-500 disabled:cursor-default disabled:opacity-40"
            @click="applyAll"
          >
            Dùng cả {{ chosen.length }} câu
          </button>
          <button
            type="button"
            :disabled="busy"
            class="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 px-4 py-2 font-semibold transition hover:bg-slate-800 disabled:cursor-default disabled:opacity-50"
            @click="generate"
          >
            <RefreshCw class="h-4 w-4" /> Viết lại
          </button>
          <p v-if="target.many && options.length" class="w-full text-xs text-slate-400">
            Lúc gửi, mỗi người hoặc nhóm nhận ngẫu nhiên một câu.
          </p>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

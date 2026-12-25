<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ArrowDownLeft, ArrowUpRight, Copy, Loader2, X } from 'lucide-vue-next';
import { useAiReplyStore } from '@/stores/aiReply';
import { useToastStore } from '@/stores/toast';
import { AI_VERDICT, aiApi, aiNickLabel, type AiExchangeDetail } from '@/utils/aiApi';
import { formatDateTimeVN } from '@/utils/time';

/** Toàn bộ một lượt hỏi AI: bên gửi đi, bên nhận về. */
const props = defineProps<{ id: string }>();
const emit = defineEmits<{ close: [] }>();

const KIND = { customer: 'Khách nhắn tới', redo: 'Bạn bấm soạn lại', test: 'Hỏi thử' };

const ai = useAiReplyStore();
const toast = useToastStore();
const data = ref<AiExchangeDetail | null>(null);
const error = ref('');

watch(
  () => props.id,
  async (id) => {
    data.value = null;
    error.value = '';
    try {
      const res = await aiApi.exchange(id);
      if (id === props.id) data.value = res;
    } catch (err) {
      if (id === props.id) error.value = (err as Error).message;
    }
  },
  { immediate: true }
);

const nick = computed(() => {
  const x = data.value;
  if (!x) return '';
  const found = ai.state.accounts.find((a) => a.platform === x.platform && a.id === x.account);
  return aiNickLabel(x.platform, found?.name || 'đã xóa');
});
/** "THÔNG TIN SHOP:\n..." → tên mục và nội dung */
const sections = computed(() =>
  (data.value?.instructions || []).map((text) => {
    const m = /^([^\n:]{3,50}):\n([\s\S]*)$/.exec(text);
    if (m && m[1] === m[1].toUpperCase()) {
      return { title: m[1][0] + m[1].slice(1).toLowerCase(), text: m[2] };
    }
    return { title: text.startsWith('Trả về JSON') ? 'Cách trả kết quả' : 'Vai trò và giờ', text };
  })
);
const raw = computed(() => {
  try {
    return JSON.stringify(JSON.parse(data.value?.raw || ''), null, 2);
  } catch {
    return data.value?.raw || '';
  }
});

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Đã chép');
  } catch {
    toast.error('Trình duyệt không cho chép');
  }
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const box = 'rounded-2xl border border-slate-800 bg-slate-900/70';
const summary =
  'cursor-pointer px-3.5 py-2.5 text-xs font-semibold text-slate-200 select-none hover:text-white';
const pre =
  'max-h-80 overflow-auto border-t border-slate-800 px-3.5 py-3 text-xs break-words whitespace-pre-wrap text-slate-300';
const heading = 'flex items-center gap-2 text-sm font-bold text-white';
const copyBtn =
  'ml-auto rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white';
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-40 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Đã gửi gì cho AI và nhận gì về"
        class="flex max-h-[92dvh] w-full max-w-5xl flex-col rounded-t-3xl border border-slate-700 bg-slate-950 sm:rounded-3xl"
      >
        <header class="flex items-start gap-3 border-b border-slate-800 px-4 py-3">
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-sm font-bold text-white">{{ data?.name || 'Lượt hỏi AI' }}</h2>
            <p v-if="data" class="text-xs text-slate-400">
              {{ nick }} · {{ KIND[data.kind] }} · {{ formatDateTimeVN(data.at) }}
            </p>
          </div>
          <button
            type="button"
            class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Đóng"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </header>

        <p v-if="error" role="alert" class="px-4 py-12 text-center text-sm text-rose-200">
          {{ error }}
        </p>
        <p
          v-else-if="!data"
          class="flex items-center justify-center gap-2 py-16 text-sm text-slate-400"
        >
          <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang tải...
        </p>
        <div
          v-else
          class="grid min-h-0 grid-cols-1 items-start gap-5 overflow-y-auto p-4 lg:grid-cols-2"
          style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
        >
          <section class="min-w-0 space-y-3">
            <h3 :class="heading">
              <ArrowUpRight class="h-4 w-4 text-sky-400" /> Gửi đi
              <span class="text-xs font-normal text-slate-400 tabular-nums"
                >{{ data.model }}{{ data.tokensIn ? ` · ${data.tokensIn} token` : '' }}</span
              >
            </h3>
            <div :class="[box, 'space-y-2 p-3.5']">
              <p class="text-xs font-semibold text-slate-200">Cuộc trò chuyện</p>
              <div
                v-for="(t, i) in data.turns"
                :key="i"
                class="flex"
                :class="t.role === 'assistant' ? 'justify-end' : ''"
              >
                <p
                  class="max-w-[85%] rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-line"
                  :class="
                    t.role === 'assistant'
                      ? 'rounded-br-md bg-sky-600/90 text-white'
                      : 'rounded-bl-md bg-slate-800 text-slate-100'
                  "
                >
                  {{ t.text }}
                </p>
              </div>
            </div>
            <div :class="[box, 'divide-y divide-slate-800 overflow-hidden']">
              <details v-for="(s, i) in sections" :key="i">
                <summary :class="summary">{{ s.title }}</summary>
                <pre :class="[pre, 'font-sans']">{{ s.text }}</pre>
              </details>
              <details>
                <summary :class="[summary, 'text-slate-400']">
                  Nguyên văn gửi đi (không kèm khóa API)
                </summary>
                <pre :class="pre">{{ data.request }}</pre>
                <div class="flex border-t border-slate-800 p-1">
                  <button type="button" :class="copyBtn" aria-label="Chép" @click="copy(data.request)">
                    <Copy class="h-4 w-4" />
                  </button>
                </div>
              </details>
            </div>
          </section>

          <section class="min-w-0 space-y-3">
            <h3 :class="heading">
              <ArrowDownLeft class="h-4 w-4 text-emerald-400" /> Nhận về
              <span class="text-xs font-normal text-slate-400 tabular-nums"
                >{{ (data.ms / 1000).toFixed(1) }} giây{{
                  data.tokensOut ? ` · ${data.tokensOut} token` : ''
                }}{{ data.tries > 1 ? ` · gọi ${data.tries} lần` : '' }}</span
              >
            </h3>
            <p
              v-if="data.error"
              role="alert"
              class="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-200"
            >
              {{ data.error }}
            </p>
            <dl v-if="data.action" :class="[box, 'space-y-3 p-3.5 text-sm']">
              <div>
                <dt class="text-xs text-slate-400">AI quyết định</dt>
                <dd class="mt-1">
                  <span
                    class="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold"
                    :class="AI_VERDICT[data.action].cls"
                    >{{ AI_VERDICT[data.action].label }}</span
                  >
                </dd>
              </div>
              <div v-if="data.text">
                <dt class="text-xs text-slate-400">Câu trả lời</dt>
                <dd class="mt-1 break-words whitespace-pre-line text-white">{{ data.text }}</dd>
              </div>
              <div v-if="data.reason">
                <dt class="text-xs text-slate-400">Lý do</dt>
                <dd class="mt-1 break-words text-slate-200">{{ data.reason }}</dd>
              </div>
              <div>
                <dt class="text-xs text-slate-400">Kịch bản đã dùng</dt>
                <dd class="mt-1" :class="data.script ? 'text-violet-300' : 'text-slate-400'">
                  {{ data.script || 'Không dùng' }}
                </dd>
              </div>
            </dl>
            <div v-if="raw" :class="[box, 'overflow-hidden']">
              <div class="flex items-center py-1 pr-1.5 pl-3.5">
                <p class="text-xs font-semibold text-slate-200">Nguyên văn AI trả về</p>
                <button type="button" :class="copyBtn" aria-label="Chép" @click="copy(raw)">
                  <Copy class="h-4 w-4" />
                </button>
              </div>
              <pre :class="pre">{{ raw }}</pre>
            </div>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

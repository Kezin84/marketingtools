<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  BellOff,
  ArrowLeftRight,
  ExternalLink,
  Loader2,
  RefreshCw,
  Send,
  Trash2,
  TriangleAlert,
} from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { aiApi, aiNickLabel, type AiDraft } from '@/utils/aiApi';
import { formatRelativeTime } from '@/utils/time';

/** Một câu AI soạn sẵn, sửa được trước khi gửi. */
const props = defineProps<{ draft: AiDraft; nick: string }>();
const emit = defineEmits<{ exchange: [id: string] }>();

const ai = useAiReplyStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const text = ref(props.draft.text);
const hint = ref('');
const redoing = ref(false);
const busy = ref<'' | 'send' | 'redo' | 'drop' | 'mute'>('');
/** Câu AI soạn mà ô nhập đang dựa vào */
const base = ref(props.draft.text);
const edited = computed(() => text.value !== base.value);
const newer = computed(() => edited.value && props.draft.text !== base.value);

// Khách nhắn thêm thì AI soạn câu mới, nhưng không đè lên chữ đang sửa dở
watch(
  () => props.draft.id,
  () => {
    if (!edited.value) useNew();
  }
);
function useNew(): void {
  text.value = props.draft.text;
  base.value = props.draft.text;
}

async function run(kind: typeof busy.value, fn: () => Promise<unknown>): Promise<boolean> {
  if (busy.value) return false;
  busy.value = kind;
  try {
    await ai.act(fn);
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  } finally {
    busy.value = '';
  }
}

async function send(): Promise<void> {
  if (!text.value.trim()) return;
  const { id, name } = props.draft;
  if (await run('send', () => aiApi.send(id, text.value))) toast.success(`Đã gửi cho ${name}`);
}
async function redo(): Promise<void> {
  const ok = await run('redo', async () => {
    const next = await aiApi.redo(props.draft.id, hint.value);
    text.value = next.text;
    base.value = next.text;
  });
  if (!ok) return;
  hint.value = '';
  redoing.value = false;
}
async function mute(): Promise<void> {
  const { platform, account, chat, name } = props.draft;
  const ok = await confirm.ask({
    title: `Không cho AI trả lời ${name}?`,
    message: 'Từ giờ AI bỏ qua tin của người này. Bật lại được trong mục Bật tắt.',
    confirmText: 'Bỏ qua người này',
    variant: 'warning',
  });
  if (ok) await run('mute', () => aiApi.mute({ platform, account, chat, name }, true));
}

const smallBtn =
  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50';
</script>

<template>
  <article class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
    <header class="flex items-center gap-3">
      <AiNickAvatar :id="draft.account" :platform="draft.platform" :name="nick" />
      <div class="min-w-0 flex-1">
        <h3 class="truncate text-sm font-bold text-white">{{ draft.name }}</h3>
        <p class="truncate text-xs text-slate-400">
          {{ aiNickLabel(draft.platform, nick) }} ·
          {{ formatRelativeTime(draft.createdAt) }}
        </p>
      </div>
      <RouterLink v-if="draft.url" :to="draft.url" :class="smallBtn" title="Mở cuộc trò chuyện">
        <ExternalLink class="h-4 w-4" /><span class="hidden sm:inline">Mở chat</span>
      </RouterLink>
    </header>

    <p
      class="mt-3 max-h-40 w-fit max-w-full overflow-y-auto rounded-2xl rounded-tl-md bg-slate-800 px-3.5 py-2 text-sm break-words whitespace-pre-line text-slate-100"
    >
      {{ draft.question || '[Không đọc được tin của khách]' }}
    </p>
    <p
      v-if="draft.human || draft.reason"
      class="mt-2 flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
    >
      <TriangleAlert class="mt-px h-3.5 w-3.5 shrink-0" />
      <span class="min-w-0 break-words">{{ draft.reason || 'AI thấy câu này cần bạn xem.' }}</span>
    </p>
    <p v-if="draft.script" class="mt-2 truncate text-xs text-violet-300">
      Theo kịch bản: {{ draft.script }}
    </p>
    <p v-if="newer" class="mt-2 text-xs text-sky-300">
      Khách nhắn thêm, AI đã soạn câu mới.
      <button type="button" class="font-semibold underline" @click="useNew">Dùng câu mới</button>
    </p>

    <textarea
      data-spin="one"
      v-model="text"
      rows="3"
      maxlength="4000"
      :aria-label="`Câu trả lời cho ${draft.name}`"
      placeholder="AI chưa có câu gợi ý, gõ câu trả lời vào đây"
      class="mt-3 field-sizing-content max-h-72 min-h-20 w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
    />

    <form v-if="redoing" class="mt-2 flex gap-2" @submit.prevent="redo">
      <input
        v-model="hint"
        type="text"
        maxlength="500"
        placeholder="Dặn thêm, ví dụ: giảm cho khách 10k"
        aria-label="Dặn AI soạn lại"
        class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
      />
      <button
        type="submit"
        :disabled="busy !== ''"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
      >
        <Loader2 v-if="busy === 'redo'" class="h-4 w-4 animate-spin" /> Soạn
      </button>
    </form>

    <footer class="mt-2 flex flex-wrap items-center gap-1">
      <button type="button" :disabled="busy !== ''" :class="smallBtn" @click="redoing = !redoing">
        <RefreshCw class="h-4 w-4" /> Soạn lại
      </button>
      <button
        type="button"
        :disabled="busy !== ''"
        :class="smallBtn"
        title="Không gửi câu này"
        @click="run('drop', () => aiApi.drop(draft.id))"
      >
        <Trash2 class="h-4 w-4" /> Bỏ
      </button>
      <button
        type="button"
        :disabled="busy !== ''"
        :class="smallBtn"
        title="AI không trả lời người này nữa"
        :aria-label="`Không cho AI trả lời ${draft.name}`"
        @click="mute"
      >
        <BellOff class="h-4 w-4" />
      </button>
      <button
        v-if="draft.exchange"
        type="button"
        :class="smallBtn"
        title="Xem đã gửi gì cho AI và AI trả về gì"
        aria-label="Xem đã gửi gì cho AI và AI trả về gì"
        @click="emit('exchange', draft.exchange)"
      >
        <ArrowLeftRight class="h-4 w-4" />
      </button>
      <button
        type="button"
        :disabled="busy !== '' || !text.trim()"
        class="ml-auto inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
        @click="send"
      >
        <Loader2 v-if="busy === 'send'" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" /> Gửi
      </button>
    </footer>
  </article>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowLeftRight,
  BellOff,
  ExternalLink,
  Languages,
  Loader2,
  Pencil,
  RefreshCw,
  Send,
  TriangleAlert,
} from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import StageBubble from '@/components/page/StageBubble.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import type { MoreItem } from '@/utils/moreMenu';
import { aiApi, type AiDraft } from '@/utils/aiApi';
import { formatRelativeTime } from '@/utils/time';
import { needsVietnameseTranslation, translateMessage } from '@/utils/translate';
import { isVietnameseCode } from '@/utils/voice/languages';

/** Một câu AI soạn sẵn, sửa được trước khi gửi. */
const props = defineProps<{ draft: AiDraft; nick: string }>();
const emit = defineEmits<{
  exchange: [id: string];
  /** Chữ đang có trong ô, để nút Gửi hết gửi đúng câu đã sửa */
  text: [text: string];
}>();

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
/** Đang mở ô sửa. AI chưa có câu nào thì mở sẵn */
const editing = ref(!props.draft.text);
const translating = ref(false);
const questionVi = ref('');
const replyVi = ref('');
const maybeForeign = computed(
  () =>
    needsVietnameseTranslation(props.draft.question || '') ||
    needsVietnameseTranslation(text.value || '')
);
watch(text, (t) => {
  replyVi.value = '';
  emit('text', t);
});
const newer = computed(() => edited.value && props.draft.text !== base.value);

async function translateForReview(): Promise<void> {
  if (translating.value) return;
  translating.value = true;
  try {
    const q = props.draft.question.trim();
    const a = text.value.trim();
    const [rq, ra] = await Promise.all([
      q && needsVietnameseTranslation(q)
        ? translateMessage({ text: q, targetLang: 'vi', direction: 'in' }).catch(() => null)
        : Promise.resolve(null),
      a && needsVietnameseTranslation(a)
        ? translateMessage({ text: a, targetLang: 'vi', direction: 'in' }).catch(() => null)
        : Promise.resolve(null),
    ]);
    questionVi.value =
      rq && rq.provider !== 'same' && !isVietnameseCode(rq.detectedLang) ? rq.text : '';
    replyVi.value =
      ra && ra.provider !== 'same' && !isVietnameseCode(ra.detectedLang) ? ra.text : '';
    if (!questionVi.value && !replyVi.value) toast.info('Nội dung này đã là tiếng Việt rồi');
  } catch (err) {
    toast.error((err as Error).message || 'Không dịch được');
  } finally {
    translating.value = false;
  }
}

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
  editing.value = !text.value;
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

const menu = computed<MoreItem[]>(() => [
  {
    label: 'Bảo AI soạn lại',
    icon: RefreshCw,
    disabled: busy.value !== '',
    run: () => (redoing.value = !redoing.value),
  },
  ...(props.draft.url
    ? [{ label: 'Mở cuộc trò chuyện', icon: ExternalLink, to: props.draft.url }]
    : []),
  ...(props.draft.exchange
    ? [
        {
          label: 'Xem AI đã đọc gì',
          icon: ArrowLeftRight,
          run: () => emit('exchange', props.draft.exchange!),
        },
      ]
    : []),
  {
    label: 'Không cho AI trả lời người này',
    icon: BellOff,
    disabled: busy.value !== '',
    run: mute,
  },
]);
</script>

<template>
  <article class="flex flex-col rounded-2xl bg-[#17212b] p-3.5 lg:p-4">
    <header class="flex items-center gap-2.5" style="--av: 40px">
      <AccountPicture src="" :name="draft.name" size="rail" />
      <div class="min-w-0 flex-1">
        <h3 class="truncate text-sm font-bold text-white">{{ draft.name }}</h3>
        <p class="truncate text-[13px] text-slate-400">Nhắn cho {{ nick }}</p>
      </div>
      <span class="shrink-0 text-xs text-slate-400">{{ formatRelativeTime(draft.createdAt) }}</span>
      <MoreMenu :items="menu" label="Tuỳ chọn khác" />
    </header>

    <div class="tg-chat-bg mt-3 flex-1 space-y-2.5 rounded-2xl p-3">
      <StageBubble side="other">
        <p class="max-h-40 overflow-y-auto break-words whitespace-pre-line">
          {{ draft.question || '[Không đọc được tin của khách]' }}
        </p>
        <p
          v-if="questionVi"
          class="mt-1.5 border-t border-white/10 pt-1 text-xs text-(--chat-tick) whitespace-pre-line"
        >
          Tiếng Việt: {{ questionVi }}
        </p>
      </StageBubble>
      <StageBubble v-if="!editing" press title="Bấm để sửa" @click="editing = true">
        <p class="text-[13px] font-bold text-(--chat-tick)">
          {{ edited ? 'Bạn đã sửa' : 'AI soạn' }}{{ draft.script ? ` · ${draft.script}` : '' }}
        </p>
        <p class="max-h-72 overflow-y-auto break-words whitespace-pre-line">{{ text }}</p>
        <p
          v-if="replyVi"
          class="mt-1.5 border-t border-white/10 pt-1 text-xs text-emerald-300 whitespace-pre-line"
        >
          Dịch nghĩa: {{ replyVi }}
        </p>
      </StageBubble>
      <textarea
        v-else
        v-model="text"
        data-spin="one"
        rows="3"
        maxlength="4000"
        :aria-label="`Câu trả lời cho ${draft.name}`"
        placeholder="AI chưa có câu gợi ý, gõ câu trả lời vào đây"
        class="field field-sizing-content max-h-72 min-h-20 resize-none ring-1 ring-white/10"
      />
    </div>

    <p
      v-if="draft.human || draft.reason"
      class="mt-2.5 flex items-start gap-2 text-[13px] text-[#ffc857]"
    >
      <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
      <span class="min-w-0 break-words">{{ draft.reason || 'AI thấy câu này cần bạn xem.' }}</span>
    </p>
    <p v-if="newer" class="mt-2.5 text-[13px] text-(--chat-tick)">
      Khách nhắn thêm, AI đã soạn câu mới.
      <button type="button" class="cursor-pointer font-semibold underline" @click="useNew">
        Dùng câu mới
      </button>
    </p>

    <form v-if="redoing" class="mt-3 flex gap-2" @submit.prevent="redo">
      <input
        v-model="hint"
        type="text"
        maxlength="500"
        placeholder="Dặn thêm, ví dụ: giảm cho khách 10k"
        aria-label="Dặn AI soạn lại"
        class="field flex-1"
      />
      <button type="submit" :disabled="busy !== ''" class="pbtn">
        <Loader2 v-if="busy === 'redo'" class="h-4 w-4 animate-spin" /> Soạn lại
      </button>
    </form>

    <footer class="mt-3 flex items-center gap-2">
      <button
        type="button"
        :disabled="busy !== ''"
        class="pbtn is-bad"
        title="Không gửi câu này"
        @click="run('drop', () => aiApi.drop(draft.id))"
      >
        Bỏ
      </button>
      <button
        type="button"
        class="pbtn"
        :aria-pressed="editing"
        :disabled="!text"
        @click="editing = !editing"
      >
        <Pencil class="h-4 w-4" /> {{ editing ? 'Xem lại' : 'Sửa' }}
      </button>
      <button
        v-if="maybeForeign"
        type="button"
        class="pbtn"
        :disabled="translating"
        title="Dịch câu khách và câu AI soạn sang tiếng Việt để kiểm tra"
        @click="translateForReview"
      >
        <Loader2 v-if="translating" class="h-4 w-4 animate-spin" />
        <Languages v-else class="h-4 w-4" /> Dịch Việt
      </button>
      <button
        type="button"
        :disabled="busy !== '' || !text.trim()"
        class="pbtn is-main ml-auto"
        @click="send"
      >
        <Loader2 v-if="busy === 'send'" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" /> Gửi
      </button>
    </footer>
  </article>
</template>

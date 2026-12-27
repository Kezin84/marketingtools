<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Loader2 } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import {
  AI_VERDICT,
  aiApi,
  aiGroupOf,
  aiNickLabel,
  type AiExchange,
  type AiGroup,
  type AiPlatform,
} from '@/utils/aiApi';
import { formatDateTimeVN } from '@/utils/time';

/** Từng lượt hỏi AI: gửi câu gì, nhận câu gì. Bấm vào để xem đầy đủ. */
const props = defineProps<{ group: AiGroup; account: string }>();
const emit = defineEmits<{ open: [id: string] }>();

const KIND = { customer: '', redo: 'Soạn lại', test: 'Hỏi thử' };

const ai = useAiReplyStore();
const items = ref<AiExchange[] | null>(null);
const error = ref('');
let run = 0;

async function load(): Promise<void> {
  const at = ++run;
  try {
    const res = await aiApi.exchanges(props.group, props.account);
    if (at !== run) return;
    items.value = res.items;
    error.value = '';
  } catch (err) {
    if (at === run) error.value = (err as Error).message;
  }
}
watch(
  () => [props.group, props.account],
  () => {
    items.value = null;
    void load();
  },
  { immediate: true }
);
// Có lượt mới thì tải lại
watch(() => ai.state.lastExchange, load);
onBeforeUnmount(() => run++);

const usage = computed(() =>
  ai.state.accounts
    .filter((a) =>
      props.account ? a.key === props.account : aiGroupOf(a.platform) === props.group
    )
    .reduce(
      (sum, a) => ({
        calls: sum.calls + (a.usage?.calls || 0),
        tokensIn: sum.tokensIn + (a.usage?.tokensIn || 0),
        tokensOut: sum.tokensOut + (a.usage?.tokensOut || 0),
      }),
      { calls: 0, tokensIn: 0, tokensOut: 0 }
    )
);
const num = (n: number): string => n.toLocaleString('vi-VN');
const nickOf = (platform: AiPlatform, id: string): string =>
  ai.state.accounts.find((a) => a.platform === platform && a.id === id)?.name || 'đã xóa';
</script>

<template>
  <div class="space-y-3">
    <p class="text-xs text-slate-400">
      Hôm nay: <b class="text-slate-200">{{ num(usage.calls) }}</b> lượt, gửi đi
      <b class="text-slate-200">{{ num(usage.tokensIn) }}</b> token, nhận về
      <b class="text-slate-200">{{ num(usage.tokensOut) }}</b> token. Giữ 60 lượt gần nhất của mỗi
      nick, tối đa 7 ngày.
    </p>
    <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-sm text-[#ffb4a8]">
      {{ error }}
      <button type="button" class="ml-1 font-semibold underline" @click="load">Thử lại</button>
    </p>
    <p
      v-else-if="!items"
      class="flex items-center justify-center gap-2 py-12 text-sm text-slate-400"
    >
      <Loader2 class="h-4 w-4 animate-spin text-(--chat-tick)" /> Đang tải...
    </p>
    <p
      v-else-if="items.length === 0"
      class="rounded-2xl px-4 py-10 text-center text-sm text-slate-400 bg-[#17212b]"
    >
      Chưa có lượt hỏi AI nào. Khách nhắn tới hoặc bạn hỏi thử thì hiện ở đây.
    </p>
    <ul
      v-if="items?.length"
      class="divide-y divide-slate-800/80 overflow-hidden rounded-2xl bg-[#17212b]"
    >
      <li v-for="x in items" :key="x.id">
        <button
          type="button"
          class="flex w-full cursor-pointer gap-3 px-3.5 py-3 text-left transition hover:bg-slate-800/50"
          @click="emit('open', x.id)"
        >
          <AiNickAvatar
            :id="x.account"
            :platform="x.platform"
            :name="nickOf(x.platform, x.account)"
          />
          <span class="min-w-0 flex-1">
            <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <b class="min-w-0 truncate text-sm text-white">{{ x.name }}</b>
              <span
                v-if="x.error || x.action"
                class="rounded-full px-2 py-0.5 text-xs font-semibold"
                :class="x.action ? AI_VERDICT[x.action].cls : 'bg-rose-500/15 text-[#ffb4a8]'"
                >{{ x.action ? AI_VERDICT[x.action].label : 'Lỗi' }}</span
              >
              <span
                v-if="x.script"
                class="max-w-48 truncate rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-semibold text-violet-300"
                >{{ x.script }}</span
              >
              <span v-if="KIND[x.kind] && x.name !== KIND[x.kind]" class="text-xs text-slate-400">{{
                KIND[x.kind]
              }}</span>
            </span>
            <span class="block truncate text-xs text-slate-500">
              {{ aiNickLabel(x.platform, nickOf(x.platform, x.account)) }} ·
              {{ formatDateTimeVN(x.at) }} · {{ (x.ms / 1000).toFixed(1) }} giây ·
              {{ num(x.tokensIn + x.tokensOut) }} token
            </span>
            <span class="mt-1.5 flex items-start gap-1.5 text-sm text-slate-300">
              <ArrowUpRight
                class="mt-0.5 h-4 w-4 shrink-0 text-(--chat-tick)"
                aria-label="Gửi đi"
              />
              <span class="line-clamp-2 min-w-0 break-words">{{
                x.question || '(không có chữ)'
              }}</span>
            </span>
            <span
              class="mt-1 flex items-start gap-1.5 text-sm"
              :class="x.error ? 'text-[#ffb4a8]' : 'text-slate-100'"
            >
              <ArrowDownLeft class="mt-0.5 h-4 w-4 shrink-0 text-[#7ee0a0]" aria-label="Nhận về" />
              <span class="line-clamp-2 min-w-0 break-words">{{
                x.error || x.text || x.reason || '(không có chữ)'
              }}</span>
            </span>
          </span>
          <ChevronRight class="mt-1 h-4 w-4 shrink-0 text-slate-500" />
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { FlaskConical, Loader2 } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import {
  AI_VERDICT,
  aiApi,
  aiGroupOf,
  aiNickLabel,
  type AiGroup,
  type AiTestResult,
} from '@/utils/aiApi';

/** Đóng vai khách hỏi thử một nick, không gửi cho ai. */
const props = defineProps<{
  group: AiGroup;
  /** Nick đang xem, rỗng = tự chọn trong danh sách */
  account: string;
  /** Vì sao chưa thử được */
  block?: string;
}>();
const emit = defineEmits<{ exchange: [id: string] }>();

const ai = useAiReplyStore();
const question = ref('');
const picked = ref('');
const testing = ref(false);
const result = ref<AiTestResult | null>(null);
const error = ref('');

const nicks = computed(() => {
  const all = ai.state.accounts.filter((a) =>
    props.account ? a.key === props.account : aiGroupOf(a.platform) === props.group
  );
  const on = all.filter((a) => a.mode !== 'off');
  return on.length ? on : all;
});
const nick = computed(() => nicks.value.find((a) => a.key === picked.value) || nicks.value[0]);
watch(
  () => nick.value?.key,
  () => {
    result.value = null;
    error.value = '';
  }
);

async function test(): Promise<void> {
  if (testing.value || !question.value.trim()) return;
  testing.value = true;
  result.value = null;
  error.value = '';
  try {
    result.value = await aiApi.test(nick.value?.key || '', question.value);
    void ai.load();
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <form
    class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5"
    @submit.prevent="test"
  >
    <h2 class="flex items-center gap-2 text-sm font-bold text-white">
      <FlaskConical class="h-4 w-4 text-sky-400" /> Thử hỏi AI
    </h2>
    <p class="mt-1 text-xs text-slate-400">
      Đóng vai khách hỏi
      <b v-if="nick" class="text-slate-200">{{ aiNickLabel(nick.platform, nick.name) }}</b
      ><template v-else>shop</template>. Không gửi cho ai cả.
    </p>
    <div
      v-if="nicks.length > 1"
      role="group"
      aria-label="Thử với nick"
      class="mt-3 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto"
    >
      <button
        v-for="a in nicks"
        :key="a.key"
        type="button"
        :aria-pressed="nick?.key === a.key"
        class="flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border py-0.5 pr-3 pl-0.5 text-xs font-semibold transition"
        :class="
          nick?.key === a.key
            ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
            : 'border-slate-700 text-slate-300 hover:bg-slate-800'
        "
        @click="picked = a.key"
      >
        <AiNickAvatar :id="a.id" :platform="a.platform" :name="a.name" />
        <span class="truncate">{{ a.name }}</span>
      </button>
    </div>
    <textarea
      v-model="question"
      rows="2"
      maxlength="1500"
      aria-label="Câu khách hỏi thử"
      placeholder="Áo đen còn size L không shop?"
      class="mt-3 w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
    />
    <button
      type="submit"
      :disabled="testing || !question.trim() || Boolean(block)"
      class="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
    >
      <Loader2 v-if="testing" class="h-4 w-4 animate-spin" />
      {{ block || (testing ? 'AI đang trả lời...' : 'Hỏi thử') }}
    </button>
    <p v-if="error" role="alert" class="mt-3 text-xs text-rose-300">{{ error }}</p>
    <div v-if="result" class="mt-3 space-y-2" aria-live="polite">
      <span
        class="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold"
        :class="AI_VERDICT[result.action].cls"
        >{{ AI_VERDICT[result.action].label }}</span
      >
      <p
        v-if="result.text"
        class="rounded-2xl rounded-tr-md bg-sky-600/90 px-3.5 py-2 text-sm break-words whitespace-pre-line text-white"
      >
        {{ result.text }}
      </p>
      <p v-if="result.reason" class="text-xs text-slate-400">{{ result.reason }}</p>
      <p v-if="ai.hasScripts" class="text-xs text-violet-300">
        {{ result.script ? `Theo kịch bản: ${result.script}` : 'Không dùng kịch bản nào' }}
      </p>
      <p class="text-xs text-slate-500 tabular-nums">
        {{ (result.ms / 1000).toFixed(1) }} giây, {{ result.tokensIn }} token vào,
        {{ result.tokensOut }} token ra
      </p>
      <button
        v-if="result.exchange"
        type="button"
        class="text-xs font-semibold text-sky-300 hover:underline"
        @click="emit('exchange', result.exchange)"
      >
        Xem đã gửi gì và nhận gì
      </button>
    </div>
  </form>
</template>

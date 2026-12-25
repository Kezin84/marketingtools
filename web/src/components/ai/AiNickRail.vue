<script setup lang="ts">
import { computed } from 'vue';
import { Layers } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import {
  AI_GROUP_LABEL,
  AI_PLATFORM_LABEL,
  aiGroupOf,
  type AiGroup,
  type AiMode,
  type AiPlatform,
} from '@/utils/aiApi';

/** Danh sách nick của một nền tảng. PC là cột bên trái, điện thoại là hàng kéo ngang. */
const props = defineProps<{ group: AiGroup }>();
/** Mã nick đang xem, rỗng = mọi nick */
const picked = defineModel<string>({ required: true });

const MODE: Record<AiMode, { label: string; dot: string; text: string }> = {
  off: { label: 'Đang tắt', dot: 'bg-slate-500', text: 'text-slate-500' },
  draft: { label: 'Soạn sẵn', dot: 'bg-sky-400', text: 'text-sky-300' },
  auto: { label: 'Tự gửi', dot: 'bg-emerald-400', text: 'text-emerald-300' },
};

const ai = useAiReplyStore();
const nicks = computed(() => ai.state.accounts.filter((a) => aiGroupOf(a.platform) === props.group));
const sections = computed(() =>
  (Object.keys(AI_PLATFORM_LABEL) as AiPlatform[])
    .map((platform) => ({ platform, nicks: nicks.value.filter((a) => a.platform === platform) }))
    .filter((s) => s.nicks.length > 0)
);
const waiting = computed(() => {
  const map: Record<string, number> = {};
  for (const d of ai.state.drafts) {
    const key = `${d.platform}:${d.account}`;
    map[key] = (map[key] || 0) + 1;
  }
  return map;
});
const total = computed(() => nicks.value.reduce((sum, a) => sum + (waiting.value[a.key] || 0), 0));
const running = computed(() => nicks.value.filter((a) => a.mode !== 'off').length);

const row =
  'flex shrink-0 cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition lg:w-full';
const rowCls = (on: boolean): string =>
  on ? 'border-sky-500/50 bg-sky-500/12' : 'border-transparent hover:bg-slate-800/60';
const badge =
  'ml-auto shrink-0 rounded-full bg-red-500 px-1.5 text-[10px] leading-4 font-bold text-white';
</script>

<template>
  <nav
    aria-label="Chọn nick"
    class="flex gap-1 overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-1.5 lg:max-h-full lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto"
  >
    <button
      type="button"
      :aria-pressed="picked === ''"
      :class="[row, rowCls(picked === '')]"
      @click="picked = ''"
    >
      <span
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white"
        ><Layers class="h-4 w-4"
      /></span>
      <span class="min-w-0">
        <span class="block truncate text-xs font-semibold text-white"
          >Mọi nick {{ AI_GROUP_LABEL[group] }}</span
        >
        <span class="block truncate text-[11px] text-slate-400"
          >{{ running }}/{{ nicks.length }} nick bật AI</span
        >
      </span>
      <span v-if="total" :class="badge">{{ total }}</span>
    </button>
    <template v-for="s in sections" :key="s.platform">
      <p
        v-if="sections.length > 1"
        class="hidden px-2.5 pt-2.5 pb-1 text-[11px] font-bold tracking-wide text-slate-500 uppercase lg:block"
      >
        {{ AI_PLATFORM_LABEL[s.platform] }}
      </p>
      <button
        v-for="a in s.nicks"
        :key="a.key"
        type="button"
        :aria-pressed="picked === a.key"
        :title="a.name"
        :class="[row, rowCls(picked === a.key)]"
        @click="picked = a.key"
      >
        <AiNickAvatar :id="a.id" :platform="a.platform" :name="a.name" />
        <span class="max-w-36 min-w-0">
          <span class="block truncate text-xs font-semibold text-white">{{ a.name }}</span>
          <span class="flex items-center gap-1.5 text-[11px]" :class="MODE[a.mode].text">
            <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="MODE[a.mode].dot" />
            <span class="truncate">{{ MODE[a.mode].label }}{{ a.ready ? '' : ', mất kết nối' }}</span>
          </span>
        </span>
        <span v-if="waiting[a.key]" :class="badge">{{ waiting[a.key] }}</span>
      </button>
    </template>
  </nav>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowLeft, ChevronDown, ChevronUp, Hand, Timer, Users, Zap } from 'lucide-vue-next';
import NickTick from '@/components/page/NickTick.vue';
import PageHead from '@/components/page/PageHead.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import StepForm from '@/components/playbooks/StepForm.vue';
import StepPost from '@/components/playbooks/StepPost.vue';
import StepStory from '@/components/playbooks/StepStory.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { PlaybookStepDef } from '@/types';
import { kindOf, needsPress, sayScope } from '@/utils/playbooks';

/** Màn sửa một việc. Sửa thẳng vào `step`, trang ngoài lo phần lưu. */
const props = defineProps<{
  step: PlaybookStepDef;
  steps: PlaybookStepDef[];
  /** Nằm trong chuỗi nào, hoặc của nick nào */
  sub: string;
  /** Sửa riêng cho một nick */
  own?: string;
}>();
const emit = defineEmits<{ back: []; go: [index: number] }>();
defineSlots<{ default?(): unknown }>();
const accounts = useAccountsStore();
const story = ref<InstanceType<typeof StepStory> | null>(null);
const flush = async (): Promise<boolean> => (await story.value?.flush()) ?? true;
defineExpose({ flush });

const at = computed(() => props.steps.findIndex((s) => s.id === props.step.id));
async function leave(to?: number): Promise<void> {
  if (!(await flush())) return;
  if (to === undefined) emit('back');
  else emit('go', to);
}
const nameOf = (id: string): string => accounts.getAccountById(id)?.nick || 'nick đã xoá';
const scope = computed(() => {
  const s = sayScope(props.step, nameOf);
  return s ? s[0]!.toUpperCase() + s.slice(1) : 'Nick nào cũng làm';
});
const SCOPES = [
  ['all', 'Nick nào cũng làm'],
  ['include', 'Chỉ các nick chọn dưới đây'],
  ['exclude', 'Trừ các nick chọn dưới đây'],
] as const;
function flip(id: string): void {
  const s = props.step;
  const now = s.accountScopeIds || [];
  s.accountScopeIds = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
}
const kind = computed(() => kindOf(props.step.type));
</script>

<template>
  <PageHead>
    <template #lead>
      <button type="button" class="icon-btn" aria-label="Quay lại chuỗi việc" @click="leave()">
        <ArrowLeft class="h-5 w-5" />
      </button>
    </template>
    <template #title>
      <input
        v-model="step.title"
        type="text"
        class="-ml-1.5 w-full min-w-0 truncate rounded-md bg-transparent px-1.5 text-[15.5px] leading-snug font-bold text-white outline-none hover:bg-white/5 focus:bg-white/10"
        aria-label="Tên việc"
        :placeholder="kind.label"
      />
    </template>
    <template #sub>
      <p class="truncate text-xs text-[#93a3b4]">Việc {{ at + 1 }}/{{ steps.length }}, {{ sub }}</p>
    </template>
    <button
      type="button"
      class="icon-btn max-lg:hidden"
      title="Việc trước"
      aria-label="Việc trước"
      :disabled="at <= 0"
      @click="leave(at - 1)"
    >
      <ChevronUp class="h-5 w-5" />
    </button>
    <button
      type="button"
      class="icon-btn max-lg:hidden"
      title="Việc sau"
      aria-label="Việc sau"
      :disabled="at >= steps.length - 1"
      @click="leave(at + 1)"
    >
      <ChevronDown class="h-5 w-5" />
    </button>
    <slot />
  </PageHead>

  <div
    class="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto [&>*]:shrink-0 border-b border-black/30 bg-[#17212b] px-4 py-2.5"
  >
    <ChipPop
      v-if="!own"
      :label="scope"
      :icon="Users"
      :on="(step.accountScopeMode || 'all') !== 'all'"
      title="Nick nào làm việc này"
    >
      <div class="space-y-1">
        <label
          v-for="[id, label] in SCOPES"
          :key="id"
          class="flex cursor-pointer items-center gap-2.5 py-1"
        >
          <input
            type="radio"
            name="nick-lam-viec"
            class="h-4 w-4 accent-(--chat-tick)"
            :checked="(step.accountScopeMode || 'all') === id"
            @change="step.accountScopeMode = id"
          />
          {{ label }}
        </label>
      </div>
      <div
        v-if="(step.accountScopeMode || 'all') !== 'all'"
        class="mt-2 border-t border-white/10 pt-2"
      >
        <div
          v-for="a in accounts.orderedAccounts"
          :key="a.id"
          class="side-row flex items-center gap-2 px-2 py-1.5"
          @click="flip(a.id)"
        >
          <span class="min-w-0 flex-1 truncate">{{ a.nick }}</span>
          <NickTick
            :on="(step.accountScopeIds || []).includes(a.id)"
            :label="`Chọn ${a.nick}`"
            @flip="flip(a.id)"
          />
        </div>
      </div>
    </ChipPop>
    <button
      v-if="step.type !== 'manual_sop'"
      type="button"
      class="chip"
      title="Bấm để đổi"
      @click="step.executionMode = needsPress(step) ? 'auto' : 'manual'"
    >
      <Hand v-if="needsPress(step)" class="h-3.5 w-3.5 text-[#ffc857]" />
      <Zap v-else class="h-3.5 w-3.5" />
      {{ needsPress(step) ? 'Chờ bấm mới làm' : 'Tự làm' }}
    </button>
    <ChipPop
      v-if="step.type !== 'wait'"
      :label="`Xong nghỉ ${step.delayAfterMinSec ?? 25} tới ${step.delayAfterMaxSec ?? 65} giây`"
      :icon="Timer"
      title="Nghỉ trước khi qua việc sau"
    >
      <h3 class="mb-2 font-bold text-white">Nghỉ trước khi qua việc sau</h3>
      <div class="grid grid-cols-2 gap-3">
        <label>
          <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
          <input v-model.number="step.delayAfterMinSec" type="number" min="0" class="field" />
        </label>
        <label>
          <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
          <input v-model.number="step.delayAfterMaxSec" type="number" min="0" class="field" />
        </label>
      </div>
    </ChipPop>
  </div>

  <StepPost v-if="step.type === 'post_group'" :key="step.id" :step="step" :own="own" />
  <StepStory
    v-else-if="step.type === 'post_story'"
    :key="`${step.id}-story`"
    ref="story"
    :step="step"
    :own="own"
  />
  <StepForm v-else :key="`${step.id}-form`" :step="step" :steps="steps" />
</template>

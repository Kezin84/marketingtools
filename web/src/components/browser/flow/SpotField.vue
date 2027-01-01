<script setup lang="ts">
import { computed } from 'vue';
import { Crosshair, MapPin, X } from 'lucide-vue-next';
import { usePcFlowStore } from '@/stores/pcFlow';
import { soleVar } from '@/utils/pcSteps';
import type { PcTarget, PcWorkflowStep } from '@/utils/pcWorkflowApi';

/** Chỗ trên trang: chỉ bằng tay, hoặc ghi chữ nằm trên đó. */
const props = defineProps<{
  step: PcWorkflowStep;
  vars: Record<string, string>;
  name: string;
  words: string;
  label: string;
  optional?: boolean;
}>();
const flow = usePcFlowStore();
const target = computed(() => props.step.params[props.name] as PcTarget | undefined);
const text = computed({
  get: () => {
    const raw = props.step.params[props.words];
    const v = soleVar(raw);
    return v && v in props.vars ? props.vars[v]! : String(raw ?? '');
  },
  set: (t: string) => {
    const v = soleVar(props.step.params[props.words]);
    if (v && v in props.vars) props.vars[v] = t;
    else props.step.params[props.words] = t;
  },
});
/** Đọc, chép, chụp thì lấy đúng chỗ chạm. Bấm, gõ thì lấy cái nút hay cái ô bao quanh. */
const READS = ['read_value', 'copy', 'screenshot', 'wait_for', 'if', 'download_file'];
async function point(): Promise<void> {
  const { step, name, label } = props;
  const res = await flow.askSpot({
    title: label,
    stepId: step.id,
    exact: READS.includes(step.type),
  });
  if (res) step.params[name] = res;
}
</script>

<template>
  <div>
    <p class="mb-1.5 font-semibold text-white">
      {{ label }}
      <span v-if="optional" class="font-normal text-[#93a3b4]">(không bắt buộc)</span>
    </p>
    <div v-if="target" class="flex items-center gap-2 rounded-xl bg-[#0e1621] py-1.5 pr-1 pl-3">
      <MapPin class="h-4.5 w-4.5 shrink-0 text-[#ff8a7c]" />
      <span class="min-w-0 flex-1">
        <span class="block truncate font-semibold text-white" :title="target.label">{{
          target.label
        }}</span>
        <span class="block text-[13px] text-[#93a3b4]">Đã chỉ trên trang</span>
      </span>
      <button type="button" class="chip" @click="point">Chỉ lại</button>
      <button
        type="button"
        class="icon-btn"
        title="Bỏ chỗ này"
        aria-label="Bỏ chỗ này"
        @click="delete step.params[name]"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
    <template v-else>
      <button type="button" class="pbtn is-main w-full" @click="point">
        <Crosshair class="h-4 w-4" />
        Chỉ trên trang
      </button>
      <input
        v-model="text"
        type="text"
        class="field mt-2"
        :aria-label="`${label}, tìm theo chữ`"
        placeholder="Hoặc ghi chữ nằm trên đó"
      />
      <p v-if="text" class="mt-1.5 text-[13px] text-[#93a3b4]">
        Nhiều chữ cách nhau dấu phẩy, thấy chữ nào lấy chỗ đó.
      </p>
    </template>
  </div>
</template>

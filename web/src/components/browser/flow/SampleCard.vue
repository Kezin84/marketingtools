<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ArrowDown, ArrowRight, Expand } from 'lucide-vue-next';
import SampleScene from '@/components/browser/flow/SampleScene.vue';
import { usePcFlowStore } from '@/stores/pcFlow';
import { sampleName, STEP_SAMPLES } from '@/utils/pcStepSamples';

/** Ảnh mẫu thu gọn đặt cạnh danh sách bước: lúc máy làm và kết quả. */
const props = defineProps<{ kind: string; brief?: boolean }>();
const emit = defineEmits<{ open: [] }>();
const flow = usePcFlowStore();
const sample = computed(() => STEP_SAMPLES[props.kind]);
const mine = ref('');
watch(
  () => [props.kind, flow.samples.includes(props.kind)],
  async () => {
    const { kind } = props;
    mine.value = '';
    const image = await flow.sampleOf(kind);
    if (kind === props.kind) mine.value = image;
  },
  { immediate: true }
);
</script>

<template>
  <div v-if="sample" class="space-y-3">
    <button
      type="button"
      class="group relative block w-full cursor-pointer rounded-xl text-left focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
      :aria-label="`Xem to ảnh mẫu của bước ${sampleName(kind)}`"
      @click="emit('open')"
    >
      <img
        v-if="mine"
        :src="mine"
        alt="Ảnh mẫu của bạn"
        class="max-h-64 w-full rounded-xl object-contain"
      />
      <span
        v-else
        class="grid items-stretch gap-1.5"
        :class="brief ? 'grid-cols-[1fr_auto_1fr]' : ''"
      >
        <span class="relative flex">
          <SampleScene :lines="sample.act" :label="sample.notes[1]" class="min-h-28 flex-1" />
          <b class="no">1</b>
        </span>
        <component
          :is="brief ? ArrowRight : ArrowDown"
          class="h-5 w-5 self-center justify-self-center text-[#93a3b4]"
        />
        <span class="relative flex">
          <SampleScene :lines="sample.after" :label="sample.notes[2]" class="min-h-20 flex-1" />
          <b class="no">2</b>
        </span>
      </span>
      <span
        class="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        ><Expand class="h-4 w-4"
      /></span>
    </button>
    <ol v-if="!mine" class="space-y-1.5 text-[13.5px] text-[#d5e2ee]">
      <li v-for="n in [1, 2] as const" :key="n" class="flex gap-2.5">
        <b class="no is-in">{{ n }}</b>
        {{ sample.notes[n] }}
      </li>
    </ol>
    <template v-if="!brief">
      <p class="border-t border-white/8 pt-3 text-[13.5px]">
        <b class="text-[#7ee0a0]">Dùng khi:</b> {{ sample.when }}
      </p>
      <p class="text-[13.5px]"><b class="text-[#ffc857]">Hay nhầm:</b> {{ sample.oops }}</p>
    </template>
  </div>
</template>

<style scoped>
.no {
  position: absolute;
  top: -5px;
  left: -5px;
  display: flex;
  width: 21px;
  height: 21px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #ffc857;
  color: #1d1500;
  font-size: 12.5px;
}
.no.is-in {
  position: static;
  flex: none;
}
</style>

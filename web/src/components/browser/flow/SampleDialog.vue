<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, ImagePlus, Loader2, RotateCcw } from 'lucide-vue-next';
import SampleScene from '@/components/browser/flow/SampleScene.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcFlowStore } from '@/stores/pcFlow';
import { useToastStore } from '@/stores/toast';
import { beforeOf, SAMPLE_KEYS, sampleName, STEP_SAMPLES } from '@/utils/pcStepSamples';

/** Ảnh mẫu xem to: trước khi làm, lúc máy làm, sau khi làm. */
const props = defineProps<{ kind: string }>();
const emit = defineEmits<{ close: [] }>();
const flow = usePcFlowStore();
const toast = useToastStore();

const at = ref(Math.max(0, SAMPLE_KEYS.indexOf(props.kind)));
const key = computed(() => SAMPLE_KEYS[at.value]!);
const name = computed(() => sampleName(key.value));
const sample = computed(() => STEP_SAMPLES[key.value]!);
const frames = computed(() => {
  const s = sample.value;
  return [
    { title: 'Trước', note: s.notes[0], lines: beforeOf(s) },
    { title: 'Máy làm', note: s.notes[1], lines: s.act },
    { title: 'Sau', note: s.notes[2], lines: s.after },
  ];
});
const go = (by: number): void => {
  at.value = (at.value + by + SAMPLE_KEYS.length) % SAMPLE_KEYS.length;
};

const mine = ref('');
watch(
  key,
  async (now) => {
    mine.value = '';
    const image = await flow.sampleOf(now);
    if (now === key.value) mine.value = image;
  },
  { immediate: true }
);
const picker = ref<HTMLInputElement | null>(null);
const busy = ref(false);
async function change(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  busy.value = true;
  try {
    mine.value = await flow.saveSample(key.value, file);
    toast.success('Đã đổi ảnh mẫu');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function reset(): Promise<void> {
  try {
    await flow.saveSample(key.value, null);
    mine.value = '';
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <PageDialog
    :title="`Ảnh mẫu: ${name}`"
    sub="Bước này làm gì trên trang"
    size="big"
    @close="emit('close')"
  >
    <input ref="picker" type="file" accept="image/*" class="hidden" @change="change" />
    <img
      v-if="mine"
      :src="mine"
      :alt="`Ảnh mẫu của bạn cho bước ${name}`"
      class="mx-auto max-h-[52vh] rounded-xl"
    />
    <div v-else class="grid gap-4 lg:grid-cols-3">
      <figure v-for="(f, i) in frames" :key="f.title" class="flex flex-col gap-2.5">
        <SampleScene
          :lines="f.lines"
          :label="`${f.title}. ${f.note}`"
          class="min-h-44 flex-1 lg:min-h-56"
        />
        <figcaption class="flex gap-2.5">
          <span class="no">{{ i + 1 }}</span>
          <span>
            <b class="block text-white">{{ f.title }}</b>
            {{ f.note }}
          </span>
        </figcaption>
      </figure>
    </div>
    <div class="mt-4 space-y-2 border-t border-white/8 pt-4">
      <p><b class="text-[#7ee0a0]">Dùng khi:</b> {{ sample.when }}</p>
      <p><b class="text-[#ffc857]">Hay nhầm:</b> {{ sample.oops }}</p>
    </div>
    <template #foot>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="pbtn" aria-label="Bước trước" @click="go(-1)">
          <ChevronLeft class="h-4 w-4" />
          <span class="max-sm:hidden">Bước trước</span>
        </button>
        <button type="button" class="pbtn" aria-label="Bước sau" @click="go(1)">
          <ChevronRight class="h-4 w-4" />
          <span class="max-sm:hidden">Bước sau</span>
        </button>
        <span class="flex-1" />
        <button v-if="mine" type="button" class="pbtn" @click="reset">
          <RotateCcw class="h-4 w-4" />
          Ảnh của app
        </button>
        <button type="button" class="pbtn" :disabled="busy" @click="picker?.click()">
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
          <ImagePlus v-else class="h-4 w-4" />
          Dùng ảnh của tôi
        </button>
        <button type="button" class="pbtn is-main max-sm:hidden" @click="emit('close')">
          Hiểu rồi
        </button>
      </div>
    </template>
  </PageDialog>
</template>

<style scoped>
.no {
  display: inline-flex;
  flex: none;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #ffc857;
  color: #1d1500;
  font-size: 13px;
  font-weight: 800;
}
</style>

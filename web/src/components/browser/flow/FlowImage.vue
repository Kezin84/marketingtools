<script setup lang="ts">
import { ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import { usePcFlowStore } from '@/stores/pcFlow';

/** Ảnh nằm trên máy tính, bấm vào để xem to. */
const props = defineProps<{ src?: string; path?: string; label: string }>();
const flow = usePcFlowStore();
const url = ref('');
const big = ref(false);
watch(
  () => [props.src, props.path],
  async () => {
    if (props.src) url.value = props.src;
    else {
      const { path } = props;
      const got = path ? await flow.imageUrl(path) : '';
      if (path === props.path) url.value = got;
    }
  },
  { immediate: true }
);
defineOptions({ inheritAttrs: false });
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  big.value = false;
}
watch(big, (on) =>
  on
    ? window.addEventListener('keydown', onKey, true)
    : window.removeEventListener('keydown', onKey, true)
);
</script>

<template>
  <button
    v-if="url"
    type="button"
    class="block max-w-full cursor-zoom-in"
    :aria-label="`Xem to: ${label}`"
    @click.stop="big = true"
  >
    <img :src="url" :alt="label" class="max-w-full rounded-xl object-contain" v-bind="$attrs" />
  </button>
  <span v-else class="text-[13px] text-[#93a3b4]">Không còn ảnh</span>
  <Teleport to="body">
    <div
      v-if="big"
      role="dialog"
      :aria-label="label"
      class="fixed inset-0 z-[80] flex items-center justify-center overflow-auto bg-black/80 p-4"
      @click="big = false"
    >
      <img :src="url" :alt="label" class="max-h-full max-w-full rounded-xl" />
      <button type="button" class="icon-btn !absolute top-3 right-3 !bg-black/60" aria-label="Đóng">
        <X class="h-5 w-5" />
      </button>
    </div>
  </Teleport>
</template>

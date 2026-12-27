<script setup lang="ts">
import { ref, watch } from 'vue';

/** Hình đang chạy của một cuộc gọi. Tiếng phát ở chỗ khác nên ở đây luôn tắt tiếng. */
const props = defineProps<{ stream: MediaStream; mirrored?: boolean }>();

const el = ref<HTMLVideoElement | null>(null);
watch(
  [el, () => props.stream],
  () => {
    if (!el.value) return;
    el.value.srcObject = props.stream;
    void el.value.play().catch(() => undefined);
  },
  { flush: 'post' }
);
</script>

<template>
  <video
    ref="el"
    autoplay
    muted
    playsinline
    disablepictureinpicture
    :class="mirrored ? '-scale-x-100' : ''"
  />
</template>

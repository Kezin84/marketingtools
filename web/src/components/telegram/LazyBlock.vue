<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

/** Giữ đúng chiều cao nhưng chỉ vẽ nội dung khi cuộn gần tới, để bảng có hàng trăm bộ vẫn nhẹ. */
const props = defineProps<{ height: number }>();
const emit = defineEmits<{ near: [] }>();

const box = ref<HTMLElement | null>(null);
const near = ref(false);
let watcher: IntersectionObserver | null = null;

onMounted(() => {
  watcher = new IntersectionObserver(
    ([entry]) => {
      near.value = entry.isIntersecting;
      if (near.value) emit('near');
    },
    { rootMargin: '250px' }
  );
  if (box.value) watcher.observe(box.value);
});
onBeforeUnmount(() => watcher?.disconnect());
</script>

<template>
  <div ref="box" :style="{ height: `${props.height}px` }">
    <slot v-if="near" />
  </div>
</template>

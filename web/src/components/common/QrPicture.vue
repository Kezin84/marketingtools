<script setup lang="ts">
import { computed } from 'vue';
import { encode } from 'uqr';

const props = defineProps<{ value: string; label: string }>();

/** Mỗi ô đen là một hình vuông 1x1 */
const picture = computed(() => {
  const { data, size } = encode(props.value, { ecc: 'L', border: 2 });
  let path = '';
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    })
  );
  return { path, size };
});
</script>

<template>
  <svg
    role="img"
    :aria-label="label"
    :viewBox="`0 0 ${picture.size} ${picture.size}`"
    class="shrink-0 rounded-2xl bg-white p-1"
    shape-rendering="crispEdges"
  >
    <path :d="picture.path" fill="#000" />
  </svg>
</template>

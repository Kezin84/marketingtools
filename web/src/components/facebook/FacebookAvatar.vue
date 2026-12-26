<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { plainName } from '@/utils/plainName';

const props = withDefaults(
  defineProps<{
    src?: string;
    name: string;
    /** rail: cỡ do cột nick đặt bằng --av */
    size?: 'tiny' | 'badge' | 'sm' | 'md' | 'lg' | 'rail';
    /** Nhóm: ảnh vài thành viên, ghép lại khi nhóm chưa có ảnh */
    faces?: string[];
  }>(),
  { src: '', size: 'md', faces: () => [] }
);

const COLORS = ['#0ea5e9', '#8b5cf6', '#10b981', '#f59e0b', '#ec4899', '#14b8a6', '#f97316', '#6366f1'];

const failed = ref(false);
watch(
  () => props.src,
  () => {
    failed.value = false;
  }
);

const lostFaces = ref<string[]>([]);
const pair = computed(() => {
  if (props.src && !failed.value) return [];
  const shown = props.faces.filter((f) => !lostFaces.value.includes(f)).slice(0, 2);
  return shown.length === 2 ? shown : [];
});

const initials = computed(() => {
  const words = plainName(props.name || '?').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[1]].map((w) => Array.from(w)[0]) : Array.from(words[0] || '?').slice(0, 2);
  return letters.join('').toUpperCase();
});

const color = computed(() => {
  let hash = 0;
  for (const ch of props.name) hash = (hash * 31 + (ch.codePointAt(0) || 0)) >>> 0;
  return COLORS[hash % COLORS.length];
});

const sizeClass = computed(
  () =>
    ({ tiny: 'h-[15px] w-[15px] text-[7px]', badge: 'h-[18px] w-[18px] text-[8px]', sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-12 w-12 text-[17px]', rail: 'h-(--av) w-(--av) text-sm' })[
      props.size
    ]
);
</script>

<template>
  <span v-if="pair.length" class="relative block shrink-0" :class="sizeClass" :title="name">
    <img
      v-for="(face, i) in pair"
      :key="face"
      :src="face"
      alt=""
      loading="lazy"
      referrerpolicy="no-referrer"
      class="absolute h-[68%] w-[68%] rounded-full bg-slate-700 object-cover"
      :class="i ? 'bottom-0 left-0 ring-2 ring-(--row-bg,#17212b)' : 'top-0 right-0'"
      @error="lostFaces.push(face)"
    />
  </span>
  <span
    v-else
    class="relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold text-white select-none"
    :class="sizeClass"
    :style="{ backgroundColor: color }"
  >
    <img
      v-if="src && !failed"
      :src="src"
      :alt="name"
      loading="lazy"
      referrerpolicy="no-referrer"
      class="h-full w-full object-cover"
      @error="failed = true"
    />
    <span v-else>{{ initials }}</span>
  </span>
</template>

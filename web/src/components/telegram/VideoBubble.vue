<script setup lang="ts">
import { computed, ref } from 'vue';
import { Play } from 'lucide-vue-next';
import { durationText } from '@/utils/chatLook';

/** Video trong khung chat: hiện ảnh bìa và độ dài, bấm mới tải và phát. */
const props = defineProps<{
  src: string;
  poster?: string;
  duration?: number;
  w?: number;
  h?: number;
  /** Video tròn quay bằng camera trước */
  round?: boolean;
  /** Không có ảnh bìa thì tải trước khung hình đầu */
  peek?: boolean;
}>();

const playing = ref(false);
const noPoster = ref(false);
const ratio = computed(() =>
  props.w && props.h ? Math.min(1.9, Math.max(0.75, props.w / props.h)) : 16 / 10
);
</script>

<template>
  <div
    class="relative overflow-hidden"
    :class="[
      round ? 'h-52 w-52 rounded-full' : 'w-full',
      playing || (poster && !noPoster) ? 'bg-black/40' : 'bg-[#22303f]',
    ]"
    :style="round ? undefined : { aspectRatio: ratio }"
    @click.stop
  >
    <video
      v-if="playing"
      :src="src"
      :poster="poster"
      controls
      autoplay
      playsinline
      class="h-full w-full"
      :class="round ? 'object-cover' : 'object-contain'"
    />
    <button
      v-else
      type="button"
      class="group absolute inset-0 flex cursor-pointer items-center justify-center"
      :aria-label="`Xem video ${durationText(duration)}`"
      @click="playing = true"
    >
      <img
        v-if="poster && !noPoster"
        :src="poster"
        alt=""
        loading="lazy"
        class="absolute inset-0 h-full w-full object-cover"
        @error="noPoster = true"
      />
      <video
        v-else-if="peek"
        :src="`${src}#t=0.1`"
        preload="metadata"
        muted
        playsinline
        tabindex="-1"
        class="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      <span
        class="relative flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white transition group-hover:scale-105"
      >
        <Play class="h-5 w-5 translate-x-[1px] fill-current" />
      </span>
      <span
        v-if="duration"
        class="absolute rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white"
        :class="round ? 'bottom-3' : 'top-2 left-2'"
      >
        {{ durationText(duration) }}
      </span>
    </button>
    <!-- Đang phát thì thanh điều khiển của video cần chỗ này -->
    <slot v-if="!playing" />
  </div>
</template>

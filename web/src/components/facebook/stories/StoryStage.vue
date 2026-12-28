<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Heart, MessageCircle, Send } from 'lucide-vue-next';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import type { StoryKind } from '@/utils/facebookApi';
import { isVideoType } from '@/utils/storyMedia';

/** Khung dọc giống lúc xem Story, Reel trên điện thoại. */
const props = defineProps<{
  kind: StoryKind;
  files: Array<{ filename: string; mimeType: string }>;
  text: string;
  /** "page:ID" hoặc "nick:ID" */
  target: string;
  name: string;
  when: string;
}>();

const authStore = useAuthStore();
const index = ref(0);
watch(
  () => props.files.length,
  (n) => (index.value = Math.min(index.value, Math.max(0, n - 1)))
);
const file = computed(() => props.files[index.value]);
const url = computed(() =>
  file.value ? buildUploadedMediaUrl(file.value.filename, authStore.idToken || '') : ''
);
</script>

<template>
  <div
    v-if="file"
    class="relative mx-auto aspect-[9/16] overflow-hidden rounded-3xl bg-black shadow-xl"
    aria-label="Xem trước"
  >
    <video
      v-if="isVideoType(file.mimeType)"
      :key="file.filename"
      :src="url"
      controls
      playsinline
      preload="metadata"
      class="absolute inset-0 h-full w-full object-contain"
    />
    <template v-else>
      <img
        :src="url"
        alt=""
        class="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-xl"
      />
      <img :src="url" alt="Ảnh sẽ đăng" class="absolute inset-0 h-full w-full object-contain" />
    </template>
    <div
      class="pointer-events-none absolute inset-x-0 top-0 bg-linear-to-b from-black/65 to-transparent p-3 pb-8 text-white"
    >
      <div v-if="kind === 'story'" class="mb-2.5 flex gap-1">
        <span
          v-for="(f, i) in files"
          :key="f.filename"
          class="h-[3px] flex-1 rounded-full"
          :class="i <= index ? 'bg-white' : 'bg-white/40'"
        />
      </div>
      <div class="flex items-center gap-2" style="--av: 32px">
        <FacebookScopeLead v-if="target.length > 5" :scope="target" :name="name" />
        <span class="truncate text-sm font-bold">{{ name }}</span>
        <span class="shrink-0 text-xs opacity-85">{{ when }}</span>
      </div>
    </div>
    <template v-if="kind === 'reel'">
      <div
        class="pointer-events-none absolute right-3 bottom-20 flex flex-col items-center gap-4 text-white"
      >
        <Heart class="h-6 w-6" /><MessageCircle class="h-6 w-6" /><Send class="h-6 w-6" />
      </div>
      <p
        v-if="text.trim()"
        class="pointer-events-none absolute right-13 bottom-18 left-3 line-clamp-3 text-sm break-words whitespace-pre-line text-white [text-shadow:0_1px_3px_#000]"
      >
        {{ text.trim() }}
      </p>
    </template>
    <template v-if="files.length > 1">
      <button
        type="button"
        :disabled="index === 0"
        class="absolute top-1/2 left-2 cursor-pointer rounded-full bg-black/50 p-1.5 text-white hover:bg-black/70 disabled:invisible"
        aria-label="Tin trước"
        @click="index--"
      >
        <ChevronLeft class="h-5 w-5" />
      </button>
      <button
        type="button"
        :disabled="index === files.length - 1"
        class="absolute top-1/2 right-2 cursor-pointer rounded-full bg-black/50 p-1.5 text-white hover:bg-black/70 disabled:invisible"
        aria-label="Tin sau"
        @click="index++"
      >
        <ChevronRight class="h-5 w-5" />
      </button>
    </template>
  </div>
</template>

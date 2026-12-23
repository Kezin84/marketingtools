<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Heart, MessageCircle, Send } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { facebookPagePicture, type StoryKind } from '@/utils/facebookApi';
import { isVideoType, type StoryFile } from '@/utils/storyMedia';

/** Khung dọc giống màn hình xem story, reel trên điện thoại. */
const props = defineProps<{
  kind: StoryKind;
  files: StoryFile[];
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
const id = computed(() => props.target.slice(5));
</script>

<template>
  <div
    v-if="file"
    class="relative mx-auto aspect-[9/16] w-full max-w-[270px] overflow-hidden rounded-3xl bg-black shadow-xl ring-1 ring-slate-700"
    aria-label="Xem trước"
  >
    <video
      v-if="isVideoType(file.mimeType)"
      :key="file.id"
      :src="url"
      controls
      playsinline
      preload="metadata"
      class="absolute inset-0 h-full w-full object-contain"
    />
    <template v-else>
      <img :src="url" alt="" class="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-xl" />
      <img :src="url" :alt="file.originalName" class="absolute inset-0 h-full w-full object-contain" />
    </template>
    <div class="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent p-2.5 pb-8">
      <div v-if="kind === 'story'" class="mb-2 flex gap-1">
        <span
          v-for="(f, i) in files"
          :key="f.id"
          class="h-0.5 flex-1 rounded-full"
          :class="i <= index ? 'bg-white' : 'bg-white/35'"
        />
      </div>
      <div class="flex items-center gap-2">
        <FacebookAvatar v-if="target.startsWith('page:')" :src="facebookPagePicture(id)" :name="name" size="sm" />
        <MessengerNickAvatar v-else-if="id" :id="id" size="sm" />
        <span class="min-w-0">
          <span class="block truncate text-xs font-bold text-white">{{ name }}</span>
          <span class="block text-[10px] text-white/80">{{ when }}</span>
        </span>
      </div>
    </div>
    <template v-if="kind === 'reel'">
      <div class="pointer-events-none absolute right-2.5 bottom-20 flex flex-col items-center gap-3.5 text-white">
        <Heart class="h-5 w-5" /><MessageCircle class="h-5 w-5" /><Send class="h-5 w-5" />
      </div>
      <p
        v-if="text.trim()"
        class="pointer-events-none absolute right-11 bottom-18 left-3 line-clamp-3 text-xs break-words whitespace-pre-line text-white [text-shadow:0_1px_3px_#000]"
      >
        {{ text.trim() }}
      </p>
    </template>
    <template v-if="files.length > 1">
      <button
        type="button"
        :disabled="index === 0"
        class="absolute top-1/2 left-1.5 rounded-full bg-black/50 p-1 text-white disabled:invisible"
        aria-label="Tin trước"
        @click="index--"
      >
        <ChevronLeft class="h-5 w-5" />
      </button>
      <button
        type="button"
        :disabled="index === files.length - 1"
        class="absolute top-1/2 right-1.5 rounded-full bg-black/50 p-1 text-white disabled:invisible"
        aria-label="Tin sau"
        @click="index++"
      >
        <ChevronRight class="h-5 w-5" />
      </button>
    </template>
  </div>
</template>

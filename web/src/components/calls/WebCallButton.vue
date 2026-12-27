<script setup lang="ts">
import { computed, ref } from 'vue';
import { ExternalLink, Phone } from 'lucide-vue-next';

/** Messenger, Instagram cá nhân không gọi được từ ngoài: mở đúng cuộc trò chuyện trên trang của họ. */
const props = defineProps<{ platform: 'messenger' | 'instagram'; chat: string; nick: string }>();

const open = ref(false);
const site = computed(() => (props.platform === 'messenger' ? 'Facebook' : 'Instagram'));
const url = computed(
  () =>
    `https://www.${props.platform === 'messenger' ? 'facebook.com/messages' : 'instagram.com/direct'}/t/${encodeURIComponent(props.chat)}/`
);
</script>

<template>
  <div class="relative shrink-0">
    <button
      type="button"
      class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white"
      :title="`Gọi trên ${site}`"
      :aria-label="`Gọi trên ${site}`"
      :aria-expanded="open"
      @click="open = !open"
    >
      <Phone class="h-4.5 w-4.5" />
    </button>
    <template v-if="open">
      <div class="fixed inset-0 z-40" @click="open = false" />
      <div
        class="absolute top-11 right-0 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-700/90 bg-slate-900 p-4 text-[13px] leading-5 text-slate-300 shadow-2xl max-sm:-right-16"
      >
        <p class="font-semibold text-white">Gọi trên trang {{ site }}</p>
        <p class="mt-1">
          {{ site }} chỉ cho gọi trên trang của họ. Bấm nút dưới để mở đúng cuộc trò chuyện này rồi
          bấm gọi ở đó.
        </p>
        <p class="mt-1">
          Trình duyệt phải đang đăng nhập nick
          <b class="font-semibold text-(--chat-tick)">{{ nick }}</b> trên {{ site }}.
        </p>
        <a
          :href="url"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-3 flex items-center justify-center gap-2 rounded-xl bg-(--chat-accent) px-3 py-2.5 font-semibold text-white transition hover:brightness-110"
          @click="open = false"
        >
          Mở {{ site }} <ExternalLink class="h-4 w-4" />
        </a>
      </div>
    </template>
  </div>
</template>

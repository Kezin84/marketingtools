<script setup lang="ts">
import { computed, ref } from 'vue';
import TgSticker from '@/components/telegram/TgSticker.vue';
import type { MessageDoc } from '@/types';

/** Nhãn dán trong khung chat, bấm vào để xem cả bộ. */
const props = defineProps<{ msg: MessageDoc; src: string }>();
const emit = defineEmits<{ open: [] }>();

const broken = ref(false);
const media = computed(() => props.msg.media);
const size = computed(() => {
  const { w = 512, h = 512 } = media.value || {};
  const scale = 144 / Math.max(w, h, 1);
  return { width: `${Math.round(w * scale)}px`, height: `${Math.round(h * scale)}px` };
});
</script>

<template>
  <button
    type="button"
    class="block"
    :class="media?.set ? 'cursor-pointer' : 'cursor-default'"
    :style="size"
    :aria-label="media?.set ? 'Xem bộ nhãn dán này' : 'Nhãn dán'"
    @click="emit('open')"
  >
    <TgSticker
      v-if="media?.docId"
      :account="msg.accountId"
      :item="{ id: media.docId, set: media.set, chat: msg.chatId, msg: msg.telegramMsgId }"
      :thumb="media.thumb"
      :alt="media.alt"
      class="h-full w-full"
    />
    <!-- Worker bản cũ chưa gửi thông tin nhãn dán, loại đứng yên vẫn hiện được -->
    <img
      v-else-if="!broken"
      :src="src"
      alt="Nhãn dán"
      loading="lazy"
      class="h-full w-full object-contain"
      @error="broken = true"
    />
    <span
      v-else
      class="flex h-full w-full items-center justify-center rounded-2xl bg-[#182533] px-3 text-center text-xs text-slate-300"
    >
      Nhãn dán động, cần gói mới trên điện thoại để xem
    </span>
  </button>
</template>

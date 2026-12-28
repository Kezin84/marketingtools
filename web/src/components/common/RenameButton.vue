<script setup lang="ts">
import { PenLine } from 'lucide-vue-next';
import { useChatNamesStore } from '@/stores/chatNames';
import type { CrmTarget } from '@/utils/crmTarget';

/** Cây bút cạnh tên ở đầu khung chat, bấm vào để đổi tên cuộc trò chuyện */
defineProps<{ target: CrmTarget }>();
const names = useChatNamesStore();
</script>

<template>
  <button
    type="button"
    class="rename-btn -my-1.5 -ml-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#7f8fa0] transition hover:bg-white/8 hover:text-white lg:h-7 lg:w-7"
    title="Đổi tên cuộc trò chuyện"
    aria-label="Đổi tên cuộc trò chuyện"
    @click="names.asking = target"
  >
    <PenLine class="h-3.5 w-3.5" />
  </button>
</template>

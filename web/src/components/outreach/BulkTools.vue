<script setup lang="ts">
import { FolderOpen, Shuffle, Sparkles, UserRound } from 'lucide-vue-next';
import ChipPop from '@/components/page/ChipPop.vue';

/** Các nút chèn nhanh nằm cùng hàng với nút thêm ảnh, dưới ô soạn. */
defineProps<{ tokens: Array<{ token: string; label: string; sub: string }>; kho: boolean }>();
const emit = defineEmits<{ insert: [token: string]; rewrite: []; kho: [] }>();
</script>

<template>
  <div class="ml-1 flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
    <ChipPop label="Tên khách" :icon="UserRound">
      <template #default="{ close }">
        <p class="mb-1.5 px-2 text-xs text-[#93a3b4]">Lúc gửi tự thay bằng tên của từng khách</p>
        <button
          v-for="t in tokens"
          :key="t.token"
          type="button"
          class="block w-full cursor-pointer rounded-lg px-2 py-2 text-left hover:bg-white/6"
          @mousedown.prevent
          @click="
            close();
            emit('insert', t.token);
          "
        >
          <span class="block font-semibold text-white">{{ t.label }}</span>
          <span class="block text-xs text-[#93a3b4]">{{ t.sub }}</span>
        </button>
      </template>
    </ChipPop>
    <button
      type="button"
      class="chip"
      title="Mỗi khách nhận một câu khác nhau"
      @mousedown.prevent
      @click="emit('insert', '{Chào|Em chào|Xin chào}')"
    >
      <Shuffle class="h-3.5 w-3.5" /> Đổi chữ
    </button>
    <button
      type="button"
      class="chip"
      title="AI viết thêm vài câu cùng ý"
      @mousedown.prevent
      @click="emit('rewrite')"
    >
      <Sparkles class="h-3.5 w-3.5" /> AI viết lại
    </button>
    <button v-if="kho" type="button" class="chip" @click="emit('kho')">
      <FolderOpen class="h-3.5 w-3.5" /> Lấy từ kho
    </button>
  </div>
</template>

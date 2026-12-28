<script setup lang="ts">
import { FileText, Mic, RotateCcw, SlidersHorizontal, X } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { MediaAttachment } from '@/types';
import { durationText } from '@/utils/chatLook';
import { previewUrl, retryUpload, setOriginal, uploads } from '@/utils/uploads';

/** Các tệp đã chọn, chờ bấm gửi. Tệp tải lên ngay từ lúc chọn. */
defineProps<{ files: MediaAttachment[]; canEdit?: boolean }>();
defineEmits<{ remove: [index: number]; edit: [index: number] }>();

const authStore = useAuthStore();
const percent = (id: string): string => `${Math.floor((uploads.get(id)?.sent || 0) * 100)}%`;
</script>

<template>
  <div class="staged-files no-scrollbar mb-2 flex gap-2 overflow-x-auto pt-1.5 pr-2 pb-0.5">
    <div v-for="(f, i) in files" :key="f.id" class="relative shrink-0">
      <img
        v-if="f.mimeType.startsWith('image/')"
        :src="previewUrl(f, authStore.idToken || '')"
        :alt="f.originalName"
        class="h-16 w-16 rounded-xl object-cover ring-1 ring-slate-700"
      />
      <div
        v-else
        class="flex h-16 w-32 items-center gap-2 rounded-xl bg-[#1d2935] px-2.5 text-[11px] text-slate-200 ring-1 ring-slate-700"
      >
        <component
          :is="f.voice ? Mic : FileText"
          class="h-4 w-4 shrink-0 text-(--chat-tick)"
        />
        <span class="line-clamp-2 min-w-0 break-all">
          {{ f.voice ? `Ghi âm ${durationText(f.voice.ms / 1000)}` : f.originalName }}
        </span>
      </div>
      <span
        v-if="uploads.get(f.id)?.phase === 'up'"
        class="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden rounded-b-xl bg-black/65 text-center text-[11px] leading-[18px] font-semibold text-white tabular-nums"
      >
        <span class="absolute inset-y-0 left-0 bg-(--chat-main)/20" :style="{ width: percent(f.id) }" />
        <span class="relative">{{ percent(f.id) }}</span>
      </span>
      <button
        v-else-if="uploads.get(f.id)?.phase === 'failed'"
        type="button"
        class="absolute inset-0 flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl bg-rose-950/80 text-[11px] font-semibold text-rose-100"
        :title="uploads.get(f.id)?.error"
        :aria-label="`Tải lại ${f.originalName}`"
        @click="retryUpload(f.id)"
      >
        <RotateCcw class="h-4 w-4" /> Tải lại
      </button>
      <button
        v-else-if="canEdit && f.kind === 'photo'"
        type="button"
        class="absolute bottom-1 left-1 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-[#0e1621] text-(--chat-tick) ring-1 ring-slate-700 transition hover:brightness-110 hover:text-white"
        title="Chỉnh sửa ảnh (xoay, cắt, ánh sáng)"
        :aria-label="`Chỉnh sửa ${f.originalName}`"
        @click="$emit('edit', i)"
      >
        <SlidersHorizontal class="h-3 w-3" />
      </button>
      <button
        v-if="uploads.get(f.id)?.shrinkable && uploads.get(f.id)?.phase !== 'failed'"
        type="button"
        class="absolute top-1 left-1 cursor-pointer rounded-md px-1 text-[10px] leading-4 font-bold ring-1 transition"
        :class="
          uploads.get(f.id)?.original
            ? 'bg-(--chat-main) text-white ring-sky-300'
            : 'bg-[#0e1621] text-slate-200 ring-slate-600 hover:bg-white/8'
        "
        :aria-pressed="uploads.get(f.id)?.original"
        :aria-label="`Gửi ảnh gốc ${f.originalName}`"
        :title="
          uploads.get(f.id)?.original
            ? 'Đang gửi ảnh gốc. Bấm để thu nhỏ cho nhanh'
            : 'Ảnh được thu nhỏ cho nhanh. Bấm để gửi ảnh gốc'
        "
        @click="setOriginal(f.id, !uploads.get(f.id)?.original)"
      >
        Gốc
      </button>
      <button
        type="button"
        class="absolute -top-1.5 -right-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-[#33424f] text-white ring-2 ring-[#1d2935] hover:bg-rose-500"
        :aria-label="`Bỏ tệp ${f.originalName}`"
        @click="$emit('remove', i)"
      >
        <X class="h-3 w-3" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { FileArchive, Loader2 } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';
import { installKorva, korva, korvaCanRun } from '@/utils/voice/korva';

/** Chưa có bộ giọng trên máy này: chọn tệp Korva một lần là xong. */
const toast = useToastStore();
const input = ref<HTMLInputElement | null>(null);

async function pick(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  try {
    await installKorva(file);
    toast.success(`Đã cài ${korva.voices.length} giọng trên máy này`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="korva-setup text-sm">
    <p v-if="!korvaCanRun" class="text-[#93a3b4]">
      Giọng AI chỉ chạy trên máy tính, bằng Chrome hoặc Edge. Ở đây vẫn tự ghi âm được.
    </p>
    <template v-else-if="korva.installing !== null">
      <p class="flex items-center gap-2 font-semibold">
        <Loader2 class="h-4 w-4 animate-spin text-(--chat-tick)" />
        Đang cài bộ giọng {{ Math.floor(korva.installing * 100) }}%
      </p>
      <span class="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-white/10">
        <span
          class="block h-full rounded-full bg-(--chat-main) transition-[width]"
          :style="{ width: `${korva.installing * 100}%` }"
        />
      </span>
    </template>
    <template v-else>
      <p class="text-[#93a3b4]">
        Chọn tệp <b class="font-semibold text-slate-200">KorvaTTS-giong-noi.zip</b> trên máy này.
        Chỉ làm một lần, ổ đĩa cần trống khoảng 1 GB.
      </p>
      <input ref="input" type="file" accept=".zip" class="hidden" @change="pick" />
      <button type="button" class="pbtn is-main mt-3" @click="input?.click()">
        <FileArchive class="h-4 w-4" /> Chọn tệp giọng
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { Download, FileArchive, Loader2 } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';
import {
  downloadTinyAsr,
  installTinyAsr,
  tinyasr,
  tinyasrCanRun,
} from '@/utils/voice/tinyasr';

/** Cài bộ nghe chuyển chữ TinyASR (tiếng Việt ~38 MB) vào máy này: bấm tải một lần là xong. */
const emit = defineEmits<{ done: [] }>();
const toast = useToastStore();
const input = ref<HTMLInputElement | null>(null);

async function startDownload(): Promise<void> {
  try {
    await downloadTinyAsr();
    toast.success('Đã tải xong bộ nghe chuyển chữ tiếng Việt');
    emit('done');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function pick(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  try {
    await installTinyAsr(file);
    toast.success('Đã cài bộ nghe chuyển chữ trên máy này');
    emit('done');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="tinyasr-setup text-sm">
    <p v-if="!tinyasrCanRun" class="text-[#93a3b4]">
      Trình duyệt này chưa hỗ trợ chạy bộ nghe cục bộ. Hãy mở SUPER SONAI bằng địa chỉ https trên
      Chrome, Edge hoặc Safari bản mới.
    </p>
    <template v-else-if="tinyasr.installing !== null">
      <p class="flex items-center gap-2 font-semibold">
        <Loader2 class="h-4 w-4 animate-spin text-(--chat-tick)" />
        Đang tải bộ nghe tiếng Việt {{ Math.floor(tinyasr.installing * 100) }}%
      </p>
      <span class="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-white/10">
        <span
          class="block h-full rounded-full bg-(--chat-main) transition-[width]"
          :style="{ width: `${tinyasr.installing * 100}%` }"
        />
      </span>
    </template>
    <template v-else>
      <p class="text-[#93a3b4]">
        Tải gói nghe tiếng Việt (<b class="font-semibold text-slate-200">~38 MB</b>) một lần về máy
        này. Chạy được trên cả máy tính lẫn điện thoại, không cần mạng mạnh hay card đồ họa.
      </p>
      <input ref="input" type="file" accept=".zip" class="hidden" @change="pick" />
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" class="pbtn is-main" @click="startDownload">
          <Download class="h-4 w-4" /> Tải bộ nghe (~38 MB)
        </button>
        <button type="button" class="pbtn" @click="input?.click()">
          <FileArchive class="h-4 w-4" /> Chọn tệp zip
        </button>
      </div>
    </template>
  </div>
</template>

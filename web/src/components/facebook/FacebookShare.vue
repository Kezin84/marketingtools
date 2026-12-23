<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Check, Copy, Download, Loader2, Share2 } from 'lucide-vue-next';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import type { UploadedFile } from '@/utils/facebookApi';

/** Đăng bằng nick: chép chữ, đưa ảnh và video sang app Facebook, người dùng tự bấm đăng. */
const props = withDefaults(
  defineProps<{
    files: UploadedFile[];
    text?: string;
    hint: string;
    /** Những thứ phải tự chọn lại trong app Facebook */
    todo?: string[];
    pasteHint?: string;
    /** Nơi mở khi máy không có bảng chia sẻ tệp */
    webUrl?: string;
  }>(),
  { text: '', todo: () => [], pasteHint: '', webUrl: 'https://www.facebook.com/' }
);
const emit = defineEmits<{ done: [] }>();

const authStore = useAuthStore();
const toast = useToastStore();
const ready = ref<File[]>([]);
const loading = ref(props.files.length > 0);
const error = ref('');

const url = (filename: string) => buildUploadedMediaUrl(filename, authStore.idToken || '');

// Trình duyệt chỉ cho mở bảng chia sẻ ngay lúc bấm, nên phải tải tệp về trước
onMounted(async () => {
  try {
    ready.value = await Promise.all(
      props.files.map(async (f) => {
        const res = await fetch(url(f.filename));
        if (!res.ok) throw new Error('Không tải được ảnh, video từ worker');
        return new File([await res.blob()], f.name || f.filename, { type: f.mimeType });
      })
    );
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
});

const canShareFiles = () => ready.value.length > 0 && Boolean(navigator.canShare?.({ files: ready.value }));

async function copy(): Promise<boolean> {
  if (!props.text) return true;
  try {
    await navigator.clipboard.writeText(props.text);
    return true;
  } catch {
    toast.error('Không chép được chữ, hãy bôi đen rồi chép tay');
    return false;
  }
}

async function open(): Promise<void> {
  const copied = await copy();
  if (copied && props.text) toast.success(`Đã chép chữ. ${props.pasteHint}`);
  if (canShareFiles()) {
    try {
      await navigator.share({ files: ready.value });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') toast.error('Không mở được bảng chia sẻ');
    }
    return;
  }
  window.open(props.webUrl, '_blank', 'noopener');
}
</script>

<template>
  <div class="mt-3 space-y-2.5 rounded-xl bg-slate-950/70 p-3">
    <p class="text-xs text-slate-300">{{ hint }}</p>
    <ul v-if="todo.length" class="space-y-1 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
      <li class="font-semibold">Nhớ chọn thêm trên Facebook trước khi bấm Đăng:</li>
      <li v-for="t in todo" :key="t">{{ t }}</li>
    </ul>
    <p v-if="error" class="text-xs text-rose-300">{{ error }}</p>
    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        :disabled="loading"
        class="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
        @click="open"
      >
        <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
        <Share2 v-else class="h-4 w-4" />
        {{ loading ? 'Đang chuẩn bị tệp...' : text ? 'Chép chữ và mở Facebook' : 'Mở Facebook' }}
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
        @click="emit('done')"
      >
        <Check class="h-4 w-4" /> Tôi đã đăng xong
      </button>
      <button
        v-if="text"
        type="button"
        class="inline-flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-300 hover:bg-slate-800"
        @click="copy().then((ok) => ok && toast.success('Đã chép chữ'))"
      >
        <Copy class="h-4 w-4" /> Chỉ chép chữ
      </button>
    </div>
    <div v-if="!loading && ready.length && !canShareFiles()" class="space-y-1.5">
      <p class="text-[11px] text-slate-400">Máy này không chuyển tệp thẳng sang Facebook được. Tải về rồi chọn tệp trên Facebook:</p>
      <div class="flex flex-wrap gap-2">
        <a
          v-for="f in files"
          :key="f.filename"
          :href="url(f.filename)"
          :download="f.name || f.filename"
          target="_blank"
          rel="noopener"
          class="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-200"
        >
          <Download class="h-3.5 w-3.5 shrink-0" /><span class="truncate">{{ f.name || 'Tải tệp' }}</span>
        </a>
      </div>
    </div>
  </div>
</template>

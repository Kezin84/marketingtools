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
    /** Chữ của nút chính */
    go?: string;
    /** Nơi gọi tự có nút báo đã đăng xong */
    noDone?: boolean;
  }>(),
  { text: '', todo: () => [], pasteHint: '', webUrl: 'https://www.facebook.com/', go: '' }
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
        if (!res.ok) throw new Error('Không tải được ảnh, video từ điện thoại');
        return new File([await res.blob()], f.name || f.filename, { type: f.mimeType });
      })
    );
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
});

const canShareFiles = () =>
  ready.value.length > 0 && Boolean(navigator.canShare?.({ files: ready.value }));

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
  <div class="space-y-3 text-sm">
    <p class="text-slate-200">{{ hint }}</p>
    <ul
      v-if="todo.length"
      class="space-y-1 rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] text-[#ffd685]"
    >
      <li class="font-semibold">Nhớ chọn thêm trên Facebook trước khi bấm Đăng:</li>
      <li v-for="t in todo" :key="t">{{ t }}</li>
    </ul>
    <p v-if="error" class="text-[13px] text-[#ffb4a8]">{{ error }}</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" :disabled="loading" class="pbtn is-main" @click="open">
        <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
        <Share2 v-else class="h-4 w-4" />
        {{
          loading ? 'Đang chuẩn bị tệp' : go || (text ? 'Chép chữ và mở Facebook' : 'Mở Facebook')
        }}
      </button>
      <button v-if="!noDone" type="button" class="pbtn" @click="emit('done')">
        <Check class="h-4 w-4" /> Tôi đã đăng xong
      </button>
      <button
        v-if="text"
        type="button"
        class="pbtn"
        @click="copy().then((ok) => ok && toast.success('Đã chép chữ'))"
      >
        <Copy class="h-4 w-4" /> Chỉ chép chữ
      </button>
    </div>
    <div v-if="!loading && ready.length && !canShareFiles()" class="space-y-1.5">
      <p class="text-[13px] text-[#93a3b4]">
        Máy này không chuyển tệp thẳng sang Facebook được. Tải về rồi chọn tệp trên Facebook:
      </p>
      <div class="flex flex-wrap gap-2">
        <a
          v-for="f in files"
          :key="f.filename"
          :href="url(f.filename)"
          :download="f.name || f.filename"
          target="_blank"
          rel="noopener"
          class="chip max-w-full"
        >
          <Download class="h-3.5 w-3.5 shrink-0" /><span class="truncate">{{
            f.name || 'Tải tệp'
          }}</span>
        </a>
      </div>
    </div>
  </div>
</template>

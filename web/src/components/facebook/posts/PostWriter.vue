<script setup lang="ts">
import { ref } from 'vue';
import { ImagePlus, Loader2 } from 'lucide-vue-next';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import PostMediaStrip from '@/components/facebook/PostMediaStrip.vue';
import PostTools from '@/components/posting/PostTools.vue';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import { insertAtCursor } from '@/utils/insertText';
import type { DraftFile } from '@/utils/postExtras';
import { MAX_PHOTOS } from '@/utils/postMedia';
import { extractPlainText } from '@/utils/telegramFormat';

/** Ô viết bài Facebook: chữ, ảnh hoặc video, và hàng nút giúp viết. */
defineProps<{
  /** Kho riêng của các nơi đang chọn */
  kho: string[];
  allowAlt?: boolean;
  /** Không có nút đổi chữ ngẫu nhiên */
  noSpin?: boolean;
}>();
const text = defineModel<string>('text', { required: true });
const files = defineModel<DraftFile[]>('files', { required: true });
const uploading = defineModel<boolean>('uploading', { required: true });
const emit = defineEmits<{ add: [files: File[]] }>();
defineSlots<{ default?(p: { insert: (what: string) => void }): unknown }>();
const toast = useToastStore();
const box = ref<HTMLElement | null>(null);
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const dragging = ref(false);

const insert = (what: string): void =>
  insertAtCursor(textRef.value, text.value, what, (v) => (text.value = v));
function pickFiles(e: Event): void {
  const input = e.target as HTMLInputElement;
  emit('add', [...(input.files || [])]);
  input.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const pasted = [...(e.clipboardData?.files || [])];
  if (!pasted.length) return;
  e.preventDefault();
  emit('add', pasted);
}
function onDrop(e: DragEvent): void {
  dragging.value = false;
  emit('add', [...(e.dataTransfer?.files || [])]);
}

/** Nội dung lấy từ kho nối vào sau bài đang viết. Facebook chỉ nhận chữ thường. */
function take(html: string, taken: MediaAttachment[]): void {
  const plain = extractPlainText(html).trim();
  if (plain) text.value = text.value.trim() ? `${text.value}\n${plain}` : plain;
  const isVideo = (f: MediaAttachment): boolean => f.mimeType.startsWith('video/');
  const usable = taken.filter((f) => /^(image|video)\//.test(f.mimeType));
  const all = [...files.value, ...usable];
  if (all.some(isVideo) && all.length > 1) {
    if (usable.length)
      toast.info('Mỗi bài chỉ kèm một video hoặc nhiều ảnh, nên chỉ lấy phần chữ.');
  } else files.value = all.slice(0, MAX_PHOTOS);
  if (usable.length < taken.length) toast.info('Bài đăng chỉ kèm được ảnh hoặc video.');
}
</script>

<template>
  <div ref="box" class="space-y-3">
    <div
      class="rounded-2xl bg-[#0e1621] px-3.5 py-3 ring-(--chat-tick)"
      :class="dragging ? 'ring-2' : ''"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <textarea
        ref="textRef"
        v-model="text"
        data-spin="many"
        placeholder="Viết bài đăng, dán hoặc kéo ảnh vào đây"
        aria-label="Nội dung bài đăng"
        class="field-sizing-content block min-h-40 w-full resize-none bg-transparent text-base leading-6 text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[14.5px] lg:leading-6"
        @paste="onPaste"
      />
      <PostMediaStrip v-model="files" v-model:uploading="uploading" :allow-alt="allowAlt" />
    </div>
    <input
      ref="fileRef"
      type="file"
      multiple
      accept="image/*,video/*"
      class="hidden"
      @change="pickFiles"
    />
    <div class="flex items-start">
      <button
        type="button"
        class="icon-btn -mt-1 -ml-1"
        :disabled="uploading"
        title="Ảnh hoặc video. Tối đa 10 ảnh (10 MB mỗi ảnh) hoặc 1 video (50 MB)"
        aria-label="Thêm ảnh hoặc video"
        @click="fileRef?.click()"
      >
        <Loader2 v-if="uploading" class="h-5 w-5 animate-spin" />
        <ImagePlus v-else class="h-5 w-5" />
      </button>
      <FacebookEmojiButton class="-mt-[3px]" align="left" @pick="insert" />
      <PostTools
        :kho="kho"
        :box="box"
        :no-spin="noSpin"
        @insert="insert"
        @take="take"
        @template="take($event.html, $event.attachments || [])"
      >
        <slot :insert="insert" />
      </PostTools>
    </div>
  </div>
</template>

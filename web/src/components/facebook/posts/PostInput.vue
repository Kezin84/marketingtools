<script setup lang="ts">
import { ref } from 'vue';
import { ImagePlus, Loader2 } from 'lucide-vue-next';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import PostExtrasBar from '@/components/facebook/PostExtrasBar.vue';
import PostExtrasChips from '@/components/facebook/PostExtrasChips.vue';
import PostMediaStrip from '@/components/facebook/PostMediaStrip.vue';
import type { PostExtras } from '@/utils/facebookApi';
import { insertAtCursor } from '@/utils/insertText';
import type { DraftFile } from '@/utils/postExtras';

/** Ô viết bài đăng Facebook ở chân trang: ảnh, chữ, gắn thẻ, cảm xúc, vị trí. */
defineProps<{
  /** Nick đang soạn, bỏ trống = đang soạn cho Trang */
  accountId?: string;
  allowAlt?: boolean;
  feelingBlocked?: string;
  placeBlocked?: string;
}>();
const text = defineModel<string>({ required: true });
const files = defineModel<DraftFile[]>('files', { required: true });
const extras = defineModel<PostExtras>('extras', { required: true });
const uploading = defineModel<boolean>('uploading', { required: true });
const emit = defineEmits<{ add: [files: File[]] }>();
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
</script>

<template>
  <div>
    <PostExtrasChips v-model="extras" :hide-tags="!accountId" />
    <PostMediaStrip v-model="files" v-model:uploading="uploading" :allow-alt="allowAlt" />
    <div class="flex items-end gap-0.5">
      <input
        ref="fileRef"
        type="file"
        multiple
        accept="image/*,video/*"
        class="hidden"
        @change="pickFiles"
      />
      <button
        type="button"
        class="icon-btn mb-0.5"
        :disabled="uploading"
        title="Ảnh hoặc video. Tối đa 10 ảnh (10 MB mỗi ảnh) hoặc 1 video (50 MB)"
        aria-label="Thêm ảnh hoặc video"
        @click="fileRef?.click()"
      >
        <Loader2 v-if="uploading" class="h-5 w-5 animate-spin" />
        <ImagePlus v-else class="h-5 w-5" />
      </button>
      <div
        class="flex min-w-0 flex-1 items-end rounded-[22px] bg-[#0e1621] py-1 pr-1 pl-4 ring-(--chat-tick)"
        :class="dragging ? 'ring-2' : ''"
        @dragover.prevent="dragging = true"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <textarea
          ref="textRef"
          v-model="text"
          data-spin="many"
          rows="1"
          placeholder="Viết bài đăng"
          aria-label="Nội dung bài đăng"
          class="field-sizing-content max-h-[32dvh] min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-sm lg:leading-6"
          @paste="onPaste"
        />
        <FacebookEmojiButton @pick="insert" />
      </div>
      <PostExtrasBar
        v-model="extras"
        class="mb-0.5"
        :account-id="accountId"
        :feeling-blocked="feelingBlocked"
        :place-blocked="placeBlocked"
        @mention="insert(`@${$event} `)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ImagePlus, Loader2, Trash2, X } from 'lucide-vue-next';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import PostTools from '@/components/posting/PostTools.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import type { RoamDraftLine } from '@/stores/commentRuns';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import { insertAtCursor } from '@/utils/insertText';
import { extractPlainText } from '@/utils/telegramFormat';

/** Một câu bình luận xoay vòng: chữ, 0 hoặc 1 ảnh, kèm công cụ AI viết lại, đổi chữ, lấy từ kho. */
defineProps<{
  index: number;
  kho: string[];
  uploading: boolean;
  canRemove: boolean;
}>();
const line = defineModel<RoamDraftLine>({ required: true });
const emit = defineEmits<{ upload: [files: File[]]; remove: [] }>();

const auth = useAuthStore();
const toast = useToastStore();
const box = ref<HTMLElement | null>(null);
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);

const imgUrl = computed(() =>
  line.value.file ? buildUploadedMediaUrl(line.value.file.filename, auth.idToken || '') : ''
);

function set(change: Partial<RoamDraftLine>): void {
  line.value = { ...line.value, ...change };
}
function insert(what: string): void {
  insertAtCursor(textRef.value, line.value.text, what, (text) => set({ text }));
}
function pickFile(e: Event): void {
  const el = e.target as HTMLInputElement;
  emit('upload', [...(el.files || [])]);
  el.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  emit('upload', files);
}
function take(html: string, taken: MediaAttachment[]): void {
  const plain = extractPlainText(html).trim();
  const nextText = plain
    ? line.value.text.trim()
      ? `${line.value.text}\n${plain}`
      : plain
    : line.value.text;
  const photo = taken.find((f) => f.mimeType.startsWith('image/'));
  if (taken.length && !photo) toast.info('Bình luận dạo chỉ kèm được ảnh, nên chỉ lấy phần chữ.');
  else if (taken.filter((f) => f.mimeType.startsWith('image/')).length > 1)
    toast.info('Mỗi câu bình luận kèm tối đa 1 ảnh, đã lấy ảnh đầu tiên.');
  set({
    text: nextText,
    ...(photo ? { file: { ...photo } } : {}),
  });
}
</script>

<template>
  <li
    ref="box"
    class="rounded-2xl border border-white/6 bg-[#0e1621] ring-(--chat-accent) focus-within:ring-1"
  >
    <div class="flex items-center gap-2 px-3.5 pt-2.5">
      <span
        class="rounded-full bg-[#1877f2]/18 px-2.5 py-0.5 text-[11.5px] font-bold text-(--chat-tick)"
      >
        Câu {{ index + 1 }}
      </span>
      <span class="flex-1" />
      <button
        v-if="canRemove"
        type="button"
        class="icon-btn -mr-1.5 !h-7 !w-7"
        :aria-label="`Xoá câu ${index + 1}`"
        title="Xoá câu này"
        @click="emit('remove')"
      >
        <Trash2 class="h-3.5 w-3.5" />
      </button>
    </div>
    <textarea
      ref="textRef"
      data-spin="many"
      :value="line.text"
      rows="2"
      maxlength="2000"
      :placeholder="
        index === 0
          ? 'Viết câu bình luận tự nhiên như đang nói chuyện'
          : 'Viết thêm một câu khác để xoay vòng'
      "
      :aria-label="`Câu bình luận ${index + 1}`"
      class="field-sizing-content block max-h-48 min-h-14 w-full resize-none bg-transparent px-3.5 pt-2 pb-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px] lg:leading-6"
      @input="set({ text: ($event.target as HTMLTextAreaElement).value })"
      @paste="onPaste"
    />
    <div v-if="line.file" class="px-3.5 pt-1 pb-2">
      <div class="relative inline-block">
        <img
          :src="imgUrl"
          :alt="line.file.originalName"
          class="h-20 max-w-44 rounded-lg border border-white/10 object-cover"
        />
        <button
          type="button"
          class="absolute -top-2 -right-2 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-[#42525f] text-white ring-2 ring-[#0e1621] hover:bg-[#dc2f2f]"
          :aria-label="`Bỏ ảnh ở câu ${index + 1}`"
          @click="set({ file: null })"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-1 border-t border-white/5 px-2 py-1.5">
      <input ref="fileRef" type="file" accept="image/*" class="hidden" @change="pickFile" />
      <button
        type="button"
        class="chip !bg-transparent hover:!bg-white/8"
        :disabled="uploading"
        @click="fileRef?.click()"
      >
        <Loader2 v-if="uploading" class="h-3.5 w-3.5 animate-spin" />
        <ImagePlus v-else class="h-3.5 w-3.5" />
        {{ uploading ? 'Đang tải' : line.file ? 'Đổi ảnh' : 'Thêm ảnh' }}
      </button>
      <FacebookEmojiButton align="left" @pick="insert" />
      <PostTools
        :kho="kho"
        :box="box"
        @insert="insert"
        @take="take"
        @template="take($event.html, $event.attachments || [])"
      />
    </div>
  </li>
</template>

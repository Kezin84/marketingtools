<script setup lang="ts">
import { computed, ref } from 'vue';
import { Film, Image, Loader2, Sticker as StickerIcon, Trash2, X } from 'lucide-vue-next';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import StickerPicker from '@/components/facebook/StickerPicker.vue';
import { buildUploadedMediaUrl, uploadMediaFiles } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import type { BumpLine } from '@/utils/facebookApi';
import { insertAtCursor } from '@/utils/insertText';
import { pickPostMedia } from '@/utils/postMedia';

/** Một câu sẽ được chấm: chữ, kèm một ảnh, một video hoặc một nhãn dán. */
defineProps<{
  index: number;
  /** Nick dùng để lấy nhãn dán, rỗng = chưa có nick nào có cookie */
  nickId: string;
  canRemove: boolean;
}>();
const line = defineModel<BumpLine>({ required: true });
const emit = defineEmits<{ remove: [] }>();

const auth = useAuthStore();
const toast = useToastStore();
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const picking = ref(false);

const fileUrl = computed(() =>
  line.value.file ? buildUploadedMediaUrl(line.value.file.filename, auth.idToken || '') : ''
);
const isVideo = computed(() => Boolean(line.value.file?.mimeType.startsWith('video/')));

function set(change: Partial<BumpLine>): void {
  line.value = { ...line.value, ...change };
}
function addEmoji(emoji: string): void {
  insertAtCursor(textRef.value, line.value.text, emoji, (text) => set({ text }));
}
async function upload(files: File[]): Promise<void> {
  const [file] = pickPostMedia(files.slice(0, 1), [], toast.error);
  if (!file || uploading.value) return;
  uploading.value = true;
  try {
    const [done] = await uploadMediaFiles([file]);
    if (!done) throw new Error('Chưa tải được tệp lên');
    set({
      file: { filename: done.filename, mimeType: done.mimeType, name: done.originalName },
      sticker: null,
    });
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}
function pickFile(e: Event): void {
  const el = e.target as HTMLInputElement;
  void upload([...(el.files || [])]);
  el.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  void upload(files);
}

const tool =
  'flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-sky-300 disabled:cursor-default disabled:opacity-50';
</script>

<template>
  <li class="rounded-xl border border-slate-700 bg-slate-950 focus-within:border-blue-500">
    <textarea
      ref="textRef"
      data-spin="many"
      :value="line.text"
      rows="2"
      maxlength="4000"
      :placeholder="
        index === 0
          ? 'Ví dụ: Mẫu này còn đủ size nhé cả nhà'
          : 'Một câu khác, viết như đang nói chuyện'
      "
      :aria-label="`Câu ${index + 1}`"
      class="block max-h-48 min-h-16 w-full resize-y bg-transparent px-3 py-2.5 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
      @input="set({ text: ($event.target as HTMLTextAreaElement).value })"
      @paste="onPaste"
    />
    <div v-if="line.file || line.sticker" class="px-3 pb-2">
      <div class="relative inline-block">
        <video
          v-if="line.file && isVideo"
          :src="fileUrl"
          muted
          controls
          preload="metadata"
          class="h-28 max-w-full rounded-lg bg-black"
        />
        <img
          v-else-if="line.file"
          :src="fileUrl"
          :alt="line.file.name"
          class="h-24 rounded-lg object-cover"
        />
        <img
          v-else-if="line.sticker"
          :src="line.sticker.url"
          :alt="line.sticker.label || 'Nhãn dán'"
          referrerpolicy="no-referrer"
          class="h-20 w-20 object-contain"
        />
        <button
          type="button"
          class="absolute -top-2 -right-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-slate-700 text-white ring-2 ring-slate-950 hover:bg-rose-500"
          :aria-label="`Bỏ ${line.sticker ? 'nhãn dán' : isVideo ? 'video' : 'ảnh'} ở câu ${index + 1}`"
          @click="set({ file: null, sticker: null })"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
    <StickerPicker
      v-if="picking"
      :nick-id="nickId"
      class="mx-2 mb-2"
      @close="picking = false"
      @pick="
        (sticker) => {
          set({ sticker, file: null });
          picking = false;
        }
      "
    />
    <div class="flex items-center border-t border-slate-800 px-1 py-0.5">
      <input ref="fileRef" type="file" accept="image/*,video/*" class="hidden" @change="pickFile" />
      <button type="button" :class="tool" :disabled="uploading" @click="fileRef?.click()">
        <Loader2 v-if="uploading" class="h-4 w-4 animate-spin" />
        <template v-else
          ><Image class="h-4 w-4" /><Film class="hidden h-4 w-4 sm:block"
        /></template>
        {{ uploading ? 'Đang tải' : 'Ảnh/Video' }}
      </button>
      <button
        type="button"
        :class="[tool, picking ? '!text-sky-300' : '']"
        :disabled="!nickId"
        :title="
          nickId ? 'Chọn nhãn dán Facebook' : 'Cần một nick cá nhân có cookie để lấy nhãn dán'
        "
        :aria-expanded="picking"
        @click="picking = !picking"
      >
        <StickerIcon class="h-4 w-4" />Nhãn dán
      </button>
      <span class="flex-1" />
      <FacebookEmojiButton @pick="addEmoji" />
      <button
        v-if="canRemove"
        type="button"
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-rose-300"
        :aria-label="`Xóa câu ${index + 1}`"
        title="Xóa câu này"
        @click="emit('remove')"
      >
        <Trash2 class="h-4 w-4" />
      </button>
    </div>
  </li>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ImagePlus, Loader2, Send } from 'lucide-vue-next';
import CommentPhoto from '@/components/facebook/CommentPhoto.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import { insertAtCursor } from '@/utils/insertText';

/** Ô viết bình luận ở chân khung: ảnh, chữ, biểu cảm, nút gửi. */
const props = withDefaults(
  defineProps<{
    placeholder: string;
    max: number;
    sending?: boolean;
    busy?: boolean;
    /** Lý do không gửi được ảnh, rỗng = gửi được */
    noPhoto?: string;
  }>(),
  { noPhoto: '' }
);
const text = defineModel<string>({ required: true });
const photo = defineModel<File | null>('photo', { required: true });
const emit = defineEmits<{ send: []; refuse: [why: string] }>();
defineSlots<{ default?(): unknown }>();
const inputRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
defineExpose({ focus: () => inputRef.value?.focus() });

const length = computed(() => text.value.trim().length);
const canSend = computed(
  () =>
    !props.sending &&
    !props.busy &&
    length.value <= props.max &&
    (length.value > 0 || Boolean(photo.value))
);
/** true = đã nhận một tệp ảnh */
function choosePhoto(files: FileList | null | undefined): boolean {
  const file = [...(files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) return false;
  if (props.noPhoto) emit('refuse', props.noPhoto);
  else photo.value = file;
  return true;
}
function pickPhoto(e: Event): void {
  const input = e.target as HTMLInputElement;
  choosePhoto(input.files);
  input.value = '';
}
function onPaste(e: ClipboardEvent): void {
  if (choosePhoto(e.clipboardData?.files)) e.preventDefault();
}
function send(): void {
  if (canSend.value) emit('send');
}
function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  // Điện thoại: Enter là xuống dòng như mọi ô chat khác
  if (!window.matchMedia('(min-width: 1024px)').matches) return;
  e.preventDefault();
  send();
}
</script>

<template>
  <footer class="shrink-0 border-t border-black/30 bg-[#17212b] px-2.5 py-2.5 lg:px-4">
    <slot />
    <CommentPhoto v-model="photo" />
    <div class="flex items-end gap-1">
      <input ref="fileRef" type="file" accept="image/*" class="hidden" @change="pickPhoto" />
      <button
        type="button"
        class="icon-btn"
        :disabled="Boolean(noPhoto)"
        :title="noPhoto || 'Kèm một ảnh, tối đa 10 MB'"
        aria-label="Kèm ảnh"
        @click="fileRef?.click()"
      >
        <ImagePlus class="h-5 w-5" />
      </button>
      <div class="flex min-w-0 flex-1 items-end rounded-[22px] bg-[#0e1621] py-1 pr-1 pl-4">
        <textarea
          ref="inputRef"
          v-model="text"
          data-spin="one"
          rows="1"
          :placeholder="placeholder"
          aria-label="Nội dung trả lời"
          class="field-sizing-content max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-sm lg:leading-6"
          @keydown="onKeydown"
          @paste="onPaste"
        />
        <FacebookEmojiButton
          @pick="(em) => insertAtCursor(inputRef, text, em, (v) => (text = v))"
        />
      </div>
      <button
        type="button"
        :disabled="!canSend"
        class="ml-1 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-90 disabled:cursor-default"
        :class="canSend || sending ? 'bg-(--chat-main) text-white' : 'bg-white/6 text-[#7f8fa0]'"
        aria-label="Gửi"
        @click="send"
      >
        <Loader2 v-if="sending" class="h-4.5 w-4.5 animate-spin" />
        <Send v-else class="h-4.5 w-4.5" />
      </button>
    </div>
    <p v-if="length > max" class="mt-1.5 px-3 text-xs text-[#ffb4a8]">
      Nội dung dài {{ length }} ký tự, Facebook chỉ cho tối đa {{ max }}.
    </p>
  </footer>
</template>

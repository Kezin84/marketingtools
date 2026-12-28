<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import { Loader2, Paperclip, X } from 'lucide-vue-next';
import { uploadMediaFiles } from '@/config/firebase';
import { useToastStore } from '@/stores/toast';
import { toOutreachFile, type OutreachFile } from '@/utils/outreachApi';

/** Ô soạn ở chân khung chat cho các nền tảng chỉ gửi chữ thường và tệp. */
const props = withDefaults(
  defineProps<{
    placeholder?: string;
    label?: string;
    /** Nền tảng chỉ gửi được chữ */
    textOnly?: boolean;
    maxFiles?: number;
    accept?: string;
    maxlength?: number;
    spin?: 'many' | 'one' | '';
    /** Chữ có thẻ in đậm, in nghiêng */
    html?: boolean;
    /** Ô gõ cao, chiếm cả chiều ngang, các nút nằm bên dưới */
    tall?: boolean;
  }>(),
  { placeholder: '', label: 'Nội dung', maxFiles: 10, accept: '', maxlength: 5000, spin: 'many' }
);
const text = defineModel<string>({ required: true });
const files = defineModel<OutreachFile[]>('files', { default: () => [] });

const toast = useToastStore();
const uploading = ref(false);
const area = ref<HTMLTextAreaElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);

/** Cao theo số dòng đang gõ, tới mức thì cuộn */
function fit(): void {
  const el = area.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}
watch(text, () => void nextTick(fit));
onMounted(fit);

function insert(token: string): void {
  const el = area.value;
  const [from, to] = el ? [el.selectionStart, el.selectionEnd] : [text.value.length, text.value.length];
  text.value = text.value.slice(0, from) + token + text.value.slice(to);
  requestAnimationFrame(() => {
    el?.focus();
    el?.setSelectionRange(from + token.length, from + token.length);
  });
}
async function add(list: File[]): Promise<void> {
  const room = list.slice(0, props.maxFiles - files.value.length);
  if (!room.length || props.textOnly) return;
  uploading.value = true;
  try {
    files.value = [...files.value, ...(await uploadMediaFiles(room)).map(toOutreachFile)];
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}
function onPick(e: Event): void {
  const el = e.target as HTMLInputElement;
  void add([...(el.files || [])]);
  el.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const list = [...(e.clipboardData?.files || [])];
  if (!list.length || props.textOnly) return;
  e.preventDefault();
  void add(list);
}
defineExpose({ insert });
</script>

<template>
  <div>
    <ul v-if="files.length" class="flex gap-1.5 overflow-x-auto pb-2">
      <li v-for="(f, i) in files" :key="f.filename" class="chip !cursor-default !pr-1.5">
        <span class="max-w-40 truncate">{{ f.name }}</span>
        <button
          type="button"
          class="cursor-pointer rounded-full p-1 hover:bg-white/10"
          :aria-label="`Bỏ tệp ${f.name}`"
          @click="files = files.filter((_, n) => n !== i)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </li>
    </ul>
    <div class="flex gap-0.5" :class="tall ? 'flex-wrap items-center' : 'items-end'">
      <button
        v-if="!textOnly"
        type="button"
        class="icon-btn my-1"
        title="Thêm ảnh, video, tệp"
        aria-label="Thêm ảnh, video, tệp"
        :disabled="uploading || files.length >= maxFiles"
        @click="fileInput?.click()"
      >
        <Loader2 v-if="uploading" class="h-5 w-5 animate-spin" />
        <Paperclip v-else class="h-5 w-5" />
      </button>
      <textarea
        ref="area"
        v-model="text"
        rows="1"
        :data-spin="spin || undefined"
        :data-spin-html="html ? '' : undefined"
        :maxlength="maxlength"
        :aria-label="label"
        :placeholder="placeholder"
        class="block min-w-0 resize-none overflow-y-auto bg-[#0e1621] px-4 py-2.5 text-base leading-normal text-slate-100 ring-(--chat-accent) outline-none placeholder:text-[#7f8fa0] focus:ring-1 lg:text-sm"
        :class="
          tall
            ? 'order-first max-h-[46dvh] min-h-[180px] basis-full rounded-2xl'
            : 'max-h-[min(220px,32dvh)] min-h-[44px] flex-1 rounded-[22px]'
        "
        @paste="onPaste"
      />
      <slot />
      <input
        ref="fileInput"
        type="file"
        multiple
        :accept="accept || undefined"
        class="hidden"
        @change="onPick"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Bold,
  Code,
  EyeOff,
  FileCode2,
  ImagePlus,
  Italic,
  Link2,
  Loader2,
  Quote,
  Strikethrough,
  Trash2,
  Underline,
  FileText,
  Film,
  Sparkles,
} from 'lucide-vue-next';
import { buildUploadedMediaUrl, uploadMediaFiles } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import { extractPlainText, getTelegramCharLimit } from '@/utils/telegramFormat';
import { formatFileSize } from '@/utils/time';

const props = defineProps<{
  modelValue: string;
  attachments: MediaAttachment[];
  isPremium?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
  (e: 'update:attachments', v: MediaAttachment[]): void;
}>();

const authStore = useAuthStore();
const toast = useToastStore();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const showLinkInput = ref(false);
const linkUrl = ref('https://');
const linkText = ref('');

const plainLength = computed(() => extractPlainText(props.modelValue).length);
const charLimit = computed(() =>
  getTelegramCharLimit(props.attachments.length > 0, props.isPremium)
);
const isOverLimit = computed(() => plainLength.value > charLimit.value);

function wrapSelection(openTag: string, closeTag: string, placeholder = 'nội dung') {
  const el = textareaRef.value;
  const val = props.modelValue || '';
  if (!el) {
    emit('update:modelValue', `${val}${openTag}${placeholder}${closeTag}`);
    return;
  }
  const start = el.selectionStart ?? val.length;
  const end = el.selectionEnd ?? val.length;
  const selected = val.slice(start, end) || placeholder;
  const next = val.slice(0, start) + openTag + selected + closeTag + val.slice(end);
  emit('update:modelValue', next);
  requestAnimationFrame(() => {
    el.focus();
    const pos = start + openTag.length + selected.length;
    el.setSelectionRange(start + openTag.length, pos);
  });
}

function insertToken(token: string) {
  const el = textareaRef.value;
  const val = props.modelValue || '';
  if (!el) {
    emit('update:modelValue', val + token);
    return;
  }
  const start = el.selectionStart ?? val.length;
  const end = el.selectionEnd ?? val.length;
  emit('update:modelValue', val.slice(0, start) + token + val.slice(end));
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(start + token.length, start + token.length);
  });
}

function openLinkPrompt() {
  const el = textareaRef.value;
  const val = props.modelValue || '';
  if (el && el.selectionEnd > el.selectionStart) {
    linkText.value = val.slice(el.selectionStart, el.selectionEnd);
  } else {
    linkText.value = '';
  }
  linkUrl.value = 'https://';
  showLinkInput.value = true;
}

function confirmInsertLink() {
  const url = linkUrl.value.trim();
  if (!url) return;
  const text = linkText.value.trim() || url;
  wrapSelection(`<a href="${url}">`, '</a>', text);
  showLinkInput.value = false;
}

async function handleFileSelect(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;

  const remaining = 10 - props.attachments.length;
  if (remaining <= 0) {
    toast.error('Telegram Album chỉ hỗ trợ tối đa 10 tệp đính kèm.');
    return;
  }

  uploading.value = true;
  try {
    const uploaded = await uploadMediaFiles(files.slice(0, remaining));
    emit('update:attachments', [...props.attachments, ...uploaded]);
    toast.success(`Đã tải lên ${uploaded.length} tệp đính kèm.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

function removeAttachment(idx: number) {
  const next = [...props.attachments];
  next.splice(idx, 1);
  emit('update:attachments', next);
}

function toggleSpoiler(idx: number) {
  const next = props.attachments.map((att, i) =>
    i === idx ? { ...att, spoiler: !att.spoiler } : att
  );
  emit('update:attachments', next);
}

function getPreviewUrl(att: MediaAttachment): string {
  return buildUploadedMediaUrl(att.filename, authStore.idToken);
}
</script>

<template>
  <div class="rounded-2xl border border-slate-800 bg-slate-900/80">
    <!-- Formatting Toolbar -->
    <div class="flex flex-wrap items-center gap-1 border-b border-slate-800 px-3 py-2">
      <button
        type="button"
        class="toolbar-btn"
        title="In đậm <b>"
        @click="wrapSelection('<b>', '</b>', 'chữ đậm')"
      >
        <Bold class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        title="In nghiêng <i>"
        @click="wrapSelection('<i>', '</i>', 'chữ nghiêng')"
      >
        <Italic class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        title="Gạch chân <u>"
        @click="wrapSelection('<u>', '</u>', 'gạch chân')"
      >
        <Underline class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        title="Gạch ngang <s>"
        @click="wrapSelection('<s>', '</s>', 'gạch ngang')"
      >
        <Strikethrough class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        title="Spoiler (Ẩn chữ) <tg-spoiler>"
        @click="wrapSelection('<tg-spoiler>', '</tg-spoiler>', 'nội dung ẩn')"
      >
        <EyeOff class="h-4 w-4" />
      </button>

      <div class="mx-1 h-5 w-px bg-slate-700/80" />

      <button
        type="button"
        class="toolbar-btn"
        title="Trích dẫn <blockquote>"
        @click="wrapSelection('<blockquote>', '</blockquote>', 'Trích dẫn nổi bật')"
      >
        <Quote class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn px-2 text-xs"
        title="Trích dẫn mở rộng <blockquote expandable>"
        @click="wrapSelection('<blockquote expandable>', '</blockquote>', 'Nội dung chi tiết có thể thu gọn...')"
      >
        <Sparkles class="h-3.5 w-3.5" />
        <span>Quote+</span>
      </button>
      <button
        type="button"
        class="toolbar-btn"
        title="Code inline <code>"
        @click="wrapSelection('<code>', '</code>', 'MÃ-GIẢM-GIÁ')"
      >
        <Code class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        title="Khối code <pre>"
        @click="wrapSelection('<pre>', '</pre>', 'Khối nội dung cố định')"
      >
        <FileCode2 class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        title="Chèn liên kết ẩn <a href>"
        @click="openLinkPrompt"
      >
        <Link2 class="h-4 w-4" />
      </button>

      <div class="mx-1 h-5 w-px bg-slate-700/80" />

      <!-- Quick variables -->
      <button
        type="button"
        class="rounded-lg bg-slate-800/80 px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
        title="Tự điền tên nhóm khi gửi"
        @click="insertToken('{group_name}')"
      >
        + {group_name}
      </button>
      <button
        type="button"
        class="rounded-lg bg-slate-800/80 px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
        title="Tự điền ngày hiện tại"
        @click="insertToken('{date}')"
      >
        + {date}
      </button>

      <div class="ml-auto flex items-center gap-2">
        <input
          ref="fileInputRef"
          type="file"
          multiple
          accept="image/*,video/*,.pdf,.doc,.docx,.xlsx,.zip"
          class="hidden"
          @change="handleFileSelect"
        />
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25 disabled:opacity-50"
          :disabled="uploading || attachments.length >= 10"
          @click="fileInputRef?.click()"
        >
          <Loader2 v-if="uploading" class="h-3.5 w-3.5 animate-spin" />
          <ImagePlus v-else class="h-3.5 w-3.5" />
          <span>Ảnh / Video ({{ attachments.length }}/10)</span>
        </button>
      </div>
    </div>

    <!-- Inline Link Bar -->
    <div
      v-if="showLinkInput"
      class="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
    >
      <input
        v-model="linkText"
        type="text"
        placeholder="Chữ hiển thị (VD: Đặt hàng ngay)"
        class="w-48 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-sky-500"
      />
      <input
        v-model="linkUrl"
        type="url"
        placeholder="https://..."
        class="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-sky-500"
        @keydown.enter.prevent="confirmInsertLink"
      />
      <button
        type="button"
        class="rounded-lg bg-sky-500 px-3 py-1.5 font-medium text-white hover:bg-sky-400"
        @click="confirmInsertLink"
      >
        Chèn link
      </button>
      <button
        type="button"
        class="rounded-lg px-2 py-1.5 text-slate-400 hover:text-white"
        @click="showLinkInput = false"
      >
        Huỷ
      </button>
    </div>

    <!-- Main Editor Textarea -->
    <textarea
      ref="textareaRef"
      :value="modelValue"
      rows="10"
      placeholder="Soạn nội dung chuẩn Telegram HTML...
Ví dụ:
<b>🔥 MENU HÔM NAY ({date})</b>
<blockquote>• Rau sạch VietGAP tươi mới hái sáng nay
• Freeship đơn từ 200k khu vực nội thành</blockquote>
👉 Nhấn <a href='https://t.me/yourshop'>đặt hàng ngay</a> hoặc nhắn tin trực tiếp!"
      class="w-full resize-y bg-transparent p-4 text-sm leading-relaxed text-slate-100 placeholder-slate-500 outline-none"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    />

    <!-- Attachments Strip -->
    <div
      v-if="attachments.length > 0"
      class="border-t border-slate-800 bg-slate-950/40 px-3.5 py-3"
    >
      <div class="mb-2 flex items-center justify-between text-xs text-slate-400">
        <span>Đính kèm ({{ attachments.length }} tệp — gửi dạng Album khi có từ 2 ảnh/video)</span>
        <button
          type="button"
          class="text-rose-400 hover:text-rose-300"
          @click="emit('update:attachments', [])"
        >
          Xoá tất cả
        </button>
      </div>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5">
        <div
          v-for="(att, idx) in attachments"
          :key="att.id"
          class="group relative overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900"
        >
          <div class="flex h-24 items-center justify-center overflow-hidden bg-slate-950">
            <img
              v-if="att.kind === 'photo'"
              :src="getPreviewUrl(att)"
              :alt="att.originalName"
              class="h-full w-full object-cover"
              :class="att.spoiler ? 'blur-md scale-110' : ''"
            />
            <Film v-else-if="att.kind === 'video'" class="h-8 w-8 text-sky-400" />
            <FileText v-else class="h-8 w-8 text-slate-400" />
          </div>
          <div class="px-2 py-1.5">
            <p class="truncate text-[11px] font-medium text-slate-200">{{ att.originalName }}</p>
            <p class="text-[10px] text-slate-500">{{ formatFileSize(att.size) }}</p>
          </div>
          <div class="absolute top-1.5 right-1.5 flex gap-1">
            <button
              v-if="att.kind === 'photo' || att.kind === 'video'"
              type="button"
              class="rounded-md px-1.5 py-0.5 text-[10px] font-medium backdrop-blur"
              :class="
                att.spoiler
                  ? 'bg-sky-500 text-white'
                  : 'bg-slate-900/80 text-slate-300 hover:bg-slate-800'
              "
              title="Làm mờ spoiler trên Telegram"
              @click="toggleSpoiler(idx)"
            >
              Spoiler
            </button>
            <button
              type="button"
              class="rounded-md bg-rose-600/90 p-1 text-white hover:bg-rose-500"
              title="Gỡ tệp"
              @click="removeAttachment(idx)"
            >
              <Trash2 class="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Footer Character Limit Status -->
    <div
      class="flex items-center justify-between border-t border-slate-800 px-3.5 py-2 text-xs"
    >
      <span class="text-slate-400">
        Hỗ trợ đầy đủ MTProto Entities: Bold, Italic, Spoiler, Blockquote, Link, Album
      </span>
      <span
        class="font-mono font-semibold"
        :class="
          isOverLimit
            ? 'text-rose-400'
            : plainLength > charLimit * 0.85
              ? 'text-amber-400'
              : 'text-slate-400'
        "
      >
        {{ plainLength }} / {{ charLimit }} ký tự
        <span v-if="attachments.length > 0" class="text-[10px] font-normal text-slate-500">
          (caption)
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped>
@reference "tailwindcss";

.toolbar-btn {
  @apply flex items-center gap-1 rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white;
}
</style>

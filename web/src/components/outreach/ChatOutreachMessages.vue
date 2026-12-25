<script setup lang="ts">
import { computed, ref } from 'vue';
import { FileText, Loader2, Paperclip, Plus, Shuffle, Trash2, X } from 'lucide-vue-next';
import { uploadMediaFiles } from '@/config/firebase';
import { useInboxStore } from '@/stores/inbox';
import { newVariant, type OutreachDraft } from '@/stores/outreach';
import { useToastStore } from '@/stores/toast';
import type { QuickReplyDoc } from '@/types';
import { previewGreeting, toOutreachFile } from '@/utils/outreachApi';
import { extractPlainText } from '@/utils/telegramFormat';

/** Soạn lời chào: một hoặc nhiều mẫu, mỗi mẫu có chữ và tệp. */
const props = defineProps<{ draft: OutreachDraft; sampleName: string; textOnly?: boolean }>();

const MAX_VARIANTS = 6;
const MAX_FILES = 10;
const CHIPS = [
  { label: 'Tên', token: '{ten}' },
  { label: 'Tên ngắn', token: '{ten_ngan}' },
  { label: 'Đổi câu ngẫu nhiên', token: '{Chào|Hello|Hi}' },
];
const inbox = useInboxStore();
const toast = useToastStore();

const at = ref(0);
const uploading = ref(false);
const quickOpen = ref(false);
const pick = ref(0);
const input = ref<HTMLTextAreaElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);

const current = computed(() => props.draft.variants[at.value] || props.draft.variants[0]);
const quickReplies = computed(() => inbox.quickReplies.filter((q) => q.accountId === 'all'));
const preview = computed(() => previewGreeting(current.value.text, props.sampleName, pick.value));

function add(): void {
  props.draft.variants.push(newVariant());
  at.value = props.draft.variants.length - 1;
}
function remove(i: number): void {
  props.draft.variants.splice(i, 1);
  at.value = Math.min(at.value, props.draft.variants.length - 1);
}
function insert(token: string): void {
  const el = input.value;
  const v = current.value;
  const [from, to] = el ? [el.selectionStart, el.selectionEnd] : [v.text.length, v.text.length];
  v.text = v.text.slice(0, from) + token + v.text.slice(to);
  requestAnimationFrame(() => {
    el?.focus();
    el?.setSelectionRange(from + token.length, from + token.length);
  });
}
function useQuick(q: QuickReplyDoc): void {
  current.value.text = extractPlainText(q.content);
  const files = props.textOnly ? [] : q.attachments || [];
  current.value.files = files.slice(0, MAX_FILES).map(toOutreachFile);
  quickOpen.value = false;
}
async function addFiles(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const v = current.value;
  const files = [...(el.files || [])].slice(0, MAX_FILES - v.files.length);
  el.value = '';
  if (!files.length) return;
  uploading.value = true;
  try {
    v.files.push(...(await uploadMediaFiles(files)).map(toOutreachFile));
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

const chip =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50';
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-1.5">
      <span
        v-for="(v, i) in draft.variants"
        :key="v.key"
        class="inline-flex items-center rounded-lg text-xs font-semibold"
        :class="v === current ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
      >
        <button type="button" class="cursor-pointer px-3 py-1.5" :aria-pressed="v === current" @click="at = i">
          Mẫu {{ i + 1 }}
        </button>
        <button
          v-if="draft.variants.length > 1 && v === current"
          type="button"
          class="cursor-pointer py-1.5 pr-2 text-slate-400 hover:text-rose-300"
          :aria-label="`Xóa mẫu ${i + 1}`"
          @click="remove(i)"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
      </span>
      <button v-if="draft.variants.length < MAX_VARIANTS" type="button" :class="chip" @click="add">
        <Plus class="h-3.5 w-3.5" /> Thêm mẫu
      </button>
    </div>

    <textarea
      ref="input"
      data-spin="many"
      v-model="current.text"
      rows="6"
      maxlength="5000"
      aria-label="Nội dung lời chào"
      placeholder="Chào {ten_ngan}, bên mình đang có..."
      class="w-full resize-y rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
    />

    <div class="flex flex-wrap gap-1.5">
      <button v-for="c in CHIPS" :key="c.token" type="button" :class="chip" @click="insert(c.token)">
        {{ c.label }}
      </button>
      <button
        v-if="!textOnly"
        type="button"
        :disabled="uploading || current.files.length >= MAX_FILES"
        :class="chip"
        @click="fileInput?.click()"
      >
        <Loader2 v-if="uploading" class="h-3.5 w-3.5 animate-spin" />
        <Paperclip v-else class="h-3.5 w-3.5" /> Ảnh, tệp
      </button>
      <button
        v-if="quickReplies.length"
        type="button"
        :aria-expanded="quickOpen"
        :class="chip"
        @click="quickOpen = !quickOpen"
      >
        <FileText class="h-3.5 w-3.5" /> Mẫu nhanh
      </button>
      <input ref="fileInput" type="file" multiple class="hidden" @change="addFiles" />
    </div>

    <ul
      v-if="quickOpen"
      class="max-h-48 divide-y divide-slate-800 overflow-y-auto rounded-xl border border-slate-700"
    >
      <li v-for="q in quickReplies" :key="q.id">
        <button
          type="button"
          class="block w-full cursor-pointer px-3 py-2 text-left hover:bg-slate-800"
          @click="useQuick(q)"
        >
          <span class="block text-xs font-semibold text-white">/{{ q.shortcut }} {{ q.title }}</span>
          <span class="block truncate text-xs text-slate-400">{{ extractPlainText(q.content) }}</span>
        </button>
      </li>
    </ul>

    <ul v-if="current.files.length" class="flex flex-wrap gap-1.5">
      <li
        v-for="(f, i) in current.files"
        :key="f.filename"
        class="flex max-w-56 items-center gap-1.5 rounded-lg bg-slate-800 py-1 pr-1 pl-2.5 text-xs text-slate-200"
      >
        <span class="truncate">{{ f.name }}</span>
        <button
          type="button"
          class="cursor-pointer rounded p-1 text-slate-400 hover:text-rose-300"
          :aria-label="`Bỏ tệp ${f.name}`"
          @click="current.files.splice(i, 1)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </li>
    </ul>

    <div v-if="preview" class="rounded-xl bg-slate-950/70 p-3">
      <div class="mb-2 flex items-center justify-between text-xs text-slate-400">
        <span>{{ sampleName || 'Khách' }} sẽ nhận được</span>
        <button
          v-if="/\{[^{}]*\|/.test(current.text)"
          type="button"
          class="flex cursor-pointer items-center gap-1 hover:text-white"
          @click="pick++"
        >
          <Shuffle class="h-3.5 w-3.5" /> Câu khác
        </button>
      </div>
      <p
        class="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-blue-600 px-3.5 py-2 text-sm break-words whitespace-pre-wrap text-white"
      >
        {{ preview }}
      </p>
    </div>

    <div v-if="draft.variants.length > 1" class="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-300">
      <label class="flex cursor-pointer items-center gap-2">
        <input v-model="draft.order" type="radio" value="round" class="accent-sky-500" /> Lần lượt từng mẫu
      </label>
      <label class="flex cursor-pointer items-center gap-2">
        <input v-model="draft.order" type="radio" value="random" class="accent-sky-500" /> Chọn mẫu ngẫu
        nhiên
      </label>
    </div>
  </div>
</template>

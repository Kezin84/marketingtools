<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Ref,
} from 'vue';
import {
  ArrowDownUp,
  BellOff,
  Bold,
  Code,
  Code2,
  EyeOff,
  FileCode2,
  FileText,
  Film,
  Globe,
  ImagePlus,
  Italic,
  Link2,
  Loader2,
  Paperclip,
  Quote,
  RemoveFormatting,
  SlidersHorizontal,
  Sparkles,
  Strikethrough,
  Trash2,
  Underline,
  UploadCloud,
} from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import { buildUploadedMediaUrl, uploadMediaFiles } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import {
  sentLength,
  getTelegramCharLimit,
  sanitizePastedHtmlToTelegramHtml,
  serializeEditorDomToTelegramHtml,
  telegramHtmlToEditorHtml,
} from '@/utils/telegramFormat';
import { PLAIN_TEXT_EDITOR } from '@/utils/autoReplyMenu';
import { formatFileSize } from '@/utils/time';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    attachments: MediaAttachment[];
    isPremium?: boolean;
    linkPreview?: boolean;
    silent?: boolean;
    invertMedia?: boolean;
    compact?: boolean;
    /** Ô soạn ở chân khung chat: một ô bo tròn, nút định dạng ẩn sau nút Aa */
    bar?: boolean;
    /** Dùng cùng `bar` ở cột hẹp: ô gõ cao, chiếm cả chiều ngang, các nút nằm bên dưới */
    tall?: boolean;
    /** Giấu nút chèn tên nhóm và ngày, dùng khi chỗ gửi không tự điền được */
    noTokens?: boolean;
    placeholder?: string;
    /** Spin AI: many = lúc gửi hiểu {câu 1|câu 2}, one = chỉ thay bằng một câu */
    spin?: 'many' | 'one';
    /** Soạn cho Zalo: chỉ có đậm, nghiêng, gạch chân, gạch ngang */
    zalo?: boolean;
  }>(),
  {
    isPremium: false,
    linkPreview: true,
    silent: false,
    invertMedia: false,
    compact: false,
    placeholder: '',
    spin: 'many',
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
  (e: 'update:attachments', v: MediaAttachment[]): void;
  (e: 'update:linkPreview', v: boolean): void;
  (e: 'update:silent', v: boolean): void;
  (e: 'update:invertMedia', v: boolean): void;
}>();

const authStore = useAuthStore();
const toast = useToastStore();

/** Messenger chỉ nhận chữ, đường dẫn và ảnh nên giấu các nút định dạng */
const plainText = inject(PLAIN_TEXT_EDITOR, false);
const editorRef = ref<HTMLDivElement | null>(null);
const rawTextareaRef = ref<HTMLTextAreaElement | null>(null);
/** Tên nền tảng chỉ gửi được chữ, trang bao ngoài báo vào */
const textOnly = inject<Ref<string>>('textOnly', ref(''));
const fileInputRef = ref<HTMLInputElement | null>(null);
const linkUrlInputRef = ref<HTMLInputElement | null>(null);

const rawHtmlMode = ref(false);
/** Kiểu `bar`: đang mở hàng nút định dạng */
const toolsOpen = ref(false);
const uploading = ref(false);
const draggingFiles = ref(false);
const showLinkInput = ref(false);
const linkUrl = ref('https://');
const linkText = ref('');
const editingPhotoIdx = ref<number | null>(null);
const editingPhotoUrl = ref('');
const editingPhotoName = ref('photo.jpg');

function openPhotoEditor(idx: number) {
  const att = props.attachments[idx];
  if (!att || att.kind !== 'photo') return;
  editingPhotoIdx.value = idx;
  editingPhotoUrl.value = getPreviewUrl(att);
  editingPhotoName.value = att.originalName || 'photo.jpg';
}

async function handleEditedPhotoSave(file: File) {
  const idx = editingPhotoIdx.value;
  editingPhotoIdx.value = null;
  if (idx === null || !props.attachments[idx]) return;
  uploading.value = true;
  try {
    const uploaded = await uploadMediaFiles([file]);
    if (uploaded.length === 0) return;
    const prevSpoiler = Boolean(props.attachments[idx].spoiler);
    const next = [...props.attachments];
    next[idx] = { ...uploaded[0], spoiler: prevSpoiler };
    emit('update:attachments', next);
    toast.success('Đã cập nhật ảnh đính kèm.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

let lastSyncedHtml = '';
let savedRange: Range | null = null;

// Active format highlights tracked from caret/selection inside WYSIWYG editor
const activeFormats = ref({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  spoiler: false,
  quote: false,
  quoteExpandable: false,
  code: false,
  pre: false,
  link: false,
});

const plainLength = computed(() => sentLength(props.modelValue));
const isEmpty = computed(() => plainLength.value === 0);
const charLimit = computed(() =>
  props.zalo ? 2000 : getTelegramCharLimit(props.attachments.length > 0, props.isPremium)
);
const isOverLimit = computed(() => plainLength.value > charLimit.value);

function loadHtmlIntoEditor(telegramHtml: string) {
  const el = editorRef.value;
  if (!el) return;
  el.innerHTML = telegramHtmlToEditorHtml(telegramHtml || '');
  lastSyncedHtml = telegramHtml || '';
  updateActiveFormats();
}

function syncFromEditor() {
  const el = editorRef.value;
  if (!el) return;
  const serialized = serializeEditorDomToTelegramHtml(el);
  lastSyncedHtml = serialized;
  if (serialized !== props.modelValue) {
    emit('update:modelValue', serialized);
  }
  updateActiveFormats();
}

watch(
  () => props.modelValue,
  (val) => {
    if (rawHtmlMode.value) return;
    if ((val || '') !== lastSyncedHtml) {
      loadHtmlIntoEditor(val || '');
    }
  }
);

watch(rawHtmlMode, async (isRaw) => {
  if (!isRaw) {
    await nextTick();
    loadHtmlIntoEditor(props.modelValue || '');
  }
});

function isSelectionInsideEditor(): boolean {
  const el = editorRef.value;
  const sel = window.getSelection();
  if (!el || !sel || sel.rangeCount === 0) return false;
  return el.contains(sel.anchorNode) && el.contains(sel.focusNode);
}

function getEditorRange(): Range | null {
  const el = editorRef.value;
  if (!el) return null;
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode) && el.contains(sel.focusNode)) {
    return sel.getRangeAt(0);
  }
  // Focus at end of editor if not currently focused
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel?.removeAllRanges();
  sel?.addRange(range);
  return range;
}

function findAncestor(predicate: (el: HTMLElement) => boolean): HTMLElement | null {
  const root = editorRef.value;
  const sel = window.getSelection();
  if (!root || !sel || sel.rangeCount === 0) return null;
  let node: Node | null = sel.getRangeAt(0).commonAncestorContainer;
  while (node && node !== root) {
    if (node.nodeType === Node.ELEMENT_NODE && predicate(node as HTMLElement)) {
      return node as HTMLElement;
    }
    node = node.parentNode;
  }
  return null;
}

function updateActiveFormats() {
  if (rawHtmlMode.value || !isSelectionInsideEditor()) {
    activeFormats.value = {
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      spoiler: false,
      quote: false,
      quoteExpandable: false,
      code: false,
      pre: false,
      link: false,
    };
    return;
  }

  const quoteEl = findAncestor((el) => el.tagName.toLowerCase() === 'blockquote');
  const isExpandable = Boolean(
    quoteEl && (quoteEl.hasAttribute('expandable') || quoteEl.dataset.expandable === 'true')
  );

  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  try {
    bold = document.queryCommandState('bold');
    italic = document.queryCommandState('italic');
    underline = document.queryCommandState('underline');
    strike = document.queryCommandState('strikeThrough');
  } catch {
    // Fallback to ancestor checks
  }

  activeFormats.value = {
    bold: bold || Boolean(findAncestor((el) => ['b', 'strong'].includes(el.tagName.toLowerCase()))),
    italic: italic || Boolean(findAncestor((el) => ['i', 'em'].includes(el.tagName.toLowerCase()))),
    underline: underline || Boolean(findAncestor((el) => ['u', 'ins'].includes(el.tagName.toLowerCase()))),
    strike:
      strike ||
      Boolean(findAncestor((el) => ['s', 'del', 'strike'].includes(el.tagName.toLowerCase()))),
    spoiler: Boolean(
      findAncestor(
        (el) =>
          el.dataset.tgSpoiler === 'true' ||
          el.tagName.toLowerCase() === 'tg-spoiler'
      )
    ),
    quote: Boolean(quoteEl) && !isExpandable,
    quoteExpandable: isExpandable,
    code: Boolean(findAncestor((el) => el.tagName.toLowerCase() === 'code')),
    pre: Boolean(findAncestor((el) => el.tagName.toLowerCase() === 'pre')),
    link: Boolean(findAncestor((el) => el.tagName.toLowerCase() === 'a')),
  };
}

function unwrapElement(el: HTMLElement) {
  const parent = el.parentNode;
  if (!parent) return;
  const firstChild = el.firstChild;
  const lastChild = el.lastChild;
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);

  // Keep selection over the unwrapped content
  if (firstChild && lastChild) {
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.setStartBefore(firstChild);
      range.setEndAfter(lastChild);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }
}

function ensureTrailingLineAfterBlock(blockEl: HTMLElement) {
  const root = editorRef.value;
  if (!root) return;
  if (!blockEl.nextSibling) {
    const line = document.createElement('div');
    line.appendChild(document.createElement('br'));
    root.appendChild(line);
  }
}

function placeCaretInside(el: HTMLElement, selectAll = false) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  if (!selectAll) range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

// --- Raw HTML fallback helpers (only when user switches to </> HTML mode) ---
function wrapRawSelection(openTag: string, closeTag: string, placeholder = 'nội dung') {
  const el = rawTextareaRef.value;
  const val = props.modelValue || '';
  if (!el) {
    emit('update:modelValue', `${val}${openTag}${placeholder}${closeTag}`);
    return;
  }
  const start = el.selectionStart ?? val.length;
  const end = el.selectionEnd ?? val.length;
  const selected = val.slice(start, end) || placeholder;
  emit('update:modelValue', val.slice(0, start) + openTag + selected + closeTag + val.slice(end));
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(start + openTag.length, start + openTag.length + selected.length);
  });
}

// --- WYSIWYG Formatting Commands ---
function applyStandardFormat(cmd: 'bold' | 'italic' | 'underline' | 'strikeThrough') {
  if (rawHtmlMode.value) {
    const map = {
      bold: ['<b>', '</b>', 'chữ đậm'],
      italic: ['<i>', '</i>', 'chữ nghiêng'],
      underline: ['<u>', '</u>', 'gạch chân'],
      strikeThrough: ['<s>', '</s>', 'gạch ngang'],
    } as const;
    const [openTag, closeTag, placeholder] = map[cmd];
    wrapRawSelection(openTag, closeTag, placeholder);
    return;
  }

  const range = getEditorRange();
  if (!range) return;
  try {
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand(cmd, false);
  } catch {
    // Fallback ignored
  }
  syncFromEditor();
}

function toggleInlineElement(
  kind: 'spoiler' | 'code',
  placeholder: string
) {
  if (rawHtmlMode.value) {
    if (kind === 'spoiler') {
      wrapRawSelection('<tg-spoiler>', '</tg-spoiler>', placeholder);
    } else {
      wrapRawSelection('<code>', '</code>', placeholder);
    }
    return;
  }

  const existing = findAncestor((el) =>
    kind === 'spoiler'
      ? el.dataset.tgSpoiler === 'true' || el.tagName.toLowerCase() === 'tg-spoiler'
      : el.tagName.toLowerCase() === 'code'
  );
  if (existing) {
    unwrapElement(existing);
    syncFromEditor();
    return;
  }

  const range = getEditorRange();
  if (!range) return;

  const wrapper =
    kind === 'spoiler' ? document.createElement('span') : document.createElement('code');
  if (kind === 'spoiler') {
    wrapper.className = 'editor-spoiler';
    wrapper.dataset.tgSpoiler = 'true';
    wrapper.title = 'Spoiler (Ẩn chữ trên Telegram)';
  } else {
    wrapper.className = 'editor-code';
  }

  const wasCollapsed = range.collapsed;
  if (wasCollapsed) {
    wrapper.textContent = placeholder;
  } else {
    const frag = range.extractContents();
    wrapper.appendChild(frag);
  }

  range.insertNode(wrapper);

  // Add zero-width space after inline badge so caret can easily escape outside
  if (!wrapper.nextSibling) {
    wrapper.after(document.createTextNode('\u200B'));
  }

  placeCaretInside(wrapper, wasCollapsed);
  syncFromEditor();
}

function toggleBlockquote(expandable: boolean) {
  if (rawHtmlMode.value) {
    wrapRawSelection(
      expandable ? '<blockquote expandable>' : '<blockquote>',
      '</blockquote>',
      expandable ? 'Nội dung chi tiết có thể thu gọn...' : 'Trích dẫn nổi bật'
    );
    return;
  }

  const existingQuote = findAncestor((el) => el.tagName.toLowerCase() === 'blockquote');
  if (existingQuote) {
    const currentlyExpandable = existingQuote.dataset.expandable === 'true';
    if (expandable && !currentlyExpandable) {
      existingQuote.dataset.expandable = 'true';
      existingQuote.classList.add('editor-quote-expandable');
    } else if (!expandable && currentlyExpandable) {
      delete existingQuote.dataset.expandable;
      existingQuote.classList.remove('editor-quote-expandable');
    } else {
      unwrapElement(existingQuote);
    }
    syncFromEditor();
    return;
  }

  const range = getEditorRange();
  if (!range) return;

  const bq = document.createElement('blockquote');
  bq.className = expandable ? 'editor-quote editor-quote-expandable' : 'editor-quote';
  if (expandable) bq.dataset.expandable = 'true';

  const wasCollapsed = range.collapsed;
  if (wasCollapsed) {
    bq.textContent = expandable
      ? 'Nội dung chi tiết có thể thu gọn...'
      : 'Trích dẫn nổi bật';
  } else {
    bq.appendChild(range.extractContents());
  }

  range.insertNode(bq);
  ensureTrailingLineAfterBlock(bq);
  placeCaretInside(bq, wasCollapsed);
  syncFromEditor();
}

function togglePreBlock() {
  if (rawHtmlMode.value) {
    wrapRawSelection('<pre>', '</pre>', 'Khối nội dung cố định');
    return;
  }

  const existingPre = findAncestor((el) => el.tagName.toLowerCase() === 'pre');
  if (existingPre) {
    unwrapElement(existingPre);
    syncFromEditor();
    return;
  }

  const range = getEditorRange();
  if (!range) return;

  const pre = document.createElement('pre');
  pre.className = 'editor-pre';

  const wasCollapsed = range.collapsed;
  if (wasCollapsed) {
    pre.textContent = 'Khối nội dung cố định';
  } else {
    pre.textContent = range.toString() || 'Khối nội dung cố định';
    range.deleteContents();
  }

  range.insertNode(pre);
  ensureTrailingLineAfterBlock(pre);
  placeCaretInside(pre, wasCollapsed);
  syncFromEditor();
}

function clearFormatting() {
  if (rawHtmlMode.value) return;
  const range = getEditorRange();
  if (!range) return;

  // Unwrap any custom ancestor formatting first
  const custom = findAncestor((el) => {
    const tag = el.tagName.toLowerCase();
    return (
      el.dataset.tgSpoiler === 'true' ||
      ['code', 'pre', 'blockquote', 'a'].includes(tag)
    );
  });
  if (custom) {
    unwrapElement(custom);
  }
  try {
    document.execCommand('removeFormat', false);
  } catch {
    // Ignore
  }
  syncFromEditor();
}

function insertToken(token: string) {
  if (rawHtmlMode.value) {
    const el = rawTextareaRef.value;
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
    return;
  }

  const range = getEditorRange();
  if (!range) return;
  range.deleteContents();
  const textNode = document.createTextNode(token);
  range.insertNode(textNode);
  range.setStartAfter(textNode);
  range.collapse(true);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  syncFromEditor();
}

function openLinkPrompt() {
  if (rawHtmlMode.value) {
    const el = rawTextareaRef.value;
    const val = props.modelValue || '';
    linkText.value =
      el && el.selectionEnd > el.selectionStart
        ? val.slice(el.selectionStart, el.selectionEnd)
        : '';
    linkUrl.value = 'https://';
    showLinkInput.value = true;
    nextTick(() => linkUrlInputRef.value?.focus());
    return;
  }

  const range = getEditorRange();
  savedRange = range ? range.cloneRange() : null;

  const existingLink = findAncestor((el) => el.tagName.toLowerCase() === 'a') as
    | HTMLAnchorElement
    | null;
  if (existingLink) {
    linkText.value = existingLink.textContent || '';
    linkUrl.value = existingLink.getAttribute('href') || 'https://';
  } else {
    linkText.value = range ? range.toString() : '';
    linkUrl.value = 'https://';
  }
  showLinkInput.value = true;
  nextTick(() => linkUrlInputRef.value?.focus());
}

function confirmInsertLink() {
  const url = linkUrl.value.trim();
  if (!url) return;
  const text = linkText.value.trim() || url;

  if (rawHtmlMode.value) {
    wrapRawSelection(`<a href="${url}">`, '</a>', text);
    showLinkInput.value = false;
    return;
  }

  const el = editorRef.value;
  if (!el) return;
  el.focus();

  const sel = window.getSelection();
  if (savedRange && sel) {
    sel.removeAllRanges();
    sel.addRange(savedRange);
  }

  const existingLink = findAncestor((node) => node.tagName.toLowerCase() === 'a') as
    | HTMLAnchorElement
    | null;
  if (existingLink) {
    existingLink.setAttribute('href', url);
    existingLink.title = url;
    existingLink.textContent = text;
    placeCaretInside(existingLink, false);
  } else {
    const range = getEditorRange();
    if (range) {
      range.deleteContents();
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.title = url;
      anchor.className = 'editor-link';
      anchor.textContent = text;
      range.insertNode(anchor);
      if (!anchor.nextSibling) {
        anchor.after(document.createTextNode('\u200B'));
      }
      const nextRange = document.createRange();
      nextRange.setStartAfter(anchor);
      nextRange.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(nextRange);
    }
  }

  savedRange = null;
  showLinkInput.value = false;
  syncFromEditor();
}

function handleEditorKeydown(ev: KeyboardEvent) {
  // Ctrl/Cmd formatting shortcuts
  if (ev.ctrlKey || ev.metaKey) {
    const key = ev.key.toLowerCase();
    if (key === 'b') {
      ev.preventDefault();
      applyStandardFormat('bold');
      return;
    }
    if (key === 'i') {
      ev.preventDefault();
      applyStandardFormat('italic');
      return;
    }
    if (key === 'u') {
      ev.preventDefault();
      applyStandardFormat('underline');
      return;
    }
    // Zalo không có link gắn vào chữ, chữ ẩn, chữ kiểu mã
    if (props.zalo && (key === 'k' || key === 'e' || (ev.shiftKey && key === 'p'))) {
      ev.preventDefault();
      return;
    }
    if (key === 'k') {
      ev.preventDefault();
      openLinkPrompt();
      return;
    }
    if (ev.shiftKey && key === 'x') {
      ev.preventDefault();
      applyStandardFormat('strikeThrough');
      return;
    }
    if (ev.shiftKey && key === 'p') {
      ev.preventDefault();
      toggleInlineElement('spoiler', 'nội dung ẩn');
      return;
    }
    if (key === 'e') {
      ev.preventDefault();
      toggleInlineElement('code', 'MÃ-CODE');
      return;
    }
  }

  // Easy exit from <blockquote> or <pre> with Enter on trailing empty line (or Ctrl+Enter)
  if (!rawHtmlMode.value && ev.key === 'Enter') {
    const block = findAncestor((el) =>
      ['blockquote', 'pre'].includes(el.tagName.toLowerCase())
    );
    if (block) {
      const sel = window.getSelection();
      const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      const shouldExit =
        ev.ctrlKey ||
        ev.metaKey ||
        (range &&
          range.collapsed &&
          (block.textContent || '').endsWith('\n') &&
          isCaretAtEndOf(block, range));

      if (shouldExit) {
        ev.preventDefault();
        // Trim trailing extra newline inside block
        if (block.lastChild && block.lastChild.nodeName === 'BR') {
          block.removeChild(block.lastChild);
        }
        const nextLine = document.createElement('div');
        nextLine.appendChild(document.createElement('br'));
        block.after(nextLine);
        const r = document.createRange();
        r.setStart(nextLine, 0);
        r.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(r);
        syncFromEditor();
      }
    }
  }
}

function isCaretAtEndOf(el: HTMLElement, range: Range): boolean {
  const testRange = document.createRange();
  testRange.selectNodeContents(el);
  testRange.setStart(range.endContainer, range.endOffset);
  return testRange.toString().replace(/\u200B/g, '').length === 0;
}

async function uploadList(files: File[]) {
  if (files.length === 0) return;
  if (textOnly.value) {
    toast.error(`${textOnly.value} hiện chỉ gửi được chữ`);
    return;
  }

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

async function handleFileSelect(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  await uploadList(files);
}

async function handlePaste(ev: ClipboardEvent) {
  const items = Array.from(ev.clipboardData?.items || []);
  const files: File[] = [];
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length > 0) {
    ev.preventDefault();
    await uploadList(files);
    return;
  }

  if (rawHtmlMode.value) return;

  // Clean rich paste into WYSIWYG editor (strips external fonts/colors/backgrounds)
  ev.preventDefault();
  const pastedHtml = ev.clipboardData?.getData('text/html') || '';
  const pastedPlain = ev.clipboardData?.getData('text/plain') || '';

  let cleanEditorHtml = '';
  if (pastedHtml) {
    const cleanTelegramHtml = sanitizePastedHtmlToTelegramHtml(pastedHtml);
    cleanEditorHtml = telegramHtmlToEditorHtml(cleanTelegramHtml);
  } else if (pastedPlain) {
    cleanEditorHtml = pastedPlain
      .replace(/\r\n/g, '\n')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>');
  }

  if (!cleanEditorHtml) return;
  const range = getEditorRange();
  if (!range) return;
  range.deleteContents();
  const temp = document.createElement('div');
  temp.innerHTML = cleanEditorHtml;
  const frag = document.createDocumentFragment();
  let lastInserted: Node | null = null;
  while (temp.firstChild) {
    lastInserted = temp.firstChild;
    frag.appendChild(temp.firstChild);
  }
  range.insertNode(frag);
  if (lastInserted) {
    const nextRange = document.createRange();
    nextRange.setStartAfter(lastInserted);
    nextRange.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(nextRange);
  }
  syncFromEditor();
}

function handleDragOver(ev: DragEvent) {
  if (ev.dataTransfer?.types?.includes('Files')) {
    ev.preventDefault();
    draggingFiles.value = true;
  }
}

function handleDragLeave(ev: DragEvent) {
  const currentTarget = ev.currentTarget as HTMLElement | null;
  if (currentTarget && ev.relatedTarget && currentTarget.contains(ev.relatedTarget as Node)) {
    return;
  }
  draggingFiles.value = false;
}

async function handleDrop(ev: DragEvent) {
  ev.preventDefault();
  draggingFiles.value = false;
  const files = Array.from(ev.dataTransfer?.files || []);
  if (files.length > 0) {
    await uploadList(files);
  }
}

function removeAttachment(idx: number) {
  const next = [...props.attachments];
  next.splice(idx, 1);
  emit('update:attachments', next);
}

function toggleSpoilerAttachment(idx: number) {
  const next = props.attachments.map((att, i) =>
    i === idx ? { ...att, spoiler: !att.spoiler } : att
  );
  emit('update:attachments', next);
}

function getPreviewUrl(att: MediaAttachment): string {
  return buildUploadedMediaUrl(att.filename, authStore.idToken);
}

onMounted(() => {
  loadHtmlIntoEditor(props.modelValue || '');
  document.addEventListener('selectionchange', updateActiveFormats);
});

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', updateActiveFormats);
});
defineExpose({ insertToken });
</script>

<template>
  <div
    class="relative overflow-hidden rounded-2xl transition"
    :class="[
      bar ? 'flex flex-col' : 'border bg-slate-900/80',
      draggingFiles ? 'border-sky-400 ring-2 ring-sky-500/30' : 'border-slate-800',
    ]"
    @dragover="handleDragOver"
    @dragleave="handleDragLeave"
    @drop="handleDrop"
  >
    <!-- Drag-drop overlay -->
    <div
      v-if="draggingFiles"
      class="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-slate-950/85 backdrop-blur-xs"
    >
      <UploadCloud class="h-9 w-9 text-sky-400" />
      <p class="text-sm font-semibold text-sky-200">Thả ảnh / video vào đây để đính kèm Album</p>
      <p class="text-xs text-slate-400">Tối đa 10 tệp (50MB/tệp)</p>
    </div>

    <!-- Formatting Toolbar -->
    <div
      v-if="!bar || toolsOpen"
      class="flex flex-wrap items-center gap-1"
      :class="bar ? 'pb-2' : 'border-b border-slate-800 bg-slate-900/95 px-2.5 py-2 sm:px-3'"
    >
      <template v-if="!plainText">
      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.bold ? 'toolbar-btn-active' : ''"
        title="In đậm (Ctrl+B)"
        @mousedown.prevent
        @click="applyStandardFormat('bold')"
      >
        <Bold class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.italic ? 'toolbar-btn-active' : ''"
        title="In nghiêng (Ctrl+I)"
        @mousedown.prevent
        @click="applyStandardFormat('italic')"
      >
        <Italic class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.underline ? 'toolbar-btn-active' : ''"
        title="Gạch chân (Ctrl+U)"
        @mousedown.prevent
        @click="applyStandardFormat('underline')"
      >
        <Underline class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.strike ? 'toolbar-btn-active' : ''"
        title="Gạch ngang (Ctrl+Shift+X)"
        @mousedown.prevent
        @click="applyStandardFormat('strikeThrough')"
      >
        <Strikethrough class="h-4 w-4" />
      </button>
      <template v-if="!zalo">
      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.spoiler ? 'toolbar-btn-active' : ''"
        title="Spoiler — Ẩn chữ trên Telegram (Ctrl+Shift+P)"
        @mousedown.prevent
        @click="toggleInlineElement('spoiler', 'nội dung ẩn')"
      >
        <EyeOff class="h-4 w-4" />
      </button>

      <div class="mx-1 h-5 w-px bg-slate-800" />

      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.quote ? 'toolbar-btn-active' : ''"
        title="Trích dẫn (Quote)"
        @mousedown.prevent
        @click="toggleBlockquote(false)"
      >
        <Quote class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn px-2 text-[11px] font-medium"
        :class="activeFormats.quoteExpandable ? 'toolbar-btn-active' : ''"
        title="Trích dẫn thu gọn (Expandable Quote)"
        @mousedown.prevent
        @click="toggleBlockquote(true)"
      >
        <Sparkles class="h-3.5 w-3.5 text-sky-400" />
        <span>Quote+</span>
      </button>
      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.code ? 'toolbar-btn-active' : ''"
        title="Chữ kiểu mã / dễ copy 1 chạm (Ctrl+E)"
        @mousedown.prevent
        @click="toggleInlineElement('code', 'MÃ-GIẢM-GIÁ')"
      >
        <Code class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="toolbar-btn"
        :class="activeFormats.pre ? 'toolbar-btn-active' : ''"
        title="Khối mã (Pre)"
        @mousedown.prevent
        @click="togglePreBlock"
      >
        <FileCode2 class="h-4 w-4" />
      </button>
      </template>
      </template>
      <button
        v-if="!zalo"
        type="button"
        class="toolbar-btn"
        :class="activeFormats.link ? 'toolbar-btn-active' : ''"
        title="Chèn liên kết (Ctrl+K)"
        @mousedown.prevent
        @click="openLinkPrompt"
      >
        <Link2 class="h-4 w-4" />
      </button>
      <button
        v-if="!rawHtmlMode && !plainText"
        type="button"
        class="toolbar-btn"
        title="Xoá định dạng vùng đang chọn"
        @mousedown.prevent
        @click="clearFormatting"
      >
        <RemoveFormatting class="h-4 w-4" />
      </button>

      <div class="mx-1 h-5 w-px bg-slate-800" />

      <!-- Quick variables -->
      <button
        v-if="!plainText && !noTokens"
        type="button"
        class="rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-sky-300 transition hover:border-sky-500/40 hover:bg-sky-500/10"
        title="Tự điền tên nhóm khi gửi"
        @mousedown.prevent
        @click="insertToken('{group_name}')"
      >
        + {group_name}
      </button>
      <button
        v-if="!noTokens"
        type="button"
        class="rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-sky-300 transition hover:border-sky-500/40 hover:bg-sky-500/10"
        title="Tự điền ngày hiện tại"
        @mousedown.prevent
        @click="insertToken('{date}')"
      >
        + {date}
      </button>

      <div class="ml-auto flex items-center gap-1.5">
        <button
          v-if="!plainText && !zalo"
          type="button"
          class="flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition"
          :class="
            rawHtmlMode
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
          "
          :title="rawHtmlMode ? 'Quay lại chế độ soạn trực quan (WYSIWYG)' : 'Xem / sửa mã HTML thô'"
          @click="rawHtmlMode = !rawHtmlMode"
        >
          <Code2 class="h-3.5 w-3.5" />
          <span>HTML</span>
        </button>

        <button
          v-if="!textOnly && !bar"
          type="button"
          class="flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25 disabled:opacity-50"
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
      class="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-950/75 px-3 py-2 text-xs"
    >
      <input
        v-model="linkText"
        type="text"
        placeholder="Chữ hiển thị (VD: Đặt hàng ngay)"
        class="w-48 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-sky-500"
        @keydown.enter.prevent="confirmInsertLink"
      />
      <input
        ref="linkUrlInputRef"
        v-model="linkUrl"
        type="url"
        placeholder="https://..."
        class="min-w-52 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-sky-500"
        @keydown.enter.prevent="confirmInsertLink"
        @keydown.esc="showLinkInput = false"
      />
      <button
        type="button"
        class="rounded-xl bg-sky-500 px-3 py-1.5 font-semibold text-white hover:bg-sky-400"
        @click="confirmInsertLink"
      >
        Chèn link
      </button>
      <button
        type="button"
        class="rounded-xl px-2 py-1.5 text-slate-400 hover:text-white"
        @click="showLinkInput = false"
      >
        Huỷ
      </button>
    </div>

    <!-- Mode 1 (Default): Rich WYSIWYG Telegram Editor -->
    <div v-if="!rawHtmlMode" :class="[bar ? 'flex gap-0.5' : '', tall ? 'flex-wrap items-center' : 'items-end']">
      <button
        v-if="bar && !textOnly"
        type="button"
        class="icon-btn my-1"
        title="Thêm ảnh, video, tệp"
        aria-label="Thêm ảnh, video, tệp"
        :disabled="uploading || attachments.length >= 10"
        @click="fileInputRef?.click()"
      >
        <Loader2 v-if="uploading" class="h-5 w-5 animate-spin" />
        <Paperclip v-else class="h-5 w-5" />
      </button>
      <div
        class="relative"
        :class="
          tall
            ? 'order-first basis-full rounded-2xl bg-[#0e1621]'
            : bar
              ? 'min-w-0 flex-1 rounded-[22px] bg-[#0e1621]'
              : 'bg-slate-950/40'
        "
      >
      <div
        v-if="isEmpty && bar"
        class="pointer-events-none absolute inset-x-0 top-0 px-4 py-2.5 text-sm leading-relaxed text-slate-500 select-none"
        :class="tall ? '' : 'truncate'"
      >
        {{ placeholder || 'Soạn nội dung...' }}
      </div>
      <div
        v-else-if="isEmpty"
        class="pointer-events-none absolute inset-x-0 top-0 text-sm leading-relaxed text-slate-500 select-none"
        :class="compact ? 'p-3' : 'p-4'"
      >
        <p class="font-medium text-slate-400">
          {{ placeholder || 'Soạn nội dung bài viết tại đây...' }}
        </p>
        <p v-if="plainText" class="mt-1 text-xs text-slate-500">
          Dán ảnh <b class="text-slate-400">Ctrl+V</b> hoặc kéo thả ảnh/video vào khung.
        </p>
        <p v-else class="mt-1 text-xs text-slate-500">
          Bôi đen chữ rồi bấm thanh công cụ (hoặc <b class="text-slate-400">{{ zalo ? 'Ctrl+B / I / U' : 'Ctrl+B / I / U / K' }}</b>) để xem định dạng trực tiếp — dán ảnh <b class="text-slate-400">Ctrl+V</b> hoặc kéo thả ảnh/video vào khung.
        </p>
      </div>
      <div
        ref="editorRef"
        :data-spin="spin"
        contenteditable="true"
        spellcheck="false"
        class="tg-editor w-full overflow-y-auto text-sm text-slate-100 outline-none"
        :class="
          tall
            ? 'max-h-[46dvh] min-h-[180px] px-4 py-2.5'
            : bar
            ? 'max-h-[min(220px,32dvh)] min-h-[44px] px-4 py-2.5'
            : compact
            ? 'min-h-[115px] max-h-[260px] p-3'
            : 'min-h-[160px] max-h-[420px] p-3.5 lg:min-h-[220px] lg:max-h-[460px] lg:p-4'
        "
        @input="syncFromEditor"
        @keyup="updateActiveFormats"
        @mouseup="updateActiveFormats"
        @keydown="handleEditorKeydown"
        @paste="handlePaste"
      />
      </div>
      <button
        v-if="bar"
        type="button"
        class="icon-btn my-1 text-[15px] font-bold"
        :class="toolsOpen ? 'is-on' : ''"
        title="Chữ đậm, nghiêng, chèn link..."
        aria-label="Định dạng chữ"
        :aria-pressed="toolsOpen"
        @mousedown.prevent
        @click="toolsOpen = !toolsOpen"
      >
        Aa
      </button>
      <slot />
    </div>

    <!-- Mode 2 (Optional): Raw Telegram HTML Textarea -->
    <textarea
      v-else
      ref="rawTextareaRef"
      :data-spin="spin"
      data-spin-html
      :value="modelValue"
      rows="10"
      placeholder="Nhập mã HTML chuẩn Telegram..."
      class="w-full resize-y bg-slate-950/60 p-4 font-mono text-xs leading-relaxed text-sky-100 placeholder-slate-500 outline-none"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
      @keydown="handleEditorKeydown"
      @paste="handlePaste"
    />

    <!-- Attachments Strip -->
    <div
      v-if="attachments.length > 0"
      :class="bar ? '-order-1 pb-2' : 'border-t border-slate-800 bg-slate-950/60 px-3.5 py-3'"
    >
      <div v-if="!bar" class="mb-2 flex items-center justify-between text-xs text-slate-400">
        <span>
          Đính kèm <b class="text-slate-200">{{ attachments.length }}/10</b> tệp
          <span class="text-slate-500">(tự gom thành Album khi có từ 2 ảnh/video)</span>
        </span>
        <button
          type="button"
          class="text-rose-400 hover:text-rose-300"
          @click="emit('update:attachments', [])"
        >
          Xoá tất cả
        </button>
      </div>
      <div :class="bar ? 'flex gap-2 overflow-x-auto' : 'grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5'">
        <div
          v-for="(att, idx) in attachments"
          :key="att.id"
          class="group relative overflow-hidden rounded-xl border border-slate-800 bg-slate-900"
          :class="bar ? 'w-32 shrink-0' : ''"
        >
          <div class="flex h-22 items-center justify-center overflow-hidden bg-slate-950">
            <img
              v-if="att.kind === 'photo'"
              :src="getPreviewUrl(att)"
              :alt="att.originalName"
              class="h-full w-full object-cover"
              :class="att.spoiler ? 'blur-md scale-110' : ''"
            />
            <Film v-else-if="att.kind === 'video'" class="h-7 w-7 text-sky-400" />
            <FileText v-else class="h-7 w-7 text-slate-400" />
          </div>
          <div class="px-2 py-1">
            <p class="truncate text-[10px] font-medium text-slate-200">{{ att.originalName }}</p>
            <p class="text-[10px] text-slate-500">{{ formatFileSize(att.size) }}</p>
          </div>
          <div class="absolute top-1.5 right-1.5 flex gap-1">
            <button
              v-if="att.kind === 'photo'"
              type="button"
              class="rounded-md bg-slate-900/85 p-1 text-sky-300 backdrop-blur transition hover:bg-sky-500 hover:text-white"
              title="Chỉnh sửa / thay thế ảnh này"
              @click="openPhotoEditor(idx)"
            >
              <SlidersHorizontal class="h-3 w-3" />
            </button>
            <button
              v-if="!zalo && (att.kind === 'photo' || att.kind === 'video')"
              type="button"
              class="rounded-md px-1.5 py-0.5 text-[10px] font-medium backdrop-blur"
              :class="
                att.spoiler
                  ? 'bg-sky-500 text-white'
                  : 'bg-slate-900/80 text-slate-300 hover:bg-slate-800'
              "
              title="Làm mờ spoiler trên Telegram"
              @click="toggleSpoilerAttachment(idx)"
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

    <!-- Integrated Options & Character Counter Footer -->
    <div
      v-if="!bar || toolsOpen || plainLength > charLimit * 0.85"
      class="flex flex-wrap items-center justify-between gap-2 text-[11px]"
      :class="bar ? 'px-1 pt-2' : 'border-t border-slate-800 bg-slate-900/90 px-3.5 py-2'"
    >
      <div v-if="!compact && !zalo" class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-medium transition"
          :class="
            linkPreview
              ? 'border-sky-500/40 bg-sky-500/12 text-sky-300'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
          "
          title="Hiển thị thẻ xem trước liên kết (Link Preview)"
          @click="emit('update:linkPreview', !linkPreview)"
        >
          <Globe class="h-3 w-3" />
          <span>Link Preview</span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-medium transition"
          :class="
            silent
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
          "
          title="Gửi im lặng không phát tiếng chuông thông báo"
          @click="emit('update:silent', !silent)"
        >
          <BellOff class="h-3 w-3" />
          <span>Gửi im lặng</span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-medium transition"
          :class="
            invertMedia
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
          "
          title="Đảo vị trí ảnh/media xuống phía dưới nội dung chữ (Invert Media)"
          @click="emit('update:invertMedia', !invertMedia)"
        >
          <ArrowDownUp class="h-3 w-3" />
          <span>Ảnh dưới chữ</span>
        </button>
      </div>
      <span v-else class="text-[11px] text-slate-500">
        {{ plainText || zalo ? 'Tối đa 10 tệp, mỗi tệp dưới 25 MB' : 'Hỗ trợ định dạng chuẩn Telegram & tối đa 10 ảnh/video' }}
      </span>

      <span
        class="font-mono text-xs font-semibold"
        :class="
          isOverLimit
            ? 'text-rose-400'
            : plainLength > charLimit * 0.85
              ? 'text-amber-400'
              : 'text-slate-400'
        "
      >
        {{ plainLength }} / {{ charLimit }}
        <span class="text-[10px] font-normal text-slate-500">
          {{ attachments.length > 0 && !zalo ? 'ký tự caption' : 'ký tự' }}
        </span>
      </span>
    </div>

    <input
      ref="fileInputRef"
      type="file"
      multiple
      accept="image/*,video/*,.pdf,.doc,.docx,.xlsx,.zip"
      class="hidden"
      @change="handleFileSelect"
    />
    <ImageEditModal
      :open="editingPhotoIdx !== null"
      :image-url="editingPhotoUrl"
      :file-name="editingPhotoName"
      @close="editingPhotoIdx = null"
      @save="handleEditedPhotoSave"
    />
  </div>
</template>

<style scoped>
@reference "tailwindcss";

.toolbar-btn {
  @apply flex items-center gap-1 rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white;
}

.toolbar-btn-active {
  @apply bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40;
}
</style>

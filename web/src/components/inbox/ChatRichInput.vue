<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Bold,
  Code,
  EyeOff,
  Italic,
  Link2,
  Quote,
  RemoveFormatting,
  Strikethrough,
  Underline,
  X,
} from 'lucide-vue-next';
import {
  customEmojiEditorHtml,
  sanitizePastedHtmlToTelegramHtml,
  serializeEditorDomToTelegramHtml,
  telegramHtmlToEditorHtml,
} from '@/utils/telegramFormat';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    placeholder?: string;
    mentionOpen?: boolean;
    formatBarOpen?: boolean;
  }>(),
  {
    placeholder: 'Nhắn tin...',
    mentionOpen: false,
    formatBarOpen: false,
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
  (e: 'update:formatBarOpen', v: boolean): void;
  (e: 'submit'): void;
  (e: 'escape'): void;
  (e: 'paste-files', files: File[]): void;
  (e: 'mention-change', payload: { open: boolean; query: string }): void;
  (e: 'mention-nav', action: 'up' | 'down' | 'select' | 'close'): void;
}>();

const editorRef = ref<HTMLDivElement | null>(null);
const linkUrlInputRef = ref<HTMLInputElement | null>(null);

const hasSelection = ref(false);
const localIsEmpty = ref(true);
const showLinkInput = ref(false);
const linkUrl = ref('https://');
const linkText = ref('');

let lastSyncedHtml = '';
let savedRange: Range | null = null;
let mentionNodeRef: Text | null = null;
let mentionAtOffset = -1;
let mentionEndOffset = -1;

const activeFormats = ref({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  spoiler: false,
  quote: false,
  code: false,
  link: false,
});

const isEmpty = computed(() => localIsEmpty.value);
const showToolkit = computed(
  () => hasSelection.value || props.formatBarOpen || showLinkInput.value
);

function computeDomIsEmpty(el: HTMLElement): boolean {
  const txt = (el.textContent || '').replace(/\u200B/g, '');
  return txt.length === 0;
}

function loadHtmlIntoEditor(telegramHtml: string) {
  const el = editorRef.value;
  if (!el) return;
  if (!telegramHtml) {
    el.innerHTML = '';
    lastSyncedHtml = '';
    localIsEmpty.value = true;
    hasSelection.value = false;
    return;
  }
  el.innerHTML = telegramHtmlToEditorHtml(telegramHtml);
  lastSyncedHtml = telegramHtml;
  localIsEmpty.value = computeDomIsEmpty(el);
  updateSelectionState();
}

function syncFromEditor() {
  const el = editorRef.value;
  if (!el) return;
  localIsEmpty.value = computeDomIsEmpty(el);
  const serialized = localIsEmpty.value ? '' : serializeEditorDomToTelegramHtml(el);
  lastSyncedHtml = serialized;
  if (serialized !== props.modelValue) {
    emit('update:modelValue', serialized);
  }
  if (hasSelection.value || props.formatBarOpen || showLinkInput.value) {
    updateSelectionState();
  }
  detectMentionAtCaret();
}

function clearAndFocus() {
  const el = editorRef.value;
  if (el) {
    el.innerHTML = '';
    el.focus();
  }
  lastSyncedHtml = '';
  localIsEmpty.value = true;
  hasSelection.value = false;
  showLinkInput.value = false;
  mentionNodeRef = null;
  mentionAtOffset = -1;
  mentionEndOffset = -1;
  emit('mention-change', { open: false, query: '' });
  if (props.modelValue !== '') {
    emit('update:modelValue', '');
  }
}

watch(
  () => props.modelValue,
  (val) => {
    if ((val || '') !== lastSyncedHtml) {
      loadHtmlIntoEditor(val || '');
    }
  }
);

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

function updateSelectionState() {
  if (!isSelectionInsideEditor()) {
    if (hasSelection.value) hasSelection.value = false;
    return;
  }

  const sel = window.getSelection();
  const nextHasSel = Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
  hasSelection.value = nextHasSel;

  // Skip expensive queryCommandState & DOM walks while typing normally with toolbar closed
  if (!nextHasSel && !props.formatBarOpen && !showLinkInput.value) {
    return;
  }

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
        (el) => el.dataset.tgSpoiler === 'true' || el.tagName.toLowerCase() === 'tg-spoiler'
      )
    ),
    quote: Boolean(findAncestor((el) => el.tagName.toLowerCase() === 'blockquote')),
    code: Boolean(findAncestor((el) => el.tagName.toLowerCase() === 'code')),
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

function placeCaretInside(el: HTMLElement, selectAll = false) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  if (!selectAll) range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function applyStandardFormat(cmd: 'bold' | 'italic' | 'underline' | 'strikeThrough') {
  const range = getEditorRange();
  if (!range) return;
  try {
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand(cmd, false);
  } catch {
    // Ignore unsupported execCommand edge cases
  }
  syncFromEditor();
}

function toggleInlineElement(kind: 'spoiler' | 'code', placeholder: string) {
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
    wrapper.appendChild(range.extractContents());
  }

  range.insertNode(wrapper);
  if (!wrapper.nextSibling) {
    wrapper.after(document.createTextNode('\u200B'));
  }
  placeCaretInside(wrapper, wasCollapsed);
  syncFromEditor();
}

function toggleBlockquote() {
  const existingQuote = findAncestor((el) => el.tagName.toLowerCase() === 'blockquote');
  if (existingQuote) {
    unwrapElement(existingQuote);
    syncFromEditor();
    return;
  }

  const range = getEditorRange();
  if (!range) return;

  const bq = document.createElement('blockquote');
  bq.className = 'editor-quote';

  const wasCollapsed = range.collapsed;
  if (wasCollapsed) {
    bq.textContent = 'Trích dẫn';
  } else {
    bq.appendChild(range.extractContents());
  }

  range.insertNode(bq);
  if (!bq.nextSibling && editorRef.value) {
    const line = document.createElement('div');
    line.appendChild(document.createElement('br'));
    editorRef.value.appendChild(line);
  }
  placeCaretInside(bq, wasCollapsed);
  syncFromEditor();
}

function clearFormatting() {
  const range = getEditorRange();
  if (!range) return;

  const custom = findAncestor((el) => {
    const tag = el.tagName.toLowerCase();
    return el.dataset.tgSpoiler === 'true' || ['code', 'pre', 'blockquote', 'a'].includes(tag);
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

function openLinkPrompt() {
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
  void nextTick(() => linkUrlInputRef.value?.focus());
}

function confirmInsertLink() {
  const url = linkUrl.value.trim();
  if (!url) return;
  const text = linkText.value.trim() || url;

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

function detectMentionAtCaret() {
  const el = editorRef.value;
  const sel = window.getSelection();
  if (!el || !sel || sel.rangeCount === 0 || !sel.isCollapsed || !isSelectionInsideEditor()) {
    mentionNodeRef = null;
    mentionAtOffset = -1;
    mentionEndOffset = -1;
    emit('mention-change', { open: false, query: '' });
    return;
  }

  const range = sel.getRangeAt(0);
  if (range.endContainer.nodeType !== Node.TEXT_NODE) {
    mentionNodeRef = null;
    mentionAtOffset = -1;
    mentionEndOffset = -1;
    emit('mention-change', { open: false, query: '' });
    return;
  }

  const textNode = range.endContainer as Text;
  const before = (textNode.textContent || '').slice(0, range.endOffset);
  const match = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) {
    mentionNodeRef = null;
    mentionAtOffset = -1;
    mentionEndOffset = -1;
    emit('mention-change', { open: false, query: '' });
    return;
  }

  mentionNodeRef = textNode;
  mentionAtOffset = before.lastIndexOf('@');
  mentionEndOffset = range.endOffset;
  emit('mention-change', { open: true, query: match[1] || '' });
}

/** Trên điện thoại không đặt con trỏ vào ô nhập, kẻo bàn phím bật lên che mất bảng icon */
function insertNodeAtCaret(node: Node) {
  const el = editorRef.value;
  if (!el) return;
  const sel = window.getSelection();
  const inside = Boolean(sel?.rangeCount && el.contains(sel.anchorNode) && el.contains(sel.focusNode));
  if (!inside && window.matchMedia('(pointer: coarse)').matches) {
    el.append(node);
    syncFromEditor();
    return;
  }
  const range = getEditorRange();
  if (!range) return;
  range.deleteContents();
  // Mảnh nhiều nút sẽ rỗng sau khi chèn, nên nhớ trước nút cuối để đặt con trỏ
  const last = node instanceof DocumentFragment ? node.lastChild : node;
  if (!last) return;
  range.insertNode(node);
  const nextRange = document.createRange();
  nextRange.setStartAfter(last);
  nextRange.collapse(true);
  sel?.removeAllRanges();
  sel?.addRange(nextRange);
  syncFromEditor();
}

function insertEmoji(emoji: string) {
  insertNodeAtCaret(document.createTextNode(emoji));
}

function insertCustomEmoji(id: string, alt: string) {
  const holder = document.createElement('template');
  // Ký tự rỗng phía sau để con trỏ có chỗ đứng sau icon
  holder.innerHTML = `${customEmojiEditorHtml(id, alt)}\u200B`;
  const [icon, caret] = Array.from(holder.content.childNodes);
  const both = document.createDocumentFragment();
  both.append(icon, caret);
  insertNodeAtCaret(both);
  const sel = window.getSelection();
  if (sel && editorRef.value?.contains(sel.anchorNode) && caret.isConnected) {
    sel.collapse(caret, 1);
  }
}

function insertMention(member: { id: string; name: string; username?: string | null }) {
  const el = editorRef.value;
  if (!el) return;
  el.focus();

  const sel = window.getSelection();
  let range: Range | null = null;

  if (
    mentionNodeRef &&
    el.contains(mentionNodeRef) &&
    mentionAtOffset >= 0 &&
    mentionEndOffset >= mentionAtOffset
  ) {
    range = document.createRange();
    range.setStart(mentionNodeRef, mentionAtOffset);
    range.setEnd(mentionNodeRef, Math.min(mentionEndOffset, (mentionNodeRef.textContent || '').length));
    range.deleteContents();
  } else {
    range = getEditorRange();
    if (range) {
      const plain = el.textContent || '';
      if (plain && !plain.endsWith(' ') && !plain.endsWith('\n')) {
        const sp = document.createTextNode(' ');
        range.insertNode(sp);
        range.setStartAfter(sp);
        range.collapse(true);
      }
    }
  }

  mentionNodeRef = null;
  mentionAtOffset = -1;
  mentionEndOffset = -1;

  if (!range) return;

  if (member.username) {
    const clean = member.username.replace(/^@/, '');
    const tNode = document.createTextNode(`@${clean} `);
    range.insertNode(tNode);
    range.setStartAfter(tNode);
    range.collapse(true);
  } else {
    const anchor = document.createElement('a');
    anchor.href = `tg://user?id=${member.id}`;
    anchor.className = 'editor-link';
    anchor.textContent = member.name;
    range.insertNode(anchor);
    const space = document.createTextNode(' ');
    anchor.after(space);
    range.setStartAfter(space);
    range.collapse(true);
  }

  sel?.removeAllRanges();
  sel?.addRange(range);
  syncFromEditor();
}

function triggerManualMention() {
  const el = editorRef.value;
  if (!el) return;
  const range = getEditorRange();
  if (!range) return;
  const plain = el.textContent || '';
  const sep = plain && !plain.endsWith(' ') && !plain.endsWith('\n') ? ' ' : '';
  const node = document.createTextNode(`${sep}@`);
  range.deleteContents();
  range.insertNode(node);
  const nextRange = document.createRange();
  nextRange.setStartAfter(node);
  nextRange.collapse(true);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(nextRange);
  syncFromEditor();
}

function focus() {
  const el = editorRef.value;
  if (!el) return;
  el.focus();
  const sel = window.getSelection();
  if (sel) {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

function handleKeydown(ev: KeyboardEvent) {
  // Mention autocomplete navigation
  if (props.mentionOpen) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      emit('mention-nav', 'down');
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      emit('mention-nav', 'up');
      return;
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      emit('mention-nav', 'select');
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      emit('mention-nav', 'close');
      return;
    }
  }

  // Telegram formatting shortcuts (Ctrl / Cmd)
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
      toggleInlineElement('code', 'code');
      return;
    }
  }

  if (ev.key === 'Escape') {
    if (showLinkInput.value) {
      ev.preventDefault();
      showLinkInput.value = false;
      return;
    }
    emit('escape');
    return;
  }

  // On Desktop (>= lg): Enter sends, Shift+Enter inserts newline. On Mobile: Enter inserts newline cleanly.
  if (ev.key === 'Enter' && !ev.shiftKey) {
    const isDesktop = typeof window === 'undefined' || window.innerWidth >= 1024;
    if (isDesktop) {
      ev.preventDefault();
      emit('submit');
    }
  }
}

function handlePaste(ev: ClipboardEvent) {
  const items = Array.from(ev.clipboardData?.items || []);
  const files = items
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter((f): f is File => Boolean(f));
  if (files.length > 0) {
    ev.preventDefault();
    emit('paste-files', files);
    return;
  }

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

onMounted(() => {
  loadHtmlIntoEditor(props.modelValue || '');
  document.addEventListener('selectionchange', updateSelectionState);
});

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', updateSelectionState);
});

defineExpose({
  focus,
  clearAndFocus,
  insertEmoji,
  insertCustomEmoji,
  insertMention,
  triggerManualMention,
});
</script>

<template>
  <div class="min-w-0 flex-1">
    <!-- Floating Telegram Formatting Toolkit Bar (auto-appears when selecting text OR toggling Aa) -->
    <Transition name="toolkit-pop">
      <div
        v-if="showToolkit"
        class="absolute right-0 bottom-full left-0 z-30 mb-2 flex justify-start"
      >
        <div class="w-max max-w-full rounded-2xl border border-slate-700/90 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur-md">
          <!-- Format Buttons Strip -->
          <div class="no-scrollbar flex items-center gap-0.5 overflow-x-auto">
            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.bold ? 'fmt-btn-active' : ''"
              title="In đậm (Ctrl+B)"
              @mousedown.prevent
              @click="applyStandardFormat('bold')"
            >
              <Bold class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.italic ? 'fmt-btn-active' : ''"
              title="In nghiêng (Ctrl+I)"
              @mousedown.prevent
              @click="applyStandardFormat('italic')"
            >
              <Italic class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.underline ? 'fmt-btn-active' : ''"
              title="Gạch chân (Ctrl+U)"
              @mousedown.prevent
              @click="applyStandardFormat('underline')"
            >
              <Underline class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.strike ? 'fmt-btn-active' : ''"
              title="Gạch ngang (Ctrl+Shift+X)"
              @mousedown.prevent
              @click="applyStandardFormat('strikeThrough')"
            >
              <Strikethrough class="h-3.5 w-3.5" />
            </button>

            <div class="mx-0.5 h-4 w-px shrink-0 bg-slate-700/80" />

            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.spoiler ? 'fmt-btn-active' : ''"
              title="Spoiler — Ẩn chữ (Ctrl+Shift+P)"
              @mousedown.prevent
              @click="toggleInlineElement('spoiler', 'nội dung ẩn')"
            >
              <EyeOff class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.code ? 'fmt-btn-active' : ''"
              title="Chữ kiểu mã dễ copy (Ctrl+E)"
              @mousedown.prevent
              @click="toggleInlineElement('code', 'code')"
            >
              <Code class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.quote ? 'fmt-btn-active' : ''"
              title="Trích dẫn (Quote)"
              @mousedown.prevent
              @click="toggleBlockquote"
            >
              <Quote class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="fmt-btn"
              :class="activeFormats.link || showLinkInput ? 'fmt-btn-active' : ''"
              title="Gắn liên kết (Ctrl+K)"
              @mousedown.prevent
              @click="openLinkPrompt"
            >
              <Link2 class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="fmt-btn"
              title="Xoá định dạng vùng đang chọn"
              @mousedown.prevent
              @click="clearFormatting"
            >
              <RemoveFormatting class="h-3.5 w-3.5" />
            </button>

            <button
              v-if="formatBarOpen && !hasSelection && !showLinkInput"
              type="button"
              class="ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-800 hover:text-white"
              title="Ẩn thanh định dạng"
              @mousedown.prevent
              @click="emit('update:formatBarOpen', false)"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>

          <!-- Inline Link URL Input -->
          <div
            v-if="showLinkInput"
            class="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-slate-800 pt-1.5 text-xs"
          >
            <input
              v-model="linkText"
              type="text"
              placeholder="Chữ hiển thị"
              class="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100 outline-none focus:border-sky-500 sm:w-32"
              @keydown.enter.prevent="confirmInsertLink"
            />
            <input
              ref="linkUrlInputRef"
              v-model="linkUrl"
              type="url"
              placeholder="https://..."
              class="min-w-36 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100 outline-none focus:border-sky-500"
              @keydown.enter.prevent="confirmInsertLink"
              @keydown.esc="showLinkInput = false"
            />
            <button
              type="button"
              class="rounded-lg bg-sky-500 px-2.5 py-1 font-semibold text-white hover:bg-sky-400"
              @click="confirmInsertLink"
            >
              Chèn
            </button>
            <button
              type="button"
              class="rounded-lg p-1 text-slate-400 hover:text-white"
              @click="showLinkInput = false"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Relative wrapper only for placeholder + contenteditable -->
    <div class="relative w-full">
      <!-- Placeholder -->
      <span
        v-if="isEmpty"
        class="pointer-events-none absolute top-2 right-1.5 left-1.5 truncate text-sm leading-5 text-slate-500 select-none"
      >
        {{ placeholder }}
      </span>

      <!-- WYSIWYG Contenteditable Input (auto-grows smoothly up to 140px) -->
      <div
        ref="editorRef"
        data-spin="one"
        contenteditable="true"
        role="textbox"
        aria-multiline="true"
        spellcheck="false"
        class="tg-editor max-h-[140px] min-h-[36px] w-full overflow-y-auto bg-transparent px-1.5 py-2 text-sm leading-5 text-slate-100 outline-none"
        @input="syncFromEditor"
        @keyup="updateSelectionState(); detectMentionAtCaret()"
        @mouseup="updateSelectionState(); detectMentionAtCaret()"
        @touchend="updateSelectionState()"
        @keydown="handleKeydown"
        @paste="handlePaste"
      />
    </div>
  </div>
</template>

<style scoped>
@reference "tailwindcss";

.fmt-btn {
  @apply flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-300 transition hover:bg-slate-800 hover:text-white active:scale-95;
}

.fmt-btn-active {
  @apply bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40;
}

.toolkit-pop-enter-active,
.toolkit-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}
.toolkit-pop-enter-from,
.toolkit-pop-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.98);
}
</style>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Plus,
  RefreshCw,
  Reply,
  Send,
  Smile,
  Trash2,
  Undo2,
  X,
  Zap,
} from 'lucide-vue-next';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import ChatAutoBar from '@/components/common/ChatAutoBar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookConversationMenu from '@/components/facebook/FacebookConversationMenu.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { QuickReplyDoc } from '@/types';
import { useArrivals, useChatScroll } from '@/utils/chatMotion';
import { COMPOSER_EMOJIS, MORE_REACTIONS, QUICK_REACTIONS } from '@/utils/composerEmojis';
import { facebookInboxUrl, facebookPagePicture, type FacebookMessage } from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import { clampToScreen } from '@/utils/menuPosition';
import { extractPlainText } from '@/utils/telegramFormat';
import { formatDateTimeVN } from '@/utils/time';

const MAX_TEXT = 2000;
const DAY_MS = 24 * 60 * 60_000;

const fb = useFacebookStore();
const authStore = useAuthStore();
const inboxStore = useInboxStore();
const toast = useToastStore();
const confirm = useConfirmStore();
const inputRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const emojiOpen = ref(false);
const quickOpen = ref(false);
const menu = ref<{ message: FacebookMessage; x: number; y: number; sheet: boolean } | null>(null);
const menuPanel = ref<HTMLElement | null>(null);
const moreReactions = ref(false);
const convMenu = ref<InstanceType<typeof FacebookConversationMenu> | null>(null);
const lightboxUrl = ref('');

const draft = computed({
  get: () => (fb.activeId ? fb.drafts[fb.activeId] || '' : ''),
  set: (v: string) => {
    if (fb.activeId) fb.drafts = { ...fb.drafts, [fb.activeId]: v };
  },
});
const draftLength = computed(() => draft.value.trim().length);
const canSend = computed(
  () =>
    !fb.uploading &&
    (draftLength.value > 0 || fb.activeStaged.length > 0) &&
    draftLength.value <= MAX_TEXT
);

const previewOf = (m?: FacebookMessage | null): string =>
  m?.text || (m?.attachments.length ? '[Ảnh hoặc tệp]' : '');

// Mẫu trả lời nhanh dùng chung với Telegram, chỉ lấy mẫu áp dụng cho mọi nick
const quickReplies = computed(() => {
  const all = inboxStore.quickReplies.filter((q) => q.accountId === 'all');
  const text = draft.value.trimStart();
  if (text.startsWith('/')) {
    const needle = text.slice(1).trim().toLowerCase();
    return all.filter(
      (q) => q.shortcut.toLowerCase().includes(needle) || q.title.toLowerCase().includes(needle)
    );
  }
  return quickOpen.value ? all : [];
});
const hasQuickReplies = computed(() => inboxStore.quickReplies.some((q) => q.accountId === 'all'));

const entries = computed(() => {
  const byId = new Map(fb.messages.map((m) => [m.id, m]));
  return fb.messages.map((m, i) => {
    // Ảnh vừa gửi thì giữ bản có sẵn, khỏi tải lại từ Facebook
    const own = fb.tempOf(m.id)?.attachments;
    const attachments = own?.length ? own : m.attachments;
    const visuals = attachments.filter((a) => a.kind !== 'file');
    return {
      ...m,
      key: fb.viewKey(m.id),
      // Nhắn liền nhau thì chỉ tin cuối có ảnh đại diện
      showAvatar: fb.messages[i + 1]?.fromCustomer !== m.fromCustomer,
      attachments,
      source: m,
      quoted: m.replyToId ? previewOf(byId.get(m.replyToId)) || 'Tin nhắn cũ' : '',
      reactions: [
        { emoji: m.customerReaction || '', mine: false },
        { emoji: m.pageReaction || '', mine: true },
      ].filter((x) => x.emoji),
      visuals,
      files: attachments.filter((a) => a.kind === 'file'),
      html: m.text ? renderFacebookText(m.text) : '',
      // Ảnh không kèm chữ: giờ gửi nằm đè lên ảnh như Telegram
      floatingTime:
        visuals.length > 0 &&
        !m.text &&
        !m.replyToId &&
        !m.pageReaction &&
        !m.customerReaction &&
        visuals.length === attachments.length,
    };
  });
});

const pastWindow = computed(() => {
  if (fb.messages.length === 0) return false;
  const last = [...fb.messages].reverse().find((m) => m.fromCustomer);
  return !last || Date.now() - last.createdAt > DAY_MS;
});

const { scroller, content, awayFromBottom, onScroll, scrollToBottom } = useChatScroll({
  chat: () => fb.activeId || '',
  last: () => entries.value.at(-1)?.key,
  mine: () => entries.value.at(-1)?.pending || false,
});
const justArrived = useArrivals(
  () => fb.activeId || '',
  () => entries.value.map((m) => m.key)
);
watch(() => fb.activeId, closePopups);

function fitInput(): void {
  const el = inputRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}
watch([draft, inputRef], () => void nextTick(fitInput));

function closePopups(): void {
  emojiOpen.value = false;
  quickOpen.value = false;
  menu.value = null;
}

function submit(): void {
  if (!canSend.value) return;
  closePopups();
  fb.send(draft.value);
}

function onKeydown(e: KeyboardEvent): void {
  // isComposing: đang gõ dở dấu tiếng Việt thì Enter không gửi
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  if (window.matchMedia('(pointer: coarse)').matches) return;
  e.preventDefault();
  // Đang gõ /tên-mẫu thì Enter là chọn mẫu, không gửi nhầm chữ đó cho khách
  if (draft.value.trimStart().startsWith('/') && quickReplies.value[0]) {
    useQuickReply(quickReplies.value[0]);
    return;
  }
  submit();
}

function insertEmoji(emoji: string): void {
  const el = inputRef.value;
  const start = el?.selectionStart ?? draft.value.length;
  const end = el?.selectionEnd ?? start;
  draft.value = draft.value.slice(0, start) + emoji + draft.value.slice(end);
  void nextTick(() => {
    el?.focus();
    el?.setSelectionRange(start + emoji.length, start + emoji.length);
  });
}

function pickFiles(e: Event): void {
  const el = e.target as HTMLInputElement;
  void fb.stageFiles(Array.from(el.files || []));
  el.value = '';
}

function onPaste(e: ClipboardEvent): void {
  const files = Array.from(e.clipboardData?.files || []);
  if (files.length === 0) return;
  e.preventDefault();
  void fb.stageFiles(files);
}

function onDropFiles(e: DragEvent): void {
  void fb.stageFiles(Array.from(e.dataTransfer?.files || []));
}

function useQuickReply(q: QuickReplyDoc): void {
  draft.value = extractPlainText(q.content);
  if (q.attachments?.length) fb.stageUploaded(q.attachments);
  quickOpen.value = false;
  void nextTick(() => inputRef.value?.focus());
}

const MENU_WIDTH = 304;
const ATTACHMENT_LABEL = { image: 'ảnh', video: 'video', file: 'tệp' };

async function fitMenu(): Promise<void> {
  await nextTick();
  const m = menu.value;
  if (m && !m.sheet && menuPanel.value) {
    menu.value = { ...m, ...clampToScreen(menuPanel.value, m.x, m.y) };
  }
}

function openConvMenu(e: MouseEvent): void {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  if (fb.activeConversation) convMenu.value?.open(fb.activeConversation, r.left, r.bottom + 6);
}

function openMenu(e: MouseEvent, message: FacebookMessage): void {
  if (message.pending) return;
  e.preventDefault();
  closePopups();
  menu.value = {
    message,
    x: e.clientX,
    y: e.clientY,
    sheet: !window.matchMedia('(min-width: 1024px)').matches,
  };
  moreReactions.value = false;
  void fitMenu();
}

function menuReact(emoji: string): void {
  if (menu.value) void fb.react(menu.value.message, emoji);
  menu.value = null;
}

function menuReply(): void {
  fb.replyingTo = menu.value?.message || null;
  menu.value = null;
  void nextTick(() => inputRef.value?.focus());
}

async function menuHide(): Promise<void> {
  const message = menu.value?.message;
  menu.value = null;
  if (!message) return;
  const ok = await confirm.ask({
    title: 'Xóa tin này khỏi SUPER SONAI?',
    message: 'Chỉ mất trên SUPER SONAI, không lấy lại được. Trên Facebook tin vẫn còn, khách vẫn thấy.',
    confirmText: 'Xóa',
    variant: 'danger',
  });
  if (ok) await fb.hideMessage(message);
}

async function menuCopy(): Promise<void> {
  const text = window.getSelection()?.toString() || menu.value?.message.text || '';
  menu.value = null;
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Đã sao chép');
  } catch {
    toast.error('Không sao chép được');
  }
}

function onEscape(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  if (lightboxUrl.value) lightboxUrl.value = '';
  else if (menu.value || emojiOpen.value || quickOpen.value) closePopups();
  else fb.replyingTo = null;
}
onMounted(() => window.addEventListener('keydown', onEscape));
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape));
</script>

<template>
  <section
    v-if="fb.activeConversation"
    class="flex h-full min-h-0 w-full min-w-0 flex-col bg-slate-950"
  >
    <header
      class="flex shrink-0 items-center gap-2 border-b border-slate-800/80 bg-slate-900/80 px-3 py-2.5 lg:gap-3 lg:px-4"
    >
      <button
        type="button"
        class="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 lg:hidden"
        aria-label="Quay lại danh sách"
        @click="fb.select(null)"
      >
        <ArrowLeft class="h-5 w-5" />
      </button>
      <FacebookAvatar
        :src="fb.avatars[fb.activeConversation.customerId]"
        :name="fb.activeConversation.customerName"
      />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5 lg:gap-2">
          <h3 class="truncate text-sm font-bold text-white">
            {{ fb.activeConversation.customerName }}
          </h3>
          <span
            class="min-w-0 max-w-[50%] shrink-0 truncate rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-300"
          >
            {{ fb.activeConversation.pageName }}
          </span>
        </div>
        <p class="truncate text-[11px] text-slate-400">Tin nhắn Trang Facebook</p>
      </div>
      <button
        v-if="fb.needsReply(fb.activeConversation)"
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-emerald-300 transition hover:bg-emerald-500/15"
        title="Đánh dấu đã xem, khách không biết"
        aria-label="Đánh dấu đã xem"
        @click="fb.markRead(fb.activeConversation)"
      >
        <CheckCheck class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white"
        title='Báo "đã xem" cho khách'
        aria-label="Báo đã xem cho khách"
        @click="fb.markSeen()"
      >
        <Eye class="h-4 w-4" />
      </button>
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white"
        title="Làm mới tin nhắn"
        aria-label="Làm mới tin nhắn"
        @click="fb.loadMessages()"
      >
        <RefreshCw class="h-4 w-4" :class="fb.messagesLoading ? 'animate-spin text-sky-400' : ''" />
      </button>
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white"
        title="Tuỳ chọn khách này"
        aria-label="Tuỳ chọn khách này"
        @click="openConvMenu"
      >
        <MoreHorizontal class="h-4 w-4" />
      </button>
    </header>
    <ChatAutoBar
      platform="page"
      :account="fb.activeConversation.pageId"
      :chat="`${fb.activeConversation.id}:${fb.activeConversation.customerId}`"
      :name="fb.activeConversation.customerName"
      :nick="fb.activeConversation.pageName"
      :last-message="fb.messages.at(-1)?.id"
    />

    <div class="relative min-h-0 flex-1 overflow-hidden">
      <div
        ref="scroller"
        class="h-full overflow-x-hidden overflow-y-auto bg-[#0b121c] px-3 py-3 lg:px-5 lg:py-4"
        @scroll="onScroll"
        @click="closePopups"
        @dragover.prevent
        @drop.prevent="onDropFiles"
      >
        <div ref="content" class="space-y-2.5">
          <p v-if="fb.messagesError" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
            {{ fb.messagesError }}
          </p>
          <div
            v-else-if="fb.messagesLoading && fb.messages.length === 0"
            class="late-in flex items-center justify-center gap-2 py-12 text-xs text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin text-sky-400" />
            <span>Đang tải tin nhắn từ Facebook...</span>
          </div>
          <p v-if="fb.messages.length >= 20" class="py-1.5 text-center text-[10.5px] text-slate-500">
            Facebook chỉ cho xem 20 tin gần nhất
          </p>

          <div
            v-for="m in entries"
            :key="m.key"
            class="group flex items-end gap-1.5"
            :class="[
              m.fromCustomer ? 'origin-bottom-left justify-start' : 'origin-bottom-right justify-end',
              justArrived(m.key) ? 'msg-in' : '',
            ]"
          >
            <template v-if="m.fromCustomer">
              <FacebookAvatar
                v-if="m.showAvatar"
                :src="fb.avatars[fb.activeConversation.customerId]"
                :name="fb.activeConversation.customerName"
                size="sm"
              />
              <span v-else class="w-8 shrink-0" />
            </template>
            <button
              v-if="!m.fromCustomer && !m.pending"
              type="button"
              class="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
              title="Tuỳ chọn tin nhắn (hoặc chuột phải)"
              aria-label="Tuỳ chọn tin nhắn"
              @click.stop="openMenu($event, m.source)"
            >
              <MoreHorizontal class="h-4 w-4" />
            </button>
            <div
              class="min-w-0 overflow-hidden rounded-2xl text-sm shadow-md"
              @contextmenu="openMenu($event, m.source)"
              :class="[
                m.visuals.length
                  ? 'max-w-[285px] sm:max-w-[330px] lg:max-w-[360px]'
                  : 'max-w-[82%] px-3.5 py-2.5 lg:max-w-[72%]',
                m.fromCustomer
                  ? 'rounded-bl-[5px] bg-[#182533] text-slate-100'
                  : 'tg-out rounded-br-[5px] bg-sky-600/90 text-white',
                m.pending ? 'opacity-85' : '',
              ]"
            >
              <div v-if="m.quoted" :class="m.visuals.length ? 'px-3 pt-2 pb-1.5' : 'mb-1.5'">
                <div
                  class="line-clamp-2 rounded-lg border-l-2 px-2 py-1 text-[11px] break-words"
                  :class="
                    m.fromCustomer
                      ? 'border-sky-400 bg-sky-500/10 text-slate-300'
                      : 'border-white/70 bg-black/15 text-sky-100'
                  "
                >
                  ↩ {{ m.quoted }}
                </div>
              </div>
              <div v-if="m.visuals.length" class="relative">
                <div class="grid gap-0.5" :class="m.visuals.length > 1 ? 'grid-cols-2' : ''">
                  <template v-for="a in m.visuals" :key="a.url">
                    <button
                      v-if="a.kind === 'image'"
                      type="button"
                      class="block min-w-0"
                      title="Xem ảnh lớn"
                      @click="lightboxUrl = a.url"
                    >
                      <img
                        :src="a.url"
                        :alt="a.name || 'Ảnh'"
                        loading="lazy"
                        referrerpolicy="no-referrer"
                        class="min-h-28 w-full min-w-44 bg-black/20 object-cover"
                        :class="m.visuals.length > 1 ? 'aspect-square !min-w-0' : 'max-h-96'"
                      />
                    </button>
                    <video
                      v-else
                      :src="a.url"
                      controls
                      preload="metadata"
                      class="max-h-96 w-full bg-black"
                    />
                  </template>
                </div>
                <div
                  v-if="m.floatingTime"
                  class="pointer-events-none absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white"
                >
                  <span>{{ formatDateTimeVN(m.createdAt) }}</span>
                  <Check v-if="!m.fromCustomer" class="h-3 w-3 opacity-85" />
                </div>
              </div>

              <div v-if="!m.floatingTime" :class="m.visuals.length ? 'px-3 pt-2 pb-2' : ''">
                <a
                  v-for="a in m.files"
                  :key="a.url"
                  :href="a.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="mb-2 flex w-fit max-w-full items-center gap-2 rounded-xl bg-black/25 px-3 py-2 text-xs font-medium transition hover:bg-black/35"
                >
                  <Paperclip class="h-4 w-4 shrink-0 text-sky-300" />
                  <span class="min-w-0 break-all underline">{{ a.name }}</span>
                </a>
                <!-- renderFacebookText đã khử HTML của khách -->
                <div v-if="m.html" class="tg-html text-[13.5px]" v-html="m.html" />
                <p v-else-if="m.attachments.length === 0" class="text-[13.5px] italic opacity-75">
                  [Nội dung chỉ xem được trên Facebook]
                </p>
                <div v-if="m.reactions.length" class="mt-1.5 flex flex-wrap gap-1">
                  <component
                    :is="x.mine ? 'button' : 'span'"
                    v-for="x in m.reactions"
                    :key="`${x.mine}${x.emoji}`"
                    class="inline-flex items-center rounded-full bg-slate-950/60 px-2 py-0.5 ring-1"
                    :class="x.mine ? 'ring-sky-400/55 hover:bg-slate-800' : 'ring-slate-700/70'"
                    :title="x.mine ? 'Trang đã thả, bấm để bỏ' : 'Khách đã thả'"
                    @click="x.mine && fb.react(m.source, x.emoji)"
                  >
                    <AppleEmoji :emoji="x.emoji" :size="16" />
                  </component>
                </div>
                <div class="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-80">
                  <span>{{ formatDateTimeVN(m.createdAt) }}</span>
                  <Clock v-if="m.pending" class="h-3 w-3 animate-pulse" title="Đang gửi..." />
                  <Check v-else-if="!m.fromCustomer" class="h-3 w-3 opacity-75" title="Đã gửi" />
                </div>
              </div>
            </div>
            <button
              v-if="m.fromCustomer"
              type="button"
              class="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
              title="Tuỳ chọn tin nhắn (hoặc chuột phải)"
              aria-label="Tuỳ chọn tin nhắn"
              @click.stop="openMenu($event, m.source)"
            >
              <MoreHorizontal class="h-4 w-4" />
            </button>
            <template v-else>
              <FacebookAvatar
                v-if="m.showAvatar"
                :src="facebookPagePicture(fb.activeConversation.pageId)"
                :name="fb.activeConversation.pageName"
                size="sm"
              />
              <span v-else class="w-8 shrink-0" />
            </template>
          </div>
        </div>
      </div>

      <button
        v-if="awayFromBottom"
        type="button"
        class="absolute right-3.5 bottom-3.5 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/90 bg-slate-900/95 text-slate-200 shadow-2xl transition hover:border-sky-500/60 hover:bg-slate-800 hover:text-sky-400 lg:right-5 lg:bottom-4"
        title="Cuộn xuống tin nhắn mới nhất"
        aria-label="Cuộn xuống tin nhắn mới nhất"
        @click="scrollToBottom"
      >
        <ArrowDown class="h-5 w-5" />
      </button>
    </div>

    <footer
      class="relative shrink-0 border-t border-slate-800/80 bg-[#0d1520]/95 px-2.5 pt-2 lg:px-4 lg:pt-2.5"
      style="padding-bottom: max(0.625rem, env(safe-area-inset-bottom))"
    >
      <div
        v-if="emojiOpen"
        class="absolute right-3 bottom-full z-20 mb-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-700/90 bg-slate-900 p-2.5 shadow-2xl"
      >
        <div class="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold text-slate-300">
          <span>Biểu cảm nhanh</span>
          <button
            type="button"
            class="rounded-md p-0.5 text-slate-400 hover:text-white"
            aria-label="Đóng"
            @click="emojiOpen = false"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>
        <div class="grid grid-cols-8 gap-0.5">
          <button
            v-for="em in COMPOSER_EMOJIS"
            :key="em"
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-slate-800"
            @click="insertEmoji(em)"
          >
            <AppleEmoji :emoji="em" :size="22" />
          </button>
        </div>
      </div>

      <div
        v-if="quickReplies.length > 0"
        class="absolute right-3 bottom-full left-3 z-20 mb-2 max-h-60 overflow-y-auto rounded-2xl border border-slate-700/90 bg-slate-900 p-1.5 shadow-2xl"
      >
        <p class="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-sky-400">
          <Zap class="h-3 w-3" /> Mẫu trả lời nhanh (chạm để chèn)
        </p>
        <button
          v-for="q in quickReplies"
          :key="q.id"
          type="button"
          class="block w-full rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-slate-800"
          @click="useQuickReply(q)"
        >
          <span class="font-mono font-bold text-sky-300">/{{ q.shortcut }}</span>
          <span class="ml-1.5 font-medium text-slate-200">{{ q.title }}</span>
          <span v-if="q.attachments?.length" class="ml-1.5 text-[10px] text-sky-300">
            {{ q.attachments.length }} tệp
          </span>
          <span class="mt-0.5 block truncate text-[11px] text-slate-400">
            {{ extractPlainText(q.content) }}
          </span>
        </button>
      </div>

      <div
        v-if="fb.replyingTo"
        class="mb-2 flex items-center gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs"
      >
        <Reply class="h-4 w-4 shrink-0 text-sky-400" />
        <div class="min-w-0 flex-1 border-l-2 border-sky-400 pl-2">
          <p class="truncate font-semibold text-sky-300">
            Trả lời {{ fb.replyingTo.fromCustomer ? fb.activeConversation.customerName : 'chính Trang' }}
          </p>
          <p class="truncate text-slate-400">{{ previewOf(fb.replyingTo) }}</p>
        </div>
        <button
          type="button"
          class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          aria-label="Bỏ trả lời tin này"
          @click="fb.replyingTo = null"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <div v-if="fb.activeStaged.length > 0" class="mb-2 flex gap-2 overflow-x-auto pt-1.5 pb-0.5">
        <div v-for="f in fb.activeStaged" :key="f.id" class="relative shrink-0">
          <img
            v-if="f.mimeType.startsWith('image/')"
            :src="buildUploadedMediaUrl(f.filename, authStore.idToken || '')"
            :alt="f.originalName"
            class="h-16 w-16 rounded-xl object-cover ring-1 ring-slate-700"
          />
          <div
            v-else
            class="flex h-16 w-32 items-center gap-2 rounded-xl bg-slate-900 px-2.5 text-[11px] text-slate-200 ring-1 ring-slate-700"
          >
            <FileText class="h-4 w-4 shrink-0 text-sky-300" />
            <span class="line-clamp-2 min-w-0 break-all">{{ f.originalName }}</span>
          </div>
          <button
            type="button"
            class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-700 text-white ring-2 ring-slate-950 hover:bg-rose-500"
            :aria-label="`Bỏ tệp ${f.originalName}`"
            @click="fb.unstage(f.id)"
          >
            <X class="h-3 w-3" />
          </button>
        </div>
      </div>

      <p
        v-if="pastWindow"
        class="mb-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
      >
        Khách nhắn đã quá 24 giờ nên Facebook có thể không cho gửi. Nếu bị chặn, trả lời trong Meta
        Business Suite.
      </p>

      <div class="flex items-end gap-2 lg:gap-2.5">
        <div
          class="flex min-w-0 flex-1 items-end gap-0.5 rounded-[22px] border border-slate-700/75 bg-[#131d2b] px-1.5 py-1 shadow-inner transition focus-within:border-sky-500/75 focus-within:bg-[#152030] focus-within:ring-2 focus-within:ring-sky-500/15"
        >
          <input ref="fileRef" type="file" multiple class="hidden" @change="pickFiles" />
          <button
            type="button"
            :disabled="fb.uploading"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/90 hover:text-sky-400 active:scale-95"
            title="Đính kèm ảnh, video, tệp (tối đa 25 MB)"
            aria-label="Đính kèm tệp"
            @click="fileRef?.click()"
          >
            <Loader2 v-if="fb.uploading" class="h-4.5 w-4.5 animate-spin text-sky-400" />
            <Paperclip v-else class="h-4.5 w-4.5" />
          </button>
          <textarea
            ref="inputRef"
            data-spin="one"
            v-model="draft"
            rows="1"
            placeholder="Nhắn tin..."
            aria-label="Câu trả lời"
            class="max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
            @keydown="onKeydown"
            @paste="onPaste"
          />
          <button
            v-if="hasQuickReplies"
            type="button"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95"
            :class="
              quickOpen
                ? 'bg-sky-500/20 text-sky-300'
                : 'text-slate-400 hover:bg-slate-800/90 hover:text-amber-300'
            "
            title="Mẫu trả lời nhanh (/)"
            aria-label="Mẫu trả lời nhanh"
            @click="emojiOpen = false; quickOpen = !quickOpen"
          >
            <Zap class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95"
            :class="
              emojiOpen
                ? 'bg-sky-500/20 text-amber-300'
                : 'text-slate-400 hover:bg-slate-800/90 hover:text-amber-300'
            "
            title="Chèn biểu cảm"
            aria-label="Chèn biểu cảm"
            @click="quickOpen = false; emojiOpen = !emojiOpen"
          >
            <Smile class="h-4.5 w-4.5" />
          </button>
        </div>
        <button
          type="button"
          :disabled="!canSend"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all duration-150 active:scale-90"
          :class="
            canSend
              ? 'bg-sky-500 text-white shadow-lg shadow-sky-500/30 hover:bg-sky-400'
              : 'cursor-not-allowed bg-slate-800/80 text-slate-500'
          "
          title="Gửi tin nhắn (Enter)"
          aria-label="Gửi"
          @click="submit"
        >
          <Send class="h-4.5 w-4.5 -translate-x-[0.5px] translate-y-[0.5px]" />
        </button>
      </div>
      <p v-if="draftLength > MAX_TEXT" class="mt-1.5 px-3 text-xs text-rose-300">
        Tin dài {{ draftLength }} ký tự, Facebook chỉ cho tối đa {{ MAX_TEXT }}.
      </p>
      <p class="mt-1.5 hidden px-3 text-[10.5px] text-slate-500 lg:block">
        Enter gửi · Shift+Enter xuống dòng · Ctrl+V dán ảnh · Chuột phải vào tin để trả lời, thả cảm
        xúc
      </p>
    </footer>

    <Teleport to="body">
      <div
        v-if="menu"
        class="fixed inset-0 z-50"
        :class="menu.sheet ? 'flex items-end bg-black/65' : ''"
        @click.self="menu = null"
        @contextmenu.self.prevent="menu = null"
      >
        <div
          ref="menuPanel"
          role="menu"
          class="border-slate-700/90 bg-slate-900 p-2 shadow-2xl"
          :class="menu.sheet ? 'w-full rounded-t-3xl border-t' : 'fixed rounded-2xl border'"
          :style="
            menu.sheet
              ? { paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }
              : { left: `${menu.x}px`, top: `${menu.y}px`, width: `${MENU_WIDTH}px` }
          "
        >
          <div
            v-if="menu.message.fromCustomer"
            class="mb-2 grid grid-cols-9 justify-items-center gap-y-1 rounded-xl border border-slate-800 bg-slate-950/85 p-1.5"
          >
            <button
              v-for="em in moreReactions ? [...QUICK_REACTIONS, ...MORE_REACTIONS] : QUICK_REACTIONS"
              :key="em"
              type="button"
              class="flex h-7.5 w-7.5 items-center justify-center rounded-full transition hover:bg-slate-800"
              :class="
                menu.message.pageReaction === em ? 'bg-sky-500/25 ring-1 ring-sky-400/60' : ''
              "
              :title="menu.message.pageReaction === em ? 'Bấm để bỏ' : `Thả ${em}`"
              @click="menuReact(em)"
            >
              <AppleEmoji :emoji="em" :size="menu.sheet ? 24 : 21" />
            </button>
            <button
              v-if="!moreReactions"
              type="button"
              class="flex h-7.5 w-7.5 items-center justify-center rounded-full bg-slate-800 text-slate-300 transition hover:bg-slate-700 hover:text-white"
              title="Thêm biểu cảm"
              aria-label="Thêm biểu cảm"
              @click="moreReactions = true; fitMenu()"
            >
              <Plus class="h-3.5 w-3.5" />
            </button>
          </div>
          <button
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menuReply"
          >
            <Reply class="h-4 w-4 text-sky-400" />
            Trả lời tin này
          </button>
          <button
            v-if="menu.message.text"
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @mousedown.prevent
            @click="menuCopy"
          >
            <Copy class="h-4 w-4 text-slate-300" />
            Sao chép văn bản
          </button>
          <a
            v-for="(a, i) in menu.message.attachments"
            :key="a.url"
            :href="a.url"
            target="_blank"
            rel="noopener noreferrer"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menu = null"
          >
            <ExternalLink class="h-4 w-4 shrink-0 text-emerald-400" />
            Mở {{ ATTACHMENT_LABEL[a.kind]
            }}{{ menu.message.attachments.length > 1 ? ` ${i + 1}` : '' }} để tải về
          </a>
          <a
            v-if="!menu.message.fromCustomer && fb.activeConversation"
            :href="facebookInboxUrl(fb.activeConversation.pageId)"
            target="_blank"
            rel="noopener noreferrer"
            role="menuitem"
            title="Facebook không cho công cụ thu hồi tin của Trang, phải làm trong hộp thư Trang"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-amber-300 transition hover:bg-amber-500/10"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menu = null"
          >
            <Undo2 class="h-4 w-4 shrink-0" /> Sang Facebook để thu hồi
          </a>
          <button
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-rose-400 transition hover:bg-rose-500/10"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menuHide"
          >
            <Trash2 class="h-4 w-4 shrink-0" /> Xóa khỏi SUPER SONAI
          </button>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="lightboxUrl"
        role="dialog"
        aria-label="Xem ảnh"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
        @click="lightboxUrl = ''"
      >
        <img
          :src="lightboxUrl"
          alt="Ảnh khách gửi"
          referrerpolicy="no-referrer"
          class="max-h-full max-w-full object-contain"
        />
        <button
          type="button"
          class="absolute right-4 flex h-10 w-10 items-center justify-center rounded-full bg-slate-800 text-white"
          style="top: max(1rem, env(safe-area-inset-top))"
          aria-label="Đóng ảnh"
        >
          <X class="h-5 w-5" />
        </button>
      </div>
    </Teleport>
    <FacebookConversationMenu ref="convMenu" />
  </section>

  <section
    v-else
    class="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center"
  >
    <MessageCircle class="h-10 w-10 text-slate-600" />
    <p class="text-sm text-slate-400">Chọn một cuộc trò chuyện để đọc và trả lời.</p>
    <p class="max-w-sm text-xs text-slate-500">Mở xem ở đây không gửi "đã xem" cho khách.</p>
  </section>
</template>

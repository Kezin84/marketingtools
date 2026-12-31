<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import {
  ArrowDown,
  ArrowLeft,
  BellOff,
  CheckCheck,
  Copy,
  ExternalLink,
  FolderPlus,
  Languages,
  ListTodo,
  MessageCircle,
  MoreVertical,
  Mic,
  Paperclip,
  Pin,
  Plus,
  Reply,
  Send,
  Smile,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-vue-next';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import ChatAutoButton from '@/components/common/ChatAutoButton.vue';
import ChatBubble from '@/components/common/ChatBubble.vue';
import ChatSkeleton from '@/components/common/ChatSkeleton.vue';
import SendProgress from '@/components/common/SendProgress.vue';
import StagedFiles from '@/components/common/StagedFiles.vue';
import CallButtons from '@/components/calls/CallButtons.vue';
import RenameButton from '@/components/common/RenameButton.vue';
import CustomerButtons from '@/components/crm/CustomerButtons.vue';
import CustomerPanel from '@/components/crm/CustomerPanel.vue';
import KhoButton from '@/components/kho/KhoButton.vue';
import KhoNote from '@/components/kho/KhoNote.vue';
import KhoSide from '@/components/kho/KhoSide.vue';
import KhoSuggest from '@/components/kho/KhoSuggest.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookConversationMenu from '@/components/facebook/FacebookConversationMenu.vue';
import StickerPanel from '@/components/telegram/StickerPanel.vue';
import ChatTranslateButton from '@/components/voice/ChatTranslateButton.vue';
import TranslateComposer from '@/components/voice/TranslateComposer.vue';
import { useConfirmStore } from '@/stores/confirm';
import { STICKER_NAME, stickerAccountOf, useFacebookStore } from '@/stores/facebook';
import { useLayoutStore } from '@/stores/layout';
import { useTelegramStickersStore } from '@/stores/telegramStickers';
import { useToastStore } from '@/stores/toast';
import { useTodosStore } from '@/stores/todos';
import type { CallTarget } from '@/utils/calls/callApi';
import { provideCallBack } from '@/utils/calls/callBack';
import { isBigEmoji, placeInRuns, type BubbleView } from '@/utils/chatLook';
import { jumpToMessage, useArrivals, useChatScroll } from '@/utils/chatMotion';
import { leaveChat } from '@/utils/chatStage';
import { vSheetDrag } from '@/utils/sheetDrag';
import { MORE_REACTIONS, QUICK_REACTIONS } from '@/utils/composerEmojis';
import { crmConvId, type CrmTarget } from '@/utils/crmTarget';
import type { CustomerLine } from '@/utils/customerText';
import { facebookInboxUrl, type FacebookMessage } from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import { clampToScreen } from '@/utils/menuPosition';
import { escapeHtml, khoKey, khoText } from '@/utils/kho';
import { useKhoComposer } from '@/utils/khoComposer';
import type { ChatFile } from '@/utils/khoSave';
import PaneMark from '@/components/split/PaneMark.vue';
import PaneTools from '@/components/split/PaneTools.vue';
import { usePane, usePaneStore } from '@/utils/splitPane';
import type { VoiceClip } from '@/utils/voice/clip';

const MAX_TEXT = 2000;
const DAY_MS = 24 * 60 * 60_000;
/** Tên tệp của tin thoại và nhạc */
const AUDIO_FILE = /^audioclip-|\.(mp3|m4a|aac|ogg|opus|wav)$/i;
/** Nhãn dán khách gửi, hoặc nhãn dán Trang gửi từ SUPER SONAI */
const isSticker = (a?: { kind: string; name: string }): boolean =>
  a?.kind === 'image' && (a.name === STICKER_NAME || a.name.startsWith('nhan-dan.'));
const isGif = (a: { name: string }): boolean => /\.gif$/i.test(a.name) || a.name === 'gif.mp4';

const fb = usePaneStore(useFacebookStore());
const pane = usePane();
const layoutStore = useLayoutStore();
const toast = useToastStore();
const todos = useTodosStore();
const confirm = useConfirmStore();
const inputRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
/** Bảng Biểu cảm, Nhãn dán, GIF */
const emojiOpen = ref(false);
const voiceOpen = ref(false);
const translateOpen = ref(false);
const translatedIds = ref<Set<string>>(new Set());
const VoicePanel = defineAsyncComponent(() => import('@/components/voice/VoicePanel.vue'));
const convKey = computed(() => (fb.activeId ? `page:${fb.activeId}` : ''));
const recentContext = computed(() =>
  fb.messages
    .slice(-5)
    .map((m) => (m.text ? `${m.fromCustomer ? 'Khách' : 'Shop'}: ${m.text}` : ''))
    .filter(Boolean)
);
const stickerStore = useTelegramStickersStore();
const stickerAccount = computed(() => stickerAccountOf(fb.activeConversation?.pageId || ''));
const menu = ref<{ message: FacebookMessage; x: number; y: number; sheet: boolean } | null>(null);
const menuPanel = ref<HTMLElement | null>(null);
const moreReactions = ref(false);
const convMenu = ref<InstanceType<typeof FacebookConversationMenu> | null>(null);
const lightboxUrl = ref('');

const crmTarget = computed<CrmTarget | null>(() => {
  const c = fb.activeConversation;
  if (!c) return null;
  // Nhắn khách của Trang cần cả mã cuộc trò chuyện lẫn mã khách
  const chatId = `${c.id}:${c.customerId}`;
  return {
    convId: crmConvId('page', c.pageId, chatId),
    accountId: c.pageId,
    accountNick: c.pageName,
    chatId,
    chatTitle: c.realName ?? c.customerName,
    chatType: 'private',
  };
});
const callTarget = computed<CallTarget | null>(() => {
  const c = fb.activeConversation;
  if (!c || !fb.enabledPages.find((p) => p.id === c.pageId)?.calls) return null;
  return {
    platform: 'page',
    account: c.pageId,
    nick: c.pageName,
    chat: c.customerId,
    name: c.customerName,
    avatar: fb.avatars[c.customerId],
  };
});
provideCallBack(callTarget);
const customerLines = computed<CustomerLine[]>(() =>
  fb.messages.map((m) => ({ text: m.text || '', mine: !m.fromCustomer, at: m.createdAt }))
);
const draft = computed({
  get: () => (fb.activeId ? fb.drafts[fb.activeId] || '' : ''),
  set: (v: string) => {
    if (fb.activeId) fb.drafts = { ...fb.drafts, [fb.activeId]: v };
  },
});
const draftLength = computed(() => draft.value.trim().length);
const canSend = computed(
  () =>
    (draftLength.value > 0 || fb.activeStaged.length > 0) &&
    draftLength.value <= MAX_TEXT
);

const previewOf = (m?: FacebookMessage | null): string =>
  m?.text || (m?.attachments.length ? '[Ảnh hoặc tệp]' : '');

const entries = computed(() => {
  const byId = new Map(fb.messages.map((m) => [m.id, m]));
  const customer = fb.activeConversation?.customerName || '';
  const places = placeInRuns(
    fb.messages.map((m) => ({ at: m.createdAt, from: m.fromCustomer ? 'khach' : 'trang' }))
  );
  return fb.messages.map((m, i) => {
    // Ảnh vừa gửi thì giữ bản có sẵn, khỏi tải lại từ Facebook
    const own = fb.tempOf(m.id)?.attachments;
    const attachments = own?.length ? own : m.attachments;
    const sticker =
      attachments.length === 1 && isSticker(attachments[0]) ? attachments[0].url : '';
    const files = attachments.filter((a) => a.kind === 'file');
    const voice = files.find((a) => AUDIO_FILE.test(a.name));
    const quoted = m.replyToId ? byId.get(m.replyToId) : undefined;
    const reactions = [
      { emoji: m.customerReaction || '', count: 1, mine: false, title: 'Khách đã thả' },
      { emoji: m.pageReaction || '', count: 1, mine: true, title: 'Trang đã thả, bấm để bỏ' },
    ].filter((x) => x.emoji);
    const view: BubbleView = {
      ...places[i],
      id: m.id,
      mine: !m.fromCustomer,
      notice: '',
      name: '',
      forwarded: false,
      quoted: m.replyToId
        ? {
            id: quoted ? quoted.id : '',
            name: quoted ? (quoted.fromCustomer ? customer : 'Trang') : '',
            text: previewOf(quoted) || 'Tin nhắn cũ',
          }
        : null,
      sticker,
      visuals: attachments.flatMap((a) =>
        a.kind === 'file' || sticker
          ? []
          : [{ kind: a.kind, url: a.url, name: a.name, gif: isGif(a) }]
      ),
      voice: voice?.url || '',
      voiceInfo: voice?.voice,
      files: files.filter((a) => a !== voice).map((a) => ({ url: a.url, name: a.name })),
      html: m.text ? renderFacebookText(m.text) : '',
      bigEmoji:
        !attachments.length && !m.replyToId && !reactions.length && isBigEmoji(m.text || ''),
      note: m.text || attachments.length ? '' : '[Nội dung chỉ xem được trên Facebook]',
      reactions,
      at: m.createdAt,
      edited: false,
      sentBy: m.sentBy,
      state: m.fromCustomer ? '' : m.pending ? 'pending' : 'sent',
    };
    return { source: m, key: fb.viewKey(m.id), view };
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
  mine: () => entries.value.at(-1)?.source.pending || false,
});
const justArrived = useArrivals(
  () => fb.activeId || '',
  () => entries.value.map((e) => e.key)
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
  voiceOpen.value = false;
  translateOpen.value = false;
  menu.value = null;
}

function triggerTranslateMsg(id: string): void {
  const next = new Set(translatedIds.value);
  next.add(id);
  translatedIds.value = next;
  menu.value = null;
}
function clearTranslateMsg(id: string): void {
  if (!translatedIds.value.has(id)) return;
  const next = new Set(translatedIds.value);
  next.delete(id);
  translatedIds.value = next;
}
function applyTranslatedDraft(text: string): void {
  draft.value = text;
  translateOpen.value = false;
  void nextTick(() => inputRef.value?.focus());
}
function sendTranslatedDraft(text: string): void {
  translateOpen.value = false;
  draft.value = text;
  closePopups();
  fb.send(text);
}

function sendVoice(clip: VoiceClip, usedText: boolean): void {
  fb.sendVoice(clip, usedText);
  voiceOpen.value = false;
}
function insertDictatedText(text: string): void {
  const clean = text.trim();
  if (!clean) return;
  const before = draft.value;
  draft.value = before ? `${before}${/\s$/.test(before) ? '' : ' '}${clean}` : clean;
  voiceOpen.value = false;
  void nextTick(() => inputRef.value?.focus());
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
  const first = kho.suggestions.value[0];
  if (first) return kho.use(first);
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

const kho = useKhoComposer({
  chat: () => fb.activeId || '',
  nick: () => khoKey('page', fb.activeConversation?.pageId || ''),
  platform: 'Trang Facebook',
  accept: '',
  voice: 'm4a',
  text: () => draft.value,
  write: (item, replace) => {
    draft.value = replace ? khoText(item) : `${draft.value.trimEnd()}\n${khoText(item)}`;
  },
  staged: () => fb.activeStaged,
  stage: fb.stageUploaded,
  unstage: fb.unstage,
  sendVoice: (clip) => sendVoice(clip, false),
  focus: () => void nextTick(() => inputRef.value?.focus()),
});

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

/** Lưu nhãn dán hoặc GIF khách gửi để dùng lại */
function menuSave(url: string, gif: boolean): void {
  menu.value = null;
  if (gif) void stickerStore.saveGif(stickerAccount.value, { id: '', url }, true);
  else void stickerStore.faveMessage(stickerAccount.value, { id: '', url });
}

/** Cất tin nhắn vào Kho nội dung. Đang bôi đen thì chỉ lấy đoạn đó */
function menuKeep(): void {
  const m = menu.value?.message;
  const selected = window.getSelection()?.toString().trim() || '';
  menu.value = null;
  if (!m) return;
  const files = m.attachments.map((a): ChatFile => ({
    url: a.url,
    name: a.name,
    kind: a.kind === 'file' && AUDIO_FILE.test(a.name) ? 'audio' : a.kind,
    phone: ['facebook/keep', { url: a.url, name: a.name }],
  }));
  kho.saveMessage(escapeHtml(selected || m.text || ''), selected ? [] : files);
}

/** Ghi tin này thành một việc cần làm, nhớ luôn khách và nick */
function menuTodo(): void {
  const m = menu.value?.message;
  const selected = window.getSelection()?.toString().trim() || '';
  menu.value = null;
  if (m && crmTarget.value) todos.addFromMessage(crmTarget.value, selected || m.text || '');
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
  if (e.key !== 'Escape' || pane?.selected.value === false) return;
  if (lightboxUrl.value) lightboxUrl.value = '';
  else if (menu.value || emojiOpen.value || voiceOpen.value) closePopups();
  else fb.replyingTo = null;
}
onMounted(() => window.addEventListener('keydown', onEscape));
// Sang ô khác thì cất các bảng đang nổi của ô này
watch(
  () => pane?.selected.value,
  (on) => on === false && closePopups()
);
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape));
</script>

<template>
  <section
    v-if="fb.activeConversation"
    data-chat="page"
    class="flex h-full min-h-0 w-full min-w-0 flex-col bg-[#0e1621]"
  >
    <header
      class="chat-head flex shrink-0 items-center gap-2 border-b border-black/25 bg-[#17212b] px-3 py-2.5 lg:gap-3 lg:px-5"
    >
      <button
        type="button"
        class="-ml-1 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 lg:hidden"
        aria-label="Quay lại danh sách"
        @click="pane ? pane.back() : leaveChat(() => fb.select(null))"
      >
        <ArrowLeft class="h-5 w-5" />
      </button>
      <FacebookAvatar
        :src="fb.avatars[fb.activeConversation.customerId]"
        :name="fb.activeConversation.customerName"
      />
      <PaneMark v-if="pane" />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5 lg:gap-2">
          <h3
            class="truncate text-sm font-bold text-white lg:text-[15px]"
            :title="fb.activeConversation.customerName"
          >
            {{ fb.activeConversation.customerName }}
          </h3>
          <RenameButton v-if="crmTarget" :target="crmTarget" />
          <Pin
            v-if="fb.flagsFor(fb.activeConversation).pinned"
            class="h-3 w-3 shrink-0 text-slate-400"
            aria-label="Đã ghim"
          />
          <BellOff
            v-if="fb.isMuted(fb.activeConversation)"
            class="h-3 w-3 shrink-0 text-slate-400"
            aria-label="Đã tắt thông báo"
          />
        </div>
        <p class="truncate text-[11px] text-slate-400 lg:text-xs">
          Trả lời bằng Trang
          <b class="font-semibold text-(--chat-tick)">{{ fb.activeConversation.pageName }}</b>
        </p>
      </div>
      <ChatAutoButton
        v-if="!pane || pane.showAuto.value"
        platform="page"
        :account="fb.activeConversation.pageId"
        :chat="`${fb.activeConversation.id}:${fb.activeConversation.customerId}`"
        :name="fb.activeConversation.customerName"
        :nick="fb.activeConversation.pageName"
        :last-message="fb.messages.at(-1)?.id"
      />
      <div class="chat-extra contents">
      <button
        v-if="fb.needsReply(fb.activeConversation)"
        type="button"
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-emerald-300 transition hover:bg-emerald-500/15"
        title="Đánh dấu đã xem, khách không biết"
        aria-label="Đánh dấu đã xem"
        @click="fb.markRead(fb.activeConversation)"
      >
        <CheckCheck class="h-4.5 w-4.5" />
      </button>
      <CallButtons v-if="callTarget" :target="callTarget" />
      <CustomerButtons v-if="crmTarget" :target="crmTarget" phone="profile" />
      <ChatTranslateButton v-if="convKey" :conv-key="convKey" />
      <KhoButton />
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white"
        title="Tuỳ chọn khách này"
        aria-label="Tuỳ chọn khách này"
        @click="openConvMenu"
      >
        <MoreVertical class="h-5 w-5" />
      </button>
      </div>
      <PaneTools v-if="pane" />
    </header>

    <div class="relative min-h-0 flex-1 overflow-hidden">
      <div
        ref="scroller"
        class="tg-chat-bg h-full overflow-x-hidden overflow-y-auto px-2.5 py-3 lg:px-5 lg:py-4"
        @scroll="onScroll"
        @click="closePopups"
        @dragover.prevent
        @drop.prevent="onDropFiles"
      >
        <div ref="content">
          <p v-if="fb.messagesError" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
            {{ fb.messagesError }}
          </p>
          <ChatSkeleton
            v-else-if="fb.messagesLoading && fb.messages.length === 0"
            :last="fb.activeConversation.lastText"
            :mine="!fb.activeConversation.lastFromCustomer"
          />
          <p v-if="fb.messages.length >= 20" class="py-1.5 text-center text-[11px] text-slate-400">
            Facebook chỉ cho xem 20 tin gần nhất
          </p>

          <ChatBubble
            v-for="e in entries"
            :key="e.key"
            :view="e.view"
            :arrived="justArrived(e.key)"
            peek-video
            :conv-key="convKey"
            :plain-text="e.source.text"
            :translate-manual="translatedIds.has(e.source.id)"
            :translate-context="recentContext"
            @menu="openMenu($event, e.source)"
            @react="fb.react(e.source, $event)"
            @zoom="lightboxUrl = $event"
            @sticker="lightboxUrl = e.view.sticker"
            @jump="jumpToMessage(scroller, $event)"
            @close-translate="clearTranslateMsg(e.source.id)"
          >
            <template #avatar>
              <FacebookAvatar
                :src="fb.avatars[fb.activeConversation.customerId]"
                :name="fb.activeConversation.customerName"
                size="sm"
              />
            </template>
            <SendProgress :id="e.key" />
          </ChatBubble>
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
      class="chat-foot relative shrink-0 border-t border-black/25 bg-[#17212b] px-2.5 pt-2 lg:px-4 lg:pt-2.5"
      style="padding-bottom: max(0.625rem, env(safe-area-inset-bottom))"
    >
      <!-- Điện thoại nằm trên ô nhập, máy tính nổi lên -->
      <StickerPanel
        v-if="emojiOpen"
        :key="stickerAccount"
        :account="stickerAccount"
        :nick="fb.activeConversation.pageName"
        class="chat-float z-20 mb-2 lg:absolute lg:right-3 lg:bottom-full lg:w-[440px]"
        @emoji="insertEmoji"
        @sticker="fb.sendSticker($event, false)"
        @gif="fb.sendSticker($event, true)"
        @close="emojiOpen = false"
      />
      <VoicePanel
        v-if="voiceOpen"
        :key="fb.activeConversation.id"
        :text="draft"
        format="m4a"
        :nick="stickerAccount"
        :nick-name="fb.activeConversation.pageName"
        :conv-key="convKey"
        class="chat-float z-20 mb-2 lg:absolute lg:right-3 lg:bottom-full lg:w-[440px]"
        @send="sendVoice"
        @keep="kho.saveVoice"
        @text="insertDictatedText"
        @close="voiceOpen = false"
      />
      <TranslateComposer
        v-if="translateOpen && convKey"
        :text="draft"
        :conv-key="convKey"
        :context="recentContext"
        @apply="applyTranslatedDraft"
        @send="sendTranslatedDraft"
        @close="translateOpen = false"
      />

      <KhoSuggest :items="kho.suggestions.value" @pick="kho.use" />

      <div
        v-if="fb.replyingTo"
        class="mb-2 flex items-center gap-2.5 rounded-xl bg-black/20 px-3 py-2 text-xs"
      >
        <Reply class="h-4 w-4 shrink-0 text-(--chat-tick)" />
        <div class="min-w-0 flex-1 border-l-2 border-(--chat-tick) pl-2">
          <p class="truncate font-semibold text-(--chat-tick)">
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

      <KhoNote :nicks="kho.borrowed.value" />
      <StagedFiles
        v-if="fb.activeStaged.length"
        :files="fb.activeStaged"
        @remove="fb.unstage(fb.activeStaged[$event].id)"
      />

      <p
        v-if="pastWindow"
        class="mb-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
      >
        Khách nhắn đã quá 24 giờ nên Facebook có thể không cho gửi. Nếu bị chặn, trả lời trong Meta
        Business Suite.
      </p>

      <div class="flex items-end gap-2 lg:gap-2.5">
        <div
          class="group/composer flex min-w-0 flex-1 items-end gap-0.5 rounded-[22px] border border-white/10 bg-[#0e1621] px-1.5 py-1 transition focus-within:border-(--chat-accent)"
        >
          <input ref="fileRef" type="file" multiple class="hidden" @change="pickFiles" />
          <button
            type="button"
            class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/90 hover:text-(--chat-tick) active:scale-95"
            title="Đính kèm ảnh, video, tệp (tối đa 25 MB)"
            aria-label="Đính kèm tệp"
            @click="fileRef?.click()"
          >
            <Paperclip class="h-4.5 w-4.5" />
          </button>
          <textarea
            ref="inputRef"
            data-spin="one"
            v-model="draft"
            rows="1"
            :placeholder="
              layoutStore.isDesktop ? 'Nhắn tin, gõ / để lấy mẫu' : 'Nhắn tin...'
            "
            aria-label="Câu trả lời"
            class="max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
            @keydown="onKeydown"
            @paste="onPaste"
          />
          <KhoButton v-if="!draft.trim()" foot />
          <button
            type="button"
            class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95"
            :class="
              emojiOpen
                ? 'bg-sky-500/20 text-amber-300'
                : 'text-slate-400 hover:bg-slate-800/90 hover:text-amber-300'
            "
            title="Biểu cảm, nhãn dán, GIF"
            aria-label="Biểu cảm, nhãn dán, GIF"
            :aria-expanded="emojiOpen"
            @click="voiceOpen = false; emojiOpen = !emojiOpen"
          >
            <Smile class="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95"
            :class="
              translateOpen
                ? 'bg-(--chat-accent)/25 text-(--chat-tick)'
                : 'text-slate-400 hover:bg-slate-800/90 hover:text-(--chat-tick)'
            "
            title="Dịch câu trả lời sang ngôn ngữ khách"
            aria-label="Dịch câu trả lời"
            :aria-expanded="translateOpen"
            @click="emojiOpen = false; voiceOpen = false; translateOpen = !translateOpen"
          >
            <Languages class="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            class="voice-open flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95"
            :class="
              voiceOpen
                ? 'bg-(--chat-accent)/25 text-(--chat-tick)'
                : 'text-slate-400 hover:bg-slate-800/90 hover:text-(--chat-tick)'
            "
            title="Gửi ghi âm: giọng AI đọc hoặc tự nói"
            aria-label="Gửi ghi âm"
            :aria-expanded="voiceOpen"
            @click="emojiOpen = false; translateOpen = false; voiceOpen = !voiceOpen"
          >
            <Mic class="h-4.5 w-4.5" />
          </button>
        </div>
        <button
          type="button"
          :disabled="!canSend"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all duration-150 active:scale-90"
          :class="
            canSend
              ? 'cursor-pointer bg-(--chat-accent) text-white hover:brightness-110'
              : 'cursor-not-allowed bg-slate-800/80 text-slate-500'
          "
          title="Gửi (Enter), xuống dòng (Shift+Enter)"
          aria-label="Gửi"
          @click="submit"
        >
          <Send class="h-4.5 w-4.5 -translate-x-[0.5px] translate-y-[0.5px]" />
        </button>
      </div>
      <p v-if="draftLength > MAX_TEXT" class="mt-1.5 px-3 text-xs text-rose-300">
        Tin dài {{ draftLength }} ký tự, Facebook chỉ cho tối đa {{ MAX_TEXT }}.
      </p>
    </footer>

    <Teleport to="body">
      <Transition name="sheet">
      <div
        v-if="menu"
        class="fixed inset-0 z-50"
        :class="menu.sheet ? 'flex items-end bg-black/65' : ''"
        @click.self="menu = null"
        @contextmenu.self.prevent="menu = null"
      >
        <div
          ref="menuPanel"
          v-sheet-drag="() => (menu = null)"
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
            class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="triggerTranslateMsg(menu.message.id)"
          >
            <Languages class="h-4 w-4 text-(--chat-tick)" />
            Dịch sang tiếng Việt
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
          <button
            v-if="menu.message.text || !isSticker(menu.message.attachments[0])"
            type="button"
            role="menuitem"
            class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @mousedown.prevent
            @click="menuKeep"
          >
            <FolderPlus class="h-4 w-4 text-amber-300" /> Lưu vào kho
          </button>
          <button
            type="button"
            role="menuitem"
            class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @mousedown.prevent
            @click="menuTodo"
          >
            <ListTodo class="h-4 w-4 text-emerald-300" /> Thêm vào Việc cần làm
          </button>
          <template v-for="a in menu.message.attachments" :key="a.url">
            <button
              v-if="isSticker(a) || isGif(a)"
              type="button"
              role="menuitem"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
              :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
              @click="menuSave(a.url, isGif(a))"
            >
              <Star class="h-4 w-4 text-amber-300" />
              {{ isGif(a) ? 'Lưu GIF' : 'Thêm vào nhãn dán yêu thích' }}
            </button>
          </template>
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
      </Transition>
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
    class="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0e1621] p-6 text-center"
  >
    <MessageCircle class="h-10 w-10 text-slate-600" />
    <p class="text-sm text-slate-400">Chọn một cuộc trò chuyện để đọc và trả lời.</p>
    <p class="max-w-sm text-xs text-slate-500">Mở xem ở đây không gửi "đã xem" cho khách.</p>
  </section>
  <CustomerPanel v-if="crmTarget" :target="crmTarget" :lines="customerLines" />
  <KhoSide v-if="crmTarget" :composer="kho" :conv-id="crmTarget.convId" />
</template>

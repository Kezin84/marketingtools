<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Forward,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Reply,
  RotateCcw,
  Send,
  Trash2,
  Undo2,
  X,
} from 'lucide-vue-next';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import ChatAutoBar from '@/components/common/ChatAutoBar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import ZaloShareDialog from '@/components/zalo/ZaloShareDialog.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloStore } from '@/stores/zalo';
import { useArrivals, useChatScroll } from '@/utils/chatMotion';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import { renderFacebookText } from '@/utils/facebookText';
import { clampToScreen } from '@/utils/menuPosition';
import { messengerPreview, type MessengerMessage } from '@/utils/messengerApi';
import type { PersonalChatRow, RemoveScope } from '@/utils/personalChat';
import { formatDateTimeVN, formatFileSize } from '@/utils/time';

const props = withDefaults(
  defineProps<{
    platform?: ChatPlatformId;
    /** Trạng thái hoạt động của người kia, rỗng = không biết */
    activity?: string;
    /** Đang hoạt động hoặc đang gõ */
    online?: boolean;
  }>(),
  { platform: 'messenger', activity: '' }
);

const emit = defineEmits<{ menu: [row: PersonalChatRow, x: number, y: number] }>();

const MENU_WIDTH = 264;
const sharing = ref<{ account: string; chat: string; message: MessengerMessage } | null>(null);
const isZalo = props.platform === 'zalo';

const platform = useChatPlatform(props.platform);
const messenger = platform.store;
const authStore = useAuthStore();
const zalo = useZaloStore();
const toast = useToastStore();
const confirm = useConfirmStore();
const inputRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const menuPanel = ref<HTMLElement | null>(null);
const menu = ref<{ message: MessengerMessage; x: number; y: number; sheet: boolean } | null>(null);
const lightboxUrl = ref('');

const row = computed(() => messenger.activeRow);
const draft = computed({
  get: () => messenger.drafts[messenger.activeKey] || '',
  set: (v: string) => {
    if (messenger.activeKey) messenger.drafts = { ...messenger.drafts, [messenger.activeKey]: v };
  },
});
const offline = computed(() => {
  const s = row.value && messenger.states[row.value.account];
  if (!s || s.phase === 'connected') return '';
  return s.error || `Đang kết nối lại với ${platform.service}...`;
});
const canSend = computed(
  () =>
    !messenger.uploading &&
    (draft.value.trim().length > 0 || messenger.activeStaged.length > 0)
);
const mediaUrl = (m: MessengerMessage): string =>
  messenger.localUrlOf(m) ||
  platform.mediaUrl(messenger.active?.account || '', m.media, m.fileName);

/** Cùng một người nhắn liền nhau thì chỉ tin cuối có ảnh đại diện */
const sameSender = (a: MessengerMessage, b?: MessengerMessage): boolean =>
  Boolean(b) && b?.kind !== 'notice' && a.mine === b?.mine && (a.mine || a.senderName === b?.senderName);

const entries = computed(() => {
  const list = messenger.messages;
  const byId = new Map(list.map((m) => [m.id, m]));
  const seenTs = row.value?.dm ? row.value.otherReadTs : 0;
  return list.map((m, i) => {
    const quoted = m.replyTo ? byId.get(m.replyTo) : undefined;
    const reactions = new Map<string, { emoji: string; names: string[]; mine: boolean }>();
    for (const r of m.reactions || []) {
      const x = reactions.get(r.emoji) || { emoji: r.emoji, names: [], mine: false };
      x.names.push(r.mine ? 'Bạn' : r.name || platform.stranger);
      x.mine ||= r.mine;
      reactions.set(r.emoji, x);
    }
    return {
      m,
      key: messenger.viewKey(m.id),
      quoted: m.replyTo ? (quoted ? messengerPreview(quoted) : m.replyText || 'Tin nhắn cũ') : '',
      reactions: [...reactions.values()],
      html: m.text && !m.deleted ? renderFacebookText(m.text) : '',
      visual: !m.deleted && ['image', 'video', 'sticker'].includes(m.kind) && Boolean(mediaUrl(m)),
      seen: m.mine && seenTs >= m.ts,
      showAvatar: !sameSender(m, list[i + 1]),
      showName: !m.mine && !row.value?.dm && list[i - 1]?.senderName !== m.senderName,
    };
  });
});

const { scroller, content, awayFromBottom, onScroll, scrollToBottom } = useChatScroll({
  chat: () => messenger.activeKey,
  last: () => entries.value.at(-1)?.key,
  mine: () => entries.value.at(-1)?.m.mine || false,
});
const justArrived = useArrivals(
  () => messenger.activeKey,
  () => entries.value.map((e) => e.key)
);
watch(
  () => messenger.activeKey,
  () => {
    menu.value = null;
  }
);

/** Kéo thêm tin cũ mà không làm màn hình nhảy chỗ */
async function loadOlder(): Promise<void> {
  const el = scroller.value;
  const fromBottom = el ? el.scrollHeight - el.scrollTop : 0;
  await messenger.loadOlder();
  await nextTick();
  if (el) el.scrollTop = el.scrollHeight - fromBottom;
}

function fitInput(): void {
  const el = inputRef.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}
watch([draft, inputRef], () => void nextTick(fitInput));

function submit(): void {
  if (canSend.value) void messenger.send(draft.value);
}
function onKeydown(e: KeyboardEvent): void {
  // isComposing: đang gõ dở dấu tiếng Việt thì Enter không gửi
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  if (window.matchMedia('(pointer: coarse)').matches) return;
  e.preventDefault();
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
  void messenger.stageFiles(Array.from(el.files || []));
  el.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const files = Array.from(e.clipboardData?.files || []);
  if (files.length === 0) return;
  e.preventDefault();
  void messenger.stageFiles(files);
}
/** Tin lỗi: đưa chữ về ô nhập để người dùng tự bấm gửi lại */
function retry(m: MessengerMessage): void {
  draft.value = draft.value ? `${draft.value}\n${m.text}` : m.text;
  inputRef.value?.focus();
}

async function openMenu(e: MouseEvent, message: MessengerMessage): Promise<void> {
  if (message.kind === 'notice' || message.status === 'sending') return;
  // Bấm vào liên kết thì để trình duyệt hiện bảng của nó
  if ((e.target as HTMLElement).closest('.tg-html a')) return;
  e.preventDefault();
  const sheet = !window.matchMedia('(min-width: 1024px)').matches;
  menu.value = { message, x: e.clientX, y: e.clientY, sheet };
  await nextTick();
  if (!sheet && menu.value && menuPanel.value) {
    menu.value = { ...menu.value, ...clampToScreen(menuPanel.value, e.clientX, e.clientY) };
  }
}
function menuReact(emoji: string): void {
  if (menu.value) void messenger.react(menu.value.message, emoji);
  menu.value = null;
}
const canShare = (m: MessengerMessage): boolean =>
  !m.deleted && m.status !== 'failed' && ['text', 'image', 'video', 'file'].includes(m.kind);
function menuShare(): void {
  if (menu.value && row.value) {
    sharing.value = { account: row.value.account, chat: row.value.id, message: menu.value.message };
  }
  menu.value = null;
}
function menuReply(): void {
  messenger.replyingTo = menu.value?.message || null;
  menu.value = null;
  void nextTick(() => inputRef.value?.focus());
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

function openChatMenu(e: MouseEvent): void {
  if (!row.value) return;
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  emit('menu', row.value, r.right, r.bottom + 6);
}

const REMOVE_TEXT: Record<RemoveScope, { title: string; message: string; confirmText: string }> = {
  all: {
    title: 'Thu hồi tin nhắn này?',
    message: `Tin biến mất với tất cả mọi người trên ${platform.name}. Người kia có thể đã đọc rồi.`,
    confirmText: 'Thu hồi',
  },
  mine: {
    title: 'Xóa tin này ở phía bạn?',
    message: 'Mất trên SUPER SONAI và cả trong app Zalo của bạn, không lấy lại được. Người kia vẫn thấy.',
    confirmText: 'Xóa',
  },
  local: {
    title: isZalo ? 'Ẩn tin này khỏi SUPER SONAI?' : 'Xóa tin này khỏi SUPER SONAI?',
    message: `Chỉ mất trên SUPER SONAI, không lấy lại được. Trên ${platform.name} tin vẫn còn.`,
    confirmText: isZalo ? 'Ẩn' : 'Xóa',
  },
};

async function menuRemove(scope: RemoveScope): Promise<void> {
  const message = menu.value?.message;
  menu.value = null;
  if (!message) return;
  if (await confirm.ask({ ...REMOVE_TEXT[scope], variant: 'danger' })) {
    await messenger.remove(message, scope);
  }
}

function onEscape(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  if (lightboxUrl.value) lightboxUrl.value = '';
  else if (menu.value) menu.value = null;
  else messenger.replyingTo = null;
}
onMounted(() => window.addEventListener('keydown', onEscape));
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape));
</script>

<template>
  <section v-if="row" class="flex h-full min-h-0 w-full min-w-0 flex-col bg-slate-950">
    <header
      class="flex shrink-0 items-center gap-2 border-b border-slate-800/80 bg-slate-900/80 px-3 py-2.5 lg:gap-3 lg:px-4"
    >
      <button
        type="button"
        class="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 lg:hidden"
        aria-label="Quay lại danh sách"
        @click="messenger.select(null)"
      >
        <ArrowLeft class="h-5 w-5" />
      </button>
      <FacebookAvatar
        :src="platform.mediaUrl(row.account, row.avatar)"
        :name="row.name"
      />
      <div class="min-w-0 flex-1">
        <h3 class="truncate text-sm font-bold text-white">{{ row.name }}</h3>
        <p class="truncate text-[11px] text-slate-400">
          <span v-if="activity" :class="online ? 'text-emerald-400' : ''">{{ activity }}</span>
          <template v-else>{{ row.dm ? 'Tin nhắn riêng' : 'Nhóm' }}</template>
          · nick {{ row.accountName }}
        </p>
      </div>
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white"
        title='Báo "đã xem" cho người kia'
        aria-label="Báo đã xem cho người kia"
        @click="messenger.markSeen()"
      >
        <Eye class="h-4 w-4" />
      </button>
      <button
        v-if="isZalo"
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white"
        title="Ghim, ẩn, tắt thông báo, xóa"
        aria-label="Tuỳ chọn cuộc trò chuyện"
        @click="openChatMenu"
      >
        <MoreHorizontal class="h-4 w-4" />
      </button>
    </header>
    <ChatAutoBar
      v-if="row.dm && !row.hidden && !row.blocked"
      :platform="props.platform"
      :account="row.account"
      :chat="row.id"
      :name="row.name"
      :nick="row.accountName"
      :last-message="messenger.messages.at(-1)?.id"
    />

    <div class="relative min-h-0 flex-1 overflow-hidden">
      <div
        ref="scroller"
        class="h-full overflow-x-hidden overflow-y-auto bg-[#0b121c] px-3 py-3 lg:px-5 lg:py-4"
        @scroll="onScroll"
        @dragover.prevent
        @drop.prevent="messenger.stageFiles(Array.from($event.dataTransfer?.files || []))"
      >
        <div ref="content" class="space-y-2.5">
          <p v-if="messenger.messagesError" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
            {{ messenger.messagesError }}
            <button type="button" class="ml-1 font-semibold underline" @click="messenger.loadMessages()">
              Thử lại
            </button>
          </p>
          <div
            v-else-if="messenger.messagesLoading && messenger.messages.length === 0"
            class="late-in flex items-center justify-center gap-2 py-12 text-xs text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang tải tin nhắn...
          </div>
          <button
            v-if="messenger.hasOlder"
            type="button"
            :disabled="messenger.olderLoading"
            class="mx-auto flex items-center gap-2 rounded-full bg-slate-800 px-4 py-1.5 text-xs font-semibold text-blue-300 hover:bg-slate-700 disabled:opacity-60"
            @click="loadOlder"
          >
            <Loader2 v-if="messenger.olderLoading" class="h-3.5 w-3.5 animate-spin" />
            Xem tin cũ hơn
          </button>
          <p
            v-else-if="platform.name === 'Zalo' && messenger.messages.length"
            class="px-6 py-1 text-center text-[11px] text-slate-500"
          >
            Tin cũ hơn xem trong app Zalo
          </p>

          <template v-for="e in entries" :key="e.key">
            <p v-if="e.m.kind === 'notice'" class="px-6 py-1 text-center text-[11px] text-slate-500">
              {{ e.m.text }}
            </p>
            <div
              v-else
              class="group flex items-end gap-1.5"
              :class="[
                e.m.mine ? 'origin-bottom-right flex-row-reverse' : 'origin-bottom-left',
                justArrived(e.key) ? 'msg-in' : '',
              ]"
              @contextmenu="openMenu($event, e.m)"
            >
              <span v-if="!e.showAvatar" class="w-8 shrink-0" />
              <template v-else-if="e.m.mine">
                <FacebookAvatar
                  v-if="isZalo"
                  :src="zalo.accounts.find((a) => a.id === row?.account)?.avatarUrl"
                  :name="row.accountName"
                  size="sm"
                />
                <MessengerNickAvatar v-else :id="row.account" size="sm" />
              </template>
              <FacebookAvatar
                v-else
                :src="row.dm ? platform.mediaUrl(row.account, row.avatar) : e.m.senderAvatar"
                :name="row.dm ? row.name : e.m.senderName || platform.stranger"
                :title="row.dm ? row.name : e.m.senderName"
                size="sm"
              />
              <div
                class="flex min-w-0 flex-col"
                :class="[
                  e.m.mine ? 'items-end' : 'items-start',
                  e.visual ? 'max-w-[285px] lg:max-w-[360px]' : 'max-w-[82%] lg:max-w-[72%]',
                ]"
              >
                <p v-if="e.showName" class="mb-1 px-1 text-[11px] font-semibold text-sky-300">
                  {{ e.m.senderName || platform.stranger }}
                </p>
                <div
                  class="max-w-full min-w-0 overflow-hidden rounded-2xl text-sm shadow-md"
                  :class="[
                    e.m.kind === 'sticker'
                      ? 'bg-transparent shadow-none'
                      : e.m.mine
                        ? 'tg-out rounded-br-[5px] bg-sky-600/90 text-white'
                        : 'rounded-bl-[5px] bg-[#182533] text-slate-100',
                    e.m.status === 'failed' ? 'ring-1 ring-rose-500/70' : '',
                  ]"
                >
                  <p
                    v-if="e.m.forwarded && !e.m.deleted"
                    class="mx-3.5 mt-2 flex items-center gap-1 text-[11px] font-medium"
                    :class="e.m.mine ? 'text-sky-100' : 'text-emerald-300'"
                  >
                    <Forward class="h-3 w-3 shrink-0" /> Tin chuyển tiếp
                  </p>
                  <div
                    v-if="e.quoted"
                    class="mx-3 mt-2 line-clamp-2 rounded-lg border-l-2 px-2 py-1 text-[11px] break-words"
                    :class="
                      e.m.mine
                        ? 'border-white/70 bg-black/15 text-sky-100'
                        : 'border-sky-400 bg-sky-500/10 text-slate-300'
                    "
                  >
                    ↩ {{ e.quoted }}
                  </div>
                  <template v-if="e.visual">
                    <video
                      v-if="e.m.kind === 'video'"
                      :src="mediaUrl(e.m)"
                      controls
                      preload="none"
                      class="max-h-96 min-h-32 w-full min-w-52 bg-black"
                      :class="e.quoted || e.m.forwarded ? 'mt-2' : ''"
                    />
                    <button
                      v-else
                      type="button"
                      class="block"
                      :class="e.quoted || e.m.forwarded ? 'mt-2' : ''"
                      title="Xem ảnh lớn"
                      @click="lightboxUrl = mediaUrl(e.m)"
                    >
                      <img
                        :src="mediaUrl(e.m)"
                        :alt="e.m.fileName || 'Ảnh'"
                        loading="lazy"
                        referrerpolicy="no-referrer"
                        :width="e.m.width || undefined"
                        :height="e.m.height || undefined"
                        class="h-auto object-contain"
                        :class="e.m.kind === 'sticker' ? 'w-28' : 'max-h-96 min-h-20 w-full min-w-32 bg-black/20'"
                      />
                    </button>
                  </template>
                  <audio
                    v-else-if="e.m.kind === 'audio' && mediaUrl(e.m)"
                    :src="mediaUrl(e.m)"
                    controls
                    preload="none"
                    class="mx-2 mt-2 max-w-64"
                  />
                  <a
                    v-else-if="mediaUrl(e.m) && !e.m.deleted"
                    :href="mediaUrl(e.m)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="mx-3 mt-2.5 flex items-center gap-2 rounded-xl bg-black/25 px-3 py-2 text-xs font-medium hover:bg-black/35"
                  >
                    <FileText class="h-4 w-4 shrink-0 text-sky-300" />
                    <span class="min-w-0 break-all underline">{{ e.m.fileName || 'Tải tệp' }}</span>
                    <span v-if="e.m.size" class="shrink-0 opacity-70">{{ formatFileSize(e.m.size) }}</span>
                  </a>
                  <div class="px-3.5 pt-2 pb-2">
                    <!-- renderFacebookText đã khử HTML của người gửi -->
                    <div v-if="e.html" class="tg-html text-[13.5px]" v-html="e.html" />
                    <p v-else-if="e.m.deleted" class="text-[13px] italic opacity-70">
                      Tin nhắn đã thu hồi
                    </p>
                    <p v-else-if="!mediaUrl(e.m)" class="text-[13px] italic opacity-75">
                      [Nội dung chỉ xem được trên {{ platform.name }}]
                    </p>
                    <div class="mt-0.5 flex items-center justify-end gap-1 text-[10px] opacity-80">
                      <span v-if="e.m.edited">đã sửa ·</span>
                      <span>{{ formatDateTimeVN(e.m.ts) }}</span>
                      <template v-if="e.m.mine">
                        <Clock
                          v-if="e.m.status === 'sending'"
                          class="h-3 w-3 animate-pulse"
                          aria-label="Đang gửi"
                        />
                        <CheckCheck v-else-if="e.seen" class="h-3 w-3" aria-label="Đã xem" />
                        <Check
                          v-else-if="e.m.status !== 'failed'"
                          class="h-3 w-3 opacity-75"
                          aria-label="Đã gửi"
                        />
                      </template>
                    </div>
                  </div>
                </div>
                <div v-if="e.reactions.length" class="-mt-1.5 flex flex-wrap gap-1 px-2">
                  <component
                    :is="x.mine ? 'button' : 'span'"
                    v-for="x in e.reactions"
                    :key="x.emoji"
                    class="inline-flex items-center gap-1 rounded-full bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300 ring-1"
                    :class="x.mine ? 'ring-sky-400/60 hover:bg-slate-800' : 'ring-slate-700'"
                    :title="x.names.join(', ') + (x.mine ? ' (bấm để bỏ)' : '')"
                    @click="x.mine && messenger.react(e.m, x.emoji)"
                  >
                    <AppleEmoji :emoji="x.emoji" :size="15" />
                    <span v-if="x.names.length > 1">{{ x.names.length }}</span>
                  </component>
                </div>
                <p v-if="e.m.status === 'failed'" class="mt-1 px-1 text-right text-[11px] text-rose-300">
                  Chưa gửi được{{ e.m.error ? `: ${e.m.error}` : '' }}
                  <button
                    v-if="e.m.text"
                    type="button"
                    class="ml-1 inline-flex items-center gap-1 font-semibold underline"
                    @click="retry(e.m)"
                  >
                    <RotateCcw class="h-3 w-3" /> Soạn lại
                  </button>
                </p>
              </div>
              <button
                v-if="e.m.status !== 'sending'"
                type="button"
                class="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
                title="Trả lời, thả cảm xúc"
                aria-label="Tuỳ chọn tin nhắn"
                @click.stop="openMenu($event, e.m)"
              >
                <MoreHorizontal class="h-4 w-4" />
              </button>
            </div>
          </template>
        </div>
      </div>
      <button
        v-if="awayFromBottom"
        type="button"
        class="absolute right-3.5 bottom-3.5 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/90 bg-slate-900/95 text-slate-200 shadow-2xl transition hover:bg-slate-800 hover:text-sky-400"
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
      <p v-if="offline" class="mb-2 rounded-2xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
        {{ offline }}
      </p>
      <div
        v-if="messenger.replyingTo"
        class="mb-2 flex items-center gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs"
      >
        <Reply class="h-4 w-4 shrink-0 text-sky-400" />
        <div class="min-w-0 flex-1 border-l-2 border-sky-400 pl-2">
          <p class="truncate font-semibold text-sky-300">
            Trả lời {{ messenger.replyingTo.mine ? 'chính mình' : messenger.replyingTo.senderName }}
          </p>
          <p class="truncate text-slate-400">{{ messengerPreview(messenger.replyingTo) }}</p>
        </div>
        <button
          type="button"
          class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          aria-label="Bỏ trả lời tin này"
          @click="messenger.replyingTo = null"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      <div v-if="messenger.activeStaged.length" class="mb-2 flex gap-2 overflow-x-auto pt-1.5 pb-0.5">
        <div v-for="f in messenger.activeStaged" :key="f.id" class="relative shrink-0">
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
            @click="messenger.unstage(f.id)"
          >
            <X class="h-3 w-3" />
          </button>
        </div>
      </div>
      <div class="flex items-end gap-2 lg:gap-2.5">
        <div
          class="flex min-w-0 flex-1 items-end gap-0.5 rounded-[22px] border border-slate-700/75 bg-[#131d2b] px-1.5 py-1 transition focus-within:border-sky-500/75"
        >
          <input ref="fileRef" type="file" multiple class="hidden" @change="pickFiles" />
          <button
            type="button"
            :disabled="messenger.uploading"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/90 hover:text-sky-400"
            title="Đính kèm ảnh, video, tệp (tối đa 25 MB)"
            aria-label="Đính kèm tệp"
            @click="fileRef?.click()"
          >
            <Loader2 v-if="messenger.uploading" class="h-4.5 w-4.5 animate-spin text-sky-400" />
            <Paperclip v-else class="h-4.5 w-4.5" />
          </button>
          <textarea
            ref="inputRef"
            data-spin="one"
            v-model="draft"
            rows="1"
            placeholder="Nhắn tin..."
            aria-label="Nhắn tin"
            class="max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
            @keydown="onKeydown"
            @paste="onPaste"
          />
          <FacebookEmojiButton @pick="insertEmoji" />
        </div>
        <button
          type="button"
          :disabled="!canSend"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-90"
          :class="
            canSend
              ? 'bg-sky-500 text-white shadow-lg shadow-sky-500/30 hover:bg-sky-400'
              : 'cursor-not-allowed bg-slate-800/80 text-slate-500'
          "
          title="Gửi tin nhắn (Enter)"
          aria-label="Gửi"
          @click="submit"
        >
          <Send class="h-4.5 w-4.5" />
        </button>
      </div>
    </footer>

    <ZaloShareDialog v-if="sharing" v-bind="sharing" @close="sharing = null" />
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
            v-if="!menu.message.deleted"
            class="mb-2 flex justify-between rounded-xl border border-slate-800 bg-slate-950/85 p-1.5"
          >
            <button
              v-for="em in platform.reactions"
              :key="em"
              type="button"
              class="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-slate-800"
              :class="
                menu.message.reactions?.some((r) => r.mine && r.emoji === em)
                  ? 'bg-sky-500/25 ring-1 ring-sky-400/60'
                  : ''
              "
              :aria-label="`Thả ${em}`"
              @click="menuReact(em)"
            >
              <AppleEmoji :emoji="em" :size="menu.sheet ? 24 : 21" />
            </button>
          </div>
          <button
            v-if="!menu.message.deleted"
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menuReply"
          >
            <Reply class="h-4 w-4 text-sky-400" /> Trả lời tin này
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
            <Copy class="h-4 w-4 text-slate-300" /> Sao chép văn bản
          </button>
          <button
            v-if="isZalo && canShare(menu.message)"
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menuShare"
          >
            <Forward class="h-4 w-4 text-sky-400" /> Chia sẻ vào nhiều nhóm
          </button>
          <button
            v-if="menu.message.mine && !menu.message.deleted && menu.message.status !== 'failed'"
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-amber-300 transition hover:bg-amber-500/10"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menuRemove('all')"
          >
            <Undo2 class="h-4 w-4 shrink-0" /> Thu hồi với mọi người
          </button>
          <button
            v-if="isZalo"
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menuRemove('local')"
          >
            <EyeOff class="h-4 w-4 shrink-0 text-slate-300" /> Ẩn khỏi SUPER SONAI
          </button>
          <button
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium text-rose-400 transition hover:bg-rose-500/10"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="menuRemove(isZalo ? 'mine' : 'local')"
          >
            <Trash2 class="h-4 w-4 shrink-0" /> {{ isZalo ? 'Xóa chỉ ở phía tôi' : 'Xóa khỏi SUPER SONAI' }}
          </button>
        </div>
      </div>
      <div
        v-if="lightboxUrl"
        role="dialog"
        aria-label="Xem ảnh"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4"
        @click="lightboxUrl = ''"
      >
        <img :src="lightboxUrl" alt="Ảnh trong tin nhắn" referrerpolicy="no-referrer" class="max-h-full max-w-full object-contain" />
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
  </section>

  <section
    v-else
    class="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center"
  >
    <MessageCircle class="h-10 w-10 text-slate-600" />
    <p class="text-sm text-slate-400">Chọn một cuộc trò chuyện để đọc và trả lời.</p>
    <p class="max-w-sm text-xs text-slate-500">
      Mở xem ở đây người kia không thấy "đã xem". Muốn báo thì bấm hình con mắt.
    </p>
  </section>
</template>

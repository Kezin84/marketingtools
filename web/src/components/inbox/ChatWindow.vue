<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  AtSign,
  Ban,
  Bell,
  BellOff,
  CalendarClock,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  Forward,
  Image as ImageIcon,
  ImagePlus,
  Info,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  MoreHorizontal,
  MoreVertical,
  PanelLeftOpen,
  Paperclip,
  Pencil,
  Phone,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Reply,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Smile,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Type,
  User,
  Users,
  X,
  Zap,
} from 'lucide-vue-next';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import ChatAutoBar from '@/components/common/ChatAutoBar.vue';
import ChatTypeIcon from '@/components/common/ChatTypeIcon.vue';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramMediaGrid, { type MediaGridItem } from '@/components/common/TelegramMediaGrid.vue';
import ChatRichInput from '@/components/inbox/ChatRichInput.vue';
import CustomerCrmPanel from '@/components/inbox/CustomerCrmPanel.vue';
import ForwardMessageModal from '@/components/inbox/ForwardMessageModal.vue';
import FileBubble from '@/components/telegram/FileBubble.vue';
import MessageMeta from '@/components/telegram/MessageMeta.vue';
import PackModal from '@/components/telegram/PackModal.vue';
import StickerBubble from '@/components/telegram/StickerBubble.vue';
import StickerPanel from '@/components/telegram/StickerPanel.vue';
import TgSticker from '@/components/telegram/TgSticker.vue';
import VideoBubble from '@/components/telegram/VideoBubble.vue';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import ReminderModal from '@/components/inbox/ReminderModal.vue';
import TelegramProfileModal from '@/components/inbox/TelegramProfileModal.vue';
import {
  buildTelegramMediaUrl,
  buildUploadedMediaUrl,
  fetchChatReadReceipts,
  fetchGroupMembers,
  uploadMediaFiles,
} from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { useTelegramPresenceStore } from '@/stores/telegramPresence';
import { useTelegramStickersStore } from '@/stores/telegramStickers';
import { useToastStore } from '@/stores/toast';
import type {
  ConversationDoc,
  GroupMemberItem,
  MediaAttachment,
  MessageDoc,
  MessageMedia,
  MessageReactionItem,
  MessageReaderItem,
  OutboxReadStatusItem,
  QuickReplyDoc,
} from '@/types';
import { fadeIn, glideUp, useArrivals } from '@/utils/chatMotion';
import { dayKey, dayLabel, isBigEmoji, nameColor, sameRun } from '@/utils/chatLook';
import { dispatchWorkerCommand } from '@/utils/commands';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { stickerApi, type StickerItem } from '@/utils/telegramStickers';
import { extractPlainText, renderTelegramHtmlSafe } from '@/utils/telegramFormat';
import { MORE_REACTIONS, QUICK_REACTIONS } from '@/utils/composerEmojis';
import { formatDateTimeVN } from '@/utils/time';
// Thẻ icon động <tg-cemoji> trong nội dung tin nhắn
import '@/utils/stickerPlayer';

const router = useRouter();
const accountsStore = useAccountsStore();
const crmStore = useCrmStore();
const inboxStore = useInboxStore();
const authStore = useAuthStore();
const confirmModal = useConfirmStore();
const layoutStore = useLayoutStore();
const toast = useToastStore();
const presence = useTelegramPresenceStore();
const stickers = useTelegramStickersStore();

const scrollContainerRef = ref<HTMLDivElement | null>(null);
const messagesRef = ref<HTMLDivElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const richInputRef = ref<InstanceType<typeof ChatRichInput> | null>(null);

const draft = ref('');
const formatBarOpen = ref(false);
const attachments = ref<MediaAttachment[]>([]);
const replyingTo = ref<MessageDoc | null>(null);
const editingMessage = ref<MessageDoc | null>(null);
const forwardingMessages = ref<MessageDoc[]>([]);
const deletingMsgId = ref<number | null>(null);
const bulkDeleting = ref(false);
const sending = ref(false);
const uploading = ref(false);
const INITIAL_MESSAGE_LIMIT = 25;
const OLDER_MESSAGE_PAGE_SIZE = 25;
const loadingHistory = ref(false);
const loadingOlder = ref(false);
const hasMoreOlder = ref(true);
let olderLoadCooldownUntil = 0;
let preservingScrollForOlder = false;
const togglingMeta = ref(false);
const showCrmPanel = ref(false);
const showReminderModal = ref(false);
const autoFetchedChats = new Set<string>();

// Live read-receipts & "Ai đã xem" state for Main (Bên ngoài) chats
const liveReadStatus = ref<OutboxReadStatusItem | null>(null);
const loadingReadReceipts = ref(false);
const readersModalOpen = ref(false);
const readersModalMsgId = ref<number | null>(null);
const readersModalList = ref<MessageReaderItem[]>([]);
const loadingModalReaders = ref(false);
let readPollTimer: number | null = null;

// Telegram Reaction picker state
const reactingMsgId = ref<number | null>(null);
const emojiPickerOpen = ref(false);
const quickReplyManualOpen = ref(false);

function insertComposerEmoji(emoji: string) {
  richInputRef.value?.insertEmoji(emoji);
}

/** Bộ nhãn dán hoặc icon đang mở xem từ một tin nhắn */
const packView = ref<{ set: string; id: string } | null>(null);

function openStickerPack(msg: MessageDoc) {
  if (selectionMode.value || !msg.media?.set) return;
  packView.value = { set: msg.media.set, id: msg.media.docId || '' };
}

async function openEmojiPack(accountId: string, emojiId: string) {
  try {
    const set = await stickerApi.packOfEmoji(accountId, emojiId);
    if (set) packView.value = { set, id: emojiId };
  } catch (err) {
    if (!(err instanceof WorkerOutdatedError)) toast.error((err as Error).message);
  }
}

function pickFromPack(item: StickerItem) {
  packView.value = null;
  const isEmoji = inPackEmoji(item);
  if (!conv.value) return;
  if (stickers.isLocked(conv.value.accountId, item) && !(isEmoji && isSavedMessagesChat.value)) {
    toast.info(`Telegram chỉ cho nick có Premium gửi hình này, ${conv.value.accountNick} chưa có.`);
  } else if (isEmoji) {
    stickers.noteEmoji(conv.value.accountId, item);
    richInputRef.value?.insertCustomEmoji(item.id, item.alt);
  } else {
    stickers.noteSticker(conv.value.accountId, item);
    sendStickerItem(item, 'sticker');
  }
}
/** Icon động có khung 100x100, nhãn dán là 512 */
const inPackEmoji = (item: StickerItem): boolean => item.w > 0 && item.w <= 128 && item.h <= 128;

/** Tên gọi của tệp trong tin, dùng khi tin không có chữ */
function mediaLabel(msg: MessageDoc): string {
  const kind = msg.media?.kind || msg.mediaKind || '';
  const names: Record<string, string> = {
    photo: 'Ảnh',
    sticker: `${msg.media?.alt ? `${msg.media.alt} ` : ''}Nhãn dán`,
    gif: 'GIF',
    round: 'Video tròn',
    video: 'Video',
    voice: 'Tin thoại',
    audio: 'Bài nhạc',
    file: msg.media?.name || 'Tệp',
    document: 'Tệp',
  };
  return names[kind] || 'Tin nhắn';
}

// Telegram-style Scroll to Bottom & Jump-to-Message Spotlight state
const showScrollToBottom = ref(false);
const newMessagesWhileScrolledUp = ref(0);
let forceScrollToBottomOnce = true;
const highlightedMsgId = ref<number | null>(null);
let highlightClearTimer: number | null = null;
let activeJumpKey = '';

// Unified Message Action Menu (PC Floating Context Menu + Mobile Bottom Sheet) & Multi-Select
const mobileMenuOpen = ref(false);
const desktopHeaderMenuOpen = ref(false);
const activeMenuMsg = ref<MessageDoc | null>(null);
const activeMenuGroup = ref<MessageDoc[]>([]);
const menuMode = ref<'context' | 'sheet'>('context');
const menuPos = ref<{ x: number; y: number }>({ x: 0, y: 0 });
const menuExpandedReactions = ref(false);
const capturedSelectionText = ref('');

// Multi-select mode state
const selectionMode = ref(false);
const selectedMsgIds = ref<number[]>([]);

// Fullscreen Telegram Photo / Album Lightbox, Image Editor & Entity Profile Modal state
const lightboxItems = ref<MessageDoc[]>([]);
const lightboxIndex = ref(0);
const lightboxMsg = computed<MessageDoc | null>(
  () => lightboxItems.value[lightboxIndex.value] || null
);
const imageEditorOpen = ref(false);
const imageEditorUrl = ref('');
const imageEditorFileName = ref('photo.jpg');
const imageEditorTargetIndex = ref<number | 'edit_message'>('edit_message');
const profileViewerOpen = ref(false);
const profileViewerTarget = ref('');

function closeLightbox() {
  lightboxItems.value = [];
  lightboxIndex.value = 0;
}

function stepLightbox(delta: number) {
  if (lightboxItems.value.length <= 1) return;
  const len = lightboxItems.value.length;
  lightboxIndex.value = (lightboxIndex.value + delta + len) % len;
}

function openEntityProfile(target: string) {
  if (!conv.value || !target.trim()) return;
  profileViewerTarget.value = target.trim();
  profileViewerOpen.value = true;
}

function openImageEditorForEditingMessage() {
  if (!editingMessage.value) return;
  const replacement = attachments.value[0];
  if (replacement && replacement.kind === 'photo') {
    imageEditorUrl.value = uploadPreviewSrc(replacement);
    imageEditorFileName.value = replacement.originalName || 'photo.jpg';
  } else if (editingMessage.value.hasMedia && editingMessage.value.mediaKind === 'photo') {
    imageEditorUrl.value = telegramMediaSrc(editingMessage.value);
    imageEditorFileName.value = `msg-${editingMessage.value.telegramMsgId}.jpg`;
  } else {
    return;
  }
  imageEditorTargetIndex.value = 'edit_message';
  imageEditorOpen.value = true;
}

function openImageEditorForAttachment(idx: number) {
  const att = attachments.value[idx];
  if (!att || att.kind !== 'photo') return;
  imageEditorUrl.value = uploadPreviewSrc(att);
  imageEditorFileName.value = att.originalName || 'photo.jpg';
  imageEditorTargetIndex.value = idx;
  imageEditorOpen.value = true;
}

function startEditPhotoFromLightbox() {
  const msg = lightboxMsg.value;
  closeLightbox();
  if (!msg || !msg.isOutgoing) return;
  startEditMessage(msg);
  if (msg.mediaKind === 'photo') {
    openImageEditorForEditingMessage();
  }
}

async function handleImageEditorSave(file: File) {
  imageEditorOpen.value = false;
  uploading.value = true;
  try {
    const uploaded = await uploadMediaFiles([file]);
    if (uploaded.length === 0) return;
    if (imageEditorTargetIndex.value === 'edit_message' || editingMessage.value) {
      attachments.value = [uploaded[0]];
      toast.success('Đã áp dụng ảnh mới — bấm nút ✓ để cập nhật lên Telegram!');
    } else if (
      typeof imageEditorTargetIndex.value === 'number' &&
      attachments.value[imageEditorTargetIndex.value]
    ) {
      const next = [...attachments.value];
      next[imageEditorTargetIndex.value] = uploaded[0];
      attachments.value = next;
      toast.success('Đã cập nhật ảnh đính kèm.');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

/** Video tròn hiện riêng một kiểu nên không tính vào ảnh và video thường */
function isVisualMediaMsg(msg: MessageDoc): boolean {
  return Boolean(
    msg.hasMedia &&
      (msg.mediaKind === 'photo' || msg.mediaKind === 'video') &&
      msg.media?.kind !== 'round'
  );
}

const isGif = (msg: MessageDoc): boolean => msg.media?.kind === 'gif';

function hasBubbleText(msg: MessageDoc): boolean {
  return Boolean((msg.html || msg.text || '').trim());
}

interface DisplayChatEntry {
  key: string;
  /** Tin đầu và tin cuối trong một lượt nhắn liền của cùng một người */
  first: boolean;
  last: boolean;
  /** Có chữ khi đây là tin đầu tiên của một ngày */
  day: string;
  /** Nhãn dán, video tròn, tin toàn icon: hiện thẳng, không có bong bóng */
  bare: '' | 'sticker' | 'round' | 'emoji';
  widthPx: number;
  metaPx: number;
  messages: MessageDoc[];
  primaryMsg: MessageDoc;
  lastMsg: MessageDoc;
  isAlbum: boolean;
  isVisual: boolean;
  isPending: boolean;
  isFailed: boolean;
  allIds: number[];
  reactions: MessageReactionItem[];
  views: number | null;
  forwards: number | null;
  forwardFrom?: string;
  mediaItems: MediaGridItem[];
  renderedHtml: string;
  useFloatingTimestamp: boolean;
}

function formatViewCount(views: number): string {
  if (views >= 1_000_000) {
    return `${(views / 1_000_000).toFixed(views >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  }
  if (views >= 1_000) {
    return `${(views / 1_000).toFixed(views >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  }
  return String(views);
}

function formatViewsTooltip(views: number, forwards: number | null): string {
  const vText = `${views.toLocaleString('vi-VN')} lượt xem`;
  if (forwards && forwards > 0) {
    return `${vText} · ${forwards.toLocaleString('vi-VN')} lượt chuyển tiếp`;
  }
  return vText;
}

function canGroupIntoAlbum(group: MessageDoc[], next: MessageDoc): boolean {
  const first = group[0];
  const prev = group[group.length - 1];
  if (!isVisualMediaMsg(first) || !isVisualMediaMsg(next)) return false;
  if (isGif(first) || isGif(next)) return false;

  if (first.groupedId && next.groupedId) {
    return first.groupedId === next.groupedId;
  }

  // Fallback for cached messages before groupedId existed: same sender + within 4s + <=1 caption
  if (first.isOutgoing !== next.isOutgoing) return false;
  if ((first.senderId || '') !== (next.senderId || '')) return false;
  if (Math.abs(next.createdAt - prev.createdAt) > 4000) return false;
  if (Math.abs(next.telegramMsgId - prev.telegramMsgId) > 10) return false;
  const groupHasText = group.some((x) => hasBubbleText(x));
  if (groupHasText && hasBubbleText(next)) return false;
  return true;
}

const displayEntries = computed<DisplayChatEntry[]>(() => {
  const raw = inboxStore.messages;
  const groups: MessageDoc[][] = [];

  for (const m of raw) {
    const prevGroup = groups[groups.length - 1];
    if (prevGroup && prevGroup.length < 10 && canGroupIntoAlbum(prevGroup, m)) {
      prevGroup.push(m);
    } else {
      groups.push([m]);
    }
  }

  return groups.map((msgs, i) => {
    const isAlbum = msgs.length > 1;
    const isVisual = msgs.every((x) => isVisualMediaMsg(x));
    const primaryMsg = msgs.find((x) => hasBubbleText(x)) || msgs[0];
    const lastMsg = msgs[msgs.length - 1];
    const reactionSource = msgs.find((x) => (x.reactions?.length || 0) > 0) || primaryMsg;
    const reactions = reactionSource.reactions || [];
    const maxViews = msgs.reduce((max, x) => Math.max(max, Number(x.views || 0)), 0);
    const maxForwards = msgs.reduce((max, x) => Math.max(max, Number(x.forwards || 0)), 0);
    const views = maxViews > 0 ? maxViews : null;
    const forwards = maxForwards > 0 ? maxForwards : null;
    const mediaItems: MediaGridItem[] = isVisual
      ? msgs.map((x) => ({
          id: x.id,
          src: telegramMediaSrc(x),
          kind: x.mediaKind === 'video' ? 'video' : 'photo',
          alt: x.text || undefined,
          poster: telegramThumbSrc(x),
          duration: x.media?.duration,
          ratio: x.media?.w && x.media.h ? x.media.w / x.media.h : undefined,
        }))
      : [];
    const isPending = msgs.some((x) => x.pending);
    const isFailed = msgs.some((x) => x.failed);
    const renderedHtml = hasBubbleText(primaryMsg)
      ? renderTelegramHtmlSafe(primaryMsg.html || primaryMsg.text)
      : '';
    const useFloatingTimestamp =
      isVisual && !hasBubbleText(primaryMsg) && reactions.length === 0;

    const before = groups[i - 1]?.[0];
    const after = groups[i + 1]?.[0];
    const newDay = !before || dayKey(before.createdAt) !== dayKey(msgs[0].createdAt);
    const plainText = primaryMsg.text || '';
    const bare: DisplayChatEntry['bare'] =
      primaryMsg.mediaKind === 'sticker'
        ? 'sticker'
        : primaryMsg.media?.kind === 'round'
          ? 'round'
          : !primaryMsg.hasMedia &&
              !primaryMsg.replyToMsgId &&
              reactions.length === 0 &&
              typeof primaryMsg.forwardFrom !== 'string' &&
              isBigEmoji(plainText)
            ? 'emoji'
            : '';

    return {
      key: msgs.map((x) => x.viewKey || x.id).join('_'),
      first: newDay || !sameRun(before, msgs[0]),
      last: !after || !sameRun(lastMsg, after),
      day: newDay ? dayLabel(msgs[0].createdAt) : '',
      bare,
      widthPx: isVisual && !isAlbum ? mediaWidth(primaryMsg.media) : 0,
      // Chừa chỗ cuối dòng chữ cho giờ gửi và dấu tích
      metaPx:
        42 +
        (primaryMsg.isOutgoing ? 18 : 0) +
        (primaryMsg.editedAt ? 40 : 0) +
        (views ? 20 + formatViewCount(views).length * 7 : 0),
      messages: msgs,
      primaryMsg,
      lastMsg,
      isAlbum,
      isVisual,
      isPending,
      isFailed,
      allIds: msgs.map((x) => x.telegramMsgId),
      reactions,
      views,
      forwards,
      forwardFrom: msgs.find((x) => typeof x.forwardFrom === 'string')?.forwardFrom,
      mediaItems,
      renderedHtml,
      useFloatingTimestamp,
    };
  });
});

/** Khung ảnh theo đúng tỉ lệ, để lúc ảnh tải xong khung chat không bị giật */
function mediaWidth(media?: MessageMedia): number {
  if (!media?.w || !media.h) return 0;
  return Math.round(Math.max(190, Math.min(330, 380 * (media.w / media.h))));
}

function entryState(entry: DisplayChatEntry): '' | 'pending' | 'failed' | 'sent' | 'read' {
  if (!entry.primaryMsg.isOutgoing) return '';
  if (entry.isPending) return 'pending';
  if (entry.isFailed) return 'failed';
  return isOutgoingMsgRead(entry.lastMsg) ? 'read' : 'sent';
}

function metaOf(entry: DisplayChatEntry) {
  return {
    at: entry.lastMsg.createdAt,
    edited: Boolean(entry.primaryMsg.editedAt),
    views: entry.views ? formatViewCount(entry.views) : '',
    viewsTitle: entry.views ? formatViewsTooltip(entry.views, entry.forwards) : '',
    state: entryState(entry),
    canOpenReaders: conv.value?.chatType !== 'channel',
  };
}

/** Tin được trả lời, lấy từ các tin đang có trong khung chat */
const messagesById = computed(() => new Map(inboxStore.messages.map((m) => [m.telegramMsgId, m])));
function replySource(msg: MessageDoc): { name: string; color: string; text: string } {
  const source = msg.replyToMsgId ? messagesById.value.get(msg.replyToMsgId) : undefined;
  return {
    name: source?.senderName || '',
    color: source && !source.isOutgoing ? nameColor(source.senderId || source.senderName) : '',
    text: source
      ? getMessagePlainText(source) || mediaLabel(source)
      : msg.replyPreview || 'Tin nhắn cũ hơn',
  };
}
function jumpToReplied(msg: MessageDoc) {
  if (selectionMode.value || !msg.replyToMsgId) return;
  void jumpToMessage(msg.accountId, msg.chatId, msg.replyToMsgId);
}

const justArrived = useArrivals(
  () => inboxStore.activeConversationId || '',
  () => displayEntries.value.map((e) => e.key)
);

function isEntrySelected(entry: DisplayChatEntry): boolean {
  return entry.allIds.some((id) => selectedMsgIds.value.includes(id));
}

function toggleSelectEntry(entry: DisplayChatEntry) {
  const currentlySelected = isEntrySelected(entry);
  if (currentlySelected) {
    const removeSet = new Set(entry.allIds);
    selectedMsgIds.value = selectedMsgIds.value.filter((id) => !removeSet.has(id));
  } else {
    const merged = new Set([...selectedMsgIds.value, ...entry.allIds]);
    selectedMsgIds.value = Array.from(merged);
  }
}

function openAlbumLightbox(ev: MouseEvent, entry: DisplayChatEntry, startIdx = 0) {
  ev.stopPropagation();
  if (selectionMode.value) {
    toggleSelectEntry(entry);
    return;
  }
  lightboxItems.value = entry.messages;
  lightboxIndex.value = Math.max(0, Math.min(startIdx, entry.messages.length - 1));
}

// Long-press touch gesture support (mobile)
let longPressTimer: number | null = null;
let longPressTouchOrigin: { x: number; y: number } | null = null;
let suppressNextBubbleClickUntil = 0;

const selectedMessages = computed<MessageDoc[]>(() => {
  if (selectedMsgIds.value.length === 0) return [];
  const idSet = new Set(selectedMsgIds.value);
  return inboxStore.messages.filter((m) => idSet.has(m.telegramMsgId));
});

const singleEditableSelectedMsg = computed<MessageDoc | null>(() =>
  selectedMessages.value.length === 1 && selectedMessages.value[0].isOutgoing
    ? selectedMessages.value[0]
    : null
);

function enterSelectionMode(initialIds?: number | number[]) {
  closeMessageMenu();
  selectionMode.value = true;
  const list = Array.isArray(initialIds)
    ? initialIds
    : initialIds
      ? [initialIds]
      : [];
  if (list.length > 0) {
    selectedMsgIds.value = Array.from(new Set([...selectedMsgIds.value, ...list]));
  }
}

function exitSelectionMode() {
  selectionMode.value = false;
  selectedMsgIds.value = [];
}

function toggleSelectAllMessages() {
  if (selectedMsgIds.value.length === inboxStore.messages.length) {
    selectedMsgIds.value = [];
  } else {
    selectedMsgIds.value = inboxStore.messages.map((m) => m.telegramMsgId);
  }
}

function closeMessageMenu() {
  activeMenuMsg.value = null;
  activeMenuGroup.value = [];
  menuExpandedReactions.value = false;
  capturedSelectionText.value = '';
}

function computeClampedMenuPosition(clientX: number, clientY: number) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const menuW = 304;
  const menuH = 430;
  const pad = 12;
  const x = Math.max(pad, Math.min(clientX, vw - menuW - pad));
  const y = Math.max(pad, Math.min(clientY, vh - menuH - pad));
  return { x, y };
}

function openMessageMenu(
  msg: MessageDoc,
  pos?: { x: number; y: number },
  forceSheet = false,
  groupMessages?: MessageDoc[]
) {
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;
  const selText = typeof window !== 'undefined' ? window.getSelection?.()?.toString().trim() || '' : '';
  capturedSelectionText.value = selText;
  menuExpandedReactions.value = false;
  mobileMenuOpen.value = false;
  emojiPickerOpen.value = false;
  quickReplyManualOpen.value = false;

  if (forceSheet || isMobile) {
    menuMode.value = 'sheet';
  } else {
    menuMode.value = 'context';
    menuPos.value = computeClampedMenuPosition(pos?.x ?? 200, pos?.y ?? 200);
  }
  activeMenuMsg.value = msg;
  activeMenuGroup.value = groupMessages && groupMessages.length > 0 ? groupMessages : [msg];
}

function openMenuFromDotButton(ev: MouseEvent, entry: DisplayChatEntry) {
  ev.stopPropagation();
  const rect = (ev.currentTarget as HTMLElement | null)?.getBoundingClientRect();
  const x = rect ? (entry.primaryMsg.isOutgoing ? rect.left - 280 : rect.right + 6) : ev.clientX;
  const y = rect ? rect.top - 10 : ev.clientY;
  openMessageMenu(entry.primaryMsg, { x, y }, false, entry.messages);
}

function handleBubbleContextMenu(ev: MouseEvent, entry: DisplayChatEntry) {
  ev.preventDefault();
  if (selectionMode.value) {
    toggleSelectEntry(entry);
    return;
  }
  openMessageMenu(entry.primaryMsg, { x: ev.clientX, y: ev.clientY }, false, entry.messages);
}

function handleBubbleMouseDown(ev: MouseEvent) {
  // Prevent browser auto-scroll icon on middle-mouse click so middle-click opens Telegram tool menu cleanly
  if (ev.button === 1) {
    ev.preventDefault();
  }
}

function handleBubbleAuxClick(ev: MouseEvent, entry: DisplayChatEntry) {
  if (ev.button !== 1) return;
  ev.preventDefault();
  if (selectionMode.value) {
    toggleSelectEntry(entry);
    return;
  }
  openMessageMenu(entry.primaryMsg, { x: ev.clientX, y: ev.clientY }, false, entry.messages);
}

function handleBubbleTouchStart(ev: TouchEvent, entry: DisplayChatEntry) {
  cancelLongPress();
  const touch = ev.touches[0];
  if (!touch) return;
  longPressTouchOrigin = { x: touch.clientX, y: touch.clientY };
  longPressTimer = window.setTimeout(() => {
    longPressTimer = null;
    suppressNextBubbleClickUntil = Date.now() + 450;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(15);
    }
    if (selectionMode.value) {
      toggleSelectEntry(entry);
    } else {
      openMessageMenu(entry.primaryMsg, { x: touch.clientX, y: touch.clientY }, true, entry.messages);
    }
  }, 420);
}

function handleBubbleTouchMove(ev: TouchEvent) {
  if (!longPressTimer || !longPressTouchOrigin) return;
  const touch = ev.touches[0];
  if (!touch) return;
  const dx = Math.abs(touch.clientX - longPressTouchOrigin.x);
  const dy = Math.abs(touch.clientY - longPressTouchOrigin.y);
  if (dx > 10 || dy > 10) {
    cancelLongPress();
  }
}

function cancelLongPress() {
  if (longPressTimer) {
    window.clearTimeout(longPressTimer);
    longPressTimer = null;
  }
  longPressTouchOrigin = null;
}

function handleMessageRowClick(ev: MouseEvent, entry: DisplayChatEntry) {
  if (!selectionMode.value) return;
  const target = ev.target as HTMLElement | null;
  if (target?.closest('a, video, audio')) return;
  toggleSelectEntry(entry);
}

function handleMessageBubbleClick(ev: MouseEvent, entry: DisplayChatEntry) {
  if (Date.now() < suppressNextBubbleClickUntil) return;

  // Clicking any @username or tg://user?id=... mention inside a message opens its Telegram Profile!
  const target = ev.target as HTMLElement | null;
  const mentionEl = target?.closest('.tg-mention') as HTMLElement | null;
  if (mentionEl && !selectionMode.value) {
    ev.preventDefault();
    ev.stopPropagation();
    const uname = mentionEl.dataset.tgUsername;
    const uid = mentionEl.dataset.tgUserId;
    if (uname) openEntityProfile(`@${uname}`);
    else if (uid) openEntityProfile(uid);
    return;
  }

  const customEmoji = target?.closest('tg-cemoji');
  if (customEmoji && !selectionMode.value) {
    ev.stopPropagation();
    void openEmojiPack(entry.primaryMsg.accountId, customEmoji.getAttribute('emoji-id') || '');
    return;
  }

  if (selectionMode.value) {
    if (target?.closest('a, video, audio')) return;
    ev.stopPropagation();
    toggleSelectEntry(entry);
    return;
  }
  if (typeof window === 'undefined' || window.innerWidth >= 1024) return;
  if (target?.closest('a, button, video, audio, img, input, .tg-spoiler')) return;
  const sel = window.getSelection?.()?.toString().trim();
  if (sel) return;
  openMessageMenu(entry.primaryMsg, { x: ev.clientX, y: ev.clientY }, true, entry.messages);
}

function getMessagePlainText(msg: MessageDoc): string {
  const direct = (msg.text || '').trim();
  if (direct) return direct;
  return extractPlainText(msg.html || '').trim();
}

async function copyMessageText(msg: MessageDoc, overrideSelectedText = '') {
  const raw = overrideSelectedText.trim() || getMessagePlainText(msg);
  if (!raw) {
    toast.info('Tin nhắn này không có văn bản để sao chép.');
    return;
  }
  try {
    await navigator.clipboard.writeText(raw);
    toast.success(
      overrideSelectedText.trim()
        ? 'Đã sao chép đoạn chữ đang chọn.'
        : 'Đã sao chép nội dung tin nhắn.'
    );
  } catch {
    toast.error('Không thể sao chép vào clipboard.');
  }
}

async function copySelectedMessages() {
  const list = selectedMessages.value;
  if (list.length === 0) return;

  const textItems = list
    .map((m) => ({ msg: m, text: getMessagePlainText(m) }))
    .filter((item) => item.text.length > 0);

  if (textItems.length === 0) {
    toast.info('Các tin nhắn đã chọn không có nội dung văn bản.');
    return;
  }

  let output = '';
  if (textItems.length === 1) {
    output = textItems[0].text;
  } else {
    const uniqueSenders = new Set(
      textItems.map((i) => (i.msg.isOutgoing ? activeAccountNick.value || 'Bạn' : i.msg.senderName))
    );
    if (uniqueSenders.size <= 1) {
      output = textItems.map((i) => i.text).join('\n\n');
    } else {
      output = textItems
        .map((i) => {
          const name = i.msg.isOutgoing ? activeAccountNick.value || 'Bạn' : i.msg.senderName;
          return `${name}:\n${i.text}`;
        })
        .join('\n\n');
    }
  }

  try {
    await navigator.clipboard.writeText(output);
    toast.success(`Đã sao chép ${textItems.length} tin nhắn!`);
    exitSelectionMode();
  } catch {
    toast.error('Không thể sao chép vào clipboard.');
  }
}

async function askDeleteScope(count: number): Promise<{ confirmed: boolean; revoke: boolean }> {
  if (!conv.value) return { confirmed: false, revoke: true };
  const supportsOneSide =
    conv.value.chatType === 'private' || conv.value.chatType === 'group';
  const title = count > 1 ? `Xoá ${count} tin nhắn đã chọn?` : 'Xoá tin nhắn';
  const message =
    count > 1
      ? `Chọn phạm vi xoá ${count} tin nhắn đã chọn trên Telegram:`
      : 'Chọn phạm vi xoá tin nhắn này trên Telegram:';

  if (supportsOneSide) {
    const peerLabel =
      conv.value.chatType === 'private'
        ? conv.value.chatTitle
        : 'mọi người trong nhóm';
    const res = await confirmModal.askWithChoice({
      title,
      message,
      confirmText: count > 1 ? `Xoá (${count})` : 'Xoá tin nhắn',
      variant: 'danger',
      defaultChoice: 'both',
      choices: [
        {
          value: 'both',
          label: 'Xoá cho cả 2 bên',
          description: `Gỡ tin nhắn khỏi cả phía bạn và ${peerLabel}.`,
        },
        {
          value: 'me',
          label: 'Chỉ xoá 1 bên (phía mình)',
          description: 'Chỉ ẩn phía tài khoản của bạn, đối phương vẫn nhìn thấy.',
        },
      ],
    });
    return { confirmed: res.confirmed, revoke: res.choice === 'both' };
  }

  const ok = await confirmModal.ask({
    title,
    message:
      count > 1
        ? `Xác nhận xoá ${count} tin nhắn đã chọn trong "${conv.value.chatTitle}"?`
        : `Xác nhận xoá tin nhắn này trong "${conv.value.chatTitle}"?`,
    detail:
      'Trong Supergroup / Channel, Telegram luôn xoá tin nhắn cho mọi người (không hỗ trợ xoá 1 bên).',
    confirmText: count > 1 ? `Xoá (${count})` : 'Xoá tin nhắn',
    variant: 'danger',
  });
  return { confirmed: ok, revoke: true };
}

async function deleteSelectedMessages() {
  if (!conv.value || selectedMessages.value.length === 0) return;
  const ids = selectedMessages.value.map((m) => m.telegramMsgId);
  const { confirmed, revoke } = await askDeleteScope(ids.length);
  if (!confirmed) return;

  bulkDeleting.value = true;
  try {
    await dispatchWorkerCommand(
      'delete_message',
      {
        chatId: conv.value.chatId,
        messageIds: ids,
        revoke,
      },
      conv.value.accountId
    );
    for (const id of ids) {
      inboxStore.removeLocalMessage(conv.value.id, id);
      if (editingMessage.value?.telegramMsgId === id) {
        cancelEditMessage();
      }
    }
    toast.success(
      revoke
        ? `Đã xoá ${ids.length} tin nhắn cho cả 2 bên.`
        : `Đã xoá ${ids.length} tin nhắn ở phía bạn (1 bên).`
    );
    exitSelectionMode();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    bulkDeleting.value = false;
  }
}

function forwardSelectedMessages() {
  if (selectedMessages.value.length === 0) return;
  forwardingMessages.value = [...selectedMessages.value];
}

function editSingleSelectedMessage() {
  const msg = singleEditableSelectedMsg.value;
  exitSelectionMode();
  if (msg) startEditMessage(msg);
}

function handleMenuReaction(emoji: string) {
  const msg = activeMenuMsg.value;
  closeMessageMenu();
  if (msg) {
    void handleToggleReaction(msg, emoji);
  }
}

function handleMenuAction(
  action:
    | 'reply'
    | 'tag'
    | 'readers'
    | 'edit'
    | 'forward'
    | 'copy'
    | 'select'
    | 'delete'
    | 'pack'
    | 'gif'
) {
  const msg = activeMenuMsg.value;
  const groupMsgs = activeMenuGroup.value.length > 0 ? [...activeMenuGroup.value] : msg ? [msg] : [];
  const selSnippet = capturedSelectionText.value;
  closeMessageMenu();
  if (!msg) return;

  if (action === 'reply') {
    editingMessage.value = null;
    replyingTo.value = msg;
    void nextTick(() => richInputRef.value?.focus());
  } else if (action === 'tag') {
    tagMessageSender(msg);
  } else if (action === 'readers') {
    void openReadersModal(msg, true);
  } else if (action === 'edit') {
    startEditMessage(msg);
  } else if (action === 'forward') {
    forwardingMessages.value = groupMsgs;
  } else if (action === 'copy') {
    void copyMessageText(msg, selSnippet);
  } else if (action === 'pack') {
    openStickerPack(msg);
  } else if (action === 'gif' && msg.media?.docId) {
    void stickers.saveGif(
      msg.accountId,
      { id: msg.media.docId, chat: msg.chatId, msg: msg.telegramMsgId },
      true
    );
  } else if (action === 'select') {
    enterSelectionMode(groupMsgs.map((m) => m.telegramMsgId));
  } else if (action === 'delete') {
    void deleteMessageItems(groupMsgs);
  }
}

function handleGlobalKeydown(ev: KeyboardEvent) {
  if (lightboxMsg.value) {
    if (ev.key === 'Escape') {
      closeLightbox();
      return;
    }
    if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      stepLightbox(-1);
      return;
    }
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      stepLightbox(1);
      return;
    }
    return;
  }
  if (ev.key !== 'Escape') return;
  if (activeMenuMsg.value) {
    closeMessageMenu();
  } else if (desktopHeaderMenuOpen.value || mobileMenuOpen.value) {
    desktopHeaderMenuOpen.value = false;
    mobileMenuOpen.value = false;
  } else if (selectionMode.value) {
    exitSelectionMode();
  }
}

function handleMessagesScroll() {
  const el = scrollContainerRef.value;
  if (!el) return;
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  showScrollToBottom.value = distanceFromBottom > 160;
  if (distanceFromBottom < 80) {
    newMessagesWhileScrolledUp.value = 0;
  }

  // Lazy-load older messages progressively when scrolling near top of the chat
  if (
    el.scrollTop < 140 &&
    !forceScrollToBottomOnce &&
    !preservingScrollForOlder &&
    !loadingOlder.value &&
    !loadingHistory.value &&
    hasMoreOlder.value &&
    inboxStore.messages.length > 0 &&
    Date.now() >= olderLoadCooldownUntil
  ) {
    void loadOlderMessages();
  }
}

/** Trên điện thoại bảng nhãn dán đẩy khung chat lên, nên phải kéo lại xuống cuối */
watch(emojiPickerOpen, async () => {
  const el = scrollContainerRef.value;
  const atBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 80 : false;
  await nextTick();
  if (atBottom) scrollToBottom(false);
});

function scrollToBottom(smooth = true) {
  const el = scrollContainerRef.value;
  if (!el) return;
  el.scrollTo({
    top: el.scrollHeight,
    behavior: smooth ? 'smooth' : 'auto',
  });
  showScrollToBottom.value = false;
  newMessagesWhileScrolledUp.value = 0;
}

// @mention autocomplete state for groups
const mentionOpen = ref(false);
const mentionQuery = ref('');
const mentionActiveIdx = ref(0);
const remoteMembers = ref<GroupMemberItem[]>([]);
const loadingMembers = ref(false);
let mentionDebounceTimer: number | null = null;

const conv = computed(() => inboxStore.activeConversation);
const isSavedMessagesChat = computed(
  () =>
    Boolean(conv.value) &&
    conv.value!.chatId === accountsStore.getAccountById(conv.value!.accountId)?.telegramUserId
);

const activeAccountNick = computed(() => {
  if (!conv.value) return '';
  return accountsStore.getAccountById(conv.value.accountId)?.nick || conv.value.accountNick;
});
const isGroupChat = computed(() => Boolean(conv.value && conv.value.chatType !== 'private'));
const isMainChat = computed(() => Boolean(conv.value && !conv.value.archived));

const activeCrmCustomer = computed(() =>
  conv.value ? crmStore.getCustomer(conv.value.id) : null
);
const activeCrmTags = computed(() =>
  conv.value ? crmStore.getCustomerTags(conv.value.id) : []
);
const activeConvReminders = computed(() =>
  conv.value ? crmStore.getConvReminders(conv.value.id) : []
);
const activeConvDueCount = computed(() =>
  conv.value ? crmStore.getConvDueCount(conv.value.id) : 0
);
const hasCrmData = computed(
  () =>
    activeCrmTags.value.length > 0 ||
    Boolean(activeCrmCustomer.value?.phone) ||
    Boolean(activeCrmCustomer.value?.address) ||
    Boolean(activeCrmCustomer.value?.note || conv.value?.note) ||
    activeConvReminders.value.length > 0
);

const latestOutgoingMsg = computed<MessageDoc | null>(() => {
  for (let i = inboxStore.messages.length - 1; i >= 0; i--) {
    const m = inboxStore.messages[i];
    if (m.isOutgoing && !m.pending && !m.failed) {
      return m;
    }
  }
  return null;
});

const effectiveReadOutboxMaxId = computed(() =>
  Math.max(
    conv.value?.readOutboxMaxId || 0,
    liveReadStatus.value?.readOutboxMaxId || 0
  )
);

function isOutgoingMsgRead(msg: MessageDoc): boolean {
  if (!msg.isOutgoing) return false;
  if (!isMainChat.value) return true;
  if (effectiveReadOutboxMaxId.value > 0) {
    return msg.telegramMsgId <= effectiveReadOutboxMaxId.value;
  }
  return Boolean(
    conv.value?.lastMessageRead &&
      conv.value.lastMessageId &&
      msg.telegramMsgId <= conv.value.lastMessageId
  );
}

const latestOutgoingReaders = computed<MessageReaderItem[]>(() => {
  if (!conv.value || !isMainChat.value || !latestOutgoingMsg.value) return [];
  if (!isOutgoingMsgRead(latestOutgoingMsg.value)) return [];
  if (liveReadStatus.value && liveReadStatus.value.readers.length > 0) {
    return liveReadStatus.value.readers;
  }
  if (conv.value.chatType === 'private') {
    return [
      {
        id: conv.value.chatId,
        name: conv.value.chatTitle,
        username: conv.value.chatUsername || null,
        hasPhoto: conv.value.hasPhoto !== false,
        readAt: null,
      },
    ];
  }
  return [];
});

async function refreshChatReadReceipts(forceRefresh = false) {
  if (!conv.value || !isMainChat.value) {
    liveReadStatus.value = null;
    return;
  }
  const targetAcc = conv.value.accountId;
  const targetChat = conv.value.chatId;
  const msgId = latestOutgoingMsg.value?.telegramMsgId ?? conv.value.lastMessageId ?? null;

  loadingReadReceipts.value = true;
  try {
    const res = await fetchChatReadReceipts(targetAcc, targetChat, msgId, forceRefresh);
    if (conv.value?.accountId === targetAcc && conv.value?.chatId === targetChat && res) {
      liveReadStatus.value = res;
    }
  } finally {
    loadingReadReceipts.value = false;
  }
}

function refreshReadersModal() {
  if (!readersModalMsgId.value) return;
  const targetMsg =
    inboxStore.messages.find((m) => m.telegramMsgId === readersModalMsgId.value) ||
    latestOutgoingMsg.value;
  if (targetMsg) {
    void openReadersModal(targetMsg, true);
  }
}

async function openReadersModal(msg: MessageDoc, forceRefresh = false) {
  if (!conv.value || !isMainChat.value) return;
  readersModalMsgId.value = msg.telegramMsgId;
  readersModalOpen.value = true;

  // Use already-loaded readers immediately if matching latest outgoing msg
  if (
    !forceRefresh &&
    msg.telegramMsgId === latestOutgoingMsg.value?.telegramMsgId &&
    latestOutgoingReaders.value.length > 0
  ) {
    readersModalList.value = latestOutgoingReaders.value;
  } else {
    readersModalList.value = [];
  }

  loadingModalReaders.value = true;
  try {
    const res = await fetchChatReadReceipts(
      conv.value.accountId,
      conv.value.chatId,
      msg.telegramMsgId,
      forceRefresh
    );
    if (res) {
      if (msg.telegramMsgId === latestOutgoingMsg.value?.telegramMsgId) {
        liveReadStatus.value = res;
      }
      if (res.readers.length > 0) {
        readersModalList.value = res.readers;
      } else if (res.isRead && conv.value.chatType === 'private') {
        readersModalList.value = [
          {
            id: conv.value.chatId,
            name: conv.value.chatTitle,
            username: conv.value.chatUsername || null,
            hasPhoto: conv.value.hasPhoto !== false,
            readAt: null,
          },
        ];
      } else {
        readersModalList.value = [];
      }
    }
  } finally {
    loadingModalReaders.value = false;
  }
}

/** Merge remote Telegram group participants + recent message senders in this chat */
const mentionCandidates = computed<GroupMemberItem[]>(() => {
  if (!mentionOpen.value || !isGroupChat.value) return [];
  const map = new Map<string, GroupMemberItem>();

  // 1. Add recent message senders first (instant 0ms, always works even in hidden-member groups)
  for (let i = inboxStore.messages.length - 1; i >= 0; i--) {
    const m = inboxStore.messages[i];
    if (m.isOutgoing || !m.senderId) continue;
    if (!map.has(m.senderId)) {
      map.set(m.senderId, {
        id: m.senderId,
        name: m.senderName || `User ${m.senderId}`,
        username: m.senderUsername || null,
        hasPhoto: m.senderHasPhoto !== false,
      });
    }
  }

  // 2. Merge fetched Telegram participants
  for (const member of remoteMembers.value) {
    const existing = map.get(member.id);
    map.set(member.id, {
      ...existing,
      ...member,
      username: member.username || existing?.username || null,
    });
  }

  const q = mentionQuery.value.trim().toLowerCase();
  const all = Array.from(map.values());
  if (!q) return all.slice(0, 20);
  return all
    .filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q)
    )
    .slice(0, 20);
});

const allConvQuickReplies = computed(() => {
  if (!conv.value) return [];
  return inboxStore.quickReplies.filter(
    (q) => q.accountId === 'all' || q.accountId === conv.value!.accountId
  );
});

const draftPlainText = computed(() => extractPlainText(draft.value || ''));

const availableQuickReplies = computed(() => {
  if (!conv.value) return [];
  const plain = draftPlainText.value;
  if (plain.startsWith('/')) {
    const needle = plain.slice(1).trim().toLowerCase();
    return allConvQuickReplies.value.filter(
      (q) =>
        q.shortcut.toLowerCase().includes(needle) ||
        q.title.toLowerCase().includes(needle)
    );
  }
  if (quickReplyManualOpen.value) {
    return allConvQuickReplies.value;
  }
  return [];
});

watch(
  () => conv.value?.id,
  (newId) => {
    replyingTo.value = null;
    editingMessage.value = null;
    forwardingMessages.value = [];
    attachments.value = [];
    showCrmPanel.value = false;
    showReminderModal.value = false;
    mentionOpen.value = false;
    remoteMembers.value = [];
    liveReadStatus.value = null;
    readersModalOpen.value = false;
    showScrollToBottom.value = false;
    newMessagesWhileScrolledUp.value = 0;
    forceScrollToBottomOnce = !inboxStore.pendingJumpMsgId;
    loadingOlder.value = false;
    hasMoreOlder.value = true;
    olderLoadCooldownUntil = 0;
    preservingScrollForOlder = false;
    highlightedMsgId.value = null;
    if (highlightClearTimer) {
      window.clearTimeout(highlightClearTimer);
      highlightClearTimer = null;
    }
    mobileMenuOpen.value = false;
    desktopHeaderMenuOpen.value = false;
    closeLightbox();
    imageEditorOpen.value = false;
    profileViewerOpen.value = false;
    closeMessageMenu();
    exitSelectionMode();
    emojiPickerOpen.value = false;
    packView.value = null;
    quickReplyManualOpen.value = false;
    formatBarOpen.value = false;

    if (!newId || !conv.value) return;

    // Load live read receipts for Main (Bên ngoài) chats (0 Firestore reads)
    if (!conv.value.archived) {
      void refreshChatReadReceipts(false);
    }

    // Auto-mark read when opening an unread conversation (trừ khi đang xem ẩn)
    if (conv.value.unreadCount > 0 && inboxStore.isOpenedHidden(newId)) {
      inboxStore.keptUnread[newId] = conv.value.unreadCount;
    } else {
      inboxStore.dropKeptUnread(newId);
    }
    if (conv.value.unreadCount > 0 && !inboxStore.keptUnread[newId]) {
      dispatchWorkerCommand(
        'mark_read',
        { chatId: conv.value.chatId },
        conv.value.accountId
      ).catch(() => undefined);
    }

    // If jumping straight to a specific message (e.g. from Keyword Monitor), fetch around that msgId directly!
    if (inboxStore.pendingJumpMsgId) {
      autoFetchedChats.add(newId);
      void jumpToMessage(conv.value.accountId, conv.value.chatId, inboxStore.pendingJumpMsgId);
    } else if (!autoFetchedChats.has(newId)) {
      // Lazy-load only latest 25 messages from Telegram on first click; older messages load on scroll up
      autoFetchedChats.add(newId);
      void silentLoadHistory(conv.value.accountId, conv.value.chatId);
    }
  },
  { immediate: true }
);

const isViewingHidden = computed(() => Boolean(conv.value && inboxStore.keptUnread[conv.value.id]));

// Khách nhắn thêm trong lúc đang xem ẩn
watch(
  () => conv.value?.unreadCount || 0,
  (count) => {
    const id = conv.value?.id;
    if (id && inboxStore.keptUnread[id] && count > inboxStore.keptUnread[id]) {
      inboxStore.keptUnread[id] = count;
    }
  }
);

// Tin nhóm thường không được worker lưu nội dung, nên thấy hội thoại có tin mới mà khung chat chưa có
// thì tải lại từ Telegram (sau đó worker ghi trực tiếp tin của nhóm đang mở trong 15 phút).
let missingMsgTimer: number | undefined;
watch(
  () => [conv.value?.id, conv.value?.lastMessageId] as const,
  ([convId, lastId]) => {
    window.clearTimeout(missingMsgTimer);
    if (!convId || !lastId) return;
    missingMsgTimer = window.setTimeout(() => {
      const c = conv.value;
      if (!c || c.id !== convId || c.chatType === 'private' || c.lastMessageOut) return;
      if (loadingHistory.value || inboxStore.pendingJumpMsgId) return;
      if (inboxStore.messages.some((m) => m.telegramMsgId === lastId)) return;
      void silentLoadHistory(c.accountId, c.chatId);
    }, 1500);
  },
  { immediate: true }
);
onBeforeUnmount(() => window.clearTimeout(missingMsgTimer));

watch(
  () => [conv.value?.id, inboxStore.pendingJumpMsgId] as const,
  ([convId, jumpId]) => {
    if (!convId || !jumpId || !conv.value) return;
    void jumpToMessage(conv.value.accountId, conv.value.chatId, jumpId);
  }
);

watch(
  () => [inboxStore.messages.length, inboxStore.messages[inboxStore.messages.length - 1]?.id] as const,
  async ([newLen, newLastId], [oldLen, oldLastId]) => {
    const topBefore = scrollContainerRef.value?.scrollTop || 0;
    await nextTick();
    // Do NOT hijack scroll position while lazy-loading older messages or spotlighting a jump target
    if (
      preservingScrollForOlder ||
      loadingOlder.value ||
      inboxStore.pendingJumpMsgId ||
      highlightedMsgId.value
    ) {
      return;
    }
    const el = scrollContainerRef.value;
    if (el) {
      // Đang trượt dở thì chiều cao đo được bị lệch
      for (const a of messagesRef.value?.getAnimations() || []) a.finish();
      const lastMsg = inboxStore.messages[inboxStore.messages.length - 1];
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (forceScrollToBottomOnce) {
        el.scrollTop = el.scrollHeight;
        showScrollToBottom.value = false;
        newMessagesWhileScrolledUp.value = 0;
        if (newLen > 0) {
          forceScrollToBottomOnce = false;
          fadeIn(messagesRef.value);
        }
      } else if (newLastId && newLastId !== oldLastId) {
        if (distanceFromBottom < 180 || lastMsg?.isOutgoing) {
          el.scrollTop = el.scrollHeight;
          showScrollToBottom.value = false;
          newMessagesWhileScrolledUp.value = 0;
          if (newLen > (oldLen || 0)) glideUp(messagesRef.value, el.scrollTop - topBefore);
        } else if (newLen > (oldLen || 0)) {
          newMessagesWhileScrolledUp.value += Math.max(1, newLen - (oldLen || 0));
          showScrollToBottom.value = true;
        }
      }
    }
    if (conv.value && !conv.value.archived && latestOutgoingMsg.value) {
      void refreshChatReadReceipts(false);
    }
  }
);

readPollTimer = window.setInterval(() => {
  if (!document.hidden && conv.value && !conv.value.archived && latestOutgoingMsg.value) {
    void refreshChatReadReceipts(false);
  }
}, 20_000);

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
});

onBeforeUnmount(() => {
  if (readPollTimer) window.clearInterval(readPollTimer);
  if (highlightClearTimer) window.clearTimeout(highlightClearTimer);
  cancelLongPress();
  window.removeEventListener('keydown', handleGlobalKeydown);
});

async function focusAndSpotlightEntry(targetMsgId: number): Promise<boolean> {
  await nextTick();
  const matched = displayEntries.value.find((e) => e.allIds.includes(targetMsgId));
  if (!matched) return false;

  forceScrollToBottomOnce = false;
  highlightedMsgId.value = targetMsgId;
  if (highlightClearTimer) window.clearTimeout(highlightClearTimer);
  highlightClearTimer = window.setTimeout(() => {
    highlightedMsgId.value = null;
    highlightClearTimer = null;
  }, 4000);

  await nextTick();
  const container = scrollContainerRef.value;
  const targetEl = container?.querySelector(
    `[data-entry-key="${CSS.escape(matched.key)}"]`
  ) as HTMLElement | null;
  if (targetEl) {
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Re-center once after media/layout paint settles
    window.setTimeout(() => {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      handleMessagesScroll();
    }, 180);
  }
  return true;
}

async function jumpToMessage(accountId: string, chatId: string, targetMsgId: number) {
  const convId = `${accountId}__${chatId}`;
  const key = `${convId}:${targetMsgId}`;
  if (activeJumpKey === key) return;
  activeJumpKey = key;

  try {
    // 1. Instant jump if message is already loaded in RAM
    if (await focusAndSpotlightEntry(targetMsgId)) {
      if (inboxStore.pendingJumpMsgId === targetMsgId) {
        inboxStore.pendingJumpMsgId = null;
      }
      return;
    }

    // 2. Otherwise ask Worker to fetch latest + ~35 messages surrounding targetMsgId
    loadingHistory.value = true;
    const res = await dispatchWorkerCommand<{
      count?: number;
      conversationId?: string;
      conversation?: ConversationDoc;
      messages?: MessageDoc[];
    }>('fetch_history', { chatId, limit: 40, aroundMsgId: targetMsgId }, accountId, 30_000);

    if (res.conversation) {
      inboxStore.upsertLocalConversation(res.conversation);
    }
    inboxStore.restoreKeptUnread(convId);
    if (res.messages && res.messages.length > 0) {
      inboxStore.mergeLocalMessages(res.conversationId || convId, res.messages);
    }

    if (conv.value?.id === convId) {
      const found = await focusAndSpotlightEntry(targetMsgId);
      if (!found) {
        toast.info(`Không tìm thấy tin nhắn #${targetMsgId} (có thể đã bị xoá trên Telegram).`);
      }
    }
    if (inboxStore.pendingJumpMsgId === targetMsgId) {
      inboxStore.pendingJumpMsgId = null;
    }
  } catch (err) {
    toast.error(`Không tải được vị trí tin nhắn: ${(err as Error).message}`);
    if (inboxStore.pendingJumpMsgId === targetMsgId) {
      inboxStore.pendingJumpMsgId = null;
    }
  } finally {
    loadingHistory.value = false;
    if (activeJumpKey === key) activeJumpKey = '';
  }
}

async function silentLoadHistory(accountId: string, chatId: string) {
  loadingHistory.value = true;
  const targetConvId = `${accountId}__${chatId}`;
  try {
    const res = await dispatchWorkerCommand<{
      count?: number;
      hasMore?: boolean;
      conversationId?: string;
      conversation?: ConversationDoc;
      messages?: MessageDoc[];
    }>('fetch_history', { chatId, limit: INITIAL_MESSAGE_LIMIT }, accountId, 30_000);
    if (res.conversation) {
      inboxStore.upsertLocalConversation(res.conversation);
    }
    inboxStore.restoreKeptUnread(targetConvId);
    if (res.messages && res.messages.length > 0) {
      inboxStore.mergeLocalMessages(res.conversationId || targetConvId, res.messages);
    }
    if (conv.value?.id === targetConvId && res.hasMore === false) {
      hasMoreOlder.value = false;
    }
  } catch {
    // Allow retry if account was briefly offline
    autoFetchedChats.delete(targetConvId);
  } finally {
    loadingHistory.value = false;
  }
}

async function loadOlderMessages() {
  if (!conv.value || loadingOlder.value || loadingHistory.value || !hasMoreOlder.value) {
    return;
  }

  let oldestMsgId = Infinity;
  for (const m of inboxStore.messages) {
    if (!m.pending && typeof m.telegramMsgId === 'number' && m.telegramMsgId > 0) {
      if (m.telegramMsgId < oldestMsgId) {
        oldestMsgId = m.telegramMsgId;
      }
    }
  }
  if (!Number.isFinite(oldestMsgId) || oldestMsgId <= 1) {
    hasMoreOlder.value = false;
    return;
  }

  const targetConvId = conv.value.id;
  const accountId = conv.value.accountId;
  const chatId = conv.value.chatId;
  loadingOlder.value = true;

  try {
    const res = await dispatchWorkerCommand<{
      count?: number;
      hasMore?: boolean;
      conversationId?: string;
      messages?: MessageDoc[];
    }>(
      'fetch_history',
      { chatId, limit: OLDER_MESSAGE_PAGE_SIZE, beforeMsgId: oldestMsgId },
      accountId,
      25_000
    );

    if (conv.value?.id !== targetConvId) return;

    const incoming = res.messages || [];
    if (incoming.length > 0) {
      const el = scrollContainerRef.value;
      const prevScrollHeight = el ? el.scrollHeight : 0;
      const prevScrollTop = el ? el.scrollTop : 0;

      preservingScrollForOlder = true;
      inboxStore.mergeLocalMessages(targetConvId, incoming);
      await nextTick();

      if (el) {
        const delta = el.scrollHeight - prevScrollHeight;
        if (delta > 0) {
          el.scrollTop = prevScrollTop + delta;
        }
      }
      preservingScrollForOlder = false;
    }

    if (res.hasMore === false || incoming.length === 0) {
      hasMoreOlder.value = false;
    }
  } catch {
    olderLoadCooldownUntil = Date.now() + 4000;
  } finally {
    preservingScrollForOlder = false;
    loadingOlder.value = false;
  }
}

function telegramMediaSrc(m: MessageDoc): string {
  if (m.optimisticSrc && !m.editedAt) {
    return m.optimisticSrc;
  }
  return buildTelegramMediaUrl(
    m.accountId,
    m.chatId,
    m.telegramMsgId,
    authStore.idToken,
    m.editedAt
  );
}

/** Ảnh bìa của video, chỉ có khi worker đã gửi thông tin tệp */
function telegramThumbSrc(m: MessageDoc): string | undefined {
  if (!m.media?.thumb || m.media.kind === 'photo' || m.telegramMsgId < 0) return undefined;
  return `${buildTelegramMediaUrl(m.accountId, m.chatId, m.telegramMsgId, authStore.idToken, m.editedAt)}&thumb=1`;
}

function uploadPreviewSrc(att: MediaAttachment): string {
  return buildUploadedMediaUrl(att.filename, authStore.idToken);
}

function escapePlainToHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function applyQuickReply(qr: QuickReplyDoc) {
  const plain = draftPlainText.value;
  const replacingDraft = !plain.trim() || plain.startsWith('/');
  if (qr.content) {
    if (replacingDraft) {
      draft.value = qr.content;
    } else {
      const sep = plain.endsWith(' ') || plain.endsWith('\n') ? '' : ' ';
      draft.value = `${draft.value}${sep}${qr.content}`;
    }
  } else if (replacingDraft) {
    draft.value = '';
  }

  if (qr.attachments && qr.attachments.length > 0 && !editingMessage.value) {
    if (replacingDraft || attachments.value.length === 0) {
      attachments.value = qr.attachments.slice(0, 10).map((a) => ({ ...a }));
    } else {
      const existingIds = new Set(attachments.value.map((a) => a.id));
      const extras = qr.attachments.filter((a) => !existingIds.has(a.id)).map((a) => ({ ...a }));
      attachments.value = [...attachments.value, ...extras].slice(0, 10);
    }
  }

  quickReplyManualOpen.value = false;
  void nextTick(() => {
    richInputRef.value?.focus();
  });
}

function handleMentionChange(payload: { open: boolean; query: string }) {
  if (!isGroupChat.value || !conv.value || !payload.open) {
    mentionOpen.value = false;
    return;
  }
  mentionQuery.value = payload.query;
  mentionActiveIdx.value = 0;
  mentionOpen.value = true;

  if (mentionDebounceTimer) window.clearTimeout(mentionDebounceTimer);
  const targetAcc = conv.value.accountId;
  const targetChat = conv.value.chatId;
  const q = payload.query;
  mentionDebounceTimer = window.setTimeout(async () => {
    loadingMembers.value = true;
    try {
      const list = await fetchGroupMembers(targetAcc, targetChat, q);
      if (conv.value?.accountId === targetAcc && conv.value?.chatId === targetChat) {
        remoteMembers.value = list;
      }
    } finally {
      loadingMembers.value = false;
    }
  }, 180);
}

function handleMentionNav(action: 'up' | 'down' | 'select' | 'close') {
  if (!mentionOpen.value || mentionCandidates.value.length === 0) return;
  if (action === 'down') {
    mentionActiveIdx.value = (mentionActiveIdx.value + 1) % mentionCandidates.value.length;
  } else if (action === 'up') {
    mentionActiveIdx.value =
      (mentionActiveIdx.value - 1 + mentionCandidates.value.length) %
      mentionCandidates.value.length;
  } else if (action === 'select') {
    const target = mentionCandidates.value[mentionActiveIdx.value];
    if (target) insertMentionMember(target);
  } else if (action === 'close') {
    mentionOpen.value = false;
  }
}

function insertMentionMember(member: GroupMemberItem) {
  richInputRef.value?.insertMention(member);
  mentionOpen.value = false;
}

function tagMessageSender(msg: MessageDoc) {
  if (!msg.senderId) return;
  insertMentionMember({
    id: msg.senderId,
    name: msg.senderName || `User ${msg.senderId}`,
    username: msg.senderUsername || null,
    hasPhoto: msg.senderHasPhoto !== false,
  });
}

function triggerManualMention() {
  if (!isGroupChat.value) return;
  richInputRef.value?.triggerManualMention();
}

async function handleFileInput(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (files.length === 0) return;
  await uploadFiles(files);
}

async function uploadFiles(files: File[]) {
  uploading.value = true;
  try {
    const uploaded = await uploadMediaFiles(files);
    if (editingMessage.value) {
      // EditMessage replaces 1 media item per message
      attachments.value = uploaded.slice(0, 1);
      if (uploaded[0]) {
        toast.info(`Đã chọn tệp thay thế "${uploaded[0].originalName}" — bấm ✓ để lưu.`);
      }
    } else {
      attachments.value = [...attachments.value, ...uploaded].slice(0, 10);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
  }
}

function startEditMessage(msg: MessageDoc) {
  replyingTo.value = null;
  attachments.value = [];
  editingMessage.value = msg;
  draft.value = msg.html || (msg.text ? escapePlainToHtml(msg.text) : '');
  void nextTick(() => {
    richInputRef.value?.focus();
  });
}

function cancelEditMessage() {
  editingMessage.value = null;
  attachments.value = [];
  draft.value = '';
  formatBarOpen.value = false;
}

function getChosenEmoji(msg: MessageDoc): string | null {
  const chosen = (msg.reactions || []).find((r) => r.chosen);
  return chosen ? chosen.emoji : null;
}

function buildOptimisticReactions(
  current: MessageReactionItem[],
  nextEmoji: string | null
): MessageReactionItem[] {
  const list = current.map((r) => ({ ...r, recentPeerIds: [...(r.recentPeerIds || [])] }));
  // Decrement previously chosen emoji
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].chosen) {
      list[i].chosen = false;
      list[i].count = Math.max(0, list[i].count - 1);
      if (list[i].count === 0) list.splice(i, 1);
    }
  }
  if (nextEmoji) {
    const existing = list.find((r) => r.emoji === nextEmoji);
    if (existing) {
      existing.chosen = true;
      existing.count += 1;
    } else {
      list.push({ emoji: nextEmoji, count: 1, chosen: true, recentPeerIds: [] });
    }
  }
  return list;
}

async function handleToggleReaction(msg: MessageDoc, emoji: string) {
  if (!conv.value || reactingMsgId.value === msg.telegramMsgId) return;
  const prevReactions = msg.reactions || [];
  const currentlyChosen = prevReactions.some((r) => r.emoji === emoji && r.chosen);
  const targetEmoji = currentlyChosen ? null : emoji;

  closeMessageMenu();
  reactingMsgId.value = msg.telegramMsgId;

  // Instant optimistic feedback like native Telegram app
  inboxStore.patchLocalMessage(conv.value.id, msg.telegramMsgId, {
    reactions: buildOptimisticReactions(prevReactions, targetEmoji),
  });

  try {
    const res = await dispatchWorkerCommand<{
      reactions?: MessageReactionItem[];
    }>(
      'send_reaction',
      {
        chatId: conv.value.chatId,
        messageId: msg.telegramMsgId,
        emoji: targetEmoji,
      },
      conv.value.accountId
    );
    if (Array.isArray(res.reactions)) {
      inboxStore.patchLocalMessage(conv.value.id, msg.telegramMsgId, {
        reactions: res.reactions,
      });
    }
  } catch (err) {
    // Revert optimistic change on failure
    inboxStore.patchLocalMessage(conv.value.id, msg.telegramMsgId, {
      reactions: prevReactions,
    });
    toast.error((err as Error).message);
  } finally {
    reactingMsgId.value = null;
  }
}

async function deleteMessageItems(msgs: MessageDoc[]) {
  if (!conv.value || msgs.length === 0) return;
  const ids = msgs.map((m) => m.telegramMsgId);
  const { confirmed, revoke } = await askDeleteScope(ids.length);
  if (!confirmed) return;

  deletingMsgId.value = ids[0];
  try {
    await dispatchWorkerCommand(
      'delete_message',
      {
        chatId: conv.value.chatId,
        messageIds: ids,
        revoke,
      },
      conv.value.accountId
    );
    for (const id of ids) {
      inboxStore.removeLocalMessage(conv.value.id, id);
      if (editingMessage.value?.telegramMsgId === id) {
        cancelEditMessage();
      }
    }
    toast.success(
      ids.length > 1
        ? revoke
          ? `Đã xoá album (${ids.length} ảnh/video) cho cả 2 bên.`
          : `Đã xoá album (${ids.length} ảnh/video) ở phía bạn (1 bên).`
        : revoke
          ? 'Đã xoá tin nhắn cho cả 2 bên.'
          : 'Đã xoá tin nhắn ở phía bạn (1 bên).'
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deletingMsgId.value = null;
  }
}

const canSubmitComposer = computed(() => {
  const hasText = Boolean(draftPlainText.value.trim());
  if (editingMessage.value) {
    if (sending.value) return false;
    return Boolean(
      hasText ||
        attachments.value.length > 0 ||
        editingMessage.value.hasMedia
    );
  }
  // Normal send mode is 0ms optimistic & non-blocking — user can fire messages back-to-back seamlessly!
  return Boolean(hasText || attachments.value.length > 0);
});

let optimisticCounter = 0;

function dispatchOptimisticSend(params: {
  convId: string;
  accountId: string;
  accountNick: string;
  chatId: string;
  isMain: boolean;
  html: string;
  plainText: string;
  attachments: MediaAttachment[];
  replyToMsgId: number | null;
  replyPreview: string | null;
}) {
  const now = Date.now();
  const batchSeq = ++optimisticCounter;
  const atts = params.attachments;
  const optGroupId = atts.length > 1 ? `opt_album_${now}_${batchSeq}` : null;
  const retryPayload = {
    html: params.html,
    attachments: atts,
    replyToMsgId: params.replyToMsgId,
    replyPreview: params.replyPreview,
  };

  const optMsgs: MessageDoc[] =
    atts.length > 0
      ? atts.map((att, idx) => ({
          id: `opt_${now}_${batchSeq}_${idx}`,
          telegramMsgId: -(now * 10 + idx),
          accountId: params.accountId,
          chatId: params.chatId,
          senderId: null,
          senderName: params.accountNick || 'Bạn',
          senderHasPhoto: false,
          isOutgoing: true,
          text: idx === 0 ? params.plainText : '',
          html: idx === 0 ? params.html : '',
          mediaKind: att.kind,
          hasMedia: true,
          groupedId: optGroupId,
          replyToMsgId: idx === 0 ? params.replyToMsgId : null,
          replyPreview: idx === 0 ? params.replyPreview : null,
          createdAt: now + idx,
          pending: true,
          optimisticSrc: uploadPreviewSrc(att),
          retryPayload: idx === 0 ? retryPayload : undefined,
        }))
      : [
          {
            id: `opt_${now}_${batchSeq}_0`,
            telegramMsgId: -(now * 10),
            accountId: params.accountId,
            chatId: params.chatId,
            senderId: null,
            senderName: params.accountNick || 'Bạn',
            senderHasPhoto: false,
            isOutgoing: true,
            text: params.plainText,
            html: params.html,
            mediaKind: null,
            hasMedia: false,
            replyToMsgId: params.replyToMsgId,
            replyPreview: params.replyPreview,
            createdAt: now,
            pending: true,
            retryPayload,
          },
        ];

  const tempIds = optMsgs.map((m) => m.id);
  const snippet =
    params.plainText.trim().slice(0, 120) ||
    (atts.length > 1
      ? `[Album ${atts.length} ảnh/video]`
      : atts[0]
        ? `[${atts[0].kind}]`
        : '');

  // 1. Instant 0ms local bubble + crisp scroll to bottom
  inboxStore.appendOptimisticMessages(params.convId, optMsgs, snippet);
  void nextTick(() => scrollToBottom(false));

  // 2. Fire network send asynchronously without blocking further typing/sending
  void dispatchWorkerCommand<{
    sentMessages?: MessageDoc[];
  }>(
    'send_reply',
    {
      chatId: params.chatId,
      html: params.html,
      attachments: atts,
      replyToMsgId: params.replyToMsgId,
      replyPreview: params.replyPreview,
    },
    params.accountId
  )
    .then((res) => settleSent(params, tempIds, res.sentMessages))
    .catch((err) => settleFailed(params.convId, tempIds, err));
}

interface SendTarget {
  convId: string;
  accountId: string;
  accountNick: string;
  chatId: string;
  isMain: boolean;
}

function settleSent(target: SendTarget, tempIds: string[], sent?: MessageDoc[]) {
  // Đã rep thì không cần giấu nữa
  if (inboxStore.keptUnread[target.convId]) {
    inboxStore.dropKeptUnread(target.convId);
    dispatchWorkerCommand('mark_read', { chatId: target.chatId }, target.accountId).catch(
      () => undefined
    );
  }
  if (sent && sent.length > 0) {
    inboxStore.replaceOptimisticMessages(target.convId, tempIds, sent);
  } else {
    inboxStore.removeMessagesByDocIds(target.convId, tempIds);
  }
  if (target.isMain && conv.value?.id === target.convId) {
    window.setTimeout(() => void refreshChatReadReceipts(true), 1200);
  }
}

function settleFailed(convId: string, tempIds: string[], err: unknown) {
  const msg =
    err instanceof WorkerOutdatedError
      ? 'Cần cài gói mới trên điện thoại mới gửi được nhãn dán và GIF'
      : (err as Error).message || 'Gửi tin nhắn thất bại';
  inboxStore.markOptimisticFailed(convId, tempIds, msg);
  toast.error(msg);
}

function sendStickerItem(item: StickerItem, kind: 'sticker' | 'gif') {
  dispatchMediaSend(
    {
      kind,
      docId: item.id,
      set: item.set,
      alt: item.alt,
      w: item.w,
      h: item.h,
      thumb: item.thumb,
    },
    replyingTo.value?.telegramMsgId || null,
    replyingTo.value ? replyingTo.value.text || mediaLabel(replyingTo.value) : null
  );
  replyingTo.value = null;
}

/** Nhãn dán và GIF có sẵn trên Telegram, chỉ cần gửi mã chứ không tải lên */
function dispatchMediaSend(
  media: MessageMedia,
  replyToMsgId: number | null,
  replyPreview: string | null
) {
  if (!conv.value || !media.docId) return;
  const target: SendTarget = {
    convId: conv.value.id,
    accountId: conv.value.accountId,
    accountNick: activeAccountNick.value || conv.value.accountNick,
    chatId: conv.value.chatId,
    isMain: isMainChat.value,
  };
  const now = Date.now();
  const id = `opt_${now}_${++optimisticCounter}_0`;
  const isSticker = media.kind === 'sticker';
  inboxStore.appendOptimisticMessages(
    target.convId,
    [
      {
        id,
        telegramMsgId: -(now * 10 + (optimisticCounter % 10)),
        accountId: target.accountId,
        chatId: target.chatId,
        senderId: null,
        senderName: target.accountNick || 'Bạn',
        senderHasPhoto: false,
        isOutgoing: true,
        text: '',
        html: '',
        mediaKind: isSticker ? 'sticker' : 'video',
        hasMedia: true,
        media,
        replyToMsgId,
        replyPreview,
        createdAt: now,
        pending: true,
        retryPayload: { html: '', attachments: [], replyToMsgId, replyPreview, media },
      },
    ],
    isSticker ? `${media.alt || ''} Nhãn dán`.trim() : 'GIF'
  );
  void nextTick(() => scrollToBottom(false));
  stickerApi
    .send({
      account: target.accountId,
      chat: target.chatId,
      item: { id: media.docId, set: media.set },
      replyToMsgId,
      replyPreview,
    })
    .then((res) => settleSent(target, [id], res.sentMessages))
    .catch((err) => settleFailed(target.convId, [id], err));
}

function retryFailedEntry(entry: DisplayChatEntry) {
  if (!conv.value) return;
  const payload = entry.primaryMsg.retryPayload;
  const docIds = entry.messages.map((m) => m.id);
  inboxStore.removeMessagesByDocIds(conv.value.id, docIds);
  if (!payload) return;
  if (payload.media) {
    dispatchMediaSend(payload.media, payload.replyToMsgId, payload.replyPreview);
    return;
  }

  dispatchOptimisticSend({
    convId: conv.value.id,
    accountId: conv.value.accountId,
    accountNick: activeAccountNick.value || conv.value.accountNick,
    chatId: conv.value.chatId,
    isMain: isMainChat.value,
    html: payload.html,
    plainText: extractPlainText(payload.html),
    attachments: payload.attachments,
    replyToMsgId: payload.replyToMsgId,
    replyPreview: payload.replyPreview,
  });
}

function dismissFailedEntry(entry: DisplayChatEntry) {
  if (!conv.value) return;
  inboxStore.removeMessagesByDocIds(
    conv.value.id,
    entry.messages.map((m) => m.id)
  );
}

async function sendReply() {
  if (!conv.value) return;
  const hasText = Boolean(draftPlainText.value.trim());

  // Edit mode (supports editing text/caption AND replacing/editing photo/video/file!)
  if (editingMessage.value) {
    const replacement = attachments.value[0] || null;
    if (!hasText && !replacement && !editingMessage.value.hasMedia) {
      toast.error('Nội dung tin nhắn sau khi sửa không được để trống.');
      return;
    }
    sending.value = true;
    try {
      const edited = await dispatchWorkerCommand<{
        text?: string;
        html?: string;
        editedAt?: number;
        hasMedia?: boolean;
        mediaKind?: string | null;
        media?: MessageMedia;
      }>(
        'edit_message',
        {
          chatId: conv.value.chatId,
          messageId: editingMessage.value.telegramMsgId,
          html: hasText ? draft.value : '',
          replacementAttachment: replacement,
          hasExistingMedia: Boolean(editingMessage.value.hasMedia),
        },
        conv.value.accountId
      );
      inboxStore.patchLocalMessage(conv.value.id, editingMessage.value.telegramMsgId, {
        text: edited.text ?? draftPlainText.value,
        html: edited.html ?? (hasText ? draft.value : ''),
        editedAt: edited.editedAt ?? Date.now(),
        ...(edited.hasMedia !== undefined ? { hasMedia: edited.hasMedia } : {}),
        ...(edited.mediaKind !== undefined ? { mediaKind: edited.mediaKind } : {}),
        ...(edited.media || replacement ? { media: edited.media } : {}),
      });
      editingMessage.value = null;
      attachments.value = [];
      draft.value = '';
      formatBarOpen.value = false;
      richInputRef.value?.clearAndFocus();
      toast.success(
        replacement
          ? 'Đã thay ảnh/tệp và cập nhật tin nhắn trên Telegram!'
          : 'Đã cập nhật nội dung tin nhắn trên Telegram.'
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      sending.value = false;
    }
    return;
  }

  if (!hasText && attachments.value.length === 0) return;

  // Snapshot payload before clearing input instantaneously (0ms native Telegram feel!)
  const targetConv = conv.value;
  const htmlToSend = hasText ? draft.value : '';
  const plainText = draftPlainText.value;
  const attsToSend = [...attachments.value];
  const replyToMsgId = replyingTo.value?.telegramMsgId || null;
  const replyPreview = replyingTo.value
    ? replyingTo.value.text || mediaLabel(replyingTo.value)
    : null;

  // Clear input & restore focus in < 1ms
  richInputRef.value?.clearAndFocus();
  draft.value = '';
  attachments.value = [];
  replyingTo.value = null;
  formatBarOpen.value = false;
  emojiPickerOpen.value = false;
  quickReplyManualOpen.value = false;

  dispatchOptimisticSend({
    convId: targetConv.id,
    accountId: targetConv.accountId,
    accountNick: activeAccountNick.value || targetConv.accountNick,
    chatId: targetConv.chatId,
    isMain: isMainChat.value,
    html: htmlToSend,
    plainText,
    attachments: attsToSend,
    replyToMsgId,
    replyPreview,
  });
}

async function refreshHistory() {
  if (!conv.value) return;
  const targetConvId = conv.value.id;
  loadingHistory.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      count: number;
      hasMore?: boolean;
      conversationId?: string;
      messages?: MessageDoc[];
    }>(
      'fetch_history',
      { chatId: conv.value.chatId, limit: INITIAL_MESSAGE_LIMIT },
      conv.value.accountId
    );
    inboxStore.restoreKeptUnread(targetConvId);
    if (res.messages && res.messages.length > 0) {
      inboxStore.mergeLocalMessages(res.conversationId || conv.value.id, res.messages);
    }
    if (res.hasMore === false) {
      hasMoreOlder.value = false;
    }
    if (isMainChat.value) {
      void refreshChatReadReceipts(true);
    }
    toast.success(`Đã đồng bộ ${res.count || 0} tin nhắn mới nhất từ Telegram.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    loadingHistory.value = false;
  }
}

const isActiveConvForum = computed(() => {
  if (!conv.value || conv.value.chatType === 'private') return false;
  const list = accountsStore.dialogsByAccount[conv.value.accountId] || [];
  return Boolean(list.find((d) => d.id === conv.value!.chatId)?.isForum);
});

const isActiveConvWatched = computed(() => {
  if (!conv.value || conv.value.chatType === 'private') return false;
  const list = accountsStore.dialogsByAccount[conv.value.accountId] || [];
  return Boolean(list.find((d) => d.id === conv.value!.chatId)?.watchInbox);
});

async function toggleArchive() {
  if (!conv.value) return;
  togglingMeta.value = true;
  const c = conv.value;
  const next = !c.archived;
  inboxStore.patchLocalConversation(c.id, { archived: next, folderId: next ? 1 : 0 });
  try {
    await dispatchWorkerCommand(
      'archive_chat',
      { chatId: c.chatId, archived: next },
      c.accountId
    );
    toast.success(next ? 'Đã đưa vào Archive trên Telegram.' : 'Đã đưa ra ngoài Hộp thư chính.');
  } catch (err) {
    inboxStore.patchLocalConversation(c.id, { archived: Boolean(c.archived), folderId: c.archived ? 1 : 0 });
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function togglePin() {
  if (!conv.value) return;
  togglingMeta.value = true;
  const c = conv.value;
  const next = !c.pinned;
  inboxStore.patchLocalConversation(c.id, {
    pinned: next,
    pinnedOrder: next ? -Date.now() : null,
  });
  try {
    await dispatchWorkerCommand(
      'pin_chat',
      { chatId: c.chatId, pinned: next },
      c.accountId
    );
    toast.success(next ? 'Đã ghim cuộc trò chuyện trên Telegram.' : 'Đã bỏ ghim.');
  } catch (err) {
    inboxStore.patchLocalConversation(c.id, {
      pinned: Boolean(c.pinned),
      pinnedOrder: c.pinnedOrder ?? null,
    });
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function toggleMute() {
  if (!conv.value) return;
  togglingMeta.value = true;
  const c = conv.value;
  const next = !c.muted;
  inboxStore.patchLocalConversation(c.id, { muted: next });
  try {
    await dispatchWorkerCommand(
      'mute_chat',
      { chatId: c.chatId, muted: next },
      c.accountId
    );
    toast.success(
      next
        ? `Đã tắt thông báo cho "${c.chatTitle}" (đồng bộ lên Telegram).`
        : `Đã bật lại thông báo cho "${c.chatTitle}".`
    );
  } catch (err) {
    inboxStore.patchLocalConversation(c.id, { muted: Boolean(c.muted) });
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function markReadNow() {
  if (!conv.value) return;
  inboxStore.dropKeptUnread(conv.value.id);
  inboxStore.patchLocalConversation(conv.value.id, { unreadCount: 0 });
  try {
    await dispatchWorkerCommand('mark_read', { chatId: conv.value.chatId }, conv.value.accountId);
    toast.success('Đã đánh dấu đã đọc.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function markUnreadNow() {
  if (!conv.value) return;
  const c = conv.value;
  inboxStore.patchLocalConversation(c.id, { unreadCount: 1 });
  try {
    await dispatchWorkerCommand(
      'mark_unread',
      { chatId: c.chatId, unread: true },
      c.accountId
    );
    toast.info(`Đã đánh dấu chưa đọc "${c.chatTitle}".`);
  } catch (err) {
    inboxStore.patchLocalConversation(c.id, { unreadCount: 0 });
    toast.error((err as Error).message);
  }
}

async function toggleWatchActiveGroup() {
  if (!conv.value || conv.value.chatType === 'private') return;
  const c = conv.value;
  accountsStore.watchDialogs(c.accountId);
  const nextWatch = !isActiveConvWatched.value;
  try {
    await dispatchWorkerCommand(
      'set_watch_inbox',
      { chatId: c.chatId, watchInbox: nextWatch },
      c.accountId
    );
    toast.success(
      nextWatch
        ? `Đã bật theo dõi Inbox cho "${c.chatTitle}".`
        : `Đã tắt theo dõi Inbox cho "${c.chatTitle}".`
    );
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function goToComposerForActiveChat() {
  if (!conv.value) return;
  void router.push({
    path: '/composer',
    query: {
      accountId: conv.value.accountId,
      chatId: conv.value.chatId,
      chatTitle: conv.value.chatTitle,
      mode: 'native_schedule',
    },
  });
}

async function clearActiveChatHistory() {
  if (!conv.value) return;
  const c = conv.value;
  let revoke = false;
  if (c.chatType === 'private') {
    const res = await confirmModal.askWithChoice({
      title: 'Xoá lịch sử tin nhắn',
      message: `Xoá toàn bộ lịch sử tin nhắn với "${c.chatTitle}"?`,
      confirmText: 'Xoá lịch sử',
      variant: 'danger',
      defaultChoice: 'me',
      choices: [
        {
          value: 'me',
          label: 'Chỉ xoá 1 bên (phía mình)',
          description: 'Chỉ dọn sạch phía tài khoản bạn, đối phương vẫn giữ tin nhắn.',
        },
        {
          value: 'both',
          label: 'Xoá cho cả 2 bên',
          description: `Xoá sạch toàn bộ lịch sử trò chuyện phía cả bạn và ${c.chatTitle}.`,
        },
      ],
    });
    if (!res.confirmed) return;
    revoke = res.choice === 'both';
  } else {
    const ok = await confirmModal.ask({
      title: 'Xoá lịch sử tin nhắn',
      message: `Xoá toàn bộ lịch sử tin nhắn trong "${c.chatTitle}" ở phía tài khoản của bạn?`,
      confirmText: 'Xoá lịch sử',
      variant: 'danger',
    });
    if (!ok) return;
  }

  togglingMeta.value = true;
  try {
    await dispatchWorkerCommand(
      'clear_chat_history',
      { chatId: c.chatId, revoke },
      c.accountId
    );
    inboxStore.clearLocalMessages(c.id);
    toast.success(`Đã xoá lịch sử trò chuyện với "${c.chatTitle}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function blockActiveUser() {
  if (!conv.value || conv.value.chatType !== 'private') return;
  const c = conv.value;
  const ok = await confirmModal.ask({
    title: 'Chặn người dùng trên Telegram',
    message: `Bạn có chắc muốn chặn "${c.chatTitle}"?`,
    detail: 'Người này sẽ không thể nhắn tin hay gọi cho nick Telegram này nữa.',
    confirmText: 'Chặn người dùng',
    variant: 'danger',
  });
  if (!ok) return;

  togglingMeta.value = true;
  try {
    await dispatchWorkerCommand(
      'block_user',
      { chatId: c.chatId, blocked: true },
      c.accountId
    );
    toast.success(`Đã chặn "${c.chatTitle}" trên Telegram.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function deleteOrLeaveActiveChat() {
  if (!conv.value) return;
  const c = conv.value;
  let revoke = false;
  if (c.chatType === 'private') {
    const res = await confirmModal.askWithChoice({
      title: 'Xoá cuộc trò chuyện',
      message: `Xoá cuộc trò chuyện với "${c.chatTitle}" khỏi Telegram?`,
      confirmText: 'Xoá cuộc trò chuyện',
      variant: 'danger',
      defaultChoice: 'me',
      choices: [
        {
          value: 'me',
          label: 'Chỉ xoá 1 bên (phía mình)',
          description: 'Gỡ cuộc trò chuyện khỏi nick của bạn, đối phương vẫn còn tin nhắn.',
        },
        {
          value: 'both',
          label: 'Xoá cho cả 2 bên',
          description: `Xoá sạch toàn bộ cuộc trò chuyện ở cả phía bạn và ${c.chatTitle}.`,
        },
      ],
    });
    if (!res.confirmed) return;
    revoke = res.choice === 'both';
  } else {
    const kindLabel = c.chatType === 'channel' ? 'kênh' : 'nhóm';
    const ok = await confirmModal.ask({
      title: `Rời ${kindLabel} trên Telegram`,
      message: `Bạn có chắc muốn rời khỏi ${kindLabel} "${c.chatTitle}"?`,
      detail: `Tài khoản ${activeAccountNick.value} sẽ rời khỏi ${kindLabel} này ngay lập tức.`,
      confirmText: c.chatType === 'channel' ? 'Rời kênh' : 'Rời nhóm',
      variant: 'danger',
    });
    if (!ok) return;
  }

  togglingMeta.value = true;
  try {
    const res = await dispatchWorkerCommand<{ action?: string }>(
      'delete_or_leave_chat',
      { chatId: c.chatId, revoke },
      c.accountId
    );
    inboxStore.removeLocalConversation(c.id);
    toast.success(
      res.action === 'left'
        ? `Đã rời khỏi "${c.chatTitle}".`
        : `Đã xoá cuộc trò chuyện "${c.chatTitle}".`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}
</script>

<template>
  <div class="flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
    <!-- Empty State -->
    <div
      v-if="!conv"
      class="flex flex-1 flex-col items-center justify-center p-8 text-center text-slate-500"
    >
      <div class="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 ring-1 ring-slate-800">
        <Send class="h-7 w-7 text-sky-400" />
      </div>
      <h3 class="text-base font-semibold text-slate-200">Chọn một hội thoại để xem & trả lời</h3>
      <p class="mt-1.5 max-w-sm text-xs leading-relaxed">
        Toàn bộ chat bên ngoài, thư mục <b>Archived Chats</b>, ảnh đại diện & ảnh nhóm thật của cả 11 nick Telegram đều đồng bộ trực tiếp tại đây.
      </p>
      <div
        v-if="!layoutStore.inboxListOpen || layoutStore.accountRailHidden"
        class="mt-5 hidden flex-wrap items-center justify-center gap-2 lg:flex"
      >
        <button
          v-if="layoutStore.accountRailHidden"
          type="button"
          class="flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-500/40 hover:bg-slate-800 hover:text-sky-300"
          @click="layoutStore.accountRailHidden = false"
        >
          <Users class="h-4 w-4 text-sky-400" />
          <span>Mở cột tài khoản</span>
        </button>
        <button
          v-if="!layoutStore.inboxListOpen"
          type="button"
          class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-sky-500/20 transition hover:bg-sky-400"
          @click="layoutStore.inboxListOpen = true"
        >
          <PanelLeftOpen class="h-4 w-4" />
          <span>Mở danh sách hội thoại</span>
        </button>
      </div>
    </div>

    <!-- Active Chat -->
    <template v-else>
      <!-- Multi-Select Top Header Bar -->
      <header
        v-if="selectionMode"
        class="relative flex items-center justify-between gap-2 border-b border-sky-500/30 bg-slate-900 px-3 py-3 lg:px-5"
      >
        <div class="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 transition hover:bg-slate-800 hover:text-white"
            title="Hủy chọn nhiều tin (Esc)"
            @click="exitSelectionMode"
          >
            <X class="h-5 w-5" />
          </button>
          <div class="min-w-0">
            <h3 class="truncate text-sm font-bold text-white">
              Đã chọn {{ selectedMsgIds.length }} tin nhắn
            </h3>
            <p class="truncate text-[11px] text-slate-400">
              Nhấn vào từng tin nhắn để chọn hoặc bỏ chọn
            </p>
          </div>
        </div>

        <button
          type="button"
          class="shrink-0 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-sky-300 transition hover:bg-slate-800"
          @click="toggleSelectAllMessages"
        >
          {{
            selectedMsgIds.length === inboxStore.messages.length && inboxStore.messages.length > 0
              ? 'Bỏ chọn hết'
              : 'Chọn tất cả'
          }}
        </button>
      </header>

      <!-- Normal Chat Header -->
      <header
        v-else
        class="relative flex items-center justify-between gap-2 border-b border-black/25 bg-[#17212b] px-3 py-3 lg:px-5"
      >
        <div class="flex min-w-0 flex-1 items-center gap-2 lg:gap-2.5">
          <!-- Desktop Restore Controls when Left Panes are Collapsed -->
          <div
            v-if="!layoutStore.inboxListOpen"
            class="hidden shrink-0 items-center gap-1 lg:flex"
          >
            <button
              v-if="layoutStore.accountRailHidden"
              type="button"
              class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300"
              title="Mở lại cột tài khoản"
              @click="layoutStore.accountRailHidden = false"
            >
              <Users class="h-4 w-4" />
            </button>
            <button
              type="button"
              class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300"
              title="Mở lại danh sách hội thoại"
              @click="layoutStore.inboxListOpen = true"
            >
              <PanelLeftOpen class="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            class="-ml-1 flex h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded-xl px-1.5 text-slate-300 transition active:bg-slate-800 lg:hidden"
            title="Quay lại danh sách chat"
            @click="inboxStore.selectConversation(null)"
          >
            <ArrowLeft class="h-5 w-5 shrink-0" />
            <span
              v-if="inboxStore.otherUnreadCount > 0"
              class="flex min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1.5 py-[1px] text-[10px] font-bold leading-4 text-white shadow-sm shadow-red-500/40"
            >
              {{ inboxStore.otherUnreadCount > 99 ? '99+' : inboxStore.otherUnreadCount }}
            </span>
          </button>
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 text-left transition hover:opacity-90 lg:gap-3"
            title="Xem hồ sơ / thông tin hội thoại"
            @click="openEntityProfile(conv.chatId)"
          >
            <TelegramAvatar
              :account-id="conv.accountId"
              :entity-id="conv.chatId"
              :has-photo="conv.hasPhoto !== false"
              :name="conv.chatTitle"
              :fallback-color="conv.accountColor"
              size="md"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 lg:gap-2">
                <ChatTypeIcon :type="conv.chatType" :is-forum="isActiveConvForum" size="sm" />
                <h3 class="truncate text-sm font-bold text-white">{{ conv.chatTitle }}</h3>
                <span
                  class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  :style="{
                    backgroundColor: `${conv.accountColor || '#0ea5e9'}26`,
                    color: conv.accountColor || '#38bdf8',
                  }"
                >
                  {{ activeAccountNick }}
                </span>
                <span
                  v-if="conv.archived"
                  class="hidden shrink-0 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 sm:inline"
                >
                  Archive
                </span>
                <span
                  v-if="conv.muted"
                  class="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-300 lg:px-2"
                >
                  <BellOff class="h-2.5 w-2.5" />
                  <span class="hidden sm:inline">Tắt TB</span>
                </span>
              </div>
              <p class="truncate text-[11px] text-slate-400">
                <span
                  v-if="presence.activity.text"
                  :class="presence.activity.on ? 'text-emerald-400' : ''"
                  >{{ presence.activity.text }}</span
                >
                <template v-else>{{
                  isSavedMessagesChat
                    ? 'Tin tự lưu của nick này'
                    : conv.chatType === 'private'
                      ? 'Tin nhắn riêng (DM)'
                      : `Nhóm (${conv.chatType})`
                }}</template>
                <span v-if="conv.chatUsername && !isSavedMessagesChat"> · @{{ conv.chatUsername }}</span>
                <span v-if="conv.note" class="ml-1.5 inline-flex items-center gap-1 text-amber-300">
                  · <StickyNote class="inline h-3 w-3 shrink-0" /> {{ conv.note }}
                </span>
              </p>
            </div>
          </button>
        </div>

        <!-- Mobile Compact Header Controls -->
        <div class="relative flex shrink-0 items-center gap-1 lg:hidden">
          <button
            type="button"
            class="flex h-9 w-9 items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 disabled:opacity-50"
            title="Làm mới tin nhắn"
            :disabled="loadingHistory"
            @click="refreshHistory"
          >
            <RefreshCw class="h-4 w-4" :class="loadingHistory ? 'animate-spin text-sky-400' : ''" />
          </button>
          <button
            type="button"
            class="flex h-9 w-9 items-center justify-center rounded-xl text-slate-300 active:bg-slate-800"
            title="Tuỳ chọn hội thoại"
            @click.stop="mobileMenuOpen = !mobileMenuOpen"
          >
            <MoreVertical class="h-5 w-5" />
          </button>

          <!-- Mobile Dropdown Menu -->
          <div
            v-if="mobileMenuOpen"
            class="fixed inset-0 z-40 lg:hidden"
            @click="mobileMenuOpen = false"
          />
          <div
            v-if="mobileMenuOpen"
            class="absolute top-11 right-0 z-50 w-60 overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900 py-1.5 text-xs shadow-2xl"
          >
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              @click="mobileMenuOpen = false; openEntityProfile(conv.chatId)"
            >
              <User v-if="conv.chatType === 'private'" class="h-4 w-4 text-sky-400" />
              <Info v-else class="h-4 w-4 text-sky-400" />
              <span>{{ conv.chatType === 'private' ? 'Xem hồ sơ người dùng' : 'Thông tin nhóm / kênh' }}</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              :disabled="togglingMeta"
              @click="mobileMenuOpen = false; toggleMute()"
            >
              <BellOff v-if="conv.muted" class="h-4 w-4 text-rose-400" />
              <Bell v-else class="h-4 w-4 text-slate-400" />
              <span>{{ conv.muted ? 'Bật lại thông báo' : 'Tắt thông báo nhóm/chat' }}</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              :disabled="togglingMeta"
              @click="mobileMenuOpen = false; togglePin()"
            >
              <PinOff v-if="conv.pinned" class="h-4 w-4 text-sky-400" />
              <Pin v-else class="h-4 w-4 text-slate-400" />
              <span>{{ conv.pinned ? 'Bỏ ghim hội thoại' : 'Ghim lên đầu' }}</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              :disabled="togglingMeta"
              @click="mobileMenuOpen = false; toggleArchive()"
            >
              <ArchiveRestore v-if="conv.archived" class="h-4 w-4 text-amber-300" />
              <Archive v-else class="h-4 w-4 text-slate-400" />
              <span>{{ conv.archived ? 'Đưa ra ngoài (Unarchive)' : 'Chuyển vào Archive' }}</span>
            </button>
            <button
              v-if="conv.chatType !== 'private'"
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              @click="mobileMenuOpen = false; toggleWatchActiveGroup()"
            >
              <EyeOff v-if="isActiveConvWatched" class="h-4 w-4 text-amber-400" />
              <Eye v-else class="h-4 w-4 text-emerald-400" />
              <span>{{ isActiveConvWatched ? 'Tắt theo dõi Inbox nhóm' : 'Bật theo dõi Inbox nhóm' }}</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              @click="mobileMenuOpen = false; showCrmPanel = !showCrmPanel"
            >
              <Tag class="h-4 w-4 text-sky-400" />
              <span>Hồ sơ & Nhãn CRM khách</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              @click="mobileMenuOpen = false; showReminderModal = true"
            >
              <AlarmClock class="h-4 w-4 text-amber-400" />
              <span>Hẹn nhắc chăm khách</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-slate-200 active:bg-slate-800"
              @click="mobileMenuOpen = false; goToComposerForActiveChat()"
            >
              <CalendarClock class="h-4 w-4 text-indigo-400" />
              <span>Soạn & Hẹn giờ bài vào đây</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sky-300 active:bg-slate-800"
              @click="mobileMenuOpen = false; conv.unreadCount > 0 ? markReadNow() : markUnreadNow()"
            >
              <CheckCheck v-if="conv.unreadCount > 0" class="h-4 w-4" />
              <Mail v-else class="h-4 w-4" />
              <span>{{ conv.unreadCount > 0 ? 'Đánh dấu đã đọc' : 'Đánh dấu chưa đọc' }}</span>
            </button>
            <div class="my-1 border-t border-slate-800" />
            <button
              v-if="conv.chatType === 'private' || conv.chatType === 'group'"
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-amber-300 active:bg-amber-500/10"
              @click="mobileMenuOpen = false; clearActiveChatHistory()"
            >
              <Eraser class="h-4 w-4" />
              <span>Xoá lịch sử tin nhắn</span>
            </button>
            <button
              v-if="conv.chatType === 'private'"
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-rose-400 active:bg-rose-500/10"
              @click="mobileMenuOpen = false; blockActiveUser()"
            >
              <Ban class="h-4 w-4" />
              <span>Chặn người dùng</span>
            </button>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-rose-400 active:bg-rose-500/15"
              @click="mobileMenuOpen = false; deleteOrLeaveActiveChat()"
            >
              <Trash2 v-if="conv.chatType === 'private'" class="h-4 w-4" />
              <LogOut v-else class="h-4 w-4" />
              <span>
                {{
                  conv.chatType === 'private'
                    ? 'Xoá cuộc trò chuyện'
                    : conv.chatType === 'channel'
                      ? 'Rời kênh'
                      : 'Rời nhóm'
                }}
              </span>
            </button>
          </div>
        </div>

        <!-- Màn hẹp thì chỉ hiện biểu tượng để còn chỗ cho tên khách, ghim và lưu trữ nằm trong nút ⋮ -->
        <div class="hidden items-center gap-1.5 lg:flex">
          <button
            type="button"
            class="flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition disabled:opacity-50"
            :class="
              conv.muted
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-amber-300'
            "
            :title="conv.muted ? 'Bật lại thông báo cho nhóm/người này' : 'Tắt thông báo cho nhóm/người này (đồng bộ Telegram)'"
            :disabled="togglingMeta"
            @click="toggleMute"
          >
            <BellOff v-if="conv.muted" class="h-3.5 w-3.5" />
            <Bell v-else class="h-3.5 w-3.5" />
            <span class="hidden 2xl:inline">{{ conv.muted ? 'Đã tắt TB' : 'Tắt TB' }}</span>
          </button>
          <button
            type="button"
            class="hidden rounded-lg border border-slate-700/80 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-sky-300 disabled:opacity-50 2xl:block"
            :title="conv.pinned ? 'Bỏ ghim trên Telegram' : 'Ghim lên đầu trên Telegram'"
            :disabled="togglingMeta"
            @click="togglePin"
          >
            <PinOff v-if="conv.pinned" class="h-4 w-4 text-sky-400" />
            <Pin v-else class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="hidden rounded-lg border border-slate-700/80 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-amber-300 disabled:opacity-50 2xl:block"
            :title="conv.archived ? 'Đưa ra ngoài (Unarchive)' : 'Chuyển vào Archive trên Telegram'"
            :disabled="togglingMeta"
            @click="toggleArchive"
          >
            <ArchiveRestore v-if="conv.archived" class="h-4 w-4 text-amber-300" />
            <Archive v-else class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition"
            :class="
              showCrmPanel || hasCrmData
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800'
            "
            title="Nhãn CRM, địa chỉ giao hàng, SĐT & ghi chú khách"
            @click="showCrmPanel = !showCrmPanel"
          >
            <Tag class="h-3.5 w-3.5" />
            <span class="hidden 2xl:inline">CRM</span>
            <span
              v-if="activeCrmTags.length > 0"
              class="rounded-full bg-sky-500/30 px-1.5 text-[10px] font-bold"
            >
              {{ activeCrmTags.length }}
            </span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition"
            :class="
              activeConvDueCount > 0
                ? 'border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                : activeConvReminders.length > 0
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  : 'border-slate-700/80 text-slate-300 hover:bg-slate-800'
            "
            title="Đặt nhắc hẹn chăm khách (tự báo sang Bot Telegram)"
            @click="showReminderModal = true"
          >
            <AlarmClock class="h-3.5 w-3.5" :class="activeConvDueCount > 0 ? 'animate-pulse text-rose-400' : ''" />
            <span class="hidden 2xl:inline">Hẹn nhắc</span>
            <span
              v-if="activeConvReminders.length > 0"
              class="rounded-full px-1.5 text-[10px] font-bold"
              :class="activeConvDueCount > 0 ? 'bg-rose-500 text-white' : 'bg-amber-500/30 text-amber-200'"
            >
              {{ activeConvReminders.length }}
            </span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            title="Làm mới tin nhắn"
            :disabled="loadingHistory"
            @click="refreshHistory"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="loadingHistory ? 'animate-spin' : ''" />
            <span class="hidden 2xl:inline">Làm mới</span>
          </button>
          <button
            type="button"
            class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-sky-400"
            title="Đánh dấu đã đọc trên Telegram"
            @click="markReadNow"
          >
            <CheckCheck class="h-4 w-4" />
          </button>

          <!-- Desktop Chat Overflow Menu (⋮) with all Telegram Chat/Group Options -->
          <div class="relative">
            <button
              type="button"
              class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
              :class="desktopHeaderMenuOpen ? 'bg-slate-800 text-white' : ''"
              title="Thêm tuỳ chọn hội thoại (như app Telegram)"
              @click.stop="desktopHeaderMenuOpen = !desktopHeaderMenuOpen"
            >
              <MoreVertical class="h-4 w-4" />
            </button>

            <div
              v-if="desktopHeaderMenuOpen"
              class="fixed inset-0 z-40"
              @click="desktopHeaderMenuOpen = false"
            />
            <div
              v-if="desktopHeaderMenuOpen"
              class="absolute top-10 right-0 z-50 w-60 overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/95 p-1.5 text-xs font-medium shadow-2xl backdrop-blur-md"
              @click.stop
            >
              <button
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
                @click="desktopHeaderMenuOpen = false; openEntityProfile(conv.chatId)"
              >
                <User v-if="conv.chatType === 'private'" class="h-4 w-4 text-sky-400" />
                <Info v-else class="h-4 w-4 text-sky-400" />
                <span>{{ conv.chatType === 'private' ? 'Xem hồ sơ người dùng' : 'Thông tin nhóm / kênh' }}</span>
              </button>

              <button
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800 disabled:opacity-50 2xl:hidden"
                :disabled="togglingMeta"
                @click="desktopHeaderMenuOpen = false; togglePin()"
              >
                <PinOff v-if="conv.pinned" class="h-4 w-4 text-sky-400" />
                <Pin v-else class="h-4 w-4 text-sky-400" />
                <span>{{ conv.pinned ? 'Bỏ ghim hội thoại' : 'Ghim lên đầu' }}</span>
              </button>
              <button
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800 disabled:opacity-50 2xl:hidden"
                :disabled="togglingMeta"
                @click="desktopHeaderMenuOpen = false; toggleArchive()"
              >
                <ArchiveRestore v-if="conv.archived" class="h-4 w-4 text-amber-300" />
                <Archive v-else class="h-4 w-4 text-amber-300" />
                <span>{{ conv.archived ? 'Đưa ra ngoài (Unarchive)' : 'Chuyển vào Archive' }}</span>
              </button>

              <button
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
                @click="desktopHeaderMenuOpen = false; markUnreadNow()"
              >
                <Mail class="h-4 w-4 text-sky-400" />
                <span>Đánh dấu chưa đọc</span>
              </button>

              <button
                v-if="conv.chatType !== 'private'"
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
                @click="desktopHeaderMenuOpen = false; toggleWatchActiveGroup()"
              >
                <EyeOff v-if="isActiveConvWatched" class="h-4 w-4 text-amber-400" />
                <Eye v-else class="h-4 w-4 text-emerald-400" />
                <span>{{ isActiveConvWatched ? 'Tắt theo dõi Inbox nhóm' : 'Bật theo dõi Inbox nhóm' }}</span>
              </button>

              <button
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-slate-100 transition hover:bg-slate-800"
                @click="desktopHeaderMenuOpen = false; goToComposerForActiveChat()"
              >
                <CalendarClock class="h-4 w-4 text-indigo-400" />
                <span>Soạn & Hẹn giờ bài vào đây</span>
              </button>

              <div class="my-1 border-t border-slate-800" />

              <button
                v-if="conv.chatType === 'private' || conv.chatType === 'group'"
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-amber-300 transition hover:bg-amber-500/10"
                @click="desktopHeaderMenuOpen = false; clearActiveChatHistory()"
              >
                <Eraser class="h-4 w-4" />
                <span>Xoá lịch sử tin nhắn</span>
              </button>

              <button
                v-if="conv.chatType === 'private'"
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-rose-400 transition hover:bg-rose-500/10"
                @click="desktopHeaderMenuOpen = false; blockActiveUser()"
              >
                <Ban class="h-4 w-4" />
                <span>Chặn người dùng</span>
              </button>

              <button
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-rose-400 transition hover:bg-rose-500/15"
                @click="desktopHeaderMenuOpen = false; deleteOrLeaveActiveChat()"
              >
                <Trash2 v-if="conv.chatType === 'private'" class="h-4 w-4" />
                <LogOut v-else class="h-4 w-4" />
                <span>
                  {{
                    conv.chatType === 'private'
                      ? 'Xoá cuộc trò chuyện'
                      : conv.chatType === 'channel'
                        ? 'Rời kênh'
                        : 'Rời nhóm'
                  }}
                </span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <ChatAutoBar
        v-if="conv.chatType === 'private' && !isSavedMessagesChat && !selectionMode"
        platform="telegram"
        :account="conv.accountId"
        :chat="conv.chatId"
        :name="conv.chatTitle"
        :nick="activeAccountNick"
        :last-message="inboxStore.messages.at(-1)?.id"
      />

      <div
        v-if="isViewingHidden"
        class="flex shrink-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3.5 py-1.5 text-[11px] text-amber-200 lg:px-5"
      >
        <EyeOff class="h-3.5 w-3.5 shrink-0" />
        <span class="min-w-0 flex-1">
          {{
            conv.chatType === 'private'
              ? 'Đang xem ẩn, khách chưa thấy "đã xem". Rep là tự đánh dấu đã xem.'
              : 'Đang xem ẩn, chưa đánh dấu đã xem. Gửi tin là tự đánh dấu.'
          }}
        </span>
        <button
          type="button"
          class="shrink-0 rounded-lg border border-amber-500/40 px-2 py-1 font-semibold hover:bg-amber-500/20"
          @click="markReadNow"
        >
          Đánh dấu đã xem
        </button>
      </div>

      <!-- At-a-glance CRM Summary Bar (when collapsed & customer has tags/address/phone/reminders) -->
      <button
        v-if="!showCrmPanel && hasCrmData"
        type="button"
        class="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-slate-800 bg-slate-900/70 px-3.5 py-1.5 text-left text-[11px] transition hover:bg-slate-900 lg:px-5"
        title="Bấm để sửa Nhãn CRM, SĐT, địa chỉ giao hàng & nhắc hẹn"
        @click="showCrmPanel = true"
      >
        <span
          v-for="tag in activeCrmTags"
          :key="tag.id"
          class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold"
          :style="{ backgroundColor: `${tag.color}24`, color: tag.color }"
        >
          {{ tag.label }}
        </span>
        <span
          v-if="activeCrmCustomer?.phone"
          class="inline-flex items-center gap-1 text-slate-300"
        >
          <Phone class="h-3 w-3 text-emerald-400" />
          <span>{{ activeCrmCustomer.phone }}</span>
        </span>
        <span
          v-if="activeCrmCustomer?.address"
          class="inline-flex max-w-xs items-center gap-1 truncate text-slate-300"
        >
          <MapPin class="h-3 w-3 shrink-0 text-sky-400" />
          <span class="truncate">{{ activeCrmCustomer.address }}</span>
        </span>
        <span
          v-if="activeCrmCustomer?.note || conv.note"
          class="inline-flex max-w-xs items-center gap-1 truncate text-amber-200/90"
        >
          <StickyNote class="h-3 w-3 shrink-0 text-amber-400" />
          <span class="truncate">{{ activeCrmCustomer?.note || conv.note }}</span>
        </span>
        <span
          v-if="activeConvReminders.length > 0"
          class="ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
          :class="
            activeConvDueCount > 0
              ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40'
              : 'bg-amber-500/15 text-amber-300'
          "
        >
          <AlarmClock class="h-3 w-3" />
          <span>
            {{ formatDateTimeVN(activeConvReminders[0].dueAt) }} · {{ activeConvReminders[0].note }}
          </span>
        </span>
      </button>

      <!-- Expanded Mini CRM Panel (Tags + Phone + Fixed Delivery Address + Notes + Reminders) -->
      <CustomerCrmPanel
        v-if="showCrmPanel"
        :conv="conv"
        @close="showCrmPanel = false"
        @open-reminder="showReminderModal = true"
      />

      <!-- Messages Stream + Floating Scroll-to-Bottom Button -->
      <div class="relative min-h-0 flex-1 overflow-hidden">
        <div
          ref="scrollContainerRef"
          class="tg-chat-bg h-full overflow-x-hidden overflow-y-auto px-2.5 py-3 lg:px-5 lg:py-4"
          :data-tg-account="conv.accountId"
          @scroll="handleMessagesScroll"
          @click="closeMessageMenu(); mobileMenuOpen = false; emojiPickerOpen = false; quickReplyManualOpen = false; formatBarOpen = false"
        >
        <div ref="messagesRef" class="mx-auto max-w-[880px]">
        <div
          v-if="loadingHistory && inboxStore.messages.length === 0"
          class="late-in flex items-center justify-center gap-2 py-12 text-xs text-slate-400"
        >
          <Loader2 class="h-4 w-4 animate-spin text-sky-400" />
          <span>Đang tải tin nhắn trực tiếp từ Telegram...</span>
        </div>

        <div
          v-else-if="inboxStore.messages.length === 0"
          class="late-in py-12 text-center text-xs text-slate-500"
        >
          Chưa có tin nhắn nào. Bấm <b>Làm mới</b> ở góc trên để tải từ Telegram.
        </div>

        <!-- Top Lazy-Load Older Messages Indicator -->
        <div
          v-if="inboxStore.messages.length > 0"
          class="flex items-center justify-center py-1.5"
        >
          <div
            v-if="loadingOlder"
            class="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/90 px-3 py-1 text-[11px] text-slate-300"
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin text-sky-400" />
            <span>Đang tải thêm tin nhắn cũ...</span>
          </div>
          <button
            v-else-if="hasMoreOlder"
            type="button"
            class="rounded-full border border-slate-800/90 bg-slate-900/75 px-3 py-1 text-[11px] font-medium text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
            @click.stop="loadOlderMessages"
          >
            Tải thêm tin nhắn cũ
          </button>
          <span
            v-else
            class="text-[10.5px] text-slate-500"
          >
            Đã hiển thị toàn bộ lịch sử tin nhắn
          </span>
        </div>

        <template v-for="entry in displayEntries" :key="entry.key">
        <div v-if="entry.day" class="flex justify-center pt-3 pb-1">
          <span class="rounded-full bg-[#1e2c3a] px-3 py-1 text-xs font-medium text-slate-200">
            {{ entry.day }}
          </span>
        </div>
        <div
          :data-entry-key="entry.key"
          class="relative rounded-2xl transition-[background-color,box-shadow,padding] duration-300"
          :class="[
            entry.first ? 'mt-2.5' : 'mt-[3px]',
            entry.primaryMsg.isOutgoing ? 'origin-bottom-right' : 'origin-bottom-left',
            justArrived(entry.key) ? 'msg-in' : '',
            selectionMode ? 'cursor-pointer px-2 py-1 select-none' : '',
            highlightedMsgId && entry.allIds.includes(highlightedMsgId)
              ? 'bg-amber-500/20 px-2 py-1.5 ring-2 ring-inset ring-amber-400/80 shadow-lg shadow-amber-500/10'
              : selectionMode && isEntrySelected(entry)
                ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-500/30'
                : selectionMode
                  ? 'hover:bg-slate-800/35'
                  : '',
          ]"
          @click="handleMessageRowClick($event, entry)"
        >
          <div class="group flex items-end gap-2">
            <!-- Multi-Select Circular Checkbox (Left Column) -->
            <button
              v-if="selectionMode"
              type="button"
              class="mb-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition"
              :class="
                isEntrySelected(entry)
                  ? 'border-sky-400 bg-sky-500 text-white shadow-sm shadow-sky-500/30'
                  : 'border-slate-600 bg-slate-900/80 text-transparent'
              "
              @click.stop="toggleSelectEntry(entry)"
            >
              <Check class="h-3 w-3 stroke-[3]" />
            </button>

            <div
              class="flex min-w-0 flex-1 items-end gap-1.5 lg:gap-2"
              :class="entry.primaryMsg.isOutgoing ? 'justify-end' : 'justify-start'"
            >
              <!-- Nhắn liền nhau thì chỉ tin cuối có ảnh đại diện -->
              <template v-if="!entry.primaryMsg.isOutgoing">
                <span v-if="!entry.last" class="w-8 shrink-0" />
                <button
                  v-else-if="conv.chatType !== 'private' && entry.primaryMsg.senderId"
                  type="button"
                  class="shrink-0 cursor-pointer rounded-full transition hover:opacity-85 active:scale-95"
                  :title="`Xem hồ sơ ${entry.primaryMsg.senderName}`"
                  @click.stop="openEntityProfile(entry.primaryMsg.senderUsername ? `@${entry.primaryMsg.senderUsername}` : entry.primaryMsg.senderId)"
                >
                  <TelegramAvatar
                    :account-id="entry.primaryMsg.accountId"
                    :entity-id="entry.primaryMsg.senderId"
                    :has-photo="entry.primaryMsg.senderHasPhoto !== false"
                    :name="entry.primaryMsg.senderName"
                    :fallback-color="nameColor(entry.primaryMsg.senderId)"
                    size="sm"
                  />
                </button>
                <TelegramAvatar
                  v-else
                  :account-id="conv.accountId"
                  :entity-id="conv.chatId"
                  :has-photo="conv.hasPhoto !== false"
                  :name="conv.chatTitle"
                  :fallback-color="conv.accountColor"
                  size="sm"
                />
              </template>

              <!-- Clean 3-Dot Tool Trigger (Outgoing Left) -->
              <button
                v-if="entry.primaryMsg.isOutgoing && !selectionMode && !entry.isPending && !entry.isFailed"
                type="button"
                class="mb-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-800 hover:text-white active:bg-slate-800 lg:opacity-0 lg:group-hover:opacity-100"
                :class="activeMenuMsg?.telegramMsgId === entry.primaryMsg.telegramMsgId ? '!opacity-100 bg-slate-800 text-white' : ''"
                title="Tuỳ chọn tin nhắn (hoặc click chuột phải / chuột giữa)"
                @click="openMenuFromDotButton($event, entry)"
              >
                <Loader2 v-if="deletingMsgId && entry.allIds.includes(deletingMsgId)" class="h-3.5 w-3.5 animate-spin text-rose-400" />
                <MoreHorizontal v-else class="h-4 w-4" />
              </button>

              <div
                class="relative min-w-0 text-[15px] transition active:opacity-90 lg:active:opacity-100"
                :class="[
                  entry.primaryMsg.isOutgoing ? 'tg-out' : '',
                  entry.bare
                    ? `flex max-w-[82%] flex-col ${entry.primaryMsg.isOutgoing ? 'items-end' : 'items-start'}`
                    : 'overflow-hidden rounded-[14px] text-slate-100',
                  entry.bare
                    ? ''
                    : entry.isFailed
                      ? 'bg-rose-900/75 ring-1 ring-rose-500/50'
                      : entry.primaryMsg.isOutgoing
                        ? 'bg-[#2b5278]'
                        : 'bg-[#182533]',
                  !entry.bare && entry.last
                    ? entry.primaryMsg.isOutgoing
                      ? 'rounded-br-[4px]'
                      : 'rounded-bl-[4px]'
                    : '',
                  entry.bare
                    ? ''
                    : entry.isAlbum
                      ? 'w-[285px] max-w-[85%] sm:w-[332px] lg:w-[376px]'
                      : entry.isVisual
                        ? entry.widthPx
                          ? 'max-w-[82%]'
                          : 'w-min max-w-[285px] min-w-[220px] sm:max-w-[330px]'
                        : 'max-w-[82%] px-2.5 py-1.5 lg:max-w-[72%]',
                  entry.isPending ? 'opacity-85' : '',
                ]"
                :style="{
                  '--meta-w': `${entry.metaPx}px`,
                  ...(entry.widthPx ? { width: `${entry.widthPx}px` } : {}),
                }"
                @click="handleMessageBubbleClick($event, entry)"
                @contextmenu="handleBubbleContextMenu($event, entry)"
                @mousedown="handleBubbleMouseDown"
                @auxclick="handleBubbleAuxClick($event, entry)"
                @touchstart.passive="handleBubbleTouchStart($event, entry)"
                @touchmove.passive="handleBubbleTouchMove"
                @touchend="cancelLongPress"
                @touchcancel="cancelLongPress"
              >
                <!-- Tên người gửi, nguồn chuyển tiếp, tin được trả lời -->
                <div
                  v-if="(entry.first && !entry.primaryMsg.isOutgoing && conv.chatType !== 'private') || entry.primaryMsg.replyToMsgId || entry.forwardFrom !== undefined"
                  class="max-w-full"
                  :class="entry.isVisual ? 'px-2.5 pt-1.5 pb-1.5' : entry.bare ? 'mb-1 rounded-xl bg-[#182533]/90 px-2.5 py-1.5' : ''"
                >
                  <button
                    v-if="entry.first && !entry.primaryMsg.isOutgoing && conv.chatType !== 'private'"
                    type="button"
                    class="block max-w-full cursor-pointer truncate text-left text-[13px] leading-5 font-semibold hover:underline"
                    :style="{ color: nameColor(entry.primaryMsg.senderId || entry.primaryMsg.senderName) }"
                    :title="`Nhấn để tag ${entry.primaryMsg.senderUsername ? `@${entry.primaryMsg.senderUsername}` : entry.primaryMsg.senderName}`"
                    @click="tagMessageSender(entry.primaryMsg)"
                  >
                    {{ entry.primaryMsg.senderName }}
                  </button>

                  <p
                    v-if="entry.forwardFrom !== undefined"
                    class="flex items-center gap-1 text-[12px] font-medium text-[#8fd0ff]"
                    :class="entry.isVisual && !entry.primaryMsg.replyToMsgId ? '' : 'mb-0.5'"
                  >
                    <Forward class="h-3 w-3 shrink-0" />
                    <span class="min-w-0 break-words">{{
                      entry.forwardFrom ? `Chuyển tiếp từ ${entry.forwardFrom}` : 'Tin chuyển tiếp'
                    }}</span>
                  </p>

                  <button
                    v-if="entry.primaryMsg.replyToMsgId"
                    type="button"
                    class="block w-full max-w-full cursor-pointer overflow-hidden rounded-md border-l-[3px] border-[#8fd0ff] bg-white/[0.07] px-2 py-1 text-left text-[13px] leading-[18px] hover:bg-white/10"
                    :class="entry.isVisual || entry.bare ? '' : 'mt-0.5 mb-1'"
                    title="Tới tin được trả lời"
                    @click.stop="jumpToReplied(entry.primaryMsg)"
                  >
                    <span
                      v-if="replySource(entry.primaryMsg).name"
                      class="block truncate font-semibold text-[#8fd0ff]"
                      :style="{ color: replySource(entry.primaryMsg).color || undefined }"
                    >
                      {{ replySource(entry.primaryMsg).name }}
                    </span>
                    <span class="block truncate text-slate-300">
                      {{ replySource(entry.primaryMsg).text }}
                    </span>
                  </button>
                </div>

                <!-- Nhãn dán, video tròn, tin toàn icon -->
                <template v-if="entry.bare">
                  <StickerBubble
                    v-if="entry.bare === 'sticker'"
                    :msg="entry.primaryMsg"
                    :src="telegramMediaSrc(entry.primaryMsg)"
                    @open="openStickerPack(entry.primaryMsg)"
                  />
                  <VideoBubble
                    v-else-if="entry.bare === 'round'"
                    round
                    :src="telegramMediaSrc(entry.primaryMsg)"
                    :poster="telegramThumbSrc(entry.primaryMsg)"
                    :duration="entry.primaryMsg.media?.duration"
                    :class="selectionMode ? 'pointer-events-none' : ''"
                  />
                  <div
                    v-else
                    class="tg-html px-1 text-[44px] !leading-[1.3]"
                    v-html="entry.renderedHtml"
                  />
                </template>

                <!-- Ảnh, video, GIF, album -->
                <template v-else-if="entry.isVisual">
                  <div
                    v-if="isGif(entry.primaryMsg)"
                    class="relative w-full overflow-hidden bg-black/30"
                    :style="{ aspectRatio: Math.min(2.4, Math.max(0.7, (entry.primaryMsg.media?.w || 4) / (entry.primaryMsg.media?.h || 3))) }"
                  >
                    <TgSticker
                      v-if="entry.primaryMsg.media?.docId"
                      gif
                      :account="entry.primaryMsg.accountId"
                      :item="{ id: entry.primaryMsg.media.docId, chat: entry.primaryMsg.chatId, msg: entry.primaryMsg.telegramMsgId }"
                      :thumb="entry.primaryMsg.media.thumb"
                      class="tg-gif h-full w-full"
                    />
                    <span class="absolute top-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">
                      GIF
                    </span>
                  </div>
                  <VideoBubble
                    v-else-if="!entry.isAlbum && entry.primaryMsg.mediaKind === 'video'"
                    :src="telegramMediaSrc(entry.primaryMsg)"
                    :poster="telegramThumbSrc(entry.primaryMsg)"
                    :duration="entry.primaryMsg.media?.duration"
                    :w="entry.primaryMsg.media?.w"
                    :h="entry.primaryMsg.media?.h"
                    :class="selectionMode ? 'pointer-events-none' : ''"
                  >
                    <MessageMeta
                      v-if="entry.useFloatingTimestamp"
                      class="pointer-events-none absolute right-2 bottom-2 rounded-full bg-black/60 px-2 py-1 text-white"
                      v-bind="metaOf(entry)"
                    />
                  </VideoBubble>
                  <TelegramMediaGrid
                    v-else
                    :items="entry.mediaItems"
                    @select="(idx, _item, ev) => openAlbumLightbox(ev, entry, idx)"
                  />
                </template>

                <!-- Tin thoại, bài nhạc, tệp -->
                <template v-else-if="entry.primaryMsg.hasMedia">
                  <VoiceBubble
                    v-if="entry.primaryMsg.mediaKind === 'voice' || entry.primaryMsg.media?.kind === 'audio'"
                    :src="telegramMediaSrc(entry.primaryMsg)"
                    :duration="entry.primaryMsg.media?.duration"
                    :wave="entry.primaryMsg.media?.wave"
                    :name="entry.primaryMsg.media?.kind === 'audio' ? entry.primaryMsg.media.name || 'Bài nhạc' : undefined"
                    class="py-0.5"
                    :class="selectionMode ? 'pointer-events-none' : ''"
                  />
                  <FileBubble
                    v-else
                    :src="telegramMediaSrc(entry.primaryMsg)"
                    :name="entry.primaryMsg.media?.name"
                    :size="entry.primaryMsg.media?.size"
                    class="py-0.5"
                    :class="entry.renderedHtml ? 'mb-1' : ''"
                  />
                </template>

                <!-- Chữ và cảm xúc -->
                <div
                  v-if="!entry.bare && (entry.renderedHtml || entry.reactions.length > 0)"
                  :class="entry.isVisual ? 'px-2.5 pt-1.5 pb-1.5' : ''"
                >
                  <div
                    v-if="entry.renderedHtml"
                    class="tg-html"
                    :class="entry.reactions.length === 0 ? 'tg-meta-space' : ''"
                    v-html="entry.renderedHtml"
                  />
                  <div
                    v-if="entry.reactions.length > 0"
                    class="tg-meta-space flex flex-wrap items-center gap-1"
                    :class="entry.renderedHtml || !entry.isVisual ? 'mt-1' : ''"
                  >
                    <button
                      v-for="r in entry.reactions"
                      :key="r.emoji"
                      type="button"
                      :disabled="reactingMsgId === entry.primaryMsg.telegramMsgId"
                      class="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold transition active:scale-95 disabled:opacity-60"
                      :class="
                        r.chosen
                          ? 'bg-[#5288c1] text-white hover:bg-[#6297cf]'
                          : 'bg-white/10 text-slate-100 hover:bg-white/20'
                      "
                      :title="r.chosen ? `Bấm để bỏ ${r.emoji}` : `Thả ${r.emoji}`"
                      @click.stop="handleToggleReaction(entry.primaryMsg, r.emoji)"
                    >
                      <AppleEmoji :emoji="r.emoji" :size="16" />
                      <div
                        v-if="r.recentPeerIds && r.recentPeerIds.length > 0 && r.count <= 3"
                        class="flex items-center -space-x-1"
                      >
                        <TelegramAvatar
                          v-for="pid in r.recentPeerIds.slice(0, 3)"
                          :key="pid"
                          :account-id="conv.accountId"
                          :entity-id="pid"
                          :name="pid"
                          fallback-color="#334155"
                          size="xxs"
                          class="ring-1 ring-slate-900"
                        />
                      </div>
                      <span v-else-if="r.count > 0" class="text-[11px] leading-none">
                        {{ r.count }}
                      </span>
                    </button>
                  </div>
                </div>

                <!-- Giờ gửi và dấu tích -->
                <MessageMeta
                  v-if="entry.bare"
                  class="mt-0.5 rounded-full bg-black/55 px-2 py-1 text-white"
                  :class="entry.bare === 'sticker' ? '-mt-4' : ''"
                  v-bind="metaOf(entry)"
                  @readers="openReadersModal(entry.lastMsg, true)"
                />
                <MessageMeta
                  v-else-if="!entry.useFloatingTimestamp"
                  class="absolute right-2.5 bottom-[7px] text-white/55"
                  v-bind="metaOf(entry)"
                  @readers="openReadersModal(entry.lastMsg, true)"
                />
                <MessageMeta
                  v-else-if="entry.isAlbum || isGif(entry.primaryMsg) || entry.primaryMsg.mediaKind !== 'video'"
                  class="pointer-events-none absolute right-2 bottom-2 rounded-full bg-black/60 px-2 py-1 text-white"
                  v-bind="metaOf(entry)"
                />
              </div>

              <!-- Clean 3-Dot Tool Trigger (Incoming Right) -->
              <button
                v-if="!entry.primaryMsg.isOutgoing && !selectionMode"
                type="button"
                class="mb-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-800 hover:text-white active:bg-slate-800 lg:opacity-0 lg:group-hover:opacity-100"
                :class="activeMenuMsg?.telegramMsgId === entry.primaryMsg.telegramMsgId ? '!opacity-100 bg-slate-800 text-white' : ''"
                title="Tuỳ chọn tin nhắn (hoặc click chuột phải / chuột giữa)"
                @click="openMenuFromDotButton($event, entry)"
              >
                <Loader2 v-if="deletingMsgId && entry.allIds.includes(deletingMsgId)" class="h-3.5 w-3.5 animate-spin text-rose-400" />
                <MoreHorizontal v-else class="h-4 w-4" />
              </button>
            </div>
          </div>

          <!-- Retry / Dismiss Bar for Failed Optimistic Messages -->
          <div v-if="entry.isFailed" class="mt-1 flex items-center justify-end gap-1.5 text-[11px]">
            <span class="text-rose-400">Gửi thất bại</span>
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 font-semibold text-rose-200 ring-1 ring-rose-500/40 transition hover:bg-rose-500/30"
              @click="retryFailedEntry(entry)"
            >
              <RotateCcw class="h-3 w-3" />
              <span>Thử lại</span>
            </button>
            <button
              type="button"
              class="cursor-pointer rounded-full px-2 py-0.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              @click="dismissFailedEntry(entry)"
            >
              Huỷ
            </button>
          </div>

          <!-- Ảnh những người đã xem tin mới nhất của mình -->
          <div
            v-if="isMainChat && isGroupChat && latestOutgoingReaders.length > 0 && entry.primaryMsg.isOutgoing && latestOutgoingMsg && isOutgoingMsgRead(entry.lastMsg) && entry.messages.some((m) => m.id === latestOutgoingMsg?.id)"
            class="mt-1 flex justify-end"
          >
            <button
              type="button"
              class="flex cursor-pointer items-center gap-1.5 text-[11px] text-[#8a9bac] transition hover:text-slate-200"
              title="Xem ai đã xem và lúc nào"
              @click="openReadersModal(entry.lastMsg, true)"
            >
              <span>Đã xem</span>
              <span class="flex items-center -space-x-1">
                <TelegramAvatar
                  v-for="reader in latestOutgoingReaders.slice(0, 5)"
                  :key="reader.id"
                  :account-id="conv.accountId"
                  :entity-id="reader.id"
                  :has-photo="reader.hasPhoto"
                  :name="reader.name"
                  :fallback-color="nameColor(reader.id)"
                  size="xxs"
                  class="ring-1 ring-[#0e1621]"
                  :title="reader.name"
                />
              </span>
              <span v-if="latestOutgoingReaders.length > 5">
                +{{ latestOutgoingReaders.length - 5 }}
              </span>
            </button>
          </div>
        </div>
        </template>
        </div>
      </div>

        <!-- Telegram-style Floating Scroll to Bottom Button -->
        <button
          v-if="showScrollToBottom"
          type="button"
          class="absolute right-3.5 bottom-3.5 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/90 bg-slate-900/95 text-slate-200 shadow-2xl backdrop-blur transition hover:scale-105 hover:border-sky-500/60 hover:bg-slate-800 hover:text-sky-400 active:scale-95 lg:right-5 lg:bottom-4"
          title="Cuộn xuống tin nhắn mới nhất"
          @click="scrollToBottom(true)"
        >
          <span
            v-if="newMessagesWhileScrolledUp > 0"
            class="absolute -top-2 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-bold text-white shadow ring-2 ring-slate-950"
          >
            {{ newMessagesWhileScrolledUp > 99 ? '99+' : newMessagesWhileScrolledUp }}
          </span>
          <ArrowDown class="h-5 w-5" />
        </button>
      </div>

      <!-- Multi-Select Bottom Action Dock -->
      <div
        v-if="selectionMode"
        class="border-t border-sky-500/30 bg-[#0d1520]/95 px-3 pt-2.5 backdrop-blur-md lg:px-5 lg:py-3"
        style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              :disabled="selectedMessages.length === 0"
              class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-bold text-white shadow shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-40"
              @click="forwardSelectedMessages"
            >
              <Forward class="h-4 w-4" />
              <span>Chuyển tiếp ({{ selectedMessages.length }})</span>
            </button>

            <button
              type="button"
              :disabled="selectedMessages.length === 0"
              class="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-700 disabled:opacity-40"
              @click="copySelectedMessages"
            >
              <Copy class="h-4 w-4 text-sky-400" />
              <span>Sao chép</span>
            </button>

            <button
              v-if="singleEditableSelectedMsg"
              type="button"
              class="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25"
              @click="editSingleSelectedMessage"
            >
              <Pencil class="h-4 w-4" />
              <span>Sửa</span>
            </button>
          </div>

          <button
            type="button"
            :disabled="selectedMessages.length === 0 || bulkDeleting"
            class="flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-40"
            @click="deleteSelectedMessages"
          >
            <Loader2 v-if="bulkDeleting" class="h-4 w-4 animate-spin" />
            <Trash2 v-else class="h-4 w-4" />
            <span>Xóa ({{ selectedMessages.length }})</span>
          </button>
        </div>
      </div>

      <!-- Reply Input Area (Unified Telegram-style Capsule Dock for PC & Mobile) -->
      <div
        v-else
        class="relative border-t border-black/25 bg-[#17212b] px-2.5 pt-2 lg:px-4 lg:pt-2.5"
        style="padding-bottom: max(0.625rem, env(safe-area-inset-bottom))"
      >
        <!-- @Mention Autocomplete Popup for Groups -->
        <div
          v-if="mentionOpen && isGroupChat"
          class="absolute right-3 bottom-full left-3 z-20 mb-2 max-h-64 overflow-y-auto rounded-2xl border border-slate-700/90 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur"
        >
          <div class="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-sky-400">
            <span class="flex items-center gap-1.5">
              <AtSign class="h-3 w-3" />
              <span>Tag thành viên trong nhóm</span>
            </span>
            <Loader2 v-if="loadingMembers" class="h-3 w-3 animate-spin text-slate-400" />
          </div>

          <p
            v-if="!loadingMembers && mentionCandidates.length === 0"
            class="px-2.5 py-3 text-center text-xs text-slate-500"
          >
            Không tìm thấy thành viên khớp "{{ mentionQuery }}"
          </p>

          <button
            v-for="(member, idx) in mentionCandidates"
            :key="member.id"
            type="button"
            class="flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs transition"
            :class="
              idx === mentionActiveIdx
                ? 'bg-sky-500/20 text-white'
                : 'text-slate-200 hover:bg-slate-800'
            "
            @mousedown.prevent="insertMentionMember(member)"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <TelegramAvatar
                :account-id="conv.accountId"
                :entity-id="member.id"
                :has-photo="member.hasPhoto"
                :name="member.name"
                fallback-color="#334155"
                size="sm"
              />
              <div class="min-w-0 flex-1">
                <p class="truncate font-semibold">{{ member.name }}</p>
                <p class="truncate text-[11px] text-slate-400">
                  <span v-if="member.username" class="text-sky-400">@{{ member.username }}</span>
                  <span v-else class="text-slate-500">Tag theo tên ID</span>
                </p>
              </div>
            </div>
            <span
              v-if="member.isBot"
              class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
            >
              BOT
            </span>
          </button>
        </div>

        <!-- Quick Replies Popover (when typing / or tapping Quick Reply icon) -->
        <div
          v-if="availableQuickReplies.length > 0"
          class="absolute right-3 bottom-full left-3 z-20 mb-2 max-h-60 overflow-y-auto rounded-2xl border border-slate-700/90 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur"
        >
          <div class="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-sky-400">
            <span class="flex items-center gap-1.5">
              <Zap class="h-3 w-3" />
              <span>Mẫu trả lời nhanh (chạm để chèn)</span>
            </span>
            <button
              v-if="quickReplyManualOpen"
              type="button"
              class="rounded-md p-0.5 text-slate-400 hover:text-white"
              @click="quickReplyManualOpen = false"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
          <button
            v-for="qr in availableQuickReplies"
            :key="qr.id"
            type="button"
            class="flex w-full items-start justify-between gap-3 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-slate-800"
            @click="applyQuickReply(qr)"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-mono font-bold text-sky-300">/{{ qr.shortcut }}</span>
                <span class="font-medium text-slate-200">{{ qr.title }}</span>
                <span
                  v-if="qr.attachments && qr.attachments.length > 0"
                  class="inline-flex items-center gap-0.5 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300"
                >
                  <ImageIcon class="h-2.5 w-2.5" />
                  {{ qr.attachments.length }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-[11px] text-slate-400">
                {{ extractPlainText(qr.content) || (qr.attachments?.length ? `Album ${qr.attachments.length} ảnh/tệp` : '') }}
              </p>
            </div>
          </button>
        </div>

        <!-- Bảng Biểu cảm, Nhãn dán, GIF: điện thoại nằm trên ô nhập, máy tính nổi lên -->
        <StickerPanel
          v-if="emojiPickerOpen"
          :key="conv.accountId"
          :account="conv.accountId"
          :nick="activeAccountNick || conv.accountNick"
          :saved-chat="isSavedMessagesChat"
          class="z-20 mb-2 lg:absolute lg:right-3 lg:bottom-full lg:w-[440px]"
          @click.stop
          @emoji="insertComposerEmoji"
          @custom-emoji="richInputRef?.insertCustomEmoji($event.id, $event.alt)"
          @sticker="sendStickerItem($event, 'sticker')"
          @gif="sendStickerItem($event, 'gif')"
          @close="emojiPickerOpen = false"
        />

        <!-- Editing Message Banner (supports editing caption + editing/replacing photo/media!) -->
        <div
          v-if="editingMessage"
          class="mb-2 flex flex-wrap items-center gap-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs"
        >
          <img
            v-if="editingMessage.hasMedia && editingMessage.mediaKind === 'photo'"
            :src="telegramMediaSrc(editingMessage)"
            alt="Ảnh hiện tại"
            class="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-amber-400/40"
          />
          <Pencil v-else class="h-4 w-4 shrink-0 text-amber-400" />
          <div class="min-w-0 flex-1 border-l-2 border-amber-400 pl-2.5">
            <p class="font-semibold text-amber-300">
              {{
                editingMessage.hasMedia
                  ? `Chỉnh sửa ảnh/media #${editingMessage.telegramMsgId}`
                  : `Chỉnh sửa tin nhắn #${editingMessage.telegramMsgId}`
              }}
            </p>
            <p class="truncate text-slate-400">
              {{ editingMessage.text || (editingMessage.hasMedia ? 'Có thể sửa chữ, chỉnh sửa ảnh hoặc thay bằng ảnh khác' : '') }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              v-if="
                (editingMessage.hasMedia && editingMessage.mediaKind === 'photo') ||
                attachments[0]?.kind === 'photo'
              "
              type="button"
              class="flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/25"
              title="Xoay, lật, cắt, chỉnh sáng ảnh này"
              @click="openImageEditorForEditingMessage"
            >
              <SlidersHorizontal class="h-3.5 w-3.5" />
              <span>Sửa ảnh</span>
            </button>
            <button
              type="button"
              class="flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
              title="Chọn ảnh/video/tệp khác để thay thế (hoặc dán Ctrl+V)"
              @click="fileInputRef?.click()"
            >
              <ImagePlus class="h-3.5 w-3.5" />
              <span>{{ editingMessage.hasMedia ? 'Thay ảnh' : 'Đính ảnh' }}</span>
            </button>
            <button
              type="button"
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/80 hover:text-white"
              title="Hủy chỉnh sửa (Esc)"
              @click="cancelEditMessage"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Replying To Banner -->
        <div
          v-if="replyingTo"
          class="mb-2 flex items-center gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs"
        >
          <Reply class="h-4 w-4 shrink-0 text-sky-400" />
          <div class="min-w-0 flex-1 border-l-2 border-sky-400 pl-2.5">
            <p class="font-semibold text-sky-300">Trả lời {{ replyingTo.senderName }}</p>
            <p class="truncate text-slate-400">{{ replyingTo.text || mediaLabel(replyingTo) }}</p>
          </div>
          <button
            type="button"
            class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/80 hover:text-white"
            @click="replyingTo = null"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Pending Attachments Preview -->
        <div v-if="attachments.length > 0" class="no-scrollbar mb-2 flex items-center gap-2 overflow-x-auto pb-0.5">
          <span
            v-if="editingMessage"
            class="shrink-0 rounded-lg bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-300"
          >
            Ảnh/tệp thay thế mới:
          </span>
          <div
            v-for="(att, idx) in attachments"
            :key="att.id"
            class="group relative shrink-0 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950"
            :class="att.kind === 'photo' ? 'h-16 w-16' : 'flex items-center gap-2 py-2 pr-8 pl-2.5 text-xs'"
          >
            <img
              v-if="att.kind === 'photo'"
              :src="uploadPreviewSrc(att)"
              :alt="att.originalName"
              class="h-full w-full object-cover"
            />
            <template v-else>
              <Paperclip class="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span class="max-w-32 truncate text-slate-300">{{ att.originalName }}</span>
            </template>
            <button
              v-if="att.kind === 'photo'"
              type="button"
              class="absolute bottom-1 left-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-950/85 text-sky-300 shadow ring-1 ring-slate-700 transition hover:bg-sky-500 hover:text-white"
              title="Chỉnh sửa ảnh (xoay, cắt, ánh sáng)"
              @click="openImageEditorForAttachment(idx)"
            >
              <SlidersHorizontal class="h-3 w-3" />
            </button>
            <button
              type="button"
              class="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-950/85 text-slate-300 shadow ring-1 ring-slate-700 transition hover:bg-rose-500 hover:text-white"
              title="Gỡ tệp"
              @click="attachments.splice(idx, 1)"
            >
              <X class="h-3 w-3" />
            </button>
          </div>
        </div>

        <!-- Unified Capsule Input Bar + Circular Send Button -->
        <div class="flex items-end gap-2 lg:gap-2.5">
          <input
            ref="fileInputRef"
            type="file"
            multiple
            class="hidden"
            @change="handleFileInput"
          />

          <div
            class="relative flex min-w-0 flex-1 items-end gap-0.5 rounded-[22px] border border-transparent bg-[#0e1621] px-1.5 py-1 transition focus-within:border-[#5288c1]/70"
          >
            <!-- Attach Image / File -->
            <button
              type="button"
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/90 hover:text-sky-400 active:scale-95 disabled:opacity-45"
              title="Đính kèm ảnh/video/tệp (hoặc Ctrl+V để dán ảnh)"
              :disabled="uploading"
              @click="fileInputRef?.click()"
            >
              <Loader2 v-if="uploading" class="h-4.5 w-4.5 animate-spin text-sky-400" />
              <Paperclip v-else class="h-4.5 w-4.5" />
            </button>

            <!-- WYSIWYG Telegram Rich Input + Floating Format Toolkit (Bold, Italic, Underline, Strike, Spoiler, Code, Quote, Link) -->
            <ChatRichInput
              ref="richInputRef"
              v-model="draft"
              v-model:format-bar-open="formatBarOpen"
              :mention-open="mentionOpen && isGroupChat && mentionCandidates.length > 0"
              :placeholder="
                editingMessage
                  ? 'Chỉnh sửa tin nhắn...'
                  : isGroupChat
                    ? 'Nhắn tin tới nhóm...'
                    : 'Nhắn tin...'
              "
              @submit="sendReply"
              @escape="editingMessage && cancelEditMessage()"
              @paste-files="uploadFiles"
              @mention-change="handleMentionChange"
              @mention-nav="handleMentionNav"
            />

            <!-- Inline Right Actions inside Capsule -->
            <div class="flex shrink-0 items-center">
              <button
                type="button"
                class="flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95"
                :class="
                  formatBarOpen
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:bg-slate-800/90 hover:text-sky-300'
                "
                title="Định dạng chữ (Đậm, Nghiêng, Gạch chân, Gạch ngang, Spoiler, Mã, Trích dẫn, Link)"
                @mousedown.prevent
                @click.stop="emojiPickerOpen = false; quickReplyManualOpen = false; formatBarOpen = !formatBarOpen"
              >
                <Type class="h-4 w-4" />
              </button>

              <button
                v-if="allConvQuickReplies.length > 0"
                type="button"
                class="flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95"
                :class="
                  quickReplyManualOpen || draftPlainText.startsWith('/')
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:bg-slate-800/90 hover:text-amber-300'
                "
                title="Mẫu trả lời nhanh (/)"
                @click.stop="emojiPickerOpen = false; formatBarOpen = false; quickReplyManualOpen = !quickReplyManualOpen"
              >
                <Zap class="h-4 w-4" />
              </button>

              <button
                v-if="isGroupChat"
                type="button"
                class="flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95"
                :class="
                  mentionOpen
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:bg-slate-800/90 hover:text-sky-400'
                "
                title="Tag @ thành viên trong nhóm"
                @mousedown.prevent
                @click="triggerManualMention"
              >
                <AtSign class="h-4 w-4" />
              </button>

              <button
                type="button"
                class="flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95"
                :class="
                  emojiPickerOpen
                    ? 'bg-sky-500/20 text-amber-300'
                    : 'text-slate-400 hover:bg-slate-800/90 hover:text-amber-300'
                "
                title="Biểu cảm, nhãn dán, GIF"
                aria-label="Biểu cảm, nhãn dán, GIF"
                @click.stop="quickReplyManualOpen = false; formatBarOpen = false; emojiPickerOpen = !emojiPickerOpen"
              >
                <Smile class="h-4.5 w-4.5" />
              </button>
            </div>
          </div>

          <!-- Circular Telegram-Style Send / Save Button -->
          <button
            type="button"
            :disabled="!canSubmitComposer"
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all duration-150 active:scale-90"
            :class="
              !canSubmitComposer
                ? 'cursor-not-allowed bg-slate-800/80 text-slate-500'
                : editingMessage
                  ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/25 hover:bg-amber-400'
                  : 'cursor-pointer bg-[#5288c1] text-white hover:bg-[#6297cf]'
            "
            :title="editingMessage ? 'Lưu chỉnh sửa (Enter)' : 'Gửi tin nhắn (Enter)'"
            @click="sendReply"
          >
            <Loader2 v-if="sending" class="h-4.5 w-4.5 animate-spin" />
            <Check v-else-if="editingMessage" class="h-5 w-5 stroke-[2.5]" />
            <Send v-else class="h-4.5 w-4.5 -translate-x-[0.5px] translate-y-[0.5px]" />
          </button>
        </div>

        <!-- Subtle Desktop Keyboard Shortcuts Hint -->
        <div class="mt-1.5 hidden items-center justify-between px-3 text-[10.5px] text-slate-500 lg:flex">
          <span>Enter gửi · Shift+Enter xuống dòng · Bôi đen chữ (hoặc Ctrl+B/I/U/K) định dạng · Ctrl+V dán ảnh</span>
          <span>
            Gõ <code class="rounded bg-slate-800/80 px-1 text-slate-400">/</code> mẫu nhanh
            <template v-if="isGroupChat">
              · Gõ <code class="rounded bg-slate-800/80 px-1 text-slate-400">@</code> tag thành viên
            </template>
          </span>
        </div>
      </div>
    </template>

    <ForwardMessageModal
      :messages="forwardingMessages"
      @close="forwardingMessages = []"
      @done="exitSelectionMode"
    />

    <!-- Unified Telegram Message Tool Menu: PC Floating Context Menu + Mobile Bottom Sheet -->
    <Teleport to="body">
      <!-- PC Floating Context Menu (Right-click, Middle-click, or ⋯ button) -->
      <div
        v-if="activeMenuMsg && conv && menuMode === 'context'"
        class="fixed inset-0 z-50"
        @click="closeMessageMenu"
        @contextmenu.prevent="closeMessageMenu"
      >
        <div
          class="fixed w-[304px] overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/95 p-2 shadow-2xl backdrop-blur-md"
          :style="{ left: `${menuPos.x}px`, top: `${menuPos.y}px` }"
          @click.stop
        >
          <!-- Quick Reaction Strip -->
          <div class="mb-2 rounded-xl border border-slate-800 bg-slate-950/85 p-1.5">
            <div class="flex items-center justify-between gap-0.5">
              <button
                v-for="em in QUICK_REACTIONS"
                :key="em"
                type="button"
                class="flex h-8 w-8 items-center justify-center rounded-full transition hover:scale-125 hover:bg-slate-800"
                :class="
                  getChosenEmoji(activeMenuMsg) === em
                    ? 'bg-sky-500/25 ring-1 ring-sky-400/60'
                    : ''
                "
                :title="getChosenEmoji(activeMenuMsg) === em ? 'Bấm để bỏ react này' : `Thả ${em}`"
                @click="handleMenuReaction(em)"
              >
                <AppleEmoji :emoji="em" :size="21" />
              </button>
              <button
                type="button"
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-300 transition hover:bg-slate-700 hover:text-white"
                :title="menuExpandedReactions ? 'Thu gọn' : 'Thêm biểu cảm'"
                @click="menuExpandedReactions = !menuExpandedReactions"
              >
                <Plus
                  class="h-3.5 w-3.5 transition-transform"
                  :class="menuExpandedReactions ? 'rotate-45' : ''"
                />
              </button>
            </div>
            <div
              v-if="menuExpandedReactions"
              class="mt-1.5 grid grid-cols-6 gap-0.5 border-t border-slate-800 pt-1.5"
            >
              <button
                v-for="em in MORE_REACTIONS"
                :key="em"
                type="button"
                class="flex h-8 items-center justify-center rounded-lg transition hover:scale-110 hover:bg-slate-800"
                :class="
                  getChosenEmoji(activeMenuMsg) === em
                    ? 'bg-sky-500/25 ring-1 ring-sky-400/60'
                    : ''
                "
                @click="handleMenuReaction(em)"
              >
                <AppleEmoji :emoji="em" :size="21" />
              </button>
            </div>
          </div>

          <!-- Context Menu Action Items -->
          <div class="space-y-0.5 text-xs font-medium">
            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('reply')"
            >
              <Reply class="h-4 w-4 text-sky-400" />
              <span>Trả lời (Quote Reply)</span>
            </button>

            <button
              v-if="isGroupChat && !activeMenuMsg.isOutgoing && activeMenuMsg.senderId"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('tag')"
            >
              <AtSign class="h-4 w-4 text-emerald-400" />
              <span class="truncate">Tag @ {{ activeMenuMsg.senderName }}</span>
            </button>

            <button
              v-if="isMainChat && activeMenuMsg.isOutgoing && isOutgoingMsgRead(activeMenuMsg)"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('readers')"
            >
              <Eye class="h-4 w-4 text-sky-300" />
              <span>Xem ai đã xem</span>
            </button>

            <button
              v-if="capturedSelectionText || getMessagePlainText(activeMenuMsg)"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('copy')"
            >
              <Copy class="h-4 w-4 text-slate-300" />
              <span>{{ capturedSelectionText ? 'Sao chép đoạn đã bôi đen' : 'Sao chép văn bản' }}</span>
            </button>

            <button
              v-if="activeMenuMsg.media?.set"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('pack')"
            >
              <Smile class="h-4 w-4 text-amber-300" />
              <span>Xem bộ nhãn dán</span>
            </button>

            <button
              v-if="activeMenuMsg.media?.kind === 'gif'"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('gif')"
            >
              <Star class="h-4 w-4 text-amber-300" />
              <span>Lưu GIF vào nick</span>
            </button>

            <button
              v-if="activeMenuMsg.isOutgoing && !['sticker', 'round'].includes(activeMenuMsg.media?.kind || activeMenuMsg.mediaKind || '')"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('edit')"
            >
              <Pencil class="h-4 w-4 text-amber-400" />
              <span>Chỉnh sửa tin nhắn</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('forward')"
            >
              <Forward class="h-4 w-4 text-emerald-400" />
              <span>Chuyển tiếp (Forward)</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-slate-100 transition hover:bg-slate-800"
              @click="handleMenuAction('select')"
            >
              <CheckSquare class="h-4 w-4 text-sky-400" />
              <span>Chọn nhiều tin nhắn</span>
            </button>

            <div class="my-1 border-t border-slate-800" />

            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-rose-400 transition hover:bg-rose-500/15"
              @click="handleMenuAction('delete')"
            >
              <Trash2 class="h-4 w-4" />
              <span>Xóa tin nhắn</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Mobile Bottom Action Sheet (Tap, Long-Press, or ⋯ button on < lg) -->
      <div
        v-else-if="activeMenuMsg && conv && menuMode === 'sheet'"
        class="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-xs"
        @click.self="closeMessageMenu"
      >
        <div
          class="w-full rounded-t-3xl border-t border-slate-700/80 bg-slate-900 px-4 pt-2.5 shadow-2xl"
          style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
        >
          <!-- Drag Handle -->
          <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-700" />

          <!-- Telegram Quick Reaction Strip -->
          <div class="mb-3 rounded-2xl border border-slate-800 bg-slate-950/90 p-2">
            <div class="no-scrollbar flex items-center justify-between gap-1 overflow-x-auto">
              <button
                v-for="em in QUICK_REACTIONS"
                :key="em"
                type="button"
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition active:scale-125"
                :class="
                  getChosenEmoji(activeMenuMsg) === em
                    ? 'bg-sky-500/25 ring-1 ring-sky-400/60'
                    : 'active:bg-slate-800'
                "
                @click="handleMenuReaction(em)"
              >
                <AppleEmoji :emoji="em" :size="24" />
              </button>
              <button
                type="button"
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-300 active:bg-slate-700"
                @click="menuExpandedReactions = !menuExpandedReactions"
              >
                <Plus
                  class="h-4 w-4 transition-transform"
                  :class="menuExpandedReactions ? 'rotate-45' : ''"
                />
              </button>
            </div>
            <div
              v-if="menuExpandedReactions"
              class="mt-2 grid grid-cols-6 gap-1 border-t border-slate-800 pt-2"
            >
              <button
                v-for="em in MORE_REACTIONS"
                :key="em"
                type="button"
                class="flex h-10 items-center justify-center rounded-xl active:bg-slate-800"
                :class="
                  getChosenEmoji(activeMenuMsg) === em
                    ? 'bg-sky-500/25 ring-1 ring-sky-400/60'
                    : ''
                "
                @click="handleMenuReaction(em)"
              >
                <AppleEmoji :emoji="em" :size="24" />
              </button>
            </div>
          </div>

          <!-- Mini Message Preview -->
          <div class="mb-2.5 rounded-xl border-l-2 border-sky-400 bg-slate-950/70 px-3 py-2 text-xs">
            <p class="font-semibold text-sky-300">
              {{ activeMenuMsg.isOutgoing ? activeAccountNick : activeMenuMsg.senderName }}
            </p>
            <p class="mt-0.5 line-clamp-2 text-slate-400">
              {{ getMessagePlainText(activeMenuMsg) || (activeMenuMsg.hasMedia ? mediaLabel(activeMenuMsg) : 'Tin nhắn') }}
            </p>
          </div>

          <!-- Telegram Mobile Action List -->
          <div class="divide-y divide-slate-800/80 overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/70 text-sm">
            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('reply')"
            >
              <Reply class="h-4 w-4 text-sky-400" />
              <span>Trả lời (Quote Reply)</span>
            </button>

            <button
              v-if="isGroupChat && !activeMenuMsg.isOutgoing && activeMenuMsg.senderId"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('tag')"
            >
              <AtSign class="h-4 w-4 text-emerald-400" />
              <span class="truncate">Tag @ {{ activeMenuMsg.senderName }}</span>
            </button>

            <button
              v-if="isMainChat && activeMenuMsg.isOutgoing && isOutgoingMsgRead(activeMenuMsg)"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('readers')"
            >
              <Eye class="h-4 w-4 text-sky-300" />
              <span>Xem ai đã xem</span>
            </button>

            <button
              v-if="getMessagePlainText(activeMenuMsg)"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('copy')"
            >
              <Copy class="h-4 w-4 text-slate-300" />
              <span>Sao chép văn bản</span>
            </button>

            <button
              v-if="activeMenuMsg.media?.set"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('pack')"
            >
              <Smile class="h-4 w-4 text-amber-300" />
              <span>Xem bộ nhãn dán</span>
            </button>

            <button
              v-if="activeMenuMsg.media?.kind === 'gif'"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('gif')"
            >
              <Star class="h-4 w-4 text-amber-300" />
              <span>Lưu GIF vào nick</span>
            </button>

            <button
              v-if="activeMenuMsg.isOutgoing && !['sticker', 'round'].includes(activeMenuMsg.media?.kind || activeMenuMsg.mediaKind || '')"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('edit')"
            >
              <Pencil class="h-4 w-4 text-amber-400" />
              <span>Chỉnh sửa tin nhắn</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('forward')"
            >
              <Forward class="h-4 w-4 text-emerald-400" />
              <span>Chuyển tiếp (Forward)</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-slate-100 active:bg-slate-800"
              @click="handleMenuAction('select')"
            >
              <CheckSquare class="h-4 w-4 text-sky-400" />
              <span>Chọn nhiều tin nhắn</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left text-rose-400 active:bg-rose-500/15"
              @click="handleMenuAction('delete')"
            >
              <Trash2 class="h-4 w-4" />
              <span>Xóa tin nhắn</span>
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <PackModal
      v-if="packView && conv"
      :account="conv.accountId"
      :set="packView.set"
      :picked-id="packView.id"
      @close="packView = null"
      @pick="pickFromPack"
    />

    <!-- Fullscreen Telegram Photo / Album Lightbox Viewer -->
    <Teleport to="body">
      <div
        v-if="lightboxMsg && conv"
        class="fixed inset-0 z-50 flex flex-col bg-black/92 backdrop-blur-md"
        @click.self="closeLightbox"
      >
        <!-- Top Lightbox Header -->
        <div
          class="flex shrink-0 items-center justify-between gap-3 px-4 py-3 text-white"
          style="padding-top: calc(env(safe-area-inset-top) + 0.75rem)"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <TelegramAvatar
              :account-id="lightboxMsg.accountId"
              :entity-id="lightboxMsg.isOutgoing ? 'me' : lightboxMsg.senderId || conv.chatId"
              :name="lightboxMsg.isOutgoing ? activeAccountNick : lightboxMsg.senderName"
              :fallback-color="conv.accountColor"
              size="sm"
            />
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <p class="truncate text-sm font-semibold">
                  {{ lightboxMsg.isOutgoing ? activeAccountNick : lightboxMsg.senderName }}
                </p>
                <span
                  v-if="lightboxItems.length > 1"
                  class="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-semibold text-white"
                >
                  {{ lightboxIndex + 1 }} / {{ lightboxItems.length }}
                </span>
              </div>
              <p class="text-[11px] text-slate-400">
                {{ formatDateTimeVN(lightboxMsg.createdAt) }}
              </p>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <button
              v-if="lightboxMsg.isOutgoing && lightboxMsg.mediaKind === 'photo'"
              type="button"
              class="flex items-center gap-1.5 rounded-full bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-200 ring-1 ring-sky-400/40 transition hover:bg-sky-500/35"
              @click="startEditPhotoFromLightbox"
            >
              <SlidersHorizontal class="h-3.5 w-3.5" />
              <span>Sửa / Thay ảnh</span>
            </button>
            <a
              :href="telegramMediaSrc(lightboxMsg)"
              target="_blank"
              rel="noopener noreferrer"
              class="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
            >
              <ExternalLink class="h-3.5 w-3.5" />
              <span class="hidden sm:inline">Tệp gốc</span>
            </a>
            <button
              type="button"
              class="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
              title="Đóng (Esc)"
              @click="closeLightbox"
            >
              <X class="h-5 w-5" />
            </button>
          </div>
        </div>

        <!-- Centered Full Uncropped Photo / Video + Album Prev/Next Controls -->
        <div
          class="relative flex min-h-0 flex-1 items-center justify-center p-3"
          @click.self="closeLightbox"
        >
          <button
            v-if="lightboxItems.length > 1"
            type="button"
            class="absolute left-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur transition hover:bg-black/80 active:scale-95"
            title="Ảnh trước (←)"
            @click.stop="stepLightbox(-1)"
          >
            <ChevronLeft class="h-6 w-6" />
          </button>

          <video
            v-if="lightboxMsg.mediaKind === 'video'"
            :key="lightboxMsg.id"
            :src="telegramMediaSrc(lightboxMsg)"
            controls
            autoplay
            playsinline
            class="max-h-full max-w-full rounded-xl bg-black shadow-2xl"
          />
          <img
            v-else
            :key="lightboxMsg.id"
            :src="telegramMediaSrc(lightboxMsg)"
            alt="Telegram photo full view"
            class="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
          />

          <button
            v-if="lightboxItems.length > 1"
            type="button"
            class="absolute right-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur transition hover:bg-black/80 active:scale-95"
            title="Ảnh tiếp theo (→)"
            @click.stop="stepLightbox(1)"
          >
            <ChevronRight class="h-6 w-6" />
          </button>
        </div>

        <!-- Optional Caption Bar (uses active photo caption or album caption) -->
        <div
          v-if="hasBubbleText(lightboxMsg)"
          class="mx-auto max-h-32 w-full max-w-2xl shrink-0 overflow-y-auto px-4 pt-2 text-center text-sm text-slate-100"
          style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
        >
          <div
            class="tg-html inline-block rounded-2xl bg-black/60 px-4 py-2 text-left backdrop-blur"
            v-html="renderTelegramHtmlSafe(lightboxMsg.html || lightboxMsg.text)"
          />
        </div>
      </div>
    </Teleport>

    <!-- Built-in Canvas Image Editor Modal (Rotate, Flip, Crop, Brightness/Contrast, Replace) -->
    <ImageEditModal
      :open="imageEditorOpen"
      :image-url="imageEditorUrl"
      :file-name="imageEditorFileName"
      @close="imageEditorOpen = false"
      @save="handleImageEditorSave"
    />

    <!-- Native-style Telegram User / Group / Channel Profile Modal -->
    <TelegramProfileModal
      v-if="conv"
      :open="profileViewerOpen"
      :account-id="conv.accountId"
      :target="profileViewerTarget"
      :allow-tag="isGroupChat"
      @close="profileViewerOpen = false"
      @navigate-target="(next) => openEntityProfile(next)"
      @tag-user="(u) => insertMentionMember(u)"
    />

    <!-- Readers Modal ("Đã xem bởi") -->
    <div
      v-if="readersModalOpen && conv"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      @click.self="readersModalOpen = false"
    >
      <div class="flex max-h-[75vh] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div class="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div class="flex items-center gap-2">
            <CheckCheck class="h-4 w-4 text-sky-400" />
            <h3 class="text-sm font-bold text-white">
              Đã xem{{ readersModalList.length > 0 ? ` (${readersModalList.length})` : '' }}
            </h3>
          </div>
          <div class="flex items-center gap-1">
            <button
              v-if="readersModalMsgId"
              type="button"
              :disabled="loadingModalReaders"
              class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-sky-300 disabled:opacity-50"
              title="Làm mới danh sách đã xem"
              @click="refreshReadersModal"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="loadingModalReaders ? 'animate-spin' : ''" />
            </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="readersModalOpen = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <div class="flex-1 overflow-y-auto p-2.5">
          <div
            v-if="loadingModalReaders && readersModalList.length === 0"
            class="flex items-center justify-center gap-2 py-8 text-xs text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin text-sky-400" />
            <span>Đang tải danh sách người đã xem từ Telegram...</span>
          </div>

          <div
            v-else-if="readersModalList.length === 0"
            class="px-4 py-8 text-center text-xs leading-relaxed text-slate-400"
          >
            <p class="font-medium text-slate-200">Tin nhắn đã được xem trên Telegram.</p>
            <p class="mt-1 text-[11px] text-slate-500">
              Telegram chỉ trả danh sách từng người đã xem với chat 1-1 và nhóm nhỏ (≤ 100 thành viên, trong vòng 7 ngày).
            </p>
          </div>

          <div v-else class="space-y-1">
            <div
              v-for="reader in readersModalList"
              :key="reader.id"
              class="flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 hover:bg-slate-800/60"
            >
              <div class="flex min-w-0 items-center gap-2.5">
                <TelegramAvatar
                  :account-id="conv.accountId"
                  :entity-id="reader.id"
                  :has-photo="reader.hasPhoto"
                  :name="reader.name"
                  fallback-color="#334155"
                  size="sm"
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-xs font-semibold text-white">{{ reader.name }}</p>
                  <p v-if="reader.username" class="truncate text-[11px] text-sky-400">
                    @{{ reader.username }}
                  </p>
                </div>
              </div>
              <span v-if="reader.readAt" class="shrink-0 text-[10px] text-slate-400">
                {{ formatDateTimeVN(reader.readAt) }}
              </span>
              <CheckCheck v-else class="h-3.5 w-3.5 shrink-0 text-sky-400" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Follow-up Customer Care Reminder Modal -->
    <ReminderModal
      :open="showReminderModal"
      :conv="conv"
      @close="showReminderModal = false"
    />
  </div>
</template>

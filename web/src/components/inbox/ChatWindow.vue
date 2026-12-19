<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  Archive,
  ArchiveRestore,
  AtSign,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Eye,
  Forward,
  ImagePlus,
  Loader2,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Reply,
  Send,
  SmilePlus,
  StickyNote,
  Trash2,
  X,
  Zap,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ForwardMessageModal from '@/components/inbox/ForwardMessageModal.vue';
import {
  buildTelegramMediaUrl,
  buildUploadedMediaUrl,
  fetchChatReadReceipts,
  fetchGroupMembers,
  uploadMediaFiles,
} from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type {
  GroupMemberItem,
  MediaAttachment,
  MessageDoc,
  MessageReactionItem,
  MessageReaderItem,
  OutboxReadStatusItem,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';
import { formatDateTimeVN } from '@/utils/time';

const inboxStore = useInboxStore();
const authStore = useAuthStore();
const toast = useToastStore();

const scrollContainerRef = ref<HTMLDivElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);

const draft = ref('');
const attachments = ref<MediaAttachment[]>([]);
const replyingTo = ref<MessageDoc | null>(null);
const editingMessage = ref<MessageDoc | null>(null);
const forwardingMessage = ref<MessageDoc | null>(null);
const deletingMsgId = ref<number | null>(null);
const sending = ref(false);
const uploading = ref(false);
const loadingHistory = ref(false);
const togglingMeta = ref(false);
const showNoteBox = ref(false);
const noteDraft = ref('');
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
const QUICK_REACTIONS = ['👍', '❤️', '🔥', '🥰', '👏', '😁', '🎉', '🙏'];
const MORE_REACTIONS = ['👌', '😍', '🤝', '💯', '🤔', '🤯', '😢', '👎', '🫡', '⚡', '👀', '❤️‍🔥'];
const reactionPickerMsgId = ref<number | null>(null);
const reactionPickerExpanded = ref(false);
const reactingMsgId = ref<number | null>(null);

// @mention autocomplete state for groups
const mentionOpen = ref(false);
const mentionQuery = ref('');
const mentionStartIdx = ref(-1);
const mentionActiveIdx = ref(0);
const remoteMembers = ref<GroupMemberItem[]>([]);
const loadingMembers = ref(false);
let mentionDebounceTimer: number | null = null;

const conv = computed(() => inboxStore.activeConversation);
const isGroupChat = computed(() => Boolean(conv.value && conv.value.chatType !== 'private'));
const isMainChat = computed(() => Boolean(conv.value && !conv.value.archived));

const latestOutgoingMsg = computed<MessageDoc | null>(() => {
  for (let i = inboxStore.messages.length - 1; i >= 0; i--) {
    if (inboxStore.messages[i].isOutgoing) {
      return inboxStore.messages[i];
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

const availableQuickReplies = computed(() => {
  if (!conv.value) return [];
  const all = inboxStore.quickReplies.filter(
    (q) => q.accountId === 'all' || q.accountId === conv.value!.accountId
  );
  if (!draft.value.startsWith('/')) return [];
  const needle = draft.value.slice(1).trim().toLowerCase();
  return all.filter(
    (q) =>
      q.shortcut.toLowerCase().includes(needle) ||
      q.title.toLowerCase().includes(needle)
  );
});

watch(
  () => conv.value?.id,
  (newId) => {
    replyingTo.value = null;
    editingMessage.value = null;
    forwardingMessage.value = null;
    attachments.value = [];
    noteDraft.value = conv.value?.note || '';
    showNoteBox.value = false;
    mentionOpen.value = false;
    remoteMembers.value = [];
    liveReadStatus.value = null;
    readersModalOpen.value = false;
    reactionPickerMsgId.value = null;
    reactionPickerExpanded.value = false;

    if (!newId || !conv.value) return;

    // Load live read receipts for Main (Bên ngoài) chats (0 Firestore reads)
    if (!conv.value.archived) {
      void refreshChatReadReceipts(false);
    }

    // Auto-mark read when opening an unread conversation
    if (conv.value.unreadCount > 0) {
      dispatchWorkerCommand(
        'mark_read',
        { chatId: conv.value.chatId },
        conv.value.accountId
      ).catch(() => undefined);
    }

    // Auto-load latest 40 messages from Telegram on first click (like real Telegram app!)
    if (!autoFetchedChats.has(newId)) {
      autoFetchedChats.add(newId);
      void silentLoadHistory(conv.value.accountId, conv.value.chatId);
    }
  },
  { immediate: true }
);

watch(
  () => [inboxStore.messages.length, inboxStore.messages[inboxStore.messages.length - 1]?.id],
  async () => {
    await nextTick();
    if (scrollContainerRef.value) {
      scrollContainerRef.value.scrollTop = scrollContainerRef.value.scrollHeight;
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

onBeforeUnmount(() => {
  if (readPollTimer) window.clearInterval(readPollTimer);
});

async function silentLoadHistory(accountId: string, chatId: string) {
  loadingHistory.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      count?: number;
      conversationId?: string;
      messages?: MessageDoc[];
    }>('fetch_history', { chatId, limit: 40 }, accountId, 30_000);
    if (res.messages && res.messages.length > 0) {
      inboxStore.mergeLocalMessages(
        res.conversationId || `${accountId}__${chatId}`,
        res.messages
      );
    }
  } catch {
    // Allow retry if account was briefly offline
    autoFetchedChats.delete(`${accountId}__${chatId}`);
  } finally {
    loadingHistory.value = false;
  }
}

function telegramMediaSrc(m: MessageDoc): string {
  return buildTelegramMediaUrl(m.accountId, m.chatId, m.telegramMsgId, authStore.idToken);
}

function uploadPreviewSrc(att: MediaAttachment): string {
  return buildUploadedMediaUrl(att.filename, authStore.idToken);
}

function applyQuickReply(content: string) {
  draft.value = content;
}

function formatMentionToken(member: { id: string; name: string; username?: string | null }): string {
  if (member.username) {
    return `@${member.username.replace(/^@/, '')} `;
  }
  const safeName = member.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<a href="tg://user?id=${member.id}">${safeName}</a> `;
}

function updateMentionTrigger() {
  if (!isGroupChat.value || !conv.value) {
    mentionOpen.value = false;
    return;
  }
  const el = textareaRef.value;
  const cursor = el?.selectionStart ?? draft.value.length;
  const beforeCursor = draft.value.slice(0, cursor);
  const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/);

  if (!match) {
    mentionOpen.value = false;
    mentionStartIdx.value = -1;
    return;
  }

  const query = match[1] || '';
  const atPos = beforeCursor.lastIndexOf('@');
  mentionStartIdx.value = atPos;
  mentionQuery.value = query;
  mentionActiveIdx.value = 0;
  mentionOpen.value = true;

  if (mentionDebounceTimer) window.clearTimeout(mentionDebounceTimer);
  const targetAcc = conv.value.accountId;
  const targetChat = conv.value.chatId;
  mentionDebounceTimer = window.setTimeout(async () => {
    loadingMembers.value = true;
    try {
      const list = await fetchGroupMembers(targetAcc, targetChat, query);
      if (conv.value?.accountId === targetAcc && conv.value?.chatId === targetChat) {
        remoteMembers.value = list;
      }
    } finally {
      loadingMembers.value = false;
    }
  }, 180);
}

function insertMentionMember(member: GroupMemberItem) {
  const token = formatMentionToken(member);
  const el = textareaRef.value;
  const cursor = el?.selectionStart ?? draft.value.length;

  if (mentionOpen.value && mentionStartIdx.value >= 0) {
    draft.value =
      draft.value.slice(0, mentionStartIdx.value) + token + draft.value.slice(cursor);
    const nextPos = mentionStartIdx.value + token.length;
    mentionOpen.value = false;
    mentionStartIdx.value = -1;
    void nextTick(() => {
      el?.focus();
      el?.setSelectionRange(nextPos, nextPos);
    });
    return;
  }

  const sep = draft.value && !draft.value.endsWith(' ') && !draft.value.endsWith('\n') ? ' ' : '';
  draft.value = `${draft.value}${sep}${token}`;
  void nextTick(() => {
    el?.focus();
  });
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
  const el = textareaRef.value;
  const sep = draft.value && !draft.value.endsWith(' ') && !draft.value.endsWith('\n') ? ' ' : '';
  draft.value = `${draft.value}${sep}@`;
  void nextTick(() => {
    el?.focus();
    el?.setSelectionRange(draft.value.length, draft.value.length);
    updateMentionTrigger();
  });
}

async function handlePaste(ev: ClipboardEvent) {
  const items = Array.from(ev.clipboardData?.items || []);
  const imageFiles = items
    .filter((i) => i.kind === 'file')
    .map((i) => i.getAsFile())
    .filter((f): f is File => Boolean(f));
  if (imageFiles.length === 0) return;

  ev.preventDefault();
  await uploadFiles(imageFiles);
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
    attachments.value = [...attachments.value, ...uploaded].slice(0, 10);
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
  draft.value = msg.html || msg.text || '';
  void nextTick(() => {
    textareaRef.value?.focus();
  });
}

function cancelEditMessage() {
  editingMessage.value = null;
  draft.value = '';
}

function toggleReactionPicker(msgId: number) {
  if (reactionPickerMsgId.value === msgId) {
    reactionPickerMsgId.value = null;
    reactionPickerExpanded.value = false;
  } else {
    reactionPickerMsgId.value = msgId;
    reactionPickerExpanded.value = false;
  }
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

  reactionPickerMsgId.value = null;
  reactionPickerExpanded.value = false;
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

async function deleteMessageItem(msg: MessageDoc) {
  if (!conv.value) return;
  const label = msg.isOutgoing
    ? 'Xóa tin nhắn này cho cả hai bên / mọi người trong nhóm?'
    : 'Xóa tin nhắn này khỏi cuộc trò chuyện trên Telegram?';
  if (!confirm(label)) return;

  deletingMsgId.value = msg.telegramMsgId;
  try {
    await dispatchWorkerCommand(
      'delete_message',
      {
        chatId: conv.value.chatId,
        messageIds: [msg.telegramMsgId],
        revoke: true,
      },
      conv.value.accountId
    );
    inboxStore.removeLocalMessage(conv.value.id, msg.telegramMsgId);
    if (editingMessage.value?.telegramMsgId === msg.telegramMsgId) {
      cancelEditMessage();
    }
    toast.success('Đã xóa tin nhắn trên Telegram.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deletingMsgId.value = null;
  }
}

async function sendReply() {
  if (!conv.value) return;

  // Edit mode
  if (editingMessage.value) {
    if (!draft.value.trim()) {
      toast.error('Nội dung tin nhắn sau khi sửa không được để trống.');
      return;
    }
    sending.value = true;
    try {
      const edited = await dispatchWorkerCommand<{
        text?: string;
        html?: string;
      }>(
        'edit_message',
        {
          chatId: conv.value.chatId,
          messageId: editingMessage.value.telegramMsgId,
          html: draft.value,
        },
        conv.value.accountId
      );
      inboxStore.patchLocalMessage(conv.value.id, editingMessage.value.telegramMsgId, {
        text: edited.text ?? draft.value,
        html: edited.html ?? draft.value,
        editedAt: Date.now(),
      });
      editingMessage.value = null;
      draft.value = '';
      toast.success('Đã cập nhật nội dung tin nhắn trên Telegram.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      sending.value = false;
    }
    return;
  }

  if (!draft.value.trim() && attachments.value.length === 0) return;
  sending.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      sentMessages?: MessageDoc[];
    }>(
      'send_reply',
      {
        chatId: conv.value.chatId,
        html: draft.value,
        attachments: attachments.value,
        replyToMsgId: replyingTo.value?.telegramMsgId || null,
        replyPreview: replyingTo.value
          ? replyingTo.value.text || `[${replyingTo.value.mediaKind || 'Media'}]`
          : null,
      },
      conv.value.accountId
    );
    if (res.sentMessages && res.sentMessages.length > 0) {
      inboxStore.mergeLocalMessages(conv.value.id, res.sentMessages);
    }
    draft.value = '';
    attachments.value = [];
    replyingTo.value = null;
    if (isMainChat.value) {
      window.setTimeout(() => void refreshChatReadReceipts(true), 1200);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}

async function refreshHistory() {
  if (!conv.value) return;
  loadingHistory.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      count: number;
      conversationId?: string;
      messages?: MessageDoc[];
    }>(
      'fetch_history',
      { chatId: conv.value.chatId, limit: 50 },
      conv.value.accountId
    );
    if (res.messages && res.messages.length > 0) {
      inboxStore.mergeLocalMessages(res.conversationId || conv.value.id, res.messages);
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

async function toggleArchive() {
  if (!conv.value) return;
  togglingMeta.value = true;
  const next = !conv.value.archived;
  try {
    await dispatchWorkerCommand(
      'archive_chat',
      { chatId: conv.value.chatId, archived: next },
      conv.value.accountId
    );
    toast.success(next ? 'Đã đưa vào Archive trên Telegram.' : 'Đã đưa ra ngoài Hộp thư chính.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function togglePin() {
  if (!conv.value) return;
  togglingMeta.value = true;
  const next = !conv.value.pinned;
  try {
    await dispatchWorkerCommand(
      'pin_chat',
      { chatId: conv.value.chatId, pinned: next },
      conv.value.accountId
    );
    toast.success(next ? 'Đã ghim cuộc trò chuyện trên Telegram.' : 'Đã bỏ ghim.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function toggleMute() {
  if (!conv.value) return;
  togglingMeta.value = true;
  const next = !conv.value.muted;
  try {
    await dispatchWorkerCommand(
      'mute_chat',
      { chatId: conv.value.chatId, muted: next },
      conv.value.accountId
    );
    toast.success(
      next
        ? `Đã tắt thông báo cho "${conv.value.chatTitle}" (đồng bộ lên Telegram).`
        : `Đã bật lại thông báo cho "${conv.value.chatTitle}".`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    togglingMeta.value = false;
  }
}

async function markReadNow() {
  if (!conv.value) return;
  try {
    await dispatchWorkerCommand('mark_read', { chatId: conv.value.chatId }, conv.value.accountId);
    toast.success('Đã đánh dấu đã đọc.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function saveNote() {
  if (!conv.value) return;
  await inboxStore.saveConversationNote(conv.value.id, noteDraft.value);
  toast.success('Đã lưu ghi chú khách hàng.');
  showNoteBox.value = false;
}

function handleKeydown(ev: KeyboardEvent) {
  if (mentionOpen.value && mentionCandidates.value.length > 0) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      mentionActiveIdx.value = (mentionActiveIdx.value + 1) % mentionCandidates.value.length;
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      mentionActiveIdx.value =
        (mentionActiveIdx.value - 1 + mentionCandidates.value.length) %
        mentionCandidates.value.length;
      return;
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      insertMentionMember(mentionCandidates.value[mentionActiveIdx.value]);
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      mentionOpen.value = false;
      return;
    }
  }

  if (ev.key === 'Escape' && editingMessage.value) {
    ev.preventDefault();
    cancelEditMessage();
    return;
  }

  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    void sendReply();
  }
}
</script>

<template>
  <div class="flex h-full flex-1 flex-col bg-slate-950">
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
    </div>

    <!-- Active Chat -->
    <template v-else>
      <!-- Header -->
      <header class="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-5 py-3">
        <div class="flex min-w-0 items-center gap-3">
          <TelegramAvatar
            :account-id="conv.accountId"
            :entity-id="conv.chatId"
            :has-photo="conv.hasPhoto !== false"
            :name="conv.chatTitle"
            :fallback-color="conv.accountColor"
            size="md"
          />
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h3 class="truncate text-sm font-bold text-white">{{ conv.chatTitle }}</h3>
              <span
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                :style="{
                  backgroundColor: `${conv.accountColor || '#0ea5e9'}26`,
                  color: conv.accountColor || '#38bdf8',
                }"
              >
                {{ conv.accountNick }}
              </span>
              <span
                v-if="conv.archived"
                class="shrink-0 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300"
              >
                Archive
              </span>
              <span
                v-if="conv.muted"
                class="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-300"
              >
                <BellOff class="h-2.5 w-2.5" />
                Tắt TB
              </span>
            </div>
            <p class="truncate text-[11px] text-slate-400">
              {{ conv.chatType === 'private' ? 'Tin nhắn riêng (DM)' : `Nhóm (${conv.chatType})` }}
              <span v-if="conv.chatUsername"> · @{{ conv.chatUsername }}</span>
              <span v-if="conv.note" class="ml-2 text-amber-300">· 📝 {{ conv.note }}</span>
            </p>
          </div>
        </div>

        <div class="flex items-center gap-1.5">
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
            <span>{{ conv.muted ? 'Đã tắt TB' : 'Tắt TB' }}</span>
          </button>
          <button
            type="button"
            class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-sky-300 disabled:opacity-50"
            :title="conv.pinned ? 'Bỏ ghim trên Telegram' : 'Ghim lên đầu trên Telegram'"
            :disabled="togglingMeta"
            @click="togglePin"
          >
            <PinOff v-if="conv.pinned" class="h-4 w-4 text-sky-400" />
            <Pin v-else class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-amber-300 disabled:opacity-50"
            :title="conv.archived ? 'Đưa ra ngoài (Unarchive)' : 'Chuyển vào Archive trên Telegram'"
            :disabled="togglingMeta"
            @click="toggleArchive"
          >
            <ArchiveRestore v-if="conv.archived" class="h-4 w-4 text-amber-300" />
            <Archive v-else class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            @click="showNoteBox = !showNoteBox"
          >
            <StickyNote class="h-3.5 w-3.5 text-amber-400" />
            <span>Ghi chú</span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            :disabled="loadingHistory"
            @click="refreshHistory"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="loadingHistory ? 'animate-spin' : ''" />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-sky-400"
            title="Đánh dấu đã đọc trên Telegram"
            @click="markReadNow"
          >
            <CheckCheck class="h-4 w-4" />
          </button>
        </div>
      </header>

      <!-- Customer Note Bar -->
      <div
        v-if="showNoteBox"
        class="flex items-center gap-2 border-b border-slate-800 bg-amber-500/5 px-5 py-2.5 text-xs"
      >
        <input
          v-model="noteDraft"
          type="text"
          placeholder="VD: Khách sỉ Quận 7, thích giao trước 10h sáng..."
          class="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-amber-400"
          @keydown.enter.prevent="saveNote"
        />
        <button
          type="button"
          class="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
          @click="saveNote"
        >
          Lưu ghi chú
        </button>
      </div>

      <!-- Messages Stream -->
      <div
        ref="scrollContainerRef"
        class="flex-1 space-y-3 overflow-y-auto bg-[#0b121c] px-5 py-4"
        @click="reactionPickerMsgId = null; reactionPickerExpanded = false"
      >
        <div
          v-if="loadingHistory && inboxStore.messages.length === 0"
          class="flex items-center justify-center gap-2 py-12 text-xs text-slate-400"
        >
          <Loader2 class="h-4 w-4 animate-spin text-sky-400" />
          <span>Đang tải tin nhắn trực tiếp từ Telegram...</span>
        </div>

        <div
          v-else-if="inboxStore.messages.length === 0"
          class="py-12 text-center text-xs text-slate-500"
        >
          Chưa có tin nhắn nào. Bấm <b>Làm mới</b> ở góc trên để tải từ Telegram.
        </div>

        <div
          v-for="msg in inboxStore.messages"
          :key="msg.id"
          class="relative space-y-1"
        >
          <!-- Floating Telegram-style Reaction Picker Bar -->
          <div
            v-if="reactionPickerMsgId === msg.telegramMsgId"
            class="mb-1 flex"
            :class="msg.isOutgoing ? 'justify-end' : 'justify-start pl-10'"
            @click.stop
          >
            <div class="inline-flex max-w-full flex-col gap-1.5 rounded-2xl border border-slate-700/90 bg-slate-900/95 px-2.5 py-1.5 shadow-2xl backdrop-blur">
              <div class="flex items-center gap-0.5">
                <button
                  v-for="em in QUICK_REACTIONS"
                  :key="em"
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 hover:bg-slate-800"
                  :class="
                    getChosenEmoji(msg) === em
                      ? 'bg-sky-500/25 ring-1 ring-sky-400/60'
                      : ''
                  "
                  :title="getChosenEmoji(msg) === em ? 'Bấm để bỏ react này' : `Thả ${em}`"
                  @click="handleToggleReaction(msg, em)"
                >
                  {{ em }}
                </button>
                <button
                  type="button"
                  class="ml-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-slate-300 transition hover:bg-slate-700 hover:text-white"
                  :title="reactionPickerExpanded ? 'Thu gọn' : 'Thêm biểu cảm'"
                  @click="reactionPickerExpanded = !reactionPickerExpanded"
                >
                  <Plus
                    class="h-3.5 w-3.5 transition-transform"
                    :class="reactionPickerExpanded ? 'rotate-45' : ''"
                  />
                </button>
              </div>
              <div
                v-if="reactionPickerExpanded"
                class="flex flex-wrap items-center gap-0.5 border-t border-slate-800 pt-1.5"
              >
                <button
                  v-for="em in MORE_REACTIONS"
                  :key="em"
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 hover:bg-slate-800"
                  :class="
                    getChosenEmoji(msg) === em
                      ? 'bg-sky-500/25 ring-1 ring-sky-400/60'
                      : ''
                  "
                  @click="handleToggleReaction(msg, em)"
                >
                  {{ em }}
                </button>
              </div>
            </div>
          </div>

          <div
            class="group flex items-end gap-2"
            :class="msg.isOutgoing ? 'justify-end' : 'justify-start'"
          >
            <!-- Incoming group sender real avatar -->
            <TelegramAvatar
              v-if="!msg.isOutgoing && conv.chatType !== 'private' && msg.senderId"
              :account-id="msg.accountId"
              :entity-id="msg.senderId"
              :has-photo="msg.senderHasPhoto !== false"
              :name="msg.senderName"
              fallback-color="#334155"
              size="sm"
            />

            <!-- Action buttons (outgoing left): React, Seen-by, Reply, Edit, Forward, Delete -->
            <div
              v-if="msg.isOutgoing"
              class="mb-1 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100"
              :class="reactionPickerMsgId === msg.telegramMsgId ? 'opacity-100' : ''"
            >
              <button
                type="button"
                class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-amber-300"
                title="Thả biểu cảm (React)"
                @click.stop="toggleReactionPicker(msg.telegramMsgId)"
              >
                <SmilePlus class="h-3.5 w-3.5" />
              </button>
              <button
                v-if="isMainChat && isOutgoingMsgRead(msg)"
                type="button"
                class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-sky-300"
                title="Xem những ai đã xem tin nhắn này"
                @click="openReadersModal(msg, true)"
              >
                <Eye class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-sky-400"
                title="Quote Reply"
                @click="editingMessage = null; replyingTo = msg"
              >
                <Reply class="h-3.5 w-3.5" />
              </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-amber-400"
              title="Chỉnh sửa tin nhắn (Edit)"
              @click="startEditMessage(msg)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-emerald-400"
              title="Chuyển tiếp (Forward)"
              @click="forwardingMessage = msg"
            >
              <Forward class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              :disabled="deletingMsgId === msg.telegramMsgId"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400 disabled:opacity-50"
              title="Xóa tin nhắn"
              @click="deleteMessageItem(msg)"
            >
              <Loader2 v-if="deletingMsgId === msg.telegramMsgId" class="h-3.5 w-3.5 animate-spin" />
              <Trash2 v-else class="h-3.5 w-3.5" />
            </button>
          </div>

          <div
            class="max-w-[72%] rounded-2xl px-3.5 py-2.5 text-sm shadow"
            :class="
              msg.isOutgoing
                ? 'rounded-br-sm bg-sky-600/90 text-white'
                : 'rounded-bl-sm bg-[#182533] text-slate-100'
            "
          >
            <!-- Sender name for groups (click to @tag) -->
            <button
              v-if="!msg.isOutgoing && conv.chatType !== 'private'"
              type="button"
              class="mb-1 block text-left text-[11px] font-semibold text-sky-400 hover:underline"
              title="Nhấn để tag @ người dùng này"
              @click="tagMessageSender(msg)"
            >
              {{ msg.senderName }}
              <span v-if="msg.senderUsername" class="font-normal text-sky-300/70">
                @{{ msg.senderUsername }}
              </span>
            </button>

            <!-- Reply Preview -->
            <div
              v-if="msg.replyToMsgId"
              class="mb-1.5 rounded-lg border-l-2 px-2 py-1 text-[11px]"
              :class="
                msg.isOutgoing
                  ? 'border-white/70 bg-black/15 text-sky-100'
                  : 'border-sky-400 bg-sky-500/10 text-slate-300'
              "
            >
              ↩ {{ msg.replyPreview || `Trả lời tin nhắn #${msg.replyToMsgId}` }}
            </div>

            <!-- Media -->
            <div v-if="msg.hasMedia" class="mb-2">
              <a
                v-if="msg.mediaKind === 'photo'"
                :href="telegramMediaSrc(msg)"
                target="_blank"
                rel="noopener noreferrer"
              >
                <img
                  :src="telegramMediaSrc(msg)"
                  alt="Telegram photo"
                  loading="lazy"
                  class="max-h-72 rounded-xl object-cover"
                />
              </a>
              <video
                v-else-if="msg.mediaKind === 'video'"
                :src="telegramMediaSrc(msg)"
                controls
                class="max-h-72 rounded-xl"
              />
              <a
                v-else
                :href="telegramMediaSrc(msg)"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1.5 rounded-lg bg-black/25 px-3 py-1.5 text-xs underline"
              >
                <Paperclip class="h-3.5 w-3.5" />
                <span>Mở tệp đính kèm ({{ msg.mediaKind || 'file' }})</span>
              </a>
            </div>

            <!-- Text HTML -->
            <div
              v-if="msg.html || msg.text"
              class="tg-html text-[13.5px]"
              v-html="renderTelegramHtmlSafe(msg.html || msg.text)"
            />

            <!-- Telegram Reaction Pills (1-click toggle, with mini reactor avatars like Telegram app) -->
            <div
              v-if="msg.reactions && msg.reactions.length > 0"
              class="mt-1.5 flex flex-wrap items-center gap-1"
            >
              <button
                v-for="r in msg.reactions"
                :key="r.emoji"
                type="button"
                :disabled="reactingMsgId === msg.telegramMsgId"
                class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold transition active:scale-95 disabled:opacity-60"
                :class="
                  r.chosen
                    ? msg.isOutgoing
                      ? 'bg-white/25 text-white ring-1 ring-white/55 hover:bg-white/35'
                      : 'bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/55 hover:bg-sky-500/35'
                    : msg.isOutgoing
                      ? 'bg-black/20 text-sky-50 hover:bg-black/30'
                      : 'bg-slate-950/60 text-slate-200 ring-1 ring-slate-700/70 hover:bg-slate-800'
                "
                :title="r.chosen ? `Bấm để bỏ ${r.emoji}` : `Thả ${r.emoji}`"
                @click.stop="handleToggleReaction(msg, r.emoji)"
              >
                <span class="text-[13px] leading-none">{{ r.emoji }}</span>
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

            <div class="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-80">
              <span v-if="msg.editedAt" class="italic">đã sửa ·</span>
              <span>{{ formatDateTimeVN(msg.createdAt) }}</span>
              <template v-if="msg.isOutgoing">
                <CheckCheck
                  v-if="isOutgoingMsgRead(msg)"
                  class="h-3.5 w-3.5 text-sky-200"
                  title="Đã xem"
                />
                <Check
                  v-else
                  class="h-3 w-3 opacity-75"
                  title="Đã gửi (chưa xem)"
                />
              </template>
            </div>
          </div>

          <!-- Action buttons (incoming right): React, Reply, @Tag, Forward, Delete -->
          <div
            v-if="!msg.isOutgoing"
            class="mb-1 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100"
            :class="reactionPickerMsgId === msg.telegramMsgId ? 'opacity-100' : ''"
          >
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-amber-300"
              title="Thả biểu cảm (React)"
              @click.stop="toggleReactionPicker(msg.telegramMsgId)"
            >
              <SmilePlus class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-sky-400"
              title="Quote Reply tin nhắn này"
              @click="editingMessage = null; replyingTo = msg"
            >
              <Reply class="h-3.5 w-3.5" />
            </button>
            <button
              v-if="isGroupChat && msg.senderId"
              type="button"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-emerald-400"
              title="Tag @ người dùng này vào ô chat"
              @click="tagMessageSender(msg)"
            >
              <AtSign class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-sky-300"
              title="Chuyển tiếp (Forward)"
              @click="forwardingMessage = msg"
            >
              <Forward class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              :disabled="deletingMsgId === msg.telegramMsgId"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400 disabled:opacity-50"
              title="Xóa tin nhắn"
              @click="deleteMessageItem(msg)"
            >
              <Loader2 v-if="deletingMsgId === msg.telegramMsgId" class="h-3.5 w-3.5 animate-spin" />
              <Trash2 v-else class="h-3.5 w-3.5" />
            </button>
          </div>
          </div>

          <!-- Seen-by bar with Reader Avatars right below the latest outgoing message (Main / Bên ngoài only) -->
          <div
            v-if="isMainChat && msg.isOutgoing && latestOutgoingMsg?.id === msg.id"
            class="flex justify-end pr-1"
          >
            <button
              v-if="isOutgoingMsgRead(msg)"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-full bg-slate-900/90 px-2.5 py-0.5 text-[11px] text-sky-300 ring-1 ring-slate-800 transition hover:bg-slate-800 hover:ring-sky-500/40"
              title="Nhấn để xem danh sách người đã xem & thời gian xem"
              @click="openReadersModal(msg, true)"
            >
              <CheckCheck class="h-3 w-3 shrink-0 text-sky-400" />
              <span class="font-medium">Đã xem</span>
              <div
                v-if="latestOutgoingReaders.length > 0"
                class="flex items-center -space-x-1"
              >
                <TelegramAvatar
                  v-for="reader in latestOutgoingReaders.slice(0, 5)"
                  :key="reader.id"
                  :account-id="conv.accountId"
                  :entity-id="reader.id"
                  :has-photo="reader.hasPhoto"
                  :name="reader.name"
                  fallback-color="#334155"
                  size="xxs"
                  class="ring-1 ring-slate-950"
                  :title="reader.name"
                />
                <span
                  v-if="latestOutgoingReaders.length > 5"
                  class="pl-1.5 text-[10px] font-semibold text-slate-400"
                >
                  +{{ latestOutgoingReaders.length - 5 }}
                </span>
              </div>
              <span
                v-if="latestOutgoingReaders.length === 1"
                class="max-w-36 truncate text-[10px] text-slate-400"
              >
                {{ latestOutgoingReaders[0].name }}
              </span>
              <Loader2 v-if="loadingReadReceipts" class="h-2.5 w-2.5 animate-spin text-slate-500" />
            </button>

            <span
              v-else
              class="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-slate-500"
            >
              <Check class="h-3 w-3" />
              <span>Đã gửi · chưa xem</span>
            </span>
          </div>
        </div>
      </div>

      <!-- Reply Input Area -->
      <div class="relative border-t border-slate-800 bg-slate-900/95 p-3">
        <!-- @Mention Autocomplete Popup for Groups -->
        <div
          v-if="mentionOpen && isGroupChat"
          class="absolute right-3 bottom-full left-3 z-20 mb-2 max-h-64 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl"
        >
          <div class="flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-sky-400">
            <span class="flex items-center gap-1.5">
              <AtSign class="h-3 w-3" />
              <span>Tag thành viên trong nhóm (↑↓ chọn · Enter chèn)</span>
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
            class="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition"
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
              <div class="min-w-0">
                <p class="truncate font-semibold">{{ member.name }}</p>
                <p class="truncate text-[11px] text-slate-400">
                  <span v-if="member.username" class="text-sky-400">@{{ member.username }}</span>
                  <span v-else class="text-slate-500">Không có @username (sẽ tag theo tên ID)</span>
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

        <!-- Quick Replies Popover when typing / -->
        <div
          v-if="availableQuickReplies.length > 0"
          class="absolute right-3 bottom-full left-3 mb-2 max-h-56 overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl"
        >
          <div class="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-sky-400">
            <Zap class="h-3 w-3" />
            <span>Mẫu trả lời nhanh (click để chèn)</span>
          </div>
          <button
            v-for="qr in availableQuickReplies"
            :key="qr.id"
            type="button"
            class="flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-slate-800"
            @click="applyQuickReply(qr.content)"
          >
            <div class="min-w-0">
              <span class="font-mono font-bold text-sky-300">/{{ qr.shortcut }}</span>
              <span class="ml-2 font-medium text-slate-200">{{ qr.title }}</span>
              <p class="mt-0.5 truncate text-[11px] text-slate-400">{{ qr.content }}</p>
            </div>
          </button>
        </div>

        <!-- Editing Message Banner -->
        <div
          v-if="editingMessage"
          class="mb-2 flex items-center justify-between rounded-xl border-l-2 border-amber-400 bg-amber-500/10 px-3 py-1.5 text-xs"
        >
          <div class="min-w-0">
            <p class="font-semibold text-amber-300">✏️ Đang chỉnh sửa tin nhắn #{{ editingMessage.telegramMsgId }}</p>
            <p class="truncate text-slate-400">{{ editingMessage.text || '[Media caption]' }}</p>
          </div>
          <button
            type="button"
            class="ml-2 text-slate-400 hover:text-white"
            title="Hủy chỉnh sửa (Esc)"
            @click="cancelEditMessage"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Replying To Banner -->
        <div
          v-if="replyingTo"
          class="mb-2 flex items-center justify-between rounded-xl border-l-2 border-sky-400 bg-slate-800/80 px-3 py-1.5 text-xs"
        >
          <div class="min-w-0">
            <p class="font-semibold text-sky-300">Đang trả lời {{ replyingTo.senderName }}</p>
            <p class="truncate text-slate-400">{{ replyingTo.text || '[Media]' }}</p>
          </div>
          <button
            type="button"
            class="ml-2 text-slate-400 hover:text-white"
            @click="replyingTo = null"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Pending Attachments Preview -->
        <div v-if="attachments.length > 0" class="mb-2 flex flex-wrap gap-2">
          <div
            v-for="(att, idx) in attachments"
            :key="att.id"
            class="relative flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 p-1.5 pr-7 text-xs"
          >
            <img
              v-if="att.kind === 'photo'"
              :src="uploadPreviewSrc(att)"
              class="h-10 w-10 rounded-lg object-cover"
            />
            <span class="max-w-32 truncate text-slate-300">{{ att.originalName }}</span>
            <button
              type="button"
              class="absolute top-1 right-1 rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
              @click="attachments.splice(idx, 1)"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <!-- Composer Row -->
        <div class="flex items-end gap-2">
          <input
            ref="fileInputRef"
            type="file"
            multiple
            class="hidden"
            @change="handleFileInput"
          />
          <button
            type="button"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950 text-slate-300 hover:border-sky-500 hover:text-sky-400 disabled:opacity-50"
            title="Đính kèm ảnh/tệp (hoặc Ctrl+V để dán ảnh)"
            :disabled="uploading"
            @click="fileInputRef?.click()"
          >
            <Loader2 v-if="uploading" class="h-4 w-4 animate-spin" />
            <ImagePlus v-else class="h-4 w-4" />
          </button>

          <button
            v-if="isGroupChat"
            type="button"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950 text-slate-300 hover:border-sky-500 hover:text-sky-400"
            title="Tag @ thành viên trong nhóm"
            @click="triggerManualMention"
          >
            <AtSign class="h-4 w-4" />
          </button>

          <textarea
            ref="textareaRef"
            v-model="draft"
            rows="1"
            :placeholder="
              isGroupChat
                ? 'Nhập tin nhắn... (Gõ @ để tag thành viên · Gõ / cho mẫu nhanh · Ctrl+V dán ảnh)'
                : 'Nhập tin nhắn trả lời... (Enter gửi · Shift+Enter xuống dòng · Gõ / cho mẫu nhanh · Ctrl+V dán ảnh)'
            "
            class="max-h-36 min-h-10 flex-1 resize-y rounded-xl border border-slate-700/80 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            @input="updateMentionTrigger"
            @click="updateMentionTrigger"
            @keydown="handleKeydown"
            @paste="handlePaste"
          />

          <button
            type="button"
            :disabled="sending || (!draft.trim() && attachments.length === 0)"
            class="flex h-10 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-white transition disabled:opacity-50"
            :class="
              editingMessage
                ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                : 'bg-sky-500 hover:bg-sky-400'
            "
            @click="sendReply"
          >
            <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
            <Check v-else-if="editingMessage" class="h-4 w-4" />
            <Send v-else class="h-4 w-4" />
            <span>{{ editingMessage ? 'Lưu sửa' : 'Gửi' }}</span>
          </button>
        </div>
      </div>
    </template>

    <ForwardMessageModal
      :message="forwardingMessage"
      @close="forwardingMessage = null"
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
                <div class="min-w-0">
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
  </div>
</template>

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
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  Languages,
  ListTodo,
  Forward,
  Image as ImageIcon,
  Library,
  Loader2,
  MessageCircle,
  MoreVertical,
  Mic,
  Paperclip,
  Pin,
  Reply,
  RotateCcw,
  Send,
  Smile,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-vue-next';
import CallButtons from '@/components/calls/CallButtons.vue';
import WebCallButton from '@/components/calls/WebCallButton.vue';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import ChatAutoButton from '@/components/common/ChatAutoButton.vue';
import ChatBubble from '@/components/common/ChatBubble.vue';
import TypingBubble from '@/components/common/TypingBubble.vue';
import ChatSkeleton from '@/components/common/ChatSkeleton.vue';
import SendProgress from '@/components/common/SendProgress.vue';
import StagedFiles from '@/components/common/StagedFiles.vue';
import GroupMembersButton from '@/components/common/GroupMembersButton.vue';
import GroupMembersSide from '@/components/common/GroupMembersSide.vue';
import MentionPicker from '@/components/common/MentionPicker.vue';
import SeenMark from '@/components/common/SeenMark.vue';
import RenameButton from '@/components/common/RenameButton.vue';
import CustomerButtons from '@/components/crm/CustomerButtons.vue';
import CustomerPanel from '@/components/crm/CustomerPanel.vue';
import KhoButton from '@/components/kho/KhoButton.vue';
import KhoNote from '@/components/kho/KhoNote.vue';
import KhoSide from '@/components/kho/KhoSide.vue';
import KhoSuggest from '@/components/kho/KhoSuggest.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PackModal from '@/components/telegram/PackModal.vue';
import StickerPanel from '@/components/telegram/StickerPanel.vue';
import ChatTranslateButton from '@/components/voice/ChatTranslateButton.vue';
import TranslateComposer from '@/components/voice/TranslateComposer.vue';
import ZaloShareDialog from '@/components/zalo/ZaloShareDialog.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { useTelegramStickersStore } from '@/stores/telegramStickers';
import { useToastStore } from '@/stores/toast';
import { useTodosStore } from '@/stores/todos';
import { useMentions } from '@/utils/chatMentions';
import { zaloHiddenKey } from '@/utils/zaloApi';
import type { CallTarget } from '@/utils/calls/callApi';
import { provideCallBack } from '@/utils/calls/callBack';
import { isBigEmoji, placeInRuns, type BubbleView } from '@/utils/chatLook';
import { jumpToMessage, useArrivals, useChatScroll } from '@/utils/chatMotion';
import { leaveChat } from '@/utils/chatStage';
import { vSheetDrag } from '@/utils/sheetDrag';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import { crmConvId, type CrmTarget } from '@/utils/crmTarget';
import type { CustomerLine } from '@/utils/customerText';
import { renderFacebookText } from '@/utils/facebookText';
import type { GroupPerson } from '@/utils/groupMembers';
import { escapeHtml, khoKey, khoText } from '@/utils/kho';
import { useKhoComposer } from '@/utils/khoComposer';
import type { ChatFile } from '@/utils/khoSave';
import { clampToScreen } from '@/utils/menuPosition';
import { messengerPreview, type MessengerMessage } from '@/utils/messengerApi';
import type { PersonalChatRow, RemoveScope } from '@/utils/personalChat';
import { stickerApi, stickerPlatformInfo, type StickerItem } from '@/utils/telegramStickers';
import PaneMark from '@/components/split/PaneMark.vue';
import PaneTools from '@/components/split/PaneTools.vue';
import { usePane, usePaneStore } from '@/utils/splitPane';
import { groupViewers, partnerViewer, seenText } from '@/utils/viewers';
import type { VoiceClip } from '@/utils/voice/clip';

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
const messenger = usePaneStore(platform.store);
const pane = usePane();
const layoutStore = useLayoutStore();
const toast = useToastStore();
const todos = useTodosStore();
const confirm = useConfirmStore();
const inputRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const menuPanel = ref<HTMLElement | null>(null);
const menu = ref<{ message: MessengerMessage; x: number; y: number; sheet: boolean } | null>(null);
const lightboxUrl = ref('');
const stickerStore = useTelegramStickersStore();
/** Bảng Biểu cảm, Nhãn dán, GIF */
const panelOpen = ref(false);
const voiceOpen = ref(false);
const translateOpen = ref(false);
const translatedIds = ref<Set<string>>(new Set());
const VoicePanel = defineAsyncComponent(() => import('@/components/voice/VoicePanel.vue'));
const convKey = computed(() =>
  row.value ? `${props.platform}:${row.value.account}:${row.value.id}` : ''
);
const recentContext = computed(() =>
  messenger.messages
    .slice(-5)
    .map((m) => (m.text && !m.deleted ? `${m.mine ? 'Shop' : 'Khách'}: ${m.text}` : ''))
    .filter(Boolean)
);
const voiceFormat = props.platform === 'whatsapp' ? 'ogg' : 'm4a';
const packView = ref<{ set: string; id?: string } | null>(null);

const row = computed(() => messenger.activeRow);
const crmTarget = computed<CrmTarget | null>(() =>
  row.value
    ? {
        convId: crmConvId(props.platform, row.value.account, row.value.id),
        accountId: row.value.account,
        accountNick: row.value.accountName,
        chatId: row.value.id,
        chatTitle: row.value.realName,
        chatType: row.value.dm ? 'private' : 'group',
      }
    : null
);
const callTarget = computed<CallTarget | null>(() => {
  const r = row.value;
  if (!r?.dm || (props.platform !== 'zalo' && props.platform !== 'whatsapp')) return null;
  return {
    platform: props.platform,
    account: r.account,
    nick: r.accountName,
    chat: r.id,
    name: r.name,
    avatar: r.avatar,
  };
});
provideCallBack(callTarget);
/** Điện thoại có thêm nút gọi nên chật, chưa biết khách hoạt động lúc nào thì chỉ ghi tên nick */
const nickFirst = computed(() => Boolean(row.value?.dm && !props.activity));
const customerLines = computed<CustomerLine[]>(() =>
  messenger.messages.map((m) => ({
    text: m.kind === 'notice' || m.deleted ? '' : m.text,
    mine: m.mine,
    at: m.ts,
  }))
);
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
    (draft.value.trim().length > 0 || messenger.activeStaged.length > 0)
);
const mediaUrl = (m: MessengerMessage): string =>
  messenger.localUrlOf(m) ||
  platform.mediaUrl(messenger.active?.account || '', m.media, m.fileName);

function stateOf(m: MessengerMessage, seenTs: number): BubbleView['state'] {
  if (!m.mine) return '';
  if (m.status === 'sending') return 'pending';
  if (m.status === 'failed') return 'failed';
  return seenTs >= m.ts ? 'read' : 'sent';
}

/** Ảnh người xem nằm dưới tin mới nhất của mình mà họ đã xem */
const seenMark = computed(() => {
  const r = row.value;
  if (!r) return null;
  if (!r.dm) {
    const viewers = groupViewers(r, platform.mediaUrl);
    return r.seenBy && { id: r.seenBy.id, count: r.seenBy.count, viewers };
  }
  const read = [...messenger.messages]
    .reverse()
    .find((m) => !m.deleted && !m.call && m.kind !== 'notice' && stateOf(m, r.otherReadTs) === 'read');
  return read && { id: read.id, count: 1, viewers: [partnerViewer(r, platform.mediaUrl)] };
});
/** Nhóm: đang mở tên những người đã xem của tin nào */
const namesOf = ref('');

const entries = computed(() => {
  const list = messenger.messages;
  const byId = new Map(list.map((m) => [m.id, m]));
  const seenTs = row.value?.otherReadTs || 0;
  const places = placeInRuns(
    list.map((m) => ({
      at: m.ts,
      from: m.kind === 'notice' && !m.call ? `notice ${m.id}` : m.mine ? 'me' : `other ${m.senderName}`,
    }))
  );
  return list.map((m, i) => {
    const quoted = m.replyTo ? byId.get(m.replyTo) : undefined;
    const reactions = new Map<string, { emoji: string; names: string[]; mine: boolean }>();
    for (const r of m.reactions || []) {
      const x = reactions.get(r.emoji) || { emoji: r.emoji, names: [], mine: false };
      x.names.push(r.mine ? 'Bạn' : r.name || platform.stranger);
      x.mine ||= r.mine;
      reactions.set(r.emoji, x);
    }
    const url = m.deleted ? '' : mediaUrl(m);
    const kind = url ? m.kind : 'text';
    const mime = messenger.mimeOf(m);
    const call = m.deleted ? undefined : m.call;
    const html = m.text && !m.deleted && !call ? renderFacebookText(m.text) : '';
    const view: BubbleView = {
      ...places[i],
      id: m.id,
      mine: m.mine,
      notice: m.kind === 'notice' && !call ? m.text || 'Thông báo' : '',
      name:
        !m.mine && !row.value?.dm && places[i].first ? m.senderName || platform.stranger : '',
      forwarded: Boolean(m.forwarded) && !m.deleted,
      quoted: m.replyTo
        ? {
            id: quoted ? quoted.id : '',
            name: quoted ? (quoted.mine ? 'Bạn' : quoted.senderName) : '',
            text: quoted ? messengerPreview(quoted) : m.replyText || 'Tin nhắn cũ',
          }
        : null,
      sticker: kind === 'sticker' ? url : '',
      stickerMoves: mime.includes('lottie'),
      visuals:
        kind === 'image' || kind === 'video'
          ? [
              {
                // GIF vừa gửi: bản trên máy có thể là ảnh còn máy chủ trả về video, hoặc ngược lại
                kind: !m.gif || !mime ? kind : mime.startsWith('video/') ? 'video' : 'image',
                url,
                name: m.fileName,
                w: m.width,
                h: m.height,
                gif: m.gif,
              },
            ]
          : [],
      voice: kind === 'audio' ? url : '',
      voiceInfo: messenger.voiceOf(m),
      call,
      files: url && (kind === 'file' || kind === 'text') ? [{ url, name: m.fileName, size: m.size }] : [],
      html,
      bigEmoji:
        !url && !m.replyTo && !m.forwarded && !m.reactions?.length && Boolean(html) && isBigEmoji(m.text),
      note: m.deleted
        ? 'Tin nhắn đã thu hồi'
        : html || url || call
          ? ''
          : `[Nội dung chỉ xem được trên ${platform.name}]`,
      reactions: [...reactions.values()].map((x) => ({
        emoji: x.emoji,
        count: x.names.length,
        mine: x.mine,
        title: x.names.join(', ') + (x.mine ? ' (bấm để bỏ)' : ''),
      })),
      at: m.ts,
      edited: Boolean(m.edited),
      sentBy: m.sentBy,
      state: stateOf(m, seenTs),
    };
    return { m, key: messenger.viewKey(m.id), view };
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
    panelOpen.value = false;
    voiceOpen.value = false;
    packView.value = null;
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

const mentions = useMentions({
  input: inputRef,
  draft,
  chat: () => messenger.activeKey,
  enabled: () => messenger.canTag && row.value?.dm === false,
  load: messenger.loadMembers,
  chosen: messenger.taggedHere,
  choose: messenger.tag,
});

/** Tag từ bảng thành viên: chèn vào cuối ô nhắn */
function tagPerson(p: GroupPerson): void {
  messenger.tag({ id: p.id, name: p.name, avatar: p.avatar || '' });
  const before = draft.value;
  draft.value = `${before}${before && !/\s$/.test(before) ? ' ' : ''}@${p.name} `;
  void nextTick(() => {
    const el = inputRef.value;
    el?.focus();
    el?.setSelectionRange(draft.value.length, draft.value.length);
  });
}

function submit(): void {
  if (canSend.value) void messenger.send(draft.value);
  mentions.hide();
}
function sendVoice(clip: VoiceClip, usedText: boolean): void {
  messenger.sendVoice(clip, usedText);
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
  submit();
}
const kho = useKhoComposer({
  chat: () => `${props.platform} ${messenger.activeKey}`,
  nick: () => khoKey(props.platform, row.value?.account || ''),
  platform: platform.name,
  accept: platform.accept,
  voice: voiceFormat,
  text: () => draft.value,
  write: (item, replace) => {
    draft.value = replace ? khoText(item) : `${draft.value.trimEnd()}\n${khoText(item)}`;
  },
  staged: () => messenger.activeStaged,
  stage: messenger.stageUploaded,
  unstage: messenger.unstage,
  sendVoice: (clip) => sendVoice(clip, false),
  focus: () => void nextTick(() => inputRef.value?.focus()),
});
function onKeydown(e: KeyboardEvent): void {
  if (mentions.onKey(e)) return;
  // isComposing: đang gõ dở dấu tiếng Việt thì Enter không gửi
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  if (window.matchMedia('(pointer: coarse)').matches) return;
  e.preventDefault();
  // Đang gõ /stk thì Enter là lấy mẫu đầu tiên, không gửi chữ đó cho khách
  const first = kho.suggestions.value[0];
  if (first) kho.use(first);
  else submit();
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
// ---- Nhãn dán và GIF ----

const stickerAccount = computed(() =>
  row.value ? messenger.stickerAccount(row.value.account) : ''
);
const hasStickers = computed(
  () => Boolean(stickerAccount.value) && stickerPlatformInfo(stickerAccount.value).media
);
/** Biết được nhãn dán này thuộc bộ nào thì mở được cả bộ */
const hasPack = (m: MessengerMessage): boolean =>
  hasStickers.value && m.kind === 'sticker' && !m.deleted && (isZalo || Boolean(m.sticker?.pack));

async function openPack(m: MessengerMessage): Promise<void> {
  if (!row.value) return;
  const { account, id: chat } = row.value;
  try {
    const { set, id } = await stickerApi.packOfMessage(
      messenger.stickerAccount(account),
      chat,
      m.id
    );
    if (set) packView.value = { set, id };
    else toast.info('Nhãn dán này không thuộc bộ nào');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
/** Bấm vào nhãn dán: mở cả bộ, không rõ bộ thì xem hình lớn */
function onSticker(m: MessengerMessage, view: BubbleView): void {
  if (hasPack(m)) void openPack(m);
  else if (!view.stickerMoves) lightboxUrl.value = view.sticker;
}
function pickSticker(item: StickerItem): void {
  packView.value = null;
  void messenger.sendSticker(item, false);
}
function menuSticker(action: 'pack' | 'fave' | 'gif'): void {
  const message = menu.value?.message;
  menu.value = null;
  if (!message || !row.value) return;
  const ref = { id: '', chat: row.value.id, msg: message.id };
  if (action === 'pack') void openPack(message);
  else if (action === 'fave') void stickerStore.faveMessage(stickerAccount.value, ref);
  else void stickerStore.saveGif(stickerAccount.value, ref, true);
}

function stage(files: File[]): void {
  if (files.length === 0) return;
  if (platform.accept === null) toast.error(`${platform.name} hiện chỉ gửi được chữ`);
  else void messenger.stageFiles(files);
}
function pickFiles(e: Event): void {
  const el = e.target as HTMLInputElement;
  stage(Array.from(el.files || []));
  el.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const files = Array.from(e.clipboardData?.files || []);
  if (files.length === 0) return;
  e.preventDefault();
  stage(files);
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
const KEPT_KINDS = ['image', 'video', 'audio', 'file'];
const canKeep = (m: MessengerMessage): boolean =>
  !m.deleted &&
  !m.call &&
  m.status !== 'failed' &&
  (Boolean(m.text) || (KEPT_KINDS.includes(m.kind) && Boolean(mediaUrl(m))));
/** Cất tin nhắn vào Kho nội dung. Đang bôi đen thì chỉ lấy đoạn đó */
function menuKeep(): void {
  const m = menu.value?.message;
  const selected = window.getSelection()?.toString().trim() || '';
  menu.value = null;
  if (!m || !row.value) return;
  const url = KEPT_KINDS.includes(m.kind) ? mediaUrl(m) : '';
  const file: ChatFile = {
    url,
    name: m.fileName || '',
    kind: m.kind as ChatFile['kind'],
    size: m.size,
    // Ảnh của Zalo nằm trên máy chủ Zalo, trình duyệt không tự lấy về được
    ...(isZalo && {
      phone: [
        'zalo/chat/keep',
        {
          id: row.value.account,
          chat: row.value.id,
          message: m.id,
          ...zaloHiddenKey(row.value.account),
        },
      ],
    }),
  };
  kho.saveMessage(escapeHtml(selected || m.text), selected || !url ? [] : [file]);
}
/** Ghi tin này thành một việc cần làm, nhớ luôn khách và nick */
function menuTodo(): void {
  const m = menu.value?.message;
  const selected = window.getSelection()?.toString().trim() || '';
  menu.value = null;
  if (m && crmTarget.value) todos.addFromMessage(crmTarget.value, selected || m.text);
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
  if (e.key !== 'Escape' || pane?.selected.value === false) return;
  if (lightboxUrl.value) lightboxUrl.value = '';
  else if (menu.value) menu.value = null;
  else if (panelOpen.value || voiceOpen.value) panelOpen.value = voiceOpen.value = false;
  else messenger.replyingTo = null;
}
onMounted(() => window.addEventListener('keydown', onEscape));
// Sang ô khác thì cất các bảng của ô này
watch(
  () => pane?.selected.value,
  (on) => on === false && (panelOpen.value = voiceOpen.value = false)
);
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape));
</script>

<template>
  <section
    v-if="row"
    :data-chat="props.platform"
    :data-link-nick="khoKey(props.platform, row.account)"
    class="flex h-full min-h-0 w-full min-w-0 flex-col bg-[#0e1621]"
  >
    <header
      class="chat-head flex shrink-0 items-center gap-2 border-b border-black/25 bg-[#17212b] px-3 py-2.5 lg:gap-3 lg:px-5"
    >
      <button
        type="button"
        class="-ml-1 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 lg:hidden"
        aria-label="Quay lại danh sách"
        @click="pane ? pane.back() : leaveChat(() => messenger.select(null))"
      >
        <ArrowLeft class="h-5 w-5" />
      </button>
      <FacebookAvatar
        :src="platform.mediaUrl(row.account, row.avatar)"
        :faces="platform.faces(row)"
        :name="row.name"
      />
      <PaneMark v-if="pane" />
      <div class="@container min-w-0 flex-1">
        <div class="flex items-center gap-1.5 lg:gap-2">
          <h3 class="truncate text-sm font-bold text-white lg:text-[15px]" :title="row.name">
            {{ row.name }}
          </h3>
          <RenameButton v-if="crmTarget" :target="crmTarget" />
          <Pin v-if="row.pinned" class="h-3 w-3 shrink-0 text-slate-400" aria-label="Đã ghim" />
          <BellOff v-if="row.muted" class="h-3 w-3 shrink-0 text-slate-400" aria-label="Đã tắt thông báo" />
        </div>
        <!-- Thiếu chỗ thì cắt phần trạng thái, tên nick luôn phải thấy -->
        <p class="flex min-w-0 text-[11px] whitespace-pre text-slate-400 lg:text-xs">
          <span
            class="truncate"
            :class="[online && activity ? 'text-emerald-400' : '', nickFirst && 'hidden @3xs:inline']"
            >{{ activity || (row.dm ? 'Tin nhắn riêng' : 'Nhóm') }}</span
          >
          <span
            class="shrink-0 truncate"
            :class="nickFirst ? 'max-w-full @3xs:max-w-[60%]' : 'max-w-[60%]'"
          >
            <span :class="nickFirst && 'hidden @3xs:inline'">&nbsp;·&nbsp;</span><span :class="activity && 'hidden @xs:inline'">nhắn bằng </span
            ><b class="font-semibold text-(--chat-tick)">{{ row.accountName }}</b>
          </span>
        </p>
      </div>
      <ChatAutoButton
        v-if="row.dm && !row.hidden && !row.blocked && (!pane || pane.showAuto.value)"
        :platform="props.platform"
        :account="row.account"
        :chat="row.id"
        :name="row.name"
        :nick="row.accountName"
        :last-message="messenger.messages.at(-1)?.id"
      />
      <div class="chat-extra contents">
      <CallButtons v-if="callTarget" :target="callTarget" />
      <WebCallButton
        v-else-if="row.dm && (props.platform === 'messenger' || props.platform === 'instagram')"
        :platform="props.platform"
        :chat="row.id"
        :nick="row.accountName"
      />
      <CustomerButtons v-if="crmTarget" :target="crmTarget" phone="profile" />
      <GroupMembersButton v-if="!row.dm" />
      <ChatTranslateButton v-if="convKey" :conv-key="convKey" />
      <KhoButton />
      <!-- Zalo có mục này trong nút ba chấm rồi -->
      <button
        v-if="!isZalo"
        type="button"
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white"
        title='Báo "đã xem" cho người kia'
        aria-label="Báo đã xem cho người kia"
        @click="messenger.markSeen()"
      >
        <Eye class="h-4.5 w-4.5" />
      </button>
      <button
        v-if="isZalo"
        type="button"
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white"
        title="Ghim, ẩn, tắt thông báo, xóa"
        aria-label="Tuỳ chọn cuộc trò chuyện"
        @click="openChatMenu"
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
        @dragover.prevent
        @drop.prevent="stage(Array.from($event.dataTransfer?.files || []))"
      >
        <div ref="content">
          <p v-if="messenger.messagesError" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
            {{ messenger.messagesError }}
            <button type="button" class="ml-1 font-semibold underline" @click="messenger.loadMessages()">
              Thử lại
            </button>
          </p>
          <ChatSkeleton
            v-else-if="messenger.messagesLoading && messenger.messages.length === 0"
            :last="row.last.id ? messengerPreview(row.last) : ''"
            :mine="row.last.mine"
          />
          <button
            v-if="messenger.hasOlder"
            type="button"
            :disabled="messenger.olderLoading"
            class="mx-auto flex items-center gap-2 rounded-full bg-[#1e2c3a] px-4 py-1.5 text-xs font-semibold text-(--chat-tick) hover:brightness-125 disabled:opacity-60"
            @click="loadOlder"
          >
            <Loader2 v-if="messenger.olderLoading" class="h-3.5 w-3.5 animate-spin" />
            Xem tin cũ hơn
          </button>
          <p
            v-else-if="platform.name === 'Zalo' && messenger.messages.length"
            class="px-6 py-1 text-center text-[11px] text-slate-400"
          >
            Tin cũ hơn xem trong app Zalo
          </p>

          <ChatBubble
            v-for="e in entries"
            :key="e.key"
            :view="e.view"
            :arrived="justArrived(e.key)"
            :conv-key="convKey"
            :plain-text="e.m.deleted ? '' : e.m.text"
            :translate-manual="translatedIds.has(e.m.id)"
            :translate-context="recentContext"
            @menu="openMenu($event, e.m)"
            @react="messenger.react(e.m, $event)"
            @zoom="lightboxUrl = $event"
            @sticker="onSticker(e.m, e.view)"
            @jump="jumpToMessage(scroller, $event)"
            @close-translate="clearTranslateMsg(e.m.id)"
          >
            <template #avatar>
              <FacebookAvatar
                :src="platform.mediaUrl(row.account, row.dm ? row.avatar : e.m.senderAvatar)"
                :name="row.dm ? row.name : e.m.senderName || platform.stranger"
                :title="row.dm ? row.name : e.m.senderName"
                size="sm"
              />
            </template>
            <template v-if="seenMark && e.m.id === seenMark.id && e.m.status !== 'failed'">
              <SeenMark
                :viewers="seenMark.viewers"
                :count="seenMark.count"
                :group="!row.dm"
                @open="namesOf = namesOf === e.m.id ? '' : e.m.id"
              />
              <p v-if="namesOf === e.m.id" class="mt-0.5 text-right text-[11px] text-slate-400">
                {{ seenText(seenMark.viewers, seenMark.count) }}
              </p>
            </template>
            <SendProgress :id="e.key" />
            <p v-if="e.m.status === 'failed'" class="mt-1 px-1 text-right text-[11px] text-rose-300">
              Chưa gửi được{{ e.m.error ? `: ${e.m.error}` : '' }}
              <button
                v-if="e.m.text"
                type="button"
                class="ml-1 inline-flex cursor-pointer items-center gap-1 font-semibold underline"
                @click="retry(e.m)"
              >
                <RotateCcw class="h-3 w-3" /> Soạn lại
              </button>
            </p>
          </ChatBubble>
          <TypingBubble :typers="messenger.typersOf(row.account, row.id)" :dm="row.dm">
            <template #avatar="{ who }">
              <FacebookAvatar
                :src="platform.mediaUrl(row.account, row.dm ? row.avatar : who.avatar)"
                :name="row.dm ? row.name : who.name || platform.stranger"
                size="sm"
              />
            </template>
          </TypingBubble>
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
      class="chat-foot relative shrink-0 border-t border-black/25 bg-[#17212b] px-2.5 pt-2 lg:px-4 lg:pt-2.5"
      style="padding-bottom: max(0.625rem, env(safe-area-inset-bottom))"
    >
      <!-- Điện thoại nằm trên ô nhập, máy tính nổi lên -->
      <StickerPanel
        v-if="panelOpen"
        :key="stickerAccount"
        :account="stickerAccount"
        :nick="row.accountName"
        class="chat-float z-20 mb-2 lg:absolute lg:right-3 lg:bottom-full lg:w-[440px]"
        @emoji="insertEmoji"
        @sticker="messenger.sendSticker($event, false)"
        @gif="messenger.sendSticker($event, true)"
        @close="panelOpen = false"
      />
      <VoicePanel
        v-if="voiceOpen"
        :key="messenger.activeKey"
        :text="draft"
        :format="voiceFormat"
        :nick="stickerAccount"
        :nick-name="row.accountName"
        :dictate-only="platform.accept === null"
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
      <MentionPicker
        v-if="mentions.open.value"
        :list="mentions.list.value"
        :index="mentions.index.value"
        :loading="mentions.loading.value"
        :error="mentions.error.value"
        :photo="(m) => platform.mediaUrl(row?.account || '', m.avatar)"
        @pick="mentions.pick"
      />
      <p v-if="offline" class="mb-2 rounded-2xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
        {{ offline }}
      </p>
      <div
        v-if="messenger.replyingTo"
        class="mb-2 flex items-center gap-2.5 rounded-xl bg-black/20 px-3 py-2 text-xs"
      >
        <Reply class="h-4 w-4 shrink-0 text-(--chat-tick)" />
        <div class="min-w-0 flex-1 border-l-2 border-(--chat-tick) pl-2">
          <p class="truncate font-semibold text-(--chat-tick)">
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
      <KhoNote :nicks="kho.borrowed.value" />
      <StagedFiles
        v-if="messenger.activeStaged.length"
        :files="messenger.activeStaged"
        @remove="messenger.unstage(messenger.activeStaged[$event].id)"
      />
      <div class="flex items-end gap-2 lg:gap-2.5">
        <div
          class="flex min-w-0 flex-1 items-end gap-0.5 rounded-[22px] border border-white/10 bg-[#0e1621] px-1.5 py-1 transition focus-within:border-(--chat-accent)"
        >
          <input ref="fileRef" type="file" multiple :accept="platform.accept || undefined" class="hidden" @change="pickFiles" />
          <button
            v-if="platform.accept !== null"
            type="button"
            class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/90 hover:text-(--chat-tick)"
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
              layoutStore.isDesktop && messenger.canTag && !row.dm
                ? 'Nhắn tin, gõ / để lấy mẫu, @ để tag'
                : layoutStore.isDesktop
                  ? 'Nhắn tin, gõ / để lấy mẫu'
                  : 'Nhắn tin...'
            "
            aria-label="Nhắn tin"
            :class="platform.accept === null && 'pl-2'"
            class="max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
            @keydown="onKeydown"
            @input="mentions.update"
            @click="mentions.update"
            @keyup.left="mentions.update"
            @keyup.right="mentions.update"
            @blur="mentions.hide"
            @paste="onPaste"
          />
          <KhoButton v-if="!draft.trim()" foot />
          <button
            type="button"
            class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition active:scale-95"
            :class="
              panelOpen
                ? 'bg-(--chat-accent)/25 text-(--chat-tick)'
                : 'text-slate-400 hover:bg-slate-800/90 hover:text-(--chat-tick)'
            "
            :title="hasStickers ? 'Biểu cảm, nhãn dán, GIF' : 'Biểu cảm'"
            :aria-label="hasStickers ? 'Biểu cảm, nhãn dán, GIF' : 'Biểu cảm'"
            :aria-expanded="panelOpen"
            @click="voiceOpen = false; panelOpen = !panelOpen"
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
            @click="panelOpen = false; voiceOpen = false; translateOpen = !translateOpen"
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
            :title="
              platform.accept === null
                ? 'Nói để nhập chữ'
                : 'Gửi ghi âm: giọng AI đọc, tự nói hoặc nói ra chữ'
            "
            :aria-label="platform.accept === null ? 'Nói để nhập chữ' : 'Gửi ghi âm'"
            :aria-expanded="voiceOpen"
            @click="panelOpen = false; translateOpen = false; voiceOpen = !voiceOpen"
          >
            <Mic class="h-4.5 w-4.5" />
          </button>
        </div>
        <button
          type="button"
          :disabled="!canSend"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-90"
          :class="
            canSend
              ? 'cursor-pointer bg-(--chat-accent) text-white hover:brightness-110'
              : 'cursor-not-allowed bg-slate-800/80 text-slate-500'
          "
          title="Gửi (Enter), xuống dòng (Shift+Enter)"
          aria-label="Gửi"
          @click="submit"
        >
          <Send class="h-4.5 w-4.5" />
        </button>
      </div>
    </footer>

    <PackModal
      v-if="packView"
      :account="stickerAccount"
      :set="packView.set"
      :picked-id="packView.id"
      @close="packView = null"
      @pick="pickSticker"
    />
    <ZaloShareDialog v-if="sharing" v-bind="sharing" @close="sharing = null" />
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
            v-if="menu.message.text && !menu.message.deleted"
            type="button"
            role="menuitem"
            class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @click="triggerTranslateMsg(menu.message.id)"
          >
            <Languages class="h-4 w-4 text-(--chat-tick)" /> Dịch sang tiếng Việt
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
            v-if="canKeep(menu.message)"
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
            v-if="!menu.message.deleted"
            type="button"
            role="menuitem"
            class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
            :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
            @mousedown.prevent
            @click="menuTodo"
          >
            <ListTodo class="h-4 w-4 text-emerald-300" /> Thêm vào Việc cần làm
          </button>
          <template v-if="hasStickers && !menu.message.deleted">
            <button
              v-if="hasPack(menu.message)"
              type="button"
              role="menuitem"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
              :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
              @click="menuSticker('pack')"
            >
              <Library class="h-4 w-4 text-sky-400" /> Xem cả bộ nhãn dán
            </button>
            <button
              v-if="menu.message.kind === 'sticker'"
              type="button"
              role="menuitem"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
              :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
              @click="menuSticker('fave')"
            >
              <Star class="h-4 w-4 text-amber-300" /> Thêm vào nhãn dán yêu thích
            </button>
            <button
              v-if="menu.message.gif"
              type="button"
              role="menuitem"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 text-left font-medium text-slate-100 transition hover:bg-slate-800"
              :class="menu.sheet ? 'py-3 text-sm' : 'py-2 text-xs'"
              @click="menuSticker('gif')"
            >
              <ImageIcon class="h-4 w-4 text-sky-400" /> Lưu GIF
            </button>
          </template>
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
      </Transition>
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
    class="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0e1621] p-6 text-center"
  >
    <MessageCircle class="h-10 w-10 text-slate-600" />
    <p class="text-sm text-slate-400">Chọn một cuộc trò chuyện để đọc và trả lời.</p>
    <p class="max-w-sm text-xs text-slate-500">
      Mở xem ở đây người kia không thấy "đã xem". Muốn báo thì bấm {{ isZalo ? 'nút ba chấm' : 'hình con mắt' }}.
    </p>
  </section>
  <CustomerPanel v-if="crmTarget" :target="crmTarget" :lines="customerLines" />
  <KhoSide v-if="crmTarget" :composer="kho" :conv-id="crmTarget.convId" />
  <GroupMembersSide
    v-if="row && !row.dm"
    :platform="props.platform"
    :account="row.account"
    :chat="row.id"
    :group-name="row.name"
    :nick="row.accountName"
    :can-tag="messenger.canTag"
    @tag="tagPerson"
  />
</template>

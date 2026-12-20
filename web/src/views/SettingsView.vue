<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlertTriangle,
  ArrowLeft,
  BellOff,
  BellRing,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  KeyRound,
  LayoutPanelLeft,
  Loader2,
  LogOut,
  MessageSquareHeart,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Radar,
  RotateCcw,
  Save,
  Search,
  Send,
  Server,
  Share,
  ShieldCheck,
  Smartphone,
  Trash2,
  Volume2,
  Wifi,
  WifiOff,
  X,
  XCircle,
  Zap,
} from 'lucide-vue-next';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import TelegramMediaGrid, { type MediaGridItem } from '@/components/common/TelegramMediaGrid.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import AutoReplySettingsPanel from '@/components/settings/AutoReplySettingsPanel.vue';
import NotificationFormatPanel from '@/components/settings/NotificationFormatPanel.vue';
import RingtonePicker from '@/components/settings/RingtonePicker.vue';
import { buildUploadedMediaUrl, getWorkerBaseUrl, setWorkerBaseUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMonitorStore } from '@/stores/monitor';
import { useRingtonesStore } from '@/stores/ringtones';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment, QuickReplyDoc } from '@/types';
import { usePwaState } from '@/utils/pwa';
import { playRingtone, playingRingtoneId, stopRingtone } from '@/utils/sound';
import { extractPlainText, renderTelegramHtmlSafe } from '@/utils/telegramFormat';

type SettingsSectionId =
  | 'pwa'
  | 'notifications'
  | 'quick_replies'
  | 'auto_reply'
  | 'worker'
  | 'workspace';

const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const confirmModal = useConfirmStore();
const inboxStore = useInboxStore();
const layoutStore = useLayoutStore();
const monitorStore = useMonitorStore();
const ringtonesStore = useRingtonesStore();
const toast = useToastStore();
const pwa = usePwaState();

// Active category & mobile list<->detail navigation
const activeSection = ref<SettingsSectionId>('pwa');
const mobileDetailOpen = ref(false);
const menuSearch = ref('');

// Worker / Cloudflare Tunnel URL
const savedWorkerUrl = ref(getWorkerBaseUrl());
const workerUrl = ref(savedWorkerUrl.value);
const isWorkerUrlDirty = computed(
  () => workerUrl.value.trim().replace(/\/+$/, '') !== savedWorkerUrl.value.trim().replace(/\/+$/, '')
);
const checkingHealth = ref(false);
const healthResult = ref<{ status: 'ok' | 'warn' | 'error'; message: string } | null>(null);

// PWA & Web Push VAPID Key
const savedVapidKey = ref('');
const vapidKeyInput = ref('');
const isVapidDirty = computed(() => vapidKeyInput.value.trim() !== savedVapidKey.value.trim());
const savingVapid = ref(false);
const testingPush = ref(false);
const installingPwa = ref(false);

// Notification settings form
const notifyDm = ref(true);
const muteArchive = ref(true);
const notifyArchivedDm = ref(false);
const notifyGroupReply = ref(true);
const notifyGroupMention = ref(true);
const notifyWatchlistGroups = ref(true);
const notifyArchivedGroups = ref(false);
const soundEnabled = ref(true);
const browserNotifEnabled = ref(true);
const keywordsText = ref('');
const alertBotEnabled = ref(false);
const alertBotToken = ref('');
const alertBotChatId = ref('');
const savingNotif = ref(false);
const enablingPush = ref(false);

// Quick reply form & filter (supports rich Telegram HTML formatting + up to 10 photos/videos)
const editingQrId = ref<string | null>(null);
const qrShortcut = ref('');
const qrTitle = ref('');
const qrAccountId = ref('all');
const qrContent = ref('');
const qrAttachments = ref<MediaAttachment[]>([]);
const qrSearch = ref('');
const savingQr = ref(false);

const autoReplyEnabledCount = computed(() => {
  const s = inboxStore.autoReplySettings;
  let count = 0;
  for (const acc of accountsStore.accounts) {
    const r = s.byAccount[acc.id];
    const enabled = r ? Boolean(r.enabled) : Boolean(s.defaultRule.enabled);
    if (enabled) count++;
  }
  return count;
});

const sections = computed(() => [
  {
    id: 'pwa' as SettingsSectionId,
    title: 'App điện thoại & Push',
    subtitle:
      pwa.notificationPermission.value === 'granted'
        ? pwa.isStandalone.value
          ? 'App PWA · Push đã bật'
          : 'Web Push đã bật'
        : pwa.notificationPermission.value === 'denied'
          ? 'Thông báo đang bị chặn'
          : 'Cài PWA & bật thông báo đẩy',
    description:
      'Cài đặt TeleHub lên màn hình chính điện thoại (PWA) và kích hoạt Web Push / FCM để nhận tin nhắn kể cả khi khoá máy.',
    icon: Smartphone,
    iconBg: 'bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30',
    keywords: 'pwa app điện thoại mobile push fcm vapid thông báo đẩy iphone android ios bộ chuông nhạc chuông âm thanh ringtone zalo telegram facebook messenger custom tự tải định dạng format mẫu hiển thị ẩn nội dung riêng tư màn hình khóa inapp',
    badge: pwa.notificationPermission.value === 'granted' ? 'Bật' : null,
    badgeClass: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30',
  },
  {
    id: 'notifications' as SettingsSectionId,
    title: 'Bộ lọc thông báo',
    subtitle: muteArchive.value
      ? 'Tắt Archive · Lọc DM, Reply/Tag'
      : 'Đang theo dõi cả Archive & Bên ngoài',
    description:
      'Tuỳ chỉnh chính xác loại tin nhắn được đổ chuông, từ khoá bắt khách trong nhóm và chuyển tiếp sang Bot Telegram cá nhân.',
    icon: BellRing,
    iconBg: 'bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30',
    keywords: 'thông báo chuông archive dm reply mention từ khoá bot lọc inbox',
    badge: muteArchive.value ? 'Tắt Archive' : null,
    badgeClass: 'bg-slate-800 text-slate-300',
  },
  {
    id: 'quick_replies' as SettingsSectionId,
    title: 'Mẫu trả lời nhanh',
    subtitle:
      inboxStore.quickReplies.length > 0
        ? `Gõ / trong khung chat để chèn nhanh`
        : 'Chưa có mẫu gõ tắt nào',
    description:
      'Tạo sẵn câu trả lời thường dùng (menu, số tài khoản, báo giá...) theo từng nick hoặc dùng chung cả 11 nick.',
    icon: Zap,
    iconBg: 'bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30',
    keywords: 'mẫu trả lời nhanh quick reply gõ tắt / shortcut template',
    badge: inboxStore.quickReplies.length > 0 ? String(inboxStore.quickReplies.length) : null,
    badgeClass: 'bg-sky-500/20 text-sky-300',
  },
  {
    id: 'auto_reply' as SettingsSectionId,
    title: 'Tự động trả lời (Auto-Reply)',
    subtitle:
      autoReplyEnabledCount.value > 0
        ? `Đang bật cho ${autoReplyEnabledCount.value}/${accountsStore.accounts.length} nick · DM 1-1`
        : 'Chào khách mới, khách cũ & khung giờ chỉ định',
    description:
      'Tự động chào khách mới nhắn lần đầu, khách cũ lâu ngày quay lại và trả lời theo khung giờ chỉ định (miễn phí cho cả 11 nick).',
    icon: MessageSquareHeart,
    iconBg: 'bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30',
    keywords: 'tự động trả lời auto reply chào mừng greeting khách mới khách cũ khung giờ chỉ định typing delay',
    badge:
      autoReplyEnabledCount.value > 0
        ? `${autoReplyEnabledCount.value}/${accountsStore.accounts.length}`
        : null,
    badgeClass: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30',
  },
  {
    id: 'worker' as SettingsSectionId,
    title: 'Kết nối Worker & Server',
    subtitle: accountsStore.firestoreQuotaExceeded
      ? 'Hết Quota Firebase'
      : accountsStore.isWorkerOnline
        ? `Worker Online · ${accountsStore.onlineAccounts.length}/${accountsStore.accounts.length} acc`
        : 'Worker đang Offline',
    description:
      'Cấu hình địa chỉ Worker Media Server (Localhost hoặc Cloudflare Tunnel) để truyền ảnh/video và đồng bộ MTProto thời gian thực.',
    icon: Server,
    iconBg: accountsStore.isWorkerOnline
      ? 'bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30'
      : 'bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30',
    keywords: 'worker server cloudflare tunnel api url localhost media health kết nối',
    badge: accountsStore.isWorkerOnline ? 'Online' : 'Offline',
    badgeClass: accountsStore.isWorkerOnline
      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
      : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30',
  },
  {
    id: 'workspace' as SettingsSectionId,
    title: 'Giao diện & Phiên đăng nhập',
    subtitle: authStore.user?.email || 'Quản trị viên Firebase',
    description:
      'Quản lý bố cục các cột đóng/mở, kích thước kéo giãn trên máy tính và thông tin phiên đăng nhập hiện tại.',
    icon: LayoutPanelLeft,
    iconBg: 'bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30',
    keywords: 'giao diện bố cục sidebar kích thước reset tài khoản đăng xuất logout phiên',
    badge: null,
    badgeClass: '',
  },
]);

const filteredSections = computed(() => {
  const q = menuSearch.value.trim().toLowerCase();
  if (!q) return sections.value;
  return sections.value.filter((s) =>
    `${s.title} ${s.subtitle} ${s.keywords}`.toLowerCase().includes(q)
  );
});

const currentSection = computed(
  () => sections.value.find((s) => s.id === activeSection.value) || sections.value[0]
);

const filteredQuickReplies = computed(() => {
  const q = qrSearch.value.trim().toLowerCase();
  if (!q) return inboxStore.quickReplies;
  return inboxStore.quickReplies.filter((qr) => {
    const accName =
      qr.accountId === 'all'
        ? 'tất cả'
        : accountsStore.getAccountById(qr.accountId)?.nick || qr.accountId;
    return `${qr.shortcut} ${qr.title} ${qr.content} ${accName}`.toLowerCase().includes(q);
  });
});

function selectSection(id: SettingsSectionId) {
  activeSection.value = id;
  mobileDetailOpen.value = true;
}

function hydrateNotificationForm() {
  const s = inboxStore.notifSettings;
  notifyDm.value = s.notifyDm;
  muteArchive.value = s.muteArchive ?? true;
  notifyArchivedDm.value = s.notifyArchivedDm ?? false;
  notifyGroupReply.value = s.notifyGroupReply;
  notifyGroupMention.value = s.notifyGroupMention;
  notifyWatchlistGroups.value = s.notifyWatchlistGroups;
  notifyArchivedGroups.value = s.notifyArchivedGroups ?? false;
  soundEnabled.value = s.soundEnabled;
  browserNotifEnabled.value = s.browserNotifEnabled;
  keywordsText.value = (s.keywords || []).join(', ');
  alertBotEnabled.value = Boolean(s.alertBotEnabled);
  alertBotToken.value = s.alertBotToken || '';
  alertBotChatId.value = s.alertBotChatId || '';
  const effectiveKey = inboxStore.getEffectiveVapidKey().trim();
  savedVapidKey.value = effectiveKey;
  if (!vapidKeyInput.value) {
    vapidKeyInput.value = effectiveKey;
  }
}

onMounted(() => {
  hydrateNotificationForm();
  pwa.refreshNotificationPermission();
});

// Sound can also be switched on from the ringtone picker
watch(
  () => inboxStore.notifSettings.soundEnabled,
  (val) => {
    soundEnabled.value = val;
  }
);

watch(
  () => inboxStore.notifSettings.fcmVapidKey,
  (val) => {
    const cleaned = (val || '').trim();
    const wasClean = vapidKeyInput.value.trim() === savedVapidKey.value.trim();
    savedVapidKey.value = cleaned;
    if (wasClean || !vapidKeyInput.value.trim()) {
      vapidKeyInput.value = cleaned;
    }
  }
);

function saveWorkerEndpoint() {
  if (!isWorkerUrlDirty.value) return;
  setWorkerBaseUrl(workerUrl.value);
  savedWorkerUrl.value = getWorkerBaseUrl();
  workerUrl.value = savedWorkerUrl.value;
  toast.success('Đã lưu địa chỉ Worker Media Server.');
}

async function testWorkerHealth() {
  checkingHealth.value = true;
  healthResult.value = null;
  try {
    const base = workerUrl.value.trim().replace(/\/+$/, '');
    const res = await fetch(`${base}/api/health`);
    const data = await res.json();
    if (res.ok && data.ok) {
      healthResult.value = {
        status: 'ok',
        message: `Kết nối thành công! Đang online ${data.accountsConnected} tài khoản Telegram.`,
      };
    } else {
      healthResult.value = {
        status: 'warn',
        message: `Phản hồi bất thường từ Worker (HTTP ${res.status}).`,
      };
    }
  } catch (err) {
    healthResult.value = {
      status: 'error',
      message: `Không kết nối được Worker tại ${workerUrl.value} (${(err as Error).message}).`,
    };
  } finally {
    checkingHealth.value = false;
  }
}

async function handleInstallPwa() {
  installingPwa.value = true;
  try {
    const outcome = await pwa.promptPwaInstall();
    if (outcome === 'accepted') {
      toast.success('Đã thêm TeleHub lên màn hình chính điện thoại!');
    } else if (outcome === 'unavailable') {
      toast.info('Hãy dùng menu trình duyệt → "Cài đặt ứng dụng / Thêm vào màn hình chính".');
    }
  } finally {
    installingPwa.value = false;
  }
}

async function handleSaveVapidKey() {
  if (!isVapidDirty.value) return;
  savingVapid.value = true;
  try {
    const cleaned = vapidKeyInput.value.trim();
    await inboxStore.saveVapidKey(cleaned);
    savedVapidKey.value = cleaned;
    vapidKeyInput.value = cleaned;
    toast.success('Đã lưu Firebase Web Push VAPID Key.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingVapid.value = false;
  }
}

async function saveNotificationRules() {
  savingNotif.value = true;
  try {
    const keywords = keywordsText.value
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    await inboxStore.saveNotificationSettings({
      notifyDm: notifyDm.value,
      muteArchive: muteArchive.value,
      notifyArchivedDm: muteArchive.value ? false : notifyArchivedDm.value,
      notifyGroupReply: notifyGroupReply.value,
      notifyGroupMention: notifyGroupMention.value,
      notifyWatchlistGroups: notifyWatchlistGroups.value,
      notifyArchivedGroups: muteArchive.value ? false : notifyArchivedGroups.value,
      soundEnabled: soundEnabled.value,
      browserNotifEnabled: browserNotifEnabled.value,
      keywords,
      alertBotEnabled: alertBotEnabled.value,
      alertBotToken: alertBotToken.value.trim(),
      alertBotChatId: alertBotChatId.value.trim(),
      fcmVapidKey: vapidKeyInput.value.trim(),
    });
    toast.success('Đã lưu cài đặt thông báo.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingNotif.value = false;
  }
}

function toggleSelectedRingtone() {
  if (playingRingtoneId.value === ringtonesStore.selected.id) stopRingtone();
  else void playRingtone(ringtonesStore.selected.id);
}

async function handleEnablePush() {
  enablingPush.value = true;
  try {
    const msg = await inboxStore.enableBrowserAndFcmPush(vapidKeyInput.value);
    toast.success(msg);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    enablingPush.value = false;
  }
}

async function handleSendTestPush() {
  testingPush.value = true;
  try {
    const msg = await inboxStore.sendTestNotification();
    toast.success(msg);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    testingPush.value = false;
  }
}

function getQuickReplyMediaItems(qr: QuickReplyDoc): MediaGridItem[] {
  return (qr.attachments || []).map((att) => ({
    id: att.id,
    src: buildUploadedMediaUrl(att.filename, authStore.idToken),
    kind: att.kind,
    alt: att.originalName,
    spoiler: att.spoiler,
  }));
}

function startEditQuickReply(qr: QuickReplyDoc) {
  editingQrId.value = qr.id;
  qrShortcut.value = qr.shortcut;
  qrTitle.value = qr.title;
  qrAccountId.value = qr.accountId || 'all';
  qrContent.value = qr.content || '';
  qrAttachments.value = (qr.attachments || []).map((a) => ({ ...a }));
}

function cancelEditQuickReply() {
  editingQrId.value = null;
  qrShortcut.value = '';
  qrTitle.value = '';
  qrAccountId.value = 'all';
  qrContent.value = '';
  qrAttachments.value = [];
}

async function saveQuickReplyForm() {
  const hasText = Boolean(extractPlainText(qrContent.value || '').trim());
  const hasMedia = qrAttachments.value.length > 0;
  if (!qrShortcut.value.trim() || (!hasText && !hasMedia)) {
    toast.error('Hãy nhập mã gõ tắt (VD: menu) và nội dung hoặc ảnh đính kèm.');
    return;
  }
  savingQr.value = true;
  try {
    const isEditing = Boolean(editingQrId.value);
    await inboxStore.saveQuickReply(
      {
        shortcut: qrShortcut.value,
        title: qrTitle.value.trim() || qrShortcut.value.trim(),
        accountId: qrAccountId.value,
        content: hasText ? qrContent.value : '',
        attachments: qrAttachments.value,
      },
      editingQrId.value || undefined
    );
    cancelEditQuickReply();
    toast.success(isEditing ? 'Đã cập nhật mẫu trả lời nhanh!' : 'Đã thêm mẫu trả lời nhanh!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingQr.value = false;
  }
}

async function removeQuickReply(qr: QuickReplyDoc) {
  const ok = await confirmModal.ask({
    title: 'Xoá mẫu trả lời nhanh',
    message: `Bạn có chắc muốn xoá mẫu "/${qr.shortcut}" (${qr.title})?`,
    confirmText: 'Xoá mẫu',
    variant: 'danger',
  });
  if (!ok) return;
  await inboxStore.deleteQuickReply(qr.id);
  toast.success(`Đã xoá mẫu /${qr.shortcut}.`);
}

function handleResetDesktopLayout() {
  layoutStore.resetAll();
  toast.success('Đã khôi phục toàn bộ cột và kích thước PC về mặc định.');
}

async function handleSignOut() {
  const ok = await confirmModal.ask({
    title: 'Đăng xuất khỏi TeleHub',
    message: 'Bạn có chắc muốn đăng xuất tài khoản quản trị trên thiết bị này?',
    detail: 'Các nick Telegram trên Worker vẫn tiếp tục hoạt động bình thường.',
    confirmText: 'Đăng xuất',
    variant: 'warning',
  });
  if (!ok) return;
  await authStore.logout();
  await router.push('/login');
}
</script>

<template>
  <!-- Telegram Console 2-Pane Settings Layout matching Inbox, Composer & Scheduler -->
  <div class="flex h-full w-full overflow-hidden bg-slate-950">
    <!-- Left Settings Navigation List Pane (Collapsible + Resizable on PC, Fullscreen List on Mobile) -->
    <aside
      v-if="!layoutStore.isDesktop || layoutStore.settingsListOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.settingsListWidth}px` } : undefined"
      class="h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-slate-900/70 lg:flex lg:flex-none lg:border-r lg:border-slate-800"
      :class="[
        mobileDetailOpen ? 'hidden lg:flex' : 'flex',
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <!-- Top Header + Search -->
      <div class="space-y-2.5 border-b border-slate-800 p-3.5 pt-[max(0.875rem,env(safe-area-inset-top))] lg:pt-3.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <h2 class="truncate text-sm font-bold text-white">Cài đặt</h2>
            <span
              class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
              :class="
                accountsStore.firestoreQuotaExceeded
                  ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
                  : accountsStore.isWorkerOnline
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
              "
            >
              {{ accountsStore.onlineAccounts.length }}/{{ accountsStore.accounts.length }} acc
            </span>
          </div>

          <button
            type="button"
            class="hidden h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white lg:inline-flex"
            title="Thu gọn cột danh mục cài đặt"
            @click="layoutStore.settingsListOpen = false"
          >
            <PanelLeftClose class="h-4 w-4" />
          </button>
        </div>

        <div class="relative">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            v-model="menuSearch"
            type="text"
            placeholder="Tìm mục cài đặt..."
            class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
          />
        </div>
      </div>

      <!-- Category List Body -->
      <div class="flex-1 overflow-y-auto">
        <!-- Admin Profile Summary Strip (Telegram Settings header card style) -->
        <div class="flex items-center gap-3 border-b border-slate-800/80 bg-slate-900/95 px-3.5 py-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-sm font-bold text-white shadow">
            {{ (authStore.user?.email || 'A').slice(0, 1).toUpperCase() }}
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-bold text-white">
              {{ authStore.user?.email || 'Admin' }}
            </p>
            <p class="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-slate-400">
              <span
                class="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                :class="accountsStore.isWorkerOnline ? 'bg-emerald-400' : 'bg-amber-400'"
              />
              <span>
                {{
                  accountsStore.isWorkerOnline
                    ? `Worker Online (${accountsStore.onlineAccounts.length} nick)`
                    : 'Worker Offline'
                }}
              </span>
            </p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-rose-300 lg:hidden"
            title="Đăng xuất"
            @click="handleSignOut"
          >
            <LogOut class="h-4 w-4" />
          </button>
        </div>

        <!-- Settings Categories -->
        <div v-if="filteredSections.length === 0" class="px-5 py-10 text-center text-xs text-slate-500">
          Không tìm thấy mục cài đặt khớp "{{ menuSearch }}".
        </div>

        <button
          v-for="item in filteredSections"
          :key="item.id"
          type="button"
          class="group relative flex w-full items-center gap-3 border-b border-slate-800/60 px-3.5 py-3 text-left transition"
          :class="
            activeSection === item.id
              ? 'bg-sky-500/12'
              : 'hover:bg-slate-800/45'
          "
          @click="selectSection(item.id)"
        >
          <span
            v-if="activeSection === item.id"
            class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
          />

          <div
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
            :class="item.iconBg"
          >
            <component :is="item.icon" class="h-4.5 w-4.5" />
          </div>

          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <p class="truncate text-xs font-semibold text-white">{{ item.title }}</p>
              <span
                v-if="item.badge"
                class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                :class="item.badgeClass"
              >
                {{ item.badge }}
              </span>
            </div>
            <p class="mt-0.5 truncate text-[11px] text-slate-400">{{ item.subtitle }}</p>
          </div>

          <ChevronRight class="h-4 w-4 shrink-0 text-slate-600 lg:hidden" />
        </button>
      </div>
    </aside>

    <!-- Desktop Drag Resizer for Settings Category Pane -->
    <PaneResizer
      v-if="layoutStore.settingsListOpen"
      v-model="layoutStore.settingsListWidth"
      :min="220"
      :max="460"
      :default-width="LAYOUT_DEFAULTS.settingsListWidth"
      :collapse-threshold="150"
      tooltip="Kéo đổi rộng cột danh mục cài đặt · Kéo sát trái để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.settingsListOpen = false"
    />

    <!-- Right Main Settings Detail Workspace (mirrors ChatWindow, ComposerView & SchedulerView) -->
    <section
      class="h-full min-h-0 min-w-0 flex-1 flex-col bg-slate-950 lg:flex"
      :class="mobileDetailOpen ? 'flex' : 'hidden lg:flex'"
    >
      <!-- Sticky Top Workspace Header -->
      <header
        class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2.5 lg:flex-nowrap lg:gap-3 lg:px-5 lg:py-3"
        style="padding-top: max(0.625rem, env(safe-area-inset-top))"
      >
        <div class="flex min-w-0 items-center gap-2.5 lg:gap-3">
          <button
            v-if="!layoutStore.settingsListOpen"
            type="button"
            class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
            title="Mở lại cột danh mục cài đặt"
            @click="layoutStore.settingsListOpen = true"
          >
            <PanelLeftOpen class="h-4 w-4" />
          </button>

          <button
            type="button"
            class="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-300 active:bg-slate-800 lg:hidden"
            title="Quay lại danh mục cài đặt"
            @click="mobileDetailOpen = false"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>

          <div
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
            :class="currentSection.iconBg"
          >
            <component :is="currentSection.icon" class="h-4.5 w-4.5" />
          </div>

          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h1 class="truncate text-sm font-bold text-white">{{ currentSection.title }}</h1>
              <span
                v-if="currentSection.badge"
                class="hidden shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold sm:inline-flex"
                :class="currentSection.badgeClass"
              >
                {{ currentSection.badge }}
              </span>
            </div>
            <p class="truncate text-[11px] text-slate-400">
              {{ currentSection.description }}
            </p>
          </div>
        </div>

        <!-- Contextual Header Action -->
        <div class="flex shrink-0 items-center gap-1.5">
          <button
            v-if="activeSection === 'pwa'"
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
            @click="toggleSelectedRingtone"
          >
            <Volume2 class="h-3.5 w-3.5 text-sky-400" />
            <span>Thử chuông</span>
          </button>

          <button
            v-else-if="activeSection === 'notifications'"
            type="button"
            :disabled="savingNotif"
            class="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white shadow shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-50"
            @click="saveNotificationRules"
          >
            <Loader2 v-if="savingNotif" class="h-3.5 w-3.5 animate-spin" />
            <Save v-else class="h-3.5 w-3.5" />
            <span>Lưu cài đặt</span>
          </button>

          <button
            v-else-if="activeSection === 'worker'"
            type="button"
            :disabled="checkingHealth"
            class="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
            @click="testWorkerHealth"
          >
            <Loader2 v-if="checkingHealth" class="h-3.5 w-3.5 animate-spin text-sky-400" />
            <CheckCircle2 v-else class="h-3.5 w-3.5 text-emerald-400" />
            <span>Kiểm tra kết nối</span>
          </button>

          <button
            v-else-if="activeSection === 'workspace'"
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
            @click="handleResetDesktopLayout"
          >
            <RotateCcw class="h-3.5 w-3.5 text-sky-400" />
            <span>Đặt lại bố cục</span>
          </button>
        </div>
      </header>

      <!-- Scrollable Dark Workspace Canvas (#0b121c matching ChatWindow & SchedulerView) -->
      <div class="flex-1 overflow-y-auto bg-[#0b121c] p-3.5 lg:p-5">
        <div class="mx-auto max-w-3xl space-y-4">
          <!-- ==================== SECTION 1: PWA & PUSH ==================== -->
          <template v-if="activeSection === 'pwa'">
            <!-- Status Overview Card -->
            <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 class="text-sm font-bold text-white">Trạng thái thiết bị hiện tại</h2>
                  <p class="mt-0.5 text-[11px] text-slate-400">
                    Bật quyền thông báo và cài PWA để TeleHub hoạt động y như app Telegram trên điện thoại.
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span
                    class="rounded-full px-2.5 py-0.5 font-semibold"
                    :class="
                      pwa.isStandalone.value
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'bg-slate-800 text-slate-300'
                    "
                  >
                    {{ pwa.isStandalone.value ? 'Đang mở dạng App PWA' : 'Đang mở trình duyệt' }}
                  </span>
                  <span
                    class="rounded-full px-2.5 py-0.5 font-semibold"
                    :class="{
                      'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30':
                        pwa.notificationPermission.value === 'granted',
                      'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30':
                        pwa.notificationPermission.value === 'denied',
                      'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30':
                        pwa.notificationPermission.value === 'default' ||
                        pwa.notificationPermission.value === 'unsupported',
                    }"
                  >
                    {{
                      pwa.notificationPermission.value === 'granted'
                        ? 'Quyền thông báo: Đã cấp'
                        : pwa.notificationPermission.value === 'denied'
                          ? 'Thông báo: Bị chặn'
                          : pwa.notificationPermission.value === 'unsupported'
                            ? 'Trình duyệt chưa hỗ trợ Push'
                            : 'Thông báo: Chưa cấp quyền'
                    }}
                  </span>
                  <span
                    v-if="pwa.notificationPermission.value === 'granted'"
                    class="rounded-full px-2.5 py-0.5 font-semibold"
                    :class="
                      inboxStore.fcmTokenRegistered
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                    "
                  >
                    {{
                      inboxStore.fcmTokenRegistered
                        ? 'Push nền (FCM): Đã kết nối'
                        : 'Push nền (FCM): Chưa kích hoạt'
                    }}
                  </span>
                </div>
              </div>

              <!-- FCM Background Push Diagnostic Warning -->
              <div
                v-if="inboxStore.fcmLastError && !inboxStore.fcmTokenRegistered"
                class="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-[11px] leading-relaxed text-rose-200"
              >
                <span class="font-bold">Lỗi đăng ký Push nền (FCM):</span>
                {{ inboxStore.fcmLastError }}
              </div>

              <!-- Android 1-click Install Prompt -->
              <div
                v-if="pwa.canInstall.value"
                class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5"
              >
                <div>
                  <p class="font-bold text-emerald-200">Cài đặt TeleHub như app thật trên điện thoại</p>
                  <p class="mt-0.5 text-[11px] text-emerald-200/80">
                    Mở toàn màn hình không thanh địa chỉ, hiện số tin chưa đọc trên icon và nhận thông báo ngay cả khi tắt màn hình.
                  </p>
                </div>
                <button
                  type="button"
                  :disabled="installingPwa"
                  class="flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 font-bold text-slate-950 shadow hover:bg-emerald-400 disabled:opacity-50"
                  @click="handleInstallPwa"
                >
                  <Loader2 v-if="installingPwa" class="h-4 w-4 animate-spin" />
                  <Download v-else class="h-4 w-4" />
                  <span>Cài đặt App ngay</span>
                </button>
              </div>

              <!-- iPhone / iPad Safari Guide -->
              <div
                v-if="pwa.isIos.value && !pwa.isStandalone.value"
                class="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-amber-100"
              >
                <p class="flex items-center gap-1.5 font-bold">
                  <Share class="h-3.5 w-3.5 text-amber-300" />
                  <span>Hướng dẫn nhận thông báo trên iPhone / iPad (iOS 16.4+)</span>
                </p>
                <ol class="mt-1.5 list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-amber-100/90">
                  <li>Ở thanh dưới Safari, bấm nút <b>Chia sẻ (Share)</b>.</li>
                  <li>Cuộn xuống chọn <b>Thêm vào MH chính (Add to Home Screen)</b> → bấm <b>Thêm</b>.</li>
                  <li>Thoát Safari, mở biểu tượng <b>TeleHub</b> ngoài màn hình chính rồi vào lại đây bấm <b>Bật thông báo đẩy</b>.</li>
                </ol>
              </div>

              <!-- Push Actions -->
              <div class="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  :disabled="enablingPush"
                  class="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 font-semibold text-white shadow shadow-emerald-500/20 transition hover:bg-emerald-500 disabled:opacity-50"
                  @click="handleEnablePush"
                >
                  <Loader2 v-if="enablingPush" class="h-3.5 w-3.5 animate-spin" />
                  <BellRing v-else class="h-3.5 w-3.5" />
                  <span>Bật thông báo đẩy (Web / FCM)</span>
                </button>

                <button
                  type="button"
                  :disabled="testingPush"
                  class="flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2 font-semibold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
                  @click="handleSendTestPush"
                >
                  <Loader2 v-if="testingPush" class="h-3.5 w-3.5 animate-spin" />
                  <Send v-else class="h-3.5 w-3.5" />
                  <span>Gửi thông báo thử</span>
                </button>

                <button
                  type="button"
                  class="flex items-center gap-1.5 rounded-xl border border-slate-700/80 px-3.5 py-2 text-slate-200 transition hover:bg-slate-800"
                  @click="toggleSelectedRingtone"
                >
                  <Volume2 class="h-3.5 w-3.5 text-sky-400" />
                  <span>Thử chuông</span>
                </button>
              </div>
            </div>

            <RingtonePicker />

            <NotificationFormatPanel />

            <!-- Firebase VAPID Key Card -->
            <div class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
              <div class="flex items-center gap-2 text-sm font-bold text-white">
                <KeyRound class="h-4 w-4 text-sky-400" />
                <span>Firebase Web Push VAPID Key</span>
              </div>
              <p class="leading-relaxed text-slate-400">
                Dùng để đẩy thông báo kể cả khi đóng app hoặc khoá màn hình. Lấy tại <b>Firebase Console → Project Settings → Cloud Messaging → Web Push certificates → Key pair</b> rồi lưu 1 lần duy nhất (tự đồng bộ cho mọi thiết bị).
              </p>
              <div class="flex flex-wrap gap-2">
                <input
                  v-model="vapidKeyInput"
                  type="text"
                  placeholder="BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg..."
                  class="min-w-52 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  :disabled="savingVapid || !isVapidDirty"
                  class="flex items-center gap-1.5 rounded-xl px-4 py-2 font-semibold transition"
                  :class="
                    isVapidDirty
                      ? 'bg-sky-500 text-white shadow shadow-sky-500/20 hover:bg-sky-400'
                      : 'cursor-default border border-slate-800 bg-slate-800/70 text-slate-400'
                  "
                  @click="handleSaveVapidKey"
                >
                  <Loader2 v-if="savingVapid" class="h-3.5 w-3.5 animate-spin" />
                  <Check v-else-if="!isVapidDirty && savedVapidKey" class="h-3.5 w-3.5 text-emerald-400" />
                  <Save v-else class="h-3.5 w-3.5" />
                  <span>{{ !isVapidDirty && savedVapidKey ? 'Đã lưu' : 'Lưu Key' }}</span>
                </button>
              </div>
            </div>
          </template>

          <!-- ==================== SECTION 2: NOTIFICATION RULES ==================== -->
          <template v-else-if="activeSection === 'notifications'">
            <!-- Master Archive Mute Banner -->
            <div class="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs">
              <div class="flex items-center justify-between gap-4">
                <div class="min-w-0">
                  <p class="flex items-center gap-1.5 text-sm font-bold text-rose-100">
                    <BellOff class="h-4 w-4 shrink-0 text-rose-300" />
                    <span>Tắt toàn bộ thông báo của mục Archive</span>
                  </p>
                  <p class="mt-1 text-[11px] leading-relaxed text-rose-200/80">
                    Khi bật: mọi tin nhắn riêng, nhóm, reply hay mention nằm trong Archive sẽ không đổ chuông, không hiện popup và không cộng vào badge chưa đọc.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="muteArchive"
                  class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                  :class="muteArchive ? 'bg-rose-500' : 'bg-slate-700'"
                  @click="muteArchive = !muteArchive"
                >
                  <span
                    class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                    :class="muteArchive ? 'translate-x-5.5' : 'translate-x-1'"
                  />
                </button>
              </div>
            </div>

            <!-- Rules List Card -->
            <div class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80 text-xs">
              <div class="border-b border-slate-800 px-4 py-3">
                <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                  Loại tin nhắn được thông báo
                </h3>
              </div>

              <div class="divide-y divide-slate-800/70">
                <div
                  v-for="rule in [
                    {
                      label: 'Tin nhắn riêng (DM bên ngoài)',
                      desc: 'Báo ngay khi khách hoặc đối tác nhắn riêng ngoài Hộp thư chính.',
                      checked: notifyDm,
                      disabled: false,
                      toggle: () => (notifyDm = !notifyDm),
                    },
                    {
                      label: 'Tin nhắn riêng (DM trong Archive)',
                      desc: 'Chỉ hoạt động khi tắt chế độ im lặng mục Archive ở trên.',
                      checked: notifyArchivedDm,
                      disabled: muteArchive,
                      toggle: () => (notifyArchivedDm = !notifyArchivedDm),
                    },
                    {
                      label: 'Có người Reply bài của mình trong nhóm',
                      desc: 'Báo ngay khi khách trả lời trực tiếp tin nhắn hoặc bài đăng của nick.',
                      checked: notifyGroupReply,
                      disabled: false,
                      toggle: () => (notifyGroupReply = !notifyGroupReply),
                    },
                    {
                      label: 'Có người @mention / tag nick trong nhóm',
                      desc: 'Báo khi có người nhắc tên @username hoặc tag trực tiếp.',
                      checked: notifyGroupMention,
                      disabled: false,
                      toggle: () => (notifyGroupMention = !notifyGroupMention),
                    },
                    {
                      label: 'Nhóm bên ngoài bật Theo dõi Inbox',
                      desc: 'Nhận thông báo cho mọi tin nhắn mới từ các nhóm bạn đánh dấu theo dõi.',
                      checked: notifyWatchlistGroups,
                      disabled: false,
                      toggle: () => (notifyWatchlistGroups = !notifyWatchlistGroups),
                    },
                    {
                      label: 'Nhóm trong Archive bật Theo dõi Inbox',
                      desc: 'Chỉ hoạt động khi tắt chế độ im lặng mục Archive.',
                      checked: notifyArchivedGroups,
                      disabled: muteArchive,
                      toggle: () => (notifyArchivedGroups = !notifyArchivedGroups),
                    },
                    {
                      label: 'Âm thanh chuông khi đang mở app',
                      desc: `Phát chuông “${ringtonesStore.selected.name}” khi có tin nhắn phù hợp bộ lọc. Đổi chuông ở mục App điện thoại & Push.`,
                      checked: soundEnabled,
                      disabled: false,
                      toggle: () => (soundEnabled = !soundEnabled),
                    },
                    {
                      label: 'Hiển thị banner thông báo thiết bị',
                      desc: 'Hiện thông báo nổi của hệ điều hành / trình duyệt.',
                      checked: browserNotifEnabled,
                      disabled: false,
                      toggle: () => (browserNotifEnabled = !browserNotifEnabled),
                    },
                  ]"
                  :key="rule.label"
                  class="flex items-center justify-between gap-4 px-4 py-3"
                  :class="rule.disabled ? 'opacity-45' : ''"
                >
                  <div class="min-w-0">
                    <p class="font-medium text-slate-100">{{ rule.label }}</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">{{ rule.desc }}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="rule.checked"
                    :disabled="rule.disabled"
                    class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed"
                    :class="rule.checked ? 'bg-sky-500' : 'bg-slate-700'"
                    @click="!rule.disabled && rule.toggle()"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="rule.checked ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>
              </div>
            </div>

            <!-- Dedicated Group Keyword Monitor Shortcut Banner -->
            <div class="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex min-w-0 items-start gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/35">
                    <Radar class="h-4.5 w-4.5" />
                  </div>
                  <div class="min-w-0">
                    <p class="text-sm font-bold text-amber-100">
                      Bộ lọc từ khoá trong nhóm đã được tách thành trang riêng
                    </p>
                    <p class="mt-0.5 text-[11px] leading-relaxed text-amber-200/80">
                      Cấu hình nhóm chỉ định & từ khoá theo từng tài khoản, cảnh báo ngay sang Bot Telegram (@customerKWbot), xem toàn bộ tin khớp, nhảy thẳng tới đúng vị trí tin nhắn và xoá dọn danh sách.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  class="flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 shadow transition hover:bg-amber-400"
                  @click="router.push('/monitor')"
                >
                  <Radar class="h-3.5 w-3.5" />
                  <span>
                    Mở trang Lọc từ khoá{{ monitorStore.unreadCount > 0 ? ` (${monitorStore.unreadCount} mới)` : '' }}
                  </span>
                </button>
              </div>
            </div>

            <!-- Keyword Watch + Alert Bot Card -->
            <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
              <div>
                <label class="mb-1.5 block font-semibold text-slate-200">
                  Từ khoá bắt khách trong nhóm (phân tách bằng dấu phẩy)
                </label>
                <p class="mb-2 text-[11px] text-slate-400">
                  Khi bất kỳ nhóm nào xuất hiện từ khoá bên dưới, hệ thống tự kéo hội thoại lên Inbox & báo chuông ngay.
                </p>
                <input
                  v-model="keywordsText"
                  type="text"
                  placeholder="VD: giá bao nhiêu, đặt hàng, ship quận, còn hàng không, ib"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                />
              </div>

              <div class="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div class="flex items-center justify-between gap-3">
                  <div class="flex items-center gap-2">
                    <Bot class="h-4 w-4 text-sky-400" />
                    <div>
                      <p class="font-semibold text-slate-200">
                        Chuyển tiếp cảnh báo sang Telegram cá nhân (qua Bot phụ)
                      </p>
                      <p class="text-[11px] text-slate-400">
                        Nhận bản sao tin nhắn khách về tài khoản Telegram chính của bạn.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="alertBotEnabled"
                    class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="alertBotEnabled ? 'bg-sky-500' : 'bg-slate-700'"
                    @click="alertBotEnabled = !alertBotEnabled"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="alertBotEnabled ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>

                <div v-if="alertBotEnabled" class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    v-model="alertBotToken"
                    type="text"
                    placeholder="Bot Token từ @BotFather"
                    class="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                  />
                  <input
                    v-model="alertBotChatId"
                    type="text"
                    placeholder="Chat ID Telegram cá nhân của bạn"
                    class="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div class="flex justify-end">
                <button
                  type="button"
                  :disabled="savingNotif"
                  class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 font-semibold text-white shadow shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-50"
                  @click="saveNotificationRules"
                >
                  <Loader2 v-if="savingNotif" class="h-3.5 w-3.5 animate-spin" />
                  <Save v-else class="h-3.5 w-3.5" />
                  <span>Lưu cài đặt thông báo</span>
                </button>
              </div>
            </div>
          </template>

          <!-- ==================== SECTION 3: QUICK REPLIES ==================== -->
          <template v-else-if="activeSection === 'quick_replies'">
            <!-- Add / Edit Quick Reply Card (Full WYSIWYG Rich Formatting + Multi-Photo Album) -->
            <div class="space-y-3.5 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 text-sm font-bold text-white">
                  <Pencil v-if="editingQrId" class="h-4 w-4 text-amber-400" />
                  <Plus v-else class="h-4 w-4 text-sky-400" />
                  <span>{{ editingQrId ? 'Chỉnh sửa mẫu trả lời nhanh' : 'Tạo mẫu trả lời nhanh mới' }}</span>
                </div>
                <button
                  v-if="editingQrId"
                  type="button"
                  class="flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                  @click="cancelEditQuickReply"
                >
                  <X class="h-3.5 w-3.5" />
                  <span>Huỷ sửa</span>
                </button>
              </div>

              <form class="space-y-3" @submit.prevent="saveQuickReplyForm">
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <input
                    v-model="qrShortcut"
                    required
                    placeholder="Mã tắt (VD: menu, stk, ship)"
                    class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                  />
                  <input
                    v-model="qrTitle"
                    placeholder="Tên gợi nhớ (VD: Menu / STK)"
                    class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                  />
                  <AccountSelectDropdown
                    v-model="qrAccountId"
                    :top-option="{
                      value: 'all',
                      label: `Dùng cho tất cả ${accountsStore.accounts.length} acc`,
                      subtitle: 'Áp dụng chung cho toàn bộ tài khoản',
                    }"
                  />
                </div>

                <!-- WYSIWYG Rich Formatting + Photo/Video Attachment Editor -->
                <TelegramEditor
                  v-model="qrContent"
                  v-model:attachments="qrAttachments"
                  :compact="true"
                  placeholder="Soạn nội dung mẫu trả lời nhanh (hỗ trợ in đậm, nghiêng, link, trích dẫn và đính kèm ảnh/album)..."
                />

                <div class="flex justify-end gap-2">
                  <button
                    v-if="editingQrId"
                    type="button"
                    class="rounded-xl border border-slate-700/80 px-4 py-2 font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
                    @click="cancelEditQuickReply"
                  >
                    Huỷ
                  </button>
                  <button
                    type="submit"
                    :disabled="savingQr"
                    class="flex items-center gap-1.5 rounded-xl px-4 py-2 font-semibold text-white shadow transition disabled:opacity-50"
                    :class="
                      editingQrId
                        ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 hover:bg-amber-400'
                        : 'bg-sky-500 shadow-sky-500/20 hover:bg-sky-400'
                    "
                  >
                    <Loader2 v-if="savingQr" class="h-3.5 w-3.5 animate-spin" />
                    <Save v-else-if="editingQrId" class="h-3.5 w-3.5" />
                    <Plus v-else class="h-3.5 w-3.5" />
                    <span>{{ editingQrId ? 'Cập nhật mẫu' : 'Thêm mẫu trả lời nhanh' }}</span>
                  </button>
                </div>
              </form>
            </div>

            <!-- Saved Quick Replies List -->
            <div class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80 text-xs">
              <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
                <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                  Danh sách mẫu đã lưu ({{ inboxStore.quickReplies.length }})
                </h3>
                <div v-if="inboxStore.quickReplies.length > 0" class="relative w-full sm:w-56">
                  <Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    v-model="qrSearch"
                    type="text"
                    placeholder="Lọc theo mã hoặc nội dung..."
                    class="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pr-2.5 pl-8 text-[11px] text-slate-100 outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div
                v-if="filteredQuickReplies.length === 0"
                class="px-5 py-10 text-center text-slate-500"
              >
                <Zap class="mx-auto mb-2 h-7 w-7 opacity-40" />
                <p class="font-medium text-slate-400">
                  {{ inboxStore.quickReplies.length === 0 ? 'Chưa có mẫu trả lời nhanh nào' : 'Không có mẫu nào khớp bộ lọc' }}
                </p>
              </div>

              <div v-else class="divide-y divide-slate-800/70">
                <div
                  v-for="qr in filteredQuickReplies"
                  :key="qr.id"
                  class="flex items-start justify-between gap-3 px-4 py-3.5 transition hover:bg-slate-800/30"
                  :class="editingQrId === qr.id ? 'bg-amber-500/5 ring-1 ring-inset ring-amber-500/30' : ''"
                >
                  <div class="min-w-0 flex-1 space-y-2">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono font-bold text-sky-300 ring-1 ring-sky-500/30">
                        /{{ qr.shortcut }}
                      </span>
                      <span class="font-semibold text-white">{{ qr.title }}</span>
                      <span class="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                        {{
                          qr.accountId === 'all'
                            ? 'Tất cả acc'
                            : accountsStore.getAccountById(qr.accountId)?.nick || qr.accountId
                        }}
                      </span>
                      <span
                        v-if="qr.attachments && qr.attachments.length > 0"
                        class="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300"
                      >
                        {{ qr.attachments.length }} ảnh/tệp
                      </span>
                    </div>

                    <!-- Attached Photos / Album in Telegram Mosaic Grid -->
                    <div
                      v-if="qr.attachments && qr.attachments.length > 0"
                      class="max-w-xs overflow-hidden rounded-xl border border-slate-800"
                    >
                      <TelegramMediaGrid
                        :items="getQuickReplyMediaItems(qr)"
                        :compact="true"
                        :inline-single-video="false"
                      />
                    </div>

                    <div
                      v-if="qr.content"
                      class="tg-html text-slate-300"
                      v-html="renderTelegramHtmlSafe(qr.content)"
                    />
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-amber-300"
                      title="Chỉnh sửa mẫu này"
                      @click="startEditQuickReply(qr)"
                    >
                      <Pencil class="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      class="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-rose-400"
                      title="Xoá mẫu này"
                      @click="removeQuickReply(qr)"
                    >
                      <Trash2 class="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </template>

          <!-- ==================== SECTION 3.5: AUTO-REPLY (GREETING & SCHEDULED HOURS) ==================== -->
          <template v-else-if="activeSection === 'auto_reply'">
            <AutoReplySettingsPanel />
          </template>

          <!-- ==================== SECTION 4: WORKER & SERVER ==================== -->
          <template v-else-if="activeSection === 'worker'">
            <!-- Live Worker Status Card -->
            <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-3">
                  <div
                    class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
                    :class="
                      accountsStore.firestoreQuotaExceeded
                        ? 'bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30'
                        : accountsStore.isWorkerOnline
                          ? 'bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30'
                    "
                  >
                    <Wifi
                      v-if="accountsStore.isWorkerOnline && !accountsStore.firestoreQuotaExceeded"
                      class="h-5 w-5"
                    />
                    <WifiOff v-else class="h-5 w-5" />
                  </div>
                  <div>
                    <h2 class="text-sm font-bold text-white">
                      {{
                        accountsStore.firestoreQuotaExceeded
                          ? 'Firebase Firestore đã hết hạn mức miễn phí ngày'
                          : accountsStore.isWorkerOnline
                            ? 'Worker đang hoạt động bình thường'
                            : 'Worker hiện đang Offline'
                      }}
                    </h2>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Đang kết nối {{ accountsStore.onlineAccounts.length }} /
                      {{ accountsStore.accounts.length }} tài khoản Telegram MTProto.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <!-- Worker Endpoint Configuration Card -->
            <div class="space-y-3.5 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
              <div class="flex items-center gap-2 text-sm font-bold text-white">
                <Server class="h-4 w-4 text-sky-400" />
                <span>Địa chỉ Worker Media & Command Server</span>
              </div>
              <p class="leading-relaxed text-slate-400">
                Dùng để tải ảnh/video đính kèm, gửi lệnh nhanh 0-read và đồng bộ media mà không tốn dung lượng Firebase Storage. Khi chạy qua VPS hoặc Cloudflare Tunnel, nhập URL công khai của Worker tại đây (VD: <code class="text-sky-300">https://worker.yourdomain.com</code>).
              </p>

              <div class="flex flex-wrap gap-2">
                <input
                  v-model="workerUrl"
                  type="url"
                  placeholder="http://localhost:3847"
                  class="min-w-56 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  :disabled="!isWorkerUrlDirty"
                  class="flex items-center gap-1.5 rounded-xl px-4 py-2 font-semibold transition"
                  :class="
                    isWorkerUrlDirty
                      ? 'bg-sky-500 text-white shadow shadow-sky-500/20 hover:bg-sky-400'
                      : 'cursor-default border border-slate-800 bg-slate-800/70 text-slate-400'
                  "
                  @click="saveWorkerEndpoint"
                >
                  <Check v-if="!isWorkerUrlDirty" class="h-3.5 w-3.5 text-emerald-400" />
                  <Save v-else class="h-3.5 w-3.5" />
                  <span>{{ isWorkerUrlDirty ? 'Lưu URL' : 'Đã lưu' }}</span>
                </button>
                <button
                  type="button"
                  :disabled="checkingHealth"
                  class="flex items-center gap-1.5 rounded-xl border border-slate-700/80 px-3.5 py-2 text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
                  @click="testWorkerHealth"
                >
                  <Loader2 v-if="checkingHealth" class="h-3.5 w-3.5 animate-spin text-sky-400" />
                  <CheckCircle2 v-else class="h-3.5 w-3.5 text-emerald-400" />
                  <span>Kiểm tra kết nối</span>
                </button>
              </div>

              <div
                v-if="healthResult"
                class="flex items-center gap-2 rounded-xl border px-3.5 py-2.5"
                :class="{
                  'border-emerald-500/30 bg-emerald-500/10 text-emerald-200':
                    healthResult.status === 'ok',
                  'border-amber-500/30 bg-amber-500/10 text-amber-200':
                    healthResult.status === 'warn',
                  'border-rose-500/30 bg-rose-500/10 text-rose-200':
                    healthResult.status === 'error',
                }"
              >
                <CheckCircle2
                  v-if="healthResult.status === 'ok'"
                  class="h-4 w-4 shrink-0 text-emerald-400"
                />
                <AlertTriangle
                  v-else-if="healthResult.status === 'warn'"
                  class="h-4 w-4 shrink-0 text-amber-400"
                />
                <XCircle v-else class="h-4 w-4 shrink-0 text-rose-400" />
                <span>{{ healthResult.message }}</span>
              </div>
            </div>
          </template>

          <!-- ==================== SECTION 5: WORKSPACE & SESSION ==================== -->
          <template v-else-if="activeSection === 'workspace'">
            <!-- Desktop Layout Controls -->
            <div class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80 text-xs">
              <div class="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
                <div>
                  <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                    Bố cục cửa sổ trên máy tính (PC)
                  </h3>
                  <p class="mt-0.5 text-[11px] text-slate-400">
                    Bạn có thể kéo trực tiếp mép giữa các cột hoặc nhấn đúp để đặt lại từng cột.
                  </p>
                </div>
                <button
                  type="button"
                  class="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-slate-800"
                  @click="handleResetDesktopLayout"
                >
                  <RotateCcw class="h-3.5 w-3.5" />
                  <span>Khôi phục mặc định</span>
                </button>
              </div>

              <div class="divide-y divide-slate-800/70">
                <div class="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <p class="font-medium text-slate-100">Thu gọn thanh Menu chính (chỉ hiện icon)</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Hiện đang rộng {{ layoutStore.navCollapsed ? '68px (icon)' : `${layoutStore.navWidth}px` }}.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="layoutStore.navCollapsed"
                    class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="layoutStore.navCollapsed ? 'bg-sky-500' : 'bg-slate-700'"
                    @click="layoutStore.navCollapsed = !layoutStore.navCollapsed"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="layoutStore.navCollapsed ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>

                <div class="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <p class="font-medium text-slate-100">Hiển thị cột Tài khoản (11 nick)</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Bật/tắt cột tài khoản bên trái trong Hộp thư, Soạn bài và Lịch hẹn.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="!layoutStore.accountRailHidden"
                    class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="!layoutStore.accountRailHidden ? 'bg-sky-500' : 'bg-slate-700'"
                    @click="layoutStore.accountRailHidden = !layoutStore.accountRailHidden"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="!layoutStore.accountRailHidden ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>

                <div
                  class="flex items-center justify-between gap-4 px-4 py-3"
                  :class="layoutStore.accountRailHidden ? 'opacity-45' : ''"
                >
                  <div>
                    <p class="font-medium text-slate-100">Thu gọn cột Tài khoản chỉ hiện avatar</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Tiết kiệm diện tích ngang nhưng vẫn chuyển nhanh 11 nick bằng 1 click.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :disabled="layoutStore.accountRailHidden"
                    :aria-checked="layoutStore.accountRailCompact"
                    class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed"
                    :class="layoutStore.accountRailCompact ? 'bg-sky-500' : 'bg-slate-700'"
                    @click="!layoutStore.accountRailHidden && (layoutStore.accountRailCompact = !layoutStore.accountRailCompact)"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="layoutStore.accountRailCompact ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>
              </div>
            </div>

            <!-- Admin Session Card -->
            <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex min-w-0 items-center gap-3">
                  <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
                    <ShieldCheck class="h-5 w-5" />
                  </div>
                  <div class="min-w-0">
                    <p class="truncate text-sm font-bold text-white">
                      {{ authStore.user?.email || 'Admin' }}
                    </p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Đã xác thực qua Firebase Authentication
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  class="flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2 font-semibold text-rose-300 transition hover:bg-rose-500/20"
                  @click="handleSignOut"
                >
                  <LogOut class="h-3.5 w-3.5" />
                  <span>Đăng xuất</span>
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>

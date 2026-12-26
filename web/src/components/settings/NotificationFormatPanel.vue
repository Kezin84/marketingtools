<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Lock,
  Loader2,
  Play,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Users,
  Wand2,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useMessagePopupStore } from '@/stores/messagePopup';
import { useToastStore } from '@/stores/toast';
import type {
  AccountNotificationOverride,
  NotificationDisplaySettings,
  NotificationFormatPreset,
  NotificationFormatProfile,
} from '@/types';
import {
  ACCOUNT_BADGE_EMOJIS,
  MULTI_ACCOUNT_TEMPLATES,
  createDefaultNotificationDisplaySettings,
  formatNotificationContent,
  getEffectiveExternalFormat,
  normalizeNotificationDisplaySettings,
  type MultiAccountFormatTemplate,
} from '@/utils/notificationFormat';

const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();
const popupStore = useMessagePopupStore();
const toast = useToastStore();

const activeTab = ref<'inApp' | 'external'>('inApp');
const previewMode = ref<'dm' | 'group'>('dm');
const previewAccountId = ref<string>('');
const showAccountsSection = ref(true);
const openEmojiPickerFor = ref<string | null>(null);
const expandedStealthFor = ref<string | null>(null);
const saving = ref(false);

const draft = ref<NotificationDisplaySettings>(
  normalizeNotificationDisplaySettings(inboxStore.notifSettings.displayFormat)
);

const savedSnapshot = computed(() =>
  JSON.stringify(normalizeNotificationDisplaySettings(inboxStore.notifSettings.displayFormat))
);
const isDirty = computed(() => JSON.stringify(draft.value) !== savedSnapshot.value);

watch(
  () => inboxStore.notifSettings.displayFormat,
  (val) => {
    if (!isDirty.value) {
      draft.value = normalizeNotificationDisplaySettings(val);
    }
  },
  { deep: true }
);

const orderedAccounts = computed(() => accountsStore.orderedAccounts);

const activePreviewAccount = computed(() => {
  if (previewAccountId.value) {
    const found = orderedAccounts.value.find((a) => a.id === previewAccountId.value);
    if (found) return found;
  }
  return orderedAccounts.value[0] || null;
});

const activeProfile = computed<NotificationFormatProfile>(() => {
  if (activeTab.value === 'inApp' || draft.value.syncBoth) {
    return draft.value.inApp;
  }
  return draft.value.external;
});

const sampleCtx = computed(() => {
  const acc = activePreviewAccount.value;
  const base = {
    accountId: acc?.id || 'sample_acc',
    accountNick: acc?.nick || 'Sale 1',
    isArchived: false,
  };
  if (previewMode.value === 'dm') {
    return {
      ...base,
      isPrivate: true,
      senderName: 'Minh Anh',
      chatTitle: 'Minh Anh',
      messageText: 'Shop ơi mẫu mới còn size M không, báo giá sỉ giúp mình với nhé!',
      unreadCount: 2,
    };
  }
  return {
    ...base,
    isPrivate: false,
    senderName: 'Hoàng Nam',
    chatTitle: 'Chợ Sỉ Thời Trang Quảng Châu - Hà Nội 24/7',
    messageText: 'Có sẵn đơn 50 cái ship hôm nay không shop ơi?',
    unreadCount: 4,
  };
});

const previewResult = computed(() => {
  const effectiveProfile =
    activeTab.value === 'inApp'
      ? draft.value.inApp
      : getEffectiveExternalFormat(draft.value);
  return formatNotificationContent(
    effectiveProfile,
    sampleCtx.value,
    activeTab.value,
    draft.value.byAccount
  );
});

const configuredAccountsCount = computed(() => {
  const map = draft.value.byAccount || {};
  return Object.values(map).filter(
    (v) => v && (v.emoji || v.customLabel || v.muted || v.customMaskedTitle || v.customMaskedBody)
  ).length;
});

const PRESETS: Array<{
  id: NotificationFormatPreset;
  label: string;
  desc: string;
  icon: typeof Eye;
}> = [
  {
    id: 'full',
    label: 'Đầy đủ',
    desc: 'Hiện nick, tên & nội dung',
    icon: Eye,
  },
  {
    id: 'hide_content',
    label: 'Ẩn nội dung',
    desc: 'Hiện nick & tên, che tin',
    icon: EyeOff,
  },
  {
    id: 'private',
    label: 'Riêng tư',
    desc: 'Giấu tên & nội dung',
    icon: Lock,
  },
  {
    id: 'custom',
    label: 'Tuỳ biến mẫu',
    desc: 'Chọn mẫu nhiều nick',
    icon: SlidersHorizontal,
  },
];

const TEMPLATE_VARS = [
  { token: '{emoji}', label: 'Emoji nick' },
  { token: '{account}', label: 'Tên/nhãn nick' },
  { token: '{sender}', label: 'Người gửi' },
  { token: '{chat}', label: 'Tên chat/nhóm' },
  { token: '{chat_short}', label: 'Tên nhóm rút gọn' },
  { token: '{sender_prefix}', label: 'Người gửi (nhóm)' },
  { token: '{message}', label: 'Nội dung' },
  { token: '{archive}', label: '[Archive]' },
  { token: '{unread}', label: 'Số chưa đọc' },
];

const DURATION_OPTIONS = [3, 5, 8, 12];
const LENGTH_OPTIONS = [60, 100, 140, 220];

function ensureAccountOverride(accountId: string): AccountNotificationOverride {
  if (!draft.value.byAccount) {
    draft.value.byAccount = {};
  }
  if (!draft.value.byAccount[accountId]) {
    draft.value.byAccount[accountId] = {
      customLabel: '',
      emoji: '',
      muted: false,
      customMaskedTitle: '',
      customMaskedBody: '',
    };
  }
  return draft.value.byAccount[accountId];
}

function getAccountOverride(accountId: string): AccountNotificationOverride {
  return (
    draft.value.byAccount?.[accountId] || {
      customLabel: '',
      emoji: '',
      muted: false,
      customMaskedTitle: '',
      customMaskedBody: '',
    }
  );
}

function setAccountEmoji(accountId: string, emoji: string) {
  const ov = ensureAccountOverride(accountId);
  ov.emoji = ov.emoji === emoji ? '' : emoji;
  openEmojiPickerFor.value = null;
}

function updateAccountField(
  accountId: string,
  field: 'customLabel' | 'customMaskedTitle' | 'customMaskedBody',
  value: string
) {
  const ov = ensureAccountOverride(accountId);
  ov[field] = value;
}

function toggleAccountMuted(accountId: string) {
  const ov = ensureAccountOverride(accountId);
  ov.muted = !ov.muted;
}

function autoAssignDistinctEmojis() {
  orderedAccounts.value.forEach((acc, idx) => {
    const ov = ensureAccountOverride(acc.id);
    ov.emoji = ACCOUNT_BADGE_EMOJIS[idx % ACCOUNT_BADGE_EMOJIS.length];
  });
  toast.success(`Đã tự gắn emoji khác màu cho ${orderedAccounts.value.length} nick! Bấm "Lưu định dạng" để áp dụng.`);
}

function selectPreset(preset: NotificationFormatPreset) {
  const p = activeProfile.value;
  p.preset = preset;
  if (preset === 'full') {
    p.showSenderName = true;
    p.showMessagePreview = true;
  } else if (preset === 'hide_content') {
    p.showSenderName = true;
    p.showMessagePreview = false;
  } else if (preset === 'private') {
    p.showSenderName = false;
    p.showMessagePreview = false;
  }
}

function applyQuickTemplate(tpl: MultiAccountFormatTemplate) {
  const p = activeProfile.value;
  p.preset = 'custom';
  p.dmTitleTemplate = tpl.dmTitleTemplate;
  p.groupTitleTemplate = tpl.groupTitleTemplate;
  p.bodyTemplate = tpl.bodyTemplate;
  p.showAccountNick = tpl.showAccountNick;
}

function isTemplateActive(tpl: MultiAccountFormatTemplate): boolean {
  const p = activeProfile.value;
  return (
    p.preset === 'custom' &&
    p.dmTitleTemplate === tpl.dmTitleTemplate &&
    p.groupTitleTemplate === tpl.groupTitleTemplate &&
    p.bodyTemplate === tpl.bodyTemplate
  );
}

function appendToken(
  field: 'dmTitleTemplate' | 'groupTitleTemplate' | 'bodyTemplate',
  token: string
) {
  const p = activeProfile.value;
  const cur = p[field] || '';
  const sep = cur && !cur.endsWith(' ') ? ' ' : '';
  p[field] = `${cur}${sep}${token}`;
}

function handlePreviewLivePopup() {
  const formatted = formatNotificationContent(
    activeTab.value === 'inApp' ? draft.value.inApp : getEffectiveExternalFormat(draft.value),
    sampleCtx.value,
    activeTab.value,
    draft.value.byAccount
  );
  if (formatted.muted) {
    toast.info(`Nick "${sampleCtx.value.accountNick}" đang bị tắt thông báo riêng.`);
    return;
  }
  const ctx = sampleCtx.value;
  const acc = activePreviewAccount.value;
  const showAvatar =
    activeTab.value === 'inApp'
      ? draft.value.inApp.showAvatar && !formatted.hideAvatar
      : false;
  const showAccountBadge =
    activeTab.value === 'inApp'
      ? draft.value.inApp.showAccountBadge && !formatted.hideAvatar
      : false;

  popupStore.push(
    {
      id: `preview-${activeTab.value}-${previewMode.value}`,
      conversationId: '',
      accountId: acc?.id || '',
      accountNick: formatted.accountLabel,
      accountColor: acc?.color || '#1788ff',
      chatId: '',
      chatTitle: formatted.title,
      chatType: ctx.isPrivate ? 'private' : 'supergroup',
      hasPhoto: false,
      senderName: formatted.senderPrefix,
      messageText: formatted.body,
      unreadCount: ctx.unreadCount,
      timestamp: Date.now(),
      isTest: !showAvatar,
      showAvatar,
      showAccountBadge,
    },
    (draft.value.inApp.durationSec || 5) * 1000
  );
}

function handleResetDefaults() {
  draft.value = createDefaultNotificationDisplaySettings();
}

async function handleSave() {
  saving.value = true;
  try {
    const normalized = normalizeNotificationDisplaySettings(draft.value);
    await inboxStore.saveDisplayFormat(normalized);
    draft.value = normalized;
    toast.success('Đã lưu định dạng thông báo & phân biệt nick cho cả In-App và Ngoài App!');
  } catch (err) {
    toast.error((err as Error).message || 'Không lưu được định dạng thông báo.');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
    <!-- Header -->
    <div class="flex flex-wrap items-start justify-between gap-2.5">
      <div class="min-w-0">
        <h2 class="flex items-center gap-2 text-sm font-bold text-white">
          <Sparkles class="h-4 w-4 text-sky-400" />
          <span>Định dạng thông báo & Phân biệt nhiều nick</span>
        </h2>
        <p class="mt-0.5 text-[11px] leading-relaxed text-slate-400">
          Tuỳ chỉnh mẫu hiển thị & gắn ký hiệu/emoji riêng cho từng nick trên cả <b>Popup trong app (In-App)</b> lẫn <b>Ngoài màn hình khóa (FCM)</b>.
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          class="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
          title="Đặt lại định dạng mặc định"
          @click="handleResetDefaults"
        >
          <RotateCcw class="h-3.5 w-3.5" />
          <span class="hidden sm:inline">Mặc định</span>
        </button>

        <button
          type="button"
          :disabled="saving || !isDirty"
          class="flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[11px] font-semibold transition"
          :class="
            isDirty
              ? 'bg-sky-500 text-white shadow shadow-sky-500/25 hover:bg-sky-400'
              : 'cursor-default border border-slate-800 bg-slate-800/70 text-slate-400'
          "
          @click="handleSave"
        >
          <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
          <Check v-else-if="!isDirty" class="h-3.5 w-3.5 text-emerald-400" />
          <Save v-else class="h-3.5 w-3.5" />
          <span>{{ isDirty ? 'Lưu định dạng' : 'Đã lưu' }}</span>
        </button>
      </div>
    </div>

    <!-- Channel Segmented Tabs: In-App vs External -->
    <div class="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/90 p-1">
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition"
        :class="
          activeTab === 'inApp'
            ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
            : 'text-slate-400 hover:text-slate-200'
        "
        @click="activeTab = 'inApp'"
      >
        <Smartphone class="h-3.5 w-3.5" />
        <span>Trong App (In-App)</span>
      </button>

      <button
        type="button"
        class="flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition"
        :class="
          activeTab === 'external'
            ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
            : 'text-slate-400 hover:text-slate-200'
        "
        @click="activeTab = 'external'"
      >
        <BellRing class="h-3.5 w-3.5" />
        <span>Ngoài App / Màn khóa</span>
      </button>
    </div>

    <!-- Sync Both Toggle -->
    <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5">
      <div class="min-w-0">
        <p class="font-medium text-slate-200">Dùng chung định dạng nội dung cho cả 2</p>
        <p class="mt-0.5 text-[11px] text-slate-400">
          {{
            draft.syncBoth
              ? 'Đang dùng chung 1 mẫu hiển thị cho cả In-App và Ngoài màn hình khóa.'
              : 'Đang tách riêng: Trong App hiện đầy đủ, Ngoài App có thể chọn mẫu kín đáo vẫn phân biệt từng nick.'
          }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        :aria-checked="draft.syncBoth"
        class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
        :class="draft.syncBoth ? 'bg-sky-500' : 'bg-slate-700'"
        @click="draft.syncBoth = !draft.syncBoth"
      >
        <span
          class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
          :class="draft.syncBoth ? 'translate-x-5' : 'translate-x-1'"
        />
      </button>
    </div>

    <!-- Xem thử thông báo -->
    <div class="space-y-2.5 rounded-2xl border border-slate-800/90 bg-gradient-to-b from-slate-950 to-slate-900/90 p-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <div class="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
            <button
              type="button"
              class="rounded-md px-2 py-0.5 font-medium transition"
              :class="previewMode === 'dm' ? 'bg-slate-800 text-white' : 'text-slate-400'"
              @click="previewMode = 'dm'"
            >
              Tin riêng
            </button>
            <button
              type="button"
              class="rounded-md px-2 py-0.5 font-medium transition"
              :class="previewMode === 'group' ? 'bg-slate-800 text-white' : 'text-slate-400'"
              @click="previewMode = 'group'"
            >
              Tin nhóm
            </button>
          </div>

          <select
            v-if="orderedAccounts.length > 0"
            :value="activePreviewAccount?.id || ''"
            class="max-w-[140px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-sky-500"
            @change="previewAccountId = ($event.target as HTMLSelectElement).value"
          >
            <option v-for="acc in orderedAccounts" :key="acc.id" :value="acc.id">
              {{ getAccountOverride(acc.id).emoji ? `${getAccountOverride(acc.id).emoji} ` : '' }}{{ acc.nick }}
            </option>
          </select>
        </div>

        <button
          type="button"
          class="flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20"
          @click="handlePreviewLivePopup"
        >
          <Play class="h-3 w-3" />
          <span>Thử trượt popup</span>
        </button>
      </div>

      <!-- Khung thông báo mẫu -->
      <div
        class="mx-auto max-w-[380px] rounded-[22px] border border-white/[0.12] bg-[#1c1c1e]/92 px-3.5 pt-2.5 pb-1.5 shadow-xl ring-1 ring-inset ring-white/[0.06]"
        :class="
          previewResult.muted ||
          (activeTab === 'inApp' && !draft.inApp.enabled) ||
          (activeTab === 'external' && !draft.external.enabled)
            ? 'opacity-45'
            : ''
        "
      >
        <div class="flex items-center gap-3">
          <div class="relative shrink-0">
            <img
              v-if="previewResult.hideAvatar || (activeTab === 'inApp' && !draft.inApp.showAvatar)"
              src="/icon-192.png?v=3"
              alt="SUPER SONAI"
              class="h-10 w-10 rounded-[11px] bg-white object-cover shadow-sm"
            />
            <div
              v-else
              class="flex h-10 w-10 items-center justify-center rounded-full text-xs font-bold text-white"
              :style="{ backgroundColor: activePreviewAccount?.color || '#0ea5e9' }"
            >
              {{ previewMode === 'dm' ? 'MA' : 'CS' }}
            </div>
            <img
              v-if="
                !previewResult.hideAvatar &&
                (activeTab === 'external' || (draft.inApp.showAvatar && draft.inApp.showAccountBadge))
              "
              :src="activeTab === 'external' ? '/push/telegram.png' : '/icon-192.png?v=3'"
              alt=""
              class="absolute -right-0.5 -bottom-0.5 h-[17px] w-[17px] rounded-full bg-white object-cover ring-2 ring-[#1c1c1e]"
            />
          </div>

          <div class="min-w-0 flex-1 py-0.5">
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 flex-1 items-center gap-1.5">
                <span
                  v-if="activeTab === 'inApp' && previewResult.accountLabel"
                  class="inline-flex max-w-[116px] shrink-0 items-center truncate rounded-full border border-white/15 bg-white/[0.11] px-1.5 py-[1px] text-[10.5px] font-semibold text-white"
                >
                  {{ previewResult.accountLabel }}
                </span>
                <p class="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-tight text-white">
                  {{ previewResult.title }}
                </p>
              </div>
              <span class="shrink-0 text-[11px] text-white/45">bây giờ</span>
            </div>
            <p class="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-white/85">
              <span v-if="previewResult.senderPrefix" class="font-medium text-white">
                {{ previewResult.senderPrefix }}:
              </span>
              <span>{{ previewResult.body }}</span>
            </p>
          </div>
        </div>
        <div
          v-if="activeTab === 'inApp'"
          class="mx-auto mt-1.5 h-[3.5px] w-9 rounded-full bg-white/22"
        />
      </div>

      <p v-if="activeTab === 'external'" class="text-center text-xs text-slate-400">
        Mỗi nền tảng một logo. iPhone chỉ cho đổi chữ nên hiện logo SUPER SONAI, tên nền tảng ghi ở
        dòng đầu.
      </p>
      <p v-if="previewResult.muted" class="text-center text-[11px] text-amber-300">
        Nick này đang được tắt thông báo riêng ở mục Phân biệt từng nick bên dưới.
      </p>
    </div>

    <!-- Active Channel Enable Toggle -->
    <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
      <div class="min-w-0">
        <p class="font-semibold text-slate-100">
          {{
            activeTab === 'inApp'
              ? 'Bật popup trượt nổi khi đang mở app'
              : 'Bật thông báo đẩy ra ngoài app (Màn khóa / FCM)'
          }}
        </p>
        <p class="mt-0.5 text-[11px] text-slate-400">
          {{
            activeTab === 'inApp'
              ? 'Trượt từ đỉnh màn hình khi có tin nhắn từ hội thoại khác.'
              : 'Worker gửi Web Push FCM đánh thức điện thoại khi đã thoát app.'
          }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        :aria-checked="activeTab === 'inApp' ? draft.inApp.enabled : draft.external.enabled"
        class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
        :class="
          (activeTab === 'inApp' ? draft.inApp.enabled : draft.external.enabled)
            ? 'bg-emerald-500'
            : 'bg-slate-700'
        "
        @click="
          activeTab === 'inApp'
            ? (draft.inApp.enabled = !draft.inApp.enabled)
            : (draft.external.enabled = !draft.external.enabled)
        "
      >
        <span
          class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
          :class="
            (activeTab === 'inApp' ? draft.inApp.enabled : draft.external.enabled)
              ? 'translate-x-5'
              : 'translate-x-1'
          "
        />
      </button>
    </div>

    <!-- Preset Picker (4 Modes) -->
    <div class="space-y-2">
      <p class="text-[11px] font-semibold tracking-wide text-slate-300 uppercase">
        Kiểu hiển thị {{ activeTab === 'inApp' || draft.syncBoth ? '(In-App' + (draft.syncBoth ? ' & Ngoài App)' : ')') : '(Ngoài App)' }}
      </p>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <button
          v-for="item in PRESETS"
          :key="item.id"
          type="button"
          class="flex flex-col items-start rounded-xl border p-2.5 text-left transition"
          :class="
            activeProfile.preset === item.id
              ? 'border-sky-500/60 bg-sky-500/15 text-white ring-1 ring-inset ring-sky-500/30'
              : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:bg-slate-800/50'
          "
          @click="selectPreset(item.id)"
        >
          <component
            :is="item.icon"
            class="mb-1.5 h-4 w-4"
            :class="activeProfile.preset === item.id ? 'text-sky-400' : 'text-slate-400'"
          />
          <span class="text-xs font-bold">{{ item.label }}</span>
          <span class="mt-0.5 text-[10px] leading-tight text-slate-400">{{ item.desc }}</span>
        </button>
      </div>
    </div>

    <!-- Ready-Made Multi-Account Format Templates (1-Tap Apply!) -->
    <div class="space-y-2 rounded-xl border border-sky-500/25 bg-sky-500/[0.04] p-3">
      <div class="flex items-center justify-between gap-2">
        <p class="text-[11px] font-bold text-sky-200">
          Mẫu chọn nhanh để phân biệt nhiều nick (1 chạm)
        </p>
        <span class="text-[10px] text-slate-400">Áp dụng tự động cho mọi nick</span>
      </div>
      <div class="grid gap-1.5 sm:grid-cols-2">
        <button
          v-for="tpl in MULTI_ACCOUNT_TEMPLATES"
          :key="tpl.id"
          type="button"
          class="flex flex-col items-start rounded-xl border px-3 py-2 text-left transition"
          :class="
            isTemplateActive(tpl)
              ? 'border-sky-400/70 bg-sky-500/20 text-white'
              : 'border-slate-800 bg-slate-950/70 text-slate-200 hover:border-slate-700 hover:bg-slate-900'
          "
          @click="applyQuickTemplate(tpl)"
        >
          <div class="flex w-full items-center justify-between gap-2">
            <span class="text-[11.5px] font-bold">{{ tpl.name }}</span>
            <Check v-if="isTemplateActive(tpl)" class="h-3.5 w-3.5 shrink-0 text-sky-300" />
          </div>
          <span class="mt-0.5 text-[10px] text-slate-400">{{ tpl.desc }}</span>
        </button>
      </div>
    </div>

    <!-- Granular Toggles for Full / Hide Content / Private -->
    <div
      v-if="activeProfile.preset !== 'custom'"
      class="divide-y divide-slate-800/70 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/50"
    >
      <label class="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
        <div>
          <p class="font-medium text-slate-200">
            {{
              activeProfile.preset === 'private'
                ? 'Vẫn phân biệt nick (bằng Emoji / Nhãn nick)'
                : 'Hiện tên/emoji nick nhận tin'
            }}
          </p>
          <p class="text-[11px] text-slate-400">
            {{
              activeProfile.preset === 'private'
                ? 'Giấu tên khách & nội dung nhưng vẫn hiện mã/emoji nick để anh biết nick nào có tin.'
                : 'Giúp biết ngay tin nhắn tới nick nào trong danh sách tài khoản.'
            }}
          </p>
        </div>
        <input
          v-model="activeProfile.showAccountNick"
          type="checkbox"
          class="h-4 w-4 rounded accent-sky-500"
        />
      </label>

      <label
        v-if="activeProfile.preset !== 'private'"
        class="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5"
      >
        <div>
          <p class="font-medium text-slate-200">Hiện tên khách / tên nhóm</p>
          <p class="text-[11px] text-slate-400">Tắt đi sẽ hiện tiêu đề thay thế kín đáo hơn.</p>
        </div>
        <input
          v-model="activeProfile.showSenderName"
          type="checkbox"
          class="h-4 w-4 rounded accent-sky-500"
        />
      </label>

      <label
        v-if="activeProfile.preset === 'full'"
        class="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5"
      >
        <div>
          <p class="font-medium text-slate-200">Hiện nội dung tin nhắn</p>
          <p class="text-[11px] text-slate-400">Xem nhanh đoạn nội dung khách vừa nhắn ngay trên thông báo.</p>
        </div>
        <input
          v-model="activeProfile.showMessagePreview"
          type="checkbox"
          class="h-4 w-4 rounded accent-sky-500"
        />
      </label>
    </div>

    <!-- Masked Text Inputs (when Private, Hide Content, or Sender/Message hidden) -->
    <div
      v-if="
        activeProfile.preset === 'private' ||
        activeProfile.preset === 'hide_content' ||
        !activeProfile.showSenderName ||
        !activeProfile.showMessagePreview
      "
      class="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:grid-cols-2"
    >
      <div v-if="activeProfile.preset === 'private' || !activeProfile.showSenderName">
        <label class="mb-1 block text-[11px] font-semibold text-slate-300">
          Tiêu đề thay thế chung (ngụy trang)
        </label>
        <input
          v-model="activeProfile.maskedTitle"
          type="text"
          maxlength="60"
          placeholder="SUPER SONAI"
          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
        />
      </div>

      <div
        v-if="
          activeProfile.preset === 'private' ||
          activeProfile.preset === 'hide_content' ||
          !activeProfile.showMessagePreview
        "
      >
        <label class="mb-1 block text-[11px] font-semibold text-slate-300">
          Nội dung thay thế chung (khi ẩn tin)
        </label>
        <input
          v-model="activeProfile.maskedBody"
          type="text"
          maxlength="100"
          placeholder="Bạn có tin nhắn mới"
          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
        />
      </div>
    </div>

    <!-- Custom Template Editor -->
    <div
      v-if="activeProfile.preset === 'custom'"
      class="space-y-3 rounded-xl border border-sky-500/30 bg-slate-950/70 p-3.5"
    >
      <p class="text-[11px] leading-relaxed text-slate-400">
        Tuỳ chỉnh chi tiết mẫu tiêu đề & nội dung bằng các thẻ biến bên dưới:
      </p>

      <div>
        <label class="mb-1 block text-[11px] font-semibold text-slate-200">
          Mẫu tiêu đề — Tin nhắn riêng (DM)
        </label>
        <input
          v-model="activeProfile.dmTitleTemplate"
          type="text"
          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-[11px] text-white outline-none focus:border-sky-500"
        />
        <div class="mt-1.5 flex flex-wrap gap-1">
          <button
            v-for="v in TEMPLATE_VARS.filter((x) => x.token !== '{message}' && x.token !== '{sender_prefix}')"
            :key="`dm-${v.token}`"
            type="button"
            class="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] text-sky-300 hover:bg-slate-700"
            @click="appendToken('dmTitleTemplate', v.token)"
          >
            + {{ v.token }} ({{ v.label }})
          </button>
        </div>
      </div>

      <div>
        <label class="mb-1 block text-[11px] font-semibold text-slate-200">
          Mẫu tiêu đề — Tin trong nhóm
        </label>
        <input
          v-model="activeProfile.groupTitleTemplate"
          type="text"
          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-[11px] text-white outline-none focus:border-sky-500"
        />
        <div class="mt-1.5 flex flex-wrap gap-1">
          <button
            v-for="v in TEMPLATE_VARS.filter((x) => x.token !== '{message}' && x.token !== '{sender_prefix}')"
            :key="`grp-${v.token}`"
            type="button"
            class="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] text-sky-300 hover:bg-slate-700"
            @click="appendToken('groupTitleTemplate', v.token)"
          >
            + {{ v.token }}
          </button>
        </div>
      </div>

      <div>
        <label class="mb-1 block text-[11px] font-semibold text-slate-200">
          Mẫu nội dung tin nhắn
        </label>
        <input
          v-model="activeProfile.bodyTemplate"
          type="text"
          class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-[11px] text-white outline-none focus:border-sky-500"
        />
        <div class="mt-1.5 flex flex-wrap gap-1">
          <button
            v-for="v in TEMPLATE_VARS"
            :key="`body-${v.token}`"
            type="button"
            class="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] text-sky-300 hover:bg-slate-700"
            @click="appendToken('bodyTemplate', v.token)"
          >
            + {{ v.token }}
          </button>
        </div>
      </div>
    </div>

    <!-- Per-Account Distinction Section (Emoji, Short Label, Custom Stealth Title, Mute) -->
    <div
      v-if="orderedAccounts.length > 0"
      class="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/60"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-3.5 py-2.5">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 text-left"
          @click="showAccountsSection = !showAccountsSection"
        >
          <Users class="h-4 w-4 shrink-0 text-sky-400" />
          <div class="min-w-0">
            <p class="truncate font-bold text-white">
              Ký hiệu & Nhãn phân biệt từng nick ({{ orderedAccounts.length }} nick)
            </p>
            <p class="truncate text-[10.5px] text-slate-400">
              {{
                configuredAccountsCount > 0
                  ? `Đã gắn tuỳ chỉnh riêng cho ${configuredAccountsCount}/${orderedAccounts.length} nick`
                  : 'Gắn emoji màu, tên rút gọn hoặc tiêu đề riêng cho mỗi nick để nhìn phát nhận ra ngay'
              }}
            </p>
          </div>
          <ChevronUp v-if="showAccountsSection" class="ml-auto h-4 w-4 shrink-0 text-slate-400" />
          <ChevronDown v-else class="ml-auto h-4 w-4 shrink-0 text-slate-400" />
        </button>

        <button
          type="button"
          class="flex shrink-0 items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[10.5px] font-semibold text-sky-300 transition hover:bg-sky-500/20"
          @click="autoAssignDistinctEmojis"
        >
          <Wand2 class="h-3 w-3" />
          <span>Tự gắn emoji màu</span>
        </button>
      </div>

      <div v-if="showAccountsSection" class="divide-y divide-slate-800/70">
        <div
          v-for="acc in orderedAccounts"
          :key="acc.id"
          class="space-y-2 px-3 py-2.5"
          :class="getAccountOverride(acc.id).muted ? 'bg-slate-950/80 opacity-60' : ''"
        >
          <div class="flex flex-wrap items-center gap-2">
            <!-- Account Avatar & Name -->
            <div class="flex min-w-[115px] items-center gap-2">
              <TelegramAvatar
                :account-id="acc.id"
                entity-id="me"
                :has-photo="acc.hasPhoto"
                :name="acc.nick"
                :fallback-color="acc.color"
                size="sm"
                class="!h-7 !w-7"
              />
              <span class="max-w-[95px] truncate text-xs font-semibold text-slate-100">
                {{ acc.nick }}
              </span>
            </div>

            <!-- Emoji Picker Trigger -->
            <button
              type="button"
              class="flex h-8 min-w-[38px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 px-2 text-sm transition hover:border-sky-500"
              title="Chọn emoji phân biệt nick"
              @click="openEmojiPickerFor = openEmojiPickerFor === acc.id ? null : acc.id"
            >
              <span>{{ getAccountOverride(acc.id).emoji || '➕' }}</span>
            </button>

            <!-- Short Custom Label Input -->
            <input
              :value="getAccountOverride(acc.id).customLabel || ''"
              type="text"
              maxlength="28"
              :placeholder="`Nhãn trên noti (${acc.nick})`"
              class="min-w-[130px] flex-1 rounded-lg border border-slate-700/90 bg-slate-900 px-2.5 py-1.5 text-[11px] text-white placeholder-slate-500 outline-none focus:border-sky-500"
              @input="updateAccountField(acc.id, 'customLabel', ($event.target as HTMLInputElement).value)"
            />

            <!-- Toggle Custom Stealth Title / Body -->
            <button
              type="button"
              class="rounded-lg border px-2 py-1.5 text-[10.5px] font-medium transition"
              :class="
                expandedStealthFor === acc.id || getAccountOverride(acc.id).customMaskedTitle
                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700/80 bg-slate-900 text-slate-400 hover:text-slate-200'
              "
              title="Đặt tiêu đề ngụy trang riêng khi bật chế độ Riêng tư"
              @click="expandedStealthFor = expandedStealthFor === acc.id ? null : acc.id"
            >
              Mã riêng
            </button>

            <!-- Per-Account Mute Bell -->
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition"
              :class="
                getAccountOverride(acc.id).muted
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                  : 'border-slate-700/80 bg-slate-900 text-emerald-400 hover:bg-slate-800'
              "
              :title="
                getAccountOverride(acc.id).muted
                  ? 'Đang tắt thông báo nick này — bấm để bật lại'
                  : 'Đang bật thông báo nick này — bấm để tắt riêng'
              "
              @click="toggleAccountMuted(acc.id)"
            >
              <BellOff v-if="getAccountOverride(acc.id).muted" class="h-3.5 w-3.5" />
              <Bell v-else class="h-3.5 w-3.5" />
            </button>
          </div>

          <!-- Inline Emoji Strip -->
          <div
            v-if="openEmojiPickerFor === acc.id"
            class="flex flex-wrap items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 p-1.5"
          >
            <button
              v-for="em in ACCOUNT_BADGE_EMOJIS"
              :key="em"
              type="button"
              class="flex h-7 w-7 items-center justify-center rounded-md text-sm transition hover:bg-slate-800"
              :class="getAccountOverride(acc.id).emoji === em ? 'bg-sky-500/25 ring-1 ring-sky-400' : ''"
              @click="setAccountEmoji(acc.id, em)"
            >
              {{ em }}
            </button>
            <button
              type="button"
              class="ml-1 rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-white"
              @click="setAccountEmoji(acc.id, '')"
            >
              Xoá
            </button>
          </div>

          <!-- Optional Per-Account Stealth Override -->
          <div
            v-if="expandedStealthFor === acc.id"
            class="grid gap-2 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 sm:grid-cols-2"
          >
            <div>
              <label class="mb-1 block text-[10px] text-slate-400">
                Tiêu đề riêng khi ẩn/ngụy trang (vd: "Đơn #1", "Nhắc lịch A")
              </label>
              <input
                :value="getAccountOverride(acc.id).customMaskedTitle || ''"
                type="text"
                maxlength="60"
                placeholder="Để trống = dùng mặc định chung"
                class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-sky-500"
                @input="updateAccountField(acc.id, 'customMaskedTitle', ($event.target as HTMLInputElement).value)"
              />
            </div>
            <div>
              <label class="mb-1 block text-[10px] text-slate-400">
                Nội dung thay thế riêng khi ẩn tin
              </label>
              <input
                :value="getAccountOverride(acc.id).customMaskedBody || ''"
                type="text"
                maxlength="100"
                placeholder="Để trống = dùng mặc định chung"
                class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-sky-500"
                @input="updateAccountField(acc.id, 'customMaskedBody', ($event.target as HTMLInputElement).value)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Channel-Specific Controls -->
    <div class="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
      <!-- In-App Specific -->
      <template v-if="activeTab === 'inApp'">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="font-medium text-slate-200">Thời gian tự ẩn popup In-App</p>
            <p class="text-[11px] text-slate-400">Giữ tay vào popup sẽ tự tạm dừng đếm giờ.</p>
          </div>
          <div class="inline-flex gap-1">
            <button
              v-for="sec in DURATION_OPTIONS"
              :key="sec"
              type="button"
              class="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
              :class="
                draft.inApp.durationSec === sec
                  ? 'bg-sky-500 text-white'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
              "
              @click="draft.inApp.durationSec = sec"
            >
              {{ sec }}s
            </button>
          </div>
        </div>

        <label class="flex cursor-pointer items-center justify-between gap-3 border-t border-slate-800/70 pt-2.5">
          <div>
            <p class="font-medium text-slate-200">Hiện ảnh đại diện khách / nhóm trên popup</p>
            <p class="text-[11px] text-slate-400">Tắt đi sẽ dùng logo SUPER SONAI thay cho avatar.</p>
          </div>
          <input
            v-model="draft.inApp.showAvatar"
            type="checkbox"
            class="h-4 w-4 rounded accent-sky-500"
          />
        </label>

        <label
          v-if="draft.inApp.showAvatar"
          class="flex cursor-pointer items-center justify-between gap-3 border-t border-slate-800/70 pt-2.5"
        >
          <div>
            <p class="font-medium text-slate-200">Hiện icon app nhỏ góc avatar</p>
            <p class="text-[11px] text-slate-400">Đính icon nhỏ góc dưới avatar giống thông báo native iOS.</p>
          </div>
          <input
            v-model="draft.inApp.showAccountBadge"
            type="checkbox"
            class="h-4 w-4 rounded accent-sky-500"
          />
        </label>
      </template>

      <!-- External Specific -->
      <template v-else>
        <label class="flex cursor-pointer items-center justify-between gap-3">
          <div>
            <p class="font-medium text-slate-200">Gộp thông báo theo từng cuộc trò chuyện</p>
            <p class="text-[11px] text-slate-400">
              Bật: cùng 1 khách nhắn nhiều tin sẽ cập nhật gọn trong 1 dòng. Tắt: hiện từng tin riêng lẻ trên màn hình khóa.
            </p>
          </div>
          <input
            v-model="draft.external.groupByChat"
            type="checkbox"
            class="h-4 w-4 rounded accent-sky-500"
          />
        </label>
      </template>

      <!-- Max preview length -->
      <div
        v-if="
          activeProfile.preset === 'custom' ||
          (activeProfile.preset === 'full' && activeProfile.showMessagePreview)
        "
        class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5"
      >
        <div>
          <p class="font-medium text-slate-200">Độ dài tối đa nội dung xem trước</p>
          <p class="text-[11px] text-slate-400">Cắt gọn nếu khách nhắn quá dài.</p>
        </div>
        <div class="inline-flex gap-1">
          <button
            v-for="len in LENGTH_OPTIONS"
            :key="len"
            type="button"
            class="rounded-lg px-2 py-1 text-[11px] font-semibold transition"
            :class="
              activeProfile.maxBodyLength === len
                ? 'bg-sky-500 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            "
            @click="activeProfile.maxBodyLength = len"
          >
            {{ len }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

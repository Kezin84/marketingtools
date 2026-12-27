<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Check,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  PenLine,
  Play,
  Plus,
  SlidersHorizontal,
  Wand2,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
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

const TABS = [
  { id: 'inApp', label: 'Trong app' },
  { id: 'external', label: 'Ngoài app' },
];
const PREVIEWS = [
  { id: 'dm', label: 'Tin riêng' },
  { id: 'group', label: 'Tin nhóm' },
] as const;
const activeTab = ref<'inApp' | 'external'>('inApp');
const inApp = computed(() => activeTab.value === 'inApp');
const previewMode = ref<'dm' | 'group'>('dm');
const previewAccountId = ref<string>('');
/** Nick đang mở phần sửa */
const openNick = ref('');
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

const channel = computed(() => (inApp.value ? draft.value.inApp : draft.value.external));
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
    activeTab.value === 'inApp' ? draft.value.inApp : getEffectiveExternalFormat(draft.value);
  return formatNotificationContent(
    effectiveProfile,
    sampleCtx.value,
    activeTab.value,
    draft.value.byAccount
  );
});

/** Đang giấu tên khách, đang giấu nội dung: cho điền chữ thay thế */
const hidesName = computed(
  () =>
    activeProfile.value.preset === 'private' ||
    (activeProfile.value.preset !== 'custom' && !activeProfile.value.showSenderName)
);
const hidesText = computed(
  () =>
    ['private', 'hide_content'].includes(activeProfile.value.preset) ||
    (activeProfile.value.preset !== 'custom' && !activeProfile.value.showMessagePreview)
);

const PRESETS: Array<{
  id: NotificationFormatPreset;
  label: string;
  desc: string;
  icon: typeof Eye;
}> = [
  {
    id: 'full',
    label: 'Đầy đủ',
    desc: 'Nick, tên khách, nội dung',
    icon: Eye,
  },
  {
    id: 'hide_content',
    label: 'Ẩn nội dung',
    desc: 'Chỉ nick và tên khách',
    icon: EyeOff,
  },
  {
    id: 'private',
    label: 'Riêng tư',
    desc: 'Giấu tên và nội dung',
    icon: Lock,
  },
  {
    id: 'custom',
    label: 'Theo mẫu',
    desc: 'Chọn hoặc tự viết',
    icon: SlidersHorizontal,
  },
];

const TEMPLATE_VARS = [
  { token: '{emoji}', label: 'Ký hiệu nick' },
  { token: '{account}', label: 'Tên nick' },
  { token: '{sender}', label: 'Người gửi' },
  { token: '{chat}', label: 'Tên nhóm' },
  { token: '{chat_short}', label: 'Tên nhóm cắt ngắn' },
  { token: '{sender_prefix}', label: 'Người gửi trong nhóm' },
  { token: '{message}', label: 'Nội dung' },
  { token: '{archive}', label: 'Chữ đã lưu trữ' },
  { token: '{unread}', label: 'Số chưa đọc' },
];
type TemplateKey = 'dmTitleTemplate' | 'groupTitleTemplate' | 'bodyTemplate';
const TEMPLATE_FIELDS: Array<{ key: TemplateKey; label: string }> = [
  { key: 'dmTitleTemplate', label: 'Dòng đầu, tin nhắn riêng' },
  { key: 'groupTitleTemplate', label: 'Dòng đầu, tin trong nhóm' },
  { key: 'bodyTemplate', label: 'Dòng nội dung' },
];
const varsOf = (key: TemplateKey) =>
  key === 'bodyTemplate'
    ? TEMPLATE_VARS
    : TEMPLATE_VARS.filter((v) => !['{message}', '{sender_prefix}'].includes(v.token));
const NICK_FIELDS = [
  { key: 'customLabel', label: 'Tên ngắn', max: 28 },
  { key: 'customMaskedTitle', label: 'Tên thay thế khi giấu', max: 60 },
  { key: 'customMaskedBody', label: 'Nội dung thay thế khi giấu', max: 100 },
] as const;
function nickLine(id: string): string {
  const o = getAccountOverride(id);
  if (o.muted) return 'Đang tắt thông báo';
  return [o.emoji, o.customLabel].filter(Boolean).join(' ') || 'Theo mẫu chung';
}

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
  toast.info('Đã đặt ký hiệu cho mọi nick, bấm Lưu để dùng');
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

function appendToken(field: TemplateKey, token: string) {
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
    toast.info(`Nick "${sampleCtx.value.accountNick}" đang tắt thông báo.`);
    return;
  }
  const ctx = sampleCtx.value;
  const acc = activePreviewAccount.value;
  const showAvatar =
    activeTab.value === 'inApp' ? draft.value.inApp.showAvatar && !formatted.hideAvatar : false;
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

function undo() {
  draft.value = normalizeNotificationDisplaySettings(inboxStore.notifSettings.displayFormat);
}

async function handleSave() {
  saving.value = true;
  try {
    const normalized = normalizeNotificationDisplaySettings(draft.value);
    await inboxStore.saveDisplayFormat(normalized);
    draft.value = normalized;
    toast.success('Đã lưu kiểu hiện thông báo');
  } catch (err) {
    toast.error((err as Error).message || 'Chưa lưu được');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <SegTabs v-model="activeTab" :tabs="TABS" label="Chỗ hiện thông báo" class="!bg-[#17212b]" />

  <!-- Thông báo mẫu, đổi gì bên dưới là thấy ngay -->
  <section class="pcard space-y-3.5">
    <div class="flex flex-wrap items-center gap-2">
      <button
        v-for="m in PREVIEWS"
        :key="m.id"
        type="button"
        class="chip"
        :class="previewMode === m.id ? 'is-on' : ''"
        :aria-pressed="previewMode === m.id"
        @click="previewMode = m.id"
      >
        {{ m.label }}
      </button>
      <select
        v-if="orderedAccounts.length > 1"
        :value="activePreviewAccount?.id || ''"
        aria-label="Xem mẫu theo nick"
        class="field !w-auto max-w-[180px] cursor-pointer !py-1.5"
        @change="previewAccountId = ($event.target as HTMLSelectElement).value"
      >
        <option v-for="acc in orderedAccounts" :key="acc.id" :value="acc.id">{{ acc.nick }}</option>
      </select>
      <button type="button" class="pbtn ml-auto" @click="handlePreviewLivePopup">
        <Play class="h-3.5 w-3.5" /> Hiện thử
      </button>
    </div>

    <div class="rounded-2xl bg-[#0e1621] px-3 py-5">
      <div
        class="mx-auto max-w-[380px] rounded-[22px] bg-[#1c1c1e] px-3.5 pt-2.5 pb-1.5 shadow-xl ring-1 ring-white/10 transition-opacity ring-inset"
        :class="previewResult.muted || !channel.enabled ? 'opacity-45' : ''"
      >
        <div class="flex items-center gap-3">
          <div class="relative shrink-0">
            <img
              v-if="previewResult.hideAvatar || (inApp && !draft.inApp.showAvatar)"
              src="/icon-192.png?v=3"
              alt="SUPER SONAI"
              class="h-10 w-10 rounded-[11px] bg-white object-cover"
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
                (!inApp || (draft.inApp.showAvatar && draft.inApp.showAccountBadge))
              "
              :src="inApp ? '/icon-192.png?v=3' : '/push/telegram.png'"
              alt=""
              class="absolute -right-0.5 -bottom-0.5 h-[17px] w-[17px] rounded-full bg-white object-cover ring-2 ring-[#1c1c1e]"
            />
          </div>
          <div class="min-w-0 flex-1 py-0.5">
            <div class="flex items-center gap-1.5">
              <span
                v-if="inApp && previewResult.accountLabel"
                class="max-w-[116px] shrink-0 truncate rounded-full bg-white/12 px-1.5 py-px text-[10.5px] font-semibold text-white"
                >{{ previewResult.accountLabel }}</span
              >
              <p
                class="min-w-0 flex-1 truncate text-[13.5px] leading-tight font-semibold text-white"
              >
                {{ previewResult.title }}
              </p>
              <span class="shrink-0 text-[11px] text-white/55">bây giờ</span>
            </div>
            <p class="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-white/85">
              <span v-if="previewResult.senderPrefix" class="font-medium text-white"
                >{{ previewResult.senderPrefix }}:
              </span>
              <span>{{ previewResult.body }}</span>
            </p>
          </div>
        </div>
        <div
          class="mx-auto mt-1.5 h-[3.5px] w-9 rounded-full"
          :class="inApp ? 'bg-white/22' : ''"
        />
      </div>
      <p v-if="previewResult.muted" class="mt-3 text-center text-[13px] text-[#ffd685]">
        Nick này đang tắt thông báo ở phần Từng nick bên dưới.
      </p>
      <p v-else-if="!inApp" class="mt-3 text-center text-[13px] text-[#93a3b4]">
        Mỗi nền tảng một logo. iPhone chỉ cho đổi chữ nên hiện logo SUPER SONAI.
      </p>
    </div>
  </section>

  <section class="pcard">
    <InfoRow
      :title="inApp ? 'Hiện thông báo khi đang mở app' : 'Hiện thông báo khi đã thoát app'"
      :sub="
        inApp ? 'Trượt từ trên xuống khi có tin ở cuộc trò chuyện khác' : 'Kể cả lúc khoá màn hình'
      "
    >
      <SwitchToggle v-model="channel.enabled" label="Hiện thông báo" />
    </InfoRow>
    <InfoRow
      title="Trong app và ngoài app giống nhau"
      :sub="draft.syncBoth ? 'Đổi một chỗ là cả hai cùng đổi' : 'Đang chọn riêng cho từng chỗ'"
    >
      <SwitchToggle v-model="draft.syncBoth" label="Trong app và ngoài app giống nhau" />
    </InfoRow>
  </section>

  <section class="pcard">
    <h3 class="font-semibold text-white">Hiện những gì</h3>
    <div class="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
      <button
        v-for="item in PRESETS"
        :key="item.id"
        type="button"
        :aria-pressed="activeProfile.preset === item.id"
        class="cursor-pointer rounded-xl p-3 text-left transition"
        :class="
          activeProfile.preset === item.id
            ? 'bg-(--chat-own) text-white'
            : 'bg-[#0e1621] text-slate-200 hover:bg-[#131f2b]'
        "
        @click="selectPreset(item.id)"
      >
        <component :is="item.icon" class="mb-2 h-4.5 w-4.5" />
        <span class="block font-semibold">{{ item.label }}</span>
        <span class="mt-0.5 block text-[13px] leading-snug opacity-75">{{ item.desc }}</span>
      </button>
    </div>

    <div v-if="activeProfile.preset !== 'custom'" class="mt-4">
      <InfoRow title="Hiện nick nào nhận tin">
        <SwitchToggle v-model="activeProfile.showAccountNick" label="Hiện nick nào nhận tin" />
      </InfoRow>
      <InfoRow v-if="activeProfile.preset !== 'private'" title="Hiện tên khách, tên nhóm">
        <SwitchToggle v-model="activeProfile.showSenderName" label="Hiện tên khách, tên nhóm" />
      </InfoRow>
      <InfoRow v-if="activeProfile.preset === 'full'" title="Hiện nội dung tin nhắn">
        <SwitchToggle v-model="activeProfile.showMessagePreview" label="Hiện nội dung tin nhắn" />
      </InfoRow>
    </div>

    <template v-else>
      <h4 class="mt-4 text-[13px] text-[#93a3b4]">Mẫu có sẵn</h4>
      <div class="mt-2 grid gap-2 sm:grid-cols-2">
        <button
          v-for="tpl in MULTI_ACCOUNT_TEMPLATES"
          :key="tpl.id"
          type="button"
          :aria-pressed="isTemplateActive(tpl)"
          class="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 text-left transition"
          :class="
            isTemplateActive(tpl)
              ? 'bg-(--chat-own) text-white'
              : 'bg-[#0e1621] text-slate-200 hover:bg-[#131f2b]'
          "
          @click="applyQuickTemplate(tpl)"
        >
          <span class="min-w-0 flex-1">
            <span class="block font-semibold">{{ tpl.name }}</span>
            <span class="block text-[13px] leading-snug opacity-75">{{ tpl.desc }}</span>
          </span>
          <Check v-if="isTemplateActive(tpl)" class="h-4 w-4 shrink-0" />
        </button>
      </div>
      <details class="mt-4">
        <summary class="cursor-pointer text-[13px] font-semibold text-(--chat-tick)">
          Tự viết mẫu
        </summary>
        <div v-for="t in TEMPLATE_FIELDS" :key="t.key" class="mt-3">
          <label class="block text-[13px] text-[#93a3b4]">
            {{ t.label }}
            <input v-model="activeProfile[t.key]" type="text" class="field mt-1.5" />
          </label>
          <div class="mt-2 flex flex-wrap gap-1.5">
            <button
              v-for="v in varsOf(t.key)"
              :key="v.token"
              type="button"
              class="chip"
              :title="v.token"
              @click="appendToken(t.key, v.token)"
            >
              <Plus class="h-3 w-3" /> {{ v.label }}
            </button>
          </div>
        </div>
      </details>
    </template>

    <div v-if="hidesName || hidesText" class="mt-4 grid gap-3.5 sm:grid-cols-2">
      <label v-if="hidesName" class="text-[13px] text-[#93a3b4]">
        Chữ thay cho tên khách
        <input
          v-model="activeProfile.maskedTitle"
          type="text"
          maxlength="60"
          placeholder="SUPER SONAI"
          class="field mt-1.5"
        />
      </label>
      <label v-if="hidesText" class="text-[13px] text-[#93a3b4]">
        Chữ thay cho nội dung
        <input
          v-model="activeProfile.maskedBody"
          type="text"
          maxlength="100"
          placeholder="Bạn có tin nhắn mới"
          class="field mt-1.5"
        />
      </label>
    </div>
  </section>

  <section class="pcard">
    <template v-if="inApp">
      <InfoRow title="Tự ẩn sau" sub="Đang giữ tay vào thì chưa ẩn">
        <button
          v-for="sec in DURATION_OPTIONS"
          :key="sec"
          type="button"
          class="chip"
          :class="draft.inApp.durationSec === sec ? 'is-on' : ''"
          :aria-pressed="draft.inApp.durationSec === sec"
          @click="draft.inApp.durationSec = sec"
        >
          {{ sec }} giây
        </button>
      </InfoRow>
      <InfoRow title="Hiện ảnh khách, ảnh nhóm" sub="Tắt thì hiện logo SUPER SONAI">
        <SwitchToggle v-model="draft.inApp.showAvatar" label="Hiện ảnh khách, ảnh nhóm" />
      </InfoRow>
      <InfoRow v-if="draft.inApp.showAvatar" title="Thêm logo nhỏ ở góc ảnh">
        <SwitchToggle v-model="draft.inApp.showAccountBadge" label="Thêm logo nhỏ ở góc ảnh" />
      </InfoRow>
    </template>
    <InfoRow
      v-else
      title="Gộp tin của cùng một khách"
      sub="Khách nhắn nhiều tin thì chỉ hiện một thông báo, tự cập nhật"
    >
      <SwitchToggle v-model="draft.external.groupByChat" label="Gộp tin của cùng một khách" />
    </InfoRow>
    <InfoRow v-if="!hidesText" title="Cắt bớt tin dài" sub="Số chữ cái hiện ra nhiều nhất">
      <button
        v-for="len in LENGTH_OPTIONS"
        :key="len"
        type="button"
        class="chip"
        :class="activeProfile.maxBodyLength === len ? 'is-on' : ''"
        :aria-pressed="activeProfile.maxBodyLength === len"
        @click="activeProfile.maxBodyLength = len"
      >
        {{ len }}
      </button>
    </InfoRow>
  </section>

  <section v-if="orderedAccounts.length" class="pcard">
    <div class="mb-3 flex flex-wrap items-center gap-3">
      <div class="min-w-[170px] flex-1">
        <h3 class="font-semibold text-white">Từng nick Telegram</h3>
        <p class="text-[13px] text-[#93a3b4]">Đặt ký hiệu, tên ngắn để nhìn là biết nick nào</p>
      </div>
      <button type="button" class="pbtn" @click="autoAssignDistinctEmojis">
        <Wand2 class="h-4 w-4" /> Tự đặt ký hiệu
      </button>
    </div>
    <div
      v-for="acc in orderedAccounts"
      :key="acc.id"
      class="border-t border-black/25 py-2.5 last:pb-0"
    >
      <div class="flex items-center gap-2.5">
        <TelegramAvatar
          :account-id="acc.id"
          entity-id="me"
          :has-photo="acc.hasPhoto"
          :name="acc.nick"
          :fallback-color="acc.color"
          size="sm"
          class="shrink-0"
          :class="getAccountOverride(acc.id).muted ? 'opacity-45' : ''"
        />
        <div class="min-w-0 flex-1" :class="getAccountOverride(acc.id).muted ? 'opacity-55' : ''">
          <p class="truncate font-semibold text-white">{{ acc.nick }}</p>
          <p class="truncate text-[13px] text-[#93a3b4]">{{ nickLine(acc.id) }}</p>
        </div>
        <button
          type="button"
          class="icon-btn"
          :class="openNick === acc.id ? 'is-on' : ''"
          :aria-expanded="openNick === acc.id"
          :aria-label="`Sửa cách hiện của ${acc.nick}`"
          title="Sửa cách hiện"
          @click="openNick = openNick === acc.id ? '' : acc.id"
        >
          <PenLine class="h-4.5 w-4.5" />
        </button>
        <SwitchToggle
          :model-value="!getAccountOverride(acc.id).muted"
          :label="`Báo tin của ${acc.nick}`"
          @update:model-value="toggleAccountMuted(acc.id)"
        />
      </div>
      <div v-if="openNick === acc.id" class="mt-3 space-y-3.5 rounded-xl bg-white/4 p-3.5">
        <div>
          <p class="text-[13px] text-[#93a3b4]">Ký hiệu</p>
          <div class="mt-1.5 flex flex-wrap gap-1">
            <button
              v-for="em in ACCOUNT_BADGE_EMOJIS"
              :key="em"
              type="button"
              class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-base transition"
              :class="
                getAccountOverride(acc.id).emoji === em ? 'bg-(--chat-main)' : 'hover:bg-white/10'
              "
              :aria-pressed="getAccountOverride(acc.id).emoji === em"
              @click="setAccountEmoji(acc.id, em)"
            >
              {{ em }}
            </button>
          </div>
        </div>
        <div class="grid gap-3.5 sm:grid-cols-3">
          <label v-for="t in NICK_FIELDS" :key="t.key" class="text-[13px] text-[#93a3b4]">
            {{ t.label }}
            <input
              :value="getAccountOverride(acc.id)[t.key] || ''"
              type="text"
              :maxlength="t.max"
              :placeholder="t.key === 'customLabel' ? acc.nick : 'Theo mẫu chung'"
              class="field mt-1.5"
              @input="updateAccountField(acc.id, t.key, ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>
    </div>
  </section>

  <div
    class="flex items-center gap-2 rounded-2xl p-3"
    :class="isDirty ? 'sticky -bottom-3 bg-[#1d2935] shadow-2xl lg:-bottom-4' : 'bg-[#17212b]'"
  >
    <p
      class="min-w-0 flex-1 truncate pl-1 text-[13px]"
      :class="isDirty ? 'text-[#ffd685]' : 'text-[#93a3b4]'"
    >
      {{ isDirty ? 'Chưa lưu' : 'Đã lưu' }}
    </p>
    <button type="button" class="pbtn" :disabled="saving" @click="handleResetDefaults">
      Về mặc định
    </button>
    <button v-if="isDirty" type="button" class="pbtn" :disabled="saving" @click="undo">Bỏ</button>
    <button type="button" class="pbtn is-main" :disabled="saving || !isDirty" @click="handleSave">
      <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu
    </button>
  </div>
</template>

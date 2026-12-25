<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute } from 'vue-router';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  History,
  Layers,
  Loader2,
  MessageSquareHeart,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Timer,
  XCircle,
} from 'lucide-vue-next';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import AutoReplyAskCard from '@/components/autoreply/AutoReplyAskCard.vue';
import AutoReplyFollowCard from '@/components/autoreply/AutoReplyFollowCard.vue';
import AutoReplyHandoffCard from '@/components/autoreply/AutoReplyHandoffCard.vue';
import AutoReplyMenuCard from '@/components/autoreply/AutoReplyMenuCard.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import { useConfirmStore } from '@/stores/confirm';
import { createDefaultAutoReplyRule } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type {
  AutoReplyActivityItem,
  AutoReplyRuleConfig,
  AutoReplySettingsDoc,
} from '@/types';
import {
  DEFAULT_ASK_REPLIES,
  cloneAskSets,
  cloneFollowSteps,
  cloneMenuOptions,
  findAskProblem,
  findFollowProblem,
  findMenuProblem,
  isNickChannel,
  PLAIN_TEXT_EDITOR,
  whoOf,
  type AutoReplyAccount,
  type AutoReplyChannel,
  type AutoReplyStatus,
} from '@/utils/autoReplyMenu';
import { textOnlyName, type SocialId } from '@/utils/socialApi';
import { formatDateTimeVN } from '@/utils/time';

/** Phần soạn tự động trả lời, dùng chung cho nick Telegram, nick Zalo và cho Trang, nick Facebook. */
const props = defineProps<{
  platform: 'telegram' | 'facebook' | 'zalo' | SocialId;
  accounts: AutoReplyAccount[];
  /** updatedAt = 0 là chưa tải được, lấy theo bản worker đang giữ */
  settings: AutoReplySettingsDoc;
  save: (next: AutoReplySettingsDoc) => Promise<void>;
  loadStatus: () => Promise<AutoReplyStatus>;
  /** Hỏi lại trước khi bật cho một tài khoản, trả false là thôi */
  confirmEnable?: (accountId: string) => Promise<boolean>;
}>();
provide(
  'textOnly',
  computed(() => textOnlyName(props.platform))
);
defineSlots<{
  avatar(props: { account: AutoReplyAccount }): unknown;
  /** Ô chọn tài khoản trên điện thoại */
  picker(props: {
    scope: string;
    select: (scope: string) => void;
    status: Record<string, { label: string; active: boolean }>;
    template: AutoReplyRuleConfig;
  }): unknown;
  /** Lưu ý riêng của từng tài khoản */
  notice?(props: { scope: string; enabled: boolean }): unknown;
}>();

const isFacebook = computed(() => props.platform === 'facebook');
/** Facebook và Zalo: phải bật tay từng cái, chỉ gửi được chữ thường */
const isPlain = computed(() => props.platform !== 'telegram');
provide(PLAIN_TEXT_EDITOR, props.platform !== 'telegram');
const confirmModal = useConfirmStore();
const toast = useToastStore();

// Selected scope: 'default' (shared template) or specific accountId
const selectedScope = ref<string>('default');
// Mở từ một cuộc trò chuyện thì chọn sẵn nick đó, danh sách nick có thể về sau
const route = useRoute();
const stopPreselect = watch(
  () => props.accounts.some((a) => a.id === route.query.acc),
  (found) => {
    if (!found) return;
    selectedScope.value = String(route.query.acc);
    void nextTick(() => stopPreselect());
  },
  { immediate: true }
);

// Local editable draft cloned from store so Save button tracks dirty state accurately
const localSettings = ref<AutoReplySettingsDoc>({
  defaultRule: { ...createDefaultAutoReplyRule(), useDefault: false },
  byAccount: {},
  updatedAt: 0,
});
const savedSnapshot = ref('');
const saving = ref(false);

// Live activity stats fetched directly from Worker (0 Firestore reads)
const loadingStats = ref(false);
const stats = ref<{
  trackedPeers: number;
  pendingCount: number;
  totalGreetingsSent: number;
  totalTimedSent: number;
  totalMenuSent: number;
  recentActivity: AutoReplyActivityItem[];
}>({
  trackedPeers: 0,
  pendingCount: 0,
  totalGreetingsSent: 0,
  totalTimedSent: 0,
  totalMenuSent: 0,
  recentActivity: [],
});
// Chỉ báo khi worker đã trả lời mà không nhắc tới menu (bản cũ), không báo khi worker đang tắt
const workerLacksMenu = ref(false);
const workerLacksAsk = ref(false);
const workerLacksFollow = ref(false);

const WEEKDAYS = [
  { value: 1, label: 'T2' },
  { value: 2, label: 'T3' },
  { value: 3, label: 'T4' },
  { value: 4, label: 'T5' },
  { value: 5, label: 'T6' },
  { value: 6, label: 'T7' },
  { value: 0, label: 'CN' },
];

const RETURNING_DAY_PRESETS = [3, 7, 14, 30];

const TIMED_PRESETS = [
  { label: 'Đêm (22:00–07:00)', start: '22:00', end: '07:00' },
  { label: 'Nghỉ trưa (11:30–13:30)', start: '11:30', end: '13:30' },
  { label: 'Hành chính (08:00–17:30)', start: '08:00', end: '17:30' },
  { label: 'Cả ngày (00:00–23:59)', start: '00:00', end: '23:59' },
];

function cloneSettings(src: AutoReplySettingsDoc): AutoReplySettingsDoc {
  const byAccount: Record<string, AutoReplyRuleConfig> = {};
  for (const [accId, rule] of Object.entries(src.byAccount || {})) {
    byAccount[accId] = {
      ...createDefaultAutoReplyRule(),
      ...rule,
      greetingAttachments: (rule.greetingAttachments || []).map((a) => ({ ...a })),
      timedAttachments: (rule.timedAttachments || []).map((a) => ({ ...a })),
      timedDaysOfWeek: [...(rule.timedDaysOfWeek || [0, 1, 2, 3, 4, 5, 6])],
      excludedTargets: [...(rule.excludedTargets || [])],
      menuAttachments: (rule.menuAttachments || []).map((a) => ({ ...a })),
      menuOptions: cloneMenuOptions(rule.menuOptions),
      askSets: cloneAskSets(rule.askSets),
      followSteps: cloneFollowSteps(rule.followSteps ?? createDefaultAutoReplyRule().followSteps),
      askReplies: { ...DEFAULT_ASK_REPLIES, ...rule.askReplies },
    };
  }
  const d = src.defaultRule || createDefaultAutoReplyRule();
  return {
    defaultRule: {
      ...createDefaultAutoReplyRule(),
      ...d,
      useDefault: false,
      greetingAttachments: (d.greetingAttachments || []).map((a) => ({ ...a })),
      timedAttachments: (d.timedAttachments || []).map((a) => ({ ...a })),
      timedDaysOfWeek: [...(d.timedDaysOfWeek || [0, 1, 2, 3, 4, 5, 6])],
      excludedTargets: [...(d.excludedTargets || [])],
      menuAttachments: (d.menuAttachments || []).map((a) => ({ ...a })),
      menuOptions: cloneMenuOptions(d.menuOptions),
      askReplies: { ...DEFAULT_ASK_REPLIES, ...d.askReplies },
      askSets: cloneAskSets(d.askSets),
      followSteps: cloneFollowSteps(d.followSteps ?? createDefaultAutoReplyRule().followSteps),
    },
    byAccount,
    updatedAt: src.updatedAt || 0,
  };
}

function serializeForDirty(s: AutoReplySettingsDoc): string {
  return JSON.stringify({ defaultRule: s.defaultRule, byAccount: s.byAccount });
}

function hydrateFromStore() {
  const cloned = cloneSettings(props.settings);
  localSettings.value = cloned;
  savedSnapshot.value = serializeForDirty(cloned);
}

const isDirty = computed(
  () => serializeForDirty(localSettings.value) !== savedSnapshot.value
);

watch(
  () => props.settings.updatedAt,
  () => {
    // Only overwrite local edits if user hasn't made unsaved changes
    if (!isDirty.value) {
      hydrateFromStore();
    }
  }
);

function isAccountEnabled(accountId: string): boolean {
  const r = localSettings.value.byAccount[accountId];
  // Facebook, Zalo phải bật tay từng cái, Mẫu chung không tự bật cho ai
  if (!r) return !isPlain.value && Boolean(localSettings.value.defaultRule.enabled);
  return Boolean(r.enabled);
}

const accountStatusMap = computed<Record<string, { label: string; active: boolean }>>(() => {
  const map: Record<string, { label: string; active: boolean }> = {};
  for (const acc of props.accounts) {
    const enabled = isAccountEnabled(acc.id);
    const r = localSettings.value.byAccount[acc.id];
    const custom = Boolean(r && r.useDefault === false);
    map[acc.id] = {
      active: enabled,
      label: enabled ? (custom ? 'Bật · Riêng' : 'Đang bật') : 'Tắt',
    };
  }
  return map;
});

function ensureAccountRule(accountId: string): AutoReplyRuleConfig {
  if (!localSettings.value.byAccount[accountId]) {
    localSettings.value.byAccount[accountId] = {
      ...createDefaultAutoReplyRule(),
      ...localSettings.value.defaultRule,
      enabled: isAccountEnabled(accountId),
      useDefault: true,
      greetingAttachments: localSettings.value.defaultRule.greetingAttachments.map((a) => ({ ...a })),
      timedAttachments: localSettings.value.defaultRule.timedAttachments.map((a) => ({ ...a })),
      timedDaysOfWeek: [...localSettings.value.defaultRule.timedDaysOfWeek],
      excludedTargets: [...localSettings.value.defaultRule.excludedTargets],
      menuAttachments: localSettings.value.defaultRule.menuAttachments.map((a) => ({ ...a })),
      menuOptions: cloneMenuOptions(localSettings.value.defaultRule.menuOptions),
      askReplies: { ...localSettings.value.defaultRule.askReplies },
      askSets: cloneAskSets(localSettings.value.defaultRule.askSets),
      followSteps: cloneFollowSteps(localSettings.value.defaultRule.followSteps),
    };
  }
  return localSettings.value.byAccount[accountId];
}

const activeAccountMeta = computed(() =>
  selectedScope.value === 'default'
    ? null
    : props.accounts.find((a) => a.id === selectedScope.value) || null
);
const channel = computed<AutoReplyChannel>(() => activeAccountMeta.value?.channel || props.platform);
const who = computed(() => whoOf(channel.value));
const groups = computed(() => {
  const titles = [...new Set(props.accounts.map((a) => a.group || ''))];
  return titles.map((title) => ({
    title,
    items: props.accounts.filter((a) => (a.group || '') === title),
  }));
});
/** Những tài khoản được bật một lượt từ Mẫu chung. Nick Facebook, Zalo thì phải bật từng nick */
const bulkAccounts = computed(() =>
  props.accounts.filter((a) => !isNickChannel(a.channel))
);

// Chỉ bấm xem một nick thì không tạo cấu hình riêng cho nick đó; các hàm sửa bên dưới mới tạo
const activeRule = computed<AutoReplyRuleConfig>(() => {
  const { defaultRule, byAccount } = localSettings.value;
  if (selectedScope.value === 'default') return defaultRule;
  return (
    byAccount[selectedScope.value] || {
      ...defaultRule,
      enabled: isAccountEnabled(selectedScope.value),
      useDefault: true,
    }
  );
});

const enabledCount = computed(
  () => props.accounts.filter((a) => isAccountEnabled(a.id)).length
);

async function toggleScopeEnabled(scope: string) {
  const turningOn = scope !== 'default' && !isAccountEnabled(scope);
  if (turningOn && props.confirmEnable && !(await props.confirmEnable(scope))) return;
  const rule = scope === 'default' ? localSettings.value.defaultRule : ensureAccountRule(scope);
  rule.enabled = !rule.enabled;
}

function setUseDefault(useDefault: boolean) {
  if (selectedScope.value === 'default') return;
  ensureAccountRule(selectedScope.value).useDefault = useDefault;
}

const isUsingSharedTemplate = computed(
  () => selectedScope.value !== 'default' && activeRule.value.useDefault !== false
);

const isOvernightWindow = computed(() => {
  const s = activeRule.value.timedStartTime || '22:00';
  const e = activeRule.value.timedEndTime || '07:00';
  return s > e;
});

const excludedTargetsInput = computed({
  get: () => (activeRule.value.excludedTargets || []).join(', '),
  set: (val: string) => {
    activeRule.value.excludedTargets = val
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  },
});

function toggleSkipBotsAndOwn() {
  const next = !(activeRule.value.skipBots && activeRule.value.skipOwnAccounts);
  activeRule.value.skipBots = next;
  activeRule.value.skipOwnAccounts = next;
}

function toggleWeekday(day: number) {
  const list = activeRule.value.timedDaysOfWeek || [];
  if (list.includes(day)) {
    if (list.length <= 1) return; // Always keep at least 1 day active
    activeRule.value.timedDaysOfWeek = list.filter((d) => d !== day);
  } else {
    activeRule.value.timedDaysOfWeek = [...list, day];
  }
}

function copyDefaultIntoActiveAccount() {
  if (selectedScope.value === 'default') return;
  const d = localSettings.value.defaultRule;
  const currentEnabled = activeRule.value.enabled;
  localSettings.value.byAccount[selectedScope.value] = {
    ...createDefaultAutoReplyRule(),
    ...d,
    enabled: currentEnabled,
    useDefault: false,
    greetingAttachments: d.greetingAttachments.map((a) => ({ ...a })),
    timedAttachments: d.timedAttachments.map((a) => ({ ...a })),
    timedDaysOfWeek: [...d.timedDaysOfWeek],
    excludedTargets: [...d.excludedTargets],
    menuAttachments: d.menuAttachments.map((a) => ({ ...a })),
    menuOptions: cloneMenuOptions(d.menuOptions),
    askReplies: { ...d.askReplies },
    askSets: cloneAskSets(d.askSets),
    followSteps: cloneFollowSteps(d.followSteps),
  };
  toast.info(`Đã sao chép nội dung từ Mẫu chung — bạn có thể sửa riêng cho ${who.value} này rồi bấm Lưu.`);
}

async function applyDefaultToAllAccounts() {
  const count = bulkAccounts.value.length;
  const ok = await confirmModal.ask(
    isFacebook.value
      ? {
          title: `Bật Mẫu chung cho cả ${count} Trang`,
          message: `Bật tự động trả lời cho ${count} Trang và dùng chung nội dung mẫu này?`,
          detail: 'Trang nào đang có nội dung riêng cũng chuyển sang Mẫu chung. Nick cá nhân không đổi.',
          confirmText: 'Bật tất cả Trang',
          variant: 'primary',
        }
      : {
          title: `Áp dụng Mẫu chung cho cả ${count} nick`,
          message: 'Đặt toàn bộ các nick Telegram sử dụng chung mẫu cấu hình này?',
          detail: 'Mọi nick sẽ bật cùng trạng thái với Mẫu chung (bạn vẫn có thể tắt hoặc tuỳ chỉnh riêng từng nick bất cứ lúc nào).',
          confirmText: 'Áp dụng tất cả',
          variant: 'primary',
        }
  );
  if (!ok) return;

  for (const acc of bulkAccounts.value) {
    const r = ensureAccountRule(acc.id);
    r.enabled = isFacebook.value || localSettings.value.defaultRule.enabled;
    r.useDefault = true;
  }
  await saveAll();
}

function appendVariable(target: 'greeting' | 'timed', token: string) {
  if (target === 'greeting') {
    activeRule.value.greetingHtml = `${activeRule.value.greetingHtml || ''}${
      activeRule.value.greetingHtml && !activeRule.value.greetingHtml.endsWith(' ') ? ' ' : ''
    }${token}`;
  } else {
    activeRule.value.timedHtml = `${activeRule.value.timedHtml || ''}${
      activeRule.value.timedHtml && !activeRule.value.timedHtml.endsWith(' ') ? ' ' : ''
    }${token}`;
  }
}

/** Menu bật mà còn mục dở dang thì đưa tới đúng chỗ cần sửa, không lưu */
function showMenuProblem(): boolean {
  const { defaultRule, byAccount } = localSettings.value;
  const rules: [string, string, AutoReplyRuleConfig][] = [['default', 'Mẫu chung', defaultRule]];
  for (const acc of props.accounts) {
    const r = byAccount[acc.id];
    if (r?.useDefault === false) rules.push([acc.id, acc.name, r]);
  }
  for (const [scope, name, rule] of rules) {
    const problem = findMenuProblem(rule) || findAskProblem(rule) || findFollowProblem(rule);
    if (!problem) continue;
    selectedScope.value = scope;
    toast.error(`Chưa lưu được. ${name}: ${problem} Sửa chỗ đó hoặc tắt phần đó rồi lưu lại.`);
    return true;
  }
  return false;
}

async function saveAll() {
  if (showMenuProblem()) return;
  saving.value = true;
  try {
    // Clamp delay bounds cleanly before persisting
    const fixDelay = (r: AutoReplyRuleConfig) => {
      r.delayMinSec = Math.max(0, Math.min(120, Number(r.delayMinSec) || 0));
      r.delayMaxSec = Math.max(r.delayMinSec, Math.min(180, Number(r.delayMaxSec) || r.delayMinSec));
      r.returningDays = Math.max(1, Math.min(365, Number(r.returningDays) || 14));
      r.timedCooldownHours = Math.max(0.5, Math.min(168, Number(r.timedCooldownHours) || 6));
      r.waitAlertMinutes = Math.max(1, Math.min(1440, Math.round(Number(r.waitAlertMinutes)) || 10));
      r.followDailyMax = Math.max(1, Math.min(200, Math.round(Number(r.followDailyMax)) || 30));
      for (const k of ['check', 'yes', 'no'] as const) {
        r.askReplies[k] = r.askReplies[k].trim() || DEFAULT_ASK_REPLIES[k];
      }
    };
    fixDelay(localSettings.value.defaultRule);
    Object.values(localSettings.value.byAccount).forEach(fixDelay);

    await props.save(cloneSettings(localSettings.value));
    savedSnapshot.value = serializeForDirty(localSettings.value);
    toast.success('Đã lưu & kích hoạt cấu hình Tự động trả lời trên Worker!');
    void fetchWorkerStats();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

async function fetchWorkerStats() {
  loadingStats.value = true;
  try {
    const res = await props.loadStatus();

    if (res.settings && !isDirty.value && props.settings.updatedAt === 0) {
      localSettings.value = cloneSettings(res.settings);
      savedSnapshot.value = serializeForDirty(localSettings.value);
    }
    workerLacksMenu.value = !res.menuSupported;
    workerLacksAsk.value = !res.askSupported;
    workerLacksFollow.value = !res.followSupported;
    stats.value = {
      trackedPeers: res.trackedPeers || 0,
      pendingCount: res.pendingCount || 0,
      totalGreetingsSent: res.totalGreetingsSent || 0,
      totalTimedSent: res.totalTimedSent || 0,
      totalMenuSent: res.totalMenuSent || 0,
      recentActivity: Array.isArray(res.recentActivity) ? res.recentActivity : [],
    };
  } catch {
    // Worker may be offline temporarily
  } finally {
    loadingStats.value = false;
  }
}

function formatKindLabel(kind: AutoReplyActivityItem['kind']): string {
  if (kind === 'greeting_new') return 'Chào khách mới';
  if (kind === 'greeting_returning') return 'Chào khách quay lại';
  if (kind === 'menu') return 'Menu';
  if (kind === 'menu_human') return 'Cần gặp người thật';
  if (kind === 'wait_alert') return 'Nhắc khách chờ';
  if (kind === 'ask') return 'Khách hỏi';
  if (kind === 'follow') return 'Hỏi lại khách im lặng';
  return 'Tin khung giờ chỉ định';
}

function warnBeforeUnload(ev: BeforeUnloadEvent) {
  if (isDirty.value) ev.preventDefault();
}

onMounted(() => {
  hydrateFromStore();
  void fetchWorkerStats();
  window.addEventListener('beforeunload', warnBeforeUnload);
});

onBeforeUnmount(() => window.removeEventListener('beforeunload', warnBeforeUnload));

onBeforeRouteLeave(async () => {
  if (!isDirty.value) return true;
  return confirmModal.ask({
    title: 'Chưa lưu thay đổi',
    message: 'Cấu hình Tự động trả lời vừa sửa chưa được lưu. Rời trang và bỏ các thay đổi này?',
    confirmText: 'Bỏ thay đổi',
    cancelText: 'Ở lại',
    variant: 'warning',
  });
});
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden bg-slate-950 text-xs text-slate-100 lg:text-[13px]">
    <!-- Header: Save is always reachable here -->
    <header class="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-900/90 px-4 py-3 sm:px-6">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <MessageSquareHeart class="h-5 w-5 shrink-0 text-emerald-400" />
          <h1 class="truncate text-base font-bold text-white">Tự động trả lời</h1>
          <span
            class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1"
            :class="
              enabledCount > 0
                ? 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/40'
                : 'bg-slate-800 text-slate-400 ring-slate-700'
            "
          >
            {{ enabledCount }}/{{ accounts.length }}<span class="hidden sm:inline">{{ isFacebook ? ' đang bật' : ' nick bật' }}</span>
          </span>
        </div>
        <p class="mt-0.5 hidden truncate text-slate-400 sm:block">
          Chào khách, gửi menu cho khách chọn và trả lời theo khung giờ. Chỉ áp dụng cho tin nhắn riêng.
        </p>
      </div>

      <button
        type="button"
        :disabled="saving || !isDirty"
        class="flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 font-semibold transition"
        :class="
          isDirty
            ? 'bg-sky-500 text-white shadow shadow-sky-500/20 hover:bg-sky-400'
            : 'cursor-default border border-slate-800 bg-slate-800/70 text-slate-400'
        "
        @click="saveAll"
      >
        <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
        <Check v-else-if="!isDirty" class="h-3.5 w-3.5 text-emerald-400" />
        <Save v-else class="h-3.5 w-3.5" />
        <span>{{ isDirty ? 'Lưu thay đổi' : 'Đã lưu' }}</span>
      </button>
    </header>

    <div class="flex min-h-0 flex-1">
      <!-- Desktop: every nick with its own on/off switch -->
      <aside class="hidden w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70 lg:flex">
        <div class="flex-1 overflow-y-auto">
          <div
            class="flex items-center gap-2 border-b border-slate-800 pr-3 transition"
            :class="selectedScope === 'default' ? 'bg-sky-500/12' : 'hover:bg-slate-800/45'"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2.5 py-3 pl-3.5 text-left"
              @click="selectedScope = 'default'"
            >
              <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
                <Layers class="h-4 w-4" />
              </span>
              <span class="min-w-0">
                <span class="block truncate font-bold text-white">Mẫu chung</span>
                <span class="block truncate text-[11px] text-slate-400">Nội dung dùng cho nhiều {{ isFacebook ? 'Trang, nick' : 'nick' }}</span>
              </span>
            </button>
            <button
              v-if="!isPlain"
              type="button"
              role="switch"
              :aria-checked="localSettings.defaultRule.enabled"
              aria-label="Bật tự động trả lời cho Mẫu chung"
              class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
              :class="localSettings.defaultRule.enabled ? 'bg-emerald-500' : 'bg-slate-700'"
              @click="toggleScopeEnabled('default')"
            >
              <span
                class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                :class="localSettings.defaultRule.enabled ? 'translate-x-5.5' : 'translate-x-1'"
              />
            </button>
          </div>

          <template v-for="g in groups" :key="g.title">
          <p v-if="g.title" class="px-3.5 pt-3 pb-1 text-[11px] font-semibold text-slate-400">{{ g.title }}</p>
          <div
            v-for="acc in g.items"
            :key="acc.id"
            class="flex items-center gap-2 border-b border-slate-800/60 pr-3 transition"
            :class="selectedScope === acc.id ? 'bg-sky-500/12' : 'hover:bg-slate-800/45'"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-3.5 text-left"
              @click="selectedScope = acc.id"
            >
              <slot name="avatar" :account="acc" />
              <span class="min-w-0">
                <span class="block truncate font-semibold text-white">{{ acc.name }}</span>
                <span
                  class="block truncate text-[11px]"
                  :class="localSettings.byAccount[acc.id]?.useDefault === false ? 'text-amber-300' : 'text-slate-400'"
                >
                  {{ localSettings.byAccount[acc.id]?.useDefault === false ? 'Nội dung riêng' : 'Theo Mẫu chung' }}
                </span>
              </span>
            </button>
            <button
              type="button"
              role="switch"
              :aria-checked="isAccountEnabled(acc.id)"
              :aria-label="`Bật tự động trả lời cho ${acc.name}`"
              class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
              :class="isAccountEnabled(acc.id) ? 'bg-emerald-500' : 'bg-slate-700'"
              @click="toggleScopeEnabled(acc.id)"
            >
              <span
                class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                :class="isAccountEnabled(acc.id) ? 'translate-x-5.5' : 'translate-x-1'"
              />
            </button>
          </div>
          </template>
        </div>
      </aside>

      <div class="min-w-0 flex-1 overflow-y-auto bg-[#0b121c] p-3.5 lg:p-5">
        <!-- PC: dùng gần hết bề ngang, ô soạn thảo cao hơn -->
        <div
          class="mx-auto max-w-[1600px] space-y-4 lg:[&_[contenteditable]]:max-h-[60vh] lg:[&_[contenteditable]]:min-h-[180px]"
        >
          <!-- 1. Selected scope (Shared Default + Individual Accounts) -->
          <div class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
            <!-- Mobile: account picker (desktop uses the list on the left) -->
            <div class="lg:hidden">
              <label class="mb-1 block text-[11px] font-medium text-slate-400">
                Chọn tài khoản đang cấu hình
              </label>
              <slot
                name="picker"
                :scope="selectedScope"
                :select="(next: string) => (selectedScope = next)"
                :status="accountStatusMap"
                :template="localSettings.defaultRule"
              />
            </div>

            <!-- Master Enable Switch + Inherit/Custom Mode for Selected Scope -->
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/65 px-3.5 py-3">
              <div class="flex min-w-0 items-center gap-2.5">
                <slot v-if="activeAccountMeta" name="avatar" :account="activeAccountMeta" />
                <div
                  v-else
                  class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30"
                >
                  <Layers class="h-4 w-4" />
                </div>
                <div class="min-w-0">
                  <p class="truncate font-bold text-white">
                    {{
                      activeAccountMeta
                        ? `Tự động trả lời cho ${activeAccountMeta.name}`
                        : isPlain
                          ? 'Mẫu chung'
                          : 'Kích hoạt Mẫu chung (Mặc định)'
                    }}
                  </p>
                  <p class="text-[11px] text-slate-400">
                    {{
                      isPlain && selectedScope === 'default'
                        ? `${isFacebook ? 'Trang, nick' : 'Nick'} nào chọn theo Mẫu chung thì dùng nội dung này. Muốn chạy thì bật riêng từng cái.`
                        : activeRule.enabled
                        ? 'Đang BẬT — Worker sẽ tự trả lời tin nhắn riêng (DM) theo quy tắc bên dưới.'
                        : 'Đang TẮT — không gửi tin tự động.'
                    }}
                  </p>
                </div>
              </div>

              <div class="flex shrink-0 items-center gap-2.5">
                <button
                  v-if="selectedScope === 'default' && bulkAccounts.length > 0"
                  type="button"
                  class="rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-slate-800"
                  @click="applyDefaultToAllAccounts"
                >
                  {{ isFacebook ? `Bật cho cả ${bulkAccounts.length} Trang` : `Áp dụng cho cả ${bulkAccounts.length} nick` }}
                </button>

                <button
                  v-if="!isPlain || selectedScope !== 'default'"
                  type="button"
                  role="switch"
                  :aria-label="`Bật tự động trả lời cho ${activeAccountMeta?.name || 'Mẫu chung'}`"
                  :aria-checked="activeRule.enabled"
                  class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                  :class="activeRule.enabled ? 'bg-emerald-500' : 'bg-slate-700'"
                  @click="toggleScopeEnabled(selectedScope)"
                >
                  <span
                    class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                    :class="activeRule.enabled ? 'translate-x-5.5' : 'translate-x-1'"
                  />
                </button>
              </div>
            </div>

            <!-- Per-Account Inherit vs Custom Toggle -->
            <div
              v-if="selectedScope !== 'default'"
              class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-950/40 px-3.5 py-2.5"
            >
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
                  :class="
                    isUsingSharedTemplate
                      ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  "
                  @click="setUseDefault(true)"
                >
                  Dùng chung Mẫu mặc định
                </button>
                <button
                  type="button"
                  class="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
                  :class="
                    !isUsingSharedTemplate
                      ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  "
                  @click="setUseDefault(false)"
                >
                  Tuỳ chỉnh riêng cho {{ who }} này
                </button>
              </div>

              <button
                v-if="!isUsingSharedTemplate"
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                @click="copyDefaultIntoActiveAccount"
              >
                <Copy class="h-3 w-3 text-sky-400" />
                <span>Sao chép từ Mẫu chung</span>
              </button>
            </div>
          </div>

          <slot name="notice" :scope="selectedScope" :enabled="activeRule.enabled" />

          <!-- Inherit Notice when Account uses Default Template -->
          <div
            v-if="isUsingSharedTemplate"
            class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-4 text-sky-100"
          >
            <div>
              <p class="font-bold text-white">
                {{ activeAccountMeta?.name }} đang kế thừa toàn bộ nội dung & khung giờ từ Mẫu chung
              </p>
              <p class="mt-0.5 text-[11px] text-sky-200/80">
                Chuyển sang <b>Mẫu chung</b> để sửa cho tất cả, hoặc bấm <b>Tuỳ chỉnh riêng</b> để cài lời chào/menu khác cho riêng {{ who }} này.
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <button
                type="button"
                class="rounded-xl border border-sky-400/40 bg-sky-500/20 px-3 py-1.5 font-semibold text-sky-200 transition hover:bg-sky-500/30"
                @click="selectedScope = 'default'"
              >
                Mở Mẫu chung
              </button>
              <button
                type="button"
                class="rounded-xl bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 transition hover:bg-amber-400"
                @click="copyDefaultIntoActiveAccount"
              >
                Tuỳ chỉnh riêng
              </button>
            </div>
          </div>

          <!-- Full Rule Configuration (visible for 'default' or custom per-account config) -->
          <template v-else>
            <!-- 2. CARD 1: Greeting Message (New & Returning DM users) -->
            <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 lg:p-5">
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
                    <MessageSquareHeart class="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <h3 class="text-sm font-bold text-white">1. Tin nhắn chào mừng (Khách mới & Khách quay lại)</h3>
                    <p class="text-[11px] text-slate-400">
                      {{ isPlain ? 'Gửi khi khách nhắn lần đầu hoặc lâu ngày quay lại, kèm ảnh được.' : 'Giống Greeting Message của Telegram Business — miễn phí cho cả nick thường & gửi kèm ảnh/album menu.' }}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="activeRule.greetingEnabled"
                  class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                  :class="activeRule.greetingEnabled ? 'bg-sky-500' : 'bg-slate-700'"
                  @click="activeRule.greetingEnabled = !activeRule.greetingEnabled"
                >
                  <span
                    class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                    :class="activeRule.greetingEnabled ? 'translate-x-5.5' : 'translate-x-1'"
                  />
                </button>
              </div>

              <div v-if="activeRule.greetingEnabled" class="space-y-3.5 border-t border-slate-800 pt-3.5">
                <!-- Trigger Conditions -->
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                    <div>
                      <p class="font-semibold text-slate-100">Khách mới nhắn lần đầu</p>
                      <p class="text-[10.5px] text-slate-400">Chưa từng có lịch sử chat với {{ who }} này</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      :aria-checked="activeRule.greetingForNew"
                      class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                      :class="activeRule.greetingForNew ? 'bg-sky-500' : 'bg-slate-700'"
                      @click="activeRule.greetingForNew = !activeRule.greetingForNew"
                    >
                      <span
                        class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                        :class="activeRule.greetingForNew ? 'translate-x-5' : 'translate-x-1'"
                      />
                    </button>
                  </div>

                  <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                    <div>
                      <p class="font-semibold text-slate-100">Khách cũ lâu ngày quay lại</p>
                      <p class="text-[10.5px] text-slate-400">Không nhắn tin qua lại quá số ngày bên dưới</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      :aria-checked="activeRule.greetingForReturning"
                      class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                      :class="activeRule.greetingForReturning ? 'bg-sky-500' : 'bg-slate-700'"
                      @click="activeRule.greetingForReturning = !activeRule.greetingForReturning"
                    >
                      <span
                        class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                        :class="activeRule.greetingForReturning ? 'translate-x-5' : 'translate-x-1'"
                      />
                    </button>
                  </div>
                </div>

                <!-- Returning Inactivity Days Picker -->
                <div
                  v-if="activeRule.greetingForReturning"
                  class="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5"
                >
                  <span class="font-medium text-slate-300">Mốc khách cũ không nhắn tin lại:</span>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <button
                      v-for="days in RETURNING_DAY_PRESETS"
                      :key="days"
                      type="button"
                      class="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                      :class="
                        activeRule.returningDays === days
                          ? 'border-sky-500/60 bg-sky-500/20 text-sky-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                      "
                      @click="activeRule.returningDays = days"
                    >
                      {{ days }} ngày
                    </button>
                    <div class="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5">
                      <input
                        v-model.number="activeRule.returningDays"
                        type="number"
                        min="1"
                        max="365"
                        class="w-12 bg-transparent text-center font-mono text-xs font-bold text-white outline-none"
                      />
                      <span class="text-[11px] text-slate-400">ngày</span>
                    </div>
                  </div>
                </div>

                <!-- Variable Quick Chips + Rich WYSIWYG Greeting Editor -->
                <div class="space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-semibold text-slate-200">Nội dung tin nhắn chào mừng & ảnh đính kèm:</span>
                    <div class="flex items-center gap-1.5 text-[11px]">
                      <span class="text-slate-500">Chèn biến:</span>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-sky-300 transition hover:border-sky-500/50 hover:bg-sky-500/10"
                        title="Tự động thay bằng tên của khách"
                        @click="appendVariable('greeting', '{name}')"
                      >
                        <Sparkles class="h-3 w-3" />
                        {name}
                      </button>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-sky-300 transition hover:border-sky-500/50 hover:bg-sky-500/10"
                        :title="`Tự động thay bằng tên ${who} của bạn`"
                        @click="appendVariable('greeting', '{nick}')"
                      >
                        {nick}
                      </button>
                    </div>
                  </div>

                  <TelegramEditor
                    v-model="activeRule.greetingHtml"
                    v-model:attachments="activeRule.greetingAttachments"
                    :compact="true"
                    placeholder="VD: Chào {name} 👋 Cảm ơn bạn đã nhắn cho {nick}! Mình gửi bạn menu & bảng giá mới nhất nhé..."
                  />
                </div>
              </div>
            </div>

            <AutoReplyMenuCard :rule="activeRule" :channel="channel" :worker-outdated="workerLacksMenu" />
            <AutoReplyAskCard :rule="activeRule" :channel="channel" :worker-outdated="workerLacksAsk" />
            <AutoReplyHandoffCard
              v-if="activeRule.menuEnabled || activeRule.askEnabled"
              :rule="activeRule"
              :channel="channel"
            />
            <AutoReplyFollowCard :key="selectedScope" :rule="activeRule" :channel="channel" :worker-outdated="workerLacksFollow" />

            <!-- 3. CARD 2: Scheduled Time-Window Auto-Reply (Custom Hours & Weekdays) -->
            <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 lg:p-5">
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
                    <Clock class="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <h3 class="text-sm font-bold text-white">6. Tin nhắn tự động theo khung giờ chỉ định</h3>
                    <p class="text-[11px] text-slate-400">
                      Tự động trả lời khi khách nhắn trong đúng khung giờ bạn cài sẵn (VD: giờ nghỉ đêm, nghỉ trưa, cuối tuần...).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="activeRule.timedEnabled"
                  class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                  :class="activeRule.timedEnabled ? 'bg-indigo-500' : 'bg-slate-700'"
                  @click="activeRule.timedEnabled = !activeRule.timedEnabled"
                >
                  <span
                    class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                    :class="activeRule.timedEnabled ? 'translate-x-5.5' : 'translate-x-1'"
                  />
                </button>
              </div>

              <div v-if="activeRule.timedEnabled" class="space-y-3.5 border-t border-slate-800 pt-3.5">
                <!-- Quick Time Presets -->
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="mr-1 text-[11px] text-slate-400">Khung giờ nhanh:</span>
                  <button
                    v-for="p in TIMED_PRESETS"
                    :key="p.label"
                    type="button"
                    class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                    :class="
                      activeRule.timedStartTime === p.start && activeRule.timedEndTime === p.end
                        ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-white'
                    "
                    @click="activeRule.timedStartTime = p.start; activeRule.timedEndTime = p.end"
                  >
                    {{ p.label }}
                  </button>
                </div>

                <!-- Start Time / End Time / Cooldown -->
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <label class="mb-1 block text-[11px] text-slate-400">Bắt đầu từ giờ (VN)</label>
                    <TimeInput24
                      v-model="activeRule.timedStartTime"
                      class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs font-bold text-white focus-within:border-indigo-500"
                    />
                  </div>

                  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <label class="mb-1 block text-[11px] text-slate-400">Kết thúc lúc giờ (VN)</label>
                    <TimeInput24
                      v-model="activeRule.timedEndTime"
                      class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs font-bold text-white focus-within:border-indigo-500"
                    />
                  </div>

                  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <label class="mb-1 block text-[11px] text-slate-400">Chống lặp cho cùng 1 khách</label>
                    <select
                      v-model.number="activeRule.timedCooldownHours"
                      class="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-indigo-500"
                    >
                      <option :value="1">Mỗi 1 giờ chỉ rep 1 lần</option>
                      <option :value="3">Mỗi 3 giờ chỉ rep 1 lần</option>
                      <option :value="6">Mỗi 6 giờ chỉ rep 1 lần</option>
                      <option :value="12">Mỗi 12 giờ chỉ rep 1 lần</option>
                      <option :value="24">Mỗi 24 giờ chỉ rep 1 lần</option>
                    </select>
                  </div>
                </div>

                <!-- Window Span Indicator + Days of Week -->
                <div class="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-1 text-[11px] text-slate-400">Ngày áp dụng:</span>
                    <button
                      v-for="d in WEEKDAYS"
                      :key="d.value"
                      type="button"
                      class="h-7 w-8 rounded-lg border text-[11px] font-bold transition"
                      :class="
                        activeRule.timedDaysOfWeek.includes(d.value)
                          ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                          : 'border-slate-800 bg-slate-900 text-slate-500 hover:text-slate-300'
                      "
                      @click="toggleWeekday(d.value)"
                    >
                      {{ d.label }}
                    </button>
                  </div>

                  <span
                    class="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                    :class="
                      isOvernightWindow
                        ? 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30'
                        : 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
                    "
                  >
                    {{
                      isOvernightWindow
                        ? `Qua đêm: ${activeRule.timedStartTime} hôm trước → ${activeRule.timedEndTime} hôm sau`
                        : `Trong ngày: ${activeRule.timedStartTime} → ${activeRule.timedEndTime}`
                    }}
                  </span>
                </div>

                <!-- Priority Switch -->
                <div class="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                  <div>
                    <p class="font-semibold text-slate-100">Ưu tiên tin theo giờ (không gửi trùng tin chào)</p>
                    <p class="text-[10.5px] text-slate-400">
                      Nếu khách mới nhắn đúng vào khung giờ chỉ định này, chỉ gửi tin theo giờ thay vì bắn cả 2 tin liên tiếp.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="activeRule.timedPriorityOverGreeting"
                    class="relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="activeRule.timedPriorityOverGreeting ? 'bg-indigo-500' : 'bg-slate-700'"
                    @click="activeRule.timedPriorityOverGreeting = !activeRule.timedPriorityOverGreeting"
                  >
                    <span
                      class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                      :class="activeRule.timedPriorityOverGreeting ? 'translate-x-5' : 'translate-x-1'"
                    />
                  </button>
                </div>

                <!-- Timed Message Editor -->
                <div class="space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-semibold text-slate-200">Nội dung tin nhắn theo khung giờ chỉ định:</span>
                    <div class="flex items-center gap-1.5 text-[11px]">
                      <span class="text-slate-500">Chèn biến:</span>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-indigo-300 transition hover:border-indigo-500/50 hover:bg-indigo-500/10"
                        @click="appendVariable('timed', '{name}')"
                      >
                        <Sparkles class="h-3 w-3" />
                        {name}
                      </button>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-indigo-300 transition hover:border-indigo-500/50 hover:bg-indigo-500/10"
                        @click="appendVariable('timed', '{nick}')"
                      >
                        {nick}
                      </button>
                    </div>
                  </div>

                  <TelegramEditor
                    v-model="activeRule.timedHtml"
                    v-model:attachments="activeRule.timedAttachments"
                    :compact="true"
                    placeholder="VD: Chào {name}, hiện tại bên mình đang ngoài khung giờ trực. Bạn cứ để lại yêu cầu, sáng mai mở ca mình rep ngay nhé!"
                  />
                </div>
              </div>
            </div>

            <!-- 4. CARD 3: Natural Delay (3-6s) & Anti-Spam Safety -->
            <div class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
              <div class="flex items-center gap-2.5 border-b border-slate-800 px-4 py-3">
                <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                  <Shield class="h-4 w-4" />
                </div>
                <div>
                  <h3 class="text-sm font-bold text-white">7. Độ trễ tự nhiên & Bộ lọc chống Spam</h3>
                  <p class="text-[11px] text-slate-400">
                    {{ isPlain ? 'Chờ vài giây rồi mới gửi cho tự nhiên, và chọn người không tự trả lời.' : 'Mô phỏng tốc độ người thật đang gõ và chặn tuyệt đối lặp tin giữa các nick hoặc bot.' }}
                  </p>
                </div>
              </div>

              <!-- Delay Range Row -->
              <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/70 px-4 py-3">
                <div class="flex items-center gap-2">
                  <Timer class="h-4 w-4 text-sky-400" />
                  <div>
                    <p class="font-semibold text-slate-100">Độ trễ ngẫu nhiên trước khi gửi</p>
                    <p class="text-[11px] text-slate-400">
                      {{ isNickChannel(channel) ? `Nick cá nhân luôn chờ ít nhất ${channel === 'zalo' ? 3 : 5} giây, đặt thấp hơn cũng vậy` : 'Khuyến nghị 3 – 6 giây để tự nhiên như nhân viên thật' }}
                    </p>
                  </div>
                </div>
                <div class="flex items-center gap-2">
                  <input
                    v-model.number="activeRule.delayMinSec"
                    type="number"
                    min="0"
                    max="120"
                    class="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-center font-mono font-bold text-white outline-none focus:border-sky-500"
                  />
                  <span class="text-slate-500">đến</span>
                  <input
                    v-model.number="activeRule.delayMaxSec"
                    type="number"
                    min="0"
                    max="180"
                    class="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-center font-mono font-bold text-white outline-none focus:border-sky-500"
                  />
                  <span class="text-slate-400">giây</span>
                </div>
              </div>

              <!-- Safety Switches -->
              <div class="divide-y divide-slate-800/70">
                <div v-if="!isNickChannel(channel) || channel === 'zalo'" class="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <p class="font-medium text-slate-100">Giả lập trạng thái "Đang nhập..." (Typing)</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Hiện biểu tượng đang gõ phím phía khách trong vài giây trước khi tin chào được gửi ra.{{ channel === 'facebook' ? ' Chỉ có ở Trang.' : '' }}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="activeRule.simulateTyping"
                    class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="activeRule.simulateTyping ? 'bg-emerald-500' : 'bg-slate-700'"
                    @click="activeRule.simulateTyping = !activeRule.simulateTyping"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="activeRule.simulateTyping ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>

                <div class="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <p class="font-medium text-slate-100">Tự huỷ nếu bạn kịp tự tay rep trong lúc chờ</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Nếu trong lúc chờ bạn đã rep trên Web hoặc điện thoại, Worker tự huỷ tin chào để tránh gửi dư.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="activeRule.cancelIfManualReply"
                    class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="activeRule.cancelIfManualReply ? 'bg-emerald-500' : 'bg-slate-700'"
                    @click="activeRule.cancelIfManualReply = !activeRule.cancelIfManualReply"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="activeRule.cancelIfManualReply ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>

                <div v-if="!isNickChannel(channel)" class="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <p class="font-medium text-slate-100">Bỏ qua hội thoại trong mục {{ isFacebook ? 'Lưu trữ' : 'Archive' }}</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Không tự động trả lời các đoạn chat bạn đã {{ isFacebook ? 'lưu trữ' : 'cất vào Archive' }}.{{ channel === 'facebook' ? ' Chỉ có ở Trang.' : '' }}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="activeRule.skipArchived"
                    class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="activeRule.skipArchived ? 'bg-emerald-500' : 'bg-slate-700'"
                    @click="activeRule.skipArchived = !activeRule.skipArchived"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="activeRule.skipArchived ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>

                <div v-if="!isPlain" class="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <p class="font-medium text-slate-100">Tự bỏ qua Bot & các nick nội bộ trong hệ thống</p>
                    <p class="mt-0.5 text-[11px] text-slate-400">
                      Chặn tự rep vào Bot (@SpamBot, Telegram...) và tránh 11 nick của bạn tự rep qua lại vô tận.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    :aria-checked="activeRule.skipBots && activeRule.skipOwnAccounts"
                    class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
                    :class="activeRule.skipBots && activeRule.skipOwnAccounts ? 'bg-emerald-500' : 'bg-slate-700'"
                    @click="toggleSkipBotsAndOwn"
                  >
                    <span
                      class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
                      :class="activeRule.skipBots && activeRule.skipOwnAccounts ? 'translate-x-5.5' : 'translate-x-1'"
                    />
                  </button>
                </div>
              </div>

              <!-- Whitelist Exclusions -->
              <div class="border-t border-slate-800/80 bg-slate-950/40 px-4 py-3.5">
                <label class="mb-1 block font-semibold text-slate-200">
                  Danh sách ngoại lệ — không bao giờ tự rep (cách nhau bằng dấu phẩy)
                </label>
                <p class="mb-2 text-[11px] text-slate-400">
                  {{ isPlain ? `Nhập tên người thân, đối tác, đúng như tên hiện trong ${isFacebook ? 'Hộp thư' : 'Tin nhắn'}.` : 'Nhập @username hoặc User ID của sếp, người thân, đối tác thân thiết để tránh máy tự động chào.' }}
                </p>
                <input
                  v-model="excludedTargetsInput"
                  type="text"
                  :placeholder="isPlain ? 'VD: Nguyễn Văn A, Trần Thị B' : 'VD: @sep_abc, @nguoi_quen, 123456789'"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
            </div>

          </template>

          <!-- 5. CARD 4: Live Worker Auto-Reply Stats & Recent Log (0 Firestore reads) -->
          <div class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/80">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
              <div class="flex items-center gap-2">
                <History class="h-4 w-4 text-sky-400" />
                <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                  Hoạt động tự động trả lời gần đây
                </h3>
                <span class="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                  {{ stats.totalGreetingsSent }} chào · {{ stats.totalTimedSent }} theo giờ · {{ stats.totalMenuSent }} menu
                </span>
              </div>

              <button
                type="button"
                :disabled="loadingStats"
                class="flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
                @click="fetchWorkerStats"
              >
                <RefreshCw class="h-3 w-3 text-sky-400" :class="loadingStats ? 'animate-spin' : ''" />
                <span>Làm mới</span>
              </button>
            </div>

            <div
              v-if="stats.recentActivity.length === 0"
              class="px-5 py-8 text-center text-slate-500"
            >
              Chưa có lượt tự động trả lời nào trong phiên Worker hiện tại.
            </div>

            <div v-else class="divide-y divide-slate-800/70">
              <div
                v-for="item in stats.recentActivity.slice(0, 15)"
                :key="item.id"
                class="flex items-center justify-between gap-3 px-4 py-2.5"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <CheckCircle2
                    v-if="item.status === 'sent'"
                    class="h-4 w-4 shrink-0 text-emerald-400"
                  />
                  <Clock
                    v-else-if="item.status === 'cancelled_manual'"
                    class="h-4 w-4 shrink-0 text-amber-400"
                  />
                  <XCircle v-else class="h-4 w-4 shrink-0 text-rose-400" />

                  <div class="min-w-0">
                    <p class="truncate font-medium text-slate-100">
                      <span class="text-sky-300">[{{ item.accountNick }}]</span>
                      → {{ item.peerName }}
                      <span class="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {{ formatKindLabel(item.kind) }}{{ item.detail ? `: ${item.detail}` : '' }}
                      </span>
                    </p>
                    <p class="text-[10.5px] text-slate-400">
                      {{
                        item.status === 'sent'
                          ? 'Đã gửi thành công'
                          : item.status === 'cancelled_manual'
                            ? 'Đã tự huỷ vì bạn kịp rep tay'
                            : `Lỗi: ${item.error || 'Không xác định'}`
                      }}
                    </p>
                  </div>
                </div>
                <span class="shrink-0 text-[10.5px] text-slate-500">
                  {{ formatDateTimeVN(item.createdAt) }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

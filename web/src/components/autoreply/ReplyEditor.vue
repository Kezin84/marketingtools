<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute } from 'vue-router';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Layers,
  Loader2,
  RefreshCw,
  Save,
  SlidersHorizontal,
  XCircle,
} from 'lucide-vue-next';
import ReplyContent from '@/components/autoreply/ReplyContent.vue';
import ReplyForm from '@/components/autoreply/ReplyForm.vue';
import ReplyStage from '@/components/autoreply/ReplyStage.vue';
import ChatSidePanel from '@/components/common/ChatSidePanel.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import PageTabs from '@/components/layout/PageTabs.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import PageRail from '@/components/page/PageRail.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { createDefaultAutoReplyRule } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import type { AutoReplyActivityItem, AutoReplyRuleConfig, AutoReplySettingsDoc } from '@/types';
import {
  DEFAULT_ASK_REPLIES,
  cloneAskSets,
  cloneFollowSteps,
  channelName,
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
import type { PickRow } from '@/utils/nickPicker';
import {
  badDraft,
  canSwitch,
  firstDraft,
  menuSeen,
  PART_LOOK,
  partOn,
  partSub,
  readDraft,
  setPart,
  whyNotSent,
  writeDraft,
  type ReplyPart,
  type SendLabel,
} from '@/utils/replyParts';
import { textOnlyName, type SocialId } from '@/utils/socialApi';
import { formatDateTimeVN } from '@/utils/time';

/** Trang Trả lời theo mẫu của mọi nền tảng: cột nick có nút gạt, các phần, khung xem trước, cột nhập nội dung. */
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
/** Lưu ý riêng của từng tài khoản */
defineSlots<{ notice?(props: { scope: string }): unknown }>();
provide(
  'textOnly',
  computed(() => textOnlyName(props.platform))
);
provide(PLAIN_TEXT_EDITOR, props.platform !== 'telegram');

const isFacebook = computed(() => props.platform === 'facebook');
/** Ngoài Telegram: phải bật tay từng nick, chỉ gửi được chữ thường */
const isPlain = computed(() => props.platform !== 'telegram');
const confirmModal = useConfirmStore();
const layout = useLayoutStore();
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

const isDirty = computed(() => serializeForDirty(localSettings.value) !== savedSnapshot.value);

watch(
  () => props.settings.updatedAt,
  () => {
    // Only overwrite local edits if user hasn't made unsaved changes
    if (!isDirty.value) {
      hydrateFromStore();
    }
  }
);

type Rules = Pick<AutoReplySettingsDoc, 'defaultRule' | 'byAccount'>;
function enabledIn(doc: Rules, accountId: string): boolean {
  const r = doc.byAccount[accountId];
  // Facebook, Zalo phải bật tay từng cái, Mẫu chung không tự bật cho ai
  if (!r) return !isPlain.value && Boolean(doc.defaultRule.enabled);
  return Boolean(r.enabled);
}
const isAccountEnabled = (accountId: string): boolean => enabledIn(localSettings.value, accountId);

function ensureAccountRule(accountId: string): AutoReplyRuleConfig {
  if (!localSettings.value.byAccount[accountId]) {
    localSettings.value.byAccount[accountId] = {
      ...createDefaultAutoReplyRule(),
      ...localSettings.value.defaultRule,
      enabled: isAccountEnabled(accountId),
      useDefault: true,
      greetingAttachments: localSettings.value.defaultRule.greetingAttachments.map((a) => ({
        ...a,
      })),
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
const channel = computed<AutoReplyChannel>(
  () => activeAccountMeta.value?.channel || props.platform
);
const who = computed(() => whoOf(channel.value));
/** Những tài khoản được bật một lượt từ Mẫu chung. Nick Facebook, Zalo thì phải bật từng nick */
const bulkAccounts = computed(() => props.accounts.filter((a) => !isNickChannel(a.channel)));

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

const enabledCount = computed(() => props.accounts.filter((a) => isAccountEnabled(a.id)).length);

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
  toast.info(`Đã chép từ Mẫu chung, sửa riêng cho ${who.value} này rồi bấm Lưu.`);
}

async function applyDefaultToAllAccounts() {
  const count = bulkAccounts.value.length;
  const ok = await confirmModal.ask(
    isFacebook.value
      ? {
          title: `Bật Mẫu chung cho cả ${count} Trang`,
          message: `Bật tự động trả lời cho ${count} Trang và dùng chung nội dung mẫu này?`,
          detail:
            'Trang nào đang có nội dung riêng cũng chuyển sang Mẫu chung. Nick cá nhân không đổi.',
          confirmText: 'Bật tất cả Trang',
          variant: 'primary',
        }
      : {
          title: `Áp dụng Mẫu chung cho cả ${count} nick`,
          message: 'Đặt toàn bộ các nick Telegram sử dụng chung mẫu cấu hình này?',
          detail:
            'Mọi nick sẽ bật cùng trạng thái với Mẫu chung (bạn vẫn có thể tắt hoặc tuỳ chỉnh riêng từng nick bất cứ lúc nào).',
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

/** Menu bật mà còn mục dở dang thì đưa tới đúng chỗ cần sửa, không lưu */
function showMenuProblem(): boolean {
  const { defaultRule, byAccount } = localSettings.value;
  const rules: [string, string, AutoReplyRuleConfig][] = [['default', 'Mẫu chung', defaultRule]];
  for (const acc of props.accounts) {
    const r = byAccount[acc.id];
    if (r?.useDefault === false) rules.push([acc.id, acc.name, r]);
  }
  for (const [scope, name, rule] of rules) {
    const menuProblem = findMenuProblem(rule);
    const askProblem = findAskProblem(rule);
    const problem = menuProblem || askProblem || findFollowProblem(rule);
    if (!problem) continue;
    selectedScope.value = scope;
    part.value = menuProblem ? 'menu' : askProblem ? 'ask' : 'follow';
    pane.value = true;
    // Chọn sẵn đúng tin còn thiếu, chờ phần vừa mở xong đã
    void nextTick(() => {
      editKey.value = badDraft(rule, part.value) || editKey.value;
      editing.value = true;
    });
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
      r.delayMaxSec = Math.max(
        r.delayMinSec,
        Math.min(180, Number(r.delayMaxSec) || r.delayMinSec)
      );
      r.returningDays = Math.max(1, Math.min(365, Number(r.returningDays) || 14));
      r.timedCooldownHours = Math.max(0.5, Math.min(168, Number(r.timedCooldownHours) || 6));
      r.waitAlertMinutes = Math.max(
        1,
        Math.min(1440, Math.round(Number(r.waitAlertMinutes)) || 10)
      );
      r.followDailyMax = Math.max(1, Math.min(200, Math.round(Number(r.followDailyMax)) || 30));
      for (const k of ['check', 'yes', 'no'] as const) {
        r.askReplies[k] = r.askReplies[k].trim() || DEFAULT_ASK_REPLIES[k];
      }
    };
    fixDelay(localSettings.value.defaultRule);
    Object.values(localSettings.value.byAccount).forEach(fixDelay);

    await props.save(cloneSettings(localSettings.value));
    savedSnapshot.value = serializeForDirty(localSettings.value);
    toast.success('Đã lưu phần trả lời theo mẫu');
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
  return 'Tin ngoài giờ';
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
    message: 'Phần trả lời theo mẫu vừa sửa chưa được lưu. Rời trang và bỏ các thay đổi này?',
    confirmText: 'Bỏ thay đổi',
    cancelText: 'Ở lại',
    variant: 'warning',
  });
});

// ---- Phần đang mở ----
const PARTS: ReplyPart[] = [
  'new',
  'returning',
  'menu',
  'ask',
  'timed',
  'follow',
  'handoff',
  'safety',
  'log',
];
const part = ref<ReplyPart>('new');
const pane = ref(false);
const panel = ref(false);
const editKey = ref('greeting');
/** Đang mở cột nhập nội dung */
const editing = ref(false);

/** Nick theo Mẫu chung thì xem nội dung của Mẫu chung */
const viewRule = computed(() =>
  isUsingSharedTemplate.value ? localSettings.value.defaultRule : activeRule.value
);
const parts = computed(() =>
  PARTS.filter((p) => p !== 'handoff' || viewRule.value.menuEnabled || viewRule.value.askEnabled)
);
const chatLike = computed(() => canSwitch(part.value));
/** Phần này có bảng cài đặt riêng, tin chào cho khách mới thì không có gì để cài */
const hasPanel = computed(() => chatLike.value && part.value !== 'new');
const partIsOn = computed(() => canSwitch(part.value) && partOn(viewRule.value, part.value));
const outdated = computed(
  () =>
    (part.value === 'menu' && workerLacksMenu.value) ||
    (part.value === 'ask' && workerLacksAsk.value) ||
    (part.value === 'follow' && workerLacksFollow.value)
);
const draft = computed(() =>
  isUsingSharedTemplate.value ? null : readDraft(activeRule.value, editKey.value)
);
const draftHtml = computed({
  get: () => draft.value?.html || '',
  set: (html: string) => writeDraft(activeRule.value, editKey.value, { html }),
});
const draftFiles = computed({
  get: () => draft.value?.files || [],
  set: (files) => writeDraft(activeRule.value, editKey.value, { files }),
});
function edit(key: string): void {
  editKey.value = key;
  editing.value = true;
}

/** Bản đang lưu trên điện thoại, để biết tin nào sửa rồi mà chưa lưu */
const savedRules = computed<Rules | null>(() =>
  savedSnapshot.value ? (JSON.parse(savedSnapshot.value) as Rules) : null
);
/** Lý do khách không nhận được tin này, rỗng = được gửi */
function blockedIn(doc: Rules, key: string): string {
  const scope = selectedScope.value;
  const own = scope === 'default' ? undefined : doc.byAccount[scope];
  const rule = own?.useDefault === false ? own : doc.defaultRule;
  if (!canSwitch(part.value)) return '';
  const why = whyNotSent(rule, part.value, key, channel.value === 'page');
  if (why) return why;
  if (outdated.value) return 'Điện thoại chưa có phần này nên chưa gửi';
  if (scope === 'default') {
    const users = props.accounts.filter(
      (a) => enabledIn(doc, a.id) && doc.byAccount[a.id]?.useDefault !== false
    );
    if (!users.length) return `Chưa có ${who.value} nào bật và dùng Mẫu chung`;
    return users.some((a) => a.live !== false) ? '' : 'Đang mất kết nối nên chưa gửi';
  }
  if (!enabledIn(doc, scope)) return `Tự trả lời của ${who.value} này đang tắt`;
  return activeAccountMeta.value?.live === false ? 'Đang mất kết nối nên chưa gửi' : '';
}
/** Nội dung khách sẽ thấy ở tin này */
function contentIn(doc: Rules, key: string): string {
  const own = selectedScope.value === 'default' ? undefined : doc.byAccount[selectedScope.value];
  const rule = own?.useDefault === false ? own : doc.defaultRule;
  const d = readDraft(rule, key);
  return JSON.stringify([d?.html, d?.files, menuSeen(rule, key)]);
}
function sendState(key: string): SendLabel {
  const why = blockedIn(localSettings.value, key);
  if (why) return { text: why, tone: 'no' };
  const saved = savedRules.value;
  const same =
    !isDirty.value ||
    !saved ||
    (!blockedIn(saved, key) && contentIn(saved, key) === contentIn(localSettings.value, key));
  return same
    ? { text: 'Tin này sẽ được gửi', tone: 'yes' }
    : { text: 'Bấm Lưu thì tin này mới được gửi', tone: 'wait' };
}

watch([part, selectedScope, isUsingSharedTemplate], () => {
  editKey.value = firstDraft(viewRule.value, part.value);
  editing.value = false;
});
watch(parts, (list) => {
  if (!list.includes(part.value)) part.value = 'menu';
});
// Tin đang sửa vừa bị xoá trong bảng cài đặt thì chuyển sang tin đầu
watch(draft, (d) => {
  if (!d && !isUsingSharedTemplate.value) editKey.value = firstDraft(viewRule.value, part.value);
});

function open(p: ReplyPart): void {
  part.value = p;
  panel.value = false;
  editing.value = false;
  pane.value = true;
}
function flip(p: ReplyPart, on: boolean): void {
  if (canSwitch(p) && !isUsingSharedTemplate.value) setPart(activeRule.value, p, on);
}
function subOf(p: ReplyPart): { text: string; bad?: boolean } {
  if (p !== 'log') return partSub(viewRule.value, p);
  const { totalGreetingsSent: hi, totalTimedSent: late, totalMenuSent: menu } = stats.value;
  return { text: `${hi} tin chào, ${late} tin ngoài giờ, ${menu} menu` };
}

const rows = computed<PickRow[]>(() =>
  props.accounts.map((a) => {
    const own = localSettings.value.byAccount[a.id]?.useDefault === false;
    return {
      id: a.id,
      name: a.name,
      section: a.group,
      live: a.live !== false,
      off: a.live === false,
      sub:
        a.live === false
          ? 'Mất kết nối'
          : !isAccountEnabled(a.id)
            ? 'Đang tắt'
            : own
              ? 'Mẫu riêng'
              : 'Mẫu chung',
      count: 0,
      acc: a.acc,
      src: a.src,
    };
  })
);
const top = computed(() => ({
  id: 'default',
  name: 'Mẫu chung',
  short: 'Mẫu chung',
  sub: isFacebook.value ? 'Nhiều Trang, nick' : 'Nhiều nick',
  icon: Layers,
}));
const scopeName = computed(() => activeAccountMeta.value?.name || 'Mẫu chung');
/** Không có cột nick thì nút bật tắt của nick nằm ở đầu danh sách */
const showScopeSwitch = computed(
  () =>
    (!layout.isDesktop || layout.accountRailHidden || layout.accountRailCompact) &&
    (selectedScope.value !== 'default' || !isPlain.value)
);
const mode = computed({
  get: () => (isUsingSharedTemplate.value ? 'shared' : 'own'),
  set: (m: string) => setUseDefault(m === 'shared'),
});
</script>

<template>
  <PageColumns :open="pane">
    <template #rail>
      <PageRail
        v-model="selectedScope"
        :title="isFacebook ? 'Nick và Trang' : `Nick ${channelName(platform)}`"
        :add-to="
          platform === 'telegram' ? '/accounts' : isFacebook ? '/facebook/personal' : `/${platform}`
        "
        :rows="rows"
        :top="top"
        :sortable="platform === 'telegram'"
      >
        <template #end="{ id }">
          <SwitchToggle
            v-if="id !== 'default' || !isPlain"
            :model-value="
              id === 'default' ? localSettings.defaultRule.enabled : isAccountEnabled(id)
            "
            :label="`Tự trả lời: ${rows.find((r) => r.id === id)?.name || 'Mẫu chung'}`"
            @update:model-value="toggleScopeEnabled(id)"
          />
        </template>
      </PageRail>
    </template>

    <template #list>
      <ListPane
        title="Trả lời tự động"
        :sub="`${scopeName} · ${enabledCount}/${accounts.length} ${isFacebook ? 'đang bật' : 'nick đang bật'}`"
        rail
      >
        <template #lead>
          <TelegramAvatar
            v-if="activeAccountMeta?.acc"
            :account-id="activeAccountMeta.id"
            entity-id="me"
            :has-photo="activeAccountMeta.acc.hasPhoto"
            :name="activeAccountMeta.name"
            :fallback-color="activeAccountMeta.acc.color"
            size="rail"
          />
          <AccountPicture
            v-else-if="activeAccountMeta"
            :src="activeAccountMeta.src"
            :name="activeAccountMeta.name"
            size="rail"
          />
          <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
        </template>
        <template #top><PageTabs embedded class="px-3 pb-2.5" /></template>
        <template #filters>
          <div class="space-y-2.5 px-3 pb-2.5 text-[13px]">
            <div
              v-if="showScopeSwitch"
              class="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3.5 py-2.5"
            >
              <span class="min-w-0">
                <b class="block truncate text-sm text-white">Tự trả lời cho {{ scopeName }}</b>
                <span class="text-slate-400">{{
                  activeRule.enabled ? 'Đang bật' : 'Đang tắt'
                }}</span>
              </span>
              <SwitchToggle
                :model-value="activeRule.enabled"
                :label="`Tự trả lời cho ${scopeName}`"
                @update:model-value="toggleScopeEnabled(selectedScope)"
              />
            </div>
            <SegTabs
              v-if="selectedScope !== 'default'"
              v-model="mode"
              label="Nội dung của nick"
              :tabs="[
                { id: 'shared', label: 'Theo Mẫu chung' },
                { id: 'own', label: 'Mẫu riêng' },
              ]"
            />
            <button
              v-else-if="bulkAccounts.length"
              type="button"
              class="chip"
              @click="applyDefaultToAllAccounts"
            >
              {{
                isFacebook
                  ? `Bật cho cả ${bulkAccounts.length} Trang`
                  : `Áp dụng cho cả ${bulkAccounts.length} nick`
              }}
            </button>
            <slot name="notice" :scope="selectedScope" />
          </div>
        </template>

        <ListRow
          v-for="p in parts"
          :key="p"
          :title="PART_LOOK[p].title"
          :sub="subOf(p).text"
          :sub-tone="subOf(p).bad ? 'wait' : 'dim'"
          :icon="PART_LOOK[p].icon"
          tone="mute"
          :on="part === p"
          @click="open(p)"
        >
          <template v-if="canSwitch(p)" #end>
            <SwitchToggle
              :model-value="partOn(viewRule, p)"
              :label="PART_LOOK[p].title"
              :disabled="isUsingSharedTemplate"
              @update:model-value="flip(p, $event)"
            />
          </template>
        </ListRow>

        <template v-if="isDirty" #foot>
          <div class="flex items-center justify-between gap-3">
            <span class="text-[13px] text-[#ffc857]">Có thay đổi chưa lưu</span>
            <button type="button" class="pbtn is-main" :disabled="saving" @click="saveAll">
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
              <Save v-else class="h-4 w-4" /> Lưu
            </button>
          </div>
        </template>
      </ListPane>
    </template>

    <PageHead
      :title="PART_LOOK[part].title"
      :sub="
        part === 'log'
          ? 'Từ lúc điện thoại chạy tới giờ'
          : `${scopeName}${chatLike ? (partIsOn ? ' · đang bật' : ' · đang tắt') : ''}`
      "
      back
      @back="pane = false"
    >
      <template #lead>
        <span
          class="flex h-10 w-10 items-center justify-center rounded-full bg-(--chat-main) text-white"
          ><component :is="PART_LOOK[part].icon" class="h-5 w-5"
        /></span>
      </template>
      <button v-if="hasPanel" type="button" class="pbtn" @click="panel = true">
        <SlidersHorizontal class="h-4 w-4" /> <span class="max-sm:hidden">Cài đặt</span>
      </button>
      <button
        v-if="part === 'log'"
        type="button"
        class="pbtn"
        :disabled="loadingStats"
        @click="fetchWorkerStats"
      >
        <RefreshCw class="h-4 w-4" :class="loadingStats ? 'animate-spin' : ''" /> Xem mới
      </button>
      <button
        v-else
        type="button"
        class="pbtn"
        :class="isDirty ? 'is-main' : ''"
        :disabled="saving || !isDirty"
        @click="saveAll"
      >
        <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
        <Save v-else-if="isDirty" class="h-4 w-4" />
        <Check v-else class="h-4 w-4" />
        {{ isDirty ? 'Lưu' : 'Đã lưu' }}
      </button>
    </PageHead>

    <template v-if="chatLike">
      <div class="relative flex min-h-0 flex-1">
        <div class="flex min-w-0 flex-1 flex-col">
          <ReplyStage
            :picked="editing ? editKey : ''"
            :state-of="sendState"
            :rule="viewRule"
            :part="part"
            :nick="activeAccountMeta?.name || accounts[0]?.name || 'shop'"
            :channel="channel"
            :locked="isUsingSharedTemplate"
            @pick="edit"
          >
            <p
              v-if="outdated"
              class="mx-auto max-w-md rounded-xl bg-[#8a5d10]/40 px-3.5 py-2 text-center text-[13px] text-[#ffe2a6]"
            >
              Điện thoại chưa có phần này. Soạn và lưu trước được, cài gói cập nhật mới lên điện
              thoại xong mới chạy.
            </p>
            <div
              v-if="!partIsOn"
              class="mx-auto flex items-center gap-3 rounded-full bg-[#1c2935] py-1.5 pr-1.5 pl-4 text-[13px]"
            >
              Phần này đang tắt, khách chưa nhận tin
              <button
                v-if="!isUsingSharedTemplate"
                type="button"
                class="chip is-on"
                @click="flip(part, true)"
              >
                Bật lên
              </button>
            </div>
          </ReplyStage>
          <footer
            v-if="isUsingSharedTemplate"
            class="shrink-0 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4"
          >
            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <span class="text-[13px] text-slate-300">
                {{ scopeName }} đang theo Mẫu chung nên không sửa ở đây.
              </span>
              <span class="flex flex-wrap gap-2">
                <button type="button" class="pbtn" @click="selectedScope = 'default'">
                  Sửa Mẫu chung
                </button>
                <button type="button" class="pbtn is-main" @click="copyDefaultIntoActiveAccount">
                  Soạn riêng cho {{ who }} này
                </button>
              </span>
            </div>
          </footer>
        </div>
        <ChatSidePanel
          :open="editing && Boolean(draft)"
          label="Nhập nội dung tin"
          :conv-id="platform === 'telegram' ? '' : `${platform}:`"
          :dock-at="520"
          @close="editing = false"
        >
          <ReplyContent
            v-if="draft"
            v-model:html="draftHtml"
            v-model:files="draftFiles"
            :draft="draft"
            :scope="selectedScope"
            :state="sendState(draft.key)"
            :page="channel === 'page'"
            :dirty="isDirty"
            :saving="saving"
            @close="editing = false"
            @save="saveAll"
          />
        </ChatSidePanel>
      </div>
      <SidePanel
        v-if="panel"
        :title="PART_LOOK[part].title"
        :sub="`${scopeName}${isUsingSharedTemplate ? ' · đang theo Mẫu chung' : ''}`"
        :wide="part === 'menu' || part === 'ask'"
        @close="panel = false"
      >
        <fieldset :disabled="isUsingSharedTemplate" class="min-w-0">
          <ReplyForm
            :key="`${selectedScope}/${part}`"
            :rule="viewRule"
            :part="part"
            :channel="channel"
          />
        </fieldset>
        <template v-if="!isUsingSharedTemplate" #foot>
          <div class="flex gap-2">
            <button
              v-if="selectedScope !== 'default'"
              type="button"
              class="pbtn"
              title="Chép toàn bộ nội dung của Mẫu chung sang nick này"
              @click="copyDefaultIntoActiveAccount"
            >
              <Copy class="h-4 w-4" /> Chép từ Mẫu chung
            </button>
            <button type="button" class="pbtn is-main flex-1" @click="panel = false">Xong</button>
          </div>
        </template>
      </SidePanel>
    </template>

    <div v-else class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] p-3 lg:p-5">
      <template v-if="part === 'log'">
        <p v-if="!stats.recentActivity.length" class="py-16 text-center text-sm text-slate-400">
          Từ lúc điện thoại chạy tới giờ chưa tự trả lời ai.
        </p>
        <ul v-else class="mx-auto max-w-3xl space-y-1.5">
          <li
            v-for="item in stats.recentActivity"
            :key="item.id"
            class="flex items-start gap-3 rounded-xl bg-[#17212b] px-3.5 py-2.5"
          >
            <CheckCircle2
              v-if="item.status === 'sent'"
              class="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#4dcd7e]"
            />
            <Clock
              v-else-if="item.status === 'cancelled_manual'"
              class="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#ffc857]"
            />
            <XCircle v-else class="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#ff8a7a]" />
            <div class="min-w-0 flex-1">
              <p class="flex items-baseline gap-2">
                <b class="min-w-0 flex-1 truncate text-sm text-white">{{ item.peerName }}</b>
                <span class="shrink-0 text-xs text-slate-400 tabular-nums">{{
                  formatDateTimeVN(item.createdAt)
                }}</span>
              </p>
              <p class="text-[13px] break-words text-slate-300">
                {{ formatKindLabel(item.kind) }}{{ item.detail ? `: ${item.detail}` : '' }}
                <span class="text-slate-400">· {{ item.accountNick }}</span>
              </p>
              <p v-if="item.status === 'cancelled_manual'" class="text-[13px] text-[#ffc857]">
                Không gửi vì bạn đã trả lời trước
              </p>
              <p v-else-if="item.status !== 'sent'" class="text-[13px] break-words text-[#ffb4a8]">
                {{ item.error || 'Gửi không được' }}
              </p>
            </div>
          </li>
        </ul>
      </template>
      <div v-else class="pcard mx-auto max-w-2xl">
        <p
          v-if="isUsingSharedTemplate"
          class="mb-4 flex flex-wrap items-center gap-2 text-[13px] text-slate-300"
        >
          {{ scopeName }} đang theo Mẫu chung.
          <button type="button" class="chip" @click="selectedScope = 'default'">
            Sửa Mẫu chung
          </button>
          <button type="button" class="chip" @click="copyDefaultIntoActiveAccount">
            Soạn riêng cho {{ who }} này
          </button>
        </p>
        <fieldset :disabled="isUsingSharedTemplate" class="min-w-0">
          <ReplyForm
            :key="`${selectedScope}/${part}`"
            :rule="viewRule"
            :part="part"
            :channel="channel"
          />
        </fieldset>
      </div>
    </div>
  </PageColumns>
</template>

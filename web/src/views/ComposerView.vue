<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  CalendarClock,
  Check,
  Clock,
  Eye,
  FileText,
  Hash,
  Info,
  Layers,
  Loader2,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PenSquare,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Send,
  Shield,
  StopCircle,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ComposerAccountRail from '@/components/composer/ComposerAccountRail.vue';
import TargetDialogList from '@/components/composer/TargetDialogList.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import TelegramPreview from '@/components/composer/TelegramPreview.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { computeClientNextRunAt, useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { CampaignTarget, MediaAttachment, PostTemplateDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { extractPlainText, getTelegramCharLimit } from '@/utils/telegramFormat';
import { toLocalDateTimeInput } from '@/utils/time';

const route = useRoute();
const accountsStore = useAccountsStore();
const confirmModal = useConfirmStore();
const layoutStore = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

// Active left-rail / mobile-bottom-sheet account selection ("__selected__" or accountId)
const selectedAccountId = computed({
  get: () => mobileAcc.composerAccountId,
  set: (val: string) => {
    mobileAcc.composerAccountId = val;
  },
});

// Post content state
const html = ref('');
const attachments = ref<MediaAttachment[]>([]);
const linkPreview = ref(true);
const silent = ref(false);
const invertMedia = ref(false);

// Multi-account selected targets
const targets = ref<CampaignTarget[]>([]);

function todayLocalDateInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Dispatch mode: now | native_schedule | recurring_campaign
const dispatchMode = ref<'now' | 'native_schedule' | 'recurring_campaign'>('native_schedule');
const nativeSubMode = ref<'single' | 'batch'>('single');
const nativeDateTime = ref(toLocalDateTimeInput(new Date(Date.now() + 30 * 60_000)));
const nativeRepeatSec = ref<number>(0);

// Batch Multi-Slot Native Schedule state (pushes multiple slots directly to Telegram Scheduled Messages!)
const batchPresetTimes = [
  '07:30',
  '08:30',
  '10:00',
  '11:30',
  '12:00',
  '14:00',
  '16:00',
  '18:00',
  '20:00',
  '21:30',
] as const;
const batchDayPresets = [
  { days: 1, label: 'Hôm nay (1 ngày)' },
  { days: 3, label: '3 ngày' },
  { days: 5, label: '5 ngày' },
  { days: 7, label: '7 ngày' },
  { days: 14, label: '14 ngày' },
] as const;
const batchTimes = ref<string[]>(['08:30', '12:00', '18:00', '20:00']);
const customBatchTime = ref('09:00');
const batchStartDate = ref(todayLocalDateInput());
const batchDaysCount = ref<number>(3);
const batchJitterMin = ref<number>(0);
const excludedSlotKeys = ref<string[]>([]);
const batchProgress = ref<{ done: number; total: number; ok: number; failed: number } | null>(null);
const batchCancelRequested = ref(false);

// Recurring campaign fields
const campaignName = ref('');
const recurringType = ref<'daily' | 'weekly' | 'interval' | 'once_multi'>('daily');
const timeOfDay = ref('08:30');
const daysOfWeek = ref<number[]>([1, 2, 3, 4, 5]);
const intervalMinutes = ref(120);
const onceMultiDateTime = ref(toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000)));
const delayMinSec = ref(15);
const delayMaxSec = ref(45);

// Immediate send anti-spam pacing state (random delay between targets to prevent FloodWait/Spam)
const nowDelayPresets = [
  { label: 'Gửi liền (0s)', min: 0, max: 0 },
  { label: 'Nhanh (3–6s)', min: 3, max: 6 },
  { label: 'An toàn (8–15s)', min: 8, max: 15 },
  { label: 'Chậm sạch (20–40s)', min: 20, max: 40 },
  { label: 'Cực chậm (45–90s)', min: 45, max: 90 },
] as const;
const nowDelayMinSec = ref(8);
const nowDelayMaxSec = ref(15);
const nowSendProgress = ref<{
  done: number;
  total: number;
  ok: number;
  failed: number;
  currentTitle: string;
  waitingSec: number;
} | null>(null);
const nowCancelRequested = ref(false);

const nowEstimatedDurationLabel = computed(() => {
  const n = targets.value.length;
  if (n <= 1) return '';
  const minS = Math.max(0, Number(nowDelayMinSec.value) || 0);
  const maxS = Math.max(minS, Number(nowDelayMaxSec.value) || minS);
  if (maxS === 0) return 'Gửi liên tiếp không chờ (chỉ nên dùng dưới 3 nhóm)';
  const totalMinSec = (n - 1) * minS;
  const totalMaxSec = (n - 1) * maxS;
  const fmt = (sec: number) =>
    sec >= 60 ? `${(sec / 60).toFixed(1)} phút` : `${sec} giây`;
  return minS === maxS
    ? `Ước tính gửi ${n} đích trong khoảng ${fmt(totalMinSec)}`
    : `Ước tính gửi ${n} đích trong khoảng ${fmt(totalMinSec)} – ${fmt(totalMaxSec)}`;
});

// Templates & Inspector UI state
const templateTitle = ref('');
const templateCategory = ref('Menu / Giới thiệu');
const templateSearch = ref('');
const showSaveTemplate = ref(false);
const inspectorOpen = computed({
  get: () => layoutStore.composerInspectorOpen,
  set: (val: boolean) => {
    layoutStore.composerInspectorOpen = val;
  },
});
const mobileInspectorOpen = ref(false);
const inspectorTab = ref<'preview' | 'templates'>('preview');
const mobileTab = ref<'targets' | 'compose' | 'preview'>(
  typeof route.query.chatId === 'string' && route.query.chatId ? 'compose' : 'targets'
);
const submitting = ref(false);

const selectedCountByAccount = computed(() => {
  const map: Record<string, number> = {};
  for (const t of targets.value) {
    map[t.accountId] = (map[t.accountId] || 0) + 1;
  }
  return map;
});

watch(
  [() => targets.value.length, selectedCountByAccount],
  ([total, byAcc]) => {
    mobileAcc.composerTargetCountTotal = total;
    mobileAcc.composerTargetCountByAccount = byAcc;
  },
  { immediate: true }
);

watch(
  () => mobileAcc.sheetPickTick,
  () => {
    if (!route.path.startsWith('/composer')) return;
    if (selectedAccountId.value && selectedAccountId.value !== '__selected__') {
      accountsStore.watchDialogs(selectedAccountId.value);
    }
    mobileTab.value = 'targets';
  }
);

const quickNativePresets = [
  { id: '15m', label: '+15 phút' },
  { id: '30m', label: '+30 phút' },
  { id: '1h', label: '+1 giờ' },
  { id: '12:00', label: '12:00' },
  { id: '18:00', label: '18:00' },
  { id: '20:00', label: '20:00' },
  { id: 'tomorrow_08', label: '08:00 mai' },
] as const;

type QuickNativePreset = (typeof quickNativePresets)[number]['id'];

const weekDays = [
  { val: 1, label: 'T2' },
  { val: 2, label: 'T3' },
  { val: 3, label: 'T4' },
  { val: 4, label: 'T5' },
  { val: 5, label: 'T6' },
  { val: 6, label: 'T7' },
  { val: 0, label: 'CN' },
];

function applyComposerRoutePreset() {
  const qAcc = typeof route.query.accountId === 'string' ? route.query.accountId.trim() : '';
  const qChat = typeof route.query.chatId === 'string' ? route.query.chatId.trim() : '';
  const qTitle = typeof route.query.chatTitle === 'string' ? route.query.chatTitle.trim() : '';
  const qMode = typeof route.query.mode === 'string' ? route.query.mode.trim() : '';

  if (qMode === 'native_schedule' || qMode === 'recurring_campaign' || qMode === 'now') {
    dispatchMode.value = qMode;
  }

  if (qAcc) {
    selectedAccountId.value = qAcc;
    accountsStore.watchDialogs(qAcc);

    if (qChat) {
      mobileTab.value = 'compose';
      const dialogs = accountsStore.dialogsByAccount[qAcc] || [];
      const dlg = dialogs.find((d) => d.id === qChat);
      const firstTopic = dlg?.isForum && dlg.topics.length > 0 ? dlg.topics[0] : null;
      const presetTarget: CampaignTarget = {
        accountId: qAcc,
        chatId: qChat,
        chatTitle: dlg?.title || qTitle || qChat,
        topMsgId: firstTopic?.id ?? null,
        topicTitle: firstTopic?.title ?? null,
      };
      // Replace targets cleanly with the deep-linked group if not already present
      const alreadyHas = targets.value.some(
        (t) => t.accountId === qAcc && t.chatId === qChat
      );
      if (!alreadyHas) {
        targets.value = [presetTarget];
      }
    }
  }
}

watch(
  () => [route.query.accountId, route.query.chatId, route.query.chatTitle, route.query.mode],
  () => {
    applyComposerRoutePreset();
  },
  { immediate: true }
);

// Update deep-linked target title / forum topic once dialogs finish loading from Firestore
watch(
  () =>
    selectedAccountId.value && selectedAccountId.value !== '__selected__'
      ? accountsStore.dialogsByAccount[selectedAccountId.value]
      : undefined,
  (dialogs) => {
    const qAcc = typeof route.query.accountId === 'string' ? route.query.accountId.trim() : '';
    const qChat = typeof route.query.chatId === 'string' ? route.query.chatId.trim() : '';
    if (!qAcc || !qChat || !dialogs || dialogs.length === 0) return;
    const dlg = dialogs.find((d) => d.id === qChat);
    if (!dlg) return;
    const idx = targets.value.findIndex((t) => t.accountId === qAcc && t.chatId === qChat);
    if (idx >= 0) {
      const curr = targets.value[idx];
      const firstTopic =
        !curr.topMsgId && dlg.isForum && dlg.topics.length > 0 ? dlg.topics[0] : null;
      targets.value[idx] = {
        ...curr,
        chatTitle: dlg.title,
        ...(firstTopic ? { topMsgId: firstTopic.id, topicTitle: firstTopic.title } : {}),
      };
    }
  }
);

watch(
  () => accountsStore.orderedAccounts,
  (list) => {
    if (!selectedAccountId.value && list.length > 0) {
      const first = list.find((a) => a.status === 'online') || list[0];
      selectedAccountId.value = first.id;
      accountsStore.watchDialogs(first.id);
    }
  },
  { immediate: true }
);

function handleSelectAccount(accountId: string) {
  selectedAccountId.value = accountId;
  if (accountId && accountId !== '__selected__') {
    accountsStore.watchDialogs(accountId);
  }
}

function targetKey(t: CampaignTarget): string {
  return `${t.accountId}__${t.chatId}__${t.topMsgId ?? ''}`;
}

function toggleTarget(target: CampaignTarget) {
  const key = targetKey(target);
  const idx = targets.value.findIndex((t) => targetKey(t) === key);
  if (idx >= 0) {
    targets.value.splice(idx, 1);
  } else {
    targets.value.push(target);
  }
}

function addTargets(list: CampaignTarget[]) {
  const existing = new Set(targets.value.map(targetKey));
  for (const t of list) {
    const k = targetKey(t);
    if (!existing.has(k)) {
      targets.value.push(t);
      existing.add(k);
    }
  }
}

function removeTarget(target: CampaignTarget) {
  const key = targetKey(target);
  targets.value = targets.value.filter((t) => targetKey(t) !== key);
}

function clearAccountTargets(accountId: string) {
  targets.value = targets.value.filter((t) => t.accountId !== accountId);
}

function clearAllTargets() {
  targets.value = [];
}

const uniqueAccountCount = computed(() => {
  return new Set(targets.value.map((t) => t.accountId)).size;
});

const primaryTarget = computed(() => targets.value[0] || null);

const previewSender = computed(() => {
  const accId =
    primaryTarget.value?.accountId ||
    (selectedAccountId.value !== '__selected__' ? selectedAccountId.value : '');
  return (
    accountsStore.getAccountById(accId) ||
    accountsStore.onlineAccounts[0] ||
    accountsStore.orderedAccounts[0] ||
    null
  );
});

const plainLength = computed(() => extractPlainText(html.value).length);
const charLimit = computed(() =>
  getTelegramCharLimit(attachments.value.length > 0, Boolean(previewSender.value?.isPremium))
);
const isOverLimit = computed(() => plainLength.value > charLimit.value);

interface NativeBatchSlot {
  key: string;
  dateMs: number;
  label: string;
}

const generatedBatchSlots = computed<NativeBatchSlot[]>(() => {
  if (!batchStartDate.value || batchTimes.value.length === 0) return [];
  const [yr, mo, dy] = batchStartDate.value.split('-').map(Number);
  if (!yr || !mo || !dy) return [];
  const days = Math.min(30, Math.max(1, Number(batchDaysCount.value || 1)));
  const minFutureMs = Date.now() + 2 * 60_000;
  const sortedTimes = [...new Set(batchTimes.value)].sort();
  const excluded = new Set(excludedSlotKeys.value);
  const pad = (n: number) => String(n).padStart(2, '0');
  const slots: NativeBatchSlot[] = [];

  for (let offset = 0; offset < days; offset++) {
    for (const timeStr of sortedTimes) {
      const [hh, mm] = timeStr.split(':').map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
      const d = new Date(yr, mo - 1, dy + offset, hh, mm, 0, 0);
      const ms = d.getTime();
      if (ms < minFutureMs) continue;
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(hh)}:${pad(mm)}`;
      if (excluded.has(key)) continue;
      slots.push({
        key,
        dateMs: ms,
        label: `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(hh)}:${pad(mm)}`,
      });
    }
  }
  return slots;
});

const totalBatchNativeJobs = computed(
  () => generatedBatchSlots.value.length * targets.value.length
);

function toggleBatchTime(t: string) {
  if (batchTimes.value.includes(t)) {
    batchTimes.value = batchTimes.value.filter((x) => x !== t);
  } else {
    batchTimes.value = [...batchTimes.value, t].sort();
  }
}

function addCustomBatchTime() {
  const clean = customBatchTime.value.trim();
  if (!/^\d{2}:\d{2}$/.test(clean)) return;
  if (!batchTimes.value.includes(clean)) {
    batchTimes.value = [...batchTimes.value, clean].sort();
  }
}

function excludeBatchSlot(key: string) {
  if (!excludedSlotKeys.value.includes(key)) {
    excludedSlotKeys.value = [...excludedSlotKeys.value, key];
  }
}

function restoreExcludedSlots() {
  excludedSlotKeys.value = [];
}

const previewScheduleLabel = computed(() => {
  if (dispatchMode.value === 'native_schedule') {
    if (nativeSubMode.value === 'batch') {
      const count = generatedBatchSlots.value.length;
      if (count === 0) return 'Chưa có khung giờ hợp lệ trong tương lai';
      const first = generatedBatchSlots.value[0].label;
      const last = generatedBatchSlots.value[count - 1].label;
      const jitterText = batchJitterMin.value > 0 ? ` · ±${batchJitterMin.value}p` : '';
      return count === 1
        ? `${first} (Telegram Native${jitterText})`
        : `${count} khung giờ (${first} → ${last}${jitterText})`;
    }
    if (nativeDateTime.value) {
      const repeatText =
        nativeRepeatSec.value === 86400
          ? ' · lặp 24h'
          : nativeRepeatSec.value === 604800
            ? ' · lặp 7 ngày'
            : '';
      return `${nativeDateTime.value.replace('T', ' ')} (Telegram Native${repeatText})`;
    }
  }
  if (dispatchMode.value === 'recurring_campaign') {
    if (recurringType.value === 'daily') return `Hàng ngày lúc ${timeOfDay.value}`;
    if (recurringType.value === 'weekly') return `Theo tuần lúc ${timeOfDay.value}`;
    if (recurringType.value === 'interval') return `Mỗi ${intervalMinutes.value} phút`;
    return `${onceMultiDateTime.value.replace('T', ' ')} (Đa nhóm)`;
  }
  return null;
});

const filteredTemplates = computed(() => {
  const q = templateSearch.value.trim().toLowerCase();
  if (!q) return schedulesStore.templates;
  return schedulesStore.templates.filter((tpl) => {
    const hay = `${tpl.title} ${tpl.category} ${extractPlainText(tpl.html)}`.toLowerCase();
    return hay.includes(q);
  });
});

function applyQuickNativeTime(preset: QuickNativePreset) {
  const now = new Date();
  let targetDate = new Date(now);
  if (preset === '15m') {
    targetDate = new Date(now.getTime() + 15 * 60_000);
  } else if (preset === '30m') {
    targetDate = new Date(now.getTime() + 30 * 60_000);
  } else if (preset === '1h') {
    targetDate = new Date(now.getTime() + 60 * 60_000);
  } else if (preset === 'tomorrow_08') {
    targetDate.setDate(targetDate.getDate() + 1);
    targetDate.setHours(8, 0, 0, 0);
  } else {
    const [hh, mm] = preset.split(':').map(Number);
    targetDate.setHours(hh, mm, 0, 0);
    if (targetDate.getTime() <= now.getTime() + 60_000) {
      targetDate.setDate(targetDate.getDate() + 1);
    }
  }
  nativeDateTime.value = toLocalDateTimeInput(targetDate);
}

function toggleDay(day: number) {
  if (daysOfWeek.value.includes(day)) {
    daysOfWeek.value = daysOfWeek.value.filter((d) => d !== day);
  } else {
    daysOfWeek.value = [...daysOfWeek.value, day];
  }
}

function openInspectorTab(tab: 'preview' | 'templates') {
  inspectorTab.value = tab;
  inspectorOpen.value = true;
  if (window.innerWidth < 1280) {
    mobileInspectorOpen.value = true;
  }
}

function toggleInspector() {
  if (window.innerWidth < 1280) {
    mobileInspectorOpen.value = !mobileInspectorOpen.value;
  } else {
    inspectorOpen.value = !inspectorOpen.value;
  }
}

async function resetDraft() {
  if (!html.value.trim() && attachments.value.length === 0) return;
  const ok = await confirmModal.ask({
    title: 'Xoá bản nháp đang soạn',
    message: 'Xoá toàn bộ nội dung văn bản và ảnh/video đính kèm trong khung soạn hiện tại?',
    confirmText: 'Xoá nháp',
    variant: 'warning',
  });
  if (!ok) return;
  html.value = '';
  attachments.value = [];
  toast.info('Đã làm mới khung soạn bài.');
}

async function handleSubmit() {
  if (targets.value.length === 0) {
    toast.error('Hãy tích chọn ít nhất 1 nhóm/kênh ở cột danh sách bên trái.');
    return;
  }
  if (!html.value.trim() && attachments.value.length === 0) {
    toast.error('Hãy nhập nội dung bài viết hoặc đính kèm ảnh/video.');
    return;
  }
  if (isOverLimit.value) {
    toast.error(`Nội dung vượt quá giới hạn ${charLimit.value} ký tự của Telegram.`);
    return;
  }

  const effectiveTargets = [...targets.value];
  submitting.value = true;
  try {
    if (dispatchMode.value === 'recurring_campaign') {
      const nextRunAt = computeClientNextRunAt({
        mode: recurringType.value,
        onceDateTimeIso: onceMultiDateTime.value,
        timeOfDay: timeOfDay.value,
        daysOfWeek: daysOfWeek.value,
        intervalMinutes: intervalMinutes.value,
      });

      await schedulesStore.saveCampaign({
        name:
          campaignName.value.trim() ||
          `Lịch ${effectiveTargets[0].chatTitle}${effectiveTargets.length > 1 ? ` (+${effectiveTargets.length - 1})` : ''}`,
        mode: recurringType.value,
        enabled: true,
        html: html.value,
        attachments: attachments.value,
        linkPreview: linkPreview.value,
        silent: silent.value,
        invertMedia: invertMedia.value,
        targets: effectiveTargets,
        timeOfDay: timeOfDay.value,
        daysOfWeek: daysOfWeek.value,
        intervalMinutes: intervalMinutes.value,
        timezone: 'Asia/Ho_Chi_Minh',
        delayMinSec: Math.max(2, Number(delayMinSec.value || 10)),
        delayMaxSec: Math.max(Number(delayMinSec.value || 10), Number(delayMaxSec.value || 30)),
        nextRunAt,
      });
      toast.success('Đã tạo lịch định kỳ / đa nhóm thành công! Quản lý trong mục Lịch hẹn bài.');
      html.value = '';
      attachments.value = [];
      campaignName.value = '';
      return;
    }

    // Batch Multi-Slot Native Schedule (pushes multiple slots directly to Telegram Scheduled Messages!)
    if (dispatchMode.value === 'native_schedule' && nativeSubMode.value === 'batch') {
      const slots = [...generatedBatchSlots.value];
      if (slots.length === 0) {
        toast.error('Chưa có khung giờ hợp lệ trong tương lai. Hãy chọn thêm khung giờ hoặc ngày.');
        return;
      }
      if (slots.length > 100) {
        toast.error('Telegram giới hạn tối đa 100 bài hẹn giờ trên mỗi nhóm. Hãy giảm số ngày hoặc số khung giờ.');
        return;
      }

      const jobs: Array<{ target: CampaignTarget; slot: NativeBatchSlot }> = [];
      for (const slot of slots) {
        for (const target of effectiveTargets) {
          jobs.push({ target, slot });
        }
      }

      batchCancelRequested.value = false;
      batchProgress.value = { done: 0, total: jobs.length, ok: 0, failed: 0 };
      const errors: string[] = [];
      const jitterRangeMs = Math.max(0, Number(batchJitterMin.value || 0)) * 60_000;
      const minAllowedUnix = Math.floor((Date.now() + 60_000) / 1000);

      for (let i = 0; i < jobs.length; i++) {
        if (batchCancelRequested.value) break;
        const { target, slot } = jobs[i];
        const jitterOffset =
          jitterRangeMs > 0
            ? Math.round((Math.random() * 2 - 1) * jitterRangeMs)
            : 0;
        const scheduleUnix = Math.max(
          minAllowedUnix,
          Math.floor((slot.dateMs + jitterOffset) / 1000)
        );

        try {
          await dispatchWorkerCommand(
            'send_post',
            {
              chatId: target.chatId,
              chatTitle: target.chatTitle,
              html: html.value,
              attachments: attachments.value,
              linkPreview: linkPreview.value,
              silent: silent.value,
              invertMedia: invertMedia.value,
              topMsgId: target.topMsgId ?? null,
              scheduleDate: scheduleUnix,
              scheduleRepeatPeriod: null,
              skipNativeRefresh: true,
            },
            target.accountId
          );
          batchProgress.value.ok += 1;
        } catch (err) {
          batchProgress.value.failed += 1;
          if (errors.length < 5) {
            errors.push(`${target.chatTitle} (${slot.label}): ${(err as Error).message}`);
          }
        }
        batchProgress.value.done = i + 1;

        // Gentle pacing between Telegram RPCs to avoid FloodWait
        if (i < jobs.length - 1 && !batchCancelRequested.value) {
          await new Promise((r) => setTimeout(r, 850));
        }
      }

      // Single refresh per unique target chat at the end
      const uniquePairs = new Map<string, CampaignTarget>();
      for (const t of effectiveTargets) {
        uniquePairs.set(`${t.accountId}__${t.chatId}`, t);
      }
      for (const t of uniquePairs.values()) {
        dispatchWorkerCommand(
          'fetch_native_scheduled',
          { chatId: t.chatId, chatTitle: t.chatTitle },
          t.accountId
        ).catch(() => undefined);
      }

      const { ok, total, failed } = batchProgress.value;
      if (ok > 0) {
        toast.success(
          batchCancelRequested.value
            ? `Đã dừng giữa chừng — đã đẩy ${ok}/${total} lịch hẹn vào Scheduled Messages của Telegram.`
            : `Đã đẩy thành công ${ok}/${total} lịch hẹn trực tiếp vào Scheduled Messages của Telegram! Tắt máy bài vẫn tự đăng.`
        );
      }
      if (failed === 0 && ok > 0 && !batchCancelRequested.value) {
        html.value = '';
        attachments.value = [];
      }
      if (failed > 0 && errors.length > 0) {
        toast.error(
          `${failed} lịch lỗi: ${errors.join(' | ')}${failed > errors.length ? ' ...' : ''}`
        );
      }
      return;
    }

    // Immediate send OR Single Native Telegram Schedule
    let scheduleUnix: number | null = null;
    if (dispatchMode.value === 'native_schedule') {
      const ms = new Date(nativeDateTime.value).getTime();
      if (!Number.isFinite(ms) || ms <= Date.now() + 20_000) {
        toast.error('Thời gian hẹn giờ phải lớn hơn hiện tại ít nhất 1 phút.');
        return;
      }
      scheduleUnix = Math.floor(ms / 1000);
    }

    let okCount = 0;
    const errors: string[] = [];
    const useNowPacing = dispatchMode.value === 'now' && effectiveTargets.length > 1;
    const pacingMin = Math.max(0, Math.min(600, Math.floor(Number(nowDelayMinSec.value) || 0)));
    const pacingMax = Math.max(
      pacingMin,
      Math.min(900, Math.floor(Number(nowDelayMaxSec.value) || pacingMin))
    );

    if (useNowPacing) {
      nowCancelRequested.value = false;
      nowSendProgress.value = {
        done: 0,
        total: effectiveTargets.length,
        ok: 0,
        failed: 0,
        currentTitle: effectiveTargets[0]?.chatTitle || '',
        waitingSec: 0,
      };
    }

    for (let i = 0; i < effectiveTargets.length; i++) {
      if (useNowPacing && nowCancelRequested.value) break;
      const target = effectiveTargets[i];
      if (nowSendProgress.value) {
        nowSendProgress.value.currentTitle = target.chatTitle;
        nowSendProgress.value.waitingSec = 0;
      }

      try {
        await dispatchWorkerCommand(
          'send_post',
          {
            chatId: target.chatId,
            chatTitle: target.chatTitle,
            html: html.value,
            attachments: attachments.value,
            linkPreview: linkPreview.value,
            silent: silent.value,
            invertMedia: invertMedia.value,
            topMsgId: target.topMsgId ?? null,
            scheduleDate: scheduleUnix,
            scheduleRepeatPeriod:
              scheduleUnix && nativeRepeatSec.value > 0 ? nativeRepeatSec.value : null,
          },
          target.accountId
        );
        okCount++;
        if (nowSendProgress.value) nowSendProgress.value.ok = okCount;
      } catch (err) {
        errors.push(`${target.chatTitle}: ${(err as Error).message}`);
        if (nowSendProgress.value) nowSendProgress.value.failed = errors.length;
      }

      if (nowSendProgress.value) {
        nowSendProgress.value.done = i + 1;
      }

      // Natural randomized anti-spam countdown between targets (immediate send mode)
      if (useNowPacing && i < effectiveTargets.length - 1 && !nowCancelRequested.value) {
        const waitSec =
          pacingMax > pacingMin
            ? pacingMin + Math.floor(Math.random() * (pacingMax - pacingMin + 1))
            : pacingMin;
        for (let remain = waitSec; remain > 0; remain--) {
          if (nowCancelRequested.value) break;
          if (nowSendProgress.value) {
            nowSendProgress.value.waitingSec = remain;
            nowSendProgress.value.currentTitle = effectiveTargets[i + 1]?.chatTitle || '';
          }
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }

    if (okCount > 0) {
      toast.success(
        nowCancelRequested.value
          ? `Đã dừng giữa chừng — đã đăng thành công ${okCount}/${effectiveTargets.length} bài.`
          : scheduleUnix
            ? `Đã đẩy ${okCount}/${effectiveTargets.length} bài hẹn giờ trực tiếp lên server Telegram!`
            : `Đã đăng thành công ${okCount}/${effectiveTargets.length} bài!`
      );
    }
    if (okCount > 0 && errors.length === 0 && !nowCancelRequested.value) {
      html.value = '';
      attachments.value = [];
    }
    if (errors.length > 0) {
      toast.error(errors.join(' | '));
    }
  } finally {
    submitting.value = false;
    batchProgress.value = null;
    batchCancelRequested.value = false;
    nowSendProgress.value = null;
    nowCancelRequested.value = false;
  }
}

async function saveAsTemplate() {
  if (!templateTitle.value.trim()) {
    toast.error('Hãy nhập tên mẫu bài.');
    return;
  }
  await schedulesStore.saveTemplate({
    title: templateTitle.value.trim(),
    category: templateCategory.value.trim() || 'Chung',
    html: html.value,
    attachments: attachments.value,
    linkPreview: linkPreview.value,
    silent: silent.value,
    invertMedia: invertMedia.value,
  });
  templateTitle.value = '';
  showSaveTemplate.value = false;
  toast.success('Đã lưu mẫu bài viết.');
}

function loadTemplate(tpl: PostTemplateDoc) {
  html.value = tpl.html;
  attachments.value = [...(tpl.attachments || [])];
  linkPreview.value = tpl.linkPreview !== false;
  silent.value = Boolean(tpl.silent);
  invertMedia.value = Boolean(tpl.invertMedia);
  mobileInspectorOpen.value = false;
  if (mobileTab.value === 'preview') {
    mobileTab.value = 'compose';
  }
  toast.info(`Đã nạp mẫu "${tpl.title}"`);
}
</script>

<template>
  <!-- 3-Pane Console Layout matching InboxView (Mobile: 3-Tab Workflow) -->
  <div class="flex h-full w-full flex-col overflow-hidden bg-slate-950 lg:flex-row">
    <!-- Mobile Top 3-Tab Switcher -->
    <div
      class="shrink-0 border-b border-slate-800 bg-slate-900/95 px-3 pb-2 lg:hidden"
      style="padding-top: max(0.5rem, env(safe-area-inset-top))"
    >
      <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/90 p-1 text-[11px] font-semibold">
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="
            mobileTab === 'targets'
              ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
              : 'text-slate-400 active:text-slate-200'
          "
          @click="mobileTab = 'targets'"
        >
          <Users class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">Nhóm ({{ targets.length }})</span>
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="
            mobileTab === 'compose'
              ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
              : 'text-slate-400 active:text-slate-200'
          "
          @click="mobileTab = 'compose'"
        >
          <PenSquare class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">Soạn & Hẹn</span>
        </button>
        <button
          type="button"
          class="flex items-center justify-center gap-1 rounded-lg py-1.5 transition"
          :class="
            mobileTab === 'preview'
              ? 'bg-sky-500/20 text-sky-300 ring-1 ring-inset ring-sky-500/40'
              : 'text-slate-400 active:text-slate-200'
          "
          @click="mobileTab = 'preview'"
        >
          <Eye class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">Xem trước</span>
        </button>
      </div>
    </div>

    <!-- Pane 1: Desktop Vertical Account Rail (Collapsible + Resizable) -->
    <ComposerAccountRail
      v-if="!layoutStore.accountRailHidden"
      class="hidden lg:flex"
      :selected-account-id="selectedAccountId"
      :targets="targets"
      @select="handleSelectAccount"
      @clear-targets="clearAllTargets"
    />
    <PaneResizer
      v-if="!layoutStore.accountRailHidden"
      v-model="layoutStore.accountRailWidth"
      :min="172"
      :max="340"
      :default-width="LAYOUT_DEFAULTS.accountRailWidth"
      :collapsed="layoutStore.accountRailCompact"
      :collapsed-width="72"
      :collapse-threshold="125"
      :expand-threshold="140"
      tooltip="Kéo đổi rộng cột tài khoản · Kéo sát trái để thu gọn avatar · Nhấn đúp để mặc định"
      @collapse="layoutStore.accountRailCompact = true"
      @expand="layoutStore.accountRailCompact = false"
    />

    <!-- Pane 2: Multi-Select Group / Channel / Forum Picker (Collapsible + Resizable on PC) -->
    <div
      v-if="!layoutStore.isDesktop || layoutStore.composerListOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.composerListWidth}px` } : undefined"
      class="min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden lg:flex lg:flex-none"
      :class="[
        mobileTab === 'targets' ? 'flex' : 'hidden lg:flex',
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <TargetDialogList
        class="min-h-0 flex-1"
        :selected-account-id="selectedAccountId"
        :targets="targets"
        @toggle-target="toggleTarget"
        @add-targets="addTargets"
        @remove-target="removeTarget"
        @clear-account-targets="clearAccountTargets"
        @clear-all-targets="clearAllTargets"
      />

      <!-- Mobile Sticky Next Step Bar on Targets Tab -->
      <div class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-3.5 py-2.5 lg:hidden">
        <span class="text-xs font-medium text-slate-300">
          Đã chọn <b class="text-sky-300">{{ targets.length }} đích</b>
          <span v-if="uniqueAccountCount > 0" class="text-slate-500"> ({{ uniqueAccountCount }} nick)</span>
        </span>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow active:bg-sky-400"
          @click="mobileTab = 'compose'"
        >
          <span>Tiếp tục soạn bài</span>
          <ArrowRight class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
    <PaneResizer
      v-if="layoutStore.composerListOpen"
      v-model="layoutStore.composerListWidth"
      :min="240"
      :max="560"
      :default-width="LAYOUT_DEFAULTS.composerListWidth"
      :collapse-threshold="160"
      tooltip="Kéo đổi rộng cột chọn nhóm đích · Kéo sát trái để ẩn · Nhấn đúp để mặc định"
      @collapse="layoutStore.composerListOpen = false"
    />

    <!-- Pane 3: Main Compose Workspace (mirrors ChatWindow) -->
    <section
      class="min-h-0 min-w-0 flex-1 flex-col bg-slate-950 lg:flex lg:h-full"
      :class="mobileTab === 'targets' ? 'hidden lg:flex' : 'flex'"
    >
      <!-- Top Header Bar -->
      <header
        class="shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2.5 lg:flex lg:gap-3 lg:px-5 lg:py-3"
        :class="mobileTab === 'preview' ? 'hidden lg:flex' : 'flex'"
      >
        <div class="flex min-w-0 items-center gap-2.5 lg:gap-3">
          <div
            v-if="!layoutStore.composerListOpen"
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
              title="Mở lại cột chọn nhóm đích"
              @click="layoutStore.composerListOpen = true"
            >
              <PanelLeftOpen class="h-4 w-4" />
            </button>
          </div>
          <TelegramAvatar
            v-if="previewSender"
            :account-id="previewSender.id"
            entity-id="me"
            :has-photo="previewSender.hasPhoto"
            :name="previewSender.nick"
            :fallback-color="previewSender.color"
            size="md"
          />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="truncate text-sm font-bold text-white">Soạn & Đăng bài</h1>

              <button
                type="button"
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold transition"
                :class="
                  targets.length > 0
                    ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25'
                    : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                "
                title="Xem danh sách nhóm đích đã chọn"
                @click="handleSelectAccount('__selected__'); mobileTab = 'targets'"
              >
                {{
                  targets.length > 0
                    ? `${targets.length} đích · ${uniqueAccountCount} nick`
                    : 'Chưa chọn nhóm đích'
                }}
              </button>

              <span
                class="hidden shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold sm:inline-flex"
                :class="
                  dispatchMode === 'native_schedule'
                    ? 'bg-indigo-500/15 text-indigo-300'
                    : dispatchMode === 'recurring_campaign'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                "
              >
                {{
                  dispatchMode === 'native_schedule'
                    ? 'Telegram Native'
                    : dispatchMode === 'recurring_campaign'
                      ? 'Lịch lặp / Đa nhóm'
                      : 'Đăng ngay'
                }}
              </span>
            </div>

            <p class="hidden truncate text-[11px] text-slate-400 lg:block">
              Chọn nhóm ở cột giữa · soạn chuẩn MTProto · dán ảnh Ctrl+V hoặc kéo thả Album tối đa 10 tệp
            </p>
          </div>
        </div>

        <!-- Header Actions Toolbar -->
        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            class="hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition lg:flex"
            :class="
              inspectorTab === 'templates' && (inspectorOpen || mobileInspectorOpen)
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            "
            @click="openInspectorTab('templates')"
          >
            <FileText class="h-3.5 w-3.5" />
            <span class="hidden sm:inline">Bài mẫu</span>
            <span class="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
              {{ schedulesStore.templates.length }}
            </span>
          </button>

          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
            :class="
              showSaveTemplate
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            "
            @click="showSaveTemplate = !showSaveTemplate"
          >
            <BookmarkPlus class="h-3.5 w-3.5 text-sky-400" />
            <span>Lưu mẫu</span>
          </button>

          <button
            type="button"
            class="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-35"
            title="Xoá nháp hiện tại"
            :disabled="!html.trim() && attachments.length === 0"
            @click="resetDraft"
          >
            <RotateCcw class="h-4 w-4" />
          </button>

          <button
            type="button"
            class="hidden items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition lg:flex"
            :class="
              inspectorOpen
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20'
                : 'border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            "
            :title="inspectorOpen ? 'Ẩn khung Xem trước / Bài mẫu' : 'Hiện khung Xem trước / Bài mẫu'"
            @click="toggleInspector"
          >
            <PanelRightClose v-if="inspectorOpen" class="hidden h-4 w-4 xl:block" />
            <PanelRightOpen v-else class="hidden h-4 w-4 xl:block" />
            <Eye class="h-4 w-4 xl:hidden" />
            <span class="hidden sm:inline">Xem trước</span>
          </button>
        </div>
      </header>

      <!-- Inline Save Template Drawer (mirrors ChatWindow note box) -->
      <div
        v-if="showSaveTemplate"
        class="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/95 px-5 py-2.5 text-xs"
      >
        <input
          v-model="templateTitle"
          type="text"
          placeholder="Tên mẫu bài (VD: Menu trưa SA Kitchen)..."
          class="min-w-52 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
          @keydown.enter.prevent="saveAsTemplate"
        />
        <input
          v-model="templateCategory"
          type="text"
          placeholder="Danh mục"
          class="w-40 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
          @keydown.enter.prevent="saveAsTemplate"
        />
        <button
          type="button"
          class="rounded-xl bg-sky-500 px-3.5 py-1.5 font-semibold text-white hover:bg-sky-400"
          @click="saveAsTemplate"
        >
          Lưu mẫu
        </button>
        <button
          type="button"
          class="rounded-lg p-1 text-slate-400 hover:text-white"
          @click="showSaveTemplate = false"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <!-- Selected Targets Quick Strip -->
      <div
        v-if="targets.length > 0"
        class="shrink-0 items-center gap-2 border-b border-slate-800/80 bg-slate-950/90 px-3.5 py-2 lg:flex lg:px-5"
        :class="mobileTab === 'preview' ? 'hidden lg:flex' : 'flex'"
      >
        <span class="shrink-0 text-[11px] font-semibold text-slate-400">
          Gửi tới ({{ targets.length }}):
        </span>
        <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
          <div
            v-for="t in targets"
            :key="targetKey(t)"
            class="flex shrink-0 items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 py-0.5 pr-1.5 pl-1 text-[11px] text-sky-200"
          >
            <TelegramAvatar
              :account-id="t.accountId"
              :entity-id="t.chatId"
              :name="t.chatTitle"
              :fallback-color="accountsStore.getAccountById(t.accountId)?.color"
              size="xs"
            />
            <span
              class="max-w-20 truncate font-semibold"
              :style="{ color: accountsStore.getAccountById(t.accountId)?.color || '#38bdf8' }"
            >
              {{ accountsStore.getAccountById(t.accountId)?.nick }}
            </span>
            <span class="text-slate-500">→</span>
            <span class="max-w-36 truncate text-slate-100">{{ t.chatTitle }}</span>
            <span v-if="t.topicTitle" class="inline-flex items-center text-sky-400">
              <Hash class="h-2.5 w-2.5" />{{ t.topicTitle }}
            </span>
            <button
              type="button"
              class="rounded-full p-0.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
              title="Gỡ đích này"
              @click="removeTarget(t)"
            >
              <X class="h-3 w-3" />
            </button>
          </div>
        </div>
        <button
          type="button"
          class="shrink-0 text-[11px] font-medium text-slate-500 transition hover:text-rose-400"
          @click="clearAllTargets"
        >
          Xoá hết
        </button>
      </div>

      <!-- Main Body: Scrollable Editor + Docked Right Inspector (Mobile: Preview Tab view) -->
      <div class="relative flex min-h-0 flex-1 overflow-hidden">
        <!-- Mobile Dedicated Preview & Templates Tab View (< lg) -->
        <div
          v-if="mobileTab === 'preview'"
          class="flex min-h-0 flex-1 flex-col bg-slate-900/50 lg:hidden"
        >
          <div class="shrink-0 border-b border-slate-800 p-2.5">
            <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="inspectorTab === 'preview' ? 'bg-slate-800 text-white shadow' : 'text-slate-400'"
                @click="inspectorTab = 'preview'"
              >
                <Eye class="h-3.5 w-3.5 text-sky-400" />
                <span>Xem trước Telegram</span>
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="inspectorTab === 'templates' ? 'bg-slate-800 text-white shadow' : 'text-slate-400'"
                @click="inspectorTab = 'templates'"
              >
                <FileText class="h-3.5 w-3.5 text-sky-400" />
                <span>Bài mẫu ({{ schedulesStore.templates.length }})</span>
              </button>
            </div>
          </div>

          <div v-if="inspectorTab === 'preview'" class="min-h-0 flex-1">
            <TelegramPreview
              :html="html"
              :attachments="attachments"
              :sender-account-id="previewSender?.id"
              :sender-name="previewSender?.nick"
              :sender-color="previewSender?.color"
              :sender-has-photo="previewSender?.hasPhoto"
              :target-chat-id="primaryTarget?.chatId"
              :target-title="primaryTarget?.chatTitle"
              :target-topic="primaryTarget?.topicTitle"
              :link-preview="linkPreview"
              :silent="silent"
              :invert-media="invertMedia"
              :scheduled-label="previewScheduleLabel"
              :full-height="true"
            />
          </div>

          <div v-else class="flex min-h-0 flex-1 flex-col">
            <div class="border-b border-slate-800 p-3">
              <div class="relative">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="templateSearch"
                  type="text"
                  placeholder="Tìm kiếm bài mẫu..."
                  class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                />
              </div>
            </div>
            <div class="flex-1 space-y-2 overflow-y-auto p-3">
              <div
                v-if="filteredTemplates.length === 0"
                class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500"
              >
                <FileText class="mx-auto mb-2 h-7 w-7 opacity-40" />
                <p class="font-medium text-slate-400">Chưa có bài mẫu nào</p>
              </div>
              <div
                v-for="tpl in filteredTemplates"
                :key="tpl.id"
                class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <p class="truncate font-semibold text-slate-100">{{ tpl.title }}</p>
                    <p class="mt-0.5 text-[10px] text-slate-400">
                      {{ tpl.category }} · {{ tpl.attachments?.length || 0 }} media
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300"
                      @click="loadTemplate(tpl)"
                    >
                      <Check class="h-3 w-3" />
                      <span>Dùng</span>
                    </button>
                    <button
                      type="button"
                      class="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                      title="Xoá bài mẫu"
                      @click="schedulesStore.deleteTemplate(tpl.id)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p
                  v-if="extractPlainText(tpl.html)"
                  class="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-400"
                >
                  {{ extractPlainText(tpl.html) }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <!-- Editor & Dispatch Settings -->
        <div
          class="min-w-0 flex-1 overflow-y-auto p-3.5 lg:block lg:p-5"
          :class="mobileTab === 'preview' ? 'hidden lg:block' : 'block'"
        >
          <div class="mx-auto max-w-4xl space-y-4">
            <!-- Rich Telegram Editor -->
            <TelegramEditor
              v-model="html"
              v-model:attachments="attachments"
              v-model:link-preview="linkPreview"
              v-model:silent="silent"
              v-model:invert-media="invertMedia"
              :is-premium="Boolean(previewSender?.isPremium)"
            />

            <!-- Mode & Schedule Card -->
            <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                  Chế độ đăng & Hẹn giờ
                </h2>
                <span v-if="previewScheduleLabel" class="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300">
                  <Clock class="h-3 w-3 shrink-0" />
                  <span>{{ previewScheduleLabel }}</span>
                </span>
              </div>

              <!-- 3-Mode Selector -->
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <button
                  type="button"
                  class="flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs transition"
                  :class="
                    dispatchMode === 'native_schedule'
                      ? 'border-sky-500 bg-sky-500/15 text-white ring-1 ring-inset ring-sky-500/30'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  "
                  @click="dispatchMode = 'native_schedule'"
                >
                  <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                    <Clock class="h-4 w-4" />
                  </div>
                  <div class="min-w-0">
                    <p class="truncate font-semibold">Telegram Native</p>
                    <p class="truncate text-[10px] opacity-80">Tắt máy bài vẫn tự lên</p>
                  </div>
                </button>

                <button
                  type="button"
                  class="flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs transition"
                  :class="
                    dispatchMode === 'recurring_campaign'
                      ? 'border-emerald-500 bg-emerald-500/15 text-white ring-1 ring-inset ring-emerald-500/30'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  "
                  @click="dispatchMode = 'recurring_campaign'"
                >
                  <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                    <Repeat class="h-4 w-4" />
                  </div>
                  <div class="min-w-0">
                    <p class="truncate font-semibold">Lịch lặp / Đa nhóm</p>
                    <p class="truncate text-[10px] opacity-80">Hàng ngày, tuần, giãn cách</p>
                  </div>
                </button>

                <button
                  type="button"
                  class="flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs transition"
                  :class="
                    dispatchMode === 'now'
                      ? 'border-amber-500 bg-amber-500/15 text-white ring-1 ring-inset ring-amber-500/30'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  "
                  @click="dispatchMode = 'now'"
                >
                  <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
                    <Send class="h-4 w-4" />
                  </div>
                  <div class="min-w-0">
                    <p class="truncate font-semibold">Đăng ngay</p>
                    <p class="truncate text-[10px] opacity-80">Gửi tức thì ngay lập tức</p>
                  </div>
                </button>
              </div>

              <!-- Sub-form: Native Schedule (Single OR Batch Multi-Slot) -->
              <div v-if="dispatchMode === 'native_schedule'" class="space-y-3 text-xs">
                <!-- Sub-mode toggle -->
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="inline-flex rounded-xl bg-slate-950/90 p-1 text-[11px] font-semibold">
                    <button
                      type="button"
                      class="flex items-center gap-1.5 rounded-lg px-3 py-1 transition"
                      :class="
                        nativeSubMode === 'single'
                          ? 'bg-slate-800 text-white shadow'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="nativeSubMode = 'single'"
                    >
                      <Clock class="h-3.5 w-3.5 text-sky-400" />
                      <span>1 khung giờ</span>
                    </button>
                    <button
                      type="button"
                      class="flex items-center gap-1.5 rounded-lg px-3 py-1 transition"
                      :class="
                        nativeSubMode === 'batch'
                          ? 'bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-500/40'
                          : 'text-slate-400 hover:text-slate-200'
                      "
                      @click="nativeSubMode = 'batch'"
                    >
                      <Layers class="h-3.5 w-3.5 text-sky-400" />
                      <span>Nhiều khung giờ (Nhiều ngày)</span>
                    </button>
                  </div>

                  <span
                    v-if="nativeSubMode === 'batch'"
                    class="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25"
                  >
                    Không cần Premium · Tắt máy bài vẫn tự đăng
                  </span>
                </div>

                <!-- Native Mode A: Single Slot -->
                <template v-if="nativeSubMode === 'single'">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-1 text-[11px] text-slate-400">Chọn nhanh:</span>
                    <button
                      v-for="p in quickNativePresets"
                      :key="p.id"
                      type="button"
                      class="rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-300"
                      @click="applyQuickNativeTime(p.id)"
                    >
                      {{ p.label }}
                    </button>
                  </div>

                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">
                        Ngày & Giờ đăng (giờ máy tính của bạn)
                      </label>
                      <input
                        v-model="nativeDateTime"
                        type="datetime-local"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">
                        Lặp lại Native Telegram (chỉ nick Premium)
                      </label>
                      <select
                        v-model.number="nativeRepeatSec"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                      >
                        <option :value="0">Không lặp (chỉ đăng 1 lần)</option>
                        <option :value="86400">Mỗi 24 giờ (Native Premium)</option>
                        <option :value="604800">Mỗi 7 ngày (Native Premium)</option>
                      </select>
                    </div>
                  </div>
                </template>

                <!-- Native Mode B: Batch Multi-Slot / Multi-Day -->
                <div v-else class="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <!-- Step 1: Daily Time Slots -->
                  <div class="space-y-2">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <label class="text-[11px] font-semibold text-slate-300">
                        1. Chọn các khung giờ trong ngày ({{ batchTimes.length }} giờ/ngày)
                      </label>
                      <div class="flex items-center gap-1.5">
                        <input
                          v-model="customBatchTime"
                          type="time"
                          class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          class="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25"
                          @click="addCustomBatchTime"
                        >
                          <Plus class="h-3 w-3" />
                          <span>Thêm giờ</span>
                        </button>
                      </div>
                    </div>

                    <div class="flex flex-wrap gap-1.5">
                      <button
                        v-for="t in batchPresetTimes"
                        :key="t"
                        type="button"
                        class="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition"
                        :class="
                          batchTimes.includes(t)
                            ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                        "
                        @click="toggleBatchTime(t)"
                      >
                        {{ t }}
                      </button>

                      <!-- Extra custom times not in preset list -->
                      <button
                        v-for="ct in batchTimes.filter((x) => !(batchPresetTimes as readonly string[]).includes(x))"
                        :key="ct"
                        type="button"
                        class="inline-flex items-center gap-1 rounded-lg border border-indigo-400/60 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200"
                        title="Bấm để bỏ khung giờ tuỳ chỉnh này"
                        @click="toggleBatchTime(ct)"
                      >
                        <span>{{ ct }}</span>
                        <X class="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  <!-- Step 2: Date Range & Jitter -->
                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Từ ngày</label>
                      <input
                        v-model="batchStartDate"
                        type="date"
                        class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>

                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Số ngày đẩy trước</label>
                      <input
                        v-model.number="batchDaysCount"
                        type="number"
                        min="1"
                        max="30"
                        class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                      />
                    </div>

                    <div>
                      <label class="mb-1 block text-[11px] text-slate-400">Lệch giờ tự nhiên</label>
                      <select
                        v-model.number="batchJitterMin"
                        class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                      >
                        <option :value="0">Đúng giờ chính xác (0 phút)</option>
                        <option :value="2">Ngẫu nhiên ± 2 phút</option>
                        <option :value="5">Ngẫu nhiên ± 5 phút</option>
                        <option :value="10">Ngẫu nhiên ± 10 phút</option>
                      </select>
                    </div>
                  </div>

                  <!-- Quick Day Count Presets -->
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-1 text-[11px] text-slate-400">Nhanh:</span>
                    <button
                      v-for="dp in batchDayPresets"
                      :key="dp.days"
                      type="button"
                      class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                      :class="
                        batchDaysCount === dp.days
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      "
                      @click="batchDaysCount = dp.days"
                    >
                      {{ dp.label }}
                    </button>
                  </div>

                  <!-- Step 3: Live Generated Slots Preview -->
                  <div class="space-y-2 border-t border-slate-800/80 pt-2.5">
                    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span class="text-slate-300">
                        Sẽ đẩy <b class="text-sky-300">{{ generatedBatchSlots.length }} khung giờ</b>
                        <template v-if="targets.length > 0">
                          × <b class="text-white">{{ targets.length }} nhóm</b> =
                          <b class="text-emerald-300">{{ totalBatchNativeJobs }} bài</b> lên Scheduled Messages
                        </template>
                      </span>
                      <button
                        v-if="excludedSlotKeys.length > 0"
                        type="button"
                        class="text-sky-400 hover:underline"
                        @click="restoreExcludedSlots"
                      >
                        Khôi phục {{ excludedSlotKeys.length }} khung giờ đã ẩn
                      </button>
                    </div>

                    <p
                      v-if="generatedBatchSlots.length > 90"
                      class="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300"
                    >
                      <AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>Telegram giới hạn tối đa <b>100 bài hẹn giờ</b> trên mỗi nhóm. Bạn đang chọn {{ generatedBatchSlots.length }} khung giờ/nhóm.</span>
                    </p>

                    <div
                      v-if="generatedBatchSlots.length === 0"
                      class="rounded-lg border border-dashed border-slate-800 py-3 text-center text-[11px] text-slate-500"
                    >
                      Chưa có khung giờ nào trong tương lai (các giờ đã qua hôm nay tự động được bỏ qua).
                    </div>

                    <div v-else class="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pr-1">
                      <span
                        v-for="slot in generatedBatchSlots"
                        :key="slot.key"
                        class="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-0.5 font-mono text-[10.5px] text-slate-200"
                      >
                        <span>{{ slot.label }}</span>
                        <button
                          type="button"
                          class="text-slate-500 hover:text-rose-400"
                          title="Bỏ khung giờ này"
                          @click="excludeBatchSlot(slot.key)"
                        >
                          <X class="h-3 w-3" />
                        </button>
                      </span>
                    </div>
                  </div>

                  <!-- Live Batch Dispatch Progress -->
                  <div
                    v-if="batchProgress"
                    class="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3"
                  >
                    <div class="flex items-center justify-between gap-2 text-[11px]">
                      <span class="flex items-center gap-1.5 font-semibold text-sky-200">
                        <Loader2 class="h-3.5 w-3.5 animate-spin text-sky-400" />
                        Đang đẩy {{ batchProgress.done }} / {{ batchProgress.total }} lịch hẹn lên Telegram
                        ({{ batchProgress.ok }} thành công{{ batchProgress.failed ? `, ${batchProgress.failed} lỗi` : '' }})
                      </span>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30"
                        @click="batchCancelRequested = true"
                      >
                        <StopCircle class="h-3 w-3" />
                        <span>Dừng</span>
                      </button>
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                      <div
                        class="h-full rounded-full bg-sky-400 transition-all duration-300"
                        :style="{ width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%` }"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <!-- Sub-form: Recurring / Multi-group Campaign -->
              <div v-if="dispatchMode === 'recurring_campaign'" class="space-y-3 text-xs">
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Tên lịch hẹn</label>
                    <input
                      v-model="campaignName"
                      type="text"
                      placeholder="VD: Đăng menu sáng các nhóm chợ"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Kiểu lịch</label>
                    <select
                      v-model="recurringType"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                    >
                      <option value="daily">Lặp hàng ngày theo khung giờ</option>
                      <option value="weekly">Lặp theo thứ trong tuần</option>
                      <option value="interval">Lặp định kỳ mỗi X phút</option>
                      <option value="once_multi">Hẹn 1 lần (nhiều nhóm có giãn cách)</option>
                    </select>
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div v-if="recurringType === 'daily' || recurringType === 'weekly'">
                    <label class="mb-1 block text-[11px] text-slate-400">Giờ đăng (VN UTC+7)</label>
                    <input
                      v-model="timeOfDay"
                      type="time"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                  <div v-else-if="recurringType === 'interval'">
                    <label class="mb-1 block text-[11px] text-slate-400">Lặp lại mỗi (phút)</label>
                    <input
                      v-model.number="intervalMinutes"
                      type="number"
                      min="5"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                  <div v-else>
                    <label class="mb-1 block text-[11px] text-slate-400">Ngày & Giờ chạy</label>
                    <input
                      v-model="onceMultiDateTime"
                      type="datetime-local"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>

                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Giãn cách tối thiểu (giây)</label>
                    <input
                      v-model.number="delayMinSec"
                      type="number"
                      min="2"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">Giãn cách tối đa (giây)</label>
                    <input
                      v-model.number="delayMaxSec"
                      type="number"
                      min="2"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                </div>

                <div v-if="recurringType === 'weekly'">
                  <label class="mb-1.5 block text-[11px] text-slate-400">Chọn các ngày trong tuần</label>
                  <div class="flex flex-wrap gap-1.5">
                    <button
                      v-for="d in weekDays"
                      :key="d.val"
                      type="button"
                      class="rounded-lg px-3 py-1.5 font-semibold transition"
                      :class="
                        daysOfWeek.includes(d.val)
                          ? 'bg-sky-500 text-white shadow-sm shadow-sky-500/20'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      "
                      @click="toggleDay(d.val)"
                    >
                      {{ d.label }}
                    </button>
                  </div>
                </div>
              </div>

              <!-- Sub-form: Immediate Send with Anti-Spam Pacing Delay -->
              <div
                v-if="dispatchMode === 'now'"
                class="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-300"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2 font-semibold text-white">
                    <Shield class="h-4 w-4 shrink-0 text-amber-400" />
                    <span>Giãn cách gửi giữa các nhóm (chống spam / FloodWait)</span>
                  </div>
                  <span
                    v-if="nowEstimatedDurationLabel"
                    class="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-300"
                  >
                    {{ nowEstimatedDurationLabel }}
                  </span>
                </div>

                <!-- Quick Anti-Spam Pacing Presets -->
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="mr-0.5 text-[11px] text-slate-400">Mức sẵn:</span>
                  <button
                    v-for="p in nowDelayPresets"
                    :key="p.label"
                    type="button"
                    class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition"
                    :class="
                      nowDelayMinSec === p.min && nowDelayMaxSec === p.max
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    "
                    @click="nowDelayMinSec = p.min; nowDelayMaxSec = p.max"
                  >
                    {{ p.label }}
                  </button>
                </div>

                <!-- Custom Min / Max Delay Inputs -->
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">
                      Cách nhau tối thiểu (giây)
                    </label>
                    <input
                      v-model.number="nowDelayMinSec"
                      type="number"
                      min="0"
                      max="600"
                      class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label class="mb-1 block text-[11px] text-slate-400">
                      Cách nhau tối đa (giây — ngẫu nhiên tự nhiên)
                    </label>
                    <input
                      v-model.number="nowDelayMaxSec"
                      type="number"
                      min="0"
                      max="900"
                      class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <p class="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-400">
                  <Info class="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>
                    Khi đăng tới <b class="text-slate-200">{{ targets.length }} đích</b>, hệ thống sẽ chờ ngẫu nhiên từ
                    <b class="text-amber-300">{{ nowDelayMinSec }}–{{ Math.max(nowDelayMinSec, nowDelayMaxSec) }} giây</b> sau mỗi nhóm để tránh bị Telegram đánh dấu spam.
                  </span>
                </p>

                <!-- Live Immediate Send Progress Bar + Countdown + Cancel -->
                <div
                  v-if="nowSendProgress"
                  class="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3"
                >
                  <div class="flex items-center justify-between gap-2 text-[11px]">
                    <span class="flex min-w-0 items-center gap-1.5 font-semibold text-amber-200">
                      <Loader2 class="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                      <span class="truncate">
                        Đã gửi {{ nowSendProgress.done }}/{{ nowSendProgress.total }}
                        ({{ nowSendProgress.ok }} thành công{{ nowSendProgress.failed ? `, ${nowSendProgress.failed} lỗi` : '' }})
                        <template v-if="nowSendProgress.waitingSec > 0">
                          · Chờ {{ nowSendProgress.waitingSec }}s trước khi gửi tiếp "{{ nowSendProgress.currentTitle }}"
                        </template>
                        <template v-else-if="nowSendProgress.currentTitle">
                          · Đang gửi tới "{{ nowSendProgress.currentTitle }}"...
                        </template>
                      </span>
                    </span>
                    <button
                      type="button"
                      class="inline-flex shrink-0 items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1 text-[10.5px] font-semibold text-rose-300 hover:bg-rose-500/30"
                      @click="nowCancelRequested = true"
                    >
                      <StopCircle class="h-3 w-3" />
                      <span>Dừng</span>
                    </button>
                  </div>
                  <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                    <div
                      class="h-full rounded-full bg-amber-400 transition-all duration-300"
                      :style="{
                        width: `${Math.round((nowSendProgress.done / Math.max(1, nowSendProgress.total)) * 100)}%`,
                      }"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Right Inspector Resizer + Docked Panel (xl+, Slide-over on < xl) -->
        <PaneResizer
          v-if="inspectorOpen"
          v-model="layoutStore.composerInspectorWidth"
          side="left"
          breakpoint="xl"
          :min="280"
          :max="580"
          :default-width="LAYOUT_DEFAULTS.composerInspectorWidth"
          :collapse-threshold="200"
          tooltip="Kéo đổi rộng khung Xem trước / Bài mẫu · Kéo sát phải để ẩn · Nhấn đúp để mặc định"
          @collapse="inspectorOpen = false"
        />
        <aside
          v-if="inspectorOpen"
          :style="layoutStore.isXl ? { width: `${layoutStore.composerInspectorWidth}px` } : undefined"
          class="hidden h-full shrink-0 flex-col border-l border-slate-800 bg-slate-900/50 xl:flex"
          :class="layoutStore.isResizing ? '' : 'transition-[width] duration-150'"
        >
          <!-- Segmented Switcher: Preview | Templates -->
          <div class="shrink-0 border-b border-slate-800 p-2.5">
            <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="
                  inspectorTab === 'preview'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="inspectorTab = 'preview'"
              >
                <Eye class="h-3.5 w-3.5 text-sky-400" />
                <span>Xem trước</span>
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
                :class="
                  inspectorTab === 'templates'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="inspectorTab = 'templates'"
              >
                <FileText class="h-3.5 w-3.5 text-sky-400" />
                <span>Bài mẫu ({{ schedulesStore.templates.length }})</span>
              </button>
            </div>
          </div>

          <!-- Tab 1: Live Telegram Preview -->
          <div v-if="inspectorTab === 'preview'" class="min-h-0 flex-1">
            <TelegramPreview
              :html="html"
              :attachments="attachments"
              :sender-account-id="previewSender?.id"
              :sender-name="previewSender?.nick"
              :sender-color="previewSender?.color"
              :sender-has-photo="previewSender?.hasPhoto"
              :target-chat-id="primaryTarget?.chatId"
              :target-title="primaryTarget?.chatTitle"
              :target-topic="primaryTarget?.topicTitle"
              :link-preview="linkPreview"
              :silent="silent"
              :invert-media="invertMedia"
              :scheduled-label="previewScheduleLabel"
              :full-height="true"
            />
          </div>

          <!-- Tab 2: Templates Library -->
          <div v-else class="flex min-h-0 flex-1 flex-col">
            <div class="border-b border-slate-800 p-3">
              <div class="relative">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  v-model="templateSearch"
                  type="text"
                  placeholder="Tìm kiếm bài mẫu..."
                  class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div class="flex-1 space-y-2 overflow-y-auto p-3">
              <div
                v-if="filteredTemplates.length === 0"
                class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500"
              >
                <FileText class="mx-auto mb-2 h-7 w-7 opacity-40" />
                <p class="font-medium text-slate-400">Chưa có bài mẫu nào</p>
                <p class="mt-1">Bấm <b>Lưu mẫu</b> ở thanh trên để lưu bài dùng lại nhiều lần.</p>
              </div>

              <div
                v-for="tpl in filteredTemplates"
                :key="tpl.id"
                class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs transition hover:border-slate-700"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <p class="truncate font-semibold text-slate-100">{{ tpl.title }}</p>
                    <p class="mt-0.5 text-[10px] text-slate-400">
                      {{ tpl.category }} · {{ tpl.attachments?.length || 0 }} media
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/25"
                      @click="loadTemplate(tpl)"
                    >
                      <Check class="h-3 w-3" />
                      <span>Dùng</span>
                    </button>
                    <button
                      type="button"
                      class="rounded-lg p-1 text-slate-500 transition hover:bg-slate-800 hover:text-rose-400"
                      title="Xoá bài mẫu"
                      @click="schedulesStore.deleteTemplate(tpl.id)"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p
                  v-if="extractPlainText(tpl.html)"
                  class="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-400"
                >
                  {{ extractPlainText(tpl.html) }}
                </p>
              </div>
            </div>
          </div>
        </aside>

        <!-- Mobile / Compact (< xl) Slide-Over Inspector -->
        <div
          v-if="mobileInspectorOpen"
          class="fixed inset-0 z-40 flex justify-end bg-black/65 backdrop-blur-xs xl:hidden"
          @click.self="mobileInspectorOpen = false"
        >
          <div class="flex h-full w-[380px] max-w-[92vw] flex-col border-l border-slate-700 bg-slate-900 shadow-2xl">
            <div class="flex items-center justify-between gap-2 border-b border-slate-800 p-2.5">
              <div class="grid flex-1 grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold">
                <button
                  type="button"
                  class="rounded-lg py-1.5 transition"
                  :class="inspectorTab === 'preview' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                  @click="inspectorTab = 'preview'"
                >
                  Xem trước
                </button>
                <button
                  type="button"
                  class="rounded-lg py-1.5 transition"
                  :class="inspectorTab === 'templates' ? 'bg-slate-800 text-white' : 'text-slate-400'"
                  @click="inspectorTab = 'templates'"
                >
                  Bài mẫu ({{ schedulesStore.templates.length }})
                </button>
              </div>
              <button
                type="button"
                class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                @click="mobileInspectorOpen = false"
              >
                <X class="h-4 w-4" />
              </button>
            </div>

            <div v-if="inspectorTab === 'preview'" class="min-h-0 flex-1">
              <TelegramPreview
                :html="html"
                :attachments="attachments"
                :sender-account-id="previewSender?.id"
                :sender-name="previewSender?.nick"
                :sender-color="previewSender?.color"
                :sender-has-photo="previewSender?.hasPhoto"
                :target-chat-id="primaryTarget?.chatId"
                :target-title="primaryTarget?.chatTitle"
                :target-topic="primaryTarget?.topicTitle"
                :link-preview="linkPreview"
                :silent="silent"
                :invert-media="invertMedia"
                :scheduled-label="previewScheduleLabel"
                :full-height="true"
              />
            </div>

            <div v-else class="flex min-h-0 flex-1 flex-col">
              <div class="border-b border-slate-800 p-3">
                <div class="relative">
                  <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    v-model="templateSearch"
                    type="text"
                    placeholder="Tìm kiếm bài mẫu..."
                    class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                  />
                </div>
              </div>
              <div class="flex-1 space-y-2 overflow-y-auto p-3">
                <div
                  v-if="filteredTemplates.length === 0"
                  class="py-10 text-center text-xs text-slate-500"
                >
                  Chưa có bài mẫu nào.
                </div>
                <div
                  v-for="tpl in filteredTemplates"
                  :key="tpl.id"
                  class="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                >
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <p class="truncate font-semibold text-slate-100">{{ tpl.title }}</p>
                      <p class="mt-0.5 text-[10px] text-slate-400">
                        {{ tpl.category }} · {{ tpl.attachments?.length || 0 }} media
                      </p>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25"
                        @click="loadTemplate(tpl)"
                      >
                        <Check class="h-3 w-3" />
                        <span>Dùng</span>
                      </button>
                      <button
                        type="button"
                        class="rounded-lg p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                        title="Xoá bài mẫu"
                        @click="schedulesStore.deleteTemplate(tpl.id)"
                      >
                        <Trash2 class="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p
                    v-if="extractPlainText(tpl.html)"
                    class="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-400"
                  >
                    {{ extractPlainText(tpl.html) }}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Sticky Bottom Dispatch Dock (mirrors ChatWindow composer dock) -->
      <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-3.5 py-2.5 lg:gap-3 lg:px-5 lg:py-3">
        <div class="flex min-w-0 flex-wrap items-center gap-3 text-xs">
          <div
            v-if="isOverLimit"
            class="flex items-center gap-1.5 font-semibold text-rose-400"
          >
            <AlertCircle class="h-4 w-4 shrink-0" />
            <span>Vượt quá giới hạn {{ charLimit }} ký tự ({{ plainLength }}/{{ charLimit }})</span>
          </div>
          <template v-else>
            <span
              class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-semibold"
              :class="
                targets.length > 0
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              "
            >
              <Check v-if="targets.length > 0" class="h-3.5 w-3.5" />
              <AlertCircle v-else class="h-3.5 w-3.5" />
              <span>
                {{
                  targets.length > 0
                    ? `Sẵn sàng gửi tới ${targets.length} đích (${uniqueAccountCount} nick)`
                    : 'Hãy tích chọn nhóm đích ở cột giữa'
                }}
              </span>
            </span>
            <span v-if="previewScheduleLabel" class="hidden truncate text-slate-400 md:inline">
              · {{ previewScheduleLabel }}
            </span>
          </template>
        </div>

        <button
          type="button"
          :disabled="submitting || isOverLimit"
          class="flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold text-white shadow-lg transition disabled:opacity-45"
          :class="
            dispatchMode === 'recurring_campaign'
              ? 'bg-emerald-500 shadow-emerald-500/20 hover:bg-emerald-400'
              : dispatchMode === 'now'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 hover:bg-amber-400'
                : 'bg-sky-500 shadow-sky-500/20 hover:bg-sky-400'
          "
          @click="handleSubmit"
        >
          <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
          <CalendarClock v-else-if="dispatchMode !== 'now'" class="h-4 w-4" />
          <Send v-else class="h-4 w-4" />
          <span v-if="dispatchMode === 'now'">
            {{
              nowSendProgress
                ? nowSendProgress.waitingSec > 0
                  ? `Đang chờ ${nowSendProgress.waitingSec}s (${nowSendProgress.done}/${nowSendProgress.total})`
                  : `Đang gửi ${nowSendProgress.done}/${nowSendProgress.total}...`
                : `Đăng ngay${targets.length > 0 ? ` (${targets.length})` : ''}`
            }}
          </span>
          <span v-else-if="dispatchMode === 'native_schedule' && nativeSubMode === 'batch'">
            {{
              batchProgress
                ? `Đang đẩy ${batchProgress.done}/${batchProgress.total}...`
                : `Đẩy ${totalBatchNativeJobs || generatedBatchSlots.length} lịch lên Telegram`
            }}
          </span>
          <span v-else-if="dispatchMode === 'native_schedule'">
            Đẩy lịch lên Telegram{{ targets.length > 0 ? ` (${targets.length})` : '' }}
          </span>
          <span v-else>
            Lưu & Kích hoạt lịch{{ targets.length > 0 ? ` (${targets.length})` : '' }}
          </span>
        </button>
      </footer>
    </section>
  </div>
</template>

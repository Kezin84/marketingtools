<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  CornerDownRight,
  Crown,
  Edit3,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Shuffle,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Users,
  Workflow,
  X,
  Zap,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import PlaybookStepEditor from '@/components/playbooks/PlaybookStepEditor.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useToastStore } from '@/stores/toast';
import type {
  PlaybookRunDoc,
  PlaybookStepDef,
  PlaybookStepType,
  PlaybookTemplateDoc,
} from '@/types';

const accountsStore = useAccountsStore();
const playbooksStore = usePlaybooksStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const activeTab = ref<'runs' | 'templates'>('templates');
const runFilter = ref<'all' | 'active' | 'awaiting' | 'done'>('all');
const busyRunId = ref<string | null>(null);
const bulkBusy = ref(false);
const expandedRunIds = ref<string[]>([]);

const nowTick = ref(Date.now());
let tickTimer: number | null = null;

onMounted(() => {
  playbooksStore.start();
  tickTimer = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
});

onBeforeUnmount(() => {
  if (tickTimer) window.clearInterval(tickTimer);
});

const STEP_TYPE_OPTIONS: Array<{
  type: PlaybookStepType;
  label: string;
  desc: string;
  badgeColor: string;
}> = [
  { type: 'health_check', label: 'Kiểm tra sức khỏe', desc: 'Check @SpamBot + tự cập nhật Thường/Premium', badgeColor: 'bg-emerald-500/20 text-emerald-300' },
  { type: 'warm_up', label: 'Nuôi nick (Warm-up)', desc: 'Đọc hội thoại & xem Story tạo hành vi thật', badgeColor: 'bg-teal-500/20 text-teal-300' },
  { type: 'update_profile', label: 'Cập nhật hồ sơ', desc: 'Đổi Avatar, tên, @username, Bio (hỗ trợ Spintax)', badgeColor: 'bg-indigo-500/20 text-indigo-300' },
  { type: 'post_story', label: 'Đăng Story', desc: 'Chung / Kho xoay vòng / Riêng từng acc + khung 9:16 + Toolkit', badgeColor: 'bg-fuchsia-500/20 text-fuchsia-300' },
  { type: 'post_group', label: 'Đăng bài nhóm', desc: 'Chọn từ nhóm đã đồng bộ + Forum Topic + nhiều ảnh + delay', badgeColor: 'bg-sky-500/20 text-sky-300' },
  { type: 'seeding_link', label: 'Tương tác Link', desc: 'Link bài / nhóm / mời riêng + 12 emoji + cmt xoay vòng', badgeColor: 'bg-rose-500/20 text-rose-300' },
  { type: 'wait', label: 'Nghỉ / Chờ lịch', desc: 'Phút cố định, khoảng ngẫu nhiên Min–Max hoặc tới giờ cố định', badgeColor: 'bg-amber-500/20 text-amber-300' },
  { type: 'manual_sop', label: 'Checklist tay (SOP)', desc: 'Danh sách việc cần tick hoàn thành từng mục bằng tay', badgeColor: 'bg-slate-700 text-slate-200' },
];

function getStepMeta(type: PlaybookStepType) {
  return STEP_TYPE_OPTIONS.find((x) => x.type === type) || STEP_TYPE_OPTIONS[0];
}

function describeStepScope(step: PlaybookStepDef): { label: string; tone: 'include' | 'exclude' } | null {
  const mode = step.accountScopeMode || 'all';
  const ids = Array.isArray(step.accountScopeIds) ? step.accountScopeIds : [];
  if (mode === 'all') return null;
  const names = ids
    .slice(0, 2)
    .map((id) => accountsStore.getAccountById(id)?.nick || id)
    .join(', ');
  const more = ids.length > 2 ? ` +${ids.length - 2}` : '';
  if (mode === 'include') {
    return {
      tone: 'include',
      label: ids.length > 0 ? `Chỉ ${ids.length} nick (${names}${more})` : 'Chỉ định nick (chưa chọn)',
    };
  }
  return {
    tone: 'exclude',
    label: ids.length > 0 ? `Trừ ${ids.length} nick (${names}${more})` : 'Trừ nick (chưa chọn)',
  };
}

function doesStepApplyToAccount(step: PlaybookStepDef, accountId: string): boolean {
  const mode = step.accountScopeMode || 'all';
  const ids = Array.isArray(step.accountScopeIds) ? step.accountScopeIds : [];
  if (mode === 'include') return ids.includes(accountId);
  if (mode === 'exclude') return !ids.includes(accountId);
  return true;
}

function toggleStepScopeAccount(step: PlaybookStepDef, accId: string) {
  const cur = Array.isArray(step.accountScopeIds) ? [...step.accountScopeIds] : [];
  if (cur.includes(accId)) {
    step.accountScopeIds = cur.filter((id) => id !== accId);
  } else {
    step.accountScopeIds = [...cur, accId];
  }
}

function describeStepConfig(step: PlaybookStepDef, scopedAccountId?: string): string {
  const cfg = step.config || {};
  if (step.type === 'health_check') {
    return cfg.autoPauseOnRestrict !== false
      ? 'Check @SpamBot · tự tạm dừng nếu hạn chế'
      : 'Check @SpamBot + đồng bộ Premium';
  }
  if (step.type === 'warm_up') {
    return `Đọc ${cfg.warmUpReadDialogsCount ?? 3} chat · xem ${cfg.warmUpViewStoriesCount ?? 3} Story${cfg.warmUpReactStories ? ' + ❤️' : ''}`;
  }
  if (step.type === 'update_profile') {
    const parts: string[] = [];
    if (cfg.avatarMedia?.filename) parts.push('đổi Avatar');
    if (cfg.firstName || cfg.lastName) parts.push(`tên "${[cfg.firstName, cfg.lastName].filter(Boolean).join(' ')}"`);
    if (cfg.username) parts.push(`@${cfg.username.replace(/^@+/, '')}`);
    if (cfg.bio) parts.push('cập nhật Bio');
    return parts.length > 0 ? parts.join(' · ') : 'Chưa điền thông tin hồ sơ mới';
  }
  if (step.type === 'post_story') {
    const mode = cfg.storyContentMode || 'shared';
    if (mode === 'pool') {
      return `Kho xoay ${cfg.storyMediaPool?.length || 0} media · ${cfg.storyPrivacy || 'all'} · ${cfg.storyPeriodHours || 24}h`;
    }
    if (mode === 'per_account') {
      const count = Object.values(cfg.storyPerAccountContent || {}).filter((x) => x?.media?.filename).length;
      if (scopedAccountId) {
        const own = cfg.storyPerAccountContent?.[scopedAccountId]?.media;
        return own?.filename
          ? `Ảnh riêng: ${own.originalName} · ${cfg.storyPrivacy || 'all'}`
          : cfg.storyMedia?.filename
            ? `Ảnh chung: ${cfg.storyMedia.originalName}`
            : 'Chưa gắn ảnh/video Story';
      }
      return `Riêng từng acc (${count} acc đã gắn ảnh) · ${cfg.storyPrivacy || 'all'}`;
    }
    return cfg.storyMedia?.filename
      ? `${cfg.storyMedia.originalName} · ${cfg.storyPrivacy || 'all'} · ${cfg.storyPeriodHours || 24}h`
      : 'Chưa gắn ảnh/video Story';
  }
  if (step.type === 'post_group') {
    const isPerAcc = cfg.postContentMode === 'per_account';
    const applyAllAcc = !isPerAcc && Boolean(cfg.postTargetsApplyToAllAccounts);
    const structured = (cfg.postTargets || []).filter(
      (t) => applyAllAcc || !scopedAccountId || !t.accountId || t.accountId === scopedAccountId
    );
    const manual = (cfg.postTargetChats || []).filter(Boolean);
    const totalTargets = structured.length + manual.length;
    const attCount = (cfg.postAttachments || []).length;
    const mode = cfg.postDispatchMode || 'now';
    const scriptCount = Array.isArray(cfg.postScriptPosts) ? cfg.postScriptPosts.length : 0;
    const perAccConfigured = isPerAcc
      ? Object.values(cfg.postPerAccountContent || {}).filter(
          (ov) =>
            Boolean(
              (ov?.html || '').trim() ||
                (ov?.attachments?.length || 0) > 0 ||
                (ov?.scriptPosts?.length || 0) > 0
            )
        ).length
      : 0;
    const recurringSlotsText =
      Array.isArray(cfg.postTimeSlots) && cfg.postTimeSlots.length > 1
        ? `${cfg.postTimeSlots.length} khung giờ`
        : cfg.postTimeOfDay || '08:30';
    const endSuffix = cfg.postEndDate ? ` → ${cfg.postEndDate}` : '';
    const modeLabel =
      mode === 'native_schedule'
        ? cfg.postNativeSubMode === 'batch'
          ? `Telegram Native (${cfg.postBatchTimeMode === 'interval' ? `lặp ${cfg.postBatchRepeatStepMinutes || 120}p` : `${(cfg.postBatchTimes || []).length || 4} giờ`} × ${cfg.postBatchDaysCount || 3} ngày)`
          : `Telegram Native${cfg.postNativeDateTime ? ` (${cfg.postNativeDateTime.replace('T', ' ')})` : ''}`
        : mode === 'recurring_campaign'
          ? cfg.postRecurringType === 'weekly'
            ? `Lịch tuần (${recurringSlotsText}${endSuffix})`
            : cfg.postRecurringType === 'interval'
              ? `Lặp mỗi ${cfg.postIntervalMinutes || 120}p${endSuffix}`
              : cfg.postRecurringType === 'once_multi'
                ? 'Hẹn 1 lần đa nhóm'
                : `Lặp hàng ngày (${recurringSlotsText}${endSuffix})`
          : `Đăng ngay · nghỉ ${cfg.postDelayMinSec ?? 25}–${cfg.postDelayMaxSec ?? 55}s`;
    const parts = [
      isPerAcc && !scopedAccountId ? `Riêng từng nick (${perAccConfigured} nick)` : null,
      !isPerAcc && scriptCount > 1 ? `Kịch bản ${scriptCount} bài` : null,
      totalTargets > 0
        ? `${totalTargets} nhóm đích${applyAllAcc && !scopedAccountId ? ' (áp mọi acc)' : ''}`
        : 'Chưa chọn nhóm đích',
      attCount > 0 ? `${attCount} ảnh/tệp` : null,
      modeLabel,
    ].filter(Boolean);
    return parts.join(' · ');
  }
  if (step.type === 'seeding_link') {
    const modeLabel =
      cfg.seedingActionMode === 'react'
        ? 'Chỉ thả React'
        : cfg.seedingActionMode === 'comment'
          ? 'Chỉ Bình luận'
          : 'React + Cmt';
    const emojis = (cfg.seedingReactionEmojis || ['👍', '❤️', '🔥']).slice(0, 4).join('');
    if (cfg.seedingLinkSource === 'from_batch_post') {
      return `Auto-Link bài vừa đăng · ${modeLabel}${cfg.seedingActionMode !== 'comment' ? ` (${emojis})` : ''}`;
    }
    if (!cfg.seedingLinkUrl?.trim()) return 'Chưa dán Link Telegram';
    return `${cfg.seedingLinkUrl.replace(/^https?:\/\//, '')} · ${modeLabel}${cfg.seedingActionMode !== 'comment' ? ` (${emojis})` : ''}`;
  }
  if (step.type === 'wait') {
    if (cfg.waitUntilTime) return `Chờ tới ${cfg.waitUntilTime} (giờ VN)`;
    if (Number(cfg.waitMinMinutes) > 0 && Number(cfg.waitMaxMinutes) > 0) {
      return `Nghỉ ngẫu nhiên ${cfg.waitMinMinutes}–${cfg.waitMaxMinutes} phút`;
    }
    return `Nghỉ ${cfg.waitMinutes ?? 30} phút`;
  }
  const totalSop = (cfg.sopChecklist || []).length;
  const doneSop = (cfg.sopCheckedIndices || []).length;
  return totalSop > 0 ? `Checklist ${doneSop}/${totalSop} mục` : 'Checklist làm tay';
}

const filteredRuns = computed(() => {
  return playbooksStore.runs.filter((r) => {
    if (runFilter.value === 'active') return r.status === 'running' || r.status === 'paused';
    if (runFilter.value === 'awaiting') return r.status === 'awaiting_approval';
    if (runFilter.value === 'done') return r.status === 'completed' || r.status === 'cancelled' || r.status === 'failed';
    return true;
  });
});

const pausedRunCount = computed(
  () => playbooksStore.runs.filter((r) => r.status === 'paused').length
);

function isRunExpanded(runId: string): boolean {
  return expandedRunIds.value.includes(runId);
}

function toggleRunExpanded(runId: string) {
  if (expandedRunIds.value.includes(runId)) {
    expandedRunIds.value = expandedRunIds.value.filter((id) => id !== runId);
  } else {
    expandedRunIds.value = [...expandedRunIds.value, runId];
  }
}

/* ==================== TEMPLATE BUILDER MODAL (FULLSCREEN 2-COLUMN STUDIO) ==================== */
const builderOpen = ref(false);
const savingTemplate = ref(false);
const selectedBuilderKey = ref<string>('__general__');
const activeBuilderEditorRef = ref<InstanceType<typeof PlaybookStepEditor> | null>(null);

const builderForm = reactive<{
  id: string;
  name: string;
  description: string;
  category: 'warmup' | 'daily' | 'campaign' | 'custom';
  defaultAccountStaggerMinSec: number;
  defaultAccountStaggerMaxSec: number;
  activeHourStart: number;
  activeHourEnd: number;
  steps: PlaybookStepDef[];
}>({
  id: '',
  name: '',
  description: '',
  category: 'custom',
  defaultAccountStaggerMinSec: 60,
  defaultAccountStaggerMaxSec: 180,
  activeHourStart: 8,
  activeHourEnd: 22,
  steps: [],
});

const selectedBuilderStepIndex = computed(() =>
  builderForm.steps.findIndex((s) => s.id === selectedBuilderKey.value)
);

const selectedBuilderStep = computed<PlaybookStepDef | null>(() => {
  const idx = selectedBuilderStepIndex.value;
  return idx >= 0 ? builderForm.steps[idx] : null;
});

async function selectBuilderItem(key: string) {
  if (key === selectedBuilderKey.value) return;
  if (activeBuilderEditorRef.value?.flushPendingStoryFrame) {
    await activeBuilderEditorRef.value.flushPendingStoryFrame();
  }
  selectedBuilderKey.value = key;
}

function createDefaultStep(type: PlaybookStepType): PlaybookStepDef {
  const meta = getStepMeta(type);
  const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const base: PlaybookStepDef = {
    id,
    title: meta.label,
    description: meta.desc,
    type,
    executionMode: type === 'manual_sop' ? 'manual' : 'auto',
    accountScopeMode: 'all',
    accountScopeIds: [],
    delayAfterMinSec: 25,
    delayAfterMaxSec: 65,
    config: {},
  };
  if (type === 'health_check') base.config = { autoPauseOnRestrict: true };
  if (type === 'warm_up') {
    base.config = { warmUpReadDialogsCount: 3, warmUpViewStoriesCount: 4, warmUpReactStories: false };
  }
  if (type === 'update_profile') {
    base.config = { firstName: '', lastName: '', username: '', bio: '', avatarMedia: null };
  }
  if (type === 'post_story') {
    base.config = {
      storyContentMode: 'shared',
      storyMedia: null,
      storyMediaPool: [],
      storyPoolStrategy: 'round_robin',
      storyPerAccountContent: {},
      storyCaptionHtml: '',
      storyPrivacy: 'all',
      storyPeriodHours: 24,
      storyPinned: false,
      storyNoforwards: false,
      storyCtaUrl: '',
    };
  }
  if (type === 'post_group') {
    base.config = {
      postContentMode: 'shared',
      postPerAccountContent: {},
      postPerAccountFallback: 'shared',
      postHtml: '',
      postAttachments: [],
      postTargets: [],
      postTargetChats: [],
      postLinkPreview: true,
      postSilent: false,
      postInvertMedia: false,
      postDispatchMode: 'now',
      postNativeSubMode: 'single',
      postNativeRepeatSec: 0,
      postBatchTimes: ['08:30', '12:00', '18:00', '20:00'],
      postBatchDaysCount: 3,
      postBatchJitterMin: 0,
      postExcludedSlotKeys: [],
      postRecurringType: 'daily',
      postTimeOfDay: '08:30',
      postDaysOfWeek: [1, 2, 3, 4, 5],
      postIntervalMinutes: 120,
      postDelayMinSec: 25,
      postDelayMaxSec: 55,
    };
  }
  if (type === 'seeding_link') {
    base.config = {
      seedingLinkSource: 'fixed',
      seedingSourceStepId: '',
      seedingWaitForSourceMaxMin: 30,
      seedingLinkUrl: '',
      seedingInviteLink: '',
      seedingActionMode: 'both',
      seedingReactionEmojis: ['👍', '❤️', '🔥'],
      seedingReactionStrategy: 'random',
      seedingComments: ['{Bài viết hữu ích quá|Thông tin rất chi tiết}!'],
      seedingCommentStrategy: 'unique_round_robin',
      seedingAutoJoin: true,
      seedingSimulateTyping: true,
    };
  }
  if (type === 'wait') base.config = { waitMinutes: 30, waitUntilTime: '' };
  if (type === 'manual_sop') {
    base.config = {
      sopChecklist: ['Kiểm tra lại thông tin trước khi qua bước tiếp'],
      sopCheckedIndices: [],
    };
  }
  return base;
}

function openCreateTemplate() {
  builderForm.id = '';
  builderForm.name = '';
  builderForm.description = '';
  builderForm.category = 'custom';
  builderForm.defaultAccountStaggerMinSec = 60;
  builderForm.defaultAccountStaggerMaxSec = 180;
  builderForm.activeHourStart = 8;
  builderForm.activeHourEnd = 22;
  const s1 = createDefaultStep('health_check');
  const s2 = createDefaultStep('post_story');
  builderForm.steps = [s1, s2];
  selectedBuilderKey.value = s2.id;
  builderOpen.value = true;
}

function openEditTemplate(tpl: PlaybookTemplateDoc, asDuplicate = false) {
  builderForm.id = asDuplicate ? '' : tpl.id;
  builderForm.name = asDuplicate ? `${tpl.name} (Bản sao)` : tpl.name;
  builderForm.description = tpl.description;
  builderForm.category = asDuplicate ? 'custom' : tpl.category;
  builderForm.defaultAccountStaggerMinSec = tpl.defaultAccountStaggerMinSec || 60;
  builderForm.defaultAccountStaggerMaxSec = tpl.defaultAccountStaggerMaxSec || 180;
  builderForm.activeHourStart = tpl.activeHourStart ?? 8;
  builderForm.activeHourEnd = tpl.activeHourEnd ?? 22;
  builderForm.steps = JSON.parse(JSON.stringify(tpl.steps || [])) as PlaybookStepDef[];
  selectedBuilderKey.value = builderForm.steps[0]?.id || '__general__';
  builderOpen.value = true;
}

async function addBuilderStep(type: PlaybookStepType) {
  if (activeBuilderEditorRef.value?.flushPendingStoryFrame) {
    await activeBuilderEditorRef.value.flushPendingStoryFrame();
  }
  const st = createDefaultStep(type);
  builderForm.steps.push(st);
  selectedBuilderKey.value = st.id;
}

function duplicateBuilderStep(idx: number) {
  const src = builderForm.steps[idx];
  if (!src) return;
  const clone = JSON.parse(JSON.stringify(src)) as PlaybookStepDef;
  clone.id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  clone.title = `${clone.title} (Bản sao)`;
  builderForm.steps.splice(idx + 1, 0, clone);
  selectedBuilderKey.value = clone.id;
}

function moveBuilderStep(idx: number, dir: -1 | 1) {
  const next = idx + dir;
  if (next < 0 || next >= builderForm.steps.length) return;
  const arr = [...builderForm.steps];
  const [item] = arr.splice(idx, 1);
  arr.splice(next, 0, item);
  builderForm.steps = arr;
}

function removeBuilderStep(idx: number) {
  const removed = builderForm.steps[idx];
  builderForm.steps.splice(idx, 1);
  if (removed && selectedBuilderKey.value === removed.id) {
    selectedBuilderKey.value =
      builderForm.steps[Math.min(idx, builderForm.steps.length - 1)]?.id || '__general__';
  }
}

async function handleSaveTemplate() {
  if (!builderForm.name.trim()) {
    selectedBuilderKey.value = '__general__';
    toast.error('Hãy nhập tên kịch bản.');
    return;
  }
  if (builderForm.steps.length === 0) {
    toast.error('Kịch bản cần có ít nhất 1 bước.');
    return;
  }
  savingTemplate.value = true;
  try {
    if (activeBuilderEditorRef.value?.flushPendingStoryFrame) {
      await activeBuilderEditorRef.value.flushPendingStoryFrame();
    }
    await playbooksStore.saveTemplate({
      id: builderForm.id || undefined,
      name: builderForm.name.trim(),
      description: builderForm.description.trim(),
      category: builderForm.category,
      defaultAccountStaggerMinSec: Math.max(15, Number(builderForm.defaultAccountStaggerMinSec) || 60),
      defaultAccountStaggerMaxSec: Math.max(
        Number(builderForm.defaultAccountStaggerMinSec) || 60,
        Number(builderForm.defaultAccountStaggerMaxSec) || 180
      ),
      activeHourStart: builderForm.activeHourStart,
      activeHourEnd: builderForm.activeHourEnd,
      steps: builderForm.steps,
    });
    builderOpen.value = false;
    toast.success('Đã lưu kịch bản quy trình!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingTemplate.value = false;
  }
}

async function handleDeleteTemplate(tpl: PlaybookTemplateDoc) {
  const ok = await confirmModal.ask({
    title: `Xóa kịch bản "${tpl.name}"?`,
    message: 'Các phiên đang chạy sẵn sẽ không bị ảnh hưởng.',
    confirmText: 'Xóa',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await playbooksStore.deleteTemplate(tpl.id);
    toast.success('Đã xóa kịch bản.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

/* ==================== LIVE RUN STEP EDITOR MODAL ==================== */
const liveStepModal = reactive<{
  open: boolean;
  run: PlaybookRunDoc | null;
  stepIndex: number;
  draft: PlaybookStepDef | null;
  saving: boolean;
}>({
  open: false,
  run: null,
  stepIndex: 0,
  draft: null,
  saving: false,
});
const liveStepEditorRef = ref<InstanceType<typeof PlaybookStepEditor> | null>(null);

function openLiveStepEditor(run: PlaybookRunDoc, stepIndex: number) {
  const src = run.stepsSnapshot[stepIndex];
  if (!src) return;
  liveStepModal.run = run;
  liveStepModal.stepIndex = stepIndex;
  liveStepModal.draft = JSON.parse(JSON.stringify(src)) as PlaybookStepDef;
  liveStepModal.open = true;
}

async function switchLiveEditorStep(targetIndex: number) {
  if (!liveStepModal.run || targetIndex === liveStepModal.stepIndex) return;
  const latestRun =
    playbooksStore.runs.find((r) => r.id === liveStepModal.run!.id) || liveStepModal.run;
  const src = latestRun.stepsSnapshot[targetIndex];
  if (!src) return;
  liveStepModal.run = latestRun;
  liveStepModal.stepIndex = targetIndex;
  liveStepModal.draft = JSON.parse(JSON.stringify(src)) as PlaybookStepDef;
}

async function handleSaveLiveStep(runImmediately = false) {
  if (!liveStepModal.run || !liveStepModal.draft) return;
  liveStepModal.saving = true;
  try {
    if (liveStepEditorRef.value?.flushPendingStoryFrame) {
      await liveStepEditorRef.value.flushPendingStoryFrame();
    }
    await playbooksStore.updateRunStep(
      liveStepModal.run.id,
      liveStepModal.stepIndex,
      liveStepModal.draft,
      runImmediately
    );
    liveStepModal.open = false;
    toast.success(
      runImmediately
        ? `Đã lưu & chạy ngay bước ${liveStepModal.stepIndex + 1} cho ${liveStepModal.run.accountNick}!`
        : `Đã lưu cấu hình bước ${liveStepModal.stepIndex + 1} cho ${liveStepModal.run.accountNick}!`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    liveStepModal.saving = false;
  }
}

/* ==================== LAUNCH MODAL ==================== */
const launchModal = reactive<{
  open: boolean;
  template: PlaybookTemplateDoc | null;
  accountIds: string[];
  accountStaggerMinSec: number;
  accountStaggerMaxSec: number;
  activeHourStart: number;
  activeHourEnd: number;
  shuffleAccounts: boolean;
  startImmediately: boolean;
  launching: boolean;
}>({
  open: false,
  template: null,
  accountIds: [],
  accountStaggerMinSec: 60,
  accountStaggerMaxSec: 180,
  activeHourStart: 8,
  activeHourEnd: 22,
  shuffleAccounts: true,
  startImmediately: true,
  launching: false,
});

function extractTemplateConfiguredAccountIds(tpl: PlaybookTemplateDoc): string[] {
  const set = new Set<string>();
  const validIds = new Set(accountsStore.orderedAccounts.map((a) => a.id));
  for (const st of tpl.steps || []) {
    if (st.accountScopeMode === 'include') {
      for (const id of st.accountScopeIds || []) {
        if (validIds.has(id)) set.add(id);
      }
    }
    const cfg = st.config || {};
    if (st.type === 'post_group') {
      for (const t of cfg.postTargets || []) {
        if (t.accountId && validIds.has(t.accountId)) set.add(t.accountId);
      }
      if (cfg.postContentMode === 'per_account' && cfg.postPerAccountContent) {
        for (const [accId, ov] of Object.entries(cfg.postPerAccountContent)) {
          if (validIds.has(accId) && ((ov?.html || '').trim() || (ov?.attachments?.length || 0) > 0)) {
            set.add(accId);
          }
        }
      }
    }
    if (st.type === 'post_story' && cfg.storyContentMode === 'per_account' && cfg.storyPerAccountContent) {
      for (const [accId, ov] of Object.entries(cfg.storyPerAccountContent)) {
        if (validIds.has(accId) && ov?.media?.filename) set.add(accId);
      }
    }
  }
  return Array.from(set);
}

const launchTemplateRoleSteps = computed(() => {
  const tpl = launchModal.template;
  if (!tpl) return [];
  return tpl.steps
    .map((st, idx) => ({
      stepNumber: idx + 1,
      title: st.title,
      scope: describeStepScope(st),
      isAutoChain: st.type === 'seeding_link' && st.config?.seedingLinkSource === 'from_batch_post',
    }))
    .filter((x) => Boolean(x.scope) || x.isAutoChain);
});

const launchTemplateConfiguredIds = computed(() =>
  launchModal.template ? extractTemplateConfiguredAccountIds(launchModal.template) : []
);

function openLaunchModal(tpl: PlaybookTemplateDoc) {
  launchModal.template = tpl;
  const onlineIds = accountsStore.onlineAccounts.map((a) => a.id);
  const configuredIds = extractTemplateConfiguredAccountIds(tpl);
  const hasAllOrExcludeSteps = tpl.steps.some((s) => (s.accountScopeMode || 'all') !== 'include');
  // If every step is scoped to specific included accounts, pre-select only those configured accounts;
  // otherwise select online accounts + any referenced accounts so full role-based flows work seamlessly.
  if (configuredIds.length > 0 && !hasAllOrExcludeSteps) {
    launchModal.accountIds = configuredIds;
  } else {
    launchModal.accountIds = Array.from(new Set([...onlineIds, ...configuredIds]));
  }
  launchModal.accountStaggerMinSec = tpl.defaultAccountStaggerMinSec || 60;
  launchModal.accountStaggerMaxSec = tpl.defaultAccountStaggerMaxSec || 180;
  launchModal.activeHourStart = tpl.activeHourStart ?? 8;
  launchModal.activeHourEnd = tpl.activeHourEnd ?? 22;
  launchModal.shuffleAccounts = true;
  launchModal.startImmediately = true;
  launchModal.open = true;
}

function toggleLaunchAccount(accId: string) {
  if (launchModal.accountIds.includes(accId)) {
    launchModal.accountIds = launchModal.accountIds.filter((id) => id !== accId);
  } else {
    launchModal.accountIds = [...launchModal.accountIds, accId];
  }
}

async function handleConfirmLaunch() {
  if (!launchModal.template || launchModal.accountIds.length === 0) {
    toast.error('Hãy chọn ít nhất 1 tài khoản.');
    return;
  }
  launchModal.launching = true;
  try {
    const created = await playbooksStore.launchRuns({
      templateId: launchModal.template.id,
      accountIds: launchModal.accountIds,
      accountStaggerMinSec: Math.max(15, Number(launchModal.accountStaggerMinSec) || 60),
      accountStaggerMaxSec: Math.max(
        Number(launchModal.accountStaggerMinSec) || 60,
        Number(launchModal.accountStaggerMaxSec) || 180
      ),
      activeHourStart: launchModal.activeHourStart,
      activeHourEnd: launchModal.activeHourEnd,
      shuffleAccounts: launchModal.shuffleAccounts,
      startImmediately: launchModal.startImmediately,
    });
    launchModal.open = false;
    activeTab.value = 'runs';
    if (created[0]) {
      expandedRunIds.value = [created[0].id];
    }
    toast.success(
      `Đã kích hoạt kịch bản cho ${created.length} tài khoản (giãn cách ${launchModal.accountStaggerMinSec}–${launchModal.accountStaggerMaxSec}s/acc)!`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    launchModal.launching = false;
  }
}

/* ==================== RUN & BULK CONTROLS ==================== */
async function handleRunControl(
  run: PlaybookRunDoc,
  action:
    | 'approve_step'
    | 'run_step_now'
    | 'skip_step'
    | 'retry_step'
    | 'jump_to_step'
    | 'toggle_sop_check'
    | 'pause'
    | 'resume'
    | 'cancel'
    | 'delete',
  opts?: { stepIndex?: number; checkIndex?: number }
) {
  busyRunId.value = run.id;
  try {
    await playbooksStore.controlRun(run.id, action, opts);
    if (action === 'approve_step') toast.success(`Đã duyệt & chạy bước cho ${run.accountNick}!`);
    else if (action === 'run_step_now') toast.success(`Đã chạy ngay bước cho ${run.accountNick}!`);
    else if (action === 'jump_to_step' && opts?.stepIndex !== undefined) {
      toast.info(`Đã chuyển ${run.accountNick} tới bước ${opts.stepIndex + 1}.`);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyRunId.value = null;
  }
}

async function handleToggleStepExecutionMode(run: PlaybookRunDoc, stepIndex: number) {
  const st = run.stepsSnapshot[stepIndex];
  if (!st || st.type === 'manual_sop') return;
  const nextMode = st.executionMode === 'manual' ? 'auto' : 'manual';
  busyRunId.value = run.id;
  try {
    await playbooksStore.updateRunStep(run.id, stepIndex, { executionMode: nextMode }, false);
    toast.info(
      `Bước ${stepIndex + 1} (${run.accountNick}) đã đổi sang ${nextMode === 'auto' ? 'Tự động' : 'Chờ duyệt tay'}.`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyRunId.value = null;
  }
}

async function handleBulkAction(action: 'approve_all_waiting' | 'pause_all' | 'resume_all') {
  bulkBusy.value = true;
  try {
    const affected = await playbooksStore.bulkControlRuns(action, {
      staggerMinSec: 25,
      staggerMaxSec: 60,
    });
    if (action === 'approve_all_waiting') {
      toast.success(`Đã duyệt ${affected} acc (tự xếp giãn cách an toàn 25–60s giữa từng acc)!`);
    } else if (action === 'pause_all') {
      toast.info(`Đã tạm dừng ${affected} phiên chạy.`);
    } else {
      toast.success(`Đã tiếp tục ${affected} phiên chạy (có giãn cách an toàn).`);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    bulkBusy.value = false;
  }
}

function formatCountdown(targetTs?: number | null): string {
  if (!targetTs) return '';
  const diff = Math.max(0, Math.ceil((targetTs - nowTick.value) / 1000));
  if (diff <= 0) return 'Sắp chạy...';
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  if (h > 0) return `${h}g ${m}p`;
  return m > 0 ? `${m}p ${s}s` : `${s}s`;
}

function formatTime(ts?: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden bg-slate-950 text-slate-100">
    <!-- Header -->
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-900/90 px-4 py-3 sm:px-6">
      <div>
        <div class="flex items-center gap-2">
          <Workflow class="h-5 w-5 text-sky-400" />
          <h2 class="text-base font-bold text-white">Kịch bản quy trình đa Account</h2>
          <span
            v-if="playbooksStore.awaitingApprovalCount > 0"
            class="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-300 ring-1 ring-amber-500/40"
          >
            {{ playbooksStore.awaitingApprovalCount }} chờ duyệt tay
          </span>
          <span
            v-else-if="playbooksStore.runningCount > 0"
            class="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-500/40"
          >
            {{ playbooksStore.runningCount }} đang chạy
          </span>
        </div>
        <p class="mt-0.5 text-xs text-slate-400">
          Kiểm soát chi tiết từng bước (đủ tính năng Đăng bài, Story 3 chế độ, Seeding link) · sửa nóng ngay khi đang chạy.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-lg shadow-sky-500/20 hover:bg-sky-400"
          @click="openCreateTemplate"
        >
          <Plus class="h-4 w-4" />
          <span>Tạo kịch bản mới</span>
        </button>

        <div class="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
          <button
            type="button"
            class="rounded-lg px-3 py-1.5 font-semibold transition"
            :class="activeTab === 'templates' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
            @click="activeTab = 'templates'"
          >
            Thư viện kịch bản ({{ playbooksStore.templates.length }})
          </button>
          <button
            type="button"
            class="rounded-lg px-3 py-1.5 font-semibold transition"
            :class="activeTab === 'runs' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
            @click="activeTab = 'runs'"
          >
            Giám sát chạy ({{ playbooksStore.runs.length }})
          </button>
        </div>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <!-- TAB 1: TEMPLATES LIBRARY -->
      <div v-if="activeTab === 'templates'" class="mx-auto max-w-7xl space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-slate-400">
            Dùng ngay kịch bản mẫu hoặc tự tạo / nhân bản — bấm nút <strong>Sửa (✏️)</strong> để cấu hình chi tiết nhóm, ảnh Story, link Seeding cho từng bước.
          </p>
          <button
            type="button"
            class="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-sky-300"
            @click="playbooksStore.resetBuiltInPresets().then(() => toast.success('Đã khôi phục 4 kịch bản mẫu (bao gồm mẫu Phân vai Auto-Seeding)!'))"
          >
            <RotateCcw class="h-3.5 w-3.5" />
            <span>Khôi phục mẫu mặc định</span>
          </button>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <article
            v-for="tpl in playbooksStore.templates"
            :key="tpl.id"
            class="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-slate-700"
          >
            <div class="space-y-3">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span
                      class="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase"
                      :class="
                        tpl.category === 'warmup'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : tpl.category === 'daily'
                            ? 'bg-sky-500/20 text-sky-300'
                            : tpl.category === 'campaign'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-violet-500/20 text-violet-300'
                      "
                    >
                      {{
                        tpl.category === 'warmup'
                          ? 'Nuôi nick'
                          : tpl.category === 'daily'
                            ? 'Hàng ngày'
                            : tpl.category === 'campaign'
                              ? 'Chiến dịch'
                              : 'Tự tạo'
                      }}
                    </span>
                    <span class="text-[11px] text-slate-400">{{ tpl.steps.length }} bước</span>
                  </div>
                  <h3 class="mt-1.5 text-sm font-bold text-white">{{ tpl.name }}</h3>
                </div>
              </div>

              <p class="text-xs leading-relaxed text-slate-400">
                {{ tpl.description || 'Kịch bản quy trình tùy chỉnh cho dàn tài khoản.' }}
              </p>

              <!-- Anti-ban Stagger Badge -->
              <div class="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-1.5 text-[11px] text-emerald-300">
                <ShieldCheck class="h-3.5 w-3.5 shrink-0" />
                <span>Giãn cách acc: {{ tpl.defaultAccountStaggerMinSec }}–{{ tpl.defaultAccountStaggerMaxSec }}s</span>
                <span class="text-slate-500">·</span>
                <span>Khung giờ {{ tpl.activeHourStart }}h–{{ tpl.activeHourEnd }}h</span>
              </div>

              <!-- Step Preview List with Detailed Summary -->
              <div class="space-y-1.5 pt-1">
                <div
                  v-for="(st, idx) in tpl.steps"
                  :key="st.id"
                  class="rounded-lg bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
                >
                  <div class="flex items-center gap-2">
                    <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-slate-300">
                      {{ idx + 1 }}
                    </span>
                    <span class="min-w-0 flex-1 truncate font-semibold text-slate-200">{{ st.title }}</span>
                    <span
                      v-if="describeStepScope(st)"
                      class="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold"
                      :class="
                        describeStepScope(st)?.tone === 'include'
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'bg-rose-500/20 text-rose-300'
                      "
                    >
                      {{ describeStepScope(st)?.label }}
                    </span>
                    <span
                      class="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold"
                      :class="
                        st.executionMode === 'manual' || st.type === 'manual_sop'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      "
                    >
                      {{ st.executionMode === 'manual' || st.type === 'manual_sop' ? 'Duyệt tay' : 'Auto' }}
                    </span>
                  </div>
                  <p class="mt-0.5 truncate pl-6 text-[10px] text-slate-400">
                    {{ describeStepConfig(st) }}
                  </p>
                </div>
              </div>
            </div>

            <div class="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
              <button
                type="button"
                class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-emerald-500 px-3 py-2 text-xs font-bold text-white hover:brightness-110"
                @click="openLaunchModal(tpl)"
              >
                <Play class="h-3.5 w-3.5" />
                <span>Chạy cho Acc</span>
              </button>
              <button
                type="button"
                class="rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:border-sky-400 hover:text-white"
                title="Chỉnh sửa chi tiết các bước"
                @click="openEditTemplate(tpl, false)"
              >
                <Edit3 class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:border-sky-400 hover:text-white"
                title="Nhân bản thành kịch bản mới"
                @click="openEditTemplate(tpl, true)"
              >
                <Copy class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                class="rounded-xl border border-rose-500/35 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/20"
                title="Xóa kịch bản"
                @click="handleDeleteTemplate(tpl)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            </div>
          </article>
        </div>
      </div>

      <!-- TAB 2: RUNS DASHBOARD (LIVE STEP CONTROL + BULK CONTROLS) -->
      <div v-else class="mx-auto max-w-6xl space-y-4">
        <!-- Filters + Bulk Controls -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap gap-1.5 text-xs">
            <button
              v-for="f in [
                { id: 'all', label: `Tất cả (${playbooksStore.runs.length})` },
                { id: 'awaiting', label: `Chờ duyệt tay (${playbooksStore.awaitingApprovalCount})` },
                { id: 'active', label: `Đang chạy (${playbooksStore.runningCount})` },
                { id: 'done', label: 'Hoàn tất / Lỗi' },
              ] as const"
              :key="f.id"
              type="button"
              class="rounded-xl px-3 py-1.5 font-semibold transition"
              :class="
                runFilter === f.id
                  ? 'bg-sky-500 text-white'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              "
              @click="runFilter = f.id"
            >
              {{ f.label }}
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              v-if="playbooksStore.awaitingApprovalCount > 0"
              type="button"
              :disabled="bulkBusy"
              class="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              title="Duyệt tất cả acc đang chờ — vẫn giãn cách 25–60s giữa từng acc chống ban"
              @click="handleBulkAction('approve_all_waiting')"
            >
              <CheckCircle2 class="h-3.5 w-3.5" />
              <span>Duyệt tất cả ({{ playbooksStore.awaitingApprovalCount }})</span>
            </button>
            <button
              v-if="playbooksStore.runningCount > 0"
              type="button"
              :disabled="bulkBusy"
              class="inline-flex items-center gap-1 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
              @click="handleBulkAction('pause_all')"
            >
              <Pause class="h-3.5 w-3.5" />
              <span>Tạm dừng hết</span>
            </button>
            <button
              v-if="pausedRunCount > 0"
              type="button"
              :disabled="bulkBusy"
              class="inline-flex items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
              @click="handleBulkAction('resume_all')"
            >
              <Play class="h-3.5 w-3.5" />
              <span>Tiếp tục hết ({{ pausedRunCount }})</span>
            </button>
            <button
              v-if="playbooksStore.runs.length > 0"
              type="button"
              class="px-2 py-1.5 font-semibold text-slate-400 hover:text-rose-400"
              @click="playbooksStore.clearRuns(true)"
            >
              Dọn đã xong
            </button>
          </div>
        </div>

        <div
          v-if="filteredRuns.length === 0"
          class="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center text-xs text-slate-500"
        >
          Chưa có phiên chạy kịch bản nào khớp bộ lọc. Chuyển sang <strong>Thư viện kịch bản</strong> rồi bấm <strong>Chạy cho Acc</strong>.
        </div>

        <div class="space-y-3">
          <div
            v-for="run in filteredRuns"
            :key="run.id"
            class="rounded-2xl border bg-slate-900/80 p-4 space-y-3"
            :class="
              run.status === 'awaiting_approval'
                ? 'border-amber-500/60'
                : run.status === 'failed'
                  ? 'border-rose-500/50'
                  : 'border-slate-800'
            "
          >
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="flex min-w-0 items-center gap-3">
                <TelegramAvatar
                  :account-id="run.accountId"
                  entity-id="me"
                  :has-photo="accountsStore.getAccountById(run.accountId)?.hasPhoto"
                  :name="run.accountNick"
                  :fallback-color="run.accountColor"
                  size="md"
                />
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-sm font-bold text-white">{{ run.accountNick }}</span>
                    <span class="text-xs font-semibold text-sky-300">{{ run.templateName }}</span>
                    <span
                      class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                      :class="
                        run.status === 'running'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : run.status === 'awaiting_approval'
                            ? 'bg-amber-500/20 text-amber-300'
                            : run.status === 'completed'
                              ? 'bg-sky-500/20 text-sky-300'
                              : run.status === 'failed'
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-slate-800 text-slate-400'
                      "
                    >
                      {{
                        run.status === 'running'
                          ? 'Đang chạy'
                          : run.status === 'awaiting_approval'
                            ? 'Chờ duyệt tay'
                            : run.status === 'paused'
                              ? 'Tạm dừng'
                              : run.status === 'completed'
                                ? 'Hoàn tất'
                                : run.status === 'failed'
                                  ? 'Bị lỗi'
                                  : 'Đã hủy'
                      }}
                    </span>
                  </div>
                  <p class="mt-0.5 text-xs text-slate-400">
                    Tiến độ: <strong class="text-slate-200">{{ Math.min(run.currentStepIndex, run.stepsSnapshot.length) }}/{{ run.stepsSnapshot.length }}</strong> bước
                    <template v-if="run.nextStepAt && run.status === 'running'">
                      · Bước tiếp theo sau <strong class="font-mono text-amber-300">{{ formatCountdown(run.nextStepAt) }}</strong>
                    </template>
                  </p>
                </div>
              </div>

              <!-- Direct Run Action Buttons -->
              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  v-if="run.status === 'awaiting_approval'"
                  type="button"
                  :disabled="busyRunId === run.id"
                  class="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  @click="handleRunControl(run, 'approve_step')"
                >
                  <Loader2 v-if="busyRunId === run.id" class="h-3.5 w-3.5 animate-spin" />
                  <CheckCircle2 v-else class="h-3.5 w-3.5" />
                  <span>
                    {{
                      run.stepsSnapshot[run.currentStepIndex]?.type === 'manual_sop'
                        ? 'Đánh dấu xong'
                        : 'Duyệt & Chạy'
                    }}
                  </span>
                </button>

                <button
                  v-if="run.status === 'running' && run.nextStepAt"
                  type="button"
                  :disabled="busyRunId === run.id"
                  class="inline-flex items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
                  title="Bỏ qua đồng hồ đếm ngược và thực thi bước hiện tại ngay lập tức"
                  @click="handleRunControl(run, 'run_step_now')"
                >
                  <Zap class="h-3.5 w-3.5" />
                  <span>Chạy ngay</span>
                </button>

                <button
                  v-if="run.stepsSnapshot[run.currentStepIndex]"
                  type="button"
                  class="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-sky-400 hover:text-white"
                  title="Chỉnh sửa trực tiếp nội dung/ảnh/nhóm/link của bước hiện tại cho riêng acc này"
                  @click="openLiveStepEditor(run, run.currentStepIndex)"
                >
                  <Edit3 class="h-3.5 w-3.5 text-sky-400" />
                  <span>Sửa bước này</span>
                </button>

                <button
                  v-if="run.status === 'failed'"
                  type="button"
                  :disabled="busyRunId === run.id"
                  class="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-400"
                  @click="handleRunControl(run, 'retry_step')"
                >
                  <RotateCcw class="h-3.5 w-3.5" />
                  <span>Thử lại</span>
                </button>

                <button
                  v-if="run.status === 'awaiting_approval' || run.status === 'failed' || run.status === 'paused'"
                  type="button"
                  :disabled="busyRunId === run.id"
                  class="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:border-sky-500"
                  @click="handleRunControl(run, 'skip_step')"
                >
                  <SkipForward class="h-3.5 w-3.5" />
                  <span>Bỏ qua</span>
                </button>

                <button
                  v-if="run.status === 'running'"
                  type="button"
                  class="rounded-xl border border-amber-500/40 bg-amber-500/10 p-1.5 text-amber-300"
                  title="Tạm dừng"
                  @click="handleRunControl(run, 'pause')"
                >
                  <Pause class="h-3.5 w-3.5" />
                </button>
                <button
                  v-if="run.status === 'paused'"
                  type="button"
                  class="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-1.5 text-emerald-300"
                  title="Tiếp tục"
                  @click="handleRunControl(run, 'resume')"
                >
                  <Play class="h-3.5 w-3.5" />
                </button>
                <button
                  v-if="run.status === 'running' || run.status === 'paused' || run.status === 'awaiting_approval'"
                  type="button"
                  class="rounded-xl border border-rose-500/40 bg-rose-500/10 p-1.5 text-rose-300"
                  title="Hủy"
                  @click="handleRunControl(run, 'cancel')"
                >
                  <Square class="h-3.5 w-3.5" />
                </button>
                <button
                  v-else
                  type="button"
                  class="rounded-xl border border-slate-700 p-1.5 text-slate-400 hover:text-rose-400"
                  title="Xóa"
                  @click="handleRunControl(run, 'delete')"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <!-- Progress bar -->
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                class="h-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all"
                :style="{
                  width: `${Math.min(100, Math.round((run.currentStepIndex / Math.max(1, run.stepsSnapshot.length)) * 100))}%`,
                }"
              />
            </div>

            <!-- Current Step Detail + Interactive SOP Checkboxes -->
            <div
              v-if="run.waitingReason || run.lastError || run.stepsSnapshot[run.currentStepIndex]"
              class="rounded-xl px-3 py-2.5 text-xs space-y-1.5"
              :class="
                run.lastError
                  ? 'border border-rose-500/35 bg-rose-500/10 text-rose-200'
                  : run.status === 'awaiting_approval'
                    ? 'border border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : 'bg-slate-950/70 text-slate-300'
              "
            >
              <p class="font-medium">{{ run.lastError || run.waitingReason }}</p>
              <p
                v-if="run.stepsSnapshot[run.currentStepIndex]"
                class="text-[11px] opacity-85"
              >
                Chi tiết bước hiện tại: <strong>{{ describeStepConfig(run.stepsSnapshot[run.currentStepIndex], run.accountId) }}</strong>
              </p>

              <!-- Interactive SOP Checklist -->
              <div
                v-if="run.stepsSnapshot[run.currentStepIndex]?.config?.sopChecklist?.length"
                class="mt-2 space-y-1.5 border-t border-white/10 pt-2"
              >
                <label
                  v-for="(chk, cIdx) in run.stepsSnapshot[run.currentStepIndex].config.sopChecklist"
                  :key="cIdx"
                  class="flex cursor-pointer items-center gap-2 text-[11px]"
                >
                  <input
                    type="checkbox"
                    :checked="(run.stepsSnapshot[run.currentStepIndex].config.sopCheckedIndices || []).includes(cIdx)"
                    class="rounded border-amber-400/60 accent-emerald-500"
                    @change="
                      handleRunControl(run, 'toggle_sop_check', {
                        stepIndex: run.currentStepIndex,
                        checkIndex: cIdx,
                      })
                    "
                  />
                  <span
                    :class="
                      (run.stepsSnapshot[run.currentStepIndex].config.sopCheckedIndices || []).includes(cIdx)
                        ? 'line-through opacity-65'
                        : ''
                    "
                  >
                    {{ chk }}
                  </span>
                </label>
              </div>
            </div>

            <!-- Toggle Detailed Step Controls & Logs -->
            <button
              type="button"
              class="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-400 hover:underline"
              @click="toggleRunExpanded(run.id)"
            >
              <ChevronDown v-if="isRunExpanded(run.id)" class="h-3.5 w-3.5" />
              <ChevronRight v-else class="h-3.5 w-3.5" />
              <span>
                {{
                  isRunExpanded(run.id)
                    ? 'Ẩn kiểm soát chi tiết từng bước & nhật ký'
                    : `Kiểm soát chi tiết ${run.stepsSnapshot.length} bước & ${run.logs.length} nhật ký`
                }}
              </span>
            </button>

            <div v-if="isRunExpanded(run.id)" class="grid grid-cols-1 gap-3 pt-1 lg:grid-cols-12">
              <!-- Detailed Controllable Step Chain -->
              <div class="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 lg:col-span-7">
                <div class="mb-1.5 flex items-center justify-between text-[11px]">
                  <span class="font-bold text-slate-200">Chuỗi bước — Bấm Sửa / Đổi Auto / Nhảy bước</span>
                </div>
                <div
                  v-for="(st, sIdx) in run.stepsSnapshot"
                  :key="st.id"
                  class="rounded-xl border p-2 text-[11px] transition"
                  :class="
                    sIdx === run.currentStepIndex
                      ? 'border-sky-500/50 bg-sky-500/10'
                      : sIdx < run.currentStepIndex
                        ? 'border-slate-800/70 bg-slate-900/40'
                        : 'border-slate-800 bg-slate-900/70'
                  "
                >
                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <div class="flex min-w-0 flex-1 items-center gap-1.5">
                      <CheckCircle2 v-if="sIdx < run.currentStepIndex" class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <Clock v-else-if="sIdx === run.currentStepIndex" class="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span v-else class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] text-slate-400">
                        {{ sIdx + 1 }}
                      </span>
                      <span class="truncate font-bold text-white">{{ st.title }}</span>
                      <span class="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold" :class="getStepMeta(st.type).badgeColor">
                        {{ getStepMeta(st.type).label }}
                      </span>
                      <span
                        v-if="!doesStepApplyToAccount(st, run.accountId)"
                        class="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-400"
                      >
                        Tự bỏ qua (khác vai trò)
                      </span>
                    </div>

                    <div class="flex shrink-0 items-center gap-1">
                      <!-- Quick Auto <-> Manual toggle -->
                      <button
                        v-if="st.type !== 'manual_sop'"
                        type="button"
                        class="rounded px-1.5 py-0.5 text-[10px] font-bold transition"
                        :class="
                          st.executionMode === 'manual'
                            ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                        "
                        title="Bấm để đổi nhanh giữa Tự động chạy và Chờ duyệt tay"
                        @click="handleToggleStepExecutionMode(run, sIdx)"
                      >
                        {{ st.executionMode === 'manual' ? 'Duyệt tay' : 'Auto' }}
                      </button>

                      <!-- Hot-edit this step for this specific account -->
                      <button
                        type="button"
                        class="rounded border border-slate-700 bg-slate-800 p-1 text-sky-300 hover:border-sky-400 hover:text-white"
                        title="Sửa chi tiết cấu hình bước này cho riêng acc này"
                        @click="openLiveStepEditor(run, sIdx)"
                      >
                        <Edit3 class="h-3 w-3" />
                      </button>

                      <!-- Jump to / Re-run this step -->
                      <button
                        v-if="sIdx !== run.currentStepIndex"
                        type="button"
                        class="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:border-amber-400 hover:text-amber-300"
                        :title="sIdx < run.currentStepIndex ? 'Quay lại chạy lại từ bước này' : 'Nhảy thẳng tới bước này'"
                        @click="handleRunControl(run, 'jump_to_step', { stepIndex: sIdx })"
                      >
                        <CornerDownRight class="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p class="mt-1 truncate pl-5 text-[10.5px] text-slate-400">
                    {{ describeStepConfig(st, run.accountId) }}
                  </p>
                </div>
              </div>

              <!-- Logs -->
              <div class="max-h-72 space-y-1.5 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3 lg:col-span-5">
                <div class="mb-1 text-[11px] font-bold text-slate-300">Nhật ký thực thi</div>
                <div v-if="run.logs.length === 0" class="text-[11px] text-slate-500">Chưa có log.</div>
                <div v-for="lg in run.logs" :key="lg.id" class="text-[11px] leading-relaxed">
                  <span class="text-slate-500">[{{ formatTime(lg.at) }}]</span>
                  <span
                    class="ml-1 font-semibold"
                    :class="
                      lg.status === 'done'
                        ? 'text-emerald-300'
                        : lg.status === 'failed'
                          ? 'text-rose-400'
                          : lg.status === 'skipped'
                            ? 'text-slate-400'
                            : 'text-amber-300'
                    "
                  >
                    B{{ lg.stepIndex + 1 }}:
                  </span>
                  <span class="ml-1 text-slate-200">{{ lg.message }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- MODAL 1: PLAYBOOK TEMPLATE BUILDER (FULLSCREEN 2-COLUMN STUDIO) -->
    <Teleport to="body">
      <div
        v-if="builderOpen"
        class="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100"
      >
        <!-- Fullscreen Studio Top Header -->
        <header class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-3 sm:px-6">
          <div class="flex min-w-0 flex-1 items-center gap-3">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
              <Workflow class="h-5 w-5" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <input
                  v-model="builderForm.name"
                  type="text"
                  placeholder="Nhập tên kịch bản quy trình *"
                  class="min-w-[220px] flex-1 max-w-xl rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm font-bold text-white outline-none focus:border-sky-500"
                />
                <select
                  v-model="builderForm.category"
                  class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-slate-200 outline-none focus:border-sky-500"
                >
                  <option value="custom">Tự tạo</option>
                  <option value="warmup">Nuôi nick</option>
                  <option value="daily">Vận hành hàng ngày</option>
                  <option value="campaign">Chiến dịch / Seeding</option>
                </select>
                <span class="hidden rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30 xl:inline-flex items-center gap-1">
                  <ShieldCheck class="h-3.5 w-3.5" />
                  <span>Giãn cách acc {{ builderForm.defaultAccountStaggerMinSec }}–{{ builderForm.defaultAccountStaggerMaxSec }}s · {{ builderForm.activeHourStart }}h–{{ builderForm.activeHourEnd }}h</span>
                </span>
              </div>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white"
              @click="builderOpen = false"
            >
              Đóng
            </button>
            <button
              type="button"
              :disabled="savingTemplate"
              class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-emerald-500 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-sky-500/20 hover:brightness-110 disabled:opacity-50"
              @click="handleSaveTemplate"
            >
              <Loader2 v-if="savingTemplate" class="h-4 w-4 animate-spin" />
              <span>Lưu kịch bản ({{ builderForm.steps.length }} bước)</span>
            </button>
          </div>
        </header>

        <!-- Fullscreen 2-Column Studio Body -->
        <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[360px_1fr] xl:grid-cols-[410px_1fr]">
          <!-- LEFT COLUMN: General Settings + Ordered Steps + Add Step Palette -->
          <aside class="flex min-h-0 max-h-[38dvh] flex-col border-b border-slate-800 bg-slate-900/65 lg:max-h-none lg:border-r lg:border-b-0">
            <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 sm:p-4">
              <!-- General Settings Item -->
              <button
                type="button"
                class="flex w-full items-center justify-between gap-2.5 rounded-2xl border p-3 text-left transition"
                :class="
                  selectedBuilderKey === '__general__'
                    ? 'border-sky-500 bg-sky-500/15 ring-1 ring-sky-500/40'
                    : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                "
                @click="selectBuilderItem('__general__')"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                    <Settings2 class="h-4 w-4" />
                  </div>
                  <div class="min-w-0">
                    <p class="text-xs font-bold text-white">Cài đặt chung &amp; Chống ban</p>
                    <p class="truncate text-[10.5px] text-slate-400">
                      Giãn cách {{ builderForm.defaultAccountStaggerMinSec }}–{{ builderForm.defaultAccountStaggerMaxSec }}s · Khung {{ builderForm.activeHourStart }}h–{{ builderForm.activeHourEnd }}h
                    </p>
                  </div>
                </div>
                <ChevronRight class="h-4 w-4 shrink-0 text-slate-500" />
              </button>

              <!-- Steps List Header -->
              <div class="flex items-center justify-between px-1 pt-1">
                <span class="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                  Chuỗi bước quy trình ({{ builderForm.steps.length }})
                </span>
                <span class="text-[10.5px] text-slate-500">Bấm bước để sửa bên phải</span>
              </div>

              <!-- Ordered Steps List -->
              <div class="space-y-2">
                <div
                  v-for="(step, idx) in builderForm.steps"
                  :key="step.id"
                  class="group cursor-pointer rounded-2xl border p-3 transition"
                  :class="
                    selectedBuilderKey === step.id
                      ? 'border-sky-500 bg-sky-500/12 ring-1 ring-sky-500/40'
                      : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                  "
                  @click="selectBuilderItem(step.id)"
                >
                  <div class="flex items-start justify-between gap-2">
                    <div class="flex min-w-0 flex-1 items-start gap-2.5">
                      <span
                        class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                        :class="
                          selectedBuilderKey === step.id
                            ? 'bg-sky-500 text-white'
                            : 'bg-slate-800 text-slate-300'
                        "
                      >
                        {{ idx + 1 }}
                      </span>
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="rounded px-1.5 py-0.5 text-[9.5px] font-bold" :class="getStepMeta(step.type).badgeColor">
                            {{ getStepMeta(step.type).label }}
                          </span>
                          <span
                            class="rounded px-1.5 py-0.5 text-[9.5px] font-bold"
                            :class="
                              step.executionMode === 'manual' || step.type === 'manual_sop'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            "
                          >
                            {{ step.executionMode === 'manual' || step.type === 'manual_sop' ? 'Duyệt tay' : 'Auto' }}
                          </span>
                          <span
                            v-if="describeStepScope(step)"
                            class="rounded px-1.5 py-0.5 text-[9.5px] font-bold"
                            :class="
                              describeStepScope(step)?.tone === 'include'
                                ? 'bg-sky-500/20 text-sky-300'
                                : 'bg-rose-500/20 text-rose-300'
                            "
                          >
                            {{ describeStepScope(step)?.label }}
                          </span>
                          <span
                            v-if="step.type === 'seeding_link' && step.config?.seedingLinkSource === 'from_batch_post'"
                            class="inline-flex items-center gap-0.5 rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-300"
                          >
                            <Sparkles class="h-2.5 w-2.5" /> Auto-Link
                          </span>
                        </div>
                        <p class="mt-1 truncate text-xs font-bold text-white">{{ step.title }}</p>
                        <p class="mt-0.5 truncate text-[10.5px] text-slate-400">
                          {{ describeStepConfig(step) }}
                        </p>
                      </div>
                    </div>

                    <!-- Reorder / Duplicate / Delete -->
                    <div class="flex shrink-0 flex-col items-end gap-1" @click.stop>
                      <div class="flex items-center gap-0.5">
                        <button
                          type="button"
                          :disabled="idx === 0"
                          class="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-25"
                          title="Chuyển lên"
                          @click="moveBuilderStep(idx, -1)"
                        >
                          <ArrowUp class="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          :disabled="idx === builderForm.steps.length - 1"
                          class="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-25"
                          title="Chuyển xuống"
                          @click="moveBuilderStep(idx, 1)"
                        >
                          <ArrowDown class="h-3 w-3" />
                        </button>
                      </div>
                      <div class="flex items-center gap-0.5">
                        <button
                          type="button"
                          class="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                          title="Nhân bản bước này"
                          @click="duplicateBuilderStep(idx)"
                        >
                          <Copy class="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          class="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                          title="Xóa bước"
                          @click="removeBuilderStep(idx)"
                        >
                          <Trash2 class="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Add Step Palette -->
              <div class="border-t border-slate-800/90 pt-3">
                <p class="mb-2 px-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                  + Thêm bước mới
                </p>
                <div class="grid grid-cols-2 gap-1.5">
                  <button
                    v-for="opt in STEP_TYPE_OPTIONS"
                    :key="opt.type"
                    type="button"
                    class="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/80 px-2.5 py-2 text-left text-[11px] font-semibold text-slate-200 transition hover:border-sky-500/60 hover:bg-slate-900 hover:text-white"
                    @click="addBuilderStep(opt.type)"
                  >
                    <Plus class="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span class="truncate">{{ opt.label }}</span>
                  </button>
                </div>
              </div>
            </div>
          </aside>

          <!-- RIGHT COLUMN: Spacious Detail Editor Workspace -->
          <main
            class="min-h-0 flex-1 bg-slate-950/60"
            :class="
              selectedBuilderKey !== '__general__' && selectedBuilderStep?.type === 'post_group'
                ? 'flex flex-col overflow-y-auto p-3 sm:p-4 lg:overflow-hidden'
                : 'overflow-y-auto p-4 sm:p-6 lg:p-8'
            "
          >
            <!-- View A: General Settings & Anti-Ban Defaults -->
            <div
              v-if="selectedBuilderKey === '__general__' || !selectedBuilderStep"
              class="mx-auto max-w-3xl space-y-5"
            >
              <div>
                <h4 class="text-base font-bold text-white">Cài đặt chung &amp; Chống ban cho kịch bản</h4>
                <p class="mt-1 text-xs text-slate-400">
                  Thiết lập tên, mô tả và khoảng giãn cách an toàn mặc định giữa các tài khoản khi kích hoạt quy trình này.
                </p>
              </div>

              <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div class="sm:col-span-2">
                    <label class="mb-1.5 block text-xs font-semibold text-slate-300">Tên kịch bản *</label>
                    <input
                      v-model="builderForm.name"
                      type="text"
                      placeholder="VD: Quy trình nuôi nick + đăng Story + kéo seeding sáng"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label class="mb-1.5 block text-xs font-semibold text-slate-300">Phân loại</label>
                    <select
                      v-model="builderForm.category"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
                    >
                      <option value="custom">Tự tạo</option>
                      <option value="warmup">Nuôi nick</option>
                      <option value="daily">Vận hành hàng ngày</option>
                      <option value="campaign">Chiến dịch / Seeding</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label class="mb-1.5 block text-xs font-semibold text-slate-300">Mô tả mục tiêu quy trình</label>
                  <textarea
                    v-model="builderForm.description"
                    rows="3"
                    placeholder="Ghi chú mục đích và cách sử dụng quy trình này..."
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div class="space-y-4 rounded-2xl border border-emerald-500/30 bg-emerald-950/15 p-5">
                <div class="flex items-center gap-2 text-emerald-300">
                  <ShieldCheck class="h-4 w-4" />
                  <h5 class="text-xs font-bold uppercase tracking-wide">
                    Giãn cách mặc định giữa các tài khoản &amp; Khung giờ hoạt động
                  </h5>
                </div>
                <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <label class="mb-1.5 block text-[11px] font-semibold text-emerald-200">Giãn cách acc Min (giây)</label>
                    <input
                      v-model.number="builderForm.defaultAccountStaggerMinSec"
                      type="number"
                      min="15"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white"
                    />
                  </div>
                  <div>
                    <label class="mb-1.5 block text-[11px] font-semibold text-emerald-200">Giãn cách acc Max (giây)</label>
                    <input
                      v-model.number="builderForm.defaultAccountStaggerMaxSec"
                      type="number"
                      min="15"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white"
                    />
                  </div>
                  <div>
                    <label class="mb-1.5 block text-[11px] font-semibold text-slate-300">Hoạt động từ (giờ VN)</label>
                    <input
                      v-model.number="builderForm.activeHourStart"
                      type="number"
                      min="0"
                      max="23"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label class="mb-1.5 block text-[11px] font-semibold text-slate-300">Đến (giờ VN)</label>
                    <input
                      v-model.number="builderForm.activeHourEnd"
                      type="number"
                      min="1"
                      max="24"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>
                <p class="text-[11px] text-slate-400">
                  Ngoài khoảng giãn cách giữa từng acc, Worker còn tự khoá giãn cách toàn cục tối thiểu 18s giữa mọi thao tác liên tài khoản để chống Telegram quét spam.
                </p>
              </div>
            </div>

            <!-- View B: Selected Step Full Spacious Configurator -->
            <div
              v-else
              :class="
                selectedBuilderStep.type === 'post_group'
                  ? 'flex min-h-0 w-full flex-1 flex-col gap-3'
                  : 'mx-auto max-w-4xl space-y-5'
              "
            >
              <!-- Step Header Card -->
              <div
                class="shrink-0 rounded-2xl border border-slate-800 bg-slate-900/80"
                :class="
                  selectedBuilderStep.type === 'post_group'
                    ? 'space-y-2.5 p-3 sm:px-4 sm:py-3'
                    : 'space-y-3 p-4 sm:p-5'
                "
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="flex h-7 w-7 items-center justify-center rounded-full bg-sky-500 text-xs font-bold text-white">
                      {{ selectedBuilderStepIndex + 1 }}
                    </span>
                    <span class="rounded-lg px-2.5 py-1 text-xs font-bold" :class="getStepMeta(selectedBuilderStep.type).badgeColor">
                      {{ getStepMeta(selectedBuilderStep.type).label }}
                    </span>
                    <span class="text-xs text-slate-400">{{ getStepMeta(selectedBuilderStep.type).desc }}</span>
                  </div>

                  <div class="flex items-center gap-2">
                    <select
                      v-model="selectedBuilderStep.executionMode"
                      :disabled="selectedBuilderStep.type === 'manual_sop'"
                      class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-100 outline-none focus:border-sky-500"
                    >
                      <option value="auto">Tự động chạy (Auto)</option>
                      <option value="manual">Dừng chờ duyệt tay</option>
                    </select>
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div class="sm:col-span-8">
                    <label class="mb-1 block text-[11px] font-semibold text-slate-400">Tên hiển thị của bước</label>
                    <input
                      v-model="selectedBuilderStep.title"
                      type="text"
                      class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white outline-none focus:border-sky-500"
                    />
                  </div>
                  <div v-if="selectedBuilderStep.type !== 'wait'" class="sm:col-span-4">
                    <label class="mb-1 block text-[11px] font-semibold text-slate-400">Nghỉ sau bước này (giây)</label>
                    <div class="flex items-center gap-1.5">
                      <input
                        v-model.number="selectedBuilderStep.delayAfterMinSec"
                        type="number"
                        min="0"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-center text-xs font-bold text-white"
                      />
                      <span class="text-slate-500">–</span>
                      <input
                        v-model.number="selectedBuilderStep.delayAfterMaxSec"
                        type="number"
                        min="0"
                        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-center text-xs font-bold text-white"
                      />
                    </div>
                  </div>
                </div>

                <!-- Step-level Account Scope / Role Selector -->
                <div class="space-y-2 border-t border-slate-800/80 pt-2.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-2 text-[11px]">
                      <span class="inline-flex items-center gap-1 font-semibold text-slate-300">
                        <Users class="h-3.5 w-3.5 text-sky-400" />
                        <span>Phạm vi nick làm bước này:</span>
                      </span>
                      <select
                        :value="selectedBuilderStep.accountScopeMode || 'all'"
                        class="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-semibold text-slate-100 outline-none focus:border-sky-500"
                        @change="
                          selectedBuilderStep.accountScopeMode = ($event.target as HTMLSelectElement).value as 'all' | 'include' | 'exclude';
                          if (!Array.isArray(selectedBuilderStep.accountScopeIds)) selectedBuilderStep.accountScopeIds = [];
                        "
                      >
                        <option value="all">Tất cả nick chạy kịch bản</option>
                        <option value="include">Chỉ định nick cụ thể (VD: chỉ nick chính)</option>
                        <option value="exclude">Tất cả TRỪ các nick đã chọn (VD: dàn nick phụ)</option>
                      </select>
                    </div>

                    <div
                      v-if="(selectedBuilderStep.accountScopeMode || 'all') !== 'all'"
                      class="flex items-center gap-2 text-[10.5px]"
                    >
                      <span class="text-slate-400">
                        Đã chọn <b class="text-white">{{ (selectedBuilderStep.accountScopeIds || []).length }}</b> nick
                      </span>
                      <button
                        type="button"
                        class="text-sky-400 hover:underline"
                        @click="selectedBuilderStep.accountScopeIds = accountsStore.onlineAccounts.map((a) => a.id)"
                      >
                        Chọn Online
                      </button>
                      <button
                        type="button"
                        class="text-slate-400 hover:text-rose-300"
                        @click="selectedBuilderStep.accountScopeIds = []"
                      >
                        Xoá chọn
                      </button>
                    </div>
                  </div>

                  <div
                    v-if="(selectedBuilderStep.accountScopeMode || 'all') !== 'all'"
                    class="flex flex-wrap items-center gap-1.5"
                  >
                    <button
                      v-for="acc in accountsStore.orderedAccounts"
                      :key="acc.id"
                      type="button"
                      class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition"
                      :class="
                        (selectedBuilderStep.accountScopeIds || []).includes(acc.id)
                          ? selectedBuilderStep.accountScopeMode === 'include'
                            ? 'border-sky-400/70 bg-sky-500/20 text-sky-100'
                            : 'border-rose-400/70 bg-rose-500/20 text-rose-100'
                          : 'border-slate-800 bg-slate-950/80 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      "
                      @click="toggleStepScopeAccount(selectedBuilderStep, acc.id)"
                    >
                      <TelegramAvatar
                        :account-id="acc.id"
                        entity-id="me"
                        :has-photo="acc.hasPhoto"
                        :name="acc.nick"
                        :fallback-color="acc.color"
                        size="xxs"
                      />
                      <span class="max-w-[100px] truncate">{{ acc.nick }}</span>
                    </button>
                  </div>
                </div>
              </div>

              <!-- Full Rich Step Editor Panel -->
              <div
                :class="
                  selectedBuilderStep.type === 'post_group'
                    ? 'flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950'
                    : 'rounded-2xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5'
                "
              >
                <PlaybookStepEditor
                  :key="selectedBuilderStep.id"
                  ref="activeBuilderEditorRef"
                  :step="selectedBuilderStep"
                  :available-steps="builderForm.steps"
                />
              </div>
            </div>
          </main>
        </div>
      </div>
    </Teleport>

    <!-- MODAL 2: LIVE RUN STEP HOT-EDITOR (FULLSCREEN 2-COLUMN STUDIO PER ACCOUNT) -->
    <Teleport to="body">
      <div
        v-if="liveStepModal.open && liveStepModal.run && liveStepModal.draft"
        class="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100"
      >
        <!-- Header -->
        <header class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-4 py-3 sm:px-6">
          <div class="flex min-w-0 items-center gap-3">
            <TelegramAvatar
              :account-id="liveStepModal.run.accountId"
              entity-id="me"
              :has-photo="accountsStore.getAccountById(liveStepModal.run.accountId)?.hasPhoto"
              :name="liveStepModal.run.accountNick"
              :fallback-color="liveStepModal.run.accountColor"
              size="sm"
            />
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="truncate text-sm font-bold text-white">
                  Kiểm soát &amp; Sửa nóng · {{ liveStepModal.run.accountNick }}
                </h3>
                <span class="rounded-lg bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                  {{ liveStepModal.run.templateName }}
                </span>
              </div>
              <p class="mt-0.5 text-[11px] text-slate-400">
                Mọi thay đổi chỉ áp dụng cho riêng tài khoản này trong phiên đang chạy (không ảnh hưởng kịch bản mẫu).
              </p>
            </div>
          </div>

          <div class="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              @click="liveStepModal.open = false"
            >
              Đóng
            </button>
            <button
              type="button"
              :disabled="liveStepModal.saving"
              class="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/50 bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
              @click="handleSaveLiveStep(false)"
            >
              <Loader2 v-if="liveStepModal.saving" class="h-3.5 w-3.5 animate-spin" />
              <span>Lưu bước {{ liveStepModal.stepIndex + 1 }}</span>
            </button>
            <button
              v-if="liveStepModal.stepIndex === liveStepModal.run.currentStepIndex"
              type="button"
              :disabled="liveStepModal.saving"
              class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-emerald-500 px-4 py-2 text-xs font-bold text-white shadow-lg hover:brightness-110 disabled:opacity-50"
              @click="handleSaveLiveStep(true)"
            >
              <Zap class="h-3.5 w-3.5" />
              <span>Lưu &amp; Chạy ngay bước này</span>
            </button>
          </div>
        </header>

        <!-- 2-Column Body -->
        <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[340px_1fr] xl:grid-cols-[380px_1fr]">
          <!-- Left: All Steps of This Account's Run -->
          <aside class="min-h-0 max-h-[32dvh] overflow-y-auto border-b border-slate-800 bg-slate-900/65 p-3.5 sm:p-4 lg:max-h-none lg:border-r lg:border-b-0">
            <p class="mb-2.5 px-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Các bước của {{ liveStepModal.run.accountNick }} ({{ liveStepModal.run.stepsSnapshot.length }})
            </p>
            <div class="space-y-2">
              <button
                v-for="(st, sIdx) in liveStepModal.run.stepsSnapshot"
                :key="st.id"
                type="button"
                class="flex w-full items-start gap-2.5 rounded-2xl border p-3 text-left transition"
                :class="
                  liveStepModal.stepIndex === sIdx
                    ? 'border-sky-500 bg-sky-500/15 ring-1 ring-sky-500/40'
                    : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                "
                @click="switchLiveEditorStep(sIdx)"
              >
                <span
                  class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                  :class="
                    sIdx < liveStepModal.run.currentStepIndex
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : sIdx === liveStepModal.run.currentStepIndex
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-800 text-slate-300'
                  "
                >
                  <CheckCircle2 v-if="sIdx < liveStepModal.run.currentStepIndex" class="h-3.5 w-3.5" />
                  <span v-else>{{ sIdx + 1 }}</span>
                </span>
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="rounded px-1.5 py-0.5 text-[9.5px] font-bold" :class="getStepMeta(st.type).badgeColor">
                      {{ getStepMeta(st.type).label }}
                    </span>
                    <span
                      v-if="sIdx === liveStepModal.run.currentStepIndex"
                      class="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-300"
                    >
                      Đang ở bước này
                    </span>
                  </div>
                  <p class="mt-1 truncate text-xs font-bold text-white">{{ st.title }}</p>
                  <p class="mt-0.5 truncate text-[10.5px] text-slate-400">
                    {{ describeStepConfig(st, liveStepModal.run.accountId) }}
                  </p>
                </div>
              </button>
            </div>
          </aside>

          <!-- Right: Spacious Step Configurator -->
          <main
            class="min-h-0 flex-1 bg-slate-950/60"
            :class="
              liveStepModal.draft.type === 'post_group'
                ? 'flex flex-col overflow-y-auto p-3 sm:p-4 lg:overflow-hidden'
                : 'overflow-y-auto p-4 sm:p-6 lg:p-8'
            "
          >
            <div
              :class="
                liveStepModal.draft.type === 'post_group'
                  ? 'flex min-h-0 w-full flex-1 flex-col gap-3'
                  : 'mx-auto max-w-4xl space-y-5'
              "
            >
              <div
                class="flex shrink-0 flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/80"
                :class="liveStepModal.draft.type === 'post_group' ? 'p-3 sm:px-4' : 'p-4'"
              >
                <span class="rounded-lg px-2.5 py-1 text-xs font-bold" :class="getStepMeta(liveStepModal.draft.type).badgeColor">
                  Bước {{ liveStepModal.stepIndex + 1 }} · {{ getStepMeta(liveStepModal.draft.type).label }}
                </span>
                <input
                  v-model="liveStepModal.draft.title"
                  type="text"
                  class="min-w-[200px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white outline-none focus:border-sky-500"
                />
                <select
                  v-model="liveStepModal.draft.executionMode"
                  :disabled="liveStepModal.draft.type === 'manual_sop'"
                  class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold text-slate-100"
                >
                  <option value="auto">Tự động chạy (Auto)</option>
                  <option value="manual">Chờ duyệt tay</option>
                </select>
              </div>

              <div
                :class="
                  liveStepModal.draft.type === 'post_group'
                    ? 'flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950'
                    : 'rounded-2xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5'
                "
              >
                <PlaybookStepEditor
                  :key="`${liveStepModal.run.id}_${liveStepModal.stepIndex}`"
                  ref="liveStepEditorRef"
                  :step="liveStepModal.draft"
                  :scoped-account-id="liveStepModal.run.accountId"
                  :available-steps="liveStepModal.run.stepsSnapshot"
                />
              </div>
            </div>
          </main>
        </div>
      </div>
    </Teleport>

    <!-- MODAL 3: LAUNCH PLAYBOOK FOR ACCOUNTS (WITH ANTI-BAN STAGGER) -->
    <Teleport to="body">
      <div
        v-if="launchModal.open && launchModal.template"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
        @click.self="launchModal.open = false"
      >
        <div class="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
          <div class="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
            <div class="min-w-0">
              <h3 class="truncate text-sm font-bold text-white">Chạy kịch bản: {{ launchModal.template.name }}</h3>
              <p class="text-[11px] text-slate-400">{{ launchModal.template.steps.length }} bước · Tự động giãn cách giữa các acc</p>
            </div>
            <button
              type="button"
              class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="launchModal.open = false"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div class="flex-1 space-y-4 overflow-y-auto p-5">
            <!-- Role & Auto-Chain Summary Banner -->
            <div
              v-if="launchTemplateRoleSteps.length > 0"
              class="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-950/20 p-3 text-[11px]"
            >
              <div class="flex items-center gap-1.5 font-bold text-sky-300">
                <Sparkles class="h-3.5 w-3.5" />
                <span>Kịch bản có phân vai / Auto-Chain đa nick:</span>
              </div>
              <div
                v-for="rs in launchTemplateRoleSteps"
                :key="rs.stepNumber"
                class="flex flex-wrap items-center gap-1.5 text-slate-300"
              >
                <span class="font-bold text-white">B{{ rs.stepNumber }}:</span>
                <span class="truncate">{{ rs.title }}</span>
                <span
                  v-if="rs.scope"
                  class="rounded px-1.5 py-0.5 text-[10px] font-bold"
                  :class="rs.scope.tone === 'include' ? 'bg-sky-500/20 text-sky-300' : 'bg-rose-500/20 text-rose-300'"
                >
                  {{ rs.scope.label }}
                </span>
                <span
                  v-if="rs.isAutoChain"
                  class="rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-[10px] font-bold text-fuchsia-300"
                >
                  Auto-Link bài vừa đăng
                </span>
              </div>
              <p class="text-[10.5px] text-slate-400">
                Worker tự ưu tiên chạy nick đăng bài trước, các nick khác tự bỏ qua bước không thuộc phạm vi và tự chờ link để Seeding.
              </p>
            </div>

            <div>
              <div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span class="font-bold text-slate-200">Chọn tài khoản ({{ launchModal.accountIds.length }})</span>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-if="launchTemplateConfiguredIds.length > 0"
                    type="button"
                    class="font-semibold text-emerald-400 hover:underline"
                    @click="launchModal.accountIds = [...launchTemplateConfiguredIds]"
                  >
                    Nick đã cấu hình ({{ launchTemplateConfiguredIds.length }})
                  </button>
                  <button
                    type="button"
                    class="text-sky-400 hover:underline"
                    @click="launchModal.accountIds = accountsStore.onlineAccounts.map((a) => a.id)"
                  >
                    Chọn acc Online
                  </button>
                  <button type="button" class="text-slate-400 hover:text-white" @click="launchModal.accountIds = []">
                    Bỏ chọn
                  </button>
                </div>
              </div>
              <div class="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                <button
                  v-for="acc in accountsStore.orderedAccounts"
                  :key="acc.id"
                  type="button"
                  class="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition"
                  :class="
                    launchModal.accountIds.includes(acc.id)
                      ? 'border-sky-500 bg-sky-500/12'
                      : 'border-slate-800 bg-slate-950/60'
                  "
                  @click="toggleLaunchAccount(acc.id)"
                >
                  <div class="flex min-w-0 items-center gap-2">
                    <span class="h-2 w-2 rounded-full" :class="acc.status === 'online' ? 'bg-emerald-400' : 'bg-slate-600'" />
                    <span class="truncate font-bold text-white">{{ acc.nick }}</span>
                    <span v-if="acc.isPremium" class="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                      <Crown class="h-2.5 w-2.5" /> Premium
                    </span>
                    <span v-else class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">Thường</span>
                  </div>
                  <CheckCircle2
                    v-if="launchModal.accountIds.includes(acc.id)"
                    class="h-4 w-4 shrink-0 text-sky-400"
                  />
                </button>
              </div>
            </div>

            <div class="rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-3.5 space-y-3">
              <div class="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                <ShieldCheck class="h-4 w-4" />
                <span>Giãn cách khởi chạy giữa các acc (tránh bị ban)</span>
              </div>
              <div class="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label class="mb-1 block text-[11px] text-slate-300">Nghỉ tối thiểu giữa acc (giây)</label>
                  <input
                    v-model.number="launchModal.accountStaggerMinSec"
                    type="number"
                    min="15"
                    class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-bold text-white"
                  />
                </div>
                <div>
                  <label class="mb-1 block text-[11px] text-slate-300">Nghỉ tối đa giữa acc (giây)</label>
                  <input
                    v-model.number="launchModal.accountStaggerMaxSec"
                    type="number"
                    min="15"
                    class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-bold text-white"
                  />
                </div>
                <div>
                  <label class="mb-1 block text-[11px] text-slate-300">Khung giờ từ (h)</label>
                  <input
                    v-model.number="launchModal.activeHourStart"
                    type="number"
                    min="0"
                    max="23"
                    class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label class="mb-1 block text-[11px] text-slate-300">Đến (h)</label>
                  <input
                    v-model.number="launchModal.activeHourEnd"
                    type="number"
                    min="1"
                    max="24"
                    class="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                  />
                </div>
              </div>
              <div class="flex flex-wrap gap-4 text-xs text-slate-300">
                <label class="flex cursor-pointer items-center gap-2">
                  <input v-model="launchModal.shuffleAccounts" type="checkbox" class="rounded" />
                  <Shuffle class="h-3.5 w-3.5 text-sky-400" />
                  <span>Xáo trộn thứ tự acc</span>
                </label>
                <label class="flex cursor-pointer items-center gap-2">
                  <input v-model="launchModal.startImmediately" type="checkbox" class="rounded" />
                  <span>Bắt đầu ngay (bỏ qua khung giờ cho bước 1)</span>
                </label>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2 border-t border-slate-800 px-5 py-3">
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              @click="launchModal.open = false"
            >
              Hủy
            </button>
            <button
              type="button"
              :disabled="launchModal.launching || launchModal.accountIds.length === 0"
              class="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-emerald-500 px-4 py-2 text-xs font-bold text-white hover:brightness-110 disabled:opacity-45"
              @click="handleConfirmLaunch"
            >
              <Loader2 v-if="launchModal.launching" class="h-3.5 w-3.5 animate-spin" />
              <Play v-else class="h-3.5 w-3.5" />
              <span>Kích hoạt cho {{ launchModal.accountIds.length }} acc</span>
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

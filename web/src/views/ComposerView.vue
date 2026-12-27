<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Loader2,
  PencilLine,
  Plus,
  Repeat,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import SavedSetPanel from '@/components/composer/SavedSetPanel.vue';
import SchedulePanel from '@/components/composer/SchedulePanel.vue';
import TargetDialogList from '@/components/composer/TargetList.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import TemplatePanel from '@/components/composer/TemplatePanel.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import PageRail from '@/components/page/PageRail.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { computeClientNextRunAt, useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type {
  CampaignTarget,
  MediaAttachment,
  PostingScriptAccountData,
  PostingScriptDoc,
  PostScriptItem,
  PostTemplateDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import {
  cloneComposerDraft,
  cloneScriptPost,
  copyScheduleSettings,
  createDefaultComposerDraft,
  createEmptyScriptPost,
  draftHasContent,
  draftToPostingScriptData,
  generateNativeBatchSlotsForDraft,
  getDraftRecurringEffectiveTimeSlots,
  getDraftRecurringIntervalMinutes,
  getValidDraftPosts,
  pickScriptPostForIndex,
  postItemHasContent,
  postingScriptDataToDraft,
  sayWhen,
  type ComposerDraftConfig,
  type NativeBatchSlot,
} from '@/utils/composerDraft';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';
import { getTelegramCharLimit, sentLength } from '@/utils/telegramFormat';

const route = useRoute();
const accountsStore = useAccountsStore();
const confirmModal = useConfirmStore();
const layout = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

/** Điện thoại: đang ở phần soạn bài, không thì ở danh sách nhóm */
const pane = ref(Boolean(route.query.chatId));
const panel = ref<'' | 'time' | 'saved' | 'templates'>('');

// Active left-rail / mobile-bottom-sheet account selection ("__selected__" or accountId)
const selectedAccountId = computed({
  get: () => mobileAcc.composerAccountId,
  set: (val: string) => {
    mobileAcc.composerAccountId = val;
  },
});

// Multi-account selected targets
const targets = ref<CampaignTarget[]>([]);

// Shared vs Per-Account Drafts (each nick can have its own multi-post script & schedule!)
const contentScope = ref<'shared' | 'per_account'>('shared');
const perAccountFallback = ref<'shared' | 'skip'>('shared');
const sharedDraft = reactive<ComposerDraftConfig>(createDefaultComposerDraft());
const accountDrafts = reactive<Record<string, ComposerDraftConfig>>({});

function ensureAccountDraft(accId: string): ComposerDraftConfig {
  if (!accountDrafts[accId]) {
    accountDrafts[accId] = createDefaultComposerDraft();
  }
  return accountDrafts[accId];
}

const targetedAccountIds = computed<string[]>(() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of targets.value) {
    if (!seen.has(t.accountId)) {
      seen.add(t.accountId);
      out.push(t.accountId);
    }
  }
  return out;
});

const editingAccountId = computed<string>(() => {
  if (selectedAccountId.value && selectedAccountId.value !== '__selected__') {
    return selectedAccountId.value;
  }
  return (
    targetedAccountIds.value[0] ||
    accountsStore.onlineAccounts[0]?.id ||
    accountsStore.orderedAccounts[0]?.id ||
    ''
  );
});

const isEditingPerAccount = computed(
  () => contentScope.value === 'per_account' && Boolean(editingAccountId.value)
);

const editingAccount = computed(() =>
  editingAccountId.value ? accountsStore.getAccountById(editingAccountId.value) || null : null
);

const activeDraft = computed<ComposerDraftConfig>(() =>
  isEditingPerAccount.value ? ensureAccountDraft(editingAccountId.value) : sharedDraft
);

const activePost = computed<PostScriptItem>(() => {
  const d = activeDraft.value;
  if (!d.posts || d.posts.length === 0) {
    d.posts = [createEmptyScriptPost()];
    d.activePostIndex = 0;
  }
  const idx = Math.max(0, Math.min(d.posts.length - 1, d.activePostIndex));
  if (idx !== d.activePostIndex) d.activePostIndex = idx;
  return d.posts[idx];
});

const editorRenderKey = computed(
  () =>
    `${contentScope.value}__${isEditingPerAccount.value ? editingAccountId.value : 'shared'}__${activePost.value.id}`
);

const configuredAccountIds = computed<string[]>(() =>
  Object.entries(accountDrafts)
    .filter(([, d]) => draftHasContent(d))
    .map(([id]) => id)
);

function accountHasCustomContent(accId: string): boolean {
  return Boolean(accId && draftHasContent(accountDrafts[accId]));
}

// Active Post v-model proxies (seamless reactivity with TelegramEditor & TelegramPreview)
const html = computed<string>({
  get: () => activePost.value.html,
  set: (v) => {
    activePost.value.html = v;
  },
});
const attachments = computed<MediaAttachment[]>({
  get: () => activePost.value.attachments,
  set: (v) => {
    activePost.value.attachments = v;
  },
});
const linkPreview = computed<boolean>({
  get: () => activePost.value.linkPreview,
  set: (v) => {
    activePost.value.linkPreview = v;
  },
});
const silent = computed<boolean>({
  get: () => activePost.value.silent,
  set: (v) => {
    activePost.value.silent = v;
  },
});
const invertMedia = computed<boolean>({
  get: () => activePost.value.invertMedia,
  set: (v) => {
    activePost.value.invertMedia = v;
  },
});

// Bộ đã lưu: nhóm + giờ + bài
const activeSetId = ref<string | null>(null);
const savingSet = ref(false);

const activePostingScript = computed<PostingScriptDoc | null>(() => {
  if (!activeSetId.value) return null;
  return schedulesStore.postingScripts.find((s) => s.id === activeSetId.value) || null;
});

function buildCurrentPostingScriptPayload(
  name: string,
  accountId: string | null
): Omit<PostingScriptDoc, 'id' | 'kind' | 'updatedAt'> {
  const scopedTargets =
    accountId && contentScope.value === 'shared'
      ? targets.value.filter((t) => t.accountId === accountId)
      : [...targets.value];
  const effectiveTargets = scopedTargets.length > 0 ? scopedTargets : [...targets.value];

  const perAccData: Record<string, PostingScriptAccountData> = {};
  if (contentScope.value === 'per_account') {
    for (const [aid, d] of Object.entries(accountDrafts)) {
      if (draftHasContent(d) || effectiveTargets.some((t) => t.accountId === aid)) {
        perAccData[aid] = draftToPostingScriptData(d);
      }
    }
  }

  return {
    name: name.trim(),
    accountId,
    contentScope: contentScope.value,
    perAccountFallback: perAccountFallback.value,
    targets: effectiveTargets,
    sharedData: draftToPostingScriptData(
      accountId && contentScope.value === 'per_account' && accountDrafts[accountId]
        ? accountDrafts[accountId]
        : sharedDraft
    ),
    ...(Object.keys(perAccData).length > 0 ? { perAccountData: perAccData } : {}),
  };
}

async function saveSet(rawName: string, forNick: boolean) {
  const name = rawName.trim();
  if (!name) {
    toast.error('Hãy đặt tên cho bộ này.');
    return;
  }
  if (targets.value.length === 0 && !draftHasContent(activeDraft.value)) {
    toast.error('Hãy chọn nhóm hoặc soạn bài trước đã.');
    return;
  }
  savingSet.value = true;
  try {
    const accId = forNick && editingAccountId.value ? editingAccountId.value : null;
    const payload = buildCurrentPostingScriptPayload(name, accId);
    const id = await schedulesStore.savePostingScript(payload);
    activeSetId.value = id;
    toast.success(`Đã lưu bộ "${name}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSet.value = false;
  }
}

async function updateSet() {
  const cur = activePostingScript.value;
  if (!cur) return;
  savingSet.value = true;
  try {
    const payload = buildCurrentPostingScriptPayload(cur.name, cur.accountId ?? null);
    await schedulesStore.savePostingScript(payload, cur.id);
    toast.success(`Đã lưu thay đổi vào "${cur.name}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSet.value = false;
  }
}

function applySet(script: PostingScriptDoc, scheduleAndTargetsOnly = false) {
  // 1. Restore target groups / channels / topics
  const restoredTargets = (script.targets || []).map((t) => ({ ...t }));
  if (restoredTargets.length > 0) {
    targets.value = restoredTargets;
  }

  // 2. Restore schedule (and posts unless scheduleAndTargetsOnly)
  if (script.contentScope === 'per_account' && script.perAccountData) {
    contentScope.value = 'per_account';
    perAccountFallback.value = script.perAccountFallback || 'shared';
    const keepSharedPosts = scheduleAndTargetsOnly ? sharedDraft.posts : undefined;
    Object.assign(sharedDraft, postingScriptDataToDraft(script.sharedData, keepSharedPosts));
    for (const [accId, data] of Object.entries(script.perAccountData)) {
      const keepOwn =
        scheduleAndTargetsOnly && accountDrafts[accId] ? accountDrafts[accId].posts : undefined;
      accountDrafts[accId] = postingScriptDataToDraft(data, keepOwn);
    }
  } else {
    contentScope.value = 'shared';
    const keepPosts = scheduleAndTargetsOnly ? sharedDraft.posts : undefined;
    Object.assign(sharedDraft, postingScriptDataToDraft(script.sharedData, keepPosts));
  }

  // Focus the script's account so dialogs list matches immediately
  const focusAcc = script.accountId || restoredTargets[0]?.accountId;
  if (focusAcc) {
    selectedAccountId.value = focusAcc;
    accountsStore.watchDialogs(focusAcc);
  }

  activeSetId.value = script.id;
  panel.value = '';
  toast.success(`Đã lấy bộ "${script.name}": ${restoredTargets.length} nhóm.`);
}

async function removeSet(script: PostingScriptDoc) {
  const ok = await confirmModal.ask({
    title: `Xoá bộ "${script.name}"?`,
    message: 'Các bài đã hẹn từ trước vẫn giữ nguyên.',
    confirmText: 'Xoá bộ',
    variant: 'danger',
  });
  if (!ok) return;
  await schedulesStore.deletePostingScript(script.id);
  if (activeSetId.value === script.id) {
    activeSetId.value = null;
  }
}

const batchProgress = ref<{ done: number; total: number; ok: number; failed: number } | null>(null);
const batchCancelRequested = ref(false);
const nowSendProgress = ref<{
  done: number;
  total: number;
  ok: number;
  failed: number;
  currentTitle: string;
  waitingSec: number;
} | null>(null);
const nowCancelRequested = ref(false);

const activeTargetCountForEstimate = computed(() => {
  if (isEditingPerAccount.value) {
    return targets.value.filter((t) => t.accountId === editingAccountId.value).length;
  }
  return targets.value.length;
});

const submitting = ref(false);

const selectedCountByAccount = computed(() => {
  const map: Record<string, number> = {};
  for (const t of targets.value) {
    map[t.accountId] = (map[t.accountId] || 0) + 1;
  }
  return map;
});

function applyComposerRoutePreset() {
  const qAcc = typeof route.query.accountId === 'string' ? route.query.accountId.trim() : '';
  const qChat = typeof route.query.chatId === 'string' ? route.query.chatId.trim() : '';
  const qTitle = typeof route.query.chatTitle === 'string' ? route.query.chatTitle.trim() : '';
  const qMode = typeof route.query.mode === 'string' ? route.query.mode.trim() : '';

  if (qMode === 'native_schedule' || qMode === 'recurring_campaign' || qMode === 'now') {
    activeDraft.value.dispatchMode = qMode;
  }

  if (qAcc) {
    selectedAccountId.value = qAcc;
    accountsStore.watchDialogs(qAcc);

    if (qChat) {
      pane.value = true;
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
      const alreadyHas = targets.value.some((t) => t.accountId === qAcc && t.chatId === qChat);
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

const uniqueAccountCount = computed(() => targetedAccountIds.value.length);

const primaryTarget = computed(() => {
  if (isEditingPerAccount.value) {
    return (
      targets.value.find((t) => t.accountId === editingAccountId.value) || targets.value[0] || null
    );
  }
  return targets.value[0] || null;
});

const previewSender = computed(() => {
  const accId = isEditingPerAccount.value
    ? editingAccountId.value
    : primaryTarget.value?.accountId ||
      (selectedAccountId.value !== '__selected__' ? selectedAccountId.value : '');
  return (
    accountsStore.getAccountById(accId) ||
    accountsStore.onlineAccounts[0] ||
    accountsStore.orderedAccounts[0] ||
    null
  );
});

const plainLength = computed(() => sentLength(html.value));
const charLimit = computed(() =>
  getTelegramCharLimit(attachments.value.length > 0, Boolean(previewSender.value?.isPremium))
);
const isOverLimit = computed(() => plainLength.value > charLimit.value);

// Multi-Post Script Actions
function addPostToScript() {
  const d = activeDraft.value;
  d.posts.push(createEmptyScriptPost());
  d.activePostIndex = d.posts.length - 1;
}

function duplicateActiveScriptPost() {
  const d = activeDraft.value;
  const copy = cloneScriptPost(activePost.value, true);
  if (copy.label) copy.label = `${copy.label} (bản sao)`;
  d.posts.splice(d.activePostIndex + 1, 0, copy);
  d.activePostIndex += 1;
  toast.info(`Đã nhân bản thành Bài ${d.activePostIndex + 1}.`);
}

function moveActiveScriptPost(delta: -1 | 1) {
  const d = activeDraft.value;
  const idx = d.activePostIndex;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= d.posts.length) return;
  const [item] = d.posts.splice(idx, 1);
  d.posts.splice(nextIdx, 0, item);
  d.activePostIndex = nextIdx;
}

function removeScriptPost(idx: number) {
  const d = activeDraft.value;
  if (d.posts.length <= 1) return;
  d.posts.splice(idx, 1);
  d.activePostIndex = Math.max(0, Math.min(d.posts.length - 1, d.activePostIndex));
}

// Per-Account Draft Helpers
function copySharedToEditingAccount() {
  if (!editingAccountId.value) return;
  accountDrafts[editingAccountId.value] = cloneComposerDraft(sharedDraft);
  toast.info(
    `Đã chép nội dung & lịch từ bản Chung sang nick ${editingAccount.value?.nick || editingAccountId.value}.`
  );
}

function applyScheduleToAllTargetedAccounts() {
  const src = activeDraft.value;
  const ids = targetedAccountIds.value.filter((id) => id !== editingAccountId.value);
  if (ids.length === 0) {
    toast.info('Hãy chọn nhóm của các nick khác trước.');
    return;
  }
  for (const id of ids) {
    const dst = ensureAccountDraft(id);
    copyScheduleSettings(src, dst);
  }
  toast.success(`Đã áp chế độ & lịch hẹn cho ${ids.length} nick khác!`);
}

function clearEditingAccountDraft() {
  if (!editingAccountId.value) return;
  accountDrafts[editingAccountId.value] = createDefaultComposerDraft();
  toast.info(
    `Đã xoá bản soạn riêng của nick ${editingAccount.value?.nick || editingAccountId.value}.`
  );
}

async function resetDraft() {
  if (!draftHasContent(activeDraft.value)) return;
  const ok = await confirmModal.ask({
    title: 'Xoá bản nháp đang soạn',
    message: isEditingPerAccount.value
      ? `Xoá toàn bộ bài đang soạn cho nick "${editingAccount.value?.nick || editingAccountId.value}"?`
      : 'Xoá hết chữ và ảnh của mọi bài đang soạn?',
    confirmText: 'Xoá nháp',
    variant: 'warning',
  });
  if (!ok) return;
  activeDraft.value.posts = [createEmptyScriptPost()];
  activeDraft.value.activePostIndex = 0;
  toast.info('Đã làm mới khung soạn bài.');
}

interface ResolvedDispatchUnit {
  accountId: string | null;
  accountNick: string;
  draft: ComposerDraftConfig;
  posts: PostScriptItem[];
  targets: CampaignTarget[];
}

function resolveDispatchUnits(): { units: ResolvedDispatchUnit[]; skippedNicks: string[] } {
  const skippedNicks: string[] = [];

  if (contentScope.value === 'shared') {
    const validShared = getValidDraftPosts(sharedDraft);
    return {
      units: [
        {
          accountId: null,
          accountNick: 'Tất cả nick',
          draft: sharedDraft,
          posts: validShared,
          targets: [...targets.value],
        },
      ],
      skippedNicks,
    };
  }

  // Per-account mode: resolve each targeted account's own draft (or fallback)
  const units: ResolvedDispatchUnit[] = [];
  for (const accId of targetedAccountIds.value) {
    const accTargets = targets.value.filter((t) => t.accountId === accId);
    const accNick = accountsStore.getAccountById(accId)?.nick || accId;
    const own = accountDrafts[accId];
    if (own && draftHasContent(own)) {
      units.push({
        accountId: accId,
        accountNick: accNick,
        draft: own,
        posts: getValidDraftPosts(own),
        targets: accTargets,
      });
    } else if (perAccountFallback.value === 'shared' && draftHasContent(sharedDraft)) {
      units.push({
        accountId: accId,
        accountNick: accNick,
        draft: sharedDraft,
        posts: getValidDraftPosts(sharedDraft),
        targets: accTargets,
      });
    } else {
      skippedNicks.push(accNick);
    }
  }
  return { units, skippedNicks };
}

const submitButtonMode = computed<'mixed' | 'recurring' | 'native_batch' | 'native_single' | 'now'>(
  () => {
    if (contentScope.value === 'per_account' && targetedAccountIds.value.length > 1) {
      const { units } = resolveDispatchUnits();
      if (units.length > 1) {
        const modes = new Set(
          units.map((u) =>
            u.draft.dispatchMode === 'native_schedule'
              ? `native_${u.draft.nativeSubMode}`
              : u.draft.dispatchMode
          )
        );
        if (modes.size > 1) return 'mixed';
      }
    }
    if (activeDraft.value.dispatchMode === 'recurring_campaign') return 'recurring';
    if (
      activeDraft.value.dispatchMode === 'native_schedule' &&
      activeDraft.value.nativeSubMode === 'batch'
    )
      return 'native_batch';
    if (activeDraft.value.dispatchMode === 'native_schedule') return 'native_single';
    return 'now';
  }
);

async function handleSubmit() {
  if (targets.value.length === 0) {
    pane.value = false;
    toast.error('Hãy chọn ít nhất một nhóm hoặc kênh trước.');
    return;
  }

  const { units, skippedNicks } = resolveDispatchUnits();
  if (units.length === 0) {
    toast.error(
      contentScope.value === 'per_account'
        ? 'Chưa nick nào có bài để đăng.'
        : 'Hãy nhập nội dung bài viết hoặc đính kèm ảnh/video.'
    );
    return;
  }

  // Pre-validate every unit before executing any command
  for (const unit of units) {
    if (unit.posts.length === 0) {
      toast.error(`Nick "${unit.accountNick}" chưa có nội dung bài viết hoặc ảnh/video.`);
      return;
    }
    const acc = unit.accountId ? accountsStore.getAccountById(unit.accountId) : previewSender.value;
    const isPrem = Boolean(acc?.isPremium);
    for (let pi = 0; pi < unit.posts.length; pi++) {
      const p = unit.posts[pi];
      const len = sentLength(p.html);
      const limit = getTelegramCharLimit(p.attachments.length > 0, isPrem);
      if (len > limit) {
        toast.error(
          `${unit.accountNick} — Bài ${pi + 1} vượt quá giới hạn ${limit} ký tự (${len}/${limit}).`
        );
        return;
      }
    }

    const d = unit.draft;
    if (d.dispatchMode === 'recurring_campaign') {
      const isDW = d.recurringType === 'daily' || d.recurringType === 'weekly';
      if (isDW && getDraftRecurringEffectiveTimeSlots(d).length === 0) {
        toast.error(`${unit.accountNick}: hãy chọn ít nhất 1 khung giờ đăng hợp lệ trong ngày.`);
        return;
      }
      if (d.recurringType === 'weekly' && d.daysOfWeek.length === 0) {
        toast.error(`${unit.accountNick}: hãy chọn ít nhất 1 thứ trong tuần.`);
        return;
      }
      if (
        d.recurringType !== 'once_multi' &&
        d.recurringStartDate &&
        d.recurringEndDate &&
        d.recurringEndDate < d.recurringStartDate
      ) {
        toast.error(`${unit.accountNick}: Tới ngày phải lớn hơn hoặc bằng Từ ngày.`);
        return;
      }
    } else if (d.dispatchMode === 'native_schedule' && d.nativeSubMode === 'batch') {
      const { slots, truncated } = generateNativeBatchSlotsForDraft(d);
      if (slots.length === 0) {
        toast.error(`${unit.accountNick}: chưa có giờ hẹn nào ở phía trước.`);
        return;
      }
      if (slots.length > 100 || truncated) {
        toast.error(
          `${unit.accountNick}: Telegram giới hạn tối đa 100 bài hẹn giờ trên mỗi nhóm (đang tạo ${slots.length}${truncated ? '+' : ''}).`
        );
        return;
      }
    } else if (d.dispatchMode === 'native_schedule') {
      const ms = new Date(d.nativeDateTime).getTime();
      if (!Number.isFinite(ms) || ms <= Date.now() + 20_000) {
        toast.error(`${unit.accountNick}: giờ hẹn phải sau lúc này ít nhất 1 phút.`);
        return;
      }
    }
  }

  submitting.value = true;
  try {
    const directUnits = units;
    const summaryParts: string[] = [];
    const errors: string[] = [];
    let anyCancelled = false;

    // 1. Direct Recurring Campaigns
    const recurringUnits = directUnits.filter((u) => u.draft.dispatchMode === 'recurring_campaign');
    let savedRecurringCount = 0;
    for (const unit of recurringUnits) {
      const d = unit.draft;
      const isDW = d.recurringType === 'daily' || d.recurringType === 'weekly';
      const effectiveSlots = isDW ? getDraftRecurringEffectiveTimeSlots(d) : undefined;
      const effectiveTimeOfDay = isDW
        ? effectiveSlots?.[0] || d.timeOfDay
        : d.recurringType === 'interval'
          ? d.recurringIntervalStartTime || undefined
          : undefined;
      const effectiveIntervalMin = getDraftRecurringIntervalMinutes(d);
      const startDateVal = d.recurringType !== 'once_multi' ? d.recurringStartDate || null : null;
      const endDateVal = d.recurringType !== 'once_multi' ? d.recurringEndDate || null : null;

      const nextRunAt = computeClientNextRunAt({
        mode: d.recurringType,
        onceDateTimeIso: d.onceMultiDateTime,
        timeOfDay: effectiveTimeOfDay,
        timeSlots: effectiveSlots,
        daysOfWeek: d.daysOfWeek,
        intervalMinutes: effectiveIntervalMin,
        startDate: startDateVal,
        endDate: endDateVal,
      });

      if (nextRunAt === null) {
        errors.push(`${unit.accountNick}: không có lần đăng nào trong khoảng ngày đã chọn.`);
        continue;
      }

      const firstPost = unit.posts[0];
      const defaultName =
        contentScope.value === 'per_account'
          ? `[${unit.accountNick}] ${unit.targets[0].chatTitle}${unit.targets.length > 1 ? ` (+${unit.targets.length - 1})` : ''}`
          : `Lịch ${unit.targets[0].chatTitle}${unit.targets.length > 1 ? ` (+${unit.targets.length - 1})` : ''}`;

      await schedulesStore.saveCampaign({
        name: d.campaignName.trim() || defaultName,
        mode: d.recurringType,
        enabled: true,
        html: firstPost.html,
        attachments: firstPost.attachments,
        linkPreview: firstPost.linkPreview,
        silent: firstPost.silent,
        invertMedia: firstPost.invertMedia,
        ...(unit.posts.length > 1
          ? {
              scriptPosts: unit.posts.map((p) => cloneScriptPost(p)),
              scriptRotationMode: d.scriptRotationMode,
              scriptNextIndex: 0,
            }
          : {}),
        targets: unit.targets,
        ...(effectiveTimeOfDay ? { timeOfDay: effectiveTimeOfDay } : {}),
        ...(effectiveSlots && effectiveSlots.length > 0 ? { timeSlots: effectiveSlots } : {}),
        daysOfWeek: d.daysOfWeek,
        intervalMinutes: effectiveIntervalMin,
        startDate: startDateVal,
        endDate: endDateVal,
        timezone: 'Asia/Ho_Chi_Minh',
        delayMinSec: Math.max(2, Number(d.delayMinSec || 10)),
        delayMaxSec: Math.max(Number(d.delayMinSec || 10), Number(d.delayMaxSec || 30)),
        nextRunAt,
      });
      savedRecurringCount++;
    }
    if (savedRecurringCount > 0) {
      summaryParts.push(`đã bật ${savedRecurringCount} lịch lặp`);
    }

    // 3. Direct Native Batch Schedule (with Multi-Post Script rotation per slot!)
    const batchUnits = directUnits.filter(
      (u) => u.draft.dispatchMode === 'native_schedule' && u.draft.nativeSubMode === 'batch'
    );
    if (batchUnits.length > 0) {
      const jobs: Array<{
        target: CampaignTarget;
        slot: NativeBatchSlot;
        post: PostScriptItem;
        jitterMin: number;
      }> = [];
      for (const unit of batchUnits) {
        const { slots } = generateNativeBatchSlotsForDraft(unit.draft);
        for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
          const slot = slots[slotIdx];
          const { post } = pickScriptPostForIndex(
            unit.posts,
            slotIdx,
            unit.draft.scriptRotationMode
          );
          for (const target of unit.targets) {
            jobs.push({
              target,
              slot,
              post,
              jitterMin: Math.max(0, Number(unit.draft.batchJitterMin || 0)),
            });
          }
        }
      }

      batchCancelRequested.value = false;
      batchProgress.value = { done: 0, total: jobs.length, ok: 0, failed: 0 };
      const minAllowedUnix = Math.floor((Date.now() + 60_000) / 1000);
      const uniqueRefreshPairs = new Map<string, CampaignTarget>();

      for (let i = 0; i < jobs.length; i++) {
        if (batchCancelRequested.value) {
          anyCancelled = true;
          break;
        }
        const { target, slot, post, jitterMin } = jobs[i];
        uniqueRefreshPairs.set(`${target.accountId}__${target.chatId}`, target);
        const jitterRangeMs = jitterMin * 60_000;
        const jitterOffset =
          jitterRangeMs > 0 ? Math.round((Math.random() * 2 - 1) * jitterRangeMs) : 0;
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
              html: post.html,
              attachments: post.attachments,
              linkPreview: post.linkPreview,
              silent: post.silent,
              invertMedia: post.invertMedia,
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

        if (i < jobs.length - 1 && !batchCancelRequested.value) {
          await new Promise((r) => setTimeout(r, 850));
        }
      }

      for (const t of uniqueRefreshPairs.values()) {
        dispatchWorkerCommand(
          'fetch_native_scheduled',
          { chatId: t.chatId, chatTitle: t.chatTitle },
          t.accountId
        ).catch(() => undefined);
      }

      if (batchProgress.value.ok > 0) {
        summaryParts.push(`đã hẹn ${batchProgress.value.ok}/${batchProgress.value.total} bài`);
      }
    }

    // 4. Direct Native Single Schedule OR Immediate Send (with multi-post rotation across targets)
    const singleOrNowUnits = directUnits.filter(
      (u) =>
        u.draft.dispatchMode === 'now' ||
        (u.draft.dispatchMode === 'native_schedule' && u.draft.nativeSubMode === 'single')
    );

    if (singleOrNowUnits.length > 0) {
      const sendJobs: Array<{
        target: CampaignTarget;
        post: PostScriptItem;
        scheduleUnix: number | null;
        repeatSec: number | null;
        pacingMin: number;
        pacingMax: number;
      }> = [];

      for (const unit of singleOrNowUnits) {
        const d = unit.draft;
        const scheduleUnix =
          d.dispatchMode === 'native_schedule'
            ? Math.floor(new Date(d.nativeDateTime).getTime() / 1000)
            : null;
        const repeatSec = scheduleUnix && d.nativeRepeatSec > 0 ? d.nativeRepeatSec : null;
        const pacingMin = Math.max(0, Math.min(600, Math.floor(Number(d.nowDelayMinSec) || 0)));
        const pacingMax = Math.max(
          pacingMin,
          Math.min(900, Math.floor(Number(d.nowDelayMaxSec) || pacingMin))
        );

        for (let ti = 0; ti < unit.targets.length; ti++) {
          const { post } = pickScriptPostForIndex(unit.posts, ti, d.scriptRotationMode);
          sendJobs.push({
            target: unit.targets[ti],
            post,
            scheduleUnix,
            repeatSec,
            pacingMin,
            pacingMax,
          });
        }
      }

      const hasImmediateMulti =
        sendJobs.some((j) => j.scheduleUnix === null) && sendJobs.length > 1;
      if (hasImmediateMulti) {
        nowCancelRequested.value = false;
        nowSendProgress.value = {
          done: 0,
          total: sendJobs.length,
          ok: 0,
          failed: 0,
          currentTitle: sendJobs[0]?.target.chatTitle || '',
          waitingSec: 0,
        };
      }

      let okSingleNow = 0;
      for (let i = 0; i < sendJobs.length; i++) {
        if (hasImmediateMulti && nowCancelRequested.value) {
          anyCancelled = true;
          break;
        }
        const job = sendJobs[i];
        if (nowSendProgress.value) {
          nowSendProgress.value.currentTitle = job.target.chatTitle;
          nowSendProgress.value.waitingSec = 0;
        }

        try {
          await dispatchWorkerCommand(
            'send_post',
            {
              chatId: job.target.chatId,
              chatTitle: job.target.chatTitle,
              html: job.post.html,
              attachments: job.post.attachments,
              linkPreview: job.post.linkPreview,
              silent: job.post.silent,
              invertMedia: job.post.invertMedia,
              topMsgId: job.target.topMsgId ?? null,
              scheduleDate: job.scheduleUnix,
              scheduleRepeatPeriod: job.repeatSec,
            },
            job.target.accountId
          );
          okSingleNow++;
          if (nowSendProgress.value) nowSendProgress.value.ok = okSingleNow;
        } catch (err) {
          if (errors.length < 6) {
            errors.push(`${job.target.chatTitle}: ${(err as Error).message}`);
          }
          if (nowSendProgress.value) nowSendProgress.value.failed += 1;
        }

        if (nowSendProgress.value) {
          nowSendProgress.value.done = i + 1;
        }

        if (
          hasImmediateMulti &&
          job.scheduleUnix === null &&
          i < sendJobs.length - 1 &&
          !nowCancelRequested.value
        ) {
          const waitSec =
            job.pacingMax > job.pacingMin
              ? job.pacingMin + Math.floor(Math.random() * (job.pacingMax - job.pacingMin + 1))
              : job.pacingMin;
          for (let remain = waitSec; remain > 0; remain--) {
            if (nowCancelRequested.value) break;
            if (nowSendProgress.value) {
              nowSendProgress.value.waitingSec = remain;
              nowSendProgress.value.currentTitle = sendJobs[i + 1]?.target.chatTitle || '';
            }
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }

      if (okSingleNow > 0) {
        const allScheduled = sendJobs.every((j) => j.scheduleUnix !== null);
        summaryParts.push(
          allScheduled
            ? `đã hẹn ${okSingleNow}/${sendJobs.length} bài`
            : `đã đăng ${okSingleNow}/${sendJobs.length} bài`
        );
      }
    }

    if (summaryParts.length > 0) {
      const skippedText =
        skippedNicks.length > 0 ? ` (bỏ qua ${skippedNicks.length} nick chưa soạn riêng)` : '';
      toast.success(
        `${anyCancelled ? 'Đã dừng giữa chừng, ' : 'Xong, '}${summaryParts.join(', ')}${skippedText}.`
      );
    }

    if (errors.length === 0 && !anyCancelled && summaryParts.length > 0) {
      if (contentScope.value === 'shared') {
        sharedDraft.posts = [createEmptyScriptPost()];
        sharedDraft.activePostIndex = 0;
        sharedDraft.campaignName = '';
      }
    }

    if (errors.length > 0) {
      toast.error(errors.join(' | '));
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
    batchProgress.value = null;
    batchCancelRequested.value = false;
    nowSendProgress.value = null;
    nowCancelRequested.value = false;
  }
}

function loadTemplate(tpl: PostTemplateDoc, appendAsNewPost = false) {
  const d = activeDraft.value;
  if (appendAsNewPost) {
    const incoming: PostScriptItem[] =
      Array.isArray(tpl.scriptPosts) && tpl.scriptPosts.length > 0
        ? tpl.scriptPosts.map((p) => cloneScriptPost(p, true))
        : [
            {
              ...createEmptyScriptPost(tpl.title),
              html: tpl.html,
              attachments: [...(tpl.attachments || [])],
              linkPreview: tpl.linkPreview !== false,
              silent: Boolean(tpl.silent),
              invertMedia: Boolean(tpl.invertMedia),
            },
          ];
    d.posts.push(...incoming);
    d.activePostIndex = d.posts.length - 1;
  } else if (Array.isArray(tpl.scriptPosts) && tpl.scriptPosts.length > 0) {
    d.posts = tpl.scriptPosts.map((p) => cloneScriptPost(p, true));
    d.activePostIndex = 0;
    if (tpl.scriptRotationMode) d.scriptRotationMode = tpl.scriptRotationMode;
  } else {
    Object.assign(activePost.value, {
      html: tpl.html,
      attachments: [...(tpl.attachments || [])],
      linkPreview: tpl.linkPreview !== false,
      silent: Boolean(tpl.silent),
      invertMedia: Boolean(tpl.invertMedia),
    });
  }
  panel.value = '';
}

// Cột nick
const rows = computed<PickRow[]>(() =>
  accountsStore.orderedAccounts.map((acc) => {
    const state = telegramNickState(acc);
    const n = selectedCountByAccount.value[acc.id] || 0;
    const own = contentScope.value === 'per_account' && accountHasCustomContent(acc.id);
    return {
      ...state,
      id: acc.id,
      name: acc.nick,
      sub: state.off
        ? state.sub
        : [n ? `${n} nhóm` : 'Chưa chọn', own ? 'bài riêng' : ''].filter(Boolean).join(' · '),
      count: 0,
      acc,
    };
  })
);
/** Đổi nick ở điện thoại thì về danh sách nhóm của nick đó */
function pickNick(id: string): void {
  handleSelectAccount(id);
  pane.value = false;
}

const ownPosts = computed({
  get: () => contentScope.value === 'per_account',
  set: (on: boolean) => {
    contentScope.value = on ? 'per_account' : 'shared';
  },
});
/** Mỗi nick một bài: nick đã chọn nhóm hoặc đã soạn */
const ownNicks = computed(() => [
  ...new Set(
    [...targetedAccountIds.value, ...configuredAccountIds.value, editingAccountId.value].filter(
      Boolean
    )
  ),
]);
const nickName = (id: string): string => accountsStore.getAccountById(id)?.nick || id;

const when = computed(() => sayWhen(activeDraft.value));
const slotCount = computed(() => generateNativeBatchSlotsForDraft(activeDraft.value).slots.length);
const headSub = computed(() => {
  const n = targets.value.length;
  if (!n) return 'Chưa chọn nhóm nào';
  const nicks = targetedAccountIds.value;
  return `Đăng vào ${n} nhóm bằng ${nicks.length > 1 ? `${nicks.length} nick` : nickName(nicks[0])}`;
});
function setMode(mode: ComposerDraftConfig['dispatchMode']): void {
  activeDraft.value.dispatchMode = mode;
  if (mode !== 'now') panel.value = 'time';
}
const pace = computed(() => {
  const d = activeDraft.value;
  return d.nowDelayMaxSec
    ? `Nghỉ ${d.nowDelayMinSec} đến ${Math.max(d.nowDelayMinSec, d.nowDelayMaxSec)} giây`
    : 'Đăng liền nhau';
});

const progress = computed(() => {
  const now = nowSendProgress.value;
  const p = now || batchProgress.value;
  if (!p) return null;
  const next = now?.currentTitle
    ? now.waitingSec
      ? `, ${now.waitingSec} giây nữa đăng vào ${now.currentTitle}`
      : `, đang đăng vào ${now.currentTitle}`
    : '';
  return {
    text: `${now ? 'Đã đăng' : 'Đã hẹn'} ${p.done}/${p.total}${p.failed ? `, lỗi ${p.failed}` : ''}${next}`,
    percent: (p.done / Math.max(1, p.total)) * 100,
  };
});
function stop(): void {
  nowCancelRequested.value = true;
  batchCancelRequested.value = true;
}
const goText = computed(() => {
  const n = targets.value.length;
  const groups = n ? ` ${n} nhóm` : '';
  return {
    mixed: `Đăng theo từng nick`,
    recurring: `Bật lịch${groups}`,
    native_batch: `Hẹn ${slotCount.value * activeTargetCountForEstimate.value || ''} bài`,
    native_single: `Hẹn${groups}`,
    now: `Đăng${groups}`,
  }[submitButtonMode.value];
});
/** Mỗi bài lần lượt đi đâu */
const turnText = computed(() => {
  const d = activeDraft.value;
  const who =
    d.dispatchMode === 'recurring_campaign' ||
    (d.dispatchMode === 'native_schedule' && d.nativeSubMode === 'batch')
      ? 'Mỗi giờ đăng'
      : 'Mỗi nhóm';
  return d.scriptRotationMode === 'random'
    ? `${who} một bài ngẫu nhiên`
    : `${who} một bài, lần lượt`;
});

const menu = computed<MoreItem[]>(() => {
  const d = activeDraft.value;
  const many = d.posts.length > 1;
  const others = targetedAccountIds.value.filter((id) => id !== editingAccountId.value).length;
  return [
    { label: 'Nhân đôi bài này', icon: Copy, run: duplicateActiveScriptPost },
    ...(many
      ? [
          {
            label: 'Đưa bài này lên trước',
            icon: ArrowLeft,
            disabled: d.activePostIndex === 0,
            run: () => moveActiveScriptPost(-1),
          },
          {
            label: 'Đưa bài này ra sau',
            icon: ArrowRight,
            disabled: d.activePostIndex >= d.posts.length - 1,
            run: () => moveActiveScriptPost(1),
          },
        ]
      : []),
    ...(isEditingPerAccount.value
      ? [
          { label: 'Chép từ bài chung', icon: Copy, run: copySharedToEditingAccount },
          {
            label: `Dùng giờ này cho ${others} nick khác`,
            icon: CalendarClock,
            disabled: !others,
            run: applyScheduleToAllTargetedAccounts,
          },
          {
            label: 'Bỏ bài riêng của nick này',
            icon: Trash2,
            disabled: !accountHasCustomContent(editingAccountId.value),
            run: clearEditingAccountDraft,
          },
        ]
      : []),
    {
      label: 'Xoá hết, soạn lại',
      icon: RotateCcw,
      disabled: !draftHasContent(d),
      run: () => void resetDraft(),
    },
  ];
});
</script>

<template>
  <PageColumns :open="pane">
    <template #rail>
      <PageRail
        :model-value="selectedAccountId"
        title="Nick Telegram"
        add-to="/accounts"
        :rows="rows"
        :top="{
          id: '__selected__',
          name: 'Đã chọn',
          short: 'Đã chọn',
          sub: targets.length
            ? `${targets.length} nhóm, ${uniqueAccountCount} nick`
            : 'Chưa chọn nhóm nào',
          icon: CheckCircle2,
        }"
        sortable
        @update:model-value="pickNick"
      />
    </template>

    <template #list>
      <TargetDialogList
        :selected-account-id="selectedAccountId"
        :targets="targets"
        @toggle-target="toggleTarget"
        @add-targets="addTargets"
        @remove-target="removeTarget"
        @clear-account-targets="clearAccountTargets"
        @clear-all-targets="clearAllTargets"
      >
        <template v-if="!layout.isDesktop" #foot>
          <button type="button" class="pbtn is-main w-full" @click="pane = true">
            <PencilLine class="h-4 w-4" />
            {{ targets.length ? `Soạn bài cho ${targets.length} nhóm` : 'Soạn bài' }}
          </button>
        </template>
      </TargetDialogList>
    </template>

    <PageHead
      :title="activePostingScript?.name || 'Bài mới'"
      :sub="headSub"
      back
      @back="pane = false"
    >
      <template v-if="previewSender" #lead>
        <TelegramAvatar
          :account-id="previewSender.id"
          entity-id="me"
          :has-photo="previewSender.hasPhoto"
          :name="previewSender.nick"
          :fallback-color="previewSender.color"
          size="rail"
        />
      </template>
      <button
        type="button"
        class="icon-btn"
        :class="panel === 'saved' ? 'is-on' : ''"
        title="Bộ đã lưu: nhóm, giờ và bài"
        aria-label="Bộ đã lưu: nhóm, giờ và bài"
        @click="panel = 'saved'"
      >
        <Bookmark class="h-5 w-5" />
      </button>
      <MoreMenu :items="menu" />
    </PageHead>

    <div class="shrink-0 space-y-2 border-b border-black/30 bg-[#17212b] px-4 py-2.5 text-[13px]">
      <div v-if="isEditingPerAccount" class="no-scrollbar flex gap-1.5 overflow-x-auto">
        <button
          v-for="id in ownNicks"
          :key="id"
          type="button"
          class="chip"
          :class="id === editingAccountId ? 'is-on' : ''"
          @click="handleSelectAccount(id)"
        >
          <span
            class="h-2 w-2 rounded-full"
            :class="accountHasCustomContent(id) ? 'bg-[#4dcd7e]' : 'bg-white/30'"
          />
          {{ nickName(id) }}
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <span
          v-for="(post, i) in activeDraft.posts"
          :key="post.id"
          class="chip !gap-0 !px-0"
          :class="activeDraft.activePostIndex === i ? 'is-on' : ''"
        >
          <button
            type="button"
            class="h-full max-w-40 cursor-pointer truncate px-3"
            :aria-pressed="activeDraft.activePostIndex === i"
            @click="activeDraft.activePostIndex = i"
          >
            {{ post.label?.trim() || `Bài ${i + 1}` }}
          </button>
          <button
            v-if="activeDraft.posts.length > 1 && activeDraft.activePostIndex === i"
            type="button"
            class="-ml-1.5 h-full cursor-pointer pr-2.5 opacity-80 hover:opacity-100"
            :aria-label="`Xoá bài ${i + 1}`"
            @click="removeScriptPost(i)"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </span>
        <button
          type="button"
          class="chip"
          title="Nhiều bài thì mỗi nhóm hoặc mỗi giờ đăng một bài khác nhau"
          @click="addPostToScript"
        >
          <Plus class="h-3.5 w-3.5" /> Thêm bài
        </button>
        <button type="button" class="chip" @click="panel = 'templates'">
          <FileText class="h-3.5 w-3.5" /> Bài mẫu
        </button>
        <label class="ml-auto flex cursor-pointer items-center gap-2 text-slate-300">
          Mỗi nick một bài riêng
          <SwitchToggle v-model="ownPosts" small label="Mỗi nick một bài riêng" />
        </label>
      </div>
      <div
        v-if="activeDraft.posts.length > 1"
        class="flex flex-wrap items-center gap-x-3 gap-y-1.5"
      >
        <input
          v-model="activePost.label"
          type="text"
          class="field !w-44 !py-1.5"
          :placeholder="`Tên bài ${activeDraft.activePostIndex + 1}`"
          :aria-label="`Tên bài ${activeDraft.activePostIndex + 1}`"
        />
        <button
          type="button"
          class="cursor-pointer text-slate-400 underline decoration-dotted underline-offset-4 hover:text-white"
          title="Bấm để đổi"
          @click="
            activeDraft.scriptRotationMode =
              activeDraft.scriptRotationMode === 'random' ? 'round_robin' : 'random'
          "
        >
          {{ turnText }}
        </button>
      </div>
      <button
        v-if="ownPosts"
        type="button"
        class="cursor-pointer text-slate-400 underline decoration-dotted underline-offset-4 hover:text-white"
        title="Bấm để đổi"
        @click="perAccountFallback = perAccountFallback === 'shared' ? 'skip' : 'shared'"
      >
        {{
          perAccountFallback === 'shared'
            ? 'Nick chưa có bài riêng thì đăng bài chung'
            : 'Nick chưa có bài riêng thì bỏ qua'
        }}
      </button>
    </div>

    <ChatStage :note="postItemHasContent(activePost) ? 'Bài sẽ hiện trong nhóm như thế này' : ''">
      <p
        v-if="!postItemHasContent(activePost)"
        class="m-auto max-w-xs text-center text-sm text-slate-400"
      >
        Gõ bài hoặc thêm ảnh ở ô bên dưới, bài sẽ hiện ở đây.
      </p>
      <TelegramBubble
        v-else
        :html="html"
        :files="attachments"
        :invert="invertMedia"
        :time="when"
        :tag="silent ? 'không báo chuông' : ''"
        :group="primaryTarget?.chatTitle"
      >
        <template v-if="previewSender" #avatar>
          <TelegramAvatar
            :account-id="previewSender.id"
            entity-id="me"
            :has-photo="previewSender.hasPhoto"
            :name="previewSender.nick"
            :fallback-color="previewSender.color"
            size="rail"
          />
        </template>
      </TelegramBubble>
    </ChatStage>

    <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
      <div v-if="progress" class="rounded-xl bg-white/5 px-3.5 py-2.5" role="status">
        <div class="flex items-center gap-3">
          <span class="min-w-0 flex-1 truncate text-[13px] text-white">{{ progress.text }}</span>
          <button
            type="button"
            class="cursor-pointer text-[13px] font-semibold text-[#ffb4a8] hover:underline"
            @click="stop"
          >
            Dừng
          </button>
        </div>
        <span class="mt-2 block h-1 overflow-hidden rounded-full bg-white/15"
          ><span
            class="block h-full rounded-full bg-(--chat-tick) transition-[width] duration-500"
            :style="{ width: `${progress.percent}%` }"
        /></span>
      </div>
      <TelegramEditor
        :key="editorRenderKey"
        v-model="html"
        v-model:attachments="attachments"
        v-model:link-preview="linkPreview"
        v-model:silent="silent"
        v-model:invert-media="invertMedia"
        bar
        :is-premium="Boolean(previewSender?.isPremium)"
        placeholder="Viết bài đăng"
      />
      <div class="flex items-center gap-1.5 max-lg:flex-wrap">
        <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
          <button
            type="button"
            class="chip"
            :class="activeDraft.dispatchMode === 'now' ? 'is-on' : ''"
            @click="setMode('now')"
          >
            <Send class="h-3.5 w-3.5" /> Đăng ngay
          </button>
          <button
            type="button"
            class="chip"
            :class="activeDraft.dispatchMode === 'native_schedule' ? 'is-on' : ''"
            @click="setMode('native_schedule')"
          >
            <Clock class="h-3.5 w-3.5" />
            {{ activeDraft.dispatchMode === 'native_schedule' ? when : 'Hẹn giờ' }}
          </button>
          <button
            type="button"
            class="chip"
            :class="activeDraft.dispatchMode === 'recurring_campaign' ? 'is-on' : ''"
            @click="setMode('recurring_campaign')"
          >
            <Repeat class="h-3.5 w-3.5" />
            {{ activeDraft.dispatchMode === 'recurring_campaign' ? when : 'Lặp lại' }}
          </button>
          <button
            v-if="activeDraft.dispatchMode === 'now' && targets.length > 1"
            type="button"
            class="chip"
            title="Nghỉ giữa hai nhóm để khỏi bị Telegram chặn"
            @click="panel = 'time'"
          >
            {{ pace }}
          </button>
        </div>
        <button
          type="button"
          class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
          :disabled="submitting || isOverLimit"
          @click="handleSubmit"
        >
          <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
          <CalendarClock v-else-if="submitButtonMode !== 'now'" class="h-4 w-4" />
          <Send v-else class="h-4 w-4" />
          {{ goText }}
        </button>
      </div>
      <p v-if="isOverLimit" class="!mt-1.5 text-xs text-[#ffb4a8] lg:text-right">
        Bài dài {{ plainLength }} ký tự, Telegram chỉ cho {{ charLimit }}.
      </p>
    </footer>

    <SchedulePanel
      v-if="panel === 'time'"
      :draft="activeDraft"
      :groups="activeTargetCountForEstimate"
      :sub="isEditingPerAccount ? `Riêng cho ${nickName(editingAccountId)}` : when"
      @close="panel = ''"
    />
    <SavedSetPanel
      v-else-if="panel === 'saved'"
      :nick="editingAccount"
      :active-id="activeSetId"
      :busy="savingSet"
      :groups="targets.length"
      :nicks="uniqueAccountCount"
      @close="panel = ''"
      @save="saveSet"
      @update="updateSet"
      @apply="applySet"
      @remove="removeSet"
    />
    <TemplatePanel
      v-else-if="panel === 'templates'"
      :draft="activeDraft"
      :nick="editingAccount"
      @close="panel = ''"
      @load="loadTemplate"
    />
  </PageColumns>
</template>

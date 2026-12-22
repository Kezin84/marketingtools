<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  AlertTriangle,
  AtSign,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileText,
  History,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Send,
  Shield,
  ShieldAlert,
  Shuffle,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
  Zap,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import TelegramPreview from '@/components/composer/TelegramPreview.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import OutreachAccountRail from '@/components/outreach/OutreachAccountRail.vue';
import OutreachResultsPanel from '@/components/outreach/OutreachResultsPanel.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { CRM_TAG_PALETTE, useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { BulkDmMessageVariant, PostTemplateDoc, QuickReplyDoc } from '@/types';
import {
  parseBulkTargetText,
  personalizeHtmlPreview,
  type ParsedTargetEntry,
} from '@/utils/targetParser';
import { extractPlainText, getTelegramCharLimit } from '@/utils/telegramFormat';

interface ScopeDraft {
  campaignName: string;
  rawListText: string;
  multiAccountIds: string[];
  variants: BulkDmMessageVariant[];
  activeVariantIdx: number;
  variantStrategy: 'round_robin' | 'random';
  delayMinSec: number;
  delayMaxSec: number;
  maxPerAccount: number;
  simulateTyping: boolean;
  skipExistingInbox: boolean;
  skipPreviouslySent: boolean;
  skipBlacklist: boolean;
  autoCrmTagIds: string[];
}

const DELAY_PRESETS = [
  { label: 'Nhanh (20–40s)', min: 20, max: 40 },
  { label: 'An toàn (45–90s)', min: 45, max: 90 },
  { label: 'Siêu sạch (60–120s)', min: 60, max: 120 },
] as const;

const accountsStore = useAccountsStore();
const bulkDmStore = useBulkDmStore();
const crmStore = useCrmStore();
const inboxStore = useInboxStore();
const layoutStore = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

const selectedAccountId = computed({
  get: () => mobileAcc.outreachAccountId,
  set: (val: string) => {
    mobileAcc.outreachAccountId = val;
  },
});

const mobileTab = ref<'compose' | 'results'>('compose');
const selectedCampaignId = ref('');
const showPreview = ref(false);
const previewSpinIdx = ref(0);
const showInvalidDetails = ref(false);
const showParsedChips = ref(true);
const showTemplatePicker = ref(false);
const templateSearch = ref('');
const showAddTagInline = ref(false);
const newTagLabel = ref('');
const newTagColor = ref(CRM_TAG_PALETTE[0]);
const savingNewTag = ref(false);
const submitting = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

function makeEmptyVariant(index: number): BulkDmMessageVariant {
  return {
    id: `var_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 5)}`,
    label: `Mẫu ${index}`,
    html: '',
    attachments: [],
    linkPreview: true,
    silent: false,
    invertMedia: false,
  };
}

function createDefaultDraft(isMulti: boolean): ScopeDraft {
  return {
    campaignName: '',
    rawListText: '',
    multiAccountIds: isMulti ? accountsStore.onlineAccounts.map((a) => a.id) : [],
    variants: [makeEmptyVariant(1)],
    activeVariantIdx: 0,
    variantStrategy: 'round_robin',
    delayMinSec: 45,
    delayMaxSec: 90,
    maxPerAccount: 20,
    simulateTyping: true,
    skipExistingInbox: true,
    skipPreviouslySent: true,
    skipBlacklist: true,
    autoCrmTagIds: crmStore.tagMap.new ? ['new'] : [],
  };
}

// Independent draft per nick (plus __multi__) so switching nicks preserves each nick's list & message
const draftsByScope = reactive<Record<string, ScopeDraft>>({});

function ensureScopeDraft(scopeId: string): ScopeDraft {
  const key = scopeId || '__multi__';
  if (!draftsByScope[key]) {
    draftsByScope[key] = createDefaultDraft(key === '__multi__');
  }
  return draftsByScope[key];
}

// Default to first online account when entering Outreach view
watch(
  () => accountsStore.orderedAccounts,
  (list) => {
    if (!selectedAccountId.value && list.length > 0) {
      const first = list.find((a) => a.status === 'online') || list[0];
      selectedAccountId.value = first.id;
    }
    const multiDraft = draftsByScope.__multi__;
    if (multiDraft && multiDraft.multiAccountIds.length === 0 && list.length > 0) {
      multiDraft.multiAccountIds = list.filter((a) => a.status === 'online').map((a) => a.id);
    }
  },
  { immediate: true }
);

const isMultiMode = computed(() => selectedAccountId.value === '__multi__');

const activeAccount = computed(() =>
  !isMultiMode.value && selectedAccountId.value
    ? accountsStore.getAccountById(selectedAccountId.value) || null
    : null
);

const draft = computed<ScopeDraft>(() =>
  ensureScopeDraft(selectedAccountId.value || '__multi__')
);

const activeVariant = computed<BulkDmMessageVariant>(() => {
  const d = draft.value;
  if (d.variants.length === 0) {
    d.variants.push(makeEmptyVariant(1));
  }
  const safeIdx = Math.max(0, Math.min(d.activeVariantIdx, d.variants.length - 1));
  if (safeIdx !== d.activeVariantIdx) d.activeVariantIdx = safeIdx;
  return d.variants[safeIdx];
});

const parsedList = computed(() =>
  parseBulkTargetText(draft.value.rawListText, { allowTopics: false })
);

const effectiveAccountIds = computed<string[]>(() => {
  if (isMultiMode.value) {
    return draft.value.multiAccountIds;
  }
  return activeAccount.value ? [activeAccount.value.id] : [];
});

const activeQuickReplies = computed<QuickReplyDoc[]>(() => {
  if (isMultiMode.value || !activeAccount.value) return inboxStore.quickReplies;
  return inboxStore.quickReplies.filter(
    (q) => q.accountId === 'all' || q.accountId === activeAccount.value!.id
  );
});

const filteredTemplates = computed<PostTemplateDoc[]>(() => {
  const q = templateSearch.value.trim().toLowerCase();
  if (!q) return schedulesStore.templates;
  return schedulesStore.templates.filter((tpl) => {
    const hay = `${tpl.title} ${tpl.category} ${extractPlainText(tpl.html)}`.toLowerCase();
    return hay.includes(q);
  });
});

// Other scopes that already have message content, allowing 1-click copy across nicks
const otherDraftsWithContent = computed(() => {
  const currKey = selectedAccountId.value || '__multi__';
  const out: Array<{ key: string; label: string }> = [];
  for (const [key, d] of Object.entries(draftsByScope)) {
    if (key === currKey) continue;
    const hasContent = d.variants.some(
      (v) => v.html.trim().length > 0 || v.attachments.length > 0
    );
    if (!hasContent) continue;
    const label =
      key === '__multi__'
        ? 'Đa nick'
        : accountsStore.getAccountById(key)?.nick || key;
    out.push({ key, label });
  }
  return out;
});

const previewSender = computed(() => {
  if (activeAccount.value) return activeAccount.value;
  const firstMultiId = draft.value.multiAccountIds[0];
  return (
    (firstMultiId ? accountsStore.getAccountById(firstMultiId) : null) ||
    accountsStore.onlineAccounts[0] ||
    accountsStore.orderedAccounts[0] ||
    null
  );
});

const previewSampleTarget = computed<ParsedTargetEntry | null>(
  () => parsedList.value.valid[0] || null
);

const previewRenderedHtml = computed(() =>
  personalizeHtmlPreview(
    activeVariant.value.html,
    {
      fullName: previewSampleTarget.value?.customName || 'Nguyễn Minh Anh',
      firstName:
        previewSampleTarget.value?.customName?.split(/\s+/)[0] || 'Minh Anh',
      username: previewSampleTarget.value?.username || 'minhanh_demo',
    },
    previewSpinIdx.value
  )
);

const activeVariantOverLimit = computed(() => {
  const v = activeVariant.value;
  const limit = getTelegramCharLimit(
    v.attachments.length > 0,
    Boolean(previewSender.value?.isPremium)
  );
  return extractPlainText(v.html).length > limit;
});

const estimatedTimeLabel = computed(() => {
  const n = parsedList.value.valid.length;
  if (n <= 1) return n === 1 ? 'Gửi 1 khách trong vài giây' : '';
  const minS = Math.max(5, Number(draft.value.delayMinSec) || 45);
  const maxS = Math.max(minS, Number(draft.value.delayMaxSec) || minS);
  const loMin = Math.max(1, Math.round(((n - 1) * minS) / 60));
  const hiMin = Math.max(loMin, Math.round(((n - 1) * maxS) / 60));
  return loMin === hiMin
    ? `Ước tính ~${loMin} phút cho ${n} khách`
    : `Ước tính ~${loMin}–${hiMin} phút cho ${n} khách`;
});

const scopedRunningCount = computed(() => {
  const list = bulkDmStore.getCampaignsForScope(selectedAccountId.value || '__multi__');
  return list.filter((c) => c.status === 'running').length;
});

function handleSelectAccount(accountId: string) {
  selectedAccountId.value = accountId;
}

function triggerFileUpload() {
  fileInputRef.value?.click();
}

async function handleFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  try {
    const content = await file.text();
    const cleaned = content.replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      toast.error('File tải lên không có nội dung.');
      return;
    }
    if (draft.value.rawListText.trim()) {
      draft.value.rawListText = `${draft.value.rawListText.trim()}\n${cleaned}`;
    } else {
      draft.value.rawListText = cleaned;
    }
    const res = parseBulkTargetText(draft.value.rawListText, { allowTopics: false });
    toast.success(`Đã nạp file "${file.name}" (${res.valid.length} username hợp lệ).`);
  } catch (err) {
    toast.error(`Không đọc được file: ${(err as Error).message}`);
  }
}

function removeParsedTarget(username: string) {
  const lower = username.toLowerCase();
  const keptLines: string[] = [];
  for (const line of draft.value.rawListText.split(/\r?\n/)) {
    const parsed = parseBulkTargetText(line, { allowTopics: false });
    if (parsed.valid.length === 1 && parsed.valid[0].username.toLowerCase() === lower) {
      continue;
    }
    if (parsed.valid.length > 1) {
      const remaining = parsed.valid
        .filter((item) => item.username.toLowerCase() !== lower)
        .map((item) =>
          item.customName ? `${item.normalizedTarget}, ${item.customName}` : item.normalizedTarget
        );
      if (remaining.length > 0) keptLines.push(remaining.join('\n'));
      continue;
    }
    keptLines.push(line);
  }
  draft.value.rawListText = keptLines.join('\n');
}

function toggleMultiAccount(accountId: string) {
  const list = draft.value.multiAccountIds;
  if (list.includes(accountId)) {
    draft.value.multiAccountIds = list.filter((id) => id !== accountId);
  } else {
    draft.value.multiAccountIds = [...list, accountId];
  }
}

function selectAllOnlineMulti() {
  draft.value.multiAccountIds = accountsStore.onlineAccounts.map((a) => a.id);
}

function addVariant() {
  if (draft.value.variants.length >= 6) {
    toast.info('Tối đa 6 mẫu tin xoay vòng cho mỗi chiến dịch.');
    return;
  }
  draft.value.variants.push(makeEmptyVariant(draft.value.variants.length + 1));
  draft.value.activeVariantIdx = draft.value.variants.length - 1;
}

function removeVariant(idx: number) {
  if (draft.value.variants.length <= 1) return;
  draft.value.variants.splice(idx, 1);
  if (draft.value.activeVariantIdx >= draft.value.variants.length) {
    draft.value.activeVariantIdx = draft.value.variants.length - 1;
  }
}

function insertToken(token: string) {
  const v = activeVariant.value;
  v.html = v.html ? `${v.html}${v.html.endsWith(' ') || v.html.endsWith('\n') ? '' : ' '}${token}` : token;
}

function applyQuickReply(qr: QuickReplyDoc) {
  const v = activeVariant.value;
  v.html = qr.content || '';
  v.attachments = (qr.attachments || []).slice(0, 10).map((a) => ({ ...a }));
  toast.info(`Đã nạp mẫu nhanh /${qr.shortcut} vào ${v.label}.`);
}

function applyPostTemplate(tpl: PostTemplateDoc) {
  const v = activeVariant.value;
  v.html = tpl.html || '';
  v.attachments = (tpl.attachments || []).slice(0, 10).map((a) => ({ ...a }));
  v.linkPreview = tpl.linkPreview !== false;
  v.silent = Boolean(tpl.silent);
  v.invertMedia = Boolean(tpl.invertMedia);
  showTemplatePicker.value = false;
  toast.info(`Đã nạp mẫu bài "${tpl.title}" vào ${v.label}.`);
}

function copyVariantsFromScope(sourceKey: string) {
  const src = draftsByScope[sourceKey];
  if (!src) return;
  draft.value.variants = src.variants.map((v, idx) => ({
    ...v,
    id: `var_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
    attachments: v.attachments.map((a) => ({ ...a })),
  }));
  draft.value.activeVariantIdx = 0;
  draft.value.variantStrategy = src.variantStrategy;
  toast.success('Đã sao chép nội dung tin nhắn sang tùy chọn này.');
}

function toggleCrmTag(tagId: string) {
  const list = draft.value.autoCrmTagIds;
  if (list.includes(tagId)) {
    draft.value.autoCrmTagIds = list.filter((id) => id !== tagId);
  } else {
    draft.value.autoCrmTagIds = [...list, tagId];
  }
}

async function handleCreateInlineTag() {
  const label = newTagLabel.value.trim();
  if (!label) return;
  const slug = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 24);
  const id = slug || `tag_${Date.now().toString(36)}`;
  if (crmStore.tagMap[id]) {
    if (!draft.value.autoCrmTagIds.includes(id)) {
      draft.value.autoCrmTagIds = [...draft.value.autoCrmTagIds, id];
    }
    showAddTagInline.value = false;
    newTagLabel.value = '';
    return;
  }

  savingNewTag.value = true;
  try {
    await crmStore.saveTags([...crmStore.tags, { id, label, color: newTagColor.value }]);
    draft.value.autoCrmTagIds = [...draft.value.autoCrmTagIds, id];
    showAddTagInline.value = false;
    newTagLabel.value = '';
    toast.success(`Đã tạo nhãn CRM "${label}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingNewTag.value = false;
  }
}

async function handleStartCampaign() {
  const accIds = effectiveAccountIds.value;
  if (accIds.length === 0) {
    toast.error('Hãy chọn ít nhất 1 tài khoản Telegram để gửi.');
    return;
  }

  const onlineSelected = accIds.filter(
    (id) => accountsStore.getAccountById(id)?.status === 'online'
  );
  if (onlineSelected.length === 0) {
    toast.error('Tài khoản bạn chọn hiện đang Offline. Hãy kết nối tài khoản trước khi gửi.');
    return;
  }

  const validTargets = parsedList.value.valid;
  if (validTargets.length === 0) {
    toast.error('Danh sách chưa có @username hoặc link t.me hợp lệ nào.');
    return;
  }

  const filledVariants = draft.value.variants.filter(
    (v) => v.html.trim().length > 0 || v.attachments.length > 0
  );
  if (filledVariants.length === 0) {
    toast.error('Hãy nhập nội dung tin nhắn chào hoặc đính kèm ảnh/video.');
    return;
  }

  for (const v of filledVariants) {
    const limit = getTelegramCharLimit(
      v.attachments.length > 0,
      Boolean(previewSender.value?.isPremium)
    );
    if (extractPlainText(v.html).length > limit) {
      toast.error(`${v.label} vượt quá giới hạn ${limit} ký tự của Telegram.`);
      return;
    }
  }

  submitting.value = true;
  try {
    const created = await bulkDmStore.createCampaign({
      name: draft.value.campaignName.trim() || undefined,
      mode: isMultiMode.value ? 'multi' : 'single',
      ownerAccountId: isMultiMode.value ? '__multi__' : accIds[0],
      accountIds: accIds,
      variants: filledVariants,
      variantStrategy: draft.value.variantStrategy,
      delayMinSec: Math.max(5, Number(draft.value.delayMinSec) || 45),
      delayMaxSec: Math.max(
        Math.max(5, Number(draft.value.delayMinSec) || 45),
        Number(draft.value.delayMaxSec) || 90
      ),
      maxPerAccount: Math.max(1, Number(draft.value.maxPerAccount) || 20),
      simulateTyping: draft.value.simulateTyping,
      skipExistingInbox: draft.value.skipExistingInbox,
      skipPreviouslySent: draft.value.skipPreviouslySent,
      skipBlacklist: draft.value.skipBlacklist,
      autoCrmTagIds: draft.value.autoCrmTagIds,
      recipients: validTargets.map((item) => ({
        rawInput: item.rawInput,
        username: item.username,
        customName: item.customName,
      })),
      autoStart: true,
    });

    selectedCampaignId.value = created.id;
    layoutStore.outreachRightOpen = true;
    mobileTab.value = 'results';
    draft.value.rawListText = '';
    draft.value.campaignName = '';
    toast.success(
      `Đã khởi chạy gửi DM ngầm trên Worker cho ${validTargets.length} khách.`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="flex h-full w-full overflow-hidden bg-slate-950">
    <!-- Pane 1: Desktop Vertical Account Rail (Each nick is an independent option + Overview/Multi-nick) -->
    <OutreachAccountRail
      v-if="!layoutStore.accountRailHidden"
      class="hidden lg:flex"
      :selected-account-id="selectedAccountId || '__multi__'"
      @select="handleSelectAccount"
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

    <!-- Pane 2: Center Outreach Workspace (Upload List + Full Telegram Composer + Anti-spam & CRM) -->
    <section
      class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      :class="mobileTab === 'compose' ? 'flex' : 'hidden lg:flex'"
    >
      <!-- Top Workspace Header -->
      <header class="shrink-0 border-b border-slate-800 bg-slate-900/95 px-4 py-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2.5">
            <button
              v-if="layoutStore.accountRailHidden"
              type="button"
              class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
              title="Mở lại cột tài khoản"
              @click="layoutStore.accountRailHidden = false"
            >
              <Users class="h-4 w-4" />
            </button>

            <div
              v-if="isMultiMode"
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-sky-600 text-white shadow"
            >
              <Layers class="h-4.5 w-4.5" />
            </div>
            <TelegramAvatar
              v-else-if="activeAccount"
              :account-id="activeAccount.id"
              entity-id="me"
              :has-photo="activeAccount.hasPhoto"
              :name="activeAccount.nick"
              :fallback-color="activeAccount.color"
              size="sm"
            />

            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h2 class="truncate text-sm font-bold text-white">
                  {{
                    isMultiMode
                      ? 'Chào khách DM · Chia đa nick'
                      : `Chào khách DM · ${activeAccount?.nick || 'Chọn tài khoản'}`
                  }}
                </h2>
                <span
                  v-if="activeAccount"
                  class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  :class="
                    activeAccount.status === 'online'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  "
                >
                  {{ activeAccount.status === 'online' ? 'Online' : 'Offline' }}
                </span>
              </div>
              <p class="truncate text-[11px] text-slate-400">
                {{
                  isMultiMode
                    ? 'Tích chọn nhiều nick để xoay vòng chia tải, tự động chuyển nick nếu gặp PEER_FLOOD'
                    : 'Đưa danh sách @username / link t.me để chào khách DM độc lập cho tài khoản này'
                }}
              </p>
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition"
              :class="
                showPreview
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-white'
              "
              @click="showPreview = !showPreview"
            >
              <Eye class="h-3.5 w-3.5" />
              <span class="hidden sm:inline">Xem trước</span>
            </button>

            <button
              type="button"
              class="hidden items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition lg:inline-flex"
              :class="
                layoutStore.outreachRightOpen
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
              "
              @click="layoutStore.outreachRightOpen = !layoutStore.outreachRightOpen"
            >
              <PanelRightClose v-if="layoutStore.outreachRightOpen" class="h-3.5 w-3.5" />
              <PanelRightOpen v-else class="h-3.5 w-3.5" />
              <span>Tiến độ</span>
              <span
                v-if="scopedRunningCount > 0"
                class="rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold text-slate-950"
              >
                {{ scopedRunningCount }}
              </span>
            </button>
          </div>
        </div>

        <!-- Mobile Tab Switcher (Compose vs Results) -->
        <div class="mt-2.5 grid grid-cols-2 gap-1 rounded-xl bg-slate-950/90 p-1 text-xs font-semibold lg:hidden">
          <button
            type="button"
            class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
            :class="
              mobileTab === 'compose'
                ? 'bg-sky-500 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="mobileTab = 'compose'"
          >
            <Send class="h-3.5 w-3.5" />
            <span>Soạn & Nạp list</span>
          </button>
          <button
            type="button"
            class="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition"
            :class="
              mobileTab === 'results'
                ? 'bg-sky-500 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="mobileTab = 'results'"
          >
            <History class="h-3.5 w-3.5" />
            <span>Trạng thái</span>
            <span
              v-if="scopedRunningCount > 0"
              class="rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold text-slate-950"
            >
              {{ scopedRunningCount }}
            </span>
          </button>
        </div>
      </header>

      <!-- Scrollable Main Form Body -->
      <div class="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <!-- Multi-Account Selector Card (Only when in Overview / Multi-nick mode) -->
        <div
          v-if="isMultiMode"
          class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <Users class="h-4 w-4 text-emerald-400" />
              <h3 class="text-xs font-bold tracking-wide text-white uppercase">
                Chọn các tài khoản chia tải ({{ draft.multiAccountIds.length }}/{{ accountsStore.orderedAccounts.length }})
              </h3>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                @click="selectAllOnlineMulti"
              >
                Chọn nick Online ({{ accountsStore.onlineAccounts.length }})
              </button>
              <button
                v-if="draft.multiAccountIds.length > 0"
                type="button"
                class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-400 hover:text-white"
                @click="draft.multiAccountIds = []"
              >
                Bỏ chọn
              </button>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-4">
            <button
              v-for="acc in accountsStore.orderedAccounts"
              :key="acc.id"
              type="button"
              class="flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition"
              :class="
                draft.multiAccountIds.includes(acc.id)
                  ? 'border-emerald-500/50 bg-emerald-500/12 text-white'
                  : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
              "
              @click="toggleMultiAccount(acc.id)"
            >
              <div class="relative shrink-0">
                <TelegramAvatar
                  :account-id="acc.id"
                  entity-id="me"
                  :has-photo="acc.hasPhoto"
                  :name="acc.nick"
                  :fallback-color="acc.color"
                  size="xs"
                />
                <span
                  class="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-slate-950"
                  :class="acc.status === 'online' ? 'bg-emerald-400' : 'bg-slate-600'"
                />
              </div>
              <span class="min-w-0 flex-1 truncate text-[11px] font-semibold">{{ acc.nick }}</span>
              <span
                class="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                :class="
                  draft.multiAccountIds.includes(acc.id)
                    ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                    : 'border-slate-700 bg-slate-900 text-transparent'
                "
              >
                <Check class="h-2.5 w-2.5 stroke-[3]" />
              </span>
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-300">
            <label class="flex items-center gap-2">
              <span class="text-slate-400">Giới hạn tối đa mỗi nick:</span>
              <input
                v-model.number="draft.maxPerAccount"
                type="number"
                min="1"
                max="100"
                class="w-18 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center font-mono text-xs text-white outline-none focus:border-sky-500"
              />
              <span class="text-slate-400">khách / lượt</span>
            </label>
          </div>
        </div>

        <!-- Card 1: Upload / Paste Username & Link List -->
        <div class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <ListChecks class="h-4 w-4 text-sky-400" />
              <h3 class="text-xs font-bold tracking-wide text-white uppercase">
                1. Danh sách Username / Link (DM)
              </h3>
            </div>

            <div class="flex items-center gap-1.5">
              <input
                ref="fileInputRef"
                type="file"
                accept=".txt,.csv,text/plain,text/csv"
                class="hidden"
                @change="handleFileChange"
              />
              <button
                type="button"
                class="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/12 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/22"
                @click="triggerFileUpload"
              >
                <Upload class="h-3.5 w-3.5" />
                <span>Tải file .txt / .csv</span>
              </button>
              <button
                v-if="draft.rawListText.trim()"
                type="button"
                class="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300"
                @click="draft.rawListText = ''"
              >
                <Trash2 class="h-3.5 w-3.5" />
                <span>Xoá list</span>
              </button>
            </div>
          </div>

          <input
            v-model="draft.campaignName"
            type="text"
            placeholder="Tên đợt gửi (không bắt buộc — VD: Chào khách sáng 21/12)"
            class="w-full rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
          />

          <div class="space-y-1.5">
            <textarea
              v-model="draft.rawListText"
              rows="5"
              placeholder="Dán danh sách mỗi dòng 1 mục (hỗ trợ @username, link https://t.me/username, hoặc CSV: @username, Tên khách):&#10;@khachhang_01&#10;https://t.me/khachhang_02&#10;t.me/khachhang_03, Anh Minh"
              class="w-full resize-y rounded-xl border border-slate-800 bg-slate-950 px-3 py-2.5 font-mono text-xs leading-relaxed text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            />
            <p class="text-[10.5px] text-slate-500">
              Hệ thống chỉ kiểm tra cú pháp tại chỗ và tự tra cứu Telegram ngay lúc gửi từng khách để tránh FloodWait.
            </p>
          </div>

          <!-- Live Parsed Summary Bar -->
          <div
            v-if="draft.rawListText.trim()"
            class="flex flex-wrap items-center gap-2 text-[11px]"
          >
            <span class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-300 ring-1 ring-inset ring-emerald-500/30">
              <CheckCircle2 class="h-3.5 w-3.5" />
              <span>Hợp lệ: {{ parsedList.valid.length }}</span>
            </span>

            <span
              v-if="parsedList.duplicates.length > 0"
              class="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1 font-medium text-slate-300"
            >
              <Copy class="h-3 w-3" />
              <span>Đã lọc trùng: {{ parsedList.duplicates.length }}</span>
            </span>

            <button
              v-if="parsedList.invalid.length > 0"
              type="button"
              class="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 font-semibold text-rose-300 ring-1 ring-inset ring-rose-500/30 transition hover:bg-rose-500/25"
              @click="showInvalidDetails = !showInvalidDetails"
            >
              <AlertTriangle class="h-3.5 w-3.5" />
              <span>Không hợp lệ: {{ parsedList.invalid.length }}</span>
            </button>

            <button
              v-if="parsedList.valid.length > 0"
              type="button"
              class="ml-auto text-[11px] font-medium text-sky-400 hover:underline"
              @click="showParsedChips = !showParsedChips"
            >
              {{ showParsedChips ? 'Ẩn danh sách thẻ' : `Hiện ${parsedList.valid.length} thẻ đích` }}
            </button>
          </div>

          <!-- Soft Cold-DM Volume Warning -->
          <div
            v-if="!isMultiMode && parsedList.valid.length > 30"
            class="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200"
          >
            <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Bạn đang nhập <b>{{ parsedList.valid.length }} khách</b> cho 1 nick. Với tin nhắn chào người lạ (Cold DM), nên gửi <b>10–30 người/lượt/nick</b> hoặc chuyển sang chế độ <b>Tổng quan & Đa nick</b> để chia tải an toàn.
            </span>
          </div>

          <!-- Invalid Lines Detail Box -->
          <div
            v-if="showInvalidDetails && parsedList.invalid.length > 0"
            class="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-rose-500/25 bg-rose-500/8 p-2.5 text-[11px]"
          >
            <div
              v-for="(inv, idx) in parsedList.invalid"
              :key="idx"
              class="flex items-start justify-between gap-2 text-rose-200"
            >
              <span class="truncate font-mono text-rose-300">{{ inv.rawInput }}</span>
              <span class="shrink-0 text-[10.5px] text-rose-200/80">{{ inv.message }}</span>
            </div>
          </div>

          <!-- Parsed Valid Targets Preview Chips -->
          <div
            v-if="showParsedChips && parsedList.valid.length > 0"
            class="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-slate-800/90 bg-slate-950/70 p-2.5"
          >
            <span
              v-for="item in parsedList.valid"
              :key="item.username"
              class="inline-flex items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
            >
              <AtSign class="h-3 w-3 text-sky-400" />
              <span class="font-mono font-medium">{{ item.username }}</span>
              <span v-if="item.customName" class="text-slate-400">({{ item.customName }})</span>
              <button
                type="button"
                class="ml-0.5 text-slate-500 transition hover:text-rose-400"
                title="Gỡ khỏi danh sách"
                @click="removeParsedTarget(item.username)"
              >
                <X class="h-3 w-3" />
              </button>
            </span>
          </div>

          <!-- Smart Dedupe Checkboxes -->
          <div class="flex flex-wrap gap-x-4 gap-y-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-300">
            <label class="flex cursor-pointer items-center gap-1.5">
              <input
                v-model="draft.skipExistingInbox"
                type="checkbox"
                class="h-3.5 w-3.5 accent-sky-500"
              />
              <span>Bỏ qua khách đã có trong Hộp thư</span>
            </label>
            <label class="flex cursor-pointer items-center gap-1.5">
              <input
                v-model="draft.skipPreviouslySent"
                type="checkbox"
                class="h-3.5 w-3.5 accent-sky-500"
              />
              <span>Bỏ qua người đã từng gửi DM trước đó</span>
            </label>
            <label class="flex cursor-pointer items-center gap-1.5">
              <input
                v-model="draft.skipBlacklist"
                type="checkbox"
                class="h-3.5 w-3.5 accent-sky-500"
              />
              <span>Bỏ qua khách nhãn Bom hàng</span>
            </label>
          </div>
        </div>

        <!-- Card 2: Full Telegram Message Composer + Multi-Variant Rotation -->
        <div class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <Sparkles class="h-4 w-4 text-sky-400" />
              <h3 class="text-xs font-bold tracking-wide text-white uppercase">
                2. Nội dung tin nhắn chào (Đầy đủ định dạng Telegram)
              </h3>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <!-- Copy variants from another nick if available -->
              <div v-if="otherDraftsWithContent.length > 0" class="flex items-center gap-1">
                <button
                  v-for="src in otherDraftsWithContent.slice(0, 3)"
                  :key="src.key"
                  type="button"
                  class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[10.5px] text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300"
                  :title="`Sao chép nội dung tin nhắn từ ${src.label}`"
                  @click="copyVariantsFromScope(src.key)"
                >
                  <Copy class="h-3 w-3" />
                  <span class="max-w-24 truncate">Chép từ {{ src.label }}</span>
                </button>
              </div>

              <button
                v-if="schedulesStore.templates.length > 0"
                type="button"
                class="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300"
                @click="showTemplatePicker = !showTemplatePicker"
              >
                <FileText class="h-3.5 w-3.5" />
                <span>Mẫu bài ({{ schedulesStore.templates.length }})</span>
              </button>
            </div>
          </div>

          <!-- Multi-Variant Tabs (Rotate multiple greeting messages cleanly) -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <div
                v-for="(v, idx) in draft.variants"
                :key="v.id"
                class="inline-flex items-center rounded-xl border transition"
                :class="
                  draft.activeVariantIdx === idx
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                "
              >
                <button
                  type="button"
                  class="px-2.5 py-1 text-[11px] font-semibold"
                  @click="draft.activeVariantIdx = idx"
                >
                  {{ v.label }}
                  <span v-if="v.attachments.length > 0" class="ml-1 text-[10px] text-amber-300">
                    ({{ v.attachments.length }} tệp)
                  </span>
                </button>
                <button
                  v-if="draft.variants.length > 1"
                  type="button"
                  class="pr-2 text-slate-500 hover:text-rose-400"
                  title="Xoá mẫu này"
                  @click="removeVariant(idx)"
                >
                  <X class="h-3 w-3" />
                </button>
              </div>

              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-xl border border-dashed border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/50 hover:text-sky-300"
                @click="addVariant"
              >
                <Plus class="h-3 w-3" />
                <span>Thêm mẫu xoay vòng</span>
              </button>
            </div>

            <div
              v-if="draft.variants.length > 1"
              class="flex items-center gap-1 rounded-xl bg-slate-950 p-0.5 text-[10.5px]"
            >
              <button
                type="button"
                class="rounded-lg px-2 py-1 font-medium transition"
                :class="
                  draft.variantStrategy === 'round_robin'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="draft.variantStrategy = 'round_robin'"
              >
                Xoay vòng 1-2-3
              </button>
              <button
                type="button"
                class="rounded-lg px-2 py-1 font-medium transition"
                :class="
                  draft.variantStrategy === 'random'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="draft.variantStrategy = 'random'"
              >
                Ngẫu nhiên
              </button>
            </div>
          </div>

          <!-- Post Template Picker Drawer -->
          <div
            v-if="showTemplatePicker && schedulesStore.templates.length > 0"
            class="space-y-2 rounded-xl border border-slate-700/80 bg-slate-950 p-3"
          >
            <div class="flex items-center justify-between gap-2">
              <input
                v-model="templateSearch"
                type="text"
                placeholder="Tìm mẫu bài viết đã lưu..."
                class="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-100 outline-none focus:border-sky-500"
              />
              <button
                type="button"
                class="text-slate-400 hover:text-white"
                @click="showTemplatePicker = false"
              >
                <X class="h-4 w-4" />
              </button>
            </div>
            <div class="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              <button
                v-for="tpl in filteredTemplates"
                :key="tpl.id"
                type="button"
                class="rounded-xl border border-slate-800 bg-slate-900/90 p-2 text-left transition hover:border-sky-500/40 hover:bg-slate-800/80"
                @click="applyPostTemplate(tpl)"
              >
                <div class="flex items-center justify-between gap-1">
                  <span class="truncate text-[11px] font-semibold text-white">{{ tpl.title }}</span>
                  <span
                    v-if="tpl.attachments?.length"
                    class="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-amber-300"
                  >
                    <ImageIcon class="h-2.5 w-2.5" />
                    {{ tpl.attachments.length }}
                  </span>
                </div>
                <p class="mt-0.5 line-clamp-1 text-[10px] text-slate-400">
                  {{ extractPlainText(tpl.html) || '(Chỉ có ảnh/video)' }}
                </p>
              </button>
            </div>
          </div>

          <!-- Quick Replies Strip -->
          <div v-if="activeQuickReplies.length > 0" class="flex flex-wrap items-center gap-1.5">
            <span class="inline-flex items-center gap-1 text-[10.5px] font-semibold text-sky-400">
              <Zap class="h-3 w-3" />
              <span>Mẫu nhanh:</span>
            </span>
            <button
              v-for="qr in activeQuickReplies"
              :key="qr.id"
              type="button"
              class="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950 px-2 py-1 text-[10.5px] text-slate-200 transition hover:border-sky-500/50 hover:bg-sky-500/15"
              @click="applyQuickReply(qr)"
            >
              <span class="font-mono font-bold text-sky-400">/{{ qr.shortcut }}</span>
              <span>{{ qr.title }}</span>
              <span
                v-if="qr.attachments?.length"
                class="inline-flex items-center gap-0.5 text-[10px] text-amber-300"
              >
                <ImageIcon class="h-2.5 w-2.5" />
                {{ qr.attachments.length }}
              </span>
            </button>
          </div>

          <!-- Personalization & Spin-text Variable Chips -->
          <div class="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            <span class="text-slate-400">Chèn biến cá nhân hoá:</span>
            <button
              type="button"
              class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-sky-300 transition hover:border-sky-500/50 hover:bg-sky-500/10"
              title="Tên đầy đủ của khách hàng trên Telegram"
              @click="insertToken('{ten}')"
            >
              {ten}
            </button>
            <button
              type="button"
              class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-sky-300 transition hover:border-sky-500/50 hover:bg-sky-500/10"
              title="Tên ngắn (First Name) của khách"
              @click="insertToken('{ten_ngan}')"
            >
              {ten_ngan}
            </button>
            <button
              type="button"
              class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-sky-300 transition hover:border-sky-500/50 hover:bg-sky-500/10"
              title="@username của khách"
              @click="insertToken('{username}')"
            >
              {username}
            </button>
            <button
              type="button"
              class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-amber-300 transition hover:border-amber-500/50 hover:bg-amber-500/10"
              title="Spin-text tự trộn ngẫu nhiên chống spam"
              @click="insertToken('{Em chào|Chào|Xin chào}')"
            >
              {Em chào|Chào|Xin chào}
            </button>
          </div>

          <!-- Full Telegram WYSIWYG Editor (Same component as ComposerView!) -->
          <TelegramEditor
            v-model="activeVariant.html"
            v-model:attachments="activeVariant.attachments"
            v-model:link-preview="activeVariant.linkPreview"
            v-model:silent="activeVariant.silent"
            v-model:invert-media="activeVariant.invertMedia"
            :is-premium="Boolean(previewSender?.isPremium)"
            placeholder="{Em chào|Chào} {ten_ngan} ạ! Em nhắn gửi anh/chị thông tin mới nhất hôm nay..."
          />

          <!-- Optional Live Telegram Preview -->
          <div v-if="showPreview" class="space-y-2 pt-1">
            <div class="flex items-center justify-between text-[11px]">
              <span class="font-semibold text-slate-300">
                Xem trước gửi tới: {{ previewSampleTarget?.normalizedTarget || '@minhanh_demo' }}
              </span>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[10.5px] text-slate-300 hover:border-sky-500/40 hover:text-sky-300"
                @click="previewSpinIdx++"
              >
                <Shuffle class="h-3 w-3" />
                <span>Thử câu trộn khác</span>
              </button>
            </div>
            <TelegramPreview
              :html="previewRenderedHtml"
              :attachments="activeVariant.attachments"
              :sender-account-id="previewSender?.id"
              :sender-name="previewSender?.nick || 'TeleHub'"
              :sender-color="previewSender?.color"
              :sender-has-photo="previewSender?.hasPhoto"
              :target-title="previewSampleTarget?.customName || previewSampleTarget?.normalizedTarget || 'Khách hàng mẫu'"
              :link-preview="activeVariant.linkPreview"
              :silent="activeVariant.silent"
              :invert-media="activeVariant.invertMedia"
            />
          </div>
        </div>

        <!-- Card 3: Anti-Spam Pacing & Auto CRM Tagging -->
        <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
          <div class="flex items-center gap-2">
            <Shield class="h-4 w-4 text-emerald-400" />
            <h3 class="text-xs font-bold tracking-wide text-white uppercase">
              3. Giãn cách an toàn & Tự gắn Nhãn CRM
            </h3>
          </div>

          <!-- Delay Presets + Custom Min/Max -->
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                <Clock class="h-3.5 w-3.5 text-emerald-400" />
                <span>Giãn cách ngẫu nhiên giữa mỗi khách</span>
              </label>
              <span v-if="estimatedTimeLabel" class="text-[11px] text-sky-300">
                {{ estimatedTimeLabel }}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="p in DELAY_PRESETS"
                :key="p.label"
                type="button"
                class="rounded-xl px-3 py-1.5 text-[11px] font-semibold transition"
                :class="
                  draft.delayMinSec === p.min && draft.delayMaxSec === p.max
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50'
                    : 'bg-slate-950 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                "
                @click="
                  draft.delayMinSec = p.min;
                  draft.delayMaxSec = p.max;
                "
              >
                {{ p.label }}
              </button>

              <div class="ml-auto flex items-center gap-1.5 text-[11px] text-slate-400">
                <span>Từ</span>
                <input
                  v-model.number="draft.delayMinSec"
                  type="number"
                  min="5"
                  max="600"
                  class="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center font-mono text-slate-100 outline-none focus:border-sky-500"
                />
                <span>đến</span>
                <input
                  v-model.number="draft.delayMaxSec"
                  type="number"
                  min="5"
                  max="900"
                  class="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center font-mono text-slate-100 outline-none focus:border-sky-500"
                />
                <span>giây</span>
              </div>
            </div>

            <label class="flex cursor-pointer items-center gap-2 pt-1 text-[11px] text-slate-300">
              <input
                v-model="draft.simulateTyping"
                type="checkbox"
                class="h-3.5 w-3.5 accent-sky-500"
              />
              <span>Giả lập trạng thái đang gõ (2–4 giây) trước khi gửi để tự nhiên hơn</span>
            </label>
          </div>

          <!-- Auto CRM Tags on Success -->
          <div class="space-y-2 border-t border-slate-800/80 pt-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                <Tag class="h-3.5 w-3.5 text-purple-400" />
                <span>Tự động gắn Nhãn CRM khi gửi Thành công</span>
              </label>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[10.5px] font-medium text-sky-300 transition hover:border-sky-500/40 hover:bg-sky-500/10"
                @click="showAddTagInline = !showAddTagInline"
              >
                <Plus class="h-3 w-3" />
                <span>Tạo nhãn mới</span>
              </button>
            </div>

            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="tag in crmStore.tags"
                :key="tag.id"
                type="button"
                class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition"
                :style="
                  draft.autoCrmTagIds.includes(tag.id)
                    ? {
                        backgroundColor: `${tag.color}2a`,
                        color: tag.color,
                        boxShadow: `inset 0 0 0 1px ${tag.color}`,
                      }
                    : undefined
                "
                :class="
                  draft.autoCrmTagIds.includes(tag.id)
                    ? ''
                    : 'bg-slate-950 text-slate-400 ring-1 ring-slate-800 hover:bg-slate-800 hover:text-slate-200'
                "
                @click="toggleCrmTag(tag.id)"
              >
                <span class="h-1.5 w-1.5 rounded-full" :style="{ backgroundColor: tag.color }" />
                <span>{{ tag.label }}</span>
                <Check v-if="draft.autoCrmTagIds.includes(tag.id)" class="h-3 w-3" />
              </button>
            </div>

            <!-- Inline Create New CRM Tag -->
            <div
              v-if="showAddTagInline"
              class="flex flex-wrap items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 p-2.5"
            >
              <input
                v-model="newTagLabel"
                type="text"
                maxlength="32"
                placeholder="Tên nhãn mới (VD: Đã chào DM)"
                class="min-w-40 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
                @keydown.enter.prevent="handleCreateInlineTag"
              />
              <div class="flex items-center gap-1">
                <button
                  v-for="c in CRM_TAG_PALETTE"
                  :key="c"
                  type="button"
                  class="h-5 w-5 rounded-full transition"
                  :style="{ backgroundColor: c }"
                  :class="newTagColor === c ? 'ring-2 ring-white ring-offset-1 ring-offset-slate-950' : 'opacity-70 hover:opacity-100'"
                  @click="newTagColor = c"
                />
              </div>
              <button
                type="button"
                :disabled="!newTagLabel.trim() || savingNewTag"
                class="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-sky-400 disabled:opacity-45"
                @click="handleCreateInlineTag"
              >
                <Loader2 v-if="savingNewTag" class="h-3 w-3 animate-spin" />
                <span>Lưu nhãn</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Sticky Footer Action Bar -->
      <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-4 py-3">
        <div class="min-w-0 text-[11px] text-slate-400">
          <span class="font-semibold text-white">{{ parsedList.valid.length }} khách</span>
          <span> · </span>
          <span v-if="isMultiMode">{{ effectiveAccountIds.length }} nick chia tải</span>
          <span v-else>{{ activeAccount?.nick || 'Chưa chọn nick' }}</span>
          <span> · {{ draft.variants.length }} mẫu tin</span>
        </div>

        <button
          type="button"
          :disabled="
            submitting ||
            parsedList.valid.length === 0 ||
            effectiveAccountIds.length === 0 ||
            activeVariantOverLimit
          "
          class="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-sky-500/20 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-45"
          @click="handleStartCampaign"
        >
          <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
          <Send v-else class="h-4 w-4" />
          <span>Bắt đầu gửi DM ({{ parsedList.valid.length }} khách)</span>
        </button>
      </footer>
    </section>

    <!-- Desktop Resizer for Right Progress & Status Panel -->
    <PaneResizer
      v-if="layoutStore.outreachRightOpen"
      v-model="layoutStore.outreachRightWidth"
      side="left"
      :min="300"
      :max="640"
      :default-width="LAYOUT_DEFAULTS.outreachRightWidth"
      :collapse-threshold="200"
      tooltip="Kéo đổi rộng bảng Tiến độ & Trạng thái · Nhấn đúp để mặc định"
      @collapse="layoutStore.outreachRightOpen = false"
    />

    <!-- Pane 3: Live Progress, Success/Failure Status & Campaign History -->
    <div
      v-if="!layoutStore.isDesktop || layoutStore.outreachRightOpen"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.outreachRightWidth}px` } : undefined"
      class="min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden lg:flex lg:flex-none"
      :class="[
        mobileTab === 'results' ? 'flex' : 'hidden lg:flex',
        layoutStore.isResizing ? '' : 'lg:transition-[width] lg:duration-150',
      ]"
    >
      <OutreachResultsPanel
        v-model:selected-campaign-id="selectedCampaignId"
        :scope-account-id="selectedAccountId || '__multi__'"
        @close-panel="layoutStore.outreachRightOpen = false"
      />
    </div>
  </div>
</template>

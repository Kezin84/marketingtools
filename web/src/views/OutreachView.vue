<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Check,
  Copy,
  FileText,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Shuffle,
  Tag,
  Timer,
  Trash2,
  Zap,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import BulkDraft from '@/components/outreach/BulkDraft.vue';
import BulkList from '@/components/outreach/BulkList.vue';
import OutreachAccountRail from '@/components/outreach/OutreachAccountRail.vue';
import TelegramBulkCampaign from '@/components/outreach/TelegramBulkCampaign.vue';
import TelegramBulkPeople from '@/components/outreach/TelegramBulkPeople.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useConfirmStore } from '@/stores/confirm';
import { CRM_TAG_PALETTE, useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { BulkDmMessageVariant, PostTemplateDoc, QuickReplyDoc } from '@/types';
import { bulkDrafts as draftsByScope, makeEmptyVariant, type ScopeDraft } from '@/utils/bulkDraft';
import { telegramRun } from '@/utils/bulkView';
import type { MoreItem } from '@/utils/moreMenu';
import { formatDuration } from '@/utils/outreachApi';
import {
  parseBulkTargetText,
  personalizeHtmlPreview,
  type ParsedTargetEntry,
} from '@/utils/targetParser';
import { extractPlainText, getTelegramCharLimit, sentLength } from '@/utils/telegramFormat';

/** Nhắn hàng loạt Telegram: cột nick, các đợt gửi, đợt đang mở. */
const DELAY_PRESETS = [
  { label: 'Nhanh', min: 20, max: 40 },
  { label: 'An toàn', min: 45, max: 90 },
  { label: 'Thật chậm', min: 60, max: 120 },
] as const;

const accountsStore = useAccountsStore();
const bulkDmStore = useBulkDmStore();
const crmStore = useCrmStore();
const inboxStore = useInboxStore();
const confirm = useConfirmStore();
const mobileAcc = useMobileAccountStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

const selectedAccountId = computed({
  get: () => mobileAcc.outreachAccountId,
  set: (val: string) => {
    mobileAcc.outreachAccountId = val;
  },
});

const pane = ref(false);
/** Đợt đang xem, rỗng là đợt đang soạn */
const selectedCampaignId = ref('');
const peopleOpen = ref(false);
const picking = ref<'template' | 'quick' | ''>('');
const previewSpinIdx = ref(0);
const showAddTagInline = ref(false);
const newTagLabel = ref('');
const newTagColor = ref(CRM_TAG_PALETTE[0]);
const savingNewTag = ref(false);
const submitting = ref(false);
const editor = ref<InstanceType<typeof TelegramEditor> | null>(null);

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
  // Mã có dấu hai chấm là nick của nền tảng khác
  if (isMultiMode.value || !activeAccount.value) {
    return inboxStore.quickReplies.filter((q) => !q.accountId.includes(':'));
  }
  return inboxStore.quickReplies.filter(
    (q) => q.accountId === 'all' || q.accountId === activeAccount.value!.id
  );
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
  return sentLength(v.html) > limit;
});

const hint = computed(() => {
  const n = parsedList.value.valid.length;
  const each = (Number(draft.value.delayMinSec) + Number(draft.value.delayMaxSec)) / 2;
  const turns = Math.ceil(n / Math.max(1, effectiveAccountIds.value.length)) - 1;
  return turns > 0
    ? `Gửi hết khoảng ${formatDuration(turns * each)}`
    : 'Tắt web điện thoại vẫn gửi tiếp';
});
const skipText = computed(() => {
  const d = draft.value;
  const n = [d.skipExistingInbox, d.skipPreviouslySent, d.skipBlacklist].filter(Boolean).length;
  return n ? (n === 3 ? 'Bỏ người đã nhắn' : `Bỏ qua ${n} nhóm`) : 'Không bỏ ai';
});
const filled = (v: BulkDmMessageVariant): boolean => Boolean(v.html.trim() || v.attachments.length);
const problem = computed(() => {
  if (!effectiveAccountIds.value.length) return 'Chọn ít nhất một nick để gửi';
  if (!parsedList.value.valid.length) return 'Chưa có người nhận';
  if (!draft.value.variants.some(filled)) return 'Chưa soạn lời nhắn';
  return activeVariantOverLimit.value ? 'Tin dài quá mức Telegram cho phép' : '';
});

const scopeId = computed(() => selectedAccountId.value || '__multi__');
const campaigns = computed(() => bulkDmStore.getCampaignsForScope(scopeId.value));
const runs = computed(() => campaigns.value.map(telegramRun));
const campaign = computed(() => campaigns.value.find((c) => c.id === selectedCampaignId.value));
const nickName = computed(() =>
  isMultiMode.value ? 'Nhiều nick' : activeAccount.value?.nick || 'Chưa chọn nick'
);
const senderText = computed(() => {
  if (!isMultiMode.value) return nickName.value;
  return `${effectiveAccountIds.value.length} nick chia nhau`;
});
watch(scopeId, () => {
  selectedCampaignId.value = '';
  peopleOpen.value = false;
});

const listMenu = computed<MoreItem[]>(() => [
  { label: 'Tải lại', icon: RefreshCw, run: () => void bulkDmStore.refreshState(true) },
  ...(campaigns.value.some((c) => c.status === 'completed' || c.status === 'stopped')
    ? [{ label: 'Xoá các đợt đã xong', icon: Trash2, run: () => void clearFinished() }]
    : []),
]);
async function clearFinished(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá các đợt đã xong?',
    message: `Xoá bảng theo dõi các đợt đã xong hoặc đã dừng của ${isMultiMode.value ? 'mọi nick' : nickName.value}. Đợt đang gửi vẫn giữ, tin đã gửi không mất.`,
    confirmText: 'Xoá',
    variant: 'warning',
  });
  if (!ok) return;
  try {
    const res = await bulkDmStore.clearHistory({
      accountId: isMultiMode.value ? 'all' : scopeId.value,
      onlyFinished: true,
    });
    toast.success(`Đã xoá ${res.removedCampaigns} đợt.`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

const draftMenu = computed<MoreItem[]>(() => [
  ...(schedulesStore.templates.length
    ? [{ label: 'Lấy từ bài mẫu', icon: FileText, run: () => (picking.value = 'template') }]
    : []),
  ...(activeQuickReplies.value.length
    ? [{ label: 'Lấy từ kho nội dung', icon: Zap, run: () => (picking.value = 'quick') }]
    : []),
  ...otherDraftsWithContent.value.slice(0, 5).map((src) => ({
    label: `Chép từ ${src.label}`,
    icon: Copy,
    run: () => copyVariantsFromScope(src.key),
  })),
]);
const pickRows = computed(() =>
  picking.value === 'template'
    ? schedulesStore.templates.map((t) => ({
        id: t.id,
        title: t.title,
        sub: extractPlainText(t.html) || 'Chỉ có ảnh, video',
      }))
    : activeQuickReplies.value.map((q) => ({
        id: q.id,
        title: `/${q.shortcut} ${q.title}`,
        sub: extractPlainText(q.content) || 'Chỉ có ảnh, video',
      }))
);
function usePicked(id: string): void {
  if (picking.value === 'template') {
    const tpl = schedulesStore.templates.find((t) => t.id === id);
    if (tpl) applyPostTemplate(tpl);
  } else {
    const q = activeQuickReplies.value.find((x) => x.id === id);
    if (q) applyQuickReply(q);
  }
  picking.value = '';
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
    if (sentLength(v.html) > limit) {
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
    peopleOpen.value = false;
    draft.value.rawListText = '';
    draft.value.campaignName = '';
    toast.success(
      `Đã khởi chạy nhắn, điện thoại tự gửi lần lượt cho ${validTargets.length} khách.`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <PageColumns :open="pane">
    <template #rail>
      <OutreachAccountRail
        class="hidden lg:flex"
        :selected-account-id="scopeId"
        @select="selectedAccountId = $event"
      />
    </template>
    <template #list>
      <BulkList
        v-model="selectedCampaignId"
        :nick="nickName"
        :runs="runs"
        :draft-name="draft.campaignName"
        :draft-people="parsedList.valid.length"
        :menu="listMenu"
        @open="pane = true"
      >
        <template v-if="activeAccount" #lead>
          <TelegramAvatar
            :account-id="activeAccount.id"
            entity-id="me"
            :has-photo="activeAccount.hasPhoto"
            :name="activeAccount.nick"
            :fallback-color="activeAccount.color"
          />
        </template>
      </BulkList>
    </template>

    <TelegramBulkCampaign
      v-if="campaign"
      :campaign="campaign"
      @back="
        pane = false;
        selectedCampaignId = '';
      "
    />
    <BulkDraft
      v-else
      :key="scopeId"
      v-model:name="draft.campaignName"
      v-model:at="draft.activeVariantIdx"
      v-model:panel="peopleOpen"
      :random="draft.variantStrategy === 'random'"
      :by="senderText"
      :people="parsedList.valid.length"
      :variants="draft.variants.map((v) => v.label)"
      :max-variants="6"
      :busy="submitting"
      :problem="problem"
      :hint="hint"
      :menu="draftMenu"
      :filled="filled(activeVariant)"
      @update:random="draft.variantStrategy = $event ? 'random' : 'round_robin'"
      @back="pane = false"
      @add="addVariant"
      @remove="removeVariant"
      @send="handleStartCampaign"
    >
      <TelegramBubble
        :html="previewRenderedHtml"
        :files="activeVariant.attachments"
        :invert="activeVariant.invertMedia"
        :tag="activeVariant.silent ? 'gửi im lặng' : ''"
      />
      <template #tools>
        <button type="button" class="chip" @mousedown.prevent @click="editor?.insertToken('{ten}')">
          Tên khách
        </button>
        <button
          type="button"
          class="chip"
          @mousedown.prevent
          @click="editor?.insertToken('{ten_ngan}')"
        >
          Tên ngắn
        </button>
        <button
          type="button"
          class="chip"
          @mousedown.prevent
          @click="editor?.insertToken('{username}')"
        >
          @username
        </button>
        <button
          type="button"
          class="chip"
          title="Mỗi khách nhận một câu khác nhau"
          @mousedown.prevent
          @click="editor?.insertToken('{Em chào|Chào|Xin chào}')"
        >
          Đổi chữ ngẫu nhiên
        </button>
        <button
          v-if="/\{[^{}]*\|/.test(activeVariant.html)"
          type="button"
          class="chip ml-auto"
          @click="previewSpinIdx++"
        >
          <Shuffle class="h-3.5 w-3.5" /> Xem câu khác
        </button>
      </template>
      <template #editor>
        <TelegramEditor
          ref="editor"
          :key="activeVariant.id"
          v-model="activeVariant.html"
          v-model:attachments="activeVariant.attachments"
          v-model:link-preview="activeVariant.linkPreview"
          v-model:silent="activeVariant.silent"
          v-model:invert-media="activeVariant.invertMedia"
          bar
          :is-premium="Boolean(previewSender?.isPremium)"
          placeholder="Chào {ten_ngan}, bên em đang có..."
        />
      </template>
      <template #options>
        <ChipPop
          :label="`Cách nhau ${draft.delayMinSec} tới ${draft.delayMaxSec} giây`"
          :icon="Timer"
        >
          <p class="font-semibold text-white">Nghỉ giữa hai người</p>
          <div class="mt-2.5 flex flex-wrap gap-1.5">
            <button
              v-for="p in DELAY_PRESETS"
              :key="p.label"
              type="button"
              class="chip"
              :class="draft.delayMinSec === p.min && draft.delayMaxSec === p.max ? 'is-on' : ''"
              @click="
                draft.delayMinSec = p.min;
                draft.delayMaxSec = p.max;
              "
            >
              {{ p.label }}
            </button>
          </div>
          <div class="mt-3 flex items-center gap-2 text-[13px]">
            Từ
            <input
              v-model.number="draft.delayMinSec"
              type="number"
              min="5"
              max="600"
              aria-label="Ít nhất bao nhiêu giây"
              class="field !w-20 text-center"
            />
            tới
            <input
              v-model.number="draft.delayMaxSec"
              type="number"
              min="5"
              max="900"
              aria-label="Nhiều nhất bao nhiêu giây"
              class="field !w-20 text-center"
            />
            giây
          </div>
          <label class="mt-4 flex cursor-pointer items-center justify-between gap-3">
            <span>
              Hiện "đang gõ" trước khi gửi
              <small class="block text-xs text-slate-400">Vài giây, cho giống người thật</small>
            </span>
            <SwitchToggle v-model="draft.simulateTyping" label="Hiện đang gõ trước khi gửi" />
          </label>
        </ChipPop>
        <ChipPop :label="skipText" :icon="ShieldCheck">
          <p class="mb-3 font-semibold text-white">Bỏ qua những ai</p>
          <div class="space-y-3.5">
            <div class="flex items-center justify-between gap-3">
              <span>Người đã có trong Tin nhắn</span>
              <SwitchToggle v-model="draft.skipExistingInbox" label="Bỏ người đã có trong Tin nhắn" />
            </div>
            <div class="flex items-center justify-between gap-3">
              <span>Người đã nhắn ở đợt trước</span>
              <SwitchToggle v-model="draft.skipPreviouslySent" label="Bỏ người đã nhắn đợt trước" />
            </div>
            <div class="flex items-center justify-between gap-3">
              <span>Khách có nhãn Bom hàng</span>
              <SwitchToggle v-model="draft.skipBlacklist" label="Bỏ khách nhãn Bom hàng" />
            </div>
          </div>
        </ChipPop>
        <ChipPop
          :label="draft.autoCrmTagIds.length ? `Gắn ${draft.autoCrmTagIds.length} nhãn` : 'Gắn nhãn'"
          :icon="Tag"
          title="Tự gắn nhãn cho khách khi gửi xong"
        >
          <p class="mb-2.5 font-semibold text-white">Gửi xong thì gắn nhãn</p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="tag in crmStore.tags"
              :key="tag.id"
              type="button"
              class="chip"
              :aria-pressed="draft.autoCrmTagIds.includes(tag.id)"
              :style="
                draft.autoCrmTagIds.includes(tag.id)
                  ? { backgroundColor: `${tag.color}33`, color: '#fff' }
                  : undefined
              "
              @click="toggleCrmTag(tag.id)"
            >
              <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: tag.color }" />
              {{ tag.label }}
              <Check v-if="draft.autoCrmTagIds.includes(tag.id)" class="h-3.5 w-3.5" />
            </button>
            <button type="button" class="chip" @click="showAddTagInline = !showAddTagInline">
              <Plus class="h-3.5 w-3.5" /> Nhãn mới
            </button>
          </div>
          <div v-if="showAddTagInline" class="mt-3 space-y-2.5">
            <input
              v-model="newTagLabel"
              maxlength="32"
              placeholder="Tên nhãn"
              aria-label="Tên nhãn"
              class="field"
              @keydown.enter.prevent="handleCreateInlineTag"
            />
            <div class="flex items-center gap-1.5">
              <button
                v-for="c in CRM_TAG_PALETTE"
                :key="c"
                type="button"
                class="h-5 w-5 cursor-pointer rounded-full"
                :style="{ backgroundColor: c }"
                :class="newTagColor === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1d2935]' : ''"
                :aria-label="`Màu ${c}`"
                :aria-pressed="newTagColor === c"
                @click="newTagColor = c"
              />
            </div>
            <button
              type="button"
              class="pbtn is-main w-full"
              :disabled="!newTagLabel.trim() || savingNewTag"
              @click="handleCreateInlineTag"
            >
              <Loader2 v-if="savingNewTag" class="h-4 w-4 animate-spin" /> Lưu nhãn
            </button>
          </div>
        </ChipPop>
        <button v-if="isMultiMode" type="button" class="chip" @click="peopleOpen = true">
          <Layers class="h-3.5 w-3.5" /> {{ effectiveAccountIds.length }} nick gửi
        </button>
      </template>
      <template #people><TelegramBulkPeople :draft="draft" :multi="isMultiMode" /></template>
    </BulkDraft>
  </PageColumns>
  <PickDialog
    v-if="picking"
    :title="picking === 'template' ? 'Chọn bài mẫu' : 'Lấy từ kho nội dung'"
    :rows="pickRows"
    @close="picking = ''"
    @pick="usePicked"
  />
</template>

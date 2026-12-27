<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Archive,
  Check,
  CheckCheck,
  ChevronDown,
  Hash,
  Layers,
  ListPlus,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import PageTabs from '@/components/layout/PageTabs.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import type { CampaignTarget, DialogDoc, ForumTopicInfo } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import type { MoreItem } from '@/utils/moreMenu';
import { parseBulkTargetText } from '@/utils/targetParser';

const props = defineProps<{
  selectedAccountId: string;
  targets: CampaignTarget[];
  /** Nằm trong cửa sổ khác, không phải cột của trang */
  embedded?: boolean;
}>();

defineSlots<{ foot?(): unknown }>();
const emit = defineEmits<{
  (e: 'toggle-target', target: CampaignTarget): void;
  (e: 'add-targets', targets: CampaignTarget[]): void;
  (e: 'remove-target', target: CampaignTarget): void;
  (e: 'clear-account-targets', accountId: string): void;
  (e: 'clear-all-targets'): void;
}>();

const accountsStore = useAccountsStore();
const toast = useToastStore();

const search = ref('');
type View = 'main' | 'selected' | 'group' | 'channel' | 'forum' | 'private' | 'archived';
const view = ref<View>('main');
const expandedForumIds = ref<Record<string, boolean>>({});
const syncing = ref(false);

// Paste list of @username / t.me links directly into Composer targets
const showPasteListModal = ref(false);
const pasteListText = ref('');
const pasteFileInputRef = ref<HTMLInputElement | null>(null);
const resolvingPasteList = ref(false);
const pasteResolveFailures = ref<Array<{ raw: string; error: string }>>([]);

const parsedPasteList = computed(() =>
  parseBulkTargetText(pasteListText.value, { allowTopics: true })
);

function openPasteListModal() {
  pasteResolveFailures.value = [];
  showPasteListModal.value = true;
}

async function handlePasteFileUpload(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const content = (await file.text()).replace(/^\uFEFF/, '').trim();
    if (!content) return;
    pasteListText.value = pasteListText.value.trim()
      ? `${pasteListText.value.trim()}\n${content}`
      : content;
  } catch (err) {
    toast.error(`Không đọc được file: ${(err as Error).message}`);
  }
}

async function handleResolveAndAddPasteList() {
  if (!activeAccount.value) return;
  const items = parsedPasteList.value.valid;
  if (items.length === 0) {
    toast.error('Chưa có @username hoặc link công khai hợp lệ nào.');
    return;
  }

  resolvingPasteList.value = true;
  pasteResolveFailures.value = [];
  try {
    const accId = activeAccount.value.id;
    const dialogByUsername = new Map<string, DialogDoc>();
    for (const d of rawAccountDialogs.value) {
      if (d.username) {
        dialogByUsername.set(d.username.replace(/^@+/, '').toLowerCase(), d);
      }
    }

    const toAdd: CampaignTarget[] = [];
    const needRemote: Array<{ raw: string; username: string; topMsgId: number | null }> = [];

    for (const entry of items) {
      const localMatch = dialogByUsername.get(entry.username.toLowerCase());
      if (localMatch) {
        const matchedTopic =
          entry.topMsgId && localMatch.isForum
            ? localMatch.topics.find((t) => t.id === entry.topMsgId)
            : null;
        toAdd.push({
          accountId: accId,
          chatId: localMatch.id,
          chatTitle: localMatch.title,
          topMsgId: entry.topMsgId ?? null,
          topicTitle: matchedTopic?.title || (entry.topMsgId ? `Topic #${entry.topMsgId}` : null),
        });
      } else {
        needRemote.push({
          raw: entry.rawInput,
          username: entry.username,
          topMsgId: entry.topMsgId,
        });
      }
    }

    if (needRemote.length > 0) {
      const res = await dispatchWorkerCommand<{
        resolved?: CampaignTarget[];
        failed?: Array<{ raw: string; error: string }>;
      }>(
        'resolve_composer_targets',
        { items: needRemote },
        accId,
        Math.max(30_000, needRemote.length * 3000)
      );
      if (Array.isArray(res.resolved)) {
        toAdd.push(...res.resolved);
      }
      if (Array.isArray(res.failed)) {
        pasteResolveFailures.value = res.failed;
      }
    }

    if (toAdd.length > 0) {
      emit('add-targets', toAdd);
      toast.success(`Đã thêm ${toAdd.length} đích từ danh sách vào bài đăng.`);
    }

    if (pasteResolveFailures.value.length === 0) {
      pasteListText.value = '';
      showPasteListModal.value = false;
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    resolvingPasteList.value = false;
  }
}

const isSelectedOverview = computed(() => props.selectedAccountId === '__selected__');

const activeAccount = computed(() =>
  !isSelectedOverview.value ? accountsStore.getAccountById(props.selectedAccountId) || null : null
);

watch(
  () => props.selectedAccountId,
  (accId) => {
    if (accId && accId !== '__selected__') {
      accountsStore.watchDialogs(accId);
    }
  },
  { immediate: true }
);

function targetKey(accountId: string, chatId: string, topMsgId?: number | null): string {
  return `${accountId}__${chatId}__${topMsgId ?? ''}`;
}

const selectedKeySet = computed(() => {
  const set = new Set<string>();
  for (const t of props.targets) {
    set.add(targetKey(t.accountId, t.chatId, t.topMsgId));
  }
  return set;
});

function isDialogSelected(accountId: string, dlg: DialogDoc): boolean {
  if (dlg.isForum && dlg.topics.length > 0) {
    return props.targets.some((t) => t.accountId === accountId && t.chatId === dlg.id);
  }
  return selectedKeySet.value.has(targetKey(accountId, dlg.id, null));
}

function selectedTopicsCount(accountId: string, chatId: string): number {
  return props.targets.filter((t) => t.accountId === accountId && t.chatId === chatId).length;
}

function isTopicSelected(accountId: string, chatId: string, topicId: number): boolean {
  return selectedKeySet.value.has(targetKey(accountId, chatId, topicId));
}

const rawAccountDialogs = computed<DialogDoc[]>(() => {
  if (isSelectedOverview.value || !props.selectedAccountId) return [];
  const list = accountsStore.dialogsByAccount[props.selectedAccountId] || [];
  return list.filter((d) => d.canSendMessages !== false);
});

const archivedCount = computed(() => rawAccountDialogs.value.filter((d) => d.archived).length);

const accountSelectedCount = computed(() => {
  if (isSelectedOverview.value) return props.targets.length;
  return props.targets.filter((t) => t.accountId === props.selectedAccountId).length;
});

const filteredDialogs = computed<DialogDoc[]>(() => {
  if (isSelectedOverview.value) return [];
  const q = search.value.trim().toLowerCase();
  const list = rawAccountDialogs.value.filter((d) => {
    if (view.value === 'selected') {
      if (!isDialogSelected(props.selectedAccountId, d)) return false;
    } else if (!q && Boolean(d.archived) !== (view.value === 'archived')) return false;
    if (view.value === 'group' && d.type !== 'group' && d.type !== 'supergroup') return false;
    if (view.value === 'channel' && d.type !== 'channel') return false;
    if (view.value === 'forum' && !d.isForum) return false;
    if (view.value === 'private' && d.type !== 'private') return false;
    if (q) {
      const topicHay = (d.topics || []).map((t) => t.title).join(' ');
      const hay = `${d.title} ${d.username || ''} ${topicHay}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
  });
});

const filteredSelectedTargets = computed<CampaignTarget[]>(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return props.targets;
  return props.targets.filter((t) => {
    const acc = accountsStore.getAccountById(t.accountId);
    const hay = `${t.chatTitle} ${t.topicTitle || ''} ${acc?.nick || ''}`.toLowerCase();
    return hay.includes(q);
  });
});

function handleRowClick(dlg: DialogDoc) {
  if (!props.selectedAccountId || isSelectedOverview.value) return;

  if (dlg.isForum && dlg.topics.length > 0) {
    expandedForumIds.value = {
      ...expandedForumIds.value,
      [dlg.id]: !expandedForumIds.value[dlg.id],
    };
    return;
  }

  emit('toggle-target', {
    accountId: props.selectedAccountId,
    chatId: dlg.id,
    chatTitle: dlg.title,
    topMsgId: null,
    topicTitle: null,
  });
}

function toggleForumTopic(dlg: DialogDoc, topic: ForumTopicInfo) {
  if (!props.selectedAccountId || isSelectedOverview.value) return;
  emit('toggle-target', {
    accountId: props.selectedAccountId,
    chatId: dlg.id,
    chatTitle: dlg.title,
    topMsgId: topic.id,
    topicTitle: topic.title,
  });
}

function selectAllVisible() {
  if (isSelectedOverview.value || !props.selectedAccountId) return;
  const toAdd: CampaignTarget[] = [];
  for (const dlg of filteredDialogs.value) {
    if (dlg.isForum && dlg.topics.length > 0) {
      const firstTopic = dlg.topics.find((t) => !t.closed) || dlg.topics[0];
      if (firstTopic && !isTopicSelected(props.selectedAccountId, dlg.id, firstTopic.id)) {
        toAdd.push({
          accountId: props.selectedAccountId,
          chatId: dlg.id,
          chatTitle: dlg.title,
          topMsgId: firstTopic.id,
          topicTitle: firstTopic.title,
        });
      }
    } else if (!isDialogSelected(props.selectedAccountId, dlg)) {
      toAdd.push({
        accountId: props.selectedAccountId,
        chatId: dlg.id,
        chatTitle: dlg.title,
        topMsgId: null,
        topicTitle: null,
      });
    }
  }
  if (toAdd.length > 0) {
    emit('add-targets', toAdd);
    toast.success(`Đã chọn thêm ${toAdd.length} nhóm đích.`);
  }
}

async function syncCurrentAccountDialogs() {
  if (!activeAccount.value) return;
  syncing.value = true;
  try {
    const res = await dispatchWorkerCommand<{ count?: number }>(
      'sync_dialogs',
      {},
      activeAccount.value.id
    );
    toast.success(`Đã đồng bộ ${res.count ?? 0} nhóm/kênh cho ${activeAccount.value.nick}.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    syncing.value = false;
  }
}

const views = computed<Array<[View, string]>>(() => [
  ['main', 'Tất cả'],
  ['selected', accountSelectedCount.value ? `Đã chọn ${accountSelectedCount.value}` : 'Đã chọn'],
  ['group', 'Nhóm'],
  ['channel', 'Kênh'],
  ['forum', 'Có chủ đề'],
  ['private', 'Khách'],
  ...(archivedCount.value
    ? [['archived', `Lưu trữ ${archivedCount.value}`] as [View, string]]
    : []),
]);
function subOf(d: DialogDoc): string {
  const kind = d.isForum
    ? `${d.topics.length} chủ đề`
    : d.type === 'channel'
      ? 'Kênh'
      : d.type === 'private'
        ? 'Tin nhắn riêng'
        : 'Nhóm';
  return [
    kind,
    d.username && `@${d.username}`,
    d.slowModeSeconds ? `chờ ${d.slowModeSeconds} giây mỗi tin` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
const menu = computed<MoreItem[]>(() =>
  isSelectedOverview.value
    ? [
        {
          label: 'Bỏ chọn hết',
          icon: Trash2,
          disabled: !props.targets.length,
          run: () => emit('clear-all-targets'),
        },
      ]
    : [
        {
          label: `Chọn cả ${filteredDialogs.value.length} mục đang hiện`,
          icon: CheckCheck,
          disabled: !filteredDialogs.value.length,
          run: selectAllVisible,
        },
        {
          label: 'Bỏ chọn nhóm của nick này',
          icon: X,
          disabled: !accountSelectedCount.value,
          run: () => emit('clear-account-targets', props.selectedAccountId),
        },
        {
          label: 'Dán danh sách @tên hoặc link',
          icon: ListPlus,
          disabled: !activeAccount.value,
          run: openPasteListModal,
        },
      ]
);
</script>

<template>
  <ListPane
    v-model:search="search"
    title="Đăng bài"
    :sub="
      isSelectedOverview
        ? `Đã chọn ${targets.length} nhóm`
        : `${activeAccount?.nick || 'Chọn một nick'} · chọn ${accountSelectedCount} nhóm`
    "
    :rail="!embedded"
    :placeholder="isSelectedOverview ? 'Tìm trong nhóm đã chọn' : 'Tìm nhóm, kênh, chủ đề'"
  >
    <template v-if="!embedded" #lead>
      <TelegramAvatar
        v-if="activeAccount"
        :account-id="activeAccount.id"
        entity-id="me"
        :has-photo="activeAccount.hasPhoto"
        :name="activeAccount.nick"
        :fallback-color="activeAccount.color"
        size="rail"
      />
      <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </template>
    <template #actions>
      <button
        v-if="!isSelectedOverview"
        type="button"
        class="icon-btn"
        :disabled="syncing || !activeAccount"
        title="Lấy lại danh sách nhóm từ Telegram"
        aria-label="Lấy lại danh sách nhóm từ Telegram"
        @click="syncCurrentAccountDialogs"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="syncing ? 'animate-spin' : ''" />
      </button>
      <MoreMenu :items="menu" />
    </template>
    <template v-if="!embedded" #top><PageTabs embedded class="px-3 pb-2.5" /></template>
    <template v-if="!isSelectedOverview" #filters>
      <div class="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2.5">
        <button
          v-for="[key, label] in views"
          :key="key"
          type="button"
          class="chip"
          :class="view === key ? 'is-on' : ''"
          @click="view = key"
        >
          {{ label }}
        </button>
      </div>
    </template>

    <template v-if="isSelectedOverview">
      <ListRow
        v-for="t in filteredSelectedTargets"
        :key="targetKey(t.accountId, t.chatId, t.topMsgId)"
        :title="t.chatTitle"
        :sub="
          [t.topicTitle, accountsStore.getAccountById(t.accountId)?.nick || t.accountId]
            .filter(Boolean)
            .join(' · ')
        "
        still
      >
        <template #lead>
          <TelegramAvatar
            :account-id="t.accountId"
            :entity-id="t.chatId"
            :name="t.chatTitle"
            fallback-color="#4a5d70"
            size="rail"
          />
        </template>
        <template #end>
          <button
            type="button"
            class="icon-btn"
            :aria-label="`Bỏ chọn ${t.chatTitle}`"
            title="Bỏ chọn"
            @click="emit('remove-target', t)"
          >
            <X class="h-4 w-4" />
          </button>
        </template>
      </ListRow>
      <p
        v-if="!filteredSelectedTargets.length"
        class="px-4 py-10 text-center text-[13px] text-slate-400"
      >
        {{
          targets.length ? 'Không có nhóm nào khớp.' : 'Bấm vào một nick rồi chọn nhóm muốn đăng.'
        }}
      </p>
    </template>

    <template v-else>
      <button
        v-if="view === 'main' && !search && archivedCount > 0"
        type="button"
        class="side-row flex w-full items-center gap-3 px-2.5 py-2 text-left"
        @click="view = 'archived'"
      >
        <span
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#42525f] text-white"
          ><Archive class="h-5 w-5"
        /></span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold">Lưu trữ</span>
          <span class="block text-[13px] text-(--dim)">{{ archivedCount }} nhóm</span>
        </span>
      </button>
      <template v-for="dlg in filteredDialogs" :key="dlg.id">
        <ListRow
          :title="dlg.title"
          :sub="subOf(dlg)"
          :aria-expanded="
            dlg.isForum && dlg.topics.length ? Boolean(expandedForumIds[dlg.id]) : undefined
          "
          @click="handleRowClick(dlg)"
        >
          <template #lead>
            <TelegramAvatar
              :account-id="selectedAccountId"
              :entity-id="dlg.id"
              :has-photo="dlg.hasPhoto !== false"
              :name="dlg.title"
              fallback-color="#4a5d70"
              size="rail"
            />
          </template>
          <template #end>
            <span
              v-if="dlg.isForum && dlg.topics.length"
              class="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-(--chat-tick)"
            >
              {{ selectedTopicsCount(selectedAccountId, dlg.id) || '' }}
              <ChevronDown
                class="h-4 w-4 text-(--dim) transition-transform"
                :class="expandedForumIds[dlg.id] ? 'rotate-180' : ''"
              />
            </span>
            <span
              v-else
              class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
              :class="
                isDialogSelected(selectedAccountId, dlg)
                  ? 'bg-(--chat-main) text-white'
                  : 'ring-2 ring-[#42525f]'
              "
            >
              <Check
                v-if="isDialogSelected(selectedAccountId, dlg)"
                class="h-3.5 w-3.5"
                stroke-width="3"
              />
            </span>
          </template>
        </ListRow>
        <div
          v-if="dlg.isForum && dlg.topics.length && expandedForumIds[dlg.id]"
          class="flex flex-wrap gap-1.5 pt-1 pr-2 pb-2.5 pl-[68px]"
        >
          <button
            v-for="topic in dlg.topics"
            :key="topic.id"
            type="button"
            class="chip"
            :class="isTopicSelected(selectedAccountId, dlg.id, topic.id) ? 'is-on' : ''"
            :aria-pressed="isTopicSelected(selectedAccountId, dlg.id, topic.id)"
            @click="toggleForumTopic(dlg, topic)"
          >
            <Hash class="h-3.5 w-3.5" />
            <span class="max-w-44 truncate">{{ topic.title }}</span>
          </button>
        </div>
      </template>
      <p v-if="!filteredDialogs.length" class="px-4 py-10 text-center text-[13px] text-slate-400">
        {{
          rawAccountDialogs.length
            ? 'Không có nhóm nào khớp.'
            : 'Chưa có danh sách nhóm. Bấm nút xoay ở trên để lấy từ Telegram.'
        }}
      </p>
    </template>

    <template v-if="$slots.foot" #foot><slot name="foot" /></template>

    <Teleport to="body">
      <div
        v-if="showPasteListModal && activeAccount"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/55 lg:items-center lg:p-6"
        @click.self="!resolvingPasteList && (showPasteListModal = false)"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Dán danh sách nhóm"
          class="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-2xl bg-[#17212b] text-sm text-slate-200 shadow-2xl lg:rounded-2xl"
        >
          <header class="flex h-[61px] shrink-0 items-center pr-2 pl-4">
            <div class="min-w-0 flex-1">
              <h3 class="truncate text-[15.5px] font-bold text-white">Dán danh sách nhóm</h3>
              <p class="truncate text-xs text-[#93a3b4]">Đăng bằng {{ activeAccount.nick }}</p>
            </div>
            <button
              type="button"
              class="icon-btn"
              aria-label="Đóng"
              :disabled="resolvingPasteList"
              @click="showPasteListModal = false"
            >
              <X class="h-5 w-5" />
            </button>
          </header>
          <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4">
            <textarea
              v-model="pasteListText"
              :disabled="resolvingPasteList"
              rows="7"
              class="field resize-y"
              aria-label="Danh sách nhóm"
              placeholder="Mỗi dòng một nhóm:&#10;@nhom_cong_khai&#10;https://t.me/nhom_cong_khai&#10;https://t.me/nhom_co_chu_de/12"
            />
            <div class="flex flex-wrap items-center gap-3">
              <button
                type="button"
                class="pbtn"
                :disabled="resolvingPasteList"
                @click="pasteFileInputRef?.click()"
              >
                <Upload class="h-4 w-4" /> Lấy từ tệp
              </button>
              <input
                ref="pasteFileInputRef"
                type="file"
                accept=".txt,.csv,text/plain,text/csv"
                class="hidden"
                @change="handlePasteFileUpload"
              />
              <span v-if="pasteListText.trim()" class="text-[13px] text-slate-400">
                {{
                  [
                    `${parsedPasteList.valid.length} nhóm`,
                    parsedPasteList.duplicates.length &&
                      `${parsedPasteList.duplicates.length} dòng trùng`,
                    parsedPasteList.invalid.length && `${parsedPasteList.invalid.length} dòng sai`,
                  ]
                    .filter(Boolean)
                    .join(', ')
                }}
              </span>
            </div>
            <div v-if="pasteResolveFailures.length" class="space-y-1 text-[13px]">
              <p class="font-semibold text-[#ffb4a8]">
                {{ pasteResolveFailures.length }} dòng không tìm thấy nhóm:
              </p>
              <p v-for="(fail, idx) in pasteResolveFailures" :key="idx" class="text-slate-400">
                <span class="text-slate-200">{{ fail.raw }}</span> {{ fail.error }}
              </p>
            </div>
          </div>
          <footer
            class="flex shrink-0 justify-end border-t border-black/30 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            <button
              type="button"
              class="pbtn is-main"
              :disabled="resolvingPasteList || !parsedPasteList.valid.length"
              @click="handleResolveAndAddPasteList"
            >
              <Loader2 v-if="resolvingPasteList" class="h-4 w-4 animate-spin" />
              Thêm {{ parsedPasteList.valid.length || '' }} nhóm
            </button>
          </footer>
        </div>
      </div>
    </Teleport>
  </ListPane>
</template>

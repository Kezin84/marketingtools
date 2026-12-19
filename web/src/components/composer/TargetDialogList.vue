<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Archive,
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Hash,
  PanelLeftClose,
  Pin,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next';
import ChatTypeIcon from '@/components/common/ChatTypeIcon.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import type { CampaignTarget, DialogDoc, ForumTopicInfo } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

const props = defineProps<{
  selectedAccountId: string;
  targets: CampaignTarget[];
}>();

const emit = defineEmits<{
  (e: 'toggle-target', target: CampaignTarget): void;
  (e: 'add-targets', targets: CampaignTarget[]): void;
  (e: 'remove-target', target: CampaignTarget): void;
  (e: 'clear-account-targets', accountId: string): void;
  (e: 'clear-all-targets'): void;
}>();

const accountsStore = useAccountsStore();
const layoutStore = useLayoutStore();
const toast = useToastStore();

const search = ref('');
const folderView = ref<'main' | 'archived' | 'all'>('main');
const typeFilter = ref<'all' | 'selected' | 'group' | 'channel' | 'forum' | 'private'>('all');
const expandedForumIds = ref<Record<string, boolean>>({});
const syncing = ref(false);

const isSelectedOverview = computed(() => props.selectedAccountId === '__selected__');

const activeAccount = computed(() =>
  !isSelectedOverview.value
    ? accountsStore.getAccountById(props.selectedAccountId) || null
    : null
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

const archivedSummary = computed(() => {
  const archivedList = rawAccountDialogs.value.filter((d) => Boolean(d.archived));
  return {
    count: archivedList.length,
    previewNames: archivedList
      .slice(0, 3)
      .map((d) => d.title)
      .join(', '),
  };
});

const accountSelectedCount = computed(() => {
  if (isSelectedOverview.value) return props.targets.length;
  return props.targets.filter((t) => t.accountId === props.selectedAccountId).length;
});

const filteredDialogs = computed<DialogDoc[]>(() => {
  if (isSelectedOverview.value) return [];
  const q = search.value.trim().toLowerCase();
  const list = rawAccountDialogs.value.filter((d) => {
    const isArchived = Boolean(d.archived);
    if (!q) {
      if (folderView.value === 'main' && isArchived) return false;
      if (folderView.value === 'archived' && !isArchived) return false;
    }
    if (typeFilter.value === 'selected' && !isDialogSelected(props.selectedAccountId, d)) {
      return false;
    }
    if (typeFilter.value === 'group' && d.type !== 'group' && d.type !== 'supergroup') {
      return false;
    }
    if (typeFilter.value === 'channel' && d.type !== 'channel') {
      return false;
    }
    if (typeFilter.value === 'forum' && !d.isForum) {
      return false;
    }
    if (typeFilter.value === 'private' && d.type !== 'private') {
      return false;
    }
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

function findDialogForTarget(t: CampaignTarget): DialogDoc | undefined {
  const list = accountsStore.dialogsByAccount[t.accountId] || [];
  return list.find((d) => d.id === t.chatId);
}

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
</script>

<template>
  <div class="flex h-full w-full min-w-0 shrink-0 flex-col overflow-hidden bg-slate-900/70 lg:border-r lg:border-slate-800">
    <!-- Top Header + Search + Filters (Mirrors Inbox ConversationList) -->
    <div class="space-y-2.5 border-b border-slate-800 p-3.5">
      <div class="flex items-center justify-between gap-1.5">
        <div class="flex min-w-0 items-center gap-1.5">
          <button
            v-if="layoutStore.accountRailHidden"
            type="button"
            class="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
            title="Mở lại cột tài khoản"
            @click="layoutStore.accountRailHidden = false"
          >
            <Users class="h-3.5 w-3.5" />
          </button>
          <button
            v-if="!isSelectedOverview && folderView === 'archived'"
            type="button"
            class="rounded-lg p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Quay lại danh sách Bên ngoài"
            @click="folderView = 'main'"
          >
            <ArrowLeft class="h-4 w-4" />
          </button>
          <div class="min-w-0">
            <h2 class="truncate text-sm font-bold text-white">
              {{
                isSelectedOverview
                  ? `Đích đã chọn (${targets.length})`
                  : folderView === 'archived'
                    ? 'Archived Chats'
                    : activeAccount?.nick || 'Chọn tài khoản'
              }}
            </h2>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <template v-if="isSelectedOverview">
            <button
              v-if="targets.length > 0"
              type="button"
              class="flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20"
              @click="emit('clear-all-targets')"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <span>Xoá hết</span>
            </button>
          </template>
          <template v-else>
            <button
              v-if="filteredDialogs.length > 0"
              type="button"
              class="flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-sky-300"
              title="Chọn tất cả nhóm đang hiển thị trong danh sách lọc"
              @click="selectAllVisible"
            >
              <CheckCheck class="h-3.5 w-3.5" />
              <span>Chọn hết</span>
            </button>
            <button
              v-if="accountSelectedCount > 0"
              type="button"
              class="rounded-lg border border-slate-700/80 bg-slate-900 p-1 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
              title="Bỏ chọn các nhóm của tài khoản này"
              @click="emit('clear-account-targets', selectedAccountId)"
            >
              <X class="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              :disabled="syncing || !activeAccount"
              class="rounded-lg bg-sky-500/15 p-1.5 text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25 disabled:opacity-40"
              title="Đồng bộ lại danh sách nhóm & Forum Topic từ Telegram"
              @click="syncCurrentAccountDialogs"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="syncing ? 'animate-spin' : ''" />
            </button>
          </template>
          <button
            type="button"
            class="hidden h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white lg:inline-flex"
            title="Đóng cột chọn nhóm đích để mở rộng khung soạn"
            @click="layoutStore.composerListOpen = false"
          >
            <PanelLeftClose class="h-4 w-4" />
          </button>
        </div>
      </div>

      <!-- Search -->
      <div class="relative">
        <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          v-model="search"
          type="text"
          :placeholder="
            isSelectedOverview
              ? 'Lọc trong các đích đã chọn...'
              : 'Tìm tên nhóm, kênh, @username, topic...'
          "
          class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-8 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
        />
        <button
          v-if="search"
          type="button"
          class="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-500 hover:text-slate-200"
          @click="search = ''"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <!-- Folder Switcher + Category Pills (Only when browsing an account) -->
      <template v-if="!isSelectedOverview">
        <div class="grid grid-cols-3 gap-1 rounded-xl bg-slate-950/80 p-1 text-[11px] font-semibold">
          <button
            type="button"
            class="rounded-lg py-1 transition"
            :class="
              folderView === 'main'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="folderView = 'main'"
          >
            Bên ngoài
          </button>
          <button
            type="button"
            class="flex items-center justify-center gap-1 rounded-lg py-1 transition"
            :class="
              folderView === 'archived'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="folderView = 'archived'"
          >
            <Archive class="h-3 w-3" />
            <span>Archive</span>
            <span
              v-if="archivedSummary.count > 0"
              class="rounded-full bg-slate-700 px-1.5 text-[10px] text-slate-200"
            >
              {{ archivedSummary.count }}
            </span>
          </button>
          <button
            type="button"
            class="rounded-lg py-1 transition"
            :class="
              folderView === 'all'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="folderView = 'all'"
          >
            Tất cả
          </button>
        </div>

        <div class="no-scrollbar flex gap-1 overflow-x-auto pb-0.5 text-[11px] font-medium">
          <button
            v-for="t in [
              { id: 'all', label: `Tất cả (${rawAccountDialogs.length})` },
              { id: 'selected', label: `Đã chọn (${accountSelectedCount})` },
              { id: 'group', label: 'Nhóm' },
              { id: 'channel', label: 'Kênh' },
              { id: 'forum', label: 'Forum' },
              { id: 'private', label: 'DM' },
            ]"
            :key="t.id"
            type="button"
            class="shrink-0 rounded-lg px-2.5 py-1 transition"
            :class="
              typeFilter === t.id
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
            "
            @click="typeFilter = t.id as typeof typeFilter"
          >
            {{ t.label }}
          </button>
        </div>
      </template>
    </div>

    <!-- BODY: Mode 1 — Selected Targets Overview across all accounts -->
    <div v-if="isSelectedOverview" class="flex-1 overflow-y-auto">
      <div
        v-if="filteredSelectedTargets.length === 0"
        class="px-5 py-14 text-center text-xs text-slate-500"
      >
        <Check class="mx-auto mb-2.5 h-8 w-8 opacity-35" />
        <p class="font-medium text-slate-400">Chưa có nhóm đích nào được chọn</p>
        <p class="mt-1 leading-relaxed">
          Bấm vào một tài khoản ở cột bên trái rồi tích chọn các nhóm/kênh hoặc Forum Topic bạn muốn đăng bài.
        </p>
      </div>

      <div
        v-for="t in filteredSelectedTargets"
        :key="targetKey(t.accountId, t.chatId, t.topMsgId)"
        class="group flex items-center gap-3 border-b border-slate-800/60 bg-sky-500/5 px-3.5 py-2.5 transition hover:bg-slate-800/40"
      >
        <div class="relative shrink-0">
          <TelegramAvatar
            :account-id="t.accountId"
            :entity-id="t.chatId"
            :name="t.chatTitle"
            :fallback-color="accountsStore.getAccountById(t.accountId)?.color"
            size="md"
          />
          <span
            class="pointer-events-none absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-slate-900"
            :title="`Nick: ${accountsStore.getAccountById(t.accountId)?.nick || t.accountId}`"
          >
            <TelegramAvatar
              :account-id="t.accountId"
              entity-id="me"
              :has-photo="accountsStore.getAccountById(t.accountId)?.hasPhoto !== false"
              :name="accountsStore.getAccountById(t.accountId)?.nick || t.accountId"
              :fallback-color="accountsStore.getAccountById(t.accountId)?.color"
              size="xxs"
              class="!h-[18px] !w-[18px]"
            />
          </span>
        </div>
        <div class="min-w-0 flex-1">
          <p class="flex items-center gap-1.5 truncate text-xs font-semibold text-white">
            <ChatTypeIcon
              :type="findDialogForTarget(t)?.type || 'group'"
              :is-forum="Boolean(t.topicTitle || findDialogForTarget(t)?.isForum)"
            />
            <span class="truncate">{{ t.chatTitle }}</span>
          </p>
          <div class="mt-0.5 flex flex-wrap items-center gap-1">
            <span
              class="inline-flex max-w-28 truncate rounded px-1.5 py-0.5 text-[10px] font-semibold"
              :style="{
                backgroundColor: `${accountsStore.getAccountById(t.accountId)?.color || '#0ea5e9'}24`,
                color: accountsStore.getAccountById(t.accountId)?.color || '#38bdf8',
              }"
            >
              {{ accountsStore.getAccountById(t.accountId)?.nick || t.accountId }}
            </span>
            <span
              v-if="t.topicTitle"
              class="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
            >
              <Hash class="h-2.5 w-2.5" />
              {{ t.topicTitle }}
            </span>
          </div>
        </div>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-rose-400"
          title="Gỡ nhóm đích này"
          @click="emit('remove-target', t)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- BODY: Mode 2 — Browse & Multi-select Dialogs of Active Account -->
    <div v-else class="flex-1 overflow-y-auto">
      <!-- Real Telegram-style Archived Chats shortcut row -->
      <button
        v-if="folderView === 'main' && !search && archivedSummary.count > 0"
        type="button"
        class="flex w-full items-center gap-3 border-b border-slate-800 bg-slate-900/95 px-3.5 py-2.5 text-left transition hover:bg-slate-800/70"
        @click="folderView = 'archived'"
      >
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-700 text-slate-200">
          <Archive class="h-5 w-5" />
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-xs font-bold text-slate-100">Archived Chats</p>
          <p class="mt-0.5 truncate text-[11px] text-slate-400">
            {{ archivedSummary.count }} nhóm/chat · {{ archivedSummary.previewNames }}
          </p>
        </div>
      </button>

      <div
        v-if="filteredDialogs.length === 0"
        class="px-5 py-12 text-center text-xs text-slate-500"
      >
        <Users class="mx-auto mb-2 h-8 w-8 opacity-40" />
        <p class="font-medium text-slate-400">Không có nhóm nào khớp bộ lọc</p>
        <p class="mt-1 leading-relaxed">
          Nếu tài khoản này chưa tải danh sách nhóm, bấm biểu tượng <b>Đồng bộ</b> ở góc trên để nạp từ Telegram.
        </p>
      </div>

      <div
        v-for="dlg in filteredDialogs"
        :key="dlg.id"
        class="border-b border-slate-800/60"
      >
        <button
          type="button"
          class="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition"
          :class="
            isDialogSelected(selectedAccountId, dlg)
              ? 'bg-sky-500/12'
              : 'hover:bg-slate-800/40'
          "
          @click="handleRowClick(dlg)"
        >
          <!-- Real Telegram Avatar + Account Mini Avatar Badge -->
          <div class="relative shrink-0">
            <TelegramAvatar
              :account-id="selectedAccountId"
              :entity-id="dlg.id"
              :has-photo="dlg.hasPhoto !== false"
              :name="dlg.title"
              :fallback-color="activeAccount?.color"
              size="md"
            />
            <span
              v-if="activeAccount"
              class="pointer-events-none absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-slate-900"
              :title="`Nick: ${activeAccount.nick}`"
            >
              <TelegramAvatar
                :account-id="activeAccount.id"
                entity-id="me"
                :has-photo="activeAccount.hasPhoto !== false"
                :name="activeAccount.nick"
                :fallback-color="activeAccount.color"
                size="xxs"
                class="!h-[18px] !w-[18px]"
              />
            </span>
          </div>

          <!-- Dialog Meta -->
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <Pin v-if="dlg.pinned" class="h-3 w-3 shrink-0 text-sky-400" />
              <ChatTypeIcon :type="dlg.type" :is-forum="dlg.isForum" />
              <p class="truncate text-xs font-semibold text-white">
                {{ dlg.title }}
              </p>
            </div>

            <div class="mt-0.5 flex flex-wrap items-center gap-1 text-[10px]">
              <span class="text-slate-400">
                {{
                  dlg.isForum
                    ? `Forum (${dlg.topics.length} chủ đề)`
                    : dlg.type === 'channel'
                      ? 'Kênh'
                      : dlg.type === 'private'
                        ? 'DM'
                        : 'Nhóm'
                }}
              </span>
              <span v-if="dlg.username" class="truncate text-slate-500">
                · @{{ dlg.username }}
              </span>
              <span
                v-if="dlg.archived && folderView !== 'archived'"
                class="rounded bg-slate-800 px-1 py-0.5 text-slate-300"
              >
                Archive
              </span>
              <span
                v-if="dlg.slowModeSeconds && dlg.slowModeSeconds > 0"
                class="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 text-amber-300"
                title="Nhóm bật SlowMode"
              >
                <Clock class="h-2.5 w-2.5" />
                {{ dlg.slowModeSeconds }}s
              </span>
            </div>
          </div>

          <!-- Right Selector Indicator -->
          <div class="shrink-0">
            <template v-if="dlg.isForum && dlg.topics.length > 0">
              <div class="flex items-center gap-1">
                <span
                  v-if="selectedTopicsCount(selectedAccountId, dlg.id) > 0"
                  class="rounded-full bg-sky-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
                >
                  {{ selectedTopicsCount(selectedAccountId, dlg.id) }}
                </span>
                <ChevronDown
                  v-if="expandedForumIds[dlg.id]"
                  class="h-4 w-4 text-slate-400"
                />
                <ChevronRight v-else class="h-4 w-4 text-slate-500" />
              </div>
            </template>
            <span
              v-else
              class="flex h-5 w-5 items-center justify-center rounded-full border transition"
              :class="
                isDialogSelected(selectedAccountId, dlg)
                  ? 'border-sky-400 bg-sky-500 text-white shadow-sm shadow-sky-500/30'
                  : 'border-slate-700 bg-slate-950/60 text-transparent'
              "
            >
              <Check class="h-3 w-3 stroke-[3]" />
            </span>
          </div>
        </button>

        <!-- Inline Forum Topics Picker (No clunky dropdown needed!) -->
        <div
          v-if="dlg.isForum && dlg.topics.length > 0 && expandedForumIds[dlg.id]"
          class="border-t border-slate-800/60 bg-slate-950/70 px-3.5 py-2.5"
        >
          <p class="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
            Chọn chủ đề (Forum Topics):
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="topic in dlg.topics"
              :key="topic.id"
              type="button"
              class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition"
              :class="
                isTopicSelected(selectedAccountId, dlg.id, topic.id)
                  ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:text-white'
              "
              @click.stop="toggleForumTopic(dlg, topic)"
            >
              <Check
                v-if="isTopicSelected(selectedAccountId, dlg.id, topic.id)"
                class="h-3 w-3 text-sky-400"
              />
              <Hash v-else class="h-3 w-3 text-slate-500" />
              <span class="max-w-44 truncate">{{ topic.title }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlertTriangle,
  ArrowUpRight,
  AtSign,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  History,
  Loader2,
  MessageCircle,
  PanelRightClose,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SkipForward,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-vue-next';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import type { BulkDmCampaignDoc, BulkDmRecipientItem, ConversationDoc } from '@/types';
import { formatDateTimeVN, formatShortTime } from '@/utils/time';

const props = defineProps<{
  scopeAccountId: string;
  selectedCampaignId: string;
}>();

const emit = defineEmits<{
  (e: 'update:selectedCampaignId', id: string): void;
  (e: 'close-panel'): void;
}>();

const router = useRouter();
const accountsStore = useAccountsStore();
const bulkDmStore = useBulkDmStore();
const confirmModal = useConfirmStore();
const inboxStore = useInboxStore();
const layoutStore = useLayoutStore();
const toast = useToastStore();

const statusFilter = ref<'all' | 'sent' | 'failed' | 'pending' | 'skipped'>('all');
const recipientSearch = ref('');
const busyAction = ref<string | null>(null);
const showRetryReassign = ref(false);
const retryTargetAccountId = ref('');

// Live 1-second tick for smooth countdown display
const nowTick = ref(Date.now());
let tickHandle: number | null = null;

onMounted(() => {
  tickHandle = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
});

onBeforeUnmount(() => {
  if (tickHandle) window.clearInterval(tickHandle);
});

const scopedCampaigns = computed<BulkDmCampaignDoc[]>(() =>
  bulkDmStore.getCampaignsForScope(props.scopeAccountId)
);

watch(
  [scopedCampaigns, () => props.selectedCampaignId],
  ([list, currentId]) => {
    if (list.length === 0) {
      if (currentId) emit('update:selectedCampaignId', '');
      return;
    }
    if (!currentId || !list.some((c) => c.id === currentId)) {
      const running = list.find((c) => c.status === 'running') || list[0];
      emit('update:selectedCampaignId', running.id);
    }
  },
  { immediate: true }
);

const activeCampaign = computed<BulkDmCampaignDoc | null>(() => {
  if (!props.selectedCampaignId) return scopedCampaigns.value[0] || null;
  return scopedCampaigns.value.find((c) => c.id === props.selectedCampaignId) || scopedCampaigns.value[0] || null;
});

watch(
  activeCampaign,
  (camp) => {
    showRetryReassign.value = false;
    if (!camp) return;
    const onlineFallback =
      accountsStore.onlineAccounts.find((a) => !camp.accountIds.includes(a.id)) ||
      accountsStore.onlineAccounts[0] ||
      accountsStore.orderedAccounts[0];
    retryTargetAccountId.value = onlineFallback?.id || camp.accountIds[0] || '';
  },
  { immediate: true }
);

const stats = computed(() => {
  const c = activeCampaign.value;
  if (!c) return { total: 0, sent: 0, failed: 0, pending: 0, sending: 0, skipped: 0, done: 0, pct: 0 };
  let sent = 0;
  let failed = 0;
  let pending = 0;
  let sending = 0;
  let skipped = 0;
  for (const r of c.recipients || []) {
    if (r.status === 'sent') sent++;
    else if (r.status === 'failed') failed++;
    else if (r.status === 'skipped') skipped++;
    else if (r.status === 'sending') sending++;
    else pending++;
  }
  const total = c.recipients.length;
  const done = sent + failed + skipped;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return { total, sent, failed, pending, sending, skipped, done, pct };
});

const waitingRemainingSec = computed(() => {
  const until = activeCampaign.value?.waitingUntil;
  if (!until || activeCampaign.value?.status !== 'running') return 0;
  return Math.max(0, Math.ceil((until - nowTick.value) / 1000));
});

const filteredRecipients = computed<BulkDmRecipientItem[]>(() => {
  const c = activeCampaign.value;
  if (!c) return [];
  const q = recipientSearch.value.trim().toLowerCase();
  return (c.recipients || []).filter((r) => {
    if (statusFilter.value === 'sent' && r.status !== 'sent') return false;
    if (statusFilter.value === 'failed' && r.status !== 'failed') return false;
    if (statusFilter.value === 'skipped' && r.status !== 'skipped') return false;
    if (
      statusFilter.value === 'pending' &&
      r.status !== 'pending' &&
      r.status !== 'sending'
    ) {
      return false;
    }
    if (q) {
      const hay = `${r.username} ${r.resolvedName || ''} ${r.customName || ''} ${r.errorMessage || ''} ${r.skipReason || ''} ${r.sentAccountNick || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

function getCampaignProgressLabel(c: BulkDmCampaignDoc): string {
  let sent = 0;
  let failed = 0;
  for (const r of c.recipients || []) {
    if (r.status === 'sent') sent++;
    else if (r.status === 'failed') failed++;
  }
  return `${sent}/${c.recipients.length}${failed > 0 ? ` (${failed} lỗi)` : ''}`;
}

function getCampaignStatusBadge(status: BulkDmCampaignDoc['status']): {
  label: string;
  classes: string;
} {
  if (status === 'running') {
    return {
      label: 'Đang chạy',
      classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (status === 'paused') {
    return {
      label: 'Tạm dừng',
      classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    };
  }
  if (status === 'completed') {
    return {
      label: 'Hoàn tất',
      classes: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    };
  }
  return {
    label: 'Đã dừng',
    classes: 'border-slate-700 bg-slate-800/80 text-slate-300',
  };
}

function getAccountStateInfo(status: string): { label: string; classes: string } {
  if (status === 'peer_flood') {
    return {
      label: 'PEER_FLOOD',
      classes: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    };
  }
  if (status === 'flood_wait') {
    return {
      label: 'FloodWait',
      classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    };
  }
  if (status === 'offline') {
    return {
      label: 'Offline',
      classes: 'border-slate-700 bg-slate-800 text-slate-400',
    };
  }
  if (status === 'capped') {
    return {
      label: 'Đạt trần',
      classes: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
    };
  }
  return {
    label: 'Sẵn sàng',
    classes: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  };
}

async function runControl(
  action: 'pause' | 'resume' | 'stop' | 'retry_failed' | 'delete',
  extra?: { reassignAccountIds?: string[]; recipientIds?: string[] }
) {
  const c = activeCampaign.value;
  if (!c) return;

  if (action === 'stop') {
    const ok = await confirmModal.ask({
      title: 'Dừng hẳn chiến dịch',
      message: `Dừng hẳn chiến dịch "${c.name}"? Các dòng chưa gửi sẽ giữ nguyên trạng thái để tra cứu.`,
      confirmText: 'Dừng chiến dịch',
      variant: 'warning',
    });
    if (!ok) return;
  }

  if (action === 'delete') {
    const ok = await confirmModal.ask({
      title: 'Xoá lịch sử chiến dịch',
      message: `Xoá chiến dịch "${c.name}" khỏi danh sách theo dõi?`,
      confirmText: 'Xoá chiến dịch',
      variant: 'danger',
    });
    if (!ok) return;
  }

  busyAction.value = action;
  try {
    await bulkDmStore.controlCampaign({
      campaignId: c.id,
      action,
      ...extra,
    });
    showRetryReassign.value = false;
    if (action === 'pause') toast.info('Đã tạm dừng chiến dịch.');
    else if (action === 'resume') toast.success('Đã tiếp tục chiến dịch.');
    else if (action === 'stop') toast.info('Đã dừng chiến dịch.');
    else if (action === 'retry_failed') toast.success('Đã đưa các mục thất bại vào hàng đợi gửi lại.');
    else if (action === 'delete') toast.info('Đã xoá chiến dịch.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyAction.value = null;
  }
}

async function handleClearFinishedHistory() {
  const isMulti = props.scopeAccountId === '__multi__';
  const accNick = accountsStore.getAccountById(props.scopeAccountId)?.nick || 'tất cả tài khoản';
  const ok = await confirmModal.ask({
    title: 'Dọn lịch sử chiến dịch đã xong',
    message: isMulti
      ? 'Xoá toàn bộ chiến dịch đã hoàn tất/đã dừng của tất cả tài khoản? (Chiến dịch đang chạy hoặc tạm dừng sẽ được giữ lại).'
      : `Xoá các chiến dịch đã hoàn tất/đã dừng của nick ${accNick}?`,
    confirmText: 'Dọn lịch sử',
    variant: 'warning',
  });
  if (!ok) return;

  busyAction.value = 'clear_history';
  try {
    const res = await bulkDmStore.clearHistory({
      accountId: isMulti ? 'all' : props.scopeAccountId,
      onlyFinished: true,
    });
    toast.success(`Đã dọn ${res.removedCampaigns} chiến dịch đã xong.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyAction.value = null;
  }
}

async function copyFailedUsernames() {
  const c = activeCampaign.value;
  if (!c) return;
  const list = c.recipients
    .filter((r) => r.status === 'failed')
    .map((r) => r.normalizedTarget);
  if (list.length === 0) {
    toast.info('Không có mục thất bại nào để sao chép.');
    return;
  }
  try {
    await navigator.clipboard.writeText(list.join('\n'));
    toast.success(`Đã sao chép ${list.length} username thất bại vào clipboard.`);
  } catch {
    toast.error('Trình duyệt chặn quyền sao chép clipboard.');
  }
}

function exportCampaignCsv() {
  const c = activeCampaign.value;
  if (!c) return;
  const esc = (v: unknown) => {
    const s = String(v ?? '').replace(/"/g, '""');
    return `"${s}"`;
  };
  const statusVi: Record<BulkDmRecipientItem['status'], string> = {
    sent: 'Thành công',
    failed: 'Thất bại',
    skipped: 'Bỏ qua',
    sending: 'Đang gửi',
    pending: 'Đang chờ',
  };
  const header = ['Username', 'Tên hiển thị', 'Trạng thái', 'Nick gửi', 'Chi tiết / Lý do', 'Thời gian'];
  const rows = c.recipients.map((r) => [
    esc(r.normalizedTarget),
    esc(r.resolvedName || r.customName || ''),
    esc(statusVi[r.status] || r.status),
    esc(r.sentAccountNick || ''),
    esc(r.errorMessage || r.skipReason || (r.status === 'sent' ? 'Đã gửi DM' : '')),
    esc(r.sentAt ? formatDateTimeVN(r.sentAt) : ''),
  ]);
  const csv = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bulk-dm-${c.id}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast.success('Đã xuất file báo cáo CSV.');
}

async function openRecipientInInbox(r: BulkDmRecipientItem) {
  if (!r.convId || !r.sentAccountId || !r.resolvedChatId) return;
  const existing = inboxStore.conversations.some((c) => c.id === r.convId);
  if (!existing) {
    const acc = accountsStore.getAccountById(r.sentAccountId);
    const fallback: ConversationDoc = {
      id: r.convId,
      accountId: r.sentAccountId,
      accountNick: acc?.nick || r.sentAccountNick || r.sentAccountId,
      accountColor: acc?.color || r.sentAccountColor || '#0ea5e9',
      chatId: r.resolvedChatId,
      chatTitle: r.resolvedName || r.normalizedTarget,
      chatUsername: r.resolvedUsername || r.username,
      chatType: 'private',
      category: 'dm',
      archived: false,
      hasPhoto: Boolean(r.resolvedHasPhoto),
      lastMessageText: 'Đã gửi tin nhắn chào',
      lastMessageSender: acc?.nick || r.sentAccountNick || '',
      lastMessageOut: true,
      lastMessageAt: r.sentAt || r.updatedAt,
      unreadCount: 0,
      updatedAt: r.updatedAt,
    };
    inboxStore.upsertLocalConversation(fallback);
  }
  inboxStore.selectConversation(r.convId);
  await router.push({ path: '/inbox', query: { conv: r.convId } });
}
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col overflow-hidden bg-slate-900/75 lg:border-l lg:border-slate-800">
    <!-- Top Header -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3.5 py-3">
      <div class="flex min-w-0 items-center gap-2">
        <History class="h-4 w-4 shrink-0 text-sky-400" />
        <div class="min-w-0">
          <h3 class="truncate text-xs font-bold tracking-wide text-white uppercase">
            Tiến độ & Trạng thái gửi
          </h3>
          <p class="truncate text-[10.5px] text-slate-400">
            {{ scopedCampaigns.length }} đợt gửi · chạy ngầm trên Worker
          </p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
          title="Làm mới trạng thái từ Worker"
          @click="bulkDmStore.refreshState(true)"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="bulkDmStore.loading ? 'animate-spin text-sky-400' : ''" />
        </button>
        <button
          v-if="scopedCampaigns.some((c) => c.status === 'completed' || c.status === 'stopped')"
          type="button"
          :disabled="busyAction === 'clear_history'"
          class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-rose-400 disabled:opacity-40"
          title="Dọn các đợt đã hoàn tất / đã dừng"
          @click="handleClearFinishedHistory"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
        <button
          v-if="layoutStore.isDesktop"
          type="button"
          class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
          title="Thu gọn bảng tiến độ"
          @click="emit('close-panel')"
        >
          <PanelRightClose class="h-4 w-4" />
        </button>
      </div>
    </div>

    <!-- Empty State -->
    <div
      v-if="scopedCampaigns.length === 0"
      class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center text-xs text-slate-500"
    >
      <div class="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-800 bg-slate-950/80 text-slate-500">
        <Clock class="h-6 w-6" />
      </div>
      <p class="font-semibold text-slate-300">Chưa có đợt gửi DM nào</p>
      <p class="mt-1 max-w-xs leading-relaxed text-slate-500">
        Dán danh sách @username hoặc link t.me ở khung bên trái, soạn lời chào rồi bấm Bắt đầu gửi để theo dõi trạng thái Thành công / Thất bại tại đây.
      </p>
    </div>

    <template v-else-if="activeCampaign">
      <!-- Campaign Switcher Pills -->
      <div class="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-slate-800/90 bg-slate-950/60 px-3 py-2">
        <button
          v-for="camp in scopedCampaigns"
          :key="camp.id"
          type="button"
          class="inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition"
          :class="
            activeCampaign.id === camp.id
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
              : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
          "
          @click="emit('update:selectedCampaignId', camp.id)"
        >
          <Loader2
            v-if="camp.status === 'running'"
            class="h-3 w-3 shrink-0 animate-spin text-emerald-400"
          />
          <Pause
            v-else-if="camp.status === 'paused'"
            class="h-3 w-3 shrink-0 text-amber-400"
          />
          <CheckCircle2
            v-else-if="camp.status === 'completed'"
            class="h-3 w-3 shrink-0 text-sky-400"
          />
          <Square v-else class="h-2.5 w-2.5 shrink-0 text-slate-500" />
          <span class="max-w-36 truncate">{{ camp.name }}</span>
          <span class="rounded bg-slate-950/70 px-1 py-0.2 font-mono text-[10px] text-slate-300">
            {{ getCampaignProgressLabel(camp) }}
          </span>
        </button>
      </div>

      <!-- Active Campaign Summary + Controls -->
      <div class="shrink-0 space-y-2.5 border-b border-slate-800 bg-slate-900/90 p-3.5 text-xs">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <h4 class="truncate text-xs font-bold text-white">{{ activeCampaign.name }}</h4>
              <span
                class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                :class="getCampaignStatusBadge(activeCampaign.status).classes"
              >
                {{ getCampaignStatusBadge(activeCampaign.status).label }}
              </span>
            </div>
            <p class="mt-0.5 text-[10.5px] text-slate-400">
              Tạo lúc {{ formatDateTimeVN(activeCampaign.createdAt) }} · giãn cách {{ activeCampaign.delayMinSec }}–{{ activeCampaign.delayMaxSec }}s
            </p>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <button
              v-if="activeCampaign.status === 'running'"
              type="button"
              :disabled="Boolean(busyAction)"
              class="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/25 disabled:opacity-50"
              @click="runControl('pause')"
            >
              <Pause class="h-3 w-3" />
              <span>Tạm dừng</span>
            </button>
            <button
              v-else-if="activeCampaign.status === 'paused' && stats.pending > 0"
              type="button"
              :disabled="Boolean(busyAction)"
              class="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
              @click="runControl('resume')"
            >
              <Play class="h-3 w-3" />
              <span>Tiếp tục</span>
            </button>
            <button
              v-if="activeCampaign.status === 'running' || activeCampaign.status === 'paused'"
              type="button"
              :disabled="Boolean(busyAction)"
              class="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              title="Dừng hẳn chiến dịch"
              @click="runControl('stop')"
            >
              <Square class="h-3 w-3 fill-current" />
            </button>
            <button
              v-if="activeCampaign.status !== 'running'"
              type="button"
              :disabled="Boolean(busyAction)"
              class="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
              title="Xoá chiến dịch này"
              @click="runControl('delete')"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <!-- Progress Bar -->
        <div class="space-y-1">
          <div class="flex items-center justify-between text-[11px]">
            <span class="truncate text-slate-300">
              <template v-if="activeCampaign.status === 'running' && waitingRemainingSec > 0">
                {{ activeCampaign.waitingReason || 'Đang giãn cách chống spam' }} · còn {{ waitingRemainingSec }}s
              </template>
              <template v-else>
                {{ activeCampaign.lastEventText || 'Sẵn sàng' }}
              </template>
            </span>
            <span class="shrink-0 font-mono font-bold text-white">
              {{ stats.done }}/{{ stats.total }} ({{ stats.pct }}%)
            </span>
          </div>
          <div class="flex h-2 overflow-hidden rounded-full bg-slate-950">
            <div
              v-if="stats.sent > 0"
              class="h-full bg-emerald-500 transition-all duration-300"
              :style="{ width: `${(stats.sent / Math.max(1, stats.total)) * 100}%` }"
            />
            <div
              v-if="stats.failed > 0"
              class="h-full bg-rose-500 transition-all duration-300"
              :style="{ width: `${(stats.failed / Math.max(1, stats.total)) * 100}%` }"
            />
            <div
              v-if="stats.skipped > 0"
              class="h-full bg-amber-500 transition-all duration-300"
              :style="{ width: `${(stats.skipped / Math.max(1, stats.total)) * 100}%` }"
            />
          </div>
        </div>

        <!-- Per-Account Live Status Chips -->
        <div class="flex flex-wrap gap-1.5">
          <div
            v-for="accId in activeCampaign.accountIds"
            :key="accId"
            class="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px]"
            :class="getAccountStateInfo(activeCampaign.accountStates[accId]?.status || 'ready').classes"
            :title="activeCampaign.accountStates[accId]?.lastError || undefined"
          >
            <ShieldAlert
              v-if="activeCampaign.accountStates[accId]?.status === 'peer_flood'"
              class="h-3 w-3 shrink-0"
            />
            <span class="max-w-28 truncate font-semibold">
              {{ accountsStore.getAccountById(accId)?.nick || accId }}
            </span>
            <span class="font-mono opacity-85">
              {{ activeCampaign.accountStates[accId]?.sentCount || 0 }}/{{
                (activeCampaign.accountStates[accId]?.sentCount || 0) +
                (activeCampaign.accountStates[accId]?.failedCount || 0)
              }}
            </span>
            <span
              v-if="activeCampaign.accountStates[accId]?.status !== 'ready'"
              class="rounded bg-black/25 px-1 text-[9.5px] font-bold"
            >
              {{ getAccountStateInfo(activeCampaign.accountStates[accId]?.status || 'ready').label }}
            </span>
          </div>
        </div>

        <!-- Status Filter Tabs (Explicit Thành công / Thất bại / Đang chờ / Bỏ qua) -->
        <div class="no-scrollbar flex gap-1 overflow-x-auto pt-0.5 text-[11px] font-semibold">
          <button
            type="button"
            class="shrink-0 rounded-lg px-2 py-1 transition"
            :class="
              statusFilter === 'all'
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
            "
            @click="statusFilter = 'all'"
          >
            Tất cả ({{ stats.total }})
          </button>
          <button
            type="button"
            class="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 transition"
            :class="
              statusFilter === 'sent'
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
            "
            @click="statusFilter = 'sent'"
          >
            <CheckCircle2 class="h-3 w-3" />
            <span>Thành công ({{ stats.sent }})</span>
          </button>
          <button
            type="button"
            class="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 transition"
            :class="
              statusFilter === 'failed'
                ? 'bg-rose-500 text-white'
                : 'bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
            "
            @click="statusFilter = 'failed'"
          >
            <XCircle class="h-3 w-3" />
            <span>Thất bại ({{ stats.failed }})</span>
          </button>
          <button
            type="button"
            class="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 transition"
            :class="
              statusFilter === 'pending'
                ? 'bg-slate-200 text-slate-950'
                : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
            "
            @click="statusFilter = 'pending'"
          >
            <Clock class="h-3 w-3" />
            <span>Chờ ({{ stats.pending + stats.sending }})</span>
          </button>
          <button
            v-if="stats.skipped > 0"
            type="button"
            class="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 transition"
            :class="
              statusFilter === 'skipped'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
            "
            @click="statusFilter = 'skipped'"
          >
            <SkipForward class="h-3 w-3" />
            <span>Bỏ qua ({{ stats.skipped }})</span>
          </button>
        </div>

        <!-- Search + Bulk Actions (Retry Failed, Copy Failed, Export CSV) -->
        <div class="flex flex-wrap items-center gap-1.5">
          <div class="relative min-w-36 flex-1">
            <Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              v-model="recipientSearch"
              type="text"
              placeholder="Lọc @username, tên, lỗi..."
              class="w-full rounded-xl border border-slate-800 bg-slate-950 py-1.5 pr-7 pl-8 text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
            />
            <button
              v-if="recipientSearch"
              type="button"
              class="absolute top-1/2 right-2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
              @click="recipientSearch = ''"
            >
              <X class="h-3 w-3" />
            </button>
          </div>

          <button
            v-if="stats.failed > 0 && activeCampaign.status !== 'running'"
            type="button"
            class="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/12 px-2.5 py-1.5 text-[11px] font-semibold text-amber-300 transition hover:bg-amber-500/22"
            @click="showRetryReassign = !showRetryReassign"
          >
            <RotateCcw class="h-3 w-3" />
            <span>Gửi lại lỗi ({{ stats.failed }})</span>
          </button>
          <button
            v-if="stats.failed > 0"
            type="button"
            class="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
            title="Sao chép danh sách @username thất bại"
            @click="copyFailedUsernames"
          >
            <Copy class="h-3 w-3" />
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300"
            title="Xuất báo cáo Thành công / Thất bại ra file CSV"
            @click="exportCampaignCsv"
          >
            <Download class="h-3 w-3" />
            <span>CSV</span>
          </button>
        </div>

        <!-- Inline Retry Failed Box (Same nick OR switch to another nick) -->
        <div
          v-if="showRetryReassign && stats.failed > 0"
          class="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/8 p-2.5 text-[11px]"
        >
          <div class="flex items-center justify-between">
            <span class="font-semibold text-amber-200">
              Gửi lại {{ stats.failed }} mục thất bại
            </span>
            <button
              type="button"
              class="text-slate-400 hover:text-white"
              @click="showRetryReassign = false"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              :disabled="Boolean(busyAction)"
              class="rounded-lg bg-amber-500 px-2.5 py-1.5 font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
              @click="runControl('retry_failed')"
            >
              Dùng lại nick cũ
            </button>
            <div class="min-w-44 flex-1">
              <AccountSelectDropdown
                v-model="retryTargetAccountId"
                placeholder="Hoặc chọn nick khác..."
                show-online-badge
              />
            </div>
            <button
              type="button"
              :disabled="!retryTargetAccountId || Boolean(busyAction)"
              class="rounded-lg bg-sky-500 px-2.5 py-1.5 font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
              @click="runControl('retry_failed', { reassignAccountIds: [retryTargetAccountId] })"
            >
              Chạy bằng nick này
            </button>
          </div>
        </div>
      </div>

      <!-- Recipients Per-Line Status List -->
      <div class="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        <div
          v-if="filteredRecipients.length === 0"
          class="px-5 py-10 text-center text-xs text-slate-500"
        >
          Không có dòng nào khớp bộ lọc trạng thái hiện tại.
        </div>

        <div
          v-for="r in filteredRecipients"
          :key="r.id"
          class="space-y-1.5 px-3.5 py-2.5 text-xs transition"
          :class="
            r.status === 'sending'
              ? 'bg-sky-500/10'
              : r.status === 'failed'
                ? 'bg-rose-500/[0.04]'
                : 'hover:bg-slate-800/35'
          "
        >
          <div class="flex items-start gap-2.5">
            <!-- Avatar or Icon -->
            <div class="shrink-0 pt-0.5">
              <TelegramAvatar
                v-if="r.resolvedChatId && r.sentAccountId"
                :account-id="r.sentAccountId"
                :entity-id="r.resolvedChatId"
                :has-photo="Boolean(r.resolvedHasPhoto)"
                :name="r.resolvedName || r.normalizedTarget"
                :fallback-color="r.sentAccountColor || '#334155'"
                size="xs"
              />
              <div
                v-else
                class="flex h-7 w-7 items-center justify-center rounded-full border border-slate-700/80 bg-slate-950 text-slate-400"
              >
                <AtSign class="h-3.5 w-3.5" />
              </div>
            </div>

            <!-- Main Meta -->
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-1.5">
                <p class="truncate font-semibold text-slate-100">
                  {{ r.resolvedName || r.customName || r.normalizedTarget }}
                </p>

                <!-- Status Pill -->
                <span
                  v-if="r.status === 'sent'"
                  class="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-inset ring-emerald-500/30"
                >
                  <CheckCircle2 class="h-3 w-3" />
                  <span>Thành công</span>
                </span>
                <span
                  v-else-if="r.status === 'failed'"
                  class="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300 ring-1 ring-inset ring-rose-500/30"
                >
                  <XCircle class="h-3 w-3" />
                  <span>Thất bại</span>
                </span>
                <span
                  v-else-if="r.status === 'sending'"
                  class="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold text-sky-300 ring-1 ring-inset ring-sky-500/30"
                >
                  <Loader2 class="h-3 w-3 animate-spin" />
                  <span>Đang gửi</span>
                </span>
                <span
                  v-else-if="r.status === 'skipped'"
                  class="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-inset ring-amber-500/30"
                >
                  <SkipForward class="h-3 w-3" />
                  <span>Bỏ qua</span>
                </span>
                <span
                  v-else
                  class="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-400"
                >
                  <Clock class="h-3 w-3" />
                  <span>Đang chờ</span>
                </span>
              </div>

              <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-400">
                <span class="font-mono text-sky-400/90">{{ r.normalizedTarget }}</span>
                <span
                  v-if="r.sentAccountNick"
                  class="rounded px-1.5 py-0.2 text-[10px] font-semibold"
                  :style="{
                    backgroundColor: `${r.sentAccountColor || '#0ea5e9'}22`,
                    color: r.sentAccountColor || '#38bdf8',
                  }"
                >
                  {{ r.sentAccountNick }}
                </span>
                <span v-if="r.sentAt" class="text-slate-500">
                  {{ formatShortTime(r.sentAt) }}
                </span>
              </div>

              <!-- Error Reason (Failed) -->
              <div
                v-if="r.status === 'failed' && r.errorMessage"
                class="mt-1.5 flex items-start justify-between gap-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1.5 text-[10.5px] text-rose-200"
              >
                <span class="flex items-start gap-1.5 leading-snug">
                  <AlertTriangle class="mt-0.5 h-3 w-3 shrink-0 text-rose-400" />
                  <span>{{ r.errorMessage }}</span>
                </span>
                <button
                  v-if="activeCampaign.status !== 'running'"
                  type="button"
                  class="shrink-0 rounded-md border border-rose-400/30 bg-slate-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200 transition hover:bg-rose-500/25"
                  title="Thử gửi lại dòng này"
                  @click="runControl('retry_failed', { recipientIds: [r.id] })"
                >
                  Thử lại
                </button>
              </div>

              <!-- Skip Reason -->
              <div
                v-else-if="r.status === 'skipped' && r.skipReason"
                class="mt-1 rounded-lg border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-[10.5px] text-amber-200/90"
              >
                {{ r.skipReason }}
              </div>

              <!-- Open Chat in Inbox shortcut (Success) -->
              <div v-if="r.status === 'sent' && r.convId" class="mt-1.5 flex items-center gap-1.5">
                <button
                  type="button"
                  class="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10.5px] font-semibold text-sky-300 transition hover:bg-sky-500/20"
                  @click="openRecipientInInbox(r)"
                >
                  <MessageCircle class="h-3 w-3" />
                  <span>Mở trong mục Tin nhắn</span>
                  <ArrowUpRight class="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

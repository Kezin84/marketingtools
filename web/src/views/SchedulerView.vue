<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-vue-next';
import { useAccountsStore } from '@/stores/accounts';
import { computeClientNextRunAt, useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { CampaignLogDoc, NativeScheduledItem, ScheduledCampaignDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';
import { formatDateTimeVN } from '@/utils/time';

const router = useRouter();
const accountsStore = useAccountsStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

const activeTab = ref<'native' | 'recurring'>('native');

// Native Scheduled tab state
const nativeAccId = ref('');
const nativeChatId = ref('');
const loadingNative = ref(false);
const busyNativeId = ref<string | null>(null);

// Recurring tab state
const busyCampaignId = ref<string | null>(null);
const viewingLogsCampaign = ref<ScheduledCampaignDoc | null>(null);
const loadingLogs = ref(false);
const activeLogs = ref<CampaignLogDoc[]>([]);

watch(
  () => accountsStore.accounts,
  (list) => {
    if (!nativeAccId.value && list.length > 0) {
      const first = list.find((a) => a.status === 'online') || list[0];
      nativeAccId.value = first.id;
      accountsStore.watchDialogs(first.id);
      accountsStore.watchNativeScheduled(first.id);
    }
  },
  { immediate: true }
);

watch(nativeAccId, (accId) => {
  nativeChatId.value = '';
  if (accId) {
    accountsStore.watchDialogs(accId);
    accountsStore.watchNativeScheduled(accId);
  }
});

const nativeDialogs = computed(() =>
  accountsStore.dialogsByAccount[nativeAccId.value] || []
);

const nativeItems = computed(() => {
  const list = accountsStore.nativeScheduledByAccount[nativeAccId.value] || [];
  if (!nativeChatId.value) return list;
  return list.filter((i) => i.chatId === nativeChatId.value);
});

async function refreshNativeScheduled() {
  if (!nativeAccId.value || !nativeChatId.value) {
    toast.error('Hãy chọn tài khoản và nhóm cần kiểm tra lịch hẹn trên Telegram.');
    return;
  }
  const dlg = nativeDialogs.value.find((d) => d.id === nativeChatId.value);
  loadingNative.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      count: number;
      items?: NativeScheduledItem[];
    }>(
      'fetch_native_scheduled',
      { chatId: nativeChatId.value, chatTitle: dlg?.title || nativeChatId.value },
      nativeAccId.value
    );
    if (Array.isArray(res.items)) {
      const existing = accountsStore.nativeScheduledByAccount[nativeAccId.value] || [];
      const others = existing.filter((i) => i.chatId !== nativeChatId.value);
      accountsStore.nativeScheduledByAccount = {
        ...accountsStore.nativeScheduledByAccount,
        [nativeAccId.value]: [...others, ...res.items].sort(
          (a, b) => a.scheduleDate - b.scheduleDate
        ),
      };
    }
    toast.success(`Tìm thấy ${res.count ?? 0} bài đang hẹn giờ trên Telegram cho nhóm này.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    loadingNative.value = false;
  }
}

async function sendNativeNow(item: NativeScheduledItem) {
  busyNativeId.value = item.id;
  try {
    await dispatchWorkerCommand(
      'send_native_now',
      { chatId: item.chatId, messageIds: [item.telegramMsgId] },
      item.accountId
    );
    accountsStore.nativeScheduledByAccount = {
      ...accountsStore.nativeScheduledByAccount,
      [item.accountId]: (accountsStore.nativeScheduledByAccount[item.accountId] || []).filter(
        (x) => x.id !== item.id
      ),
    };
    toast.success('Đã gửi bài hẹn giờ ngay lập tức!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyNativeId.value = null;
  }
}

async function deleteNativeItem(item: NativeScheduledItem) {
  if (!confirm('Xoá bài hẹn giờ này khỏi Telegram?')) return;
  busyNativeId.value = item.id;
  try {
    await dispatchWorkerCommand(
      'delete_native_scheduled',
      { chatId: item.chatId, messageIds: [item.telegramMsgId] },
      item.accountId
    );
    accountsStore.nativeScheduledByAccount = {
      ...accountsStore.nativeScheduledByAccount,
      [item.accountId]: (accountsStore.nativeScheduledByAccount[item.accountId] || []).filter(
        (x) => x.id !== item.id
      ),
    };
    toast.success('Đã xoá bài hẹn giờ trên Telegram.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyNativeId.value = null;
  }
}

async function toggleCampaign(c: ScheduledCampaignDoc) {
  const nextEnabled = !c.enabled;
  const nextRunAt = nextEnabled
    ? computeClientNextRunAt({
        mode: c.mode,
        timeOfDay: c.timeOfDay,
        daysOfWeek: c.daysOfWeek,
        intervalMinutes: c.intervalMinutes,
      })
    : c.nextRunAt;
  await schedulesStore.toggleCampaignEnabled(c.id, nextEnabled, nextRunAt);
  toast.info(nextEnabled ? `Đã kích hoạt lại "${c.name}"` : `Đã tạm dừng "${c.name}"`);
}

async function runCampaignNow(c: ScheduledCampaignDoc) {
  if (!confirm(`Chạy gửi ngay chiến dịch "${c.name}" tới ${c.targets.length} nhóm?`)) return;
  busyCampaignId.value = c.id;
  try {
    const res = await dispatchWorkerCommand<{ summary?: string }>('run_campaign_now', {
      campaignId: c.id,
    });
    toast.success(res.summary || 'Đã chạy xong chiến dịch!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyCampaignId.value = null;
  }
}

async function openLogsModal(c: ScheduledCampaignDoc) {
  viewingLogsCampaign.value = c;
  loadingLogs.value = true;
  try {
    activeLogs.value = await schedulesStore.fetchCampaignLogs(c.id);
  } finally {
    loadingLogs.value = false;
  }
}

async function removeCampaign(c: ScheduledCampaignDoc) {
  if (!confirm(`Xoá lịch định kỳ "${c.name}"?`)) return;
  await schedulesStore.deleteCampaign(c.id);
  toast.success('Đã xoá lịch.');
}

function formatModeLabel(c: ScheduledCampaignDoc): string {
  if (c.mode === 'daily') return `Hàng ngày lúc ${c.timeOfDay || '09:00'}`;
  if (c.mode === 'weekly') {
    const map: Record<number, string> = { 0: 'CN', 1: 'T2', 2: 'T3', 3: 'T4', 4: 'T5', 5: 'T6', 6: 'T7' };
    const days = (c.daysOfWeek || []).map((d) => map[d] || d).join(', ');
    return `Hàng tuần (${days}) lúc ${c.timeOfDay || '09:00'}`;
  }
  if (c.mode === 'interval') return `Mỗi ${c.intervalMinutes || 60} phút`;
  return 'Hẹn 1 lần (Đa nhóm)';
}
</script>

<template>
  <div class="h-screen overflow-y-auto bg-slate-950 p-6">
    <div class="mx-auto max-w-7xl space-y-6">
      <!-- Header -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-bold text-white">Quản lý Lịch hẹn bài (2 chế độ)</h1>
          <p class="mt-0.5 text-xs text-slate-400">
            Quản lý đồng bộ 2 chiều bài hẹn Native trên Telegram và toàn bộ lịch lặp định kỳ / đa nhóm.
          </p>
        </div>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-400"
          @click="router.push('/composer')"
        >
          <Plus class="h-4 w-4" />
          <span>Tạo bài hẹn giờ mới</span>
        </button>
      </div>

      <!-- Mode Switch Tabs -->
      <div class="flex gap-2 border-b border-slate-800 pb-3">
        <button
          type="button"
          class="flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition"
          :class="
            activeTab === 'native'
              ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200'
          "
          @click="activeTab = 'native'"
        >
          <Clock class="h-4 w-4" />
          <span>Lịch Native trên Telegram</span>
        </button>
        <button
          type="button"
          class="flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition"
          :class="
            activeTab === 'recurring'
              ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200'
          "
          @click="activeTab = 'recurring'"
        >
          <Repeat class="h-4 w-4" />
          <span>Lịch lặp định kỳ & Đa nhóm ({{ schedulesStore.campaigns.length }})</span>
        </button>
      </div>

      <!-- TAB 1: Telegram Native Scheduled Messages -->
      <div v-if="activeTab === 'native'" class="space-y-4">
        <div class="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs">
          <div class="w-60">
            <label class="mb-1 block text-slate-400">Chọn Tài khoản</label>
            <select
              v-model="nativeAccId"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            >
              <option v-for="acc in accountsStore.accounts" :key="acc.id" :value="acc.id">
                {{ acc.nick }} ({{ acc.status }})
              </option>
            </select>
          </div>
          <div class="min-w-64 flex-1">
            <label class="mb-1 block text-slate-400">Chọn Nhóm / Kênh cần kiểm tra lịch trên Telegram</label>
            <select
              v-model="nativeChatId"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            >
              <option value="">-- Tất cả bài đã đồng bộ của acc này --</option>
              <option v-for="dlg in nativeDialogs" :key="dlg.id" :value="dlg.id">
                {{ dlg.pinned ? '📌 ' : '' }}{{ dlg.archived ? '[Archive] ' : '' }}{{ dlg.title }} ({{ dlg.type }})
              </option>
            </select>
          </div>
          <button
            type="button"
            :disabled="loadingNative || !nativeChatId"
            class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 font-semibold text-white hover:bg-sky-400 disabled:opacity-50"
            @click="refreshNativeScheduled"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="loadingNative ? 'animate-spin' : ''" />
            <span>Đồng bộ từ Telegram</span>
          </button>
        </div>

        <div
          v-if="nativeItems.length === 0"
          class="rounded-2xl border border-dashed border-slate-800 py-14 text-center text-xs text-slate-500"
        >
          <CalendarClock class="mx-auto mb-2.5 h-9 w-9 opacity-40" />
          <p class="font-medium text-slate-300">Chưa có bài hẹn giờ Native nào được hiển thị</p>
          <p class="mt-1">
            Chọn nhóm cụ thể rồi bấm <b>Đồng bộ từ Telegram</b> để xem các bài đang chờ gửi trên server Telegram, hoặc tạo bài hẹn giờ mới ở mục <b>Soạn & Đăng bài</b>.
          </p>
        </div>

        <div v-else class="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <div
            v-for="item in nativeItems"
            :key="item.id"
            class="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
          >
            <div>
              <div class="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div class="min-w-0">
                  <p class="truncate text-xs font-bold text-white">{{ item.chatTitle }}</p>
                  <p class="text-[11px] text-sky-400">
                    ⏰ {{ formatDateTimeVN(item.scheduleDate, true) }}
                  </p>
                </div>
                <span class="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-300">
                  Native #{{ item.telegramMsgId }}
                </span>
              </div>

              <div
                class="tg-html mt-3 max-h-40 overflow-y-auto text-xs text-slate-200"
                v-html="renderTelegramHtmlSafe(item.html || item.snippet)"
              />
            </div>

            <div class="mt-4 flex items-center justify-end gap-2 border-t border-slate-800/80 pt-3 text-xs">
              <button
                type="button"
                :disabled="busyNativeId === item.id"
                class="flex items-center gap-1 rounded-lg bg-emerald-500/15 px-3 py-1.5 font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                @click="sendNativeNow(item)"
              >
                <Loader2 v-if="busyNativeId === item.id" class="h-3.5 w-3.5 animate-spin" />
                <Send v-else class="h-3.5 w-3.5" />
                <span>Gửi ngay</span>
              </button>
              <button
                type="button"
                :disabled="busyNativeId === item.id"
                class="flex items-center gap-1 rounded-lg bg-rose-500/15 px-3 py-1.5 font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
                @click="deleteNativeItem(item)"
              >
                <Trash2 class="h-3.5 w-3.5" />
                <span>Xoá lịch</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- TAB 2: Recurring & Multi-Group Campaigns -->
      <div v-else class="space-y-4">
        <div
          v-if="schedulesStore.campaigns.length === 0"
          class="rounded-2xl border border-dashed border-slate-800 py-14 text-center text-xs text-slate-500"
        >
          <Repeat class="mx-auto mb-2.5 h-9 w-9 opacity-40" />
          <p class="font-medium text-slate-300">Chưa có lịch định kỳ / đa nhóm nào</p>
          <p class="mt-1">
            Vào mục <b>Soạn & Đăng bài</b> → chọn chế độ <b>Lịch lặp / Đa nhóm</b> để tạo lịch tự động chạy hàng ngày hoặc hàng tuần.
          </p>
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="c in schedulesStore.campaigns"
            :key="c.id"
            class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
          >
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="text-sm font-bold text-white">{{ c.name }}</h3>
                  <span
                    class="rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
                    :class="
                      c.enabled
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'bg-slate-800 text-slate-400'
                    "
                  >
                    {{ c.enabled ? 'Đang bật' : 'Tạm dừng' }}
                  </span>
                  <span class="rounded-full bg-slate-800 px-2.5 py-0.5 text-[10px] text-sky-300">
                    {{ formatModeLabel(c) }}
                  </span>
                </div>

                <div class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                  <span>
                    Lần chạy tiếp theo:
                    <strong class="text-slate-200">
                      {{ c.nextRunAt ? formatDateTimeVN(c.nextRunAt) : 'Đã hoàn tất' }}
                    </strong>
                  </span>
                  <span>Giãn cách: {{ c.delayMinSec }}–{{ c.delayMaxSec }}s</span>
                  <span v-if="c.lastRunSummary" class="text-emerald-300">
                    Gần nhất: {{ c.lastRunSummary }}
                  </span>
                </div>

                <!-- Target Badges -->
                <div class="mt-2.5 flex flex-wrap gap-1.5">
                  <span
                    v-for="t in c.targets"
                    :key="`${t.accountId}-${t.chatId}-${t.topMsgId}`"
                    class="inline-flex items-center gap-1 rounded-full bg-slate-950 px-2.5 py-0.5 text-[11px] text-slate-300 ring-1 ring-slate-800"
                  >
                    <span
                      class="h-2 w-2 rounded-full"
                      :style="{ backgroundColor: accountsStore.getAccountById(t.accountId)?.color || '#38bdf8' }"
                    />
                    <span>{{ accountsStore.getAccountById(t.accountId)?.nick || t.accountId }}</span>
                    <span class="text-slate-500">→</span>
                    <span>{{ t.chatTitle }}</span>
                  </span>
                </div>
              </div>

              <!-- Controls -->
              <div class="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  class="flex items-center gap-1 rounded-xl border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                  @click="toggleCampaign(c)"
                >
                  <Pause v-if="c.enabled" class="h-3.5 w-3.5 text-amber-400" />
                  <Play v-else class="h-3.5 w-3.5 text-emerald-400" />
                  <span>{{ c.enabled ? 'Tạm dừng' : 'Bật lại' }}</span>
                </button>
                <button
                  type="button"
                  :disabled="busyCampaignId === c.id"
                  class="flex items-center gap-1 rounded-xl bg-sky-500/15 px-3 py-1.5 font-medium text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25 disabled:opacity-50"
                  @click="runCampaignNow(c)"
                >
                  <Loader2 v-if="busyCampaignId === c.id" class="h-3.5 w-3.5 animate-spin" />
                  <Send v-else class="h-3.5 w-3.5" />
                  <span>Chạy ngay</span>
                </button>
                <button
                  type="button"
                  class="flex items-center gap-1 rounded-xl border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                  @click="openLogsModal(c)"
                >
                  <History class="h-3.5 w-3.5" />
                  <span>Log</span>
                </button>
                <button
                  type="button"
                  class="rounded-xl border border-slate-700 p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                  @click="removeCampaign(c)"
                >
                  <Trash2 class="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Execution Logs Modal -->
    <div
      v-if="viewingLogsCampaign"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      @click.self="viewingLogsCampaign = null"
    >
      <div class="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div class="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h3 class="text-sm font-bold text-white">Lịch sử chạy: {{ viewingLogsCampaign.name }}</h3>
            <p class="text-xs text-slate-400">20 lần gửi gần nhất</p>
          </div>
          <button type="button" class="text-slate-400 hover:text-white" @click="viewingLogsCampaign = null">
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
          <div v-if="loadingLogs" class="py-10 text-center text-slate-400">
            <Loader2 class="mx-auto h-6 w-6 animate-spin text-sky-400" />
          </div>
          <div v-else-if="activeLogs.length === 0" class="py-10 text-center text-slate-500">
            Chưa có lịch sử chạy nào.
          </div>
          <div
            v-for="log in activeLogs"
            :key="log.id"
            class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5"
          >
            <div class="flex items-center justify-between">
              <span class="font-semibold text-white">{{ log.summary }}</span>
              <span class="text-[11px] text-slate-400">{{ formatDateTimeVN(log.startedAt) }}</span>
            </div>
            <div class="mt-2 space-y-1">
              <div
                v-for="(t, i) in log.targets"
                :key="i"
                class="flex items-center justify-between gap-2 text-[11px]"
              >
                <span class="flex items-center gap-1.5 text-slate-300">
                  <CheckCircle2 v-if="t.status === 'sent'" class="h-3.5 w-3.5 text-emerald-400" />
                  <XCircle v-else class="h-3.5 w-3.5 text-rose-400" />
                  <span>{{ t.chatTitle }}</span>
                </span>
                <span :class="t.status === 'sent' ? 'text-emerald-400' : 'text-rose-400'">
                  {{ t.status === 'sent' ? 'Đã gửi' : t.error }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

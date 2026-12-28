<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { List, Trash2, Users, X } from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import WeekBoard from '@/components/posting/WeekBoard.vue';
import CampaignPanel from '@/components/scheduler/CampaignPanel.vue';
import NativePanel from '@/components/scheduler/NativePanel.vue';
import ScheduleGroups from '@/components/scheduler/ScheduleGroups.vue';
import ScheduleList from '@/components/scheduler/ScheduleList.vue';
import { useAccountsStore } from '@/stores/accounts';
import { usePostRunsStore } from '@/stores/postRuns';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { DialogDoc, NativeScheduledItem } from '@/types';
import type { MoreItem } from '@/utils/moreMenu';
import { useNativeSchedule } from '@/utils/nativeSchedule';
import {
  campaignCards,
  doneMood,
  nativeCards,
  sayMoment,
  type CalendarCard,
} from '@/utils/postCalendar';

/** Lịch của Telegram: bài hẹn trên Telegram, lịch lặp, và những đợt đã đăng. */
const props = defineProps<{ now: number }>();
/** Nick đang xem, rỗng = mọi nick */
const account = defineModel<string>('account', { required: true });
const emit = defineEmits<{ add: [at: number, group?: DialogDoc]; run: [id: string] }>();

const accounts = useAccountsStore();
const schedules = useSchedulesStore();
const runs = usePostRunsStore();
const toast = useToastStore();
const native = useNativeSchedule();

const chat = ref<DialogDoc | null>(null);
const show = ref<'all' | 'once' | 'repeat' | 'paused'>('all');
const asList = ref(false);
const panel = ref<
  | { kind: 'card'; key: string; ids: Set<string> }
  | { kind: 'campaign'; id: string }
  | { kind: 'groups' }
  | null
>(null);
watch(account, () => {
  chat.value = null;
  panel.value = null;
});

const acc = computed(() => accounts.getAccountById(account.value) || null);
const itemId = (i: NativeScheduledItem): string => `${i.accountId}:${i.id}`;
const items = computed<NativeScheduledItem[]>(() =>
  accounts.orderedAccounts
    .filter((a) => !account.value || a.id === account.value)
    .flatMap((a) => accounts.nativeScheduledByAccount[a.id] || [])
    .filter((i) => !chat.value || i.chatId === chat.value.id)
);
const campaigns = computed(() =>
  schedules.campaigns.filter((c) =>
    c.targets.some(
      (t) =>
        (!account.value || t.accountId === account.value) &&
        (!chat.value || t.chatId === chat.value.id)
    )
  )
);
const natives = computed(() => nativeCards(items.value, props.now));
/** Đợt đã đăng thì bấm vào xem được từng nhóm, nên thay cho ô "lần gần nhất" của lịch */
const pastRuns = computed(() =>
  chat.value
    ? []
    : runs.runs.filter(
        (r) => r.kind !== 'plan' && (!account.value || r.accounts.includes(account.value))
      )
);
function between(from: number, to: number): CalendarCard[] {
  const known = new Set(pastRuns.value.map((r) => r.campaign).filter(Boolean));
  const past: CalendarCard[] = pastRuns.value
    .filter((r) => r.createdAt >= from && r.createdAt < to)
    .map((r) => ({
      key: `r:${r.id}`,
      at: r.createdAt,
      title: r.name,
      sub: `${r.count.total} nơi`,
      ...(r.state === 'running'
        ? { state: 'Đang đăng', mood: 'main' as const }
        : r.state === 'paused'
          ? { state: 'Đang tạm dừng', mood: 'wait' as const }
          : doneMood(r.count.failed, r.count.sent)),
      tone: 'done',
      runs: 0,
      ref: r.id,
    }));
  return [
    ...past,
    ...natives.value.filter((c) => c.at >= from && c.at < to),
    ...campaigns.value
      .flatMap((c) => campaignCards(c, from, to, props.now))
      .filter((c) => c.tone !== 'done' || !known.has(c.campaign!.id)),
  ].filter((c) => show.value === 'all' || c.tone === show.value);
}

const FILTERS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'once', label: 'Một lần' },
  { id: 'repeat', label: 'Lặp lại' },
  { id: 'paused', label: 'Tạm dừng' },
] as const;
const listCampaigns = computed(() =>
  campaigns.value.filter((c) =>
    show.value === 'all'
      ? true
      : show.value === 'paused'
        ? !c.enabled
        : c.enabled && (c.mode === 'once_multi') === (show.value === 'once')
  )
);
const listNative = computed(() =>
  show.value === 'all' || show.value === 'once' ? natives.value : []
);

const openItems = computed(() => {
  const p = panel.value;
  return p?.kind === 'card' ? items.value.filter((i) => p.ids.has(itemId(i))) : [];
});
const openCampaign = computed(() => {
  const p = panel.value;
  return p?.kind === 'campaign' ? schedules.campaigns.find((c) => c.id === p.id) || null : null;
});
const picked = ref('');
watch(panel, (p) => {
  if (!p) picked.value = '';
});
watch(
  () => openItems.value.length,
  (n) => {
    if (!n && panel.value?.kind === 'card') panel.value = null;
  }
);
function open(c: CalendarCard): void {
  if (c.ref) return emit('run', c.ref);
  picked.value = c.key;
  if (c.campaign) panel.value = { kind: 'campaign', id: c.campaign.id };
  else if (c.items) panel.value = { kind: 'card', key: c.key, ids: new Set(c.items.map(itemId)) };
}

const moving = ref('');
async function move(c: CalendarCard, at: number): Promise<void> {
  if (moving.value) return;
  moving.value = c.key;
  try {
    if (c.campaign) {
      await schedules.toggleCampaignEnabled(c.campaign.id, true, at);
      toast.success(`Đã chuyển sang ${sayMoment(at)}.`);
    } else if (c.items) await native.move(c.items, at - c.at);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    moving.value = '';
  }
}
async function pickChat(id: string, d: DialogDoc): Promise<void> {
  account.value = id;
  // Đổi nick thì bộ lọc nhóm cũ bị xoá, đợi xong mới gắn nhóm mới
  await nextTick();
  chat.value = d;
  panel.value = { kind: 'groups' };
  await native.sync(id, d.id, d.title);
}
const menu = computed<MoreItem[]>(() => [
  { label: 'Xem lịch của một nhóm', icon: Users, run: () => (panel.value = { kind: 'groups' }) },
  {
    label: chat.value
      ? `Xoá ${items.value.length} bài hẹn của nhóm này`
      : `Xoá ${items.value.length} bài hẹn của ${acc.value?.nick || 'nick đang chọn'}`,
    icon: Trash2,
    disabled: !acc.value || !items.value.length || native.removing.value,
    title: acc.value ? '' : 'Chọn một nick trước',
    run: () => void native.remove(items.value),
  },
]);
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col">
    <WeekBoard
      :between="between"
      :now="now"
      :picked="picked"
      :moving="moving"
      :as-list="asList"
      @open="open"
      @add="emit('add', $event, chat || undefined)"
      @move="move"
    >
      <template #filters>
        <button v-if="chat" type="button" class="chip is-on min-w-0" @click="chat = null">
          <span class="max-w-44 truncate">{{ chat.title }}</span>
          <X class="h-3.5 w-3.5 shrink-0" aria-label="Bỏ lọc nhóm" />
        </button>
        <button
          v-for="f in FILTERS"
          :key="f.id"
          type="button"
          class="chip"
          :class="show === f.id ? 'is-on' : ''"
          :aria-pressed="show === f.id"
          @click="show = f.id"
        >
          {{ f.label }}
        </button>
        <button
          type="button"
          class="chip"
          :class="asList ? 'is-on' : ''"
          :aria-pressed="asList"
          title="Xem mọi lịch thành danh sách, có cả lịch đã xong"
          @click="asList = !asList"
        >
          <List class="h-3.5 w-3.5" /> Danh sách
        </button>
        <MoreMenu :items="menu" label="Việc khác của lịch" />
      </template>
      <template #list>
        <ScheduleList
          :cards="listNative"
          :campaigns="listCampaigns"
          :picked="panel?.kind === 'campaign' ? panel.id : picked"
          @card="open"
          @campaign="panel = { kind: 'campaign', id: $event }"
        />
      </template>
    </WeekBoard>

    <NativePanel
      v-if="openItems.length"
      :items="openItems"
      :now="now"
      :native="native"
      @close="panel = null"
    />
    <CampaignPanel v-else-if="openCampaign" :campaign="openCampaign" @close="panel = null" />
    <ScheduleGroups
      v-else-if="panel?.kind === 'groups'"
      :account="acc?.id || ''"
      :chat="chat?.id || ''"
      :loading="native.loading.value"
      @close="panel = null"
      @pick="pickChat"
      @clear="chat = null"
    />
  </div>
</template>

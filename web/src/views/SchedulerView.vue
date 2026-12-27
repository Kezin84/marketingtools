<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ChevronLeft, ChevronRight, Layers, List, Plus, Users, X } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import PageTabs from '@/components/layout/PageTabs.vue';
import PageRail from '@/components/page/PageRail.vue';
import PageWide from '@/components/page/PageWide.vue';
import CampaignPanel from '@/components/scheduler/CampaignPanel.vue';
import NativePanel from '@/components/scheduler/NativePanel.vue';
import ScheduleCard from '@/components/scheduler/ScheduleCard.vue';
import ScheduleGroups from '@/components/scheduler/ScheduleGroups.vue';
import ScheduleList from '@/components/scheduler/ScheduleList.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useSchedulesStore } from '@/stores/schedules';
import type { DialogDoc, NativeScheduledItem } from '@/types';
import { useNativeSchedule } from '@/utils/nativeSchedule';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';
import {
  campaignCards,
  dateOf,
  DAY_MS,
  dayName,
  dayStart,
  nativeCards,
  shortWeekday,
  type CalendarCard,
} from '@/utils/postCalendar';

const router = useRouter();
const accounts = useAccountsStore();
const schedules = useSchedulesStore();
const native = useNativeSchedule();

const account = ref('all');
const chat = ref<{ id: string; title: string } | null>(null);
const show = ref<'all' | 'once' | 'repeat' | 'paused'>('all');
const asList = ref(false);
const week = ref(0);
/** Điện thoại chỉ hiện một ngày */
const day = ref(0);
const panel = ref<
  | { kind: 'card'; key: string; ids: Set<string> }
  | { kind: 'campaign'; id: string }
  | { kind: 'groups' }
  | null
>(null);

const now = ref(Date.now());
let timer = 0;
onMounted(() => (timer = window.setInterval(() => (now.value = Date.now()), 30_000)));
onBeforeUnmount(() => clearInterval(timer));

watch(
  () => accounts.orderedAccounts.map((a) => a.id).join(),
  () => accounts.orderedAccounts.forEach((a) => accounts.watchNativeScheduled(a.id)),
  { immediate: true }
);
watch(account, () => {
  chat.value = null;
  panel.value = null;
});

const acc = computed(() =>
  account.value === 'all' ? null : accounts.getAccountById(account.value) || null
);
const itemId = (i: NativeScheduledItem): string => `${i.accountId}:${i.id}`;
const items = computed<NativeScheduledItem[]>(() =>
  accounts.orderedAccounts
    .filter((a) => account.value === 'all' || a.id === account.value)
    .flatMap((a) => accounts.nativeScheduledByAccount[a.id] || [])
    .filter((i) => !chat.value || i.chatId === chat.value.id)
);
const campaigns = computed(() =>
  schedules.campaigns.filter((c) =>
    c.targets.some(
      (t) =>
        (account.value === 'all' || t.accountId === account.value) &&
        (!chat.value || t.chatId === chat.value.id)
    )
  )
);
const natives = computed(() => nativeCards(items.value, now.value));
const wanted = (c: CalendarCard): boolean => show.value === 'all' || c.tone === show.value;

function between(from: number, to: number): CalendarCard[] {
  return [
    ...natives.value.filter((c) => c.at >= from && c.at < to),
    ...campaigns.value.flatMap((c) => campaignCards(c, from, to, now.value)),
  ].sort((a, b) => a.at - b.at);
}
const today = computed(() => dayStart(0, now.value));
const days = computed(() => {
  const list = Array.from({ length: 7 }, (_, i) => dayStart(week.value * 7 + i, now.value));
  const all = between(list[0]!, dayStart(1, list[6]!)).filter(wanted);
  return list.map((at) => ({
    at,
    name: dayName(at),
    cards: all.filter((c) => dayStart(0, c.at) === at),
  }));
});
const range = computed(() => `${dateOf(days.value[0]!.at)} tới ${dateOf(days.value[6]!.at)}`);
const soon = computed(() =>
  between(now.value - 60_000, today.value + 7 * DAY_MS).reduce((n, c) => n + c.runs, 0)
);

const waitingOf = (id: string): number =>
  (accounts.nativeScheduledByAccount[id] || []).filter((i) => i.scheduleDate * 1000 > now.value)
    .length +
  schedules.campaigns.filter(
    (c) => c.enabled && c.nextRunAt && (id === 'all' || c.targets.some((t) => t.accountId === id))
  ).length;
const sayWaiting = (n: number): string => (n ? `${n} bài chờ` : 'Chưa có');
const rows = computed<PickRow[]>(() =>
  accounts.orderedAccounts.map((a) => {
    const state = telegramNickState(a);
    return {
      ...state,
      sub: state.off ? state.sub : sayWaiting(waitingOf(a.id)),
      id: a.id,
      name: a.nick,
      count: 0,
      acc: a,
    };
  })
);
const total = computed(
  () =>
    waitingOf('all') +
    accounts.orderedAccounts.reduce(
      (n, a) =>
        n +
        (accounts.nativeScheduledByAccount[a.id] || []).filter(
          (i) => i.scheduleDate * 1000 > now.value
        ).length,
      0
    )
);

const FILTERS = [
  { id: 'all', label: 'Tất cả', dot: '' },
  { id: 'once', label: 'Một lần', dot: 'bg-(--chat-tick)' },
  { id: 'repeat', label: 'Lặp lại', dot: 'bg-[#4dcd7e]' },
  { id: 'paused', label: 'Tạm dừng', dot: 'bg-[#93a3b4]' },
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
const picked = computed(() =>
  panel.value?.kind === 'card'
    ? panel.value.key
    : panel.value?.kind === 'campaign'
      ? panel.value.id
      : ''
);
watch(
  () => openItems.value.length,
  (n) => {
    if (!n && panel.value?.kind === 'card') panel.value = null;
  }
);
function open(c: CalendarCard): void {
  if (c.campaign) panel.value = { kind: 'campaign', id: c.campaign.id };
  else if (c.items) panel.value = { kind: 'card', key: c.key, ids: new Set(c.items.map(itemId)) };
}
const isOpen = (c: CalendarCard): boolean => picked.value === (c.campaign?.id || c.key);

async function pickChat(id: string, d: DialogDoc): Promise<void> {
  account.value = id;
  // Đổi nick thì bộ lọc nhóm cũ bị xoá, đợi xong mới gắn nhóm mới
  await nextTick();
  chat.value = { id: d.id, title: d.title };
  panel.value = { kind: 'groups' };
  await native.sync(id, d.id, d.title);
}
function move(step: number): void {
  week.value += step;
  day.value = 0;
}
function compose(): void {
  const query: Record<string, string> = { mode: 'native_schedule' };
  if (acc.value) {
    query.accountId = acc.value.id;
    if (chat.value) {
      query.chatId = chat.value.id;
      query.chatTitle = chat.value.title;
    }
  }
  void router.push({ path: '/composer', query });
}
const menu = computed<MoreItem[]>(() => [
  { label: 'Xem lịch của một nhóm', icon: Users, run: () => (panel.value = { kind: 'groups' }) },
  {
    label: chat.value
      ? `Xoá ${items.value.length} bài hẹn của nhóm này`
      : `Xoá ${items.value.length} bài hẹn của ${acc.value?.nick || 'nick đang chọn'}`,
    icon: X,
    disabled: !acc.value || !items.value.length || native.removing.value,
    title: acc.value ? '' : 'Chọn một nick trước',
    run: () => void native.remove(items.value),
  },
]);
</script>

<template>
  <PageWide
    title="Đăng bài"
    :sub="
      acc
        ? `${acc.nick} · ${soon} lượt đăng trong 7 ngày tới`
        : `${soon} lượt đăng trong 7 ngày tới`
    "
  >
    <template #rail>
      <PageRail
        v-model="account"
        title="Nick Telegram"
        add-to="/accounts"
        :rows="rows"
        :top="{
          id: 'all',
          name: 'Tất cả nick',
          short: 'Nick',
          sub: sayWaiting(total),
          icon: Layers,
        }"
        sortable
      />
    </template>
    <template #lead>
      <TelegramAvatar
        v-if="acc"
        :account-id="acc.id"
        entity-id="me"
        :has-photo="acc.hasPhoto"
        :name="acc.nick"
        :fallback-color="acc.color"
        size="rail"
      />
      <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </template>
    <template #tabs><PageTabs embedded class="lg:w-60" /></template>
    <template #actions>
      <button type="button" class="pbtn is-main" @click="compose">
        <Plus class="h-4 w-4" /> Bài mới
      </button>
      <MoreMenu :items="menu" label="Việc khác của lịch" />
    </template>
    <template #filters>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <div v-if="!asList" class="flex items-center gap-1">
          <button
            type="button"
            class="icon-btn -ml-2"
            title="Tuần trước"
            aria-label="Tuần trước"
            @click="move(-1)"
          >
            <ChevronLeft class="h-5 w-5" />
          </button>
          <span class="font-bold text-white tabular-nums">{{ range }}</span>
          <button
            type="button"
            class="icon-btn"
            title="Tuần sau"
            aria-label="Tuần sau"
            @click="move(1)"
          >
            <ChevronRight class="h-5 w-5" />
          </button>
          <button v-if="week" type="button" class="chip" @click="move(-week)">Về hôm nay</button>
        </div>
        <button v-if="chat" type="button" class="chip is-on min-w-0" @click="chat = null">
          <span class="max-w-52 truncate">{{ chat.title }}</span>
          <X class="h-3.5 w-3.5 shrink-0" aria-label="Bỏ lọc nhóm" />
        </button>
        <div class="no-scrollbar flex gap-1.5 overflow-x-auto lg:ml-auto">
          <button
            v-for="f in FILTERS"
            :key="f.id"
            type="button"
            class="chip"
            :class="show === f.id ? 'is-on' : ''"
            :aria-pressed="show === f.id"
            @click="show = f.id"
          >
            <span v-if="f.dot" class="h-2.5 w-2.5 rounded-full" :class="f.dot" />{{ f.label }}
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
        </div>
      </div>
      <!-- Điện thoại: chọn ngày -->
      <div v-if="!asList" class="mt-3 grid grid-cols-7 gap-1 lg:hidden">
        <button
          v-for="(d, i) in days"
          :key="d.at"
          type="button"
          class="flex min-w-0 flex-col items-center rounded-xl py-1.5"
          :class="day === i ? 'bg-(--chat-own) text-white' : 'bg-[#17212b] text-[#b7c4d1]'"
          :aria-pressed="day === i"
          :aria-label="`${d.name}, ${d.cards.length} lượt`"
          @click="day = i"
        >
          <span class="text-[11px]">{{ shortWeekday(d.at) }}</span>
          <span class="text-[15px] font-bold tabular-nums">{{ new Date(d.at).getDate() }}</span>
          <span
            class="mt-0.5 h-1.5 w-1.5 rounded-full"
            :class="d.cards.length ? 'bg-(--chat-tick)' : 'bg-transparent'"
          />
        </button>
      </div>
    </template>

    <ScheduleList
      v-if="asList"
      :cards="listNative"
      :campaigns="listCampaigns"
      :picked="picked"
      @card="open"
      @campaign="panel = { kind: 'campaign', id: $event }"
    />
    <div v-else class="min-h-0 flex-1 overflow-auto p-3 lg:p-5 lg:pt-4">
      <div class="lg:grid lg:min-h-full lg:grid-cols-[repeat(7,minmax(118px,1fr))] lg:gap-2">
        <section
          v-for="(d, i) in days"
          :key="d.at"
          class="flex-col gap-2 rounded-2xl bg-[#17212b] p-2"
          :class="day === i ? 'flex max-lg:min-h-52' : 'hidden lg:flex'"
          :aria-label="d.name"
        >
          <h2
            class="px-1.5 pt-1.5 pb-0.5 text-[13.5px] font-bold"
            :class="d.at === today ? 'text-(--chat-tick)' : 'text-white'"
          >
            {{ d.name }}
          </h2>
          <ScheduleCard
            v-for="c in d.cards"
            :key="c.key"
            :card="c"
            :on="isOpen(c)"
            @click="open(c)"
          />
          <p v-if="!d.cards.length" class="px-1.5 py-8 text-center text-[#93a3b4] lg:hidden">
            Ngày này chưa có bài nào.
          </p>
        </section>
      </div>
    </div>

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
  </PageWide>
</template>

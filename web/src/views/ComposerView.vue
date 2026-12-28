<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Layers } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ComposePost from '@/components/composer/ComposePost.vue';
import PostCalendar from '@/components/composer/PostCalendar.vue';
import TelegramRun from '@/components/composer/TelegramRun.vue';
import PageRail from '@/components/page/PageRail.vue';
import PostList from '@/components/posting/PostList.vue';
import PostPage from '@/components/posting/PostPage.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useComposerStore } from '@/stores/composer';
import { usePostRunsStore } from '@/stores/postRuns';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { DialogDoc } from '@/types';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';
import { nativeCards } from '@/utils/postCalendar';
import type { PostTab } from '@/utils/postView';
import { runView } from '@/utils/telegramPosts';
import { toLocalDateTimeInput } from '@/utils/time';

/** Đăng bài Telegram: soạn, lịch đã hẹn, theo dõi từng nơi. */
const route = useRoute();
const router = useRouter();
const accounts = useAccountsStore();
const schedules = useSchedulesStore();
const store = useComposerStore();
const runs = usePostRunsStore();
const toast = useToastStore();

const now = ref(Date.now());
let timer = 0;
onMounted(() => {
  runs.setViewing(true);
  timer = window.setInterval(() => (now.value = Date.now()), 5_000);
});
onBeforeUnmount(() => {
  runs.setViewing(false);
  window.clearInterval(timer);
});
watch(
  () => accounts.orderedAccounts.map((a) => a.id).join(),
  () => accounts.orderedAccounts.forEach((a) => accounts.watchNativeScheduled(a.id)),
  { immediate: true }
);

const tab = ref<PostTab>('new');
/** Lọc theo nick ở lịch và danh sách, rỗng = mọi nick */
const nick = ref('');
/** Nick đang mở bảng chọn nhóm */
const picking = ref('');
/** Đợt đang mở */
const opened = ref('');

// ---- Các đợt đăng ----
const isLive = (r: { state: string }): boolean => r.state !== 'done';
const mine = computed(() =>
  runs.runs.filter((r) => !nick.value || r.accounts.includes(nick.value))
);
const live = computed(() => mine.value.filter(isLive));
/** Bài hẹn đã đưa lên Telegram thì nằm ở lịch, chỉ giữ lại đợt có lỗi */
const done = computed(() =>
  mine.value.filter((r) => !isLive(r) && (r.kind !== 'plan' || r.count.failed > 0))
);
const current = computed(() => runs.runs.find((r) => r.id === opened.value));
watch(current, (r) => {
  if (r) tab.value = isLive(r) ? 'live' : 'done';
});
const shownTab = computed<PostTab>({
  get: () => tab.value,
  set: (id) => {
    tab.value = id;
    picking.value = '';
    const list = id === 'live' ? live.value : [];
    opened.value = list.length === 1 ? list[0].id : '';
  },
});
function openRun(id: string): void {
  opened.value = id;
  const r = runs.runs.find((x) => x.id === id);
  if (r) tab.value = isLive(r) ? 'live' : 'done';
}
function made(r: { runs: string[]; loops: number; here: boolean }): void {
  if (r.runs.length) {
    nick.value = '';
    if (r.runs.length === 1) openRun(r.runs[0]);
    else shownTab.value = 'live';
  } else if (r.loops) {
    nick.value = '';
    shownTab.value = 'plan';
    toast.success(r.loops > 1 ? `Đã bật ${r.loops} lịch lặp.` : 'Đã bật lịch lặp.');
  } else if (r.here) toast.success('Đã đăng xong.');
}

// ---- Lịch ----
const waiting = computed(() => {
  const by: Record<string, number> = {};
  let total = 0;
  for (const a of accounts.orderedAccounts) {
    const list = (accounts.nativeScheduledByAccount[a.id] || []).filter(
      (i) => i.scheduleDate * 1000 > now.value
    );
    by[a.id] = nativeCards(list, now.value).length;
  }
  total = nativeCards(
    Object.values(accounts.nativeScheduledByAccount)
      .flat()
      .filter((i) => i.scheduleDate * 1000 > now.value),
    now.value
  ).length;
  for (const c of schedules.campaigns) {
    if (!c.enabled || !c.nextRunAt) continue;
    total++;
    for (const id of new Set(c.targets.map((t) => t.accountId))) by[id] = (by[id] || 0) + 1;
  }
  return { by, total };
});
function addAt(at: number, group?: DialogDoc): void {
  store.draft.dispatchMode = 'native_schedule';
  store.draft.nativeSubMode = 'single';
  store.draft.nativeDateTime = toLocalDateTimeInput(new Date(at));
  if (group && nick.value) store.add([targetOf(nick.value, group)]);
  shownTab.value = 'new';
}
function targetOf(accountId: string, d: DialogDoc) {
  const topic = d.isForum ? d.topics[0] : null;
  return {
    accountId,
    chatId: d.id,
    chatTitle: d.title,
    topMsgId: topic?.id ?? null,
    topicTitle: topic?.title ?? null,
  };
}

// ---- Cột nick ----
const rows = computed<PickRow[]>(() =>
  accounts.orderedAccounts.map((a) => {
    const state = telegramNickState(a);
    const n = store.countOf(a.id);
    const wait = waiting.value.by[a.id] || 0;
    const sub =
      tab.value === 'new'
        ? n
          ? `Đăng ${n} nhóm${store.own && store.hasOwn(a.id) ? ', bài riêng' : ''}`
          : 'Chưa chọn nhóm'
        : tab.value === 'plan'
          ? wait
            ? `${wait} bài chờ`
            : 'Chưa hẹn bài'
          : state.sub;
    return { ...state, sub: state.off ? state.sub : sub, id: a.id, name: a.nick, count: 0, acc: a };
  })
);
const topSub = computed(() => {
  if (tab.value === 'new')
    return store.targets.length
      ? `${store.targets.length} nhóm, ${store.nicks.length} nick`
      : 'Chưa chọn nhóm';
  if (tab.value === 'plan')
    return waiting.value.total ? `${waiting.value.total} bài chờ` : 'Chưa hẹn bài';
  return `${accounts.orderedAccounts.length} nick`;
});
const railPick = computed({
  get: () => {
    if (tab.value !== 'new') return nick.value;
    return accounts.getAccountById(picking.value) ? picking.value : store.editingNick;
  },
  set: (id: string) => {
    if (tab.value !== 'new') {
      nick.value = id;
      if (opened.value && !mine.value.some((r) => r.id === opened.value)) opened.value = '';
      return;
    }
    if (id && store.own) store.editing = id;
    picking.value = id && (!store.own || picking.value || !store.countOf(id)) ? id : '';
  },
});
const lead = computed(() => accounts.getAccountById(railPick.value) || null);
const sub = computed(() => {
  if (tab.value === 'new') return topSub.value;
  return lead.value ? lead.value.nick : `Tất cả nick, ${topSub.value}`;
});

// ---- Mở từ chỗ khác ----
const q = (key: string): string => {
  const v = route.query[key];
  return typeof v === 'string' ? v.trim() : '';
};
/** Nhóm mở từ khung chat, chờ tải danh sách nhóm xong thì điền chủ đề đầu tiên */
const wanted = ref<{ account: string; chat: string } | null>(null);
watch(
  () => route.query,
  () => {
    if (route.path !== '/composer' || !Object.keys(route.query).length) return;
    const run = q('run');
    const to = q('tab');
    const account = q('accountId');
    const chat = q('chatId');
    const mode = q('mode');
    if (run) {
      opened.value = run;
      tab.value = current.value && isLive(current.value) ? 'live' : 'done';
    } else if (to === 'plan' || to === 'live' || to === 'done') {
      shownTab.value = to;
      nick.value = account;
    } else {
      shownTab.value = 'new';
      if (mode === 'native_schedule' || mode === 'recurring_campaign' || mode === 'now')
        store.draft.dispatchMode = mode;
      if (account) accounts.watchDialogs(account);
      if (account && chat) {
        const d = accounts.dialogsByAccount[account]?.find((x) => x.id === chat);
        store.targets = [
          d
            ? targetOf(account, d)
            : {
                accountId: account,
                chatId: chat,
                chatTitle: q('chatTitle') || chat,
                topMsgId: null,
                topicTitle: null,
              },
        ];
        if (!d) wanted.value = { account, chat };
      } else if (account) picking.value = account;
    }
    // Đã điền xong thì bỏ khỏi đường dẫn, để tải lại trang không điền đè lần nữa
    void router.replace({ path: '/composer' });
  },
  { immediate: true }
);
watch(
  () => wanted.value && accounts.dialogsByAccount[wanted.value.account],
  (list) => {
    const want = wanted.value;
    const d = list?.find((x) => x.id === want?.chat);
    if (!want || !d) return;
    wanted.value = null;
    store.targets = store.targets.map((t) =>
      t.accountId === want.account && t.chatId === want.chat && !t.topMsgId
        ? targetOf(want.account, d)
        : t
    );
  }
);
</script>

<template>
  <PostPage v-model="shownTab" :sub="sub" :plans="waiting.total" :live="live.length">
    <template #rail>
      <PageRail
        v-model="railPick"
        title="Nick Telegram"
        add-to="/accounts"
        :rows="rows"
        :top="{ id: '', name: 'Tất cả nick', short: 'Nick', sub: topSub, icon: Layers }"
        sortable
      />
    </template>
    <template #lead>
      <TelegramAvatar
        v-if="lead"
        :account-id="lead.id"
        entity-id="me"
        :has-photo="lead.hasPhoto"
        :name="lead.nick"
        :fallback-color="lead.color"
        size="rail"
      />
      <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </template>
    <template #compose><ComposePost v-model:picking="picking" :now="now" @made="made" /></template>
    <template #plan>
      <PostCalendar v-model:account="nick" :now="now" @add="addAt" @run="openRun" />
    </template>
    <template #live>
      <TelegramRun
        v-if="current"
        :run="current"
        :now="now"
        @back="opened = ''"
        @copied="shownTab = 'new'"
      />
      <PostList
        v-else
        :runs="live.map((r) => runView(r, store.nickName))"
        :now="now"
        empty="Không có bài nào đang đăng."
        @open="openRun"
        @fresh="shownTab = 'new'"
      />
    </template>
    <template #done>
      <TelegramRun
        v-if="current"
        :run="current"
        :now="now"
        @back="opened = ''"
        @copied="shownTab = 'new'"
      />
      <PostList
        v-else
        :runs="done.map((r) => runView(r, store.nickName))"
        :now="now"
        :empty="
          runs.loadState === 'outdated'
            ? 'Cập nhật bản mới cho điện thoại để xem các bài đã đăng.'
            : 'Chưa có bài nào.'
        "
        @open="openRun"
        @fresh="shownTab = 'new'"
      />
    </template>
  </PostPage>
</template>

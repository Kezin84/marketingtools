<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Layers } from 'lucide-vue-next';
import NickPicture from '@/components/nick/NickPicture.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageRail from '@/components/page/PageRail.vue';
import PostList from '@/components/posting/PostList.vue';
import PostPage from '@/components/posting/PostPage.vue';
import ZaloCalendar from '@/components/zalo/posts/ZaloCalendar.vue';
import ZaloCompose from '@/components/zalo/posts/ZaloCompose.vue';
import ZaloRun from '@/components/zalo/posts/ZaloRun.vue';
import ZaloNickGate from '@/components/zalo/ZaloNickGate.vue';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { PostTab } from '@/utils/postView';
import { toLocalDateTimeInput } from '@/utils/time';
import type { ZaloPost, ZaloPostDetail } from '@/utils/zaloApi';
import { useZaloNickRows } from '@/utils/zaloNickRows';
import { toAttachment } from '@/utils/zaloPostText';
import { isLive, isPlanned, zaloView } from '@/utils/zaloPostView';

/** Đăng bài Zalo: soạn, lịch đã hẹn, theo dõi từng nhóm. */
const store = useZaloPostsStore();
const chat = useZaloChatStore();
const toast = useToastStore();
const route = useRoute();
const { rows, nick: first } = useZaloNickRows('telehub_zalo_post_nick');

const now = ref(Date.now());
let clock = 0;
onMounted(() => {
  store.setViewing(true);
  clock = window.setInterval(() => (now.value = Date.now()), 5_000);
});
onBeforeUnmount(() => {
  store.setViewing(false);
  window.clearInterval(clock);
});

const tab = ref<PostTab>('new');
/** Lọc theo nick ở lịch và danh sách, rỗng = mọi nick */
const nick = ref('');
/** Nick đang mở bảng chọn nhóm */
const picking = ref('');
const opened = ref('');
const mine = computed(() =>
  store.posts.filter((p) => !nick.value || p.accounts.includes(nick.value))
);
const live = computed(() => mine.value.filter(isLive));
const done = computed(() => mine.value.filter((p) => p.state === 'done'));
const plans = computed(() => mine.value.filter(isPlanned));
const current = computed(() => store.posts.find((p) => p.id === opened.value && !isPlanned(p)));
watch(current, (p, was) => {
  if (p) tab.value = isLive(p) ? 'live' : 'done';
  // Lịch lặp đăng xong một lượt thì về lại lịch, chờ lượt sau
  else if (was && store.posts.some((x) => x.id === was.id)) {
    opened.value = '';
    tab.value = 'plan';
  }
});
const shownTab = computed<PostTab>({
  get: () => tab.value,
  set: (id) => {
    tab.value = id;
    picking.value = '';
    opened.value = id === 'live' && live.value.length === 1 ? live.value[0].id : '';
  },
});
function openRun(id: string): void {
  opened.value = id;
  const p = store.posts.find((x) => x.id === id);
  if (p) tab.value = isLive(p) ? 'live' : 'done';
}
function made(p: ZaloPost): void {
  nick.value = '';
  if (isPlanned(p)) {
    shownTab.value = 'plan';
    toast.success(p.repeat.kind === 'none' ? 'Đã hẹn giờ.' : 'Đã bật lịch lặp.');
  } else openRun(p.id);
}
// Vào từ thông báo hoặc bảng chia sẻ tin: có bài đang đăng thì mở luôn, không thì xem lịch
const wantsRun = ref(['list', 'live'].includes(String(route.query.tab)));
watch(
  () => store.loadState,
  (s) => {
    if (s !== 'ready' || !wantsRun.value) return;
    wantsRun.value = false;
    shownTab.value = live.value.length ? 'live' : plans.value.length ? 'plan' : 'done';
  },
  { immediate: true }
);
if (route.query.tab === 'plan') tab.value = 'plan';

function addAt(at: number): void {
  if (store.draft.post) store.clearDraft(true);
  if (at) {
    store.draft.scheduleOn = true;
    store.draft.scheduleAt = toLocalDateTimeInput(new Date(at));
    store.draft.repeat = 'none';
  }
  shownTab.value = 'new';
}
function edit(p: ZaloPostDetail, copy: boolean): void {
  const daily = p.repeat.kind === 'days' && p.repeat.days.length === 7;
  store.draft = {
    post: copy ? '' : p.id,
    html: p.html,
    files: p.files.map(toAttachment),
    targets: p.targets.map(({ account, chat: id, name }) => ({ account, chat: id, name })),
    minSec: p.minSec,
    maxSec: p.maxSec,
    scheduleOn: !copy,
    scheduleAt: copy ? '' : toLocalDateTimeInput(new Date(p.startAt)),
    repeat: copy || p.repeat.kind === 'none' ? 'none' : daily ? 'daily' : p.repeat.kind,
    days: p.repeat.kind === 'days' && !daily ? p.repeat.days : [],
    hours: p.repeat.kind === 'hours' ? p.repeat.hours : 3,
  };
  shownTab.value = 'new';
}

// ---- Cột nick ----
const targets = computed(() => store.draft.targets);
const railRows = computed(() =>
  rows.value.map((r) => {
    if (r.off) return r;
    const n = targets.value.filter((t) => t.account === r.id).length;
    const wait = store.posts.filter((p) => isPlanned(p) && p.accounts.includes(r.id)).length;
    const sub =
      tab.value === 'new'
        ? n
          ? `Đăng ${n} nhóm`
          : 'Chưa chọn nhóm'
        : tab.value === 'plan'
          ? wait
            ? `${wait} bài chờ`
            : 'Chưa hẹn bài'
          : r.sub;
    return { ...r, sub };
  })
);
const topSub = computed(() => {
  if (tab.value === 'new') {
    const nicks = new Set(targets.value.map((t) => t.account)).size;
    return nicks ? `${targets.value.length} nhóm, ${nicks} nick` : 'Chưa chọn nhóm';
  }
  if (tab.value === 'plan') {
    const n = store.posts.filter(isPlanned).length;
    return n ? `${n} bài chờ` : 'Chưa hẹn bài';
  }
  return `${rows.value.length} nick`;
});
const railPick = computed({
  get: () =>
    tab.value !== 'new'
      ? nick.value
      : rows.value.some((r) => r.id === picking.value)
        ? picking.value
        : '',
  set: (id: string) => {
    if (tab.value === 'new') {
      picking.value = id;
      return;
    }
    nick.value = id;
    if (opened.value && !mine.value.some((p) => p.id === opened.value)) opened.value = '';
  },
});
const lead = computed(() => rows.value.find((r) => r.id === railPick.value));
const sub = computed(() =>
  tab.value === 'new' ? topSub.value : lead.value ? lead.value.name : `Tất cả nick, ${topSub.value}`
);
</script>

<template>
  <ZaloNickGate :ready="Boolean(first)">
    <PageGate
      v-if="store.loadState !== 'ready'"
      :loading="store.loadState === 'idle'"
      :title="
        store.loadState === 'outdated'
          ? 'Điện thoại chưa có phần đăng bài Zalo'
          : 'Chưa kết nối được điện thoại'
      "
      :text="
        store.loadState === 'outdated'
          ? 'Cài bản mới trên điện thoại rồi bấm Thử lại.'
          : store.loadError
      "
    >
      <button type="button" class="pbtn is-main" @click="store.load()">Thử lại</button>
    </PageGate>
    <PostPage v-else v-model="shownTab" :sub="sub" :plans="plans.length" :live="live.length">
      <template #rail>
        <PageRail
          v-model="railPick"
          title="Nick Zalo"
          add-to="/zalo"
          :rows="railRows"
          :top="{ id: '', name: 'Tất cả nick', short: 'Nick', sub: topSub, icon: Layers }"
        />
      </template>
      <template #lead>
        <NickPicture v-if="lead" :nick="lead" />
        <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
      </template>
      <template #compose>
        <ZaloCompose
          v-model:picking="picking"
          :now="now"
          :nicks="rows"
          :nick="first?.id || ''"
          @made="made"
        />
      </template>
      <template #plan>
        <ZaloCalendar :posts="mine" :now="now" @add="addAt" @run="openRun" @edit="edit" />
      </template>
      <template v-for="part in ['live', 'done'] as const" :key="part" #[part]>
        <ZaloRun
          v-if="current"
          :post="current"
          :now="now"
          :nicks="rows"
          @back="opened = ''"
          @copy="edit($event, true)"
        />
        <PostList
          v-else
          :runs="(part === 'live' ? live : done).map((p) => zaloView(p, chat.nickName))"
          :now="now"
          :empty="part === 'live' ? 'Không có bài nào đang đăng.' : 'Chưa có bài nào.'"
          @open="openRun"
          @fresh="shownTab = 'new'"
        />
      </template>
    </PostPage>
  </ZaloNickGate>
</template>

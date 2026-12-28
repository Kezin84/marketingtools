<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, Layers, RefreshCw, Share2 } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import GroupCompose from '@/components/facebook/groupposts/GroupCompose.vue';
import GroupRunView from '@/components/facebook/groupposts/GroupRunView.vue';
import FacebookCalendar from '@/components/facebook/posts/FacebookCalendar.vue';
import FacebookCompose from '@/components/facebook/posts/FacebookCompose.vue';
import FacebookDone from '@/components/facebook/posts/FacebookDone.vue';
import FacebookPostPanel from '@/components/facebook/posts/FacebookPostPanel.vue';
import FacebookRun from '@/components/facebook/posts/FacebookRun.vue';
import PageRail from '@/components/page/PageRail.vue';
import PostList from '@/components/posting/PostList.vue';
import PostPage from '@/components/posting/PostPage.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore, type PostKind } from '@/stores/facebookPosts';
import { useGroupPostsStore } from '@/stores/groupPosts';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import { useChatPlatform } from '@/utils/chatPlatform';
import { facebookPagePicture, type PersonalPost } from '@/utils/facebookApi';
import { nickPlan, runRows, runView } from '@/utils/facebookPostView';
import { groupView, isPlanned, type GroupRun } from '@/utils/groupRunApi';
import type { PickRow } from '@/utils/nickPicker';
import type { PostRow, PostTab } from '@/utils/postView';
import { toLocalDateTimeInput } from '@/utils/time';

/** Đăng bài Facebook: soạn, lịch đã hẹn, bài đã đăng của các Trang và nick cá nhân. */
const fb = useFacebookStore();
const store = useFacebookPostsStore();
const personal = useFacebookPersonalStore();
const personalPosts = usePersonalPostsStore();
const groupPosts = useGroupPostsStore();
const messenger = useMessengerStore();
const { nickAvatar } = useChatPlatform('messenger');
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

const now = ref(Date.now());
let clock = 0;
onMounted(() => {
  personalPosts.setViewing(true);
  groupPosts.setViewing(true);
  void personal.load(personal.loadState === 'ready');
  clock = window.setInterval(() => (now.value = Date.now()), 5_000);
});
onBeforeUnmount(() => {
  personalPosts.setViewing(false);
  groupPosts.setViewing(false);
  groupPosts.picking = '';
  window.clearInterval(clock);
});

const tab = ref<PostTab>('new');
/** Bài đang mở ở bảng bên phải: "page:ID" hoặc "nick:ID" */
const open = ref('');
const seeRun = ref(false);
/** Đợt đăng vào nhóm đang xem */
const seeGroup = ref('');
/** Đang soạn bài vào nhóm chứ không phải lên tường */
const grouping = computed(() => tab.value === 'new' && groupPosts.where === 'group');
const shownTab = computed<PostTab>({
  get: () => tab.value,
  set: (id) => {
    tab.value = id;
    open.value = '';
    seeGroup.value = '';
    seeRun.value = id === 'live' && runLive.value;
  },
});

// ---- Trang và nick ----
/** Trang chỉ đăng được khi đã kết nối và đủ quyền, thiếu gì thì ô chọn nơi đăng nói rõ */
const pagesReady = computed(() => {
  const s = fb.status;
  return Boolean(s?.connected && !s.needsReconnect && s.canPost && !fb.postsOutdated);
});
const mine = computed(() => {
  if (store.pageId) return [];
  return personalPosts.posts.filter((p) => !store.nickId || p.accountId === store.nickId);
});
const scheduled = computed(() => (store.nickId ? [] : store.visible('scheduled')));
/** Các đợt đăng vào nhóm của Trang hoặc nick đang chọn ở cột bên trái */
const groupRuns = computed(() =>
  groupPosts.runs.filter(
    (r) => (!store.pageId && !store.nickId) || r.actors.some((a) => a.key === store.scope)
  )
);
const planCount = computed(
  () =>
    scheduled.value.length +
    mine.value.filter((p) => p.state === 'scheduled').length +
    groupRuns.value.filter(isPlanned).length
);
const errorOf = (id: string): string =>
  store.lists.scheduled.errors[id] || store.lists.published.errors[id] || '';
const waitingOf = (id: string): number =>
  (store.lists.scheduled.items[id]?.length || 0) +
  personalPosts.posts.filter((p) => p.accountId === id && p.state === 'scheduled').length;
const picked = computed(
  () =>
    new Set([
      ...(pagesReady.value ? store.draft.pageIds.map((id) => `page:${id}`) : []),
      ...store.draft.nickIds.map((id) => `nick:${id}`),
    ])
);
const railRows = computed<PickRow[]>(() => {
  const sub = (id: string, normal: string): string => {
    if (grouping.value) {
      const n = groupPosts.pickedOf(id);
      return n ? `${n} nhóm` : 'Chọn nhóm';
    }
    if (tab.value === 'new') return picked.value.has(id) ? 'Sẽ đăng' : 'Không đăng';
    if (tab.value !== 'plan') return normal;
    const n = waitingOf(id.slice(5));
    return n ? `${n} bài chờ` : 'Chưa hẹn bài';
  };
  return [
    // Đăng vào nhóm nhờ nick quản lý, không cần quyền đăng bài của Trang
    ...(pagesReady.value || grouping.value ? fb.enabledPages : []).map((p) => {
      const off = !grouping.value && Boolean(errorOf(p.id));
      const id = `page:${p.id}`;
      return {
        id,
        name: p.name,
        section: 'Trang',
        live: !off,
        off,
        sub: off ? 'Đang lỗi' : sub(id, 'Trang'),
        count: 0,
        src: facebookPagePicture(p.id),
      };
    }),
    ...store.nicks.map((a) => {
      const off = a.status !== 'live';
      const id = `nick:${a.id}`;
      return {
        id,
        name: messenger.nickName(a.id),
        section: 'Nick cá nhân',
        live: !off,
        off,
        sub: off ? 'Cần kiểm tra lại' : sub(id, 'Nick cá nhân'),
        count: personalPosts.posts.filter((p) => p.accountId === a.id && p.state === 'due').length,
        src: nickAvatar(a.id),
      };
    }),
  ];
});
function toggle(id: string): void {
  const key = id.startsWith('page:') ? 'pageIds' : 'nickIds';
  const list = store.draft[key];
  const real = id.slice(5);
  store.draft[key] = list.includes(real) ? list.filter((x) => x !== real) : [...list, real];
}
function toggleAll(): void {
  const all = railRows.value.every((r) => picked.value.has(r.id));
  const ids = (kind: string): string[] =>
    all ? [] : railRows.value.filter((r) => r.id.startsWith(kind)).map((r) => r.id.slice(5));
  store.draft.pageIds = ids('page:');
  store.draft.nickIds = ids('nick:');
}
const railPick = computed({
  get: () => {
    if (grouping.value) return groupPosts.picking || 'all';
    return tab.value === 'new' ? 'all' : store.scope;
  },
  set: (id: string) => {
    if (grouping.value) {
      groupPosts.picking = id === 'all' ? '' : id;
      return;
    }
    if (tab.value === 'new') return id === 'all' ? toggleAll() : toggle(id);
    store.setScope(id);
    open.value = '';
    seeGroup.value = '';
    seeRun.value = false;
  },
});
const topSub = computed(() => {
  if (grouping.value) return `Đã chọn ${groupPosts.total} nhóm`;
  if (tab.value === 'new')
    return picked.value.size ? `Sẽ đăng ${picked.value.size} nơi` : 'Chọn hết';
  const pages = pagesReady.value ? fb.enabledPages.length : 0;
  return [pages && `${pages} Trang`, store.nicks.length && `${store.nicks.length} nick`]
    .filter(Boolean)
    .join(', ');
});
const lead = computed(() =>
  grouping.value ? undefined : railRows.value.find((r) => r.id === railPick.value)
);
const sub = computed(() => {
  if (grouping.value)
    return groupPosts.total ? `Đăng vào ${groupPosts.total} nhóm` : 'Chưa chọn nhóm';
  if (tab.value !== 'new') return lead.value?.name || `Tất cả, ${topSub.value}`;
  return picked.value.size ? `Đăng lên ${picked.value.size} nơi` : 'Chưa chọn nơi đăng';
});

// ---- Bài của Trang ----
const pageIds = computed(() =>
  pagesReady.value && !store.nickId
    ? fb.enabledPages.map((p) => p.id).filter((id) => !store.pageId || id === store.pageId)
    : []
);
const load = (kind: PostKind): void => void store.load(kind, false, pageIds.value);
watch(
  () => pageIds.value.join(),
  (ids) => ids && load('scheduled'),
  { immediate: true }
);
// Bài đã đăng chỉ cần khi xem lịch hoặc danh sách
watch(
  () => (tab.value === 'plan' || tab.value === 'done' ? pageIds.value.join() : ''),
  (ids) => ids && load('published')
);
const listErrors = computed(() =>
  fb.enabledPages
    .filter((p) => pageIds.value.includes(p.id) && errorOf(p.id))
    .map((p) => ({ id: p.id, name: p.name, error: errorOf(p.id) }))
);
function reload(): void {
  load('scheduled');
  load('published');
  void personalPosts.load();
  void groupPosts.load();
}

// ---- Lần đăng gần nhất ----
const rows = computed(() => {
  void now.value;
  return store.run ? runRows(store.run, personalPosts.posts) : [];
});
const view = computed(() => (store.run ? runView(store.run, rows.value) : null));
const runLive = computed(() => view.value?.state === 'running');
const inRun = computed(() =>
  runLive.value ? new Set(store.run!.rows.map((r) => r.jobId)) : new Set<string>()
);
/** Bài đang đăng hoặc chờ mình bấm đăng, không tính những bài đã nằm trong lần đăng vừa rồi */
const live = computed(() => [
  ...(view.value && runLive.value ? [view.value] : []),
  ...mine.value
    .filter((p) => (p.state === 'running' || p.state === 'due') && !inRun.value.has(p.id))
    .map((p) => nickPlan(p, messenger.nickName(p.accountId))),
  ...groupRuns.value.filter((r) => r.state !== 'done' && !isPlanned(r)).map(groupView),
]);

// ---- Đợt đăng vào nhóm ----
const groupRun = computed(() => groupPosts.runs.find((r) => r.id === seeGroup.value));
const groupTab = (r: GroupRun): PostTab =>
  r.state === 'done' ? 'done' : isPlanned(r) ? 'plan' : 'live';
function openGroup(id: string): void {
  const run = groupPosts.runs.find((r) => r.id === id);
  if (!run) {
    // Điện thoại đã nhận mà chưa đọc lại được danh sách
    shownTab.value = 'live';
    return;
  }
  open.value = '';
  seeRun.value = false;
  tab.value = groupTab(run);
  seeGroup.value = id;
  groupPosts.open(id);
}
// Lịch và danh sách mở chung bằng một mã
watch(open, (key) => key.startsWith('groups:') && openGroup(key.slice(7)));
// Đang xem mà đợt bắt đầu chạy hoặc vừa xong thì đi theo
watch(
  () => groupRun.value && groupTab(groupRun.value),
  (to) => to && (tab.value = to)
);
function copyGroup(): void {
  if (!groupPosts.detail) return;
  groupPosts.copy(groupPosts.detail);
  groupPosts.where = 'group';
  shownTab.value = 'new';
}

function openRun(): void {
  seeRun.value = true;
  seeGroup.value = '';
  open.value = '';
  tab.value = runLive.value ? 'live' : 'done';
}
function openLive(id: string): void {
  if (id === 'run') openRun();
  else open.value = id;
}
watch(runLive, (on, was) => {
  if (!was || on || !seeRun.value || !view.value) return;
  // Hẹn xong hết thì sang lịch, còn lại đứng yên cho xem kết quả
  if (store.run?.scheduleAt && !view.value.count.failed) {
    shownTab.value = 'plan';
    toast.success('Đã hẹn giờ.');
  } else tab.value = 'done';
});
// Chỉ có một nick và phải tự bấm đăng: mở luôn phần sang Facebook
watch(
  () =>
    rows.value.length === 1 && rows.value[0]!.go && seeRun.value ? store.run!.rows[0]!.jobId : '',
  (id) => id && (open.value = `nick:${id}`)
);
function openRow(r: PostRow): void {
  const row = store.run?.rows.find((x) => `${x.kind}:${x.id}` === r.id);
  if (!row) return;
  const key = `${row.kind}:${row.kind === 'page' ? row.postId : row.jobId}`;
  if (row.kind === 'nick' || store.find(row.postId)) open.value = key;
  else window.open(`https://www.facebook.com/${row.postId}`, '_blank', 'noopener');
}

function addAt(at: number): void {
  if (at) {
    store.draft.scheduleOn = true;
    store.draft.scheduleAt = toLocalDateTimeInput(new Date(at));
  }
  shownTab.value = 'new';
}
function copyRun(): void {
  if (!store.run) return;
  store.copyDraft(store.run.draft);
  shownTab.value = 'new';
}
function reuse(p: PersonalPost): void {
  store.reuse(p);
  shownTab.value = 'new';
}

// Bấm thông báo của đợt đăng vào nhóm thì mở đúng đợt đó
watch(
  () => route.query.groups,
  async (id) => {
    if (typeof id !== 'string') return;
    await groupPosts.load();
    if (route.query.groups !== id) return;
    store.setScope('all');
    if (groupPosts.runs.some((r) => r.id === id)) openGroup(id);
    else if (groupPosts.loadState === 'ready') toast.info('Đợt này không còn trong danh sách.');
    else toast.error('Chưa tải được đợt đăng từ điện thoại');
    void router.replace({ path: route.path });
  },
  { immediate: true }
);
// Bấm thông báo thì mở đúng bài
watch(
  () => route.query.nick,
  async (id) => {
    if (typeof id !== 'string') return;
    await personalPosts.load();
    if (route.query.nick !== id) return;
    const post = personalPosts.posts.find((p) => p.id === id);
    if (post) {
      store.setScope('all');
      shownTab.value =
        post.state === 'scheduled'
          ? 'plan'
          : ['due', 'running'].includes(post.state)
            ? 'live'
            : 'done';
      seeRun.value = false;
      open.value = `nick:${id}`;
    } else if (personalPosts.loadState === 'ready') {
      toast.info('Bài này không còn trong danh sách.');
    } else {
      toast.error(personalPosts.loadError || 'Chưa tải được bài đăng');
    }
    void router.replace({ path: route.path });
  },
  { immediate: true }
);
const menu = [
  { label: 'Tải lại bài đăng', icon: RefreshCw, run: reload },
  { label: 'Share bài cũ vào nhóm', icon: Share2, to: '/facebook/groups' },
];
</script>

<template>
  <FacebookGate need="post" :skip="store.nicks.length > 0">
    <PostPage v-model="shownTab" :sub="sub" :plans="planCount" :live="live.length" :menu="menu">
      <template #rail>
        <PageRail
          v-model="railPick"
          title="Trang và nick"
          add-to="/facebook/pages"
          count-title="Bài chờ bạn đăng"
          :rows="railRows"
          :top="{ id: 'all', name: 'Tất cả', short: 'Nơi đăng', sub: topSub, icon: Layers }"
        >
          <template #end="{ id }">
            <Check
              v-if="tab === 'new' && (grouping ? groupPosts.pickedOf(id) > 0 : picked.has(id))"
              class="mr-1 h-4 w-4 shrink-0 text-(--chat-tick)"
            />
          </template>
        </PageRail>
      </template>
      <template #lead>
        <AccountPicture v-if="lead" :src="lead.src" :name="lead.name" size="rail" />
        <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
      </template>
      <template #compose>
        <GroupCompose
          v-if="grouping"
          :places="railRows"
          :now="now"
          :pages-ready="pagesReady"
          @made="openGroup"
        />
        <FacebookCompose
          v-else
          :places="railRows"
          :picked="picked"
          :now="now"
          @toggle="toggle"
          @all="toggleAll"
          @made="openRun"
        />
      </template>
      <template v-for="part in ['plan', 'live', 'done'] as const" :key="part" #[part]>
        <div class="relative flex min-h-0 flex-1 flex-col">
          <div
            v-if="part !== 'live' && !groupRun && listErrors.length"
            class="shrink-0 space-y-2 px-4 pt-4"
          >
            <p
              v-for="e in listErrors"
              :key="e.id"
              class="rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] break-words text-[#ffd685]"
            >
              <b>{{ e.name }}:</b> {{ e.error }}
            </p>
          </div>
          <GroupRunView
            v-if="groupRun"
            :key="groupRun.id"
            :run="groupRun"
            @back="seeGroup = ''"
            @copy="copyGroup"
          />
          <FacebookCalendar
            v-else-if="part === 'plan'"
            v-model:open="open"
            :posts="mine"
            :groups="groupRuns"
            :now="now"
            @add="addAt"
          />
          <FacebookRun
            v-else-if="seeRun && store.run && view"
            :run="store.run"
            :view="view"
            :rows="rows"
            :now="now"
            @back="seeRun = false"
            @open="openRow"
            @copy="copyRun"
          />
          <PostList
            v-else-if="part === 'live'"
            :runs="live"
            :now="now"
            empty="Không có bài nào đang đăng."
            @open="openLive"
            @fresh="shownTab = 'new'"
          />
          <FacebookDone
            v-else
            v-model:open="open"
            :posts="mine"
            :groups="groupRuns.filter((r) => r.state === 'done')"
            :now="now"
            :run="view?.count.failed ? view : null"
            @run="openRun"
            @fresh="shownTab = 'new'"
          />
          <FacebookPostPanel v-model="open" :now="now" @reuse="reuse" />
        </div>
      </template>
    </PostPage>
  </FacebookGate>
</template>

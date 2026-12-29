<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, Layers, RefreshCw, TrendingUp } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import GroupRoamCompose from '@/components/facebook/roam/GroupRoamCompose.vue';
import GroupRoamRunView from '@/components/facebook/roam/GroupRoamRunView.vue';
import RoamCompose from '@/components/facebook/roam/RoamCompose.vue';
import RoamRunView from '@/components/facebook/roam/RoamRunView.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import PageRail from '@/components/page/PageRail.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import PostList from '@/components/posting/PostList.vue';
import { useCommentRunsStore } from '@/stores/commentRuns';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useGroupRoamsStore } from '@/stores/groupRoams';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { useChatPlatform } from '@/utils/chatPlatform';
import { commentRunView, isCommentPlanned, type CommentRun } from '@/utils/commentRunApi';
import { facebookPagePicture } from '@/utils/facebookApi';
import { groupRoamView } from '@/utils/groupRoamApi';
import type { PickRow } from '@/utils/nickPicker';

/** Bình luận dạo Facebook: hai luồng Dán link và Chọn nhóm, kèm theo dõi đợt đang chạy và nhật ký. */
const store = useCommentRunsStore();
const groupRoams = useGroupRoamsStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const accounts = useGroupShareDraftStore();
const messenger = useMessengerStore();
const { nickAvatar } = useChatPlatform('messenger');
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

const now = ref(Date.now());
let clock = 0;
onMounted(() => {
  store.setViewing(true);
  groupRoams.setViewing(true);
  void personal.load(personal.loadState === 'ready');
  clock = window.setInterval(() => (now.value = Date.now()), 5_000);
});
onBeforeUnmount(() => {
  store.setViewing(false);
  groupRoams.setViewing(false);
  groupRoams.picking = '';
  window.clearInterval(clock);
});

type RoamTab = 'links' | 'groups' | 'plan' | 'live' | 'done';
const tab = ref<RoamTab>('links');
const scope = ref('all');
const seeRun = ref('');
const seeRoam = ref('');

const shownTab = computed<string>({
  get: () => tab.value,
  set: (id) => {
    tab.value = id as RoamTab;
    seeRun.value = '';
    seeRoam.value = '';
    if (id !== 'groups') groupRoams.picking = '';
  },
});

// ---- Cột trái: Trang và nick ----
const selectedSet = computed(() => new Set(store.draft.actors));
const railRows = computed<PickRow[]>(() => {
  const readyOf = (key: string): boolean => {
    const acc = accounts.allAccs.find((a) => `${a.page ? 'page' : 'nick'}:${a.id}` === key);
    return Boolean(acc && accounts.readerOf(acc));
  };
  const subOf = (key: string, fallback: string): string => {
    if (tab.value === 'groups') {
      const n = groupRoams.pickedOf(key);
      return n ? `${n} nhóm` : 'Chọn nhóm';
    }
    if (tab.value === 'links') return selectedSet.value.has(key) ? 'Đang chọn' : fallback;
    const n =
      store.runs.filter((r) => r.state !== 'done' && r.actors.some((a) => a.key === key)).length +
      groupRoams.roams.filter((r) => r.actors.some((a) => a.key === key)).length;
    return n ? `${n} đang chạy` : fallback;
  };
  return [
    ...fb.enabledPages.map((p) => {
      const id = `page:${p.id}`;
      const ready = readyOf(id);
      return {
        id,
        name: p.name,
        section: 'Trang',
        live: ready,
        off: !ready,
        sub: ready ? subOf(id, 'Trang') : 'Cần nick quản lý',
        count: 0,
        src: facebookPagePicture(p.id),
      };
    }),
    ...personal.accounts.map((a) => {
      const id = `nick:${a.id}`;
      const off = !a.hasCookie || a.status !== 'live';
      const used = store.today[a.id] || 0;
      return {
        id,
        name: messenger.nickName(a.id),
        section: 'Nick cá nhân',
        live: !off,
        off,
        sub: !a.hasCookie
          ? 'Chưa có cookie'
          : off
            ? 'Cần kiểm tra lại'
            : subOf(id, used ? `Đã dùng ${used} lượt hôm nay` : 'Nick cá nhân'),
        count: 0,
        src: nickAvatar(a.id),
      };
    }),
  ];
});

function toggleAllActors(): void {
  const ready = railRows.value.filter((r) => r.live).map((r) => r.id);
  const all = ready.length > 0 && ready.every((id) => selectedSet.value.has(id));
  store.draft.actors = all ? [] : ready;
}

const railPick = computed({
  get: () => {
    if (tab.value === 'groups') return groupRoams.picking || 'all';
    return tab.value === 'links' ? 'all' : scope.value;
  },
  set: (id: string) => {
    if (tab.value === 'groups') {
      if (id === 'all') {
        groupRoams.picking = '';
        return;
      }
      const row = railRows.value.find((r) => r.id === id);
      if (row && !row.live) {
        toast.error(`${row.name}: ${row.sub}`);
        return;
      }
      groupRoams.picking = id;
      return;
    }
    if (tab.value === 'links') {
      if (id === 'all') return toggleAllActors();
      const row = railRows.value.find((r) => r.id === id);
      if (row && !row.live && !selectedSet.value.has(id)) {
        toast.error(`${row.name}: ${row.sub}`);
        return;
      }
      store.toggleActor(id);
      return;
    }
    scope.value = id;
    seeRun.value = '';
    seeRoam.value = '';
  },
});

const lead = computed(() =>
  tab.value === 'links' || tab.value === 'groups'
    ? undefined
    : railRows.value.find((r) => r.id === scope.value)
);
const topSub = computed(() => {
  if (tab.value === 'groups') return `Đã chọn ${groupRoams.totalGroups} nhóm`;
  if (tab.value === 'links') {
    return store.selectedActors.length
      ? `Đã chọn ${store.selectedActors.length} tài khoản`
      : 'Chọn hết';
  }
  const parts = [
    fb.enabledPages.length && `${fb.enabledPages.length} Trang`,
    personal.accounts.length && `${personal.accounts.length} nick`,
  ].filter(Boolean);
  return parts.join(', ');
});
const sub = computed(() => {
  if (tab.value === 'groups') {
    return groupRoams.totalGroups
      ? `Đang chọn ${groupRoams.totalGroups} nhóm`
      : 'Chọn nick và nhóm đã lưu để điện thoại tự dạo';
  }
  if (tab.value === 'links') {
    return store.okPosts.length
      ? `${store.okPosts.length} bài hợp lệ, ${store.selectedActors.length} tài khoản`
      : 'Dán link bài viết hoặc chọn nhóm để điện thoại tự tương tác';
  }
  return lead.value?.name || topSub.value || 'Các đợt bình luận dạo';
});

// ---- Danh sách đợt Dán link + lượt Chọn nhóm ----
const scopedRuns = computed(() =>
  store.runs.filter((r) => scope.value === 'all' || r.actors.some((a) => a.key === scope.value))
);
const scopedRoams = computed(() =>
  groupRoams.roams.filter(
    (r) => scope.value === 'all' || r.actors.some((a) => a.key === scope.value)
  )
);
const plannedRuns = computed(() => scopedRuns.value.filter(isCommentPlanned));
const liveRuns = computed(() =>
  scopedRuns.value.filter((r) => r.state !== 'done' && !isCommentPlanned(r))
);
const doneRuns = computed(() => scopedRuns.value.filter((r) => r.state === 'done'));

/** Tab Đang chạy gộp cả lượt dạo nhóm (đang bật hoặc tạm dừng) và các đợt Dán link đang chạy */
const liveItems = computed(() => [
  ...scopedRoams.value.map((r) => groupRoamView(r, now.value)),
  ...liveRuns.value.map((r) => commentRunView(r, now.value)),
]);

const tabs = computed(() => [
  { id: 'links', label: 'Dán link' },
  { id: 'groups', label: 'Chọn nhóm' },
  ...(plannedRuns.value.length || tab.value === 'plan'
    ? [{ id: 'plan', label: 'Đã hẹn', count: plannedRuns.value.length }]
    : []),
  ...(liveItems.value.length || tab.value === 'live'
    ? [{ id: 'live', label: 'Đang chạy', count: liveItems.value.length }]
    : []),
  { id: 'done', label: 'Đã chạy' },
]);

const openedRun = computed(() => store.runs.find((r) => r.id === seeRun.value));
const openedRoam = computed(() => groupRoams.roams.find((r) => r.id === seeRoam.value));
const tabOf = (r: CommentRun): RoamTab =>
  r.state === 'done' ? 'done' : isCommentPlanned(r) ? 'plan' : 'live';

function openRun(id: string): void {
  if (id.startsWith('roam:')) return openRoam(id.slice(5));
  seeRoam.value = '';
  const run = store.runs.find((r) => r.id === id);
  if (!run) {
    tab.value = 'live';
    return;
  }
  tab.value = tabOf(run);
  seeRun.value = id;
  store.open(id);
}

function openRoam(id: string): void {
  seeRun.value = '';
  tab.value = 'live';
  seeRoam.value = id;
  groupRoams.open(id);
}

watch(
  () => openedRun.value && tabOf(openedRun.value),
  (to) => to && (tab.value = to)
);

function copyRun(): void {
  if (!store.detail) return;
  store.copy(store.detail);
  seeRun.value = '';
  tab.value = 'links';
}

function editRoam(): void {
  if (!groupRoams.detail) return;
  groupRoams.startEdit(groupRoams.detail);
  seeRoam.value = '';
  tab.value = 'groups';
}

// Bấm thông báo đẩy mở đúng đợt Dán link hoặc lượt Chọn nhóm
watch(
  () => route.query.run,
  async (id) => {
    if (typeof id !== 'string' || !id) return;
    await store.load();
    if (route.query.run !== id) return;
    scope.value = 'all';
    if (store.runs.some((r) => r.id === id)) openRun(id);
    else if (store.loadState === 'ready') toast.info('Đợt này không còn trong danh sách.');
    else toast.error('Chưa tải được đợt bình luận từ điện thoại');
    void router.replace({ path: route.path });
  },
  { immediate: true }
);
watch(
  () => route.query.roam,
  async (id) => {
    if (typeof id !== 'string' || !id) return;
    await groupRoams.load();
    if (route.query.roam !== id) return;
    scope.value = 'all';
    if (groupRoams.roams.some((r) => r.id === id)) openRoam(id);
    else if (groupRoams.loadState === 'ready')
      toast.info('Lượt dạo này không còn trong danh sách.');
    else toast.error('Chưa tải được lượt dạo nhóm từ điện thoại');
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

function reloadAll(): void {
  void store.load();
  void groupRoams.load();
}

const menu = [
  { label: 'Tải lại danh sách', icon: RefreshCw, run: reloadAll },
  { label: 'Mở trang Up bài', icon: TrendingUp, to: '/facebook/bump' },
];
</script>

<template>
  <PageWide title="Bình luận dạo" :sub="sub">
    <template #rail>
      <PageRail
        v-model="railPick"
        title="Trang và nick"
        add-to="/facebook/personal"
        :rows="railRows"
        :top="{ id: 'all', name: 'Tất cả', short: 'Tài khoản', sub: topSub, icon: Layers }"
      >
        <template #end="{ id }">
          <Check
            v-if="
              (tab === 'links' && selectedSet.has(id)) ||
              (tab === 'groups' && groupRoams.pickedOf(id) > 0)
            "
            class="mr-1 h-4 w-4 shrink-0 text-(--chat-tick)"
          />
        </template>
      </PageRail>
    </template>
    <template #lead>
      <AccountPicture v-if="lead" :src="lead.src" :name="lead.name" size="rail" />
      <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </template>
    <template #tabs>
      <SegTabs v-model="shownTab" fit scroll label="Phần của Bình luận dạo" :tabs="tabs" />
    </template>
    <template #actions>
      <NewsBell class="max-lg:hidden" />
      <MoreMenu :items="menu" label="Tuỳ chọn" />
    </template>

    <RoamCompose v-if="tab === 'links'" :now="now" @made="openRun" />
    <GroupRoamCompose v-else-if="tab === 'groups'" @made="openRoam" />
    <GroupRoamRunView
      v-else-if="openedRoam"
      :key="openedRoam.id"
      :roam="openedRoam"
      @back="seeRoam = ''"
      @edit="editRoam"
    />
    <RoamRunView
      v-else-if="openedRun"
      :key="openedRun.id"
      :run="openedRun"
      @back="seeRun = ''"
      @copy="copyRun"
    />
    <PostList
      v-else-if="tab === 'plan'"
      :runs="plannedRuns.map((r) => commentRunView(r, now))"
      :now="now"
      unit="lượt"
      fresh-label="Dán link mới"
      empty="Chưa có đợt nào đang hẹn giờ."
      @open="openRun"
      @fresh="shownTab = 'links'"
    />
    <PostList
      v-else-if="tab === 'live'"
      :runs="liveItems"
      :now="now"
      unit="lượt"
      fresh-label="Tạo đợt mới"
      empty="Không có đợt hoặc lượt dạo nhóm nào đang chạy."
      @open="openRun"
      @fresh="shownTab = 'links'"
    />
    <PostList
      v-else
      :runs="doneRuns.map((r) => commentRunView(r, now))"
      :now="now"
      unit="lượt"
      fresh-label="Dán link mới"
      empty="Chưa có đợt bình luận nào đã chạy xong."
      @open="openRun"
      @fresh="shownTab = 'links'"
    />
  </PageWide>
</template>

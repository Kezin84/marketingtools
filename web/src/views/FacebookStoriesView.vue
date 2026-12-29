<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Clapperboard, GalleryVerticalEnd, Layers, Plus } from 'lucide-vue-next';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import StoryBatchScreen from '@/components/facebook/stories/StoryBatchScreen.vue';
import StoryCompose from '@/components/facebook/stories/StoryCompose.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import NicksPanel from '@/components/page/NicksPanel.vue';
import NickTick from '@/components/page/NickTick.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageRail from '@/components/page/PageRail.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookStoriesStore, type StoryBatch } from '@/stores/facebookStories';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { useChatPlatform } from '@/utils/chatPlatform';
import { timeAgo } from '@/utils/clock';
import { facebookPagePicture, type StoryJob } from '@/utils/facebookApi';
import type { PickRow } from '@/utils/nickPicker';
import { isVideoType } from '@/utils/storyMedia';
import { formatShortTime } from '@/utils/time';

const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const chat = useChatPlatform('messenger');
const store = useFacebookStoriesStore();
const auth = useAuthStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

/** Điện thoại: đang ở phần soạn hoặc xem một lượt */
const pane = ref(false);
/** Lượt đang xem, rỗng = đang soạn */
const batchId = ref('');
const batch = computed(() => store.batches.find((b) => b.id === batchId.value));
const panel = ref(false);
function fresh(): void {
  batchId.value = '';
  pane.value = true;
}
function openBatch(b: StoryBatch): void {
  batchId.value = b.id;
  pane.value = true;
  const due = b.jobs.filter((j) => j.state === 'due');
  if (b.jobs.length === 1 && due.length) store.openId = due[0].id;
}
function onCreated(jobs: StoryJob[]): void {
  batchId.value = jobs[0]?.batchId || '';
  const due = store.jobs.find((j) => j.batchId === batchId.value && j.state === 'due');
  if (due) store.openId = due.id;
}

// ── Trang và nick sẽ đăng ──
const pagesBlocked = computed(() => {
  if (!fb.status) return 'Đang chờ điện thoại trả lời.';
  if (!fb.status.connected || fb.status.needsReconnect) return 'Cần đăng nhập lại Facebook.';
  return fb.status.canPost ? '' : 'Chưa có quyền đăng bài lên Trang.';
});
const usable = computed(() => [
  ...(pagesBlocked.value ? [] : fb.apiEnabledPages.map((p) => `page:${p.id}`)),
  ...personal.accounts.map((a) => `nick:${a.id}`),
]);
// Trang vừa tắt hoặc nick vừa xoá thì bỏ khỏi phần đã chọn
watch(
  [() => personal.loadState === 'ready' && Boolean(fb.status), usable],
  ([ready]) => {
    if (!ready) return;
    const kept = store.draft.targets.filter((t) => usable.value.includes(t));
    if (kept.length < store.draft.targets.length) store.draft.targets = kept;
  },
  { immediate: true }
);
/** Bấm trước đăng trước */
function flip(id: string): void {
  if (id.startsWith('page:') && pagesBlocked.value) {
    toast.error(pagesBlocked.value);
    return;
  }
  const { targets } = store.draft;
  store.draft.targets = targets.includes(id) ? targets.filter((t) => t !== id) : [...targets, id];
  batchId.value = '';
}
const all = computed(
  () => usable.value.length > 0 && usable.value.every((t) => store.draft.targets.includes(t))
);
function flipAll(): void {
  store.draft.targets = all.value
    ? []
    : [...store.draft.targets, ...usable.value.filter((t) => !store.draft.targets.includes(t))];
  batchId.value = '';
}
function turn(id: string): string {
  const i = store.draft.targets.indexOf(id);
  if (i < 0) return '';
  const d = store.draft;
  const start = d.scheduleOn && d.scheduleAt ? new Date(d.scheduleAt).getTime() : 0;
  if (!start && (i === 0 || !d.gapMinutes)) return 'Đăng ngay khi bấm';
  return start
    ? `Đăng lúc ${formatShortTime(start + i * d.gapMinutes * 60_000)}`
    : `Đăng sau ${i * d.gapMinutes} phút`;
}
const rows = computed<PickRow[]>(() => [
  ...fb.apiEnabledPages.map((p) => ({
    id: `page:${p.id}`,
    name: p.name,
    count: 0,
    live: !pagesBlocked.value,
    off: Boolean(pagesBlocked.value),
    sub: pagesBlocked.value ? 'Chưa đăng được' : turn(`page:${p.id}`) || 'Tới giờ tự đăng',
    src: facebookPagePicture(p.id),
    section: 'Trang',
  })),
  ...personal.accounts.map((a) => ({
    id: `nick:${a.id}`,
    name: messenger.nickName(a.id),
    count: store.jobs.filter((j) => j.target === 'nick' && j.targetId === a.id && j.state === 'due')
      .length,
    live: a.status === 'live',
    off: a.status !== 'live',
    sub: turn(`nick:${a.id}`) || 'Tới giờ nhắc mình đăng',
    src: chat.nickAvatar(a.id),
    section: 'Nick cá nhân',
  })),
]);
const railPicked = computed({
  get: () => '',
  set: (id: string) => (id === 'all' ? flipAll() : flip(id)),
});
const top = computed(() => ({
  id: 'all',
  name: all.value ? 'Bỏ chọn hết' : 'Chọn hết',
  short: 'Tất cả',
  sub: store.draft.targets.length ? `${store.draft.targets.length} acc đang chọn` : 'Chưa chọn acc',
  icon: Layers,
}));
/** Acc hiện trong khung xem trước */
const target = computed(
  () =>
    store.draft.targets[0] ||
    (fb.apiEnabledPages[0]
      ? `page:${fb.apiEnabledPages[0].id}`
      : `nick:${personal.accounts[0]?.id || ''}`)
);
const targetName = computed(() => rows.value.find((r) => r.id === target.value)?.name || '');

// ── Danh sách ──
const draftSub = computed(() => {
  const d = store.draft;
  const n = d.targets.length;
  const what = d.files.length
    ? d.kind === 'reel'
      ? '1 video'
      : `${d.files.length} tin`
    : d.kind === 'reel'
      ? 'Chưa có video'
      : 'Chưa có ảnh, video';
  return `${what}, ${n ? `${n} acc` : 'chưa chọn acc'}`;
});
function kindName(b: StoryBatch): string {
  const j = b.jobs[0];
  if (j.kind === 'reel') return 'Reel';
  return j.files.length > 1 ? `Story, ${j.files.length} tin` : 'Story';
}
const isWaiting = (b: StoryBatch): boolean => b.jobs.some(store.isWaiting);
const sections = computed(() =>
  [
    { title: 'Đang chờ', list: store.batches.filter(isWaiting) },
    { title: 'Đã xong', list: store.batches.filter((b) => !isWaiting(b)) },
  ].filter((s) => s.list.length)
);
function state(b: StoryBatch): { text: string; tone: 'dim' | 'wait' | 'bad' } {
  const has = (s: StoryJob['state']) => b.jobs.filter((j) => j.state === s);
  const done = has('done').length;
  const one = b.jobs.length === 1 ? b.jobs[0].targetName : `${done}/${b.jobs.length} acc`;
  if (has('running').length) return { text: `Đang đăng, ${one}`, tone: 'dim' };
  if (has('due').length) return { text: `Chờ mình đăng, ${one}`, tone: 'wait' };
  const next = has('scheduled');
  if (next.length)
    return {
      text: `Hẹn ${formatShortTime(Math.min(...next.map((j) => j.at)))}, ${one}`,
      tone: 'wait',
    };
  if (has('failed').length)
    return { text: `Có ${has('failed').length} acc chưa đăng được`, tone: 'bad' };
  return { text: `Đã đăng ${one}`, tone: 'dim' };
}
const progress = (b: StoryBatch): number | null =>
  b.jobs.length > 1 && isWaiting(b)
    ? (b.jobs.filter((j) => j.state === 'done').length / b.jobs.length) * 100
    : null;
const lastAt = (b: StoryBatch): number => Math.max(...b.jobs.map((j) => j.doneAt || j.at));
const mediaUrl = (b: StoryBatch): string =>
  buildUploadedMediaUrl(b.jobs[0].files[0].filename, auth.idToken || '');

// Bấm thông báo thì mở đúng tin
watch(
  () => route.query.job,
  async (id) => {
    if (typeof id !== 'string') return;
    await store.load();
    if (route.query.job !== id) return;
    const job = store.jobs.find((j) => j.id === id);
    if (job) {
      batchId.value = job.batchId;
      pane.value = true;
      store.openId = id;
      await nextTick();
      document.getElementById(`story-${id}`)?.scrollIntoView({ block: 'start' });
    } else if (store.loadState === 'ready') {
      toast.info('Tin này không còn trong danh sách.');
    } else {
      toast.error(store.loadError || 'Chưa tải được danh sách');
    }
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => {
  store.setViewing(true);
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => store.setViewing(false));
</script>

<template>
  <FacebookGate need="post" :skip="personal.accounts.length > 0">
    <PageGate v-if="store.loadState === 'idle'" loading />
    <PageGate
      v-else-if="store.loadState !== 'ready'"
      :title="
        store.loadState === 'outdated'
          ? 'Điện thoại chưa có phần Story và Reel'
          : 'Chưa tải được danh sách'
      "
      :text="
        store.loadState === 'outdated'
          ? 'Cài gói cập nhật mới lên điện thoại rồi bấm Thử lại.'
          : store.loadError
      "
    >
      <button type="button" class="pbtn is-main" @click="store.load()">Thử lại</button>
    </PageGate>
    <PageColumns v-else :open="pane">
      <template #rail>
        <PageRail
          v-model="railPicked"
          title="Trang và nick"
          add-to="/facebook/pages"
          :rows="rows"
          :top="top"
          count-title="Tin chờ mình đăng"
          :menu="[{ label: 'Thêm nick cá nhân', icon: Plus, to: '/facebook/personal' }]"
        >
          <template #end="{ id }">
            <NickTick
              v-if="id !== 'all'"
              :on="store.draft.targets.includes(id)"
              :label="`Đăng bằng ${rows.find((r) => r.id === id)?.name}`"
              @flip="flip(id)"
            />
          </template>
        </PageRail>
      </template>

      <template #list>
        <ListPane
          rail
          title="Đăng Story, Reel"
          :sub="store.waitingCount ? `${store.waitingCount} acc đang chờ` : 'Không có gì đang chờ'"
        >
          <template #lead>
            <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
          </template>
          <ListRow
            :title="store.draft.kind === 'reel' ? 'Reel mới' : 'Story mới'"
            :sub="draftSub"
            :icon="store.draft.files.length ? undefined : Plus"
            :on="!batch"
            @click="fresh"
          >
            <template v-if="store.draft.files.length" #lead>
              <span
                class="flex h-11 w-11 items-center justify-center rounded-full bg-(--chat-main) text-white"
                ><component
                  :is="store.draft.kind === 'reel' ? Clapperboard : GalleryVerticalEnd"
                  class="h-5 w-5"
              /></span>
            </template>
          </ListRow>
          <template v-for="s in sections" :key="s.title">
            <p class="px-2.5 pt-3.5 pb-1 text-[13px] font-semibold text-[#93a3b4]">{{ s.title }}</p>
            <ListRow
              v-for="b in s.list"
              :key="b.id"
              :title="b.jobs[0].text || kindName(b)"
              :right="isWaiting(b) ? '' : timeAgo(lastAt(b))"
              :sub="state(b).text"
              :sub-tone="state(b).tone"
              :progress="progress(b)"
              :count="b.jobs.filter((j) => j.state === 'due').length"
              :on="batch?.id === b.id"
              @click="openBatch(b)"
            >
              <template #lead>
                <video
                  v-if="isVideoType(b.jobs[0].files[0].mimeType)"
                  :src="mediaUrl(b)"
                  muted
                  preload="metadata"
                  class="h-11 w-11 rounded-xl bg-black object-cover"
                />
                <img
                  v-else
                  :src="mediaUrl(b)"
                  alt=""
                  loading="lazy"
                  class="h-11 w-11 rounded-xl bg-black object-cover"
                />
              </template>
            </ListRow>
          </template>
          <p v-if="!sections.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
            Chưa đăng Story hay Reel nào.
          </p>
        </ListPane>
      </template>

      <StoryBatchScreen
        v-if="batch"
        :batch="batch"
        :title="kindName(batch)"
        @back="((pane = false), (batchId = ''))"
        @fresh="fresh"
      />
      <StoryCompose
        v-else
        :target="target"
        :name="targetName"
        @back="pane = false"
        @nicks="panel = true"
        @created="onCreated"
      />
      <NicksPanel
        v-if="panel"
        :rows="rows"
        :picked="store.draft.targets"
        title="Đăng bằng acc nào"
        ready="Chọn hết"
        @close="panel = false"
        @toggle="flip"
        @ready="!all && flipAll()"
        @none="store.draft.targets = []"
      />
    </PageColumns>
  </FacebookGate>
</template>

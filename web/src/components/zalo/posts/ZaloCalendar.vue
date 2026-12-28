<script setup lang="ts">
import { computed, ref } from 'vue';
import { List } from 'lucide-vue-next';
import WeekBoard from '@/components/posting/WeekBoard.vue';
import PostList from '@/components/posting/PostList.vue';
import ZaloPlanPanel from '@/components/zalo/posts/ZaloPlanPanel.vue';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import { sayMoment, type CalendarCard } from '@/utils/postCalendar';
import { zaloPostApi, type ZaloPost, type ZaloPostDetail } from '@/utils/zaloApi';
import { isPlanned, zaloCards, zaloView } from '@/utils/zaloPostView';

/** Lịch đăng bài Zalo */
const props = defineProps<{ posts: ZaloPost[]; now: number }>();
const emit = defineEmits<{
  add: [at: number];
  run: [id: string];
  edit: [post: ZaloPostDetail, copy: boolean];
}>();
const store = useZaloPostsStore();
const chat = useZaloChatStore();
const toast = useToastStore();

const FILTERS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'once', label: 'Một lần' },
  { id: 'repeat', label: 'Lặp lại' },
  { id: 'paused', label: 'Tạm dừng' },
] as const;
const show = ref<(typeof FILTERS)[number]['id']>('all');
const asList = ref(false);
const openId = ref('');
const picked = ref('');
const open = computed(() => store.posts.find((p) => p.id === openId.value && isPlanned(p)));

const wanted = (tone: string): boolean => show.value === 'all' || tone === show.value;
const between = (from: number, to: number): CalendarCard[] =>
  zaloCards(props.posts, from, to).filter((c) => wanted(c.tone));
const waiting = computed(() =>
  props.posts
    .filter(
      (p) =>
        isPlanned(p) &&
        wanted(p.state === 'paused' ? 'paused' : p.repeat.kind === 'none' ? 'once' : 'repeat')
    )
    .sort((a, b) => a.startAt - b.startAt)
    .map((p) => ({
      ...zaloView(p, chat.nickName),
      warn: p.reason,
      planned: p.state === 'paused' ? 'Đang tạm dừng' : `Sẽ đăng lúc ${sayMoment(p.startAt)}`,
    }))
);
function pick(c: CalendarCard): void {
  const p = store.posts.find((x) => x.id === c.ref);
  if (!p) return;
  if (!isPlanned(p)) return emit('run', p.id);
  picked.value = c.key;
  openId.value = p.id;
}
const moving = ref('');
async function move(c: CalendarCard, at: number): Promise<void> {
  if (moving.value || !c.ref) return;
  moving.value = c.key;
  try {
    const p = await zaloPostApi.one(c.ref);
    await store.save({
      post: p.id,
      kind: p.kind,
      html: p.html,
      files: p.files,
      targets: p.targets.map(({ account, chat: id, name }) => ({ account, chat: id, name })),
      minSec: p.minSec,
      maxSec: p.maxSec,
      startAt: at,
      repeat: p.repeat,
    });
    toast.success(`Đã chuyển sang ${sayMoment(at)}.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    moving.value = '';
  }
}
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col">
    <WeekBoard
      :between="between"
      :now="now"
      :picked="open ? picked : ''"
      :moving="moving"
      :as-list="asList"
      @open="pick"
      @add="emit('add', $event)"
      @move="move"
    >
      <template #filters>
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
          title="Xem mọi bài đang chờ thành danh sách"
          @click="asList = !asList"
        >
          <List class="h-3.5 w-3.5" /> Danh sách
        </button>
      </template>
      <template #list>
        <PostList
          :runs="waiting"
          :now="now"
          empty="Chưa hẹn bài nào."
          @open="openId = $event"
          @fresh="emit('add', 0)"
        />
      </template>
    </WeekBoard>
    <ZaloPlanPanel
      v-if="open"
      :key="open.id"
      :post="open"
      :now="now"
      @close="openId = ''"
      @edit="(p, copy) => emit('edit', p, copy)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { List } from 'lucide-vue-next';
import PostList from '@/components/posting/PostList.vue';
import WeekBoard from '@/components/posting/WeekBoard.vue';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import type { PersonalPost } from '@/utils/facebookApi';
import { nickCard, nickPlan, pageCard, pagePlan } from '@/utils/facebookPostView';
import { groupCard, groupView, isPlanned, type GroupRun } from '@/utils/groupRunApi';
import { sayMoment, type CalendarCard } from '@/utils/postCalendar';
import { pageTimeProblem } from '@/utils/postExtras';

/** Lịch đăng bài của các Trang và nick cá nhân */
const props = defineProps<{ posts: PersonalPost[]; groups: GroupRun[]; now: number }>();
/** Mã bài đang mở */
const open = defineModel<string>('open', { required: true });
const emit = defineEmits<{ add: [at: number] }>();
const store = useFacebookPostsStore();
const personalPosts = usePersonalPostsStore();
const messenger = useMessengerStore();
const toast = useToastStore();

const FILTERS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'page', label: 'Trang' },
  { id: 'nick', label: 'Nick cá nhân' },
  { id: 'group', label: 'Vào nhóm' },
] as const;
const show = ref<(typeof FILTERS)[number]['id']>('all');
const asList = ref(false);
const wants = (kind: 'page' | 'nick' | 'group'): boolean =>
  show.value === 'all' || show.value === kind;
const pages = computed(() => (wants('page') ? store.visible('scheduled') : []));
const nicks = computed(() => (wants('nick') ? props.posts : []));
const groups = computed(() => (wants('group') ? props.groups : []));

const cards = computed<CalendarCard[]>(() => [
  ...pages.value.map(pageCard),
  ...(wants('page') ? store.visible('published') : []).map(pageCard),
  ...nicks.value.map((p) => nickCard(p, messenger.nickName(p.accountId))),
  ...groups.value.map(groupCard),
]);
const between = (from: number, to: number): CalendarCard[] =>
  cards.value.filter((c) => c.at >= from && c.at < to);
const waiting = computed(() =>
  [
    ...pages.value.map(pagePlan),
    ...nicks.value
      .filter((p) => p.state === 'scheduled' || p.state === 'due')
      .map((p) => nickPlan(p, messenger.nickName(p.accountId))),
    ...groups.value.filter(isPlanned).map(groupView),
  ].sort((a, b) => a.at - b.at)
);

const moving = ref('');
async function move(c: CalendarCard, at: number): Promise<void> {
  if (moving.value || !c.ref) return;
  const id = c.ref.slice(5);
  const post = c.ref.startsWith('page:') ? store.find(id) : undefined;
  const problem = post && pageTimeProblem(at, props.now);
  if (problem) return toast.info(problem);
  moving.value = c.key;
  const ok = post
    ? await store.update(post, { scheduleAt: at })
    : await personalPosts.update(id, { at });
  moving.value = '';
  if (ok) toast.success(`Đã chuyển sang ${sayMoment(at)}.`);
}
</script>

<template>
  <WeekBoard
    :between="between"
    :now="now"
    :picked="open"
    :moving="moving"
    :as-list="asList"
    @open="open = $event.key"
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
        @open="open = $event"
        @fresh="emit('add', 0)"
      />
    </template>
  </WeekBoard>
</template>

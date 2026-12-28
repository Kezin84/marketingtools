<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import HandPost from '@/components/facebook/groupposts/HandPost.vue';
import PostBadge from '@/components/facebook/groupposts/PostBadge.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import PostRunScreen from '@/components/posting/PostRunScreen.vue';
import PostStage from '@/components/posting/PostStage.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useGroupPostsStore } from '@/stores/groupPosts';
import { groupRows, groupView, jobUrl, type GroupRun } from '@/utils/groupRunApi';
import { sayMoment } from '@/utils/postCalendar';
import { emptyExtras, toDraftFile } from '@/utils/postExtras';
import type { PostRow } from '@/utils/postView';

/** Một đợt đăng vào nhóm: tới đâu rồi, nhóm nào lỗi, lượt nào chờ mình bấm */
const props = defineProps<{ run: GroupRun }>();
const emit = defineEmits<{ back: []; copy: [] }>();
const store = useGroupPostsStore();
const confirm = useConfirmStore();

const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

const detail = computed(() => (store.detail?.id === props.run.id ? store.detail : null));
const view = computed(() => groupView(props.run));
const rows = computed(() => (detail.value ? groupRows(detail.value) : []));
const actorName = (key: string): string =>
  props.run.actors.find((a) => a.key === key)?.name || 'Nick đã gỡ';

/** Lượt đang tự bấm: đợt tự bấm thì là lượt kế tiếp */
const next = computed(() =>
  props.run.way === 'manual' && props.run.state === 'running' && props.run.begun
    ? detail.value?.jobs.find((j) => j.state === 'waiting')
    : undefined
);
const hand = ref('');
const handJob = computed(() => detail.value?.jobs.find((j) => j.id === hand.value));

const seen = ref(0);
const post = computed(() => detail.value?.posts[seen.value]);
const author = computed(
  () =>
    props.run.actors.find((a) =>
      detail.value?.jobs.some((j) => j.actor === a.key && j.post === seen.value)
    ) || props.run.actors[0]!
);

async function act(action: 'pause' | 'resume' | 'stop' | 'delete'): Promise<void> {
  if (action === 'stop' || (action === 'delete' && props.run.state !== 'done')) {
    const ok = await confirm.ask({
      title: action === 'stop' ? 'Dừng hẳn đợt này?' : 'Xoá đợt này?',
      message: `Còn ${props.run.count.waiting} lượt chưa đăng sẽ bị bỏ. Bài đã đăng trong nhóm vẫn còn nguyên.`,
      confirmText: action === 'stop' ? 'Dừng hẳn' : 'Xoá',
      variant: 'danger',
    });
    if (!ok) return;
  }
  if ((await store.control(props.run.id, action)) && action === 'delete') emit('back');
}
async function retry(row?: PostRow): Promise<void> {
  const again = detail.value?.jobs.filter((j) => (row ? j.id === row.id : j.state === 'failed'));
  // Bài mất liên lạc giữa chừng có thể đã lên rồi, đăng lại là thành hai bài
  if (again?.some((j) => j.unsure)) {
    const ok = await confirm.ask({
      title: 'Đăng lại?',
      message:
        'Lần trước mất liên lạc giữa chừng nên bài có thể đã lên rồi. Xem trong nhóm trước, nếu có rồi mà đăng lại thì có thể thành hai bài.',
      confirmText: 'Đã xem, đăng lại',
      variant: 'warning',
    });
    if (!ok) return;
  }
  await store.control(props.run.id, 'retry', row?.id);
}
function openRow(row: PostRow): void {
  if (row.go) {
    hand.value = row.id;
    return;
  }
  const job = detail.value?.jobs.find((j) => j.id === row.id);
  if (job) window.open(jobUrl(detail.value!, job), '_blank', 'noopener');
}
</script>

<template>
  <PostRunScreen
    :run="view"
    :rows="rows"
    :loading="!detail"
    :now="now"
    :busy="store.acting"
    :nick-name="actorName"
    @back="emit('back')"
    @act="act"
    @retry="retry"
    @open="openRow"
    @copy="emit('copy')"
  >
    <template v-if="next && detail" #top>
      <section aria-label="Lượt đang chờ bạn đăng" class="rounded-2xl bg-[#17212b] px-4 py-3.5">
        <HandPost :key="next.id" :run="detail" :job="next" :now="now" />
      </section>
    </template>
    <template #face="{ row }"><PostBadge :post="Number(row.chat)" big /></template>
    <template #nick="{ id }"><ActorFace :actor="id" :name="actorName(id)" size="rail" /></template>
    <template #preview>
      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          v-if="detail && detail.posts.length > 1"
          role="tablist"
          aria-label="Xem bài nào"
          class="flex shrink-0 flex-wrap gap-1.5 px-4 pb-3"
        >
          <button
            v-for="(_, i) in detail.posts"
            :key="i"
            type="button"
            role="tab"
            :aria-selected="seen === i"
            class="cursor-pointer rounded-lg p-0.5"
            :class="seen === i ? 'ring-2 ring-white' : 'opacity-70 hover:opacity-100'"
            @click="seen = i"
          >
            <PostBadge :post="i" />
          </button>
        </div>
        <PostStage :empty="!post">
          <PostPreview
            v-if="post"
            :key="seen"
            :name="author.name"
            :page-id="author.key.startsWith('page:') ? author.key.slice(5) : undefined"
            :account-id="author.key.slice(5)"
            :text="post.text"
            :files="post.files.map(toDraftFile)"
            :extras="emptyExtras()"
            :when="run.startAt > now ? sayMoment(run.startAt) : 'Vừa xong'"
          />
        </PostStage>
      </div>
    </template>
  </PostRunScreen>
  <SidePanel v-if="handJob && detail" title="Tự bấm đăng" :sub="run.name" @close="hand = ''">
    <HandPost :key="handJob.id" :run="detail" :job="handJob" :now="now" @done="hand = ''" />
  </SidePanel>
</template>

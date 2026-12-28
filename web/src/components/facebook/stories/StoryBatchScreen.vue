<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink, Loader2, Plus, RotateCcw, Trash2, X } from 'lucide-vue-next';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import FacebookShare from '@/components/facebook/FacebookShare.vue';
import StoryStage from '@/components/facebook/stories/StoryStage.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStoriesStore, type StoryBatch } from '@/stores/facebookStories';
import type { StoryJob } from '@/utils/facebookApi';
import { formatDateTimeVN } from '@/utils/time';

/** Một lượt đăng: xem lại nội dung, từng acc và trạng thái. */
const props = defineProps<{ batch: StoryBatch; title: string }>();
const emit = defineEmits<{ back: []; fresh: [] }>();
const store = useFacebookStoriesStore();
const confirm = useConfirmStore();

const STATE: Record<StoryJob['state'], { label: string; tone: string }> = {
  scheduled: { label: 'Đã hẹn', tone: 'text-[#ffc857]' },
  running: { label: 'Đang đăng', tone: 'text-(--chat-tick)' },
  due: { label: 'Chờ mình đăng', tone: 'text-[#ffc857]' },
  done: { label: 'Đã đăng', tone: 'text-[#7ee0a0]' },
  failed: { label: 'Chưa đăng được', tone: 'text-[#ffb4a8]' },
};
const first = computed(() => props.batch.jobs[0]);
const reel = computed(() => first.value.kind === 'reel');
const waiting = computed(() =>
  props.batch.jobs.filter((j) => j.state === 'scheduled' || j.state === 'due')
);
const failed = computed(() => props.batch.jobs.filter((j) => j.state === 'failed'));
const doneCount = computed(() => props.batch.jobs.filter((j) => j.state === 'done').length);
const running = computed(() => props.batch.jobs.some((j) => j.state === 'running'));
const sub = computed(() => {
  const gap = props.batch.jobs.length > 1 ? first.value.gapMs / 60_000 : 0;
  return `Đã đăng ${doneCount.value}/${props.batch.jobs.length} acc${gap ? `, cách nhau ${gap} phút` : ''}`;
});

async function cancel(list: StoryJob[]): Promise<void> {
  const ok = await confirm.ask({
    title:
      list.length > 1 ? `Huỷ ${list.length} acc chưa đăng?` : `Huỷ đăng ${list[0].targetName}?`,
    message: 'Các acc đã đăng rồi vẫn giữ nguyên trên Facebook.',
    confirmText: 'Huỷ đăng',
    variant: 'danger',
  });
  if (ok) await store.remove(list.map((j) => j.id));
}
async function removeAll(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá khỏi danh sách?',
    message: 'Story và Reel trên Facebook vẫn còn nguyên.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (!ok) return;
  await store.remove(props.batch.jobs.map((j) => j.id));
  emit('back');
}
async function retry(list: StoryJob[]): Promise<void> {
  const unsure = list.filter((j) => j.unsure);
  if (unsure.length) {
    const ok = await confirm.ask({
      title: 'Có thể đã lên rồi',
      message: `Mở Facebook xem ${unsure.map((j) => j.targetName).join(', ')} đã có chưa. Đăng lại có thể bị trùng.`,
      confirmText: 'Chưa có, đăng lại',
      variant: 'danger',
    });
    if (!ok) return;
  }
  await store.retry(list.map((j) => j.id));
}
</script>

<template>
  <PageHead back :title="title" :sub="sub" @back="emit('back')">
    <button type="button" class="chip" @click="emit('fresh')">
      <Plus class="h-3.5 w-3.5" /> Tin mới
    </button>
  </PageHead>
  <div class="tg-chat-bg min-h-0 flex-1 overflow-y-auto p-3 text-sm lg:p-5">
    <div class="mx-auto flex max-w-[900px] items-start justify-center gap-4 max-xl:flex-col">
      <StoryStage
        class="w-full max-w-[270px] shrink-0 max-xl:max-w-[200px]"
        :kind="first.kind"
        :files="first.files"
        :text="first.text"
        :target="`${first.target}:${first.targetId}`"
        :name="first.targetName"
        :when="formatDateTimeVN(first.doneAt || first.at)"
      />
      <section class="pcard w-full min-w-0 flex-1 !px-3 !py-1.5" aria-label="Từng acc">
        <ul class="divide-y divide-black/25">
          <li
            v-for="j in batch.jobs"
            :id="`story-${j.id}`"
            :key="j.id"
            class="scroll-mt-3 px-1 py-2.5"
          >
            <div class="flex items-center gap-3" style="--av: 40px">
              <FacebookScopeLead :scope="`${j.target}:${j.targetId}`" :name="j.targetName" />
              <div class="min-w-0 flex-1">
                <p class="truncate font-semibold text-white">{{ j.targetName }}</p>
                <p class="flex items-center gap-1.5 text-[13px]" :class="STATE[j.state].tone">
                  <Loader2 v-if="j.state === 'running'" class="h-3 w-3 shrink-0 animate-spin" />
                  <span class="truncate">{{
                    j.state === 'running'
                      ? j.step || 'Đang đăng'
                      : `${STATE[j.state].label}, ${formatDateTimeVN(j.doneAt || j.at)}`
                  }}</span>
                </p>
              </div>
              <a
                v-if="j.url"
                :href="j.url"
                target="_blank"
                rel="noopener noreferrer"
                class="icon-btn"
                :aria-label="`Xem ${j.targetName} trên Facebook`"
                title="Xem trên Facebook"
              >
                <ExternalLink class="h-4.5 w-4.5" />
              </a>
              <button
                v-if="j.state === 'due' && store.openId !== j.id"
                type="button"
                class="pbtn is-main"
                @click="store.openId = j.id"
              >
                Đăng
              </button>
              <button
                v-if="batch.jobs.length > 1 && (j.state === 'scheduled' || j.state === 'due')"
                type="button"
                class="icon-btn"
                :aria-label="`Huỷ ${j.targetName}`"
                title="Huỷ acc này"
                @click="cancel([j])"
              >
                <X class="h-4.5 w-4.5" />
              </button>
            </div>
            <p
              v-if="j.state === 'failed'"
              class="mt-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] break-words text-[#ffb4a8]"
            >
              {{ j.error
              }}<template v-if="j.unsure">
                Có thể đã lên rồi, xem trên Facebook trước khi đăng lại.</template
              >
            </p>
            <p v-else-if="j.warning" class="mt-1.5 text-[13px] text-[#ffd685]">{{ j.warning }}</p>
            <FacebookShare
              v-if="j.state === 'due' && store.openId === j.id"
              class="mt-3"
              :files="j.files"
              :text="j.text"
              :hint="`Bấm nút dưới, chọn Facebook rồi chọn ${reel ? 'Reels' : 'Tin'}. Nhớ kiểm tra app Facebook đang mở đúng nick.`"
              paste-hint="Sang Facebook thì nhấn giữ ô mô tả rồi Dán"
              :web-url="
                reel
                  ? 'https://www.facebook.com/reels/create'
                  : 'https://www.facebook.com/stories/create'
              "
              @done="store.markDone(j.id)"
            />
          </li>
        </ul>
      </section>
    </div>
  </div>
  <footer
    v-if="failed.length || waiting.length || !running"
    class="flex shrink-0 flex-wrap items-center gap-2 border-t border-black/30 bg-[#17212b] px-3 py-3 max-lg:[&>*]:flex-1 lg:px-4"
  >
    <button v-if="failed.length" type="button" class="pbtn is-main" @click="retry(failed)">
      <RotateCcw class="h-4 w-4" />
      {{ failed.length > 1 ? `Đăng lại ${failed.length} acc lỗi` : 'Đăng lại' }}
    </button>
    <button
      v-if="waiting.length"
      type="button"
      class="pbtn is-bad lg:ml-auto"
      @click="cancel(waiting)"
    >
      <Trash2 class="h-4 w-4" /> {{ waiting.length > 1 ? 'Huỷ cả lượt' : 'Huỷ' }}
    </button>
    <button v-else-if="!running" type="button" class="pbtn is-bad lg:ml-auto" @click="removeAll">
      <Trash2 class="h-4 w-4" /> Xoá khỏi danh sách
    </button>
  </footer>
</template>

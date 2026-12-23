<script setup lang="ts">
import { computed } from 'vue';
import { Clapperboard, ExternalLink, GalleryVerticalEnd, Loader2, RotateCcw, Trash2 } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookShare from '@/components/facebook/FacebookShare.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStoriesStore, type StoryBatch } from '@/stores/facebookStories';
import { facebookPagePicture, type StoryJob } from '@/utils/facebookApi';
import { isVideoType } from '@/utils/storyMedia';
import { formatDateTimeVN } from '@/utils/time';

/** Một lượt đăng: tệp chung ở trên, từng acc và trạng thái ở dưới. */
const props = defineProps<{ batch: StoryBatch }>();

const store = useFacebookStoriesStore();
const authStore = useAuthStore();
const confirm = useConfirmStore();

const STATE: Record<StoryJob['state'], { label: string; tone: string }> = {
  scheduled: { label: 'Đã hẹn', tone: 'bg-sky-500/15 text-sky-300' },
  running: { label: 'Đang đăng', tone: 'bg-sky-500/15 text-sky-300' },
  due: { label: 'Chờ mình đăng', tone: 'bg-amber-500/15 text-amber-300' },
  done: { label: 'Đã đăng', tone: 'bg-emerald-500/15 text-emerald-300' },
  failed: { label: 'Lỗi', tone: 'bg-rose-500/15 text-rose-300' },
};

const first = computed(() => props.batch.jobs[0]);
const reel = computed(() => first.value.kind === 'reel');
const waiting = computed(() => props.batch.jobs.filter((j) => j.state === 'scheduled' || j.state === 'due'));
const failed = computed(() => props.batch.jobs.filter((j) => j.state === 'failed'));
const doneCount = computed(() => props.batch.jobs.filter((j) => j.state === 'done').length);
const running = computed(() => props.batch.jobs.some((j) => j.state === 'running'));
const url = (filename: string) => buildUploadedMediaUrl(filename, authStore.idToken || '');

function line(j: StoryJob): string {
  if (j.state === 'running') return j.step || 'Đang đăng';
  return formatDateTimeVN(j.doneAt || j.at);
}
async function cancel(list: StoryJob[]): Promise<void> {
  const ok = await confirm.ask({
    title: list.length > 1 ? `Hủy ${list.length} acc chưa đăng?` : `Hủy đăng ${list[0].targetName}?`,
    message: 'Các acc đã đăng rồi vẫn giữ nguyên trên Facebook.',
    confirmText: 'Hủy đăng',
    variant: 'danger',
  });
  if (ok) await store.remove(list.map((j) => j.id));
}
async function removeAll(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xóa khỏi danh sách?',
    message: 'Story và reel trên Facebook vẫn còn nguyên.',
    confirmText: 'Xóa',
    variant: 'danger',
  });
  if (ok) await store.remove(props.batch.jobs.map((j) => j.id));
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
  <article class="rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
    <div class="flex items-center gap-3">
      <div class="relative h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-black">
        <video
          v-if="isVideoType(first.files[0].mimeType)"
          :src="url(first.files[0].filename)"
          muted
          preload="metadata"
          class="h-full w-full object-cover"
        />
        <img v-else :src="url(first.files[0].filename)" alt="" class="h-full w-full object-cover" />
      </div>
      <div class="min-w-0 flex-1">
        <p class="flex items-center gap-1.5 text-xs font-bold text-white">
          <Clapperboard v-if="reel" class="h-3.5 w-3.5 text-pink-300" />
          <GalleryVerticalEnd v-else class="h-3.5 w-3.5 text-sky-300" />
          {{ reel ? 'Reel' : first.files.length > 1 ? `Story, ${first.files.length} tin` : 'Story' }}
        </p>
        <p v-if="first.text" class="line-clamp-2 text-xs break-words text-slate-300">{{ first.text }}</p>
        <p class="text-[11px] text-slate-400">
          Đã đăng {{ doneCount }}/{{ batch.jobs.length }} acc
          <template v-if="batch.jobs.length > 1 && first.gapMs"> · cách nhau {{ first.gapMs / 60_000 }} phút</template>
        </p>
      </div>
    </div>

    <ul class="mt-2.5 divide-y divide-slate-800/80 border-t border-slate-800/80">
      <li v-for="j in batch.jobs" :id="`story-${j.id}`" :key="j.id" class="scroll-mt-3 py-2">
        <div class="flex items-center gap-2.5">
          <FacebookAvatar v-if="j.target === 'page'" :src="facebookPagePicture(j.targetId)" :name="j.targetName" size="sm" />
          <MessengerNickAvatar v-else :id="j.targetId" size="sm" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-semibold text-white">{{ j.targetName }}</p>
            <p class="flex items-center gap-1 text-[11px] text-slate-400">
              <Loader2 v-if="j.state === 'running'" class="h-3 w-3 animate-spin" />{{ line(j) }}
            </p>
          </div>
          <a
            v-if="j.url"
            :href="j.url"
            target="_blank"
            rel="noopener noreferrer"
            class="rounded-lg p-2 text-blue-300 hover:bg-slate-800"
            :aria-label="`Xem ${j.targetName} trên Facebook`"
            title="Xem trên Facebook"
          >
            <ExternalLink class="h-4 w-4" />
          </a>
          <button
            v-if="j.state === 'due' && store.openId !== j.id"
            type="button"
            class="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            @click="store.openId = j.id"
          >
            Đăng
          </button>
          <span v-else class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold" :class="STATE[j.state].tone">
            {{ STATE[j.state].label }}
          </span>
          <button
            v-if="batch.jobs.length > 1 && (j.state === 'scheduled' || j.state === 'due')"
            type="button"
            class="shrink-0 rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
            :aria-label="`Hủy ${j.targetName}`"
            title="Hủy acc này"
            @click="cancel([j])"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </div>
        <p v-if="j.state === 'failed'" class="mt-1.5 rounded-xl bg-rose-500/10 px-3 py-2 text-xs break-words text-rose-200">
          {{ j.error }}<template v-if="j.unsure"> Có thể đã lên rồi, xem trên Facebook trước khi đăng lại.</template>
        </p>
        <p v-else-if="j.warning" class="mt-1.5 text-[11px] text-amber-200">{{ j.warning }}</p>
        <FacebookShare
          v-if="j.state === 'due' && store.openId === j.id"
          :files="j.files"
          :text="j.text"
          :hint="
            reel
              ? 'Bấm nút dưới, chọn Facebook rồi chọn Reels. Nhớ kiểm tra app Facebook đang mở đúng nick.'
              : 'Bấm nút dưới, chọn Facebook rồi chọn Tin. Nhớ kiểm tra app Facebook đang mở đúng nick.'
          "
          paste-hint="Sang Facebook thì nhấn giữ ô mô tả rồi Dán"
          :web-url="reel ? 'https://www.facebook.com/reels/create' : 'https://www.facebook.com/stories/create'"
          @done="store.markDone(j.id)"
        />
      </li>
    </ul>

    <div class="flex flex-wrap gap-1.5 text-xs font-semibold">
      <button
        v-if="failed.length"
        type="button"
        class="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-white hover:bg-slate-700"
        @click="retry(failed)"
      >
        <RotateCcw class="h-3.5 w-3.5" />
        {{ failed.length > 1 ? `Đăng lại ${failed.length} acc lỗi` : 'Đăng lại' }}
      </button>
      <button
        v-if="waiting.length"
        type="button"
        class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
        @click="cancel(waiting)"
      >
        <Trash2 class="h-3.5 w-3.5" /> {{ waiting.length > 1 ? 'Hủy cả lượt' : 'Hủy' }}
      </button>
      <button
        v-else-if="!running"
        type="button"
        class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
        @click="removeAll"
      >
        <Trash2 class="h-3.5 w-3.5" /> Xóa khỏi danh sách
      </button>
    </div>
  </article>
</template>

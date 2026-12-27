<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, Pause, PencilLine, Play, Send, Trash2 } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import PageHead from '@/components/page/PageHead.vue';
import StoryPhone from '@/components/stories/StoryPhone.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useStoriesStore } from '@/stores/stories';
import { useToastStore } from '@/stores/toast';
import type { StoryScheduleDoc } from '@/types';
import { sayMoment } from '@/utils/postCalendar';
import { sayStorySchedule } from '@/utils/storyScript';

/** Một lịch đăng Story đã hẹn */
const props = defineProps<{ schedule: StoryScheduleDoc; token: string }>();
const emit = defineEmits<{ back: []; edit: []; ran: [batchId: string] }>();
const accounts = useAccountsStore();
const stories = useStoriesStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const busy = ref('');
const at = ref(0);

const items = computed(() => {
  const s = props.schedule;
  if (s.contentMode === 'per_account' && s.perAccountContent)
    return Object.entries(s.perAccountContent).flatMap(([id, o]) =>
      (o.scriptItems?.length
        ? o.scriptItems
        : o.media
          ? [{ media: o.media, captionHtml: o.captionHtml || '' }]
          : []
      ).map((x) => ({ nick: id, media: x.media, caption: x.captionHtml || '' }))
    );
  if (s.contentMode === 'pool')
    return (s.mediaPool?.length ? s.mediaPool : [s.media]).map((media) => ({
      nick: '',
      media,
      caption: s.captionHtml,
    }));
  if (s.scriptItems?.length)
    return s.scriptItems.map((x) => ({ nick: '', media: x.media, caption: x.captionHtml }));
  return [{ nick: '', media: s.media, caption: s.captionHtml }];
});
const shown = computed(() => items.value[Math.min(at.value, items.value.length - 1)]);
const plain = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
const nicks = computed(() => props.schedule.accountIds.map((id) => accounts.getAccountById(id)));
const face = computed(
  () => (shown.value?.nick && accounts.getAccountById(shown.value.nick)) || nicks.value[0]
);
const facts = computed(() => {
  const s = props.schedule;
  return [
    ['Lịch', sayStorySchedule(s)],
    ['Lần tới', !s.enabled ? 'Đang tạm dừng' : s.nextRunAt ? sayMoment(s.nextRunAt) : 'Đã xong'],
    ['Nghỉ giữa hai nick', `${s.delayMinSec} tới ${s.delayMaxSec} giây`],
    [
      'Ai xem được',
      { all: 'Mọi người', contacts: 'Người trong danh bạ', close_friends: 'Bạn thân' }[
        s.privacyMode
      ] || 'Mọi người',
    ],
    ['Hiện trong', `${s.periodHours || 24} giờ`],
    ...(s.lastRunSummary ? [['Lần gần nhất', s.lastRunSummary]] : []),
  ] as string[][];
});
async function run(id: string, work: () => Promise<unknown>): Promise<void> {
  busy.value = id;
  try {
    await work();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}
const runNow = (): Promise<void> =>
  run('now', async () => {
    const batch = await stories.runScheduleNow(props.schedule.id);
    toast.success('Đang đăng Story của lịch này.');
    emit('ran', batch.id);
  });
const flip = (): Promise<void> =>
  run('flip', () => stories.saveSchedule({ ...props.schedule, enabled: !props.schedule.enabled }));
async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá lịch này?',
    message: `${props.schedule.name} sẽ không đăng nữa.`,
    detail: 'Story đã đăng trước đó vẫn còn.',
    confirmText: 'Xoá lịch',
    variant: 'danger',
  });
  if (!ok) return;
  await run('del', async () => {
    await stories.deleteSchedule(props.schedule.id);
    emit('back');
  });
}
</script>

<template>
  <PageHead :title="schedule.name" :sub="sayStorySchedule(schedule)" back @back="emit('back')">
    <button type="button" class="pbtn max-lg:!px-3" @click="emit('edit')">
      <PencilLine class="h-4 w-4" /> Sửa
    </button>
    <button
      type="button"
      class="icon-btn"
      title="Xoá lịch"
      aria-label="Xoá lịch"
      :disabled="busy === 'del'"
      @click="remove"
    >
      <Trash2 class="h-4.5 w-4.5" />
    </button>
  </PageHead>
  <div class="min-h-0 flex-1 overflow-y-auto p-4 text-sm lg:p-5">
    <div class="mx-auto flex max-w-3xl gap-6 max-lg:flex-col lg:items-start">
      <div class="shrink-0 space-y-3">
        <div class="h-[min(480px,60dvh)]">
          <StoryPhone
            :name="face?.nick || ''"
            :caption="shown ? plain(shown.caption) : ''"
            :total="items.length"
            :at="at"
          >
            <video
              v-if="shown?.media?.kind === 'video' && token"
              :key="shown.media.filename"
              :src="buildUploadedMediaUrl(shown.media.filename, token)"
              class="h-full w-full object-contain"
              muted
              controls
              playsinline
            />
            <img
              v-else-if="shown?.media && token"
              :src="buildUploadedMediaUrl(shown.media.filename, token)"
              class="h-full w-full object-contain"
              alt="Ảnh của Story"
            />
            <template v-if="face" #avatar>
              <TelegramAvatar
                :account-id="face.id"
                entity-id="me"
                :has-photo="face.hasPhoto"
                :name="face.nick"
                :fallback-color="face.color"
                size="rail"
              />
            </template>
          </StoryPhone>
        </div>
        <div
          v-if="items.length > 1"
          class="flex max-w-64 flex-wrap justify-center gap-1.5 max-lg:mx-auto"
        >
          <button
            v-for="(_, i) in items"
            :key="i"
            type="button"
            class="chip"
            :class="at === i ? 'is-on' : ''"
            @click="at = i"
          >
            {{ i + 1 }}
          </button>
        </div>
      </div>
      <div class="min-w-0 flex-1 space-y-4">
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-2xl bg-[#17212b] p-4">
          <template v-for="[k, v] in facts" :key="k">
            <dt class="text-[#93a3b4]">{{ k }}</dt>
            <dd class="min-w-0 break-words text-slate-100">{{ v }}</dd>
          </template>
        </dl>
        <section class="rounded-2xl bg-[#17212b] p-4">
          <h3 class="font-semibold text-white">{{ schedule.accountIds.length }} nick</h3>
          <div class="mt-2.5 flex flex-wrap gap-1.5">
            <span v-for="(n, i) in nicks" :key="i" class="chip !cursor-default">{{
              n?.nick || 'Nick đã xoá'
            }}</span>
          </div>
        </section>
      </div>
    </div>
  </div>
  <footer class="flex shrink-0 justify-end gap-2 border-t border-black/30 bg-[#17212b] px-4 py-3">
    <button type="button" class="pbtn max-lg:flex-1" :disabled="busy === 'flip'" @click="flip">
      <Pause v-if="schedule.enabled" class="h-4 w-4" />
      <Play v-else class="h-4 w-4" />
      {{ schedule.enabled ? 'Tạm dừng' : 'Bật lại' }}
    </button>
    <button
      type="button"
      class="pbtn is-main max-lg:flex-1"
      :disabled="busy === 'now'"
      @click="runNow"
    >
      <Loader2 v-if="busy === 'now'" class="h-4 w-4 animate-spin" />
      <Send v-else class="h-4 w-4" />
      Đăng ngay
    </button>
  </footer>
</template>

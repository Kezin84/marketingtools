<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Clapperboard, GalleryVerticalEnd, ImagePlus, Loader2, Send } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import PostMediaStrip from '@/components/facebook/PostMediaStrip.vue';
import StoryTargets from '@/components/facebook/StoryTargets.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookStoriesStore } from '@/stores/facebookStories';
import { useToastStore } from '@/stores/toast';
import type { StoryJob } from '@/utils/facebookApi';
import { insertAtCursor } from '@/utils/insertText';
import { MAX_STORY_FILES, storyFileProblem } from '@/utils/storyMedia';
import { formatShortTime, toLocalDateTimeInput } from '@/utils/time';

const emit = defineEmits<{ created: [jobs: StoryJob[]] }>();

const GAPS = [0, 2, 5, 10, 15, 30, 60, 120];
const gapLabel = (m: number) => (m === 0 ? 'Không giãn' : m < 60 ? `${m} phút` : `${m / 60} giờ`);
const MAX_AHEAD_MS = 60 * 24 * 60 * 60_000;

const store = useFacebookStoriesStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const toast = useToastStore();
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);

const draft = computed(() => store.draft);
const reel = computed(() => draft.value.kind === 'reel');

const now = ref(Date.now());
const clock = window.setInterval(() => (now.value = Date.now()), 20_000);
onBeforeUnmount(() => window.clearInterval(clock));

const pagesBlocked = computed(() => {
  if (!fb.status) return 'Đang chờ worker trả lời.';
  if (!fb.status.connected || fb.status.needsReconnect) return 'Cần đăng nhập lại Facebook.';
  return fb.status.canPost ? '' : 'Chưa có quyền đăng bài lên Trang.';
});
const ready = computed(() => personal.loadState === 'ready' && Boolean(fb.status));
// Trang vừa tắt hoặc nick vừa xóa thì bỏ khỏi phần đã chọn
watch(
  [ready, pagesBlocked, () => fb.enabledPages, () => personal.accounts],
  () => {
    if (!ready.value) return;
    const usable = new Set([
      ...(pagesBlocked.value ? [] : fb.enabledPages.map((p) => `page:${p.id}`)),
      ...personal.accounts.map((a) => `nick:${a.id}`),
    ]);
    const kept = draft.value.targets.filter((t) => usable.has(t));
    if (kept.length < draft.value.targets.length) draft.value.targets = kept;
  },
  { immediate: true }
);

const scheduleMs = computed(() =>
  draft.value.scheduleOn && draft.value.scheduleAt ? new Date(draft.value.scheduleAt).getTime() : 0
);
const start = computed(() => scheduleMs.value || now.value);
const timeAt = (i: number) => start.value + i * draft.value.gapMinutes * 60_000;
function clockText(at: number): string {
  const time = new Date(at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const today = new Date(at).toDateString() === new Date(now.value).toDateString();
  return today ? time : `${time} ngày ${formatShortTime(at)}`;
}
const times = computed<Record<string, string>>(() =>
  Object.fromEntries(
    draft.value.targets.map((t, i) => [
      t,
      !draft.value.scheduleOn && (i === 0 || draft.value.gapMinutes === 0)
        ? 'Ngay khi bấm'
        : clockText(timeAt(i)),
    ])
  )
);

const hasPage = computed(() => draft.value.targets.some((t) => t.startsWith('page:')));
const problem = computed(() =>
  hasPage.value
    ? draft.value.files.map((f) => storyFileProblem(f, draft.value.kind)).find(Boolean) || ''
    : ''
);
const missing = computed(() => {
  const d = draft.value;
  if (d.files.length === 0) return reel.value ? 'Chọn một video.' : 'Chọn ảnh hoặc video.';
  if (problem.value) return problem.value;
  if (d.targets.length === 0) return 'Chọn Trang hoặc nick để đăng.';
  if (d.scheduleOn && !scheduleMs.value) return 'Chọn ngày và giờ đăng.';
  if (d.scheduleOn && scheduleMs.value < now.value) return 'Giờ hẹn đã qua.';
  if (scheduleMs.value > now.value + MAX_AHEAD_MS) return 'Chỉ hẹn trước được tối đa 60 ngày.';
  return '';
});
const submitLabel = computed(() => {
  const what = reel.value ? 'reel' : draft.value.files.length > 1 ? `${draft.value.files.length} tin` : 'story';
  const n = draft.value.targets.length;
  return `${draft.value.scheduleOn ? 'Hẹn giờ' : 'Đăng'} ${what}${n > 1 ? ` cho ${n} acc` : ''}`;
});
const summary = computed(() => {
  const n = draft.value.targets.length;
  if (n < 2) return draft.value.scheduleOn ? 'Điện thoại chạy worker phải bật lúc tới giờ.' : '';
  return draft.value.gapMinutes
    ? `Acc cuối khoảng ${clockText(timeAt(n - 1))}. Điện thoại chạy worker phải bật tới lúc đó.`
    : 'Các acc đăng liền nhau. Nên giãn ít nhất 5 phút.';
});

function setSchedule(on: boolean): void {
  draft.value.scheduleOn = on;
  if (on && !draft.value.scheduleAt) {
    draft.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  }
}
function pickFiles(e: Event): void {
  const el = e.target as HTMLInputElement;
  void store.addFiles([...(el.files || [])]);
  el.value = '';
}
function addEmoji(emoji: string): void {
  insertAtCursor(textRef.value, draft.value.text, emoji, (v) => (draft.value.text = v));
}
async function submit(): Promise<void> {
  now.value = Date.now();
  if (missing.value) return;
  const scheduled = draft.value.scheduleOn;
  const jobs = await store.submit();
  if (!jobs) return;
  toast.success(scheduled ? 'Đã hẹn giờ' : 'Đã nhận, đang đăng lần lượt');
  emit('created', jobs);
}
</script>

<template>
  <section class="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5 lg:p-4">
    <fieldset :disabled="store.sending" class="min-w-0 space-y-4 disabled:opacity-60">
      <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1 text-sm font-semibold" role="group" aria-label="Loại">
        <button
          v-for="k in [
            { id: 'story', label: 'Story', icon: GalleryVerticalEnd },
            { id: 'reel', label: 'Reel', icon: Clapperboard },
          ] as const"
          :key="k.id"
          type="button"
          class="flex items-center justify-center gap-2 rounded-lg py-2.5 transition"
          :class="draft.kind === k.id ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'"
          :aria-pressed="draft.kind === k.id"
          @click="store.setKind(k.id)"
        >
          <component :is="k.icon" class="h-4 w-4" /> {{ k.label }}
        </button>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-950 pt-2 transition focus-within:border-blue-500">
        <textarea
          v-if="reel"
          ref="textRef"
          data-spin="many"
          v-model="draft.text"
          rows="3"
          placeholder="Mô tả reel, #hashtag..."
          aria-label="Mô tả reel"
          class="mb-1 block max-h-[40dvh] min-h-20 w-full resize-y bg-transparent px-3.5 py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
        />
        <PostMediaStrip v-model="draft.files" v-model:uploading="store.uploading" story />
        <div class="flex items-center gap-1 px-1.5 pb-1.5">
          <input
            ref="fileRef"
            type="file"
            :multiple="!reel"
            :accept="reel ? 'video/*' : 'image/*,video/*'"
            class="hidden"
            @change="pickFiles"
          />
          <button
            type="button"
            :disabled="store.uploading || (!reel && draft.files.length >= MAX_STORY_FILES)"
            class="flex h-10 items-center gap-2 rounded-full px-3 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 hover:text-sky-300 disabled:opacity-50"
            @click="fileRef?.click()"
          >
            <Loader2 v-if="store.uploading" class="h-4 w-4 animate-spin" />
            <ImagePlus v-else class="h-4 w-4" />
            {{ store.uploading ? 'Đang tải lên...' : reel ? (draft.files.length ? 'Đổi video' : 'Chọn video') : 'Thêm ảnh / video' }}
          </button>
          <span class="flex-1" />
          <FacebookEmojiButton v-if="reel" @pick="addEmoji" />
        </div>
      </div>
      <p class="!mt-1.5 text-[11px] leading-relaxed text-slate-400">
        <template v-if="reel">Một video dọc, 3 tới 90 giây, tối đa 50 MB.</template>
        <template v-else>
          Mỗi ảnh hoặc video thành một tin riêng, tối đa 10. Muốn có chữ trên story thì bấm "Sửa ảnh"
          để chèn vào. Video tối đa 60 giây.
        </template>
      </p>

      <StoryTargets v-model="draft.targets" :pages-blocked="pagesBlocked" :times="times" />

      <label class="block text-xs font-medium text-slate-300">
        Giãn cách giữa các acc
        <select
          :value="draft.gapMinutes"
          class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
          @change="store.setGap(Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="m in GAPS" :key="m" :value="m">{{ gapLabel(m) }}</option>
        </select>
      </label>

      <div>
        <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1 text-xs font-semibold" role="group" aria-label="Thời điểm đăng">
          <button
            v-for="o in [
              { on: false, label: 'Ngay bây giờ' },
              { on: true, label: 'Hẹn giờ' },
            ]"
            :key="o.label"
            type="button"
            class="rounded-lg py-2 transition"
            :class="draft.scheduleOn === o.on ? 'bg-slate-800 text-white shadow' : 'text-slate-400 hover:text-slate-200'"
            :aria-pressed="draft.scheduleOn === o.on"
            @click="setSchedule(o.on)"
          >
            {{ o.label }}
          </button>
        </div>
        <DateTimeInput24
          v-if="draft.scheduleOn"
          v-model="draft.scheduleAt"
          class="mt-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 lg:text-sm"
        />
      </div>
    </fieldset>

    <button
      type="button"
      :disabled="Boolean(missing) || store.sending || store.uploading"
      class="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
      @click="submit"
    >
      <Loader2 v-if="store.sending" class="h-4 w-4 animate-spin" />
      <Send v-else class="h-4 w-4" />
      {{ submitLabel }}
    </button>
    <p class="mt-2 text-center text-xs" :class="problem ? 'text-rose-300' : 'text-slate-400'">
      {{ missing || summary }}
    </p>
  </section>
</template>

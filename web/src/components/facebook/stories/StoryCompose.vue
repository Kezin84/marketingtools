<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import {
  CalendarClock,
  Clapperboard,
  Clock,
  GalleryVerticalEnd,
  ImagePlus,
  Loader2,
  Send,
  Timer,
  UserCheck,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import PostMediaStrip from '@/components/facebook/PostMediaStrip.vue';
import StoryStage from '@/components/facebook/stories/StoryStage.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useFacebookStoriesStore } from '@/stores/facebookStories';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import type { StoryJob } from '@/utils/facebookApi';
import { insertAtCursor } from '@/utils/insertText';
import { MAX_STORY_FILES, storyFileProblem } from '@/utils/storyMedia';
import { formatDateTimeVN, formatShortTime, toLocalDateTimeInput } from '@/utils/time';

/** Soạn Story hoặc Reel cho nhiều Trang, nhiều nick */
defineProps<{ target: string; name: string }>();
const emit = defineEmits<{ back: []; nicks: []; created: [jobs: StoryJob[]] }>();

const GAPS = [0, 2, 5, 10, 15, 30, 60, 120];
const gapLabel = (m: number) =>
  m === 0 ? 'Đăng liền nhau' : m < 60 ? `${m} phút` : `${m / 60} giờ`;
const MAX_AHEAD_MS = 60 * 24 * 60 * 60_000;

const store = useFacebookStoriesStore();
const layout = useLayoutStore();
const toast = useToastStore();
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const dragging = ref(false);

const draft = computed(() => store.draft);
const reel = computed(() => draft.value.kind === 'reel');
const accs = computed(() => draft.value.targets.length);

const now = ref(Date.now());
const clock = window.setInterval(() => (now.value = Date.now()), 20_000);
onBeforeUnmount(() => window.clearInterval(clock));

const scheduleMs = computed(() =>
  draft.value.scheduleOn && draft.value.scheduleAt ? new Date(draft.value.scheduleAt).getTime() : 0
);
const lastAt = computed(
  () => (scheduleMs.value || now.value) + (accs.value - 1) * draft.value.gapMinutes * 60_000
);
const problem = computed(() =>
  draft.value.targets.some((t) => t.startsWith('page:'))
    ? draft.value.files.map((f) => storyFileProblem(f, draft.value.kind)).find(Boolean) || ''
    : ''
);
const missing = computed(() => {
  const d = draft.value;
  if (d.files.length === 0) return reel.value ? 'Chọn một video.' : 'Chọn ảnh hoặc video.';
  if (problem.value) return problem.value;
  if (accs.value === 0) return 'Chọn Trang hoặc nick để đăng.';
  if (d.scheduleOn && !scheduleMs.value) return 'Chọn ngày và giờ đăng.';
  if (d.scheduleOn && scheduleMs.value < now.value) return 'Giờ hẹn đã qua.';
  if (scheduleMs.value > now.value + MAX_AHEAD_MS) return 'Chỉ hẹn trước được tối đa 60 ngày.';
  return '';
});
const summary = computed(() => {
  if (accs.value < 2)
    return draft.value.scheduleOn ? 'Tới giờ điện thoại phải đang bật.' : fileNote.value;
  return draft.value.gapMinutes
    ? `Acc cuối đăng khoảng ${formatShortTime(lastAt.value)}. Điện thoại phải bật tới lúc đó.`
    : 'Các acc đăng liền nhau. Nên cách nhau ít nhất 5 phút.';
});
const fileNote = computed(() =>
  reel.value
    ? 'Một video dọc, dài 3 tới 90 giây, tối đa 50 MB.'
    : 'Mỗi ảnh, video là một tin riêng. Muốn có chữ trên Story thì bấm "Sửa ảnh".'
);
const goText = computed(() => {
  const what = reel.value
    ? 'Reel'
    : draft.value.files.length > 1
      ? `${draft.value.files.length} tin`
      : 'Story';
  return `${draft.value.scheduleOn ? 'Hẹn giờ' : 'Đăng'} ${what}${accs.value > 1 ? ` cho ${accs.value} acc` : ''}`;
});

function setSchedule(on: boolean): void {
  draft.value.scheduleOn = on;
  if (on && !draft.value.scheduleAt) {
    draft.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  }
}
const canAdd = computed(
  () => !store.uploading && (reel.value || draft.value.files.length < MAX_STORY_FILES)
);
function pickFiles(e: Event): void {
  const el = e.target as HTMLInputElement;
  void store.addFiles([...(el.files || [])]);
  el.value = '';
}
function onDrop(e: DragEvent): void {
  dragging.value = false;
  void store.addFiles([...(e.dataTransfer?.files || [])]);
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
  <PageHead
    back
    :title="reel ? 'Reel mới' : 'Story mới'"
    :sub="accs ? `Đăng bằng ${accs} acc` : 'Chưa chọn acc nào'"
    @back="emit('back')"
  >
    <template #lead><FacebookScopeLead :scope="target" :name="name" /></template>
    <div role="group" aria-label="Loại" class="flex gap-1.5">
      <button
        v-for="k in [
          { id: 'story', label: 'Story', icon: GalleryVerticalEnd },
          { id: 'reel', label: 'Reel', icon: Clapperboard },
        ] as const"
        :key="k.id"
        type="button"
        class="chip"
        :class="draft.kind === k.id ? 'is-on' : ''"
        :aria-pressed="draft.kind === k.id"
        :disabled="store.sending"
        @click="store.setKind(k.id)"
      >
        <component :is="k.icon" class="h-3.5 w-3.5" /> {{ k.label }}
      </button>
    </div>
  </PageHead>

  <div
    class="tg-chat-bg flex min-h-0 flex-1 p-3 lg:p-6"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="onDrop"
  >
    <button
      v-if="!draft.files.length"
      type="button"
      :disabled="store.uploading"
      class="mx-auto flex aspect-[9/16] h-full max-h-[720px] max-w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed px-6 text-center text-slate-300 transition hover:border-(--chat-tick) hover:text-white"
      :class="dragging ? 'border-(--chat-tick) bg-white/10' : 'border-white/20 bg-[#17212b]/70'"
      @click="fileRef?.click()"
    >
      <Loader2 v-if="store.uploading" class="h-10 w-10 animate-spin text-(--chat-tick)" />
      <ImagePlus v-else class="h-10 w-10 text-(--chat-tick)" />
      <span class="font-semibold">{{
        store.uploading ? 'Đang tải lên' : reel ? 'Bấm để chọn video' : 'Bấm để chọn ảnh, video'
      }}</span>
      <span class="text-[13px] text-slate-400">{{
        reel
          ? 'Video dọc, dài 3 tới 90 giây, tối đa 50 MB.'
          : 'Tối đa 10 tin. Ảnh tới 10 MB, video tới 60 giây và 50 MB.'
      }}</span>
    </button>
    <StoryStage
      v-else
      class="h-full max-h-[720px] max-w-full"
      :kind="draft.kind"
      :files="draft.files"
      :text="draft.text"
      :target="target"
      :name="name"
      :when="scheduleMs ? formatDateTimeVN(scheduleMs) : 'vừa xong'"
    />
  </div>

  <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
    <fieldset
      v-if="draft.files.length || reel"
      :disabled="store.sending"
      class="min-w-0 disabled:opacity-60"
    >
      <div class="flex items-end gap-1">
        <button
          type="button"
          class="icon-btn"
          :class="reel ? 'mb-0.5' : 'mb-9'"
          :disabled="!canAdd"
          :title="reel ? 'Chọn video' : 'Thêm ảnh, video'"
          :aria-label="reel ? 'Chọn video' : 'Thêm ảnh, video'"
          @click="fileRef?.click()"
        >
          <Loader2 v-if="store.uploading" class="h-5 w-5 animate-spin" />
          <ImagePlus v-else class="h-5 w-5" />
        </button>
        <PostMediaStrip
          v-if="!reel"
          v-model="draft.files"
          v-model:uploading="store.uploading"
          story
          class="min-w-0 flex-1 !pb-0"
        />
        <div
          v-else
          class="flex min-w-0 flex-1 items-end rounded-[22px] bg-[#0e1621] py-1 pr-1 pl-4"
        >
          <textarea
            ref="textRef"
            v-model="draft.text"
            data-spin="many"
            rows="1"
            placeholder="Mô tả Reel, #hashtag"
            aria-label="Mô tả Reel"
            class="field-sizing-content max-h-[28dvh] min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-sm lg:leading-6"
          />
          <FacebookEmojiButton @pick="addEmoji" />
        </div>
      </div>
    </fieldset>
    <DateTimeInput24 v-if="draft.scheduleOn" v-model="draft.scheduleAt" class="field lg:!w-72" />
    <div class="flex items-center gap-1.5 max-lg:flex-wrap">
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
        <button
          v-if="!layout.isDesktop || layout.accountRailHidden"
          type="button"
          class="chip"
          @click="emit('nicks')"
        >
          <UserCheck class="h-3.5 w-3.5" /> {{ accs ? `${accs} acc` : 'Chọn acc' }}
        </button>
        <button
          v-for="o in [
            { on: false, label: 'Đăng ngay', icon: Send },
            { on: true, label: 'Hẹn giờ', icon: Clock },
          ]"
          :key="o.label"
          type="button"
          class="chip"
          :class="draft.scheduleOn === o.on ? 'is-on' : ''"
          :aria-pressed="draft.scheduleOn === o.on"
          @click="setSchedule(o.on)"
        >
          <component :is="o.icon" class="h-3.5 w-3.5" /> {{ o.label }}
        </button>
        <ChipPop
          v-slot="{ close }"
          :label="draft.gapMinutes ? `Cách nhau ${gapLabel(draft.gapMinutes)}` : gapLabel(0)"
          :icon="Timer"
          title="Nghỉ bao lâu giữa hai acc"
        >
          <p class="font-semibold text-white">Nghỉ giữa hai acc</p>
          <p class="mt-0.5 mb-2.5 text-[13px] text-[#93a3b4]">
            Đăng dồn một lúc dễ bị Facebook để ý, nên cách nhau ít nhất 5 phút.
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="m in GAPS"
              :key="m"
              type="button"
              class="chip"
              :class="draft.gapMinutes === m ? 'is-on' : ''"
              @click="(store.setGap(m), close())"
            >
              {{ gapLabel(m) }}
            </button>
          </div>
        </ChipPop>
      </div>
      <button
        type="button"
        class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
        :disabled="Boolean(missing) || store.sending || store.uploading"
        @click="submit"
      >
        <Loader2 v-if="store.sending" class="h-4 w-4 animate-spin" />
        <CalendarClock v-else-if="draft.scheduleOn" class="h-4 w-4" />
        <Send v-else class="h-4 w-4" />
        {{ goText }}
      </button>
    </div>
    <p
      class="!mt-1.5 text-xs"
      :class="draft.files.length && missing ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
    >
      {{ missing || summary }}
    </p>
    <input
      ref="fileRef"
      type="file"
      :multiple="!reel"
      :accept="reel ? 'video/*' : 'image/*,video/*'"
      class="hidden"
      @change="pickFiles"
    />
  </footer>
</template>

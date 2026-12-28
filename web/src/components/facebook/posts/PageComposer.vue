<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Clock,
  Loader2,
  MessageCircle,
  Send,
  X,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PostInput from '@/components/facebook/posts/PostInput.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { facebookPagePicture } from '@/utils/facebookApi';
import { activeMentions } from '@/utils/postExtras';
import { formatDateTimeVN, toLocalDateTimeInput } from '@/utils/time';

/** Soạn một bài rồi đăng lên nhiều Trang */
defineEmits<{ back: [] }>();
const MIN_AHEAD_MS = 10 * 60_000;
const MAX_AHEAD_MS = 30 * 24 * 60 * 60_000;
const NOTICE_KEY = 'telehub_facebook_live_notice_closed';

const fb = useFacebookStore();
const store = useFacebookPostsStore();
const noticeClosed = ref(localStorage.getItem(NOTICE_KEY) === '1');
function closeNotice(): void {
  noticeClosed.value = true;
  localStorage.setItem(NOTICE_KEY, '1');
}

const draft = computed(() => store.draft);
const picked = computed(() => fb.enabledPages.filter((p) => draft.value.pageIds.includes(p.id)));
const allPicked = computed(() => picked.value.length === fb.enabledPages.length);
const filled = computed(() => Boolean(draft.value.text.trim() || draft.value.files.length));
const isVideo = computed(() => draft.value.files.some((f) => f.mimeType.startsWith('video/')));
const scheduleMs = computed(() =>
  draft.value.scheduleAt ? new Date(draft.value.scheduleAt).getTime() : 0
);
const feelingBlocked = computed(() => {
  if (isVideo.value) return 'Bài có video chưa gắn được cảm xúc.';
  return draft.value.scheduleOn ? 'Facebook không cho hẹn giờ bài có cảm xúc.' : '';
});

/** Còn thiếu gì thì chưa đăng được, rỗng = đủ */
const missing = computed(() => {
  if (!filled.value) return 'Viết nội dung hoặc thêm ảnh.';
  if (!picked.value.length) return 'Chọn ít nhất một Trang.';
  const { feeling, place } = draft.value.extras;
  if (feeling && feelingBlocked.value) return `${feelingBlocked.value} Bỏ cảm xúc ra trước.`;
  if (place && isVideo.value) return 'Bài có video chưa gắn được vị trí. Bỏ vị trí ra trước.';
  if (!draft.value.scheduleOn) return '';
  if (!scheduleMs.value) return 'Chọn ngày và giờ đăng.';
  const ahead = scheduleMs.value - Date.now();
  if (ahead < MIN_AHEAD_MS) return 'Giờ hẹn phải cách hiện tại ít nhất 10 phút.';
  if (ahead > MAX_AHEAD_MS) return 'Facebook chỉ cho hẹn trước tối đa 30 ngày.';
  return '';
});
const note = computed(() => {
  if (store.posting) return '';
  if (missing.value) return missing.value;
  if (draft.value.scheduleOn)
    return `Facebook tự đăng lúc ${formatDateTimeVN(scheduleMs.value)}, không cần bật máy.`;
  return isVideo.value ? 'Video cần vài phút để Facebook xử lý rồi mới hiện trên Trang.' : '';
});
const goText = computed(() => {
  if (store.posting) return 'Đang đăng';
  const act = draft.value.scheduleOn ? 'Hẹn giờ' : 'Đăng ngay';
  return picked.value.length > 1 ? `${act}, ${picked.value.length} Trang` : act;
});

onMounted(() => {
  // Chỉ có một Trang thì chọn sẵn luôn
  if (!draft.value.pageIds.length && fb.enabledPages.length === 1) {
    draft.value.pageIds = [fb.enabledPages[0].id];
  }
});
function togglePage(id: string): void {
  const ids = draft.value.pageIds;
  draft.value.pageIds = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}
function toggleAll(): void {
  draft.value.pageIds = allPicked.value ? [] : fb.enabledPages.map((p) => p.id);
}
function setSchedule(on: boolean): void {
  draft.value.scheduleOn = on;
  if (on && !draft.value.scheduleAt) {
    draft.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  }
}
const firstOpen = ref(Boolean(draft.value.firstComment));
function flipFirst(): void {
  firstOpen.value = !firstOpen.value;
  if (!firstOpen.value) draft.value.firstComment = '';
}

const previewPage = computed(() => picked.value[0] || fb.enabledPages[0]);
const previewWhen = computed(() =>
  draft.value.scheduleOn && scheduleMs.value ? formatDateTimeVN(scheduleMs.value) : 'Vừa xong'
);
</script>

<template>
  <PageHead
    back
    title="Bài mới"
    :sub="picked.length ? `Đăng lên ${picked.length} Trang` : 'Chưa chọn Trang nào'"
    @back="$emit('back')"
  >
    <template v-if="previewPage" #lead>
      <FacebookAvatar
        :src="facebookPagePicture(previewPage.id)"
        :name="previewPage.name"
        size="rail"
      />
    </template>
  </PageHead>

  <div
    v-if="fb.enabledPages.length > 1"
    class="flex max-h-28 shrink-0 flex-wrap items-center gap-1.5 overflow-y-auto border-b border-black/30 bg-[#17212b] px-4 py-2.5"
  >
    <button type="button" class="chip" :disabled="store.posting" @click="toggleAll">
      {{ allPicked ? 'Bỏ chọn hết' : 'Chọn hết' }}
    </button>
    <button
      v-for="p in fb.enabledPages"
      :key="p.id"
      type="button"
      role="checkbox"
      :aria-checked="draft.pageIds.includes(p.id)"
      class="chip max-w-52 !pl-1"
      :class="draft.pageIds.includes(p.id) ? 'is-on' : ''"
      :disabled="store.posting"
      @click="togglePage(p.id)"
    >
      <span style="--av: 22px"
        ><FacebookAvatar :src="facebookPagePicture(p.id)" :name="p.name" size="rail"
      /></span>
      <span class="truncate">{{ p.name }}</span>
    </button>
  </div>
  <div
    v-if="!noticeClosed"
    class="flex shrink-0 items-start gap-2 bg-[#3a2d14] py-2.5 pr-2 pl-4 text-[13px] text-[#ffd685]"
  >
    <p class="min-w-0 flex-1">
      <b>Khách có thể chưa thấy bài đăng từ đây.</b> Khi app Facebook còn ở chế độ Phát triển, chỉ
      người có vai trò trong app thấy bài. Bật app sang Trực tiếp (Live) thì ai cũng thấy.
      <a
        :href="`https://developers.facebook.com/apps/${encodeURIComponent(fb.status?.appId || '')}/`"
        target="_blank"
        rel="noopener noreferrer"
        class="font-semibold underline"
        >Mở app trên Facebook</a
      >
    </p>
    <button
      type="button"
      class="icon-btn -my-1"
      aria-label="Đóng lưu ý"
      title="Đã bật Live, không nhắc nữa"
      @click="closeNotice"
    >
      <X class="h-4 w-4" />
    </button>
  </div>

  <ChatStage :note="filled ? 'Bài sẽ hiện trên Facebook như thế này' : ''">
    <p v-if="!filled" class="m-auto max-w-xs text-center text-sm text-slate-400">
      Gõ bài hoặc thêm ảnh ở ô bên dưới, bài sẽ hiện ở đây.
    </p>
    <PostPreview
      v-else-if="previewPage"
      :name="previewPage.name"
      :page-id="previewPage.id"
      :text="draft.text"
      :files="draft.files"
      :extras="{ ...draft.extras, tags: activeMentions(draft.text, draft.extras.tags) }"
      :when="previewWhen"
      :first-comment="draft.scheduleOn ? '' : draft.firstComment"
    />
  </ChatStage>

  <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
    <ul
      v-if="store.progress.length"
      class="max-h-36 space-y-1.5 overflow-y-auto"
      aria-live="polite"
    >
      <li
        v-for="row in store.progress"
        :key="row.jobId"
        class="flex items-start gap-2.5 rounded-xl bg-white/5 px-3 py-2 text-[13px]"
      >
        <Loader2
          v-if="row.state === 'running'"
          class="mt-0.5 h-4 w-4 shrink-0 animate-spin text-(--chat-tick)"
        />
        <Check v-else-if="row.state === 'done'" class="mt-0.5 h-4 w-4 shrink-0 text-[#7ee0a0]" />
        <AlertTriangle v-else class="mt-0.5 h-4 w-4 shrink-0 text-[#ffc857]" />
        <span class="min-w-0 break-words">
          <b class="text-white">{{ row.pageName }}</b>
          <span v-if="row.state === 'running'" class="block text-[#93a3b4]">{{ row.step }}</span>
          <span v-else-if="row.warning" class="block text-[#ffd685]">{{ row.warning }}</span>
          <span v-else-if="row.state === 'done'" class="block text-[#7ee0a0]">Xong</span>
          <span v-else class="block text-[#ffd685]">
            {{ row.error }}
            <template v-if="row.unsure"
              >Bài có thể đã lên rồi, xem Trang trước khi đăng lại.</template
            >
          </span>
        </span>
      </li>
    </ul>
    <fieldset :disabled="store.posting" class="space-y-2.5 disabled:opacity-60">
      <PostInput
        v-model="draft.text"
        v-model:files="draft.files"
        v-model:extras="draft.extras"
        v-model:uploading="store.uploading"
        :allow-alt="!fb.extrasOutdated"
        :feeling-blocked="feelingBlocked"
        :place-blocked="isVideo ? 'Bài có video chưa gắn được vị trí.' : ''"
        @add="store.addFiles"
      />
      <DateTimeInput24 v-if="draft.scheduleOn" v-model="draft.scheduleAt" class="field lg:!w-72" />
      <input
        v-else-if="firstOpen"
        v-model="draft.firstComment"
        type="text"
        placeholder="Bình luận đầu tiên, ví dụ link đặt món, số điện thoại"
        aria-label="Bình luận đầu tiên"
        class="field"
      />
    </fieldset>
    <div class="flex items-center gap-1.5 max-lg:flex-wrap">
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
        <button
          type="button"
          class="chip"
          :class="draft.scheduleOn ? '' : 'is-on'"
          :disabled="store.posting"
          @click="setSchedule(false)"
        >
          <Send class="h-3.5 w-3.5" /> Đăng ngay
        </button>
        <button
          type="button"
          class="chip"
          :class="draft.scheduleOn ? 'is-on' : ''"
          :disabled="store.posting"
          @click="setSchedule(true)"
        >
          <Clock class="h-3.5 w-3.5" /> Hẹn giờ
        </button>
        <button
          v-if="!draft.scheduleOn"
          type="button"
          class="chip"
          :class="firstOpen ? 'is-on' : ''"
          :disabled="store.posting"
          @click="flipFirst"
        >
          <MessageCircle class="h-3.5 w-3.5" /> Bình luận đầu tiên
        </button>
      </div>
      <button
        type="button"
        class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
        :disabled="Boolean(missing) || store.posting || store.uploading"
        @click="store.submit()"
      >
        <Loader2 v-if="store.posting" class="h-4 w-4 animate-spin" />
        <CalendarClock v-else-if="draft.scheduleOn" class="h-4 w-4" />
        <Send v-else class="h-4 w-4" />
        {{ goText }}
      </button>
    </div>
    <p
      v-if="note && (filled || !missing)"
      class="!mt-1.5 text-xs lg:text-right"
      :class="missing ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
    >
      {{ note }}
    </p>
  </footer>
</template>

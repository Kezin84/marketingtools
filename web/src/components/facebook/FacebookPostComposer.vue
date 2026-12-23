<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { AlertTriangle, Check, ImagePlus, Loader2, Send, X } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { facebookPagePicture } from '@/utils/facebookApi';
import { insertAtCursor } from '@/utils/insertText';
import { formatDateTimeVN, toLocalDateTimeInput } from '@/utils/time';

const MIN_AHEAD_MS = 10 * 60_000;
const MAX_AHEAD_MS = 30 * 24 * 60 * 60_000;

const fb = useFacebookStore();
const store = useFacebookPostsStore();
const authStore = useAuthStore();
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const dragging = ref(false);

const draft = computed(() => store.draft);
const picked = computed(() => fb.enabledPages.filter((p) => draft.value.pageIds.includes(p.id)));
const allPicked = computed(() => picked.value.length === fb.enabledPages.length);
const isVideo = computed(() => draft.value.files.some((f) => f.mimeType.startsWith('video/')));
const scheduleMs = computed(() =>
  draft.value.scheduleAt ? new Date(draft.value.scheduleAt).getTime() : 0
);

/** Còn thiếu gì thì chưa đăng được, rỗng = đủ */
const missing = computed(() => {
  if (!draft.value.text.trim() && draft.value.files.length === 0) return 'Viết nội dung hoặc thêm ảnh.';
  if (picked.value.length === 0) return 'Chọn ít nhất một Trang.';
  if (!draft.value.scheduleOn) return '';
  if (!scheduleMs.value) return 'Chọn ngày và giờ đăng.';
  const ahead = scheduleMs.value - Date.now();
  if (ahead < MIN_AHEAD_MS) return 'Giờ hẹn phải cách hiện tại ít nhất 10 phút.';
  if (ahead > MAX_AHEAD_MS) return 'Facebook chỉ cho hẹn trước tối đa 30 ngày.';
  return '';
});
const submitLabel = computed(() => {
  const count = picked.value.length > 1 ? ` lên ${picked.value.length} Trang` : '';
  if (!draft.value.scheduleOn) return `Đăng ngay${count}`;
  return `Hẹn giờ${count}`;
});

onMounted(() => {
  // Chỉ có một Trang thì chọn sẵn luôn
  if (draft.value.pageIds.length === 0 && fb.enabledPages.length === 1) {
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
function addEmoji(emoji: string): void {
  insertAtCursor(textRef.value, draft.value.text, emoji, (v) => (draft.value.text = v));
}
function pickFiles(e: Event): void {
  const input = e.target as HTMLInputElement;
  void store.addFiles([...(input.files || [])]);
  input.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length === 0) return;
  e.preventDefault();
  void store.addFiles(files);
}
function onDrop(e: DragEvent): void {
  dragging.value = false;
  void store.addFiles([...(e.dataTransfer?.files || [])]);
}
const preview = (filename: string) => buildUploadedMediaUrl(filename, authStore.idToken || '');
</script>

<template>
  <section class="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5 lg:p-4">
    <fieldset :disabled="store.posting" class="space-y-3.5 disabled:opacity-60">
      <div>
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-bold text-white">Đăng lên Trang</h2>
          <button
            v-if="fb.enabledPages.length > 1"
            type="button"
            class="rounded-lg px-2 py-1 text-xs font-semibold text-blue-300 hover:bg-slate-800"
            @click="toggleAll"
          >
            {{ allPicked ? 'Bỏ chọn hết' : 'Chọn tất cả' }}
          </button>
        </div>
        <div class="mt-2 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          <button
            v-for="p in fb.enabledPages"
            :key="p.id"
            type="button"
            role="checkbox"
            :aria-checked="draft.pageIds.includes(p.id)"
            class="flex max-w-full items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-xs font-medium transition"
            :class="
              draft.pageIds.includes(p.id)
                ? 'border-blue-500/60 bg-blue-500/15 text-white'
                : 'border-slate-700 text-slate-300 hover:bg-slate-800'
            "
            :title="p.name"
            @click="togglePage(p.id)"
          >
            <span class="relative shrink-0">
              <FacebookAvatar :src="facebookPagePicture(p.id)" :name="p.name" size="sm" />
              <span
                v-if="draft.pageIds.includes(p.id)"
                class="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-blue-500 text-white ring-2 ring-slate-900"
              >
                <Check class="h-2.5 w-2.5" />
              </span>
            </span>
            <span class="truncate">{{ p.name }}</span>
          </button>
        </div>
      </div>

      <div
        class="rounded-2xl border bg-slate-950 transition focus-within:border-blue-500"
        :class="dragging ? 'border-blue-400 bg-blue-500/10' : 'border-slate-700'"
        @dragover.prevent="dragging = true"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <textarea
          ref="textRef"
          v-model="draft.text"
          rows="7"
          placeholder="Nội dung bài đăng..."
          aria-label="Nội dung bài đăng"
          class="block max-h-[50dvh] min-h-36 w-full resize-y bg-transparent px-3.5 py-3 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
          @paste="onPaste"
        />
        <div v-if="draft.files.length" class="flex flex-wrap gap-2 px-3 pb-2">
          <div v-for="f in draft.files" :key="f.id" class="relative">
            <video
              v-if="f.mimeType.startsWith('video/')"
              :src="preview(f.filename)"
              muted
              preload="metadata"
              class="h-20 w-32 rounded-xl bg-black object-cover ring-1 ring-slate-700"
            />
            <img
              v-else
              :src="preview(f.filename)"
              :alt="f.originalName"
              class="h-20 w-20 rounded-xl object-cover ring-1 ring-slate-700"
            />
            <button
              type="button"
              class="absolute -top-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-700 text-white ring-2 ring-slate-950 hover:bg-rose-500"
              :aria-label="`Bỏ tệp ${f.originalName}`"
              @click="draft.files = draft.files.filter((x) => x.id !== f.id)"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div class="flex items-center gap-1 border-t border-slate-800 px-1.5 py-1">
          <input
            ref="fileRef"
            type="file"
            multiple
            accept="image/*,video/*"
            class="hidden"
            @change="pickFiles"
          />
          <button
            type="button"
            :disabled="store.uploading"
            class="flex h-9 items-center gap-2 rounded-full px-3 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-sky-300"
            title="Tối đa 10 ảnh (10 MB mỗi ảnh) hoặc 1 video (50 MB)"
            @click="fileRef?.click()"
          >
            <Loader2 v-if="store.uploading" class="h-4 w-4 animate-spin" />
            <ImagePlus v-else class="h-4 w-4" />
            {{ store.uploading ? 'Đang tải lên...' : 'Ảnh / video' }}
          </button>
          <span class="flex-1" />
          <span v-if="draft.text.length" class="text-[11px] text-slate-500">
            {{ draft.text.length }} ký tự
          </span>
          <FacebookEmojiButton @pick="addEmoji" />
        </div>
      </div>

      <div>
        <div
          class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1 text-xs font-semibold"
          role="group"
          aria-label="Thời điểm đăng"
        >
          <button
            v-for="o in [
              { on: false, label: 'Đăng ngay' },
              { on: true, label: 'Hẹn giờ' },
            ]"
            :key="o.label"
            type="button"
            class="rounded-lg py-2 transition"
            :class="
              draft.scheduleOn === o.on
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            "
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
        <label v-else class="mt-2.5 block text-xs font-medium text-slate-300">
          Bình luận đầu tiên (không bắt buộc)
          <input
            v-model="draft.firstComment"
            type="text"
            placeholder="Ví dụ: link đặt món, số điện thoại..."
            class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base font-normal text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
          />
        </label>
      </div>
    </fieldset>

    <button
      type="button"
      :disabled="Boolean(missing) || store.posting || store.uploading"
      class="mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
      @click="store.submit()"
    >
      <Loader2 v-if="store.posting" class="h-4 w-4 animate-spin" />
      <Send v-else class="h-4 w-4" />
      {{ store.posting ? 'Đang đăng...' : submitLabel }}
    </button>
    <p v-if="missing && !store.posting" class="mt-2 text-center text-xs text-slate-400">
      {{ missing }}
    </p>
    <p
      v-else-if="draft.scheduleOn && scheduleMs && !store.posting"
      class="mt-2 text-center text-xs text-slate-400"
    >
      Facebook tự đăng lúc {{ formatDateTimeVN(scheduleMs) }}, không cần bật máy.
    </p>
    <p v-if="isVideo" class="mt-2 text-center text-xs text-slate-400">
      Video cần vài phút để Facebook xử lý rồi mới hiện trên Trang.
    </p>

    <ul v-if="store.progress.length" class="mt-3 space-y-1.5" aria-live="polite">
      <li
        v-for="row in store.progress"
        :key="row.jobId"
        class="flex items-start gap-2.5 rounded-xl bg-slate-950/70 px-3 py-2 text-xs"
      >
        <Loader2
          v-if="row.state === 'running'"
          class="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-sky-400"
        />
        <Check
          v-else-if="row.state === 'done'"
          class="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
        />
        <AlertTriangle v-else class="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span class="min-w-0 break-words">
          <b class="font-semibold text-slate-100">{{ row.pageName }}</b>
          <span v-if="row.state === 'running'" class="block text-slate-400">{{ row.step }}</span>
          <span v-else-if="row.warning" class="block text-amber-200">{{ row.warning }}</span>
          <span v-else-if="row.state === 'done'" class="text-emerald-300"> · Xong</span>
          <span v-else class="block text-amber-200">
            {{ row.error }}
            <template v-if="row.unsure">
              Bài có thể đã lên rồi, xem Trang trước khi đăng lại.
            </template>
          </span>
        </span>
      </li>
    </ul>
  </section>
</template>

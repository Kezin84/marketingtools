<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { FileText, Loader2, Save, Send, Trash2 } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import ZaloGroupChooser from '@/components/zalo/ZaloGroupChooser.vue';
import ZaloPostList from '@/components/zalo/ZaloPostList.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import { useZaloStore } from '@/stores/zalo';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { MediaAttachment, PostTemplateDoc } from '@/types';
import { formatDuration, toOutreachFile } from '@/utils/outreachApi';
import { expandSpin } from '@/utils/spintax';
import { extractPlainText, renderTelegramHtmlSafe, sentLength } from '@/utils/telegramFormat';
import { toLocalDateTimeInput } from '@/utils/time';
import type { ZaloPostDetail, ZaloRepeat } from '@/utils/zaloApi';

/** Soạn một bài rồi gửi vào nhiều nhóm Zalo: gửi ngay, hẹn giờ hoặc lặp lại. */
const MAX_TEXT = 2000;
const GAPS = [
  { label: 'Nhanh', min: 10, max: 30 },
  { label: 'Vừa', min: 30, max: 90 },
  { label: 'Chậm', min: 120, max: 300 },
];
const REPEATS = [
  { id: 'none', label: 'Không lặp' },
  { id: 'daily', label: 'Mỗi ngày' },
  { id: 'days', label: 'Chọn thứ' },
  { id: 'hours', label: 'Mỗi vài giờ' },
] as const;
const DAYS = [
  { id: 1, label: 'T2' },
  { id: 2, label: 'T3' },
  { id: 3, label: 'T4' },
  { id: 4, label: 'T5' },
  { id: 5, label: 'T6' },
  { id: 6, label: 'T7' },
  { id: 0, label: 'CN' },
];

const store = useZaloPostsStore();
const zalo = useZaloStore();
const schedules = useSchedulesStore();
const auth = useAuthStore();
const toast = useToastStore();
const route = useRoute();
const tab = ref<'compose' | 'list'>(route.query.tab === 'list' ? 'list' : 'compose');
const draft = computed(() => store.draft);
const active = computed(() => store.posts.filter((p) => p.state !== 'done').length);

onMounted(() => {
  store.setViewing(true);
  if (zalo.loadState === 'idle') void zalo.load();
});
onBeforeUnmount(() => store.setViewing(false));

// ---- Bài mẫu ----
const templatesOpen = ref(false);
const templateSearch = ref('');
const templates = computed(() => {
  const q = templateSearch.value.trim().toLowerCase();
  return schedules.templates.filter(
    (t) => !q || `${t.title} ${extractPlainText(t.html)}`.toLowerCase().includes(q)
  );
});
function useTemplate(t: PostTemplateDoc): void {
  draft.value.html = t.html;
  draft.value.files = [...(t.attachments || [])];
  templatesOpen.value = false;
}
const savingName = ref<string | null>(null);
const saving = ref(false);
async function saveTemplate(): Promise<void> {
  const title = savingName.value?.trim();
  if (!title || saving.value) return;
  saving.value = true;
  try {
    await schedules.saveTemplate({
      title,
      category: 'Zalo',
      html: draft.value.html,
      attachments: draft.value.files,
      linkPreview: true,
      silent: false,
      invertMedia: false,
    });
    savingName.value = null;
    toast.success('Đã lưu bài mẫu');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

// ---- Xem trước ----
const pick = ref(0);
const hasSpin = computed(() => expandSpin(draft.value.html, { html: true, pick: () => 0 }) !== draft.value.html);
const preview = computed(() => {
  const date = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
  const name = (draft.value.targets[0]?.name || 'tên nhóm').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return renderTelegramHtmlSafe(
    expandSpin(draft.value.html, { html: true, pick: (o) => pick.value % o.length })
      .replace(/\{group_name\}/gi, () => name)
      .replace(/\{date\}/gi, date)
  );
});
const photos = computed(() => draft.value.files.filter((f) => f.kind === 'photo'));
const others = computed(() => draft.value.files.filter((f) => f.kind !== 'photo'));
const url = (f: MediaAttachment): string => buildUploadedMediaUrl(f.filename, auth.idToken || '');

// ---- Giờ gửi ----
function setSchedule(on: boolean): void {
  draft.value.scheduleOn = on;
  if (on && !draft.value.scheduleAt) {
    draft.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  }
}
const toggleDay = (d: number): void => {
  const { days } = draft.value;
  draft.value.days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
};
const repeat = computed<ZaloRepeat>(() => {
  const d = draft.value;
  if (d.repeat === 'daily') return { kind: 'days', days: [0, 1, 2, 3, 4, 5, 6] };
  if (d.repeat === 'days') return { kind: 'days', days: d.days };
  if (d.repeat === 'hours') return { kind: 'hours', hours: Number(d.hours) };
  return { kind: 'none' };
});
/** Nick có nhiều nhóm nhất quyết định gửi trong bao lâu, vì các nick gửi cùng lúc */
const duration = computed(() => {
  const per = new Map<string, number>();
  for (const t of draft.value.targets) per.set(t.account, (per.get(t.account) || 0) + 1);
  const seconds = (Math.max(0, ...per.values()) - 1) * ((Number(draft.value.minSec) + Number(draft.value.maxSec)) / 2);
  return seconds >= 60 ? formatDuration(seconds) : '';
});
const problem = computed(() => {
  const d = draft.value;
  if (!extractPlainText(d.html).trim() && !d.files.length) return 'Bài chưa có nội dung';
  if (sentLength(d.html) > MAX_TEXT) return `Nội dung tối đa ${MAX_TEXT} ký tự`;
  if (!d.targets.length) return 'Chưa chọn nhóm nào';
  const [min, max] = [Number(d.minSec), Number(d.maxSec)];
  if (!(min >= 3 && max >= min && max <= 3600)) return 'Giãn cách từ 3 tới 3600 giây, số sau không nhỏ hơn số trước';
  if (d.scheduleOn && !(new Date(d.scheduleAt).getTime() > Date.now())) return 'Chọn giờ hẹn sau lúc này';
  if (d.repeat === 'days' && !d.days.length) return 'Chọn ít nhất một ngày trong tuần';
  if (d.repeat === 'hours' && !(Number(d.hours) >= 1 && Number(d.hours) <= 72)) return 'Lặp lại mỗi 1 tới 72 giờ';
  return '';
});

const sending = ref(false);
async function submit(): Promise<void> {
  if (problem.value || sending.value) {
    if (problem.value) toast.info(problem.value);
    return;
  }
  const d = draft.value;
  sending.value = true;
  try {
    await store.save({
      ...(d.post ? { post: d.post } : {}),
      kind: 'post',
      html: d.html,
      files: d.files.map(toOutreachFile),
      targets: d.targets,
      minSec: Number(d.minSec),
      maxSec: Number(d.maxSec),
      startAt: d.scheduleOn ? new Date(d.scheduleAt).getTime() : 0,
      repeat: repeat.value,
    });
    toast.success(d.post ? 'Đã lưu thay đổi' : d.scheduleOn ? 'Đã hẹn giờ' : 'Đang gửi lần lượt vào các nhóm');
    store.clearDraft();
    tab.value = 'list';
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}
const kindOf = (mime: string): MediaAttachment['kind'] =>
  mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : 'document';
function edit(p: ZaloPostDetail, copy: boolean): void {
  const daily = p.repeat.kind === 'days' && p.repeat.days.length === 7;
  store.draft = {
    post: copy ? '' : p.id,
    html: p.html,
    files: p.files.map((f) => ({
      id: f.filename,
      filename: f.filename,
      originalName: f.name,
      mimeType: f.mimeType,
      size: 0,
      kind: kindOf(f.mimeType),
    })),
    targets: p.targets.map(({ account, chat, name }) => ({ account, chat, name })),
    minSec: p.minSec,
    maxSec: p.maxSec,
    scheduleOn: !copy,
    scheduleAt: copy ? '' : toLocalDateTimeInput(new Date(p.startAt)),
    repeat: copy || p.repeat.kind === 'none' ? 'none' : daily ? 'daily' : p.repeat.kind,
    days: p.repeat.kind === 'days' && !daily ? p.repeat.days : [],
    hours: p.repeat.kind === 'hours' ? p.repeat.hours : 3,
  };
  tab.value = 'compose';
}

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4';
const chip =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50';
const pillOf = (on: boolean): string =>
  `cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${on ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`;
const number =
  'w-20 rounded-xl border border-slate-700 bg-slate-950 px-2 py-2 text-center text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-7xl space-y-5">
      <header>
        <h1 class="flex items-center gap-2.5 text-lg font-bold text-white">
          <PlatformIcon name="zalo" class="h-6 w-6 shrink-0" /> Đăng bài Zalo
        </h1>
        <p class="mt-1 text-slate-400">Gửi một bài vào nhiều nhóm, gửi ngay, hẹn giờ hoặc lặp lại.</p>
      </header>

      <p v-if="store.loadState === 'idle'" class="flex items-center justify-center gap-2 py-16 text-slate-400">
        <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang kết nối điện thoại...
      </p>
      <div v-else-if="store.loadState !== 'ready'" :class="card">
        <p class="font-semibold text-white">
          {{ store.loadState === 'outdated' ? 'Worker trên điện thoại chưa có phần đăng bài Zalo' : 'Chưa kết nối được worker' }}
        </p>
        <p class="mt-1 text-slate-400">
          {{ store.loadState === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : store.loadError }}
        </p>
        <button type="button" :class="[chip, 'mt-3']" @click="store.load()">Thử lại</button>
      </div>

      <template v-else>
        <div role="tablist" aria-label="Mục" class="flex gap-1 rounded-xl bg-slate-900 p-1 font-semibold xl:hidden">
          <button
            v-for="t in [
              { id: 'compose' as const, label: 'Soạn bài' },
              { id: 'list' as const, label: 'Đã hẹn, đã gửi' },
            ]"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="tab === t.id"
            class="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 transition"
            :class="tab === t.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
            @click="tab = t.id"
          >
            {{ t.label }}
            <span v-if="t.id === 'list' && active" class="rounded-full bg-emerald-500 px-1.5 text-[10px] leading-4 text-slate-950">{{ active }}</span>
          </button>
        </div>

        <div class="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          <form class="min-w-0 space-y-4 xl:block" :class="{ hidden: tab !== 'compose' }" @submit.prevent="submit">
            <p
              v-if="draft.post"
              class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100"
            >
              Đang sửa một bài đã hẹn.
              <button type="button" class="cursor-pointer font-semibold underline" @click="store.clearDraft(true)">Bỏ sửa</button>
            </p>

            <section :class="card">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 class="font-bold text-white">Nội dung</h2>
                <div class="flex flex-wrap gap-1.5">
                  <button type="button" :aria-expanded="templatesOpen" :class="chip" @click="templatesOpen = !templatesOpen">
                    <FileText class="h-3.5 w-3.5" /> Bài mẫu {{ schedules.templates.length }}
                  </button>
                  <button
                    type="button"
                    :disabled="!draft.html.trim() && !draft.files.length"
                    :class="chip"
                    @click="savingName = savingName === null ? '' : null"
                  >
                    <Save class="h-3.5 w-3.5" /> Lưu mẫu
                  </button>
                  <button
                    v-if="draft.html || draft.files.length"
                    type="button"
                    :class="chip"
                    @click="((draft.html = ''), (draft.files = []))"
                  >
                    <Trash2 class="h-3.5 w-3.5" /> Xóa trắng
                  </button>
                </div>
              </div>
              <div v-if="savingName !== null" class="mb-3 flex gap-2">
                <input
                  v-model="savingName"
                  type="text"
                  maxlength="100"
                  placeholder="Tên bài mẫu"
                  aria-label="Tên bài mẫu"
                  class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
                  @keydown.enter.prevent="saveTemplate"
                />
                <button type="button" :disabled="!savingName.trim() || saving" :class="chip" @click="saveTemplate">Lưu</button>
              </div>
              <div v-if="templatesOpen" class="mb-3 rounded-xl border border-slate-800 bg-slate-950/60 p-2">
                <input
                  v-model="templateSearch"
                  type="search"
                  placeholder="Tìm bài mẫu..."
                  aria-label="Tìm bài mẫu"
                  class="w-full rounded-lg bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none lg:text-sm"
                />
                <p v-if="!templates.length" class="py-5 text-center text-xs text-slate-400">Chưa có bài mẫu nào.</p>
                <div class="mt-1 max-h-64 overflow-y-auto">
                  <button
                    v-for="t in templates"
                    :key="t.id"
                    type="button"
                    class="block w-full cursor-pointer rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    @click="useTemplate(t)"
                  >
                    <span class="block truncate font-semibold text-slate-100">{{ t.title }}</span>
                    <span class="block truncate text-xs text-slate-400">{{ extractPlainText(t.html) || `${t.attachments?.length || 0} ảnh, tệp` }}</span>
                  </button>
                </div>
              </div>

              <TelegramEditor
                v-model="draft.html"
                v-model:attachments="draft.files"
                zalo
                compact
                placeholder="Soạn bài đăng vào nhóm..."
              />

              <div v-if="draft.html.trim() || draft.files.length" class="mt-3 rounded-xl bg-slate-950/70 p-3">
                <div class="mb-2 flex items-center justify-between text-xs text-slate-400">
                  <span class="min-w-0 truncate">{{ draft.targets[0]?.name || 'Nhóm' }} sẽ nhận được</span>
                  <button v-if="hasSpin" type="button" class="shrink-0 cursor-pointer font-semibold hover:text-white" @click="pick++">
                    Câu khác
                  </button>
                </div>
                <div class="ml-auto w-fit max-w-[85%] overflow-hidden rounded-2xl bg-blue-600 text-white">
                  <div v-if="photos.length" class="grid gap-0.5" :class="photos.length === 1 ? 'grid-cols-1' : photos.length === 2 ? 'grid-cols-2' : 'grid-cols-3'">
                    <img
                      v-for="f in photos"
                      :key="f.id"
                      :src="url(f)"
                      :alt="f.originalName"
                      :class="photos.length === 1 ? 'max-h-64 w-full object-contain' : 'h-24 w-24 object-cover'"
                    />
                  </div>
                  <p v-for="f in others" :key="f.id" class="truncate px-3.5 pt-2 text-xs">📎 {{ f.originalName }}</p>
                  <!-- eslint-disable-next-line vue/no-v-html -->
                  <p v-if="draft.html.trim()" class="px-3.5 py-2 break-words whitespace-pre-wrap" v-html="preview" />
                </div>
              </div>
            </section>

            <section :class="card">
              <div class="mb-3 flex items-center justify-between gap-2">
                <h2 class="font-bold text-white">Gửi vào nhóm</h2>
                <button v-if="draft.targets.length" type="button" class="cursor-pointer text-xs font-semibold text-slate-400 hover:text-white" @click="draft.targets = []">
                  Bỏ chọn {{ draft.targets.length }} nhóm
                </button>
              </div>
              <ZaloGroupChooser v-model="draft.targets" class="h-[26rem]" />
            </section>

            <section :class="[card, 'space-y-4']">
              <h2 class="font-bold text-white">Thời gian</h2>
              <div class="flex flex-wrap items-center gap-3">
                <div role="group" aria-label="Thời điểm gửi" class="flex gap-0.5">
                  <button type="button" :aria-pressed="!draft.scheduleOn" :class="pillOf(!draft.scheduleOn)" @click="setSchedule(false)">Gửi ngay</button>
                  <button type="button" :aria-pressed="draft.scheduleOn" :class="pillOf(draft.scheduleOn)" @click="setSchedule(true)">Hẹn giờ</button>
                </div>
                <DateTimeInput24
                  v-if="draft.scheduleOn"
                  v-model="draft.scheduleAt"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 sm:w-72 lg:text-sm"
                />
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <div role="group" aria-label="Lặp lại" class="flex flex-wrap gap-0.5">
                  <button v-for="r in REPEATS" :key="r.id" type="button" :aria-pressed="draft.repeat === r.id" :class="pillOf(draft.repeat === r.id)" @click="draft.repeat = r.id">
                    {{ r.label }}
                  </button>
                </div>
                <div v-if="draft.repeat === 'days'" role="group" aria-label="Ngày trong tuần" class="flex gap-1">
                  <button
                    v-for="d in DAYS"
                    :key="d.id"
                    type="button"
                    :aria-pressed="draft.days.includes(d.id)"
                    class="h-9 w-9 cursor-pointer rounded-full text-xs font-semibold transition"
                    :class="draft.days.includes(d.id) ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'"
                    @click="toggleDay(d.id)"
                  >
                    {{ d.label }}
                  </button>
                </div>
                <label v-if="draft.repeat === 'hours'" class="flex items-center gap-2 text-slate-300">
                  Mỗi <input v-model.number="draft.hours" type="number" min="1" max="72" aria-label="Số giờ" :class="number" /> giờ
                </label>
              </div>
              <div class="flex flex-wrap items-center gap-2 text-slate-300">
                <span>Mỗi nhóm cách nhau</span>
                <input v-model.number="draft.minSec" type="number" min="3" max="3600" aria-label="Ít nhất bao nhiêu giây" :class="number" />
                <span>đến</span>
                <input v-model.number="draft.maxSec" type="number" min="3" max="3600" aria-label="Nhiều nhất bao nhiêu giây" :class="number" />
                <span>giây</span>
                <div class="flex gap-0.5">
                  <button
                    v-for="g in GAPS"
                    :key="g.label"
                    type="button"
                    :aria-pressed="draft.minSec === g.min && draft.maxSec === g.max"
                    :class="pillOf(draft.minSec === g.min && draft.maxSec === g.max)"
                    @click="((draft.minSec = g.min), (draft.maxSec = g.max))"
                  >
                    {{ g.label }}
                  </button>
                </div>
              </div>
            </section>

            <div class="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                :disabled="Boolean(problem) || sending"
                class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-50"
              >
                <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
                <Send v-else class="h-4 w-4" />
                {{ draft.post ? 'Lưu thay đổi' : draft.scheduleOn ? 'Hẹn giờ' : 'Gửi ngay' }}
                <template v-if="draft.targets.length">vào {{ draft.targets.length }} nhóm</template>
              </button>
              <p class="text-xs text-slate-400">
                {{ problem || (duration ? `Gửi hết khoảng ${duration}. Điện thoại chạy worker phải bật.` : 'Điện thoại chạy worker phải bật.') }}
              </p>
            </div>
          </form>
          <ZaloPostList class="min-w-0 xl:block" :class="{ hidden: tab !== 'list' }" @edit="edit" />
        </div>
      </template>
    </div>
  </div>
</template>

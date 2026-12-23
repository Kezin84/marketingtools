<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlertTriangle, ArrowLeft, CheckCheck, EyeOff, PenLine, RefreshCw, Search } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import {
  authorOf,
  NEW_COMMENT,
  useFacebookCommentsStore,
  type CommentThread,
} from '@/stores/facebookComments';
import { facebookPagePicture } from '@/utils/facebookApi';
import { formatShortTime } from '@/utils/time';

type Tab = 'waiting' | 'all' | 'hidden';
const TABS: Array<{ id: Tab; label: string; match: (t: CommentThread) => boolean }> = [
  { id: 'all', label: 'Tất cả', match: () => true },
  { id: 'waiting', label: 'Chưa trả lời', match: (t) => t.waiting },
  { id: 'hidden', label: 'Đang ẩn', match: (t) => t.comment.hidden },
];

const fb = useFacebookStore();
const store = useFacebookCommentsStore();
const confirm = useConfirmStore();

const pageId = ref('all');
const search = ref('');
const tab = ref<Tab>('all');

const inPage = computed(() =>
  store.focus
    ? store.threads
    : store.threads.filter((t) => pageId.value === 'all' || t.post.pageId === pageId.value)
);
const waiting = computed(() => inPage.value.filter((t) => t.waiting).length);
const visible = computed(() => {
  const needle = search.value.trim().toLowerCase();
  const match = TABS.find((t) => t.id === tab.value)!.match;
  return inPage.value.filter(
    (t) =>
      match(t) &&
      (!needle ||
        [t.comment, ...t.comment.replies].some((c) =>
          `${authorOf(c, t.post)} ${c.text}`.toLowerCase().includes(needle)
        ))
  );
});
const errorRows = computed(() =>
  fb.enabledPages
    .map((p) => ({ id: p.id, name: p.name, error: store.errors[p.id] }))
    .filter((x) => x.error)
);
const last = (t: CommentThread) => t.comment.replies.at(-1) || t.comment;
const reload = () => (store.focus ? store.loadFocus() : store.refresh());

async function doneAll(): Promise<void> {
  const ids = fb.enabledPages
    .map((p) => p.id)
    .filter((id) => pageId.value === 'all' || pageId.value === id);
  const ok = await confirm.ask({
    title: `Đánh dấu ${waiting.value} bình luận đã xử lý?`,
    message:
      'Chỉ bỏ số đếm trong TeleHub, không gửi gì lên Facebook. Bình luận mới sau lúc này vẫn hiện số.',
    confirmText: 'Đã xử lý hết',
  });
  if (ok) await store.markAllDone(ids);
}
</script>

<template>
  <section class="flex h-full min-h-0 w-full flex-col bg-slate-900/60">
    <header class="shrink-0 space-y-2.5 border-b border-slate-800/80 p-3">
      <div class="flex items-center justify-between gap-2">
        <h1 class="truncate text-sm font-bold text-white">Bình luận Facebook</h1>
        <div class="flex shrink-0">
          <button
            v-if="waiting && !store.focus"
            type="button"
            class="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
            title="Đánh dấu mọi bình luận đang thấy là đã xử lý"
            @click="doneAll"
          >
            <CheckCheck class="h-4 w-4" />Xử lý hết
          </button>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
            title="Tải lại"
            aria-label="Tải lại bình luận"
            @click="reload"
          >
            <RefreshCw
              class="h-4 w-4"
              :class="store.loading || store.focusLoading ? 'animate-spin' : ''"
            />
          </button>
        </div>
      </div>

      <div v-if="store.focus" class="rounded-xl border border-blue-500/30 bg-blue-500/10 p-2.5">
        <p class="text-[11px] font-semibold text-blue-300">{{ store.focus.post.pageName }}</p>
        <p class="mt-0.5 line-clamp-2 text-xs break-words text-slate-200">
          {{ store.focus.post.message || 'Bài đăng không có chữ' }}
        </p>
        <div class="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
            @click="store.clearFocus()"
          >
            <ArrowLeft class="h-3.5 w-3.5" />Mọi bài
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-white hover:bg-blue-500"
            @click="store.activeId = NEW_COMMENT"
          >
            <PenLine class="h-3.5 w-3.5" />Viết bình luận
          </button>
        </div>
      </div>
      <select
        v-else
        v-model="pageId"
        aria-label="Chọn Trang"
        class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-[13px] text-slate-100 outline-none focus:border-blue-500"
      >
        <option value="all">Tất cả Trang ({{ fb.enabledPages.length }})</option>
        <option v-for="p in fb.enabledPages" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>

      <label
        class="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 focus-within:border-blue-500"
      >
        <Search class="h-4 w-4 shrink-0 text-slate-500" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm tên, nội dung..."
          class="w-full min-w-0 bg-transparent text-[13px] text-slate-100 outline-none placeholder:text-slate-500"
        />
      </label>
      <div class="flex flex-wrap gap-1 text-[11px] font-medium">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="rounded-lg px-2.5 py-1 transition"
          :class="
            tab === t.id
              ? 'bg-sky-500 text-white'
              : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
          "
          :aria-pressed="tab === t.id"
          @click="tab = t.id"
        >
          {{ t.label }}{{ t.id === 'waiting' && waiting ? ` ${waiting}` : '' }}
        </button>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <div
        v-for="row in errorRows"
        :key="row.id"
        class="m-2 flex gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" />
        <p class="min-w-0 break-words"><b>{{ row.name }}:</b> {{ row.error }}</p>
      </div>

      <button
        v-for="t in visible"
        :key="t.comment.id"
        type="button"
        class="flex w-full items-start gap-3 border-b border-slate-800/60 px-3.5 py-3 text-left transition"
        :class="store.activeId === t.comment.id ? 'bg-sky-500/12' : 'hover:bg-slate-800/40'"
        @click="store.activeId = t.comment.id"
      >
        <span class="relative shrink-0">
          <FacebookAvatar
            :src="t.comment.fromPage ? facebookPagePicture(t.post.pageId) : ''"
            :name="authorOf(t.comment, t.post)"
          />
          <span
            v-if="!t.comment.fromPage"
            class="absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-slate-900"
          >
            <FacebookAvatar
              :src="facebookPagePicture(t.post.pageId)"
              :name="t.post.pageName"
              size="badge"
            />
          </span>
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center justify-between gap-1.5">
            <span class="flex min-w-0 items-center gap-1">
              <span class="truncate text-xs font-semibold text-white">{{
                authorOf(t.comment, t.post)
              }}</span>
              <EyeOff
                v-if="t.comment.hidden"
                class="h-3 w-3 shrink-0 text-slate-400"
                aria-label="Đang ẩn"
              />
            </span>
            <span class="shrink-0 text-[10px] text-slate-400">{{ formatShortTime(t.lastAt) }}</span>
          </span>
          <span class="mt-0.5 block truncate text-xs text-slate-200">{{
            t.comment.text || '[Ảnh hoặc nhãn dán]'
          }}</span>
          <span
            v-if="t.comment.replies.length"
            class="mt-0.5 block truncate text-[11px] text-slate-400"
          >
            ↳ <span :class="last(t).fromPage ? 'text-sky-400' : ''"
              >{{ last(t).fromPage ? 'Bạn' : authorOf(last(t), t.post) }}:</span
            >
            {{ last(t).text || '[Ảnh hoặc nhãn dán]' }}
          </span>
          <span class="mt-1 flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-[10px] text-slate-500">
              {{ t.post.pageName }} · {{ t.post.message || 'Bài không có chữ' }}
            </span>
            <span
              v-if="t.waiting"
              class="shrink-0 rounded-full bg-sky-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
              >Chưa rep</span
            >
          </span>
        </span>
      </button>

      <p v-if="visible.length === 0" class="p-6 text-center text-xs text-slate-400">
        {{
          store.loading || store.focusLoading
            ? 'Đang tải bình luận...'
            : search || tab !== 'all'
              ? 'Không có bình luận nào khớp.'
              : store.focus
                ? 'Bài này chưa có bình luận.'
                : 'Chưa có bình luận nào ở các bài gần đây.'
        }}
      </p>
      <button
        v-if="store.focus?.after"
        type="button"
        :disabled="store.focusLoading"
        class="m-3 w-[calc(100%-1.5rem)] rounded-xl border border-slate-700 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
        @click="store.loadFocus(true)"
      >
        Tải thêm bình luận cũ
      </button>
      <p
        v-else-if="!store.focus && visible.length > 0"
        class="p-4 text-center text-[11px] text-slate-500"
      >
        Đây là bình luận mới nhất ở các bài gần đây. Bài cũ hơn: vào Đăng bài, bấm Bình luận dưới bài.
      </p>
    </div>
  </section>
</template>

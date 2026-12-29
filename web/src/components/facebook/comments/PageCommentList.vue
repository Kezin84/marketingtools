<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowLeft, CheckCheck, Loader2, PenLine, RefreshCw } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import {
  authorOf,
  NEW_COMMENT,
  useFacebookCommentsStore,
  type CommentThread,
} from '@/stores/facebookComments';
import { timeAgo } from '@/utils/clock';
import { facebookPagePicture } from '@/utils/facebookApi';

/** Bình luận mới nhất dưới bài của các Trang */
type Tab = 'waiting' | 'all' | 'hidden';
const TABS: Array<{ id: Tab; label: string; match: (t: CommentThread) => boolean }> = [
  { id: 'all', label: 'Tất cả', match: () => true },
  { id: 'waiting', label: 'Chưa trả lời', match: (t) => t.waiting },
  { id: 'hidden', label: 'Đang ẩn', match: (t) => t.comment.hidden },
];

const fb = useFacebookStore();
const store = useFacebookCommentsStore();
const confirm = useConfirmStore();
const search = ref('');
const tab = ref<Tab>('all');

const scopeName = computed(
  () =>
    fb.commentEnabledPages.find((p) => p.id === store.pageId)?.name ||
    `${fb.commentEnabledPages.length} Trang`
);
const inPage = computed(() =>
  store.focus
    ? store.threads
    : store.threads.filter((t) => !store.pageId || t.post.pageId === store.pageId)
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
  fb.commentEnabledPages
    .map((p) => ({ id: p.id, name: p.name, error: store.errors[p.id] }))
    .filter((x) => x.error)
);
const busy = computed(() => store.loading || store.focusLoading);
const last = (t: CommentThread) => t.comment.replies.at(-1) || t.comment;
const lastText = (t: CommentThread): string => {
  const c = last(t);
  const text = c.text || '[Ảnh hoặc nhãn dán]';
  if (c === t.comment) return text;
  return `${c.fromPage ? 'Bạn' : authorOf(c, t.post)}: ${text}`;
};
const reload = () => (store.focus ? store.loadFocus() : store.refresh());

async function doneAll(): Promise<void> {
  const ids = fb.commentEnabledPages
    .map((p) => p.id)
    .filter((id) => !store.pageId || store.pageId === id);
  const ok = await confirm.ask({
    title: `Đánh dấu ${waiting.value} bình luận đã xử lý?`,
    message:
      'Chỉ bỏ số đếm trong SUPER SONAI, không gửi gì lên Facebook. Bình luận mới sau lúc này vẫn hiện số.',
    confirmText: 'Đã xử lý hết',
  });
  if (ok) await store.markAllDone(ids);
}
</script>

<template>
  <ListPane
    v-model:search="search"
    rail
    title="Bình luận"
    :sub="store.focus ? store.focus.post.pageName : scopeName"
    placeholder="Tìm tên, nội dung"
  >
    <template #lead><FacebookScopeLead :scope="store.scope" :name="scopeName" /></template>
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        title="Tải lại"
        aria-label="Tải lại bình luận"
        @click="reload"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="busy ? 'animate-spin' : ''" />
      </button>
      <MoreMenu
        :items="[
          {
            label: 'Đánh dấu đã xử lý hết',
            icon: CheckCheck,
            disabled: !waiting || Boolean(store.focus),
            run: () => void doneAll(),
          },
        ]"
      />
    </template>
    <template v-if="store.focus" #top>
      <div class="mx-3 mb-2.5 rounded-xl bg-white/6 px-3 py-2.5">
        <p class="line-clamp-2 text-[13px] break-words text-slate-200">
          {{ store.focus.post.message || 'Bài đăng không có chữ' }}
        </p>
        <div class="mt-2 flex flex-wrap gap-1.5">
          <button type="button" class="chip" @click="store.clearFocus()">
            <ArrowLeft class="h-3.5 w-3.5" /> Mọi bài
          </button>
          <button type="button" class="chip" @click="store.activeId = NEW_COMMENT">
            <PenLine class="h-3.5 w-3.5" /> Viết bình luận
          </button>
        </div>
      </div>
    </template>
    <template #filters>
      <div class="flex flex-wrap gap-1.5 px-3 pb-2.5">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="chip"
          :class="tab === t.id ? 'is-on' : ''"
          :aria-pressed="tab === t.id"
          @click="tab = t.id"
        >
          {{ t.label }}
          <span v-if="t.id === 'waiting' && waiting" class="tabular-nums">{{ waiting }}</span>
        </button>
      </div>
    </template>

    <p
      v-for="row in errorRows"
      :key="row.id"
      class="mx-1 mb-2 rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] break-words text-[#ffd685]"
    >
      <b>{{ row.name }}:</b> {{ row.error }}
    </p>
    <ListRow
      v-for="t in visible"
      :key="t.comment.id"
      :title="authorOf(t.comment, t.post)"
      :right="timeAgo(t.lastAt)"
      :on="store.activeId === t.comment.id"
      :count="t.waiting ? 1 : 0"
      @click="store.activeId = t.comment.id"
    >
      <template #lead>
        <span class="relative block">
          <FacebookAvatar
            :src="t.comment.fromPage ? facebookPagePicture(t.post.pageId) : ''"
            :name="authorOf(t.comment, t.post)"
            size="rail"
          />
          <span
            v-if="!t.comment.fromPage"
            class="absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-[#17212b]"
          >
            <FacebookAvatar
              :src="facebookPagePicture(t.post.pageId)"
              :name="t.post.pageName"
              size="badge"
            />
          </span>
        </span>
      </template>
      <template #sub>
        <span
          class="block truncate text-[13px]"
          :class="t.waiting ? 'text-white' : 'text-(--dim)'"
          >{{ lastText(t) }}</span
        >
        <span class="block truncate text-xs text-(--dim)">
          {{ t.comment.hidden ? 'Đang ẩn, ' : '' }}Bài: {{ t.post.message || 'không có chữ' }}
        </span>
      </template>
    </ListRow>
    <p v-if="!visible.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
      <Loader2 v-if="busy" class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
      <template v-else>{{
        search || tab !== 'all'
          ? 'Không có bình luận nào khớp.'
          : store.focus
            ? 'Bài này chưa có bình luận.'
            : 'Chưa có bình luận nào ở các bài gần đây.'
      }}</template>
    </p>
    <button
      v-if="store.focus?.after"
      type="button"
      class="pbtn mx-1 my-2 w-[calc(100%-0.5rem)]"
      :disabled="store.focusLoading"
      @click="store.loadFocus(true)"
    >
      Tải thêm bình luận cũ
    </button>
    <p v-else-if="!store.focus && visible.length" class="p-4 text-center text-xs text-[#7f8fa0]">
      Đây là bình luận ở các bài gần đây. Bài cũ hơn thì mở trang Đăng bài, bấm Bình luận dưới bài.
    </p>
  </ListPane>
</template>

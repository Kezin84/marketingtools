<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { FileText, RefreshCw } from 'lucide-vue-next';
import AccountSelect from '@/components/facebook/AccountSelect.vue';
import NickTick from '@/components/page/NickTick.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useGroupShareStore, type SharePost } from '@/stores/groupShare';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';
import { usePersonalCommentsStore } from '@/stores/personalComments';
import { timeAgo } from '@/utils/clock';
import type { AccountOption } from '@/utils/facebookRail';

/** Bảng chọn các bài sẽ share: bài của Trang, của nick, hoặc dán link. */
const emit = defineEmits<{ close: [] }>();
const SOURCE_KEY = 'telehub_group_share_source';
const store = useGroupShareStore();
const draft = useGroupShareDraftStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const posts = useFacebookPostsStore();
const walls = usePersonalCommentsStore();

/** all, page:ID hoặc nick:ID */
const pickedSource = ref(localStorage.getItem(SOURCE_KEY) || 'all');
/** Trang vừa tắt hoặc nick vừa xoá thì quay về mọi Trang */
const source = computed({
  get: () => {
    const id = pickedSource.value.slice(5);
    const list = pickedSource.value.startsWith('nick:') ? personal.accounts : fb.postEnabledPages;
    return list.some((x) => x.id === id) ? pickedSource.value : 'all';
  },
  set: (v) => {
    pickedSource.value = v;
    localStorage.setItem(SOURCE_KEY, v);
  },
});
const options = computed<AccountOption[]>(() => [
  { value: 'all', kind: 'all', id: '', name: `Tất cả Trang (${fb.postEnabledPages.length})` },
  ...fb.postEnabledPages.map(
    (p): AccountOption => ({ value: `page:${p.id}`, kind: 'page', id: p.id, name: p.name })
  ),
  ...draft.allAccs
    .filter((a) => !a.page)
    .map((a): AccountOption => ({ ...a.option, value: `nick:${a.id}` })),
]);
const nick = computed(() => (source.value.startsWith('nick:') ? source.value.slice(5) : ''));
const pages = computed(() =>
  fb.postEnabledPages
    .map((p) => p.id)
    .filter((id) => source.value === 'all' || source.value === `page:${id}`)
);
function load(): void {
  if (nick.value) void walls.load(nick.value);
  else if (pages.value.length) void posts.load('published', false, pages.value);
}
// Mở thẳng trang này thì danh sách Trang và nick về sau, phải chờ có mới tải bài được
watch(
  () => nick.value || pages.value.join(),
  (ids) => {
    if (ids) load();
  },
  { immediate: true }
);
const loading = computed(() =>
  nick.value ? Boolean(walls.busy[nick.value]) : posts.lists.published.loading
);
function reload(): void {
  if (nick.value) void walls.refresh(nick.value);
  else load();
}
const link = ref('');
async function addLink(): Promise<void> {
  if (link.value.trim() && (await walls.add(nick.value, link.value.trim()))) link.value = '';
}

interface Row extends Omit<SharePost, 'owner'> {
  /** Bài của Trang thì bỏ trống, tự ghép từ tên Trang */
  owner?: string;
  createdAt: number;
}
const rows = computed<Row[]>(() => {
  const id = nick.value;
  const list: Row[] = id
    ? (walls.walls[id]?.posts || []).map((p) => ({
        id: p.id,
        pageName: draft.nickLabel(id),
        owner: draft.nickLabel(id),
        message: p.text,
        permalink: p.url,
        createdAt: p.createdAt,
        picture: '',
      }))
    : pages.value.flatMap((page) => posts.lists.published.items[page] || []);
  return list
    .filter((p) => p.permalink)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 30);
});
const note = computed(() => {
  if (nick.value)
    return (
      walls.errors[nick.value] || 'Chưa có bài nào của nick này. Bấm tải lại, hoặc dán link bài.'
    );
  if (loading.value) return 'Đang tải bài của Trang';
  return (
    pages.value.map((id) => posts.lists.published.errors[id]).find(Boolean) ||
    'Các Trang đang bật chưa có bài nào.'
  );
});
const isPicked = (id: string): boolean => store.posts.some((p) => p.id === id);
</script>

<template>
  <SidePanel
    title="Chọn bài để share"
    :sub="store.posts.length ? `Đã chọn ${store.posts.length} bài` : 'Chọn được nhiều bài'"
    @close="emit('close')"
  >
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        title="Tải lại bài"
        aria-label="Tải lại bài"
        :disabled="loading"
        @click="reload"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="loading ? 'animate-spin' : ''" />
      </button>
    </template>
    <AccountSelect v-model="source" label="Acc có bài" :options="options" />
    <p v-if="nick" class="mt-1.5 text-[13px] text-[#93a3b4]">
      {{
        loading
          ? 'Đang đọc tường, có thể mất một phút.'
          : 'Bài của nick phải để Công khai thì người trong nhóm mới xem được.'
      }}
    </p>
    <form v-if="nick" class="mt-3 flex gap-2" @submit.prevent="addLink">
      <input
        v-model="link"
        type="text"
        inputmode="url"
        placeholder="Dán link bài của nick"
        aria-label="Link bài của nick"
        class="field"
      />
      <button type="submit" class="pbtn" :disabled="!link.trim() || loading">Thêm</button>
    </form>
    <ul v-if="rows.length" class="-mx-2 mt-3 space-y-0.5">
      <li
        v-for="p in rows"
        :key="p.id"
        class="flex cursor-pointer items-center gap-3 rounded-xl p-2 hover:bg-white/5"
        @click="store.toggle(p)"
      >
        <img
          v-if="p.picture"
          :src="p.picture"
          alt=""
          loading="lazy"
          referrerpolicy="no-referrer"
          class="h-12 w-12 shrink-0 rounded-xl object-cover"
        />
        <span
          v-else
          class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#42525f] text-white"
          ><FileText class="h-5 w-5"
        /></span>
        <span class="min-w-0 flex-1">
          <span class="line-clamp-2 break-words text-slate-100">{{
            p.message || 'Bài không có chữ'
          }}</span>
          <span class="mt-0.5 block truncate text-[13px] text-[#93a3b4]"
            >{{ p.pageName }}, {{ timeAgo(p.createdAt) }}</span
          >
        </span>
        <NickTick
          :on="isPicked(p.id)"
          :label="`Chọn bài ${p.message.slice(0, 40)}`"
          @flip="store.toggle(p)"
        />
      </li>
    </ul>
    <p v-else class="px-4 py-10 text-center text-[#93a3b4]">{{ note }}</p>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="emit('close')">
        {{ store.posts.length ? `Xong, ${store.posts.length} bài` : 'Xong' }}
      </button>
    </template>
  </SidePanel>
</template>

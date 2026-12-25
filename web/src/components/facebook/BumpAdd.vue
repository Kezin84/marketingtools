<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { FileText, Loader2, Plus, RefreshCw } from 'lucide-vue-next';
import AccountSelect from '@/components/facebook/AccountSelect.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalCommentsStore } from '@/stores/personalComments';
import type { AccountOption } from '@/utils/facebookRail';
import { formatRelativeTime } from '@/utils/time';

/** Chọn bài đã đăng để đưa vào danh sách up. */
const emit = defineEmits<{ added: [id: string] }>();

const store = useFacebookBumpStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const posts = useFacebookPostsStore();
const walls = usePersonalCommentsStore();
const messenger = useMessengerStore();

type Source = 'page' | 'nick' | 'link';
const TABS: Array<{ id: Source; label: string }> = [
  { id: 'page', label: 'Bài của Trang' },
  { id: 'nick', label: 'Bài của nick' },
  { id: 'link', label: 'Bài trong nhóm' },
];
const source = ref<Source>('page');
const pageId = ref('');
const nickId = ref('');
const link = ref('');
/** Bài đang được thêm */
const adding = ref('');

const pageOptions = computed<AccountOption[]>(() =>
  fb.enabledPages.map((p) => ({ value: p.id, kind: 'page', id: p.id, name: p.name }))
);
const nickOptions = computed<AccountOption[]>(() =>
  personal.accounts
    .filter((a) => a.hasCookie)
    .map((a) => ({ value: a.id, kind: 'nick', id: a.id, name: messenger.nickName(a.id) }))
);
watch(
  [pageOptions, nickOptions],
  ([pages, nicks]) => {
    if (!pages.some((p) => p.value === pageId.value)) pageId.value = pages[0]?.value || '';
    if (!nicks.some((n) => n.value === nickId.value)) nickId.value = nicks[0]?.value || '';
  },
  { immediate: true }
);
watch(
  [source, pageId, nickId],
  () => {
    if (source.value === 'page' && pageId.value)
      void posts.load('published', false, [pageId.value]);
    if (source.value === 'nick' && nickId.value) void walls.load(nickId.value);
  },
  { immediate: true }
);

const published = computed(() => posts.lists.published);
const loading = computed(() =>
  source.value === 'page' ? published.value.loading : Boolean(walls.busy[nickId.value])
);
interface Row {
  id: string;
  url: string;
  text: string;
  picture: string;
  createdAt: number;
  comments: number;
}
const rows = computed<Row[]>(() =>
  (source.value === 'page'
    ? (published.value.items[pageId.value] || []).map((p) => ({
        id: p.id,
        url: p.permalink,
        text: p.message,
        picture: p.picture,
        createdAt: p.createdAt,
        comments: p.comments,
      }))
    : (walls.walls[nickId.value]?.posts || []).map((p) => ({
        id: p.id,
        url: p.url,
        text: p.text,
        picture: '',
        createdAt: p.createdAt,
        comments: p.comments.length,
      }))
  ).filter((r) => r.url && !store.posts.some((p) => p.url === r.url))
);
const note = computed(() => {
  if (loading.value)
    return source.value === 'nick' ? 'Đang đọc tường, có thể mất một phút' : 'Đang tải bài';
  if (source.value === 'page') {
    if (!pageOptions.value.length) return 'Chưa nối Trang nào. Vào mục Trang & kết nối để nối.';
    return published.value.errors[pageId.value] || 'Không còn bài nào để thêm';
  }
  if (!nickOptions.value.length) return 'Chưa có nick cá nhân nào có cookie.';
  return walls.errors[nickId.value] || 'Chưa có bài nào. Bấm Tải bài để đọc tường nick này.';
});
function reload(): void {
  if (source.value === 'page') void posts.load('published', false, [pageId.value]);
  else void walls.refresh(nickId.value);
}

async function add(key: string, input: Parameters<typeof store.add>[0]): Promise<void> {
  adding.value = key;
  const post = await store.add(input);
  adding.value = '';
  if (!post) return;
  link.value = '';
  emit('added', post.id);
}
const addRow = (r: Row) =>
  add(
    r.id,
    source.value === 'page'
      ? { pageId: pageId.value, postId: r.id }
      : { nickId: nickId.value, url: r.url }
  );
const addLink = () => add('link', { nickId: nickId.value, url: link.value.trim() });

const label = 'mb-1.5 block text-xs font-medium text-slate-300';
const btn =
  'inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition disabled:cursor-default disabled:opacity-50';
</script>

<template>
  <section class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
    <div>
      <h2 class="text-base font-semibold text-white">Thêm bài cần up</h2>
      <p class="mt-0.5 text-xs text-slate-400">Chọn bài đã đăng của mình.</p>
    </div>
    <div
      class="grid grid-cols-3 gap-1 rounded-xl bg-slate-950 p-1"
      role="tablist"
      aria-label="Bài ở đâu"
    >
      <button
        v-for="t in TABS"
        :key="t.id"
        type="button"
        role="tab"
        :aria-selected="source === t.id"
        class="min-h-10 cursor-pointer rounded-lg px-1 text-xs font-semibold transition sm:text-sm"
        :class="source === t.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
        @click="source = t.id"
      >
        {{ t.label }}
      </button>
    </div>

    <form v-if="source === 'link'" class="space-y-4" @submit.prevent="addLink">
      <label class="block">
        <span :class="label">Link bài trong nhóm</span>
        <input
          v-model="link"
          type="url"
          inputmode="url"
          placeholder="https://www.facebook.com/groups/.../posts/..."
          class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
        />
      </label>
      <div>
        <p :class="label">Nick dùng để mở bài</p>
        <AccountSelect v-model="nickId" label="Nick dùng để mở bài" :options="nickOptions" />
        <p class="mt-1.5 text-xs text-slate-400">
          {{
            nickOptions.length
              ? 'Nick này phải ở trong nhóm.'
              : 'Chưa có nick cá nhân nào có cookie.'
          }}
        </p>
      </div>
      <button
        type="submit"
        :disabled="!link.trim() || !nickId || store.busy !== ''"
        :class="[btn, 'w-full bg-blue-600 text-white hover:bg-blue-500 sm:w-auto']"
      >
        <Loader2 v-if="adding === 'link'" class="h-4 w-4 animate-spin" />
        <Plus v-else class="h-4 w-4" />{{ adding === 'link' ? 'Đang mở bài' : 'Thêm bài' }}
      </button>
    </form>

    <template v-else>
      <div class="flex gap-2">
        <AccountSelect
          v-if="source === 'page'"
          v-model="pageId"
          class="min-w-0 flex-1"
          label="Trang có bài"
          :options="pageOptions"
        />
        <AccountSelect
          v-else
          v-model="nickId"
          class="min-w-0 flex-1"
          label="Nick có bài"
          :options="nickOptions"
        />
        <button
          type="button"
          :disabled="loading || !(source === 'page' ? pageId : nickId)"
          :class="[btn, 'border border-slate-700 text-slate-200 hover:bg-slate-800']"
          @click="reload"
        >
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />Tải bài
        </button>
      </div>
      <ul v-if="rows.length" class="space-y-1">
        <li
          v-for="r in rows"
          :key="r.id"
          class="flex items-center gap-3 rounded-xl p-2 hover:bg-slate-800/60"
        >
          <img
            v-if="r.picture"
            :src="r.picture"
            alt=""
            loading="lazy"
            referrerpolicy="no-referrer"
            class="h-14 w-14 shrink-0 rounded-lg object-cover"
          />
          <span
            v-else
            class="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-400"
            ><FileText class="h-5 w-5"
          /></span>
          <div class="min-w-0 flex-1">
            <p class="line-clamp-2 text-sm break-words text-slate-100">
              {{ r.text || 'Bài không có chữ' }}
            </p>
            <p class="mt-0.5 truncate text-xs text-slate-400">
              {{ formatRelativeTime(r.createdAt) }}, {{ r.comments }} bình luận
            </p>
          </div>
          <button
            type="button"
            :disabled="store.busy !== ''"
            :class="[btn, 'min-h-10 bg-blue-600 px-3 text-white hover:bg-blue-500']"
            :aria-label="`Thêm bài ${r.text.slice(0, 40)}`"
            @click="addRow(r)"
          >
            <Loader2 v-if="adding === r.id" class="h-4 w-4 animate-spin" />
            <Plus v-else class="h-4 w-4" />Thêm
          </button>
        </li>
      </ul>
      <p
        v-else
        class="rounded-xl border border-dashed border-slate-700 px-4 py-8 text-center text-xs text-slate-400"
      >
        {{ note }}
      </p>
    </template>
  </section>
</template>

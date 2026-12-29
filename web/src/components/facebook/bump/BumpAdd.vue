<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { FileText, Loader2, Plus, RefreshCw, TrendingUp } from 'lucide-vue-next';
import AccountSelect from '@/components/facebook/AccountSelect.vue';
import PageHead from '@/components/page/PageHead.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalCommentsStore } from '@/stores/personalComments';
import type { AccountOption } from '@/utils/facebookRail';
import { timeAgo } from '@/utils/clock';

/** Chọn bài đã đăng để đưa vào danh sách up. */
const props = defineProps<{ scope: string; back?: boolean }>();
const emit = defineEmits<{ added: [id: string]; back: [] }>();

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
// Đang chọn Trang hay nick nào ở cột bên trái thì lấy bài của acc đó
watch(
  () => props.scope,
  (scope) => {
    const id = scope.slice(5);
    if (scope.startsWith('page:')) [source.value, pageId.value] = ['page', id];
    if (scope.startsWith('nick:')) {
      if (source.value === 'page') source.value = 'nick';
      nickId.value = id;
    }
  },
  { immediate: true }
);
const link = ref('');
/** Bài đang được thêm */
const adding = ref('');

const pageOptions = computed<AccountOption[]>(() =>
  fb.postEnabledPages.map((p) => ({ value: p.id, kind: 'page', id: p.id, name: p.name }))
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
</script>

<template>
  <PageHead
    :back="back"
    title="Thêm bài cần up"
    sub="Chọn bài đã đăng của mình"
    @back="emit('back')"
  >
    <template #lead>
      <span class="rail-all"><TrendingUp class="h-1/2 w-1/2" /></span>
    </template>
  </PageHead>
  <div class="tg-chat-bg min-h-0 flex-1 overflow-y-auto p-3 text-sm lg:p-5">
    <section class="pcard mx-auto max-w-[620px] space-y-4">
      <SegTabs v-model="source" :tabs="TABS" label="Bài ở đâu" class="[&>button]:px-1.5" />

      <form v-if="source === 'link'" class="space-y-4" @submit.prevent="addLink">
        <label class="block">
          <span class="mb-1.5 block font-semibold text-white">Link bài trong nhóm</span>
          <input
            v-model="link"
            type="url"
            inputmode="url"
            placeholder="https://www.facebook.com/groups/"
            class="field"
          />
        </label>
        <div>
          <p class="mb-1.5 font-semibold text-white">Nick dùng để mở bài</p>
          <AccountSelect v-model="nickId" label="Nick dùng để mở bài" :options="nickOptions" />
          <p class="mt-1.5 text-[13px] text-[#93a3b4]">
            {{
              nickOptions.length
                ? 'Nick này phải ở trong nhóm.'
                : 'Chưa có nick cá nhân nào có cookie.'
            }}
          </p>
        </div>
        <button
          type="submit"
          class="pbtn is-main max-lg:w-full"
          :disabled="!link.trim() || !nickId || store.busy !== ''"
        >
          <Loader2 v-if="adding === 'link'" class="h-4 w-4 animate-spin" />
          <Plus v-else class="h-4 w-4" />{{ adding === 'link' ? 'Đang mở bài' : 'Thêm bài' }}
        </button>
      </form>

      <template v-else>
        <div class="flex items-center gap-2">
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
            class="pbtn"
            :disabled="loading || !(source === 'page' ? pageId : nickId)"
            @click="reload"
          >
            <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />Tải bài
          </button>
        </div>
        <ul v-if="rows.length" class="-mx-2 space-y-0.5">
          <li
            v-for="r in rows"
            :key="r.id"
            class="flex items-center gap-3 rounded-xl p-2 hover:bg-white/5"
          >
            <img
              v-if="r.picture"
              :src="r.picture"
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
            <div class="min-w-0 flex-1">
              <p class="line-clamp-2 break-words text-slate-100">
                {{ r.text || 'Bài không có chữ' }}
              </p>
              <p class="mt-0.5 truncate text-[13px] text-[#93a3b4]">
                {{ timeAgo(r.createdAt) }}, {{ r.comments }} bình luận
              </p>
            </div>
            <button
              type="button"
              class="pbtn is-main"
              :disabled="store.busy !== ''"
              :aria-label="`Thêm bài ${r.text.slice(0, 40)}`"
              @click="addRow(r)"
            >
              <Loader2 v-if="adding === r.id" class="h-4 w-4 animate-spin" />
              <Plus v-else class="h-4 w-4" />Thêm
            </button>
          </li>
        </ul>
        <p v-else class="px-4 py-10 text-center text-[#93a3b4]">{{ note }}</p>
      </template>
    </section>
  </div>
</template>

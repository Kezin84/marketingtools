<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  AlertTriangle,
  ChevronRight,
  Loader2,
  PencilLine,
  Search,
  UsersRound,
} from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useMessengerStore } from '@/stores/messenger';
import { timeAgo } from '@/utils/clock';
import { facebookPagePicture, type FacebookPost, type PersonalPost } from '@/utils/facebookApi';
import { nickTitle, pageTitle } from '@/utils/facebookPostView';
import type { GroupRun } from '@/utils/groupRunApi';
import { foldText } from '@/utils/listChips';
import type { PostView } from '@/utils/postView';

/** Bài đã đăng của các Trang và nick */
const props = defineProps<{
  posts: PersonalPost[];
  /** Các đợt đăng vào nhóm đã xong */
  groups: GroupRun[];
  now: number;
  /** Lần đăng gần nhất còn nơi lỗi */
  run: PostView | null;
}>();
const open = defineModel<string>('open', { required: true });
const emit = defineEmits<{ run: []; fresh: [] }>();
const store = useFacebookPostsStore();
const messenger = useMessengerStore();

const counts = (p: FacebookPost): string => `${p.reactions} thích, ${p.comments} bình luận`;
const rows = computed(() =>
  [
    ...store.visible('published').map((p) => ({
      id: `page:${p.id}`,
      owner: p.pageId,
      name: p.pageName,
      title: pageTitle(p),
      picture: p.picture,
      at: p.createdAt,
      right: counts(p),
      error: '',
    })),
    ...props.posts
      .filter((p) => p.state === 'done' || p.state === 'failed')
      .map((p) => ({
        id: `nick:${p.id}`,
        owner: p.accountId,
        name: messenger.nickName(p.accountId),
        title: nickTitle(p),
        picture: '',
        at: p.doneAt || p.at,
        right: '',
        error: p.state === 'failed' ? p.error : '',
      })),
    ...props.groups.map((r) => ({
      id: `groups:${r.id}`,
      owner: '',
      name: `${r.groupCount} nhóm`,
      title: r.name,
      picture: '',
      at: r.finishedAt,
      right: `${r.count.sent}/${r.count.total} lượt`,
      error: r.count.failed ? `${r.count.failed} lượt chưa đăng được` : '',
    })),
  ].sort((a, b) => b.at - a.at)
);
const search = ref('');
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return rows.value.filter((r) => !q || foldText(`${r.title} ${r.name}`).includes(q));
});
const loading = computed(() => store.lists.published.loading);
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto p-3 lg:p-4">
    <button
      v-if="run"
      type="button"
      class="mb-3 flex w-full cursor-pointer items-center gap-3 rounded-2xl bg-[#4a2024] px-4 py-3 text-left text-[#ffb4a8] hover:brightness-110"
      @click="emit('run')"
    >
      <AlertTriangle class="h-5 w-5 shrink-0" />
      <span class="min-w-0 flex-1">
        <b class="block text-white">Bài vừa rồi còn {{ run.count.failed }} nơi chưa đăng được</b>
        <span class="block truncate text-[13px]">{{ run.name }}</span>
      </span>
      <ChevronRight class="h-5 w-5 shrink-0" />
    </button>
    <label
      v-if="rows.length > 6"
      class="mb-3 flex h-[42px] max-w-md items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        placeholder="Tìm bài, Trang hoặc nick"
        aria-label="Tìm bài, Trang hoặc nick"
        class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-sm"
      />
    </label>
    <ul class="space-y-2.5" style="--av: 42px">
      <li v-for="r in shown" :key="r.id">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-3.5 rounded-2xl px-4 py-3 text-left"
          :class="open === r.id ? 'bg-[#223241]' : 'bg-[#17212b] hover:bg-[#1c2834]'"
          @click="open = r.id"
        >
          <FacebookAvatar
            v-if="r.id.startsWith('page:')"
            :src="facebookPagePicture(r.owner)"
            :name="r.name"
            size="rail"
          />
          <span v-else-if="r.id.startsWith('groups:')" class="rail-all"
            ><UsersRound class="h-1/2 w-1/2"
          /></span>
          <MessengerNickAvatar v-else :id="r.owner" size="rail" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[15px] font-bold text-white">{{ r.title }}</span>
            <span class="block truncate text-[13px] text-[#93a3b4]"
              >{{ r.name }}, {{ timeAgo(r.at) }}</span
            >
            <span v-if="r.error" class="block truncate text-[13px] text-[#ffb4a8]">{{
              r.error
            }}</span>
            <span v-else-if="r.right" class="block text-[13px] text-[#93a3b4] sm:hidden">{{
              r.right
            }}</span>
          </span>
          <span v-if="r.right" class="shrink-0 text-[13px] text-[#93a3b4] max-sm:hidden">{{
            r.right
          }}</span>
          <img
            v-if="r.picture"
            :src="r.picture"
            alt=""
            loading="lazy"
            referrerpolicy="no-referrer"
            class="h-11 w-11 shrink-0 rounded-xl object-cover"
          />
        </button>
      </li>
    </ul>
    <button
      v-if="shown.length && store.canLoadMore('published')"
      type="button"
      class="pbtn mt-3 w-full"
      :disabled="loading"
      @click="store.load('published', true)"
    >
      {{ loading ? 'Đang tải' : 'Tải thêm bài cũ' }}
    </button>
    <div v-if="!shown.length" class="py-16 text-center text-[#93a3b4]">
      <Loader2 v-if="loading" class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
      <p v-else>{{ search ? 'Không có bài nào khớp.' : 'Chưa có bài nào.' }}</p>
      <button
        v-if="!search && !loading"
        type="button"
        class="pbtn is-main mt-4"
        @click="emit('fresh')"
      >
        <PencilLine class="h-4 w-4" /> Soạn bài
      </button>
    </div>
  </div>
</template>

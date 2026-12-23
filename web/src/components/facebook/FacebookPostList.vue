<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CalendarClock,
  ExternalLink,
  Loader2,
  MessageCircle,
  Pencil,
  RefreshCw,
  Send,
  Share2,
  ThumbsUp,
  Trash2,
} from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPostsStore, type PostKind } from '@/stores/facebookPosts';
import { useToastStore } from '@/stores/toast';
import { facebookPagePicture, type FacebookPost } from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import { formatDateTimeVN, toLocalDateTimeInput } from '@/utils/time';

const LONG_TEXT = 280;

const props = defineProps<{ kind: PostKind }>();
const router = useRouter();
const fb = useFacebookStore();
const store = useFacebookPostsStore();
const comments = useFacebookCommentsStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const list = computed(() => store.lists[props.kind]);
const posts = computed(() => store.visible(props.kind));
const errors = computed(() =>
  fb.enabledPages
    .filter((p) => store.pageFilter === 'all' || store.pageFilter === p.id)
    .map((p) => ({ id: p.id, name: p.name, error: list.value.errors[p.id] }))
    .filter((x) => x.error)
);
const expanded = ref<Set<string>>(new Set());
const busyId = ref('');
const editing = ref<{ id: string; text: string; at: string } | null>(null);

// Đổi mục hoặc đổi Trang thì tải mới, danh sách cũ vẫn hiện trong lúc chờ
watch(
  () => [props.kind, store.pageFilter, fb.enabledPages.map((p) => p.id).join()],
  () => {
    editing.value = null;
    void store.load(props.kind);
  },
  { immediate: true }
);

function toggle(id: string): void {
  const next = new Set(expanded.value);
  if (!next.delete(id)) next.add(id);
  expanded.value = next;
}

async function run(post: FacebookPost, fn: () => Promise<boolean>, done: string): Promise<void> {
  if (busyId.value) return;
  busyId.value = post.id;
  try {
    if (await fn()) toast.success(done);
  } finally {
    busyId.value = '';
  }
}

function startEdit(post: FacebookPost): void {
  editing.value = {
    id: post.id,
    text: post.message,
    at: post.scheduledAt ? toLocalDateTimeInput(new Date(post.scheduledAt)) : '',
  };
}

async function saveEdit(post: FacebookPost): Promise<void> {
  const e = editing.value;
  if (!e) return;
  const at = post.scheduledAt && e.at ? new Date(e.at).getTime() : 0;
  // Ô giờ chỉ tính tới phút, nên so theo phút
  const moved = Boolean(at) && Math.floor(at / 60_000) !== Math.floor(post.scheduledAt / 60_000);
  const patch = {
    ...(e.text.trim() !== post.message ? { message: e.text.trim() } : {}),
    ...(moved ? { scheduleAt: at } : {}),
  };
  if (Object.keys(patch).length === 0) {
    editing.value = null;
    return;
  }
  await run(
    post,
    async () => {
      const ok = await store.update(post, patch);
      if (ok) editing.value = null;
      return ok;
    },
    'Đã lưu bài đăng'
  );
}

async function publishNow(post: FacebookPost): Promise<void> {
  const ok = await confirm.ask({
    title: 'Đăng bài này ngay?',
    message: `Bài sẽ lên Trang ${post.pageName} luôn, không chờ tới giờ hẹn.`,
    confirmText: 'Đăng ngay',
  });
  if (ok) await run(post, () => store.update(post, { publishNow: true }), 'Đã đăng bài');
}

async function remove(post: FacebookPost): Promise<void> {
  const ok = await confirm.ask({
    title: post.scheduledAt ? 'Hủy bài hẹn giờ này?' : 'Xóa bài đăng này?',
    message: post.scheduledAt
      ? `Bài sẽ không được đăng lên Trang ${post.pageName} nữa.`
      : `Bài và mọi bình luận bên dưới sẽ bị xóa khỏi Trang ${post.pageName}. Không lấy lại được.`,
    confirmText: post.scheduledAt ? 'Hủy bài' : 'Xóa bài',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (ok) await run(post, () => store.remove(post), 'Đã xóa bài');
}

function openComments(post: FacebookPost): void {
  comments.focusPost(post);
  void router.push('/facebook/comments');
}

const action =
  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50';
</script>

<template>
  <section class="space-y-3">
    <div class="flex items-center gap-2">
      <select
        v-model="store.pageFilter"
        aria-label="Lọc theo Trang"
        class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-[13px] text-slate-100 outline-none focus:border-blue-500"
      >
        <option value="all">Tất cả Trang ({{ fb.enabledPages.length }})</option>
        <option v-for="p in fb.enabledPages" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-700 text-slate-300 transition hover:bg-slate-800"
        title="Tải lại"
        aria-label="Tải lại bài đăng"
        @click="store.load(kind)"
      >
        <RefreshCw class="h-4 w-4" :class="list.loading ? 'animate-spin' : ''" />
      </button>
    </div>

    <div
      v-for="row in errors"
      :key="row.id"
      class="flex gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200"
    >
      <AlertTriangle class="h-4 w-4 shrink-0" />
      <p class="min-w-0 break-words"><b>{{ row.name }}:</b> {{ row.error }}</p>
    </div>

    <article
      v-for="post in posts"
      :key="post.id"
      class="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5"
    >
      <header class="flex items-center gap-2.5">
        <FacebookAvatar :src="facebookPagePicture(post.pageId)" :name="post.pageName" size="sm" />
        <div class="min-w-0">
          <p class="truncate text-[13px] font-semibold text-white">{{ post.pageName }}</p>
          <p
            class="flex items-center gap-1 text-[11px]"
            :class="post.scheduledAt ? 'text-amber-300' : 'text-slate-400'"
          >
            <CalendarClock v-if="post.scheduledAt" class="h-3 w-3" />
            {{ post.scheduledAt ? 'Sẽ đăng ' : '' }}{{ formatDateTimeVN(post.scheduledAt || post.createdAt) }}
          </p>
        </div>
      </header>

      <form v-if="editing?.id === post.id" class="mt-3 space-y-2" @submit.prevent="saveEdit(post)">
        <textarea
          v-model="editing.text"
          rows="6"
          aria-label="Sửa nội dung bài đăng"
          class="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
        />
        <DateTimeInput24
          v-if="post.scheduledAt"
          v-model="editing.at"
          class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 lg:text-sm"
        />
        <p v-else class="text-xs text-slate-400">
          Facebook chỉ cho sửa bài đã đăng từ TeleHub.
        </p>
        <div class="flex gap-2">
          <button
            type="submit"
            :disabled="Boolean(busyId)"
            class="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            Lưu
          </button>
          <button type="button" :class="action" @click="editing = null">Bỏ qua</button>
        </div>
      </form>
      <template v-else>
        <!-- eslint-disable vue/no-v-html -->
        <p
          v-if="post.message"
          class="mt-2.5 text-sm break-words whitespace-pre-wrap text-slate-200 [&_a]:text-sky-400 [&_a]:underline"
          :class="post.message.length > LONG_TEXT && !expanded.has(post.id) ? 'line-clamp-4' : ''"
          v-html="renderFacebookText(post.message)"
        />
        <button
          v-if="post.message.length > LONG_TEXT"
          type="button"
          class="mt-1 text-xs font-semibold text-sky-400 hover:text-sky-300"
          @click="toggle(post.id)"
        >
          {{ expanded.has(post.id) ? 'Thu gọn' : 'Xem hết' }}
        </button>
        <img
          v-if="post.picture"
          :src="post.picture"
          alt="Ảnh trong bài"
          loading="lazy"
          referrerpolicy="no-referrer"
          class="mt-2.5 max-h-72 rounded-xl object-contain"
        />
      </template>

      <div v-if="!post.scheduledAt" class="mt-2.5 flex gap-4 text-xs text-slate-400">
        <span class="flex items-center gap-1" title="Cảm xúc"
          ><ThumbsUp class="h-3.5 w-3.5" />{{ post.reactions }}</span
        >
        <span class="flex items-center gap-1" title="Bình luận"
          ><MessageCircle class="h-3.5 w-3.5" />{{ post.comments }}</span
        >
        <span class="flex items-center gap-1" title="Chia sẻ"
          ><Share2 class="h-3.5 w-3.5" />{{ post.shares }}</span
        >
      </div>

      <footer
        v-if="editing?.id !== post.id"
        class="mt-2 -mb-1 flex flex-wrap items-center gap-x-1 border-t border-slate-800 pt-1.5"
      >
        <button v-if="!post.scheduledAt" type="button" :class="action" @click="openComments(post)">
          <MessageCircle class="h-3.5 w-3.5" />Bình luận
        </button>
        <button
          v-else
          type="button"
          :disabled="Boolean(busyId)"
          :class="action"
          @click="publishNow(post)"
        >
          <Send class="h-3.5 w-3.5" />Đăng ngay
        </button>
        <button type="button" :disabled="Boolean(busyId)" :class="action" @click="startEdit(post)">
          <Pencil class="h-3.5 w-3.5" />{{ post.scheduledAt ? 'Sửa, đổi giờ' : 'Sửa' }}
        </button>
        <a
          v-if="post.permalink && !post.scheduledAt"
          :href="post.permalink"
          target="_blank"
          rel="noopener noreferrer"
          :class="action"
        >
          <ExternalLink class="h-3.5 w-3.5" />Mở trên Facebook
        </a>
        <button
          type="button"
          :disabled="Boolean(busyId)"
          :class="[action, 'text-rose-300 hover:text-rose-200']"
          @click="remove(post)"
        >
          <Loader2 v-if="busyId === post.id" class="h-3.5 w-3.5 animate-spin" />
          <Trash2 v-else class="h-3.5 w-3.5" />{{ post.scheduledAt ? 'Hủy bài' : 'Xóa' }}
        </button>
      </footer>
    </article>

    <p v-if="posts.length === 0" class="py-10 text-center text-sm text-slate-400">
      {{
        list.loading
          ? 'Đang tải bài đăng...'
          : kind === 'scheduled'
            ? 'Chưa có bài nào đang hẹn giờ.'
            : 'Chưa có bài đăng nào.'
      }}
    </p>
    <button
      v-if="store.canLoadMore(kind)"
      type="button"
      :disabled="list.loading"
      class="w-full rounded-xl border border-slate-700 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
      @click="store.load(kind, true)"
    >
      {{ list.loading ? 'Đang tải...' : 'Tải thêm bài cũ' }}
    </button>
  </section>
</template>

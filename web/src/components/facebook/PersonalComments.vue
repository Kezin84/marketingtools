<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AlertTriangle, ExternalLink, ImagePlus, Link2, Loader2, RefreshCw, Reply, Send } from 'lucide-vue-next';
import CommentPhoto from '@/components/facebook/CommentPhoto.vue';
import CommentScopePicker from '@/components/facebook/CommentScopePicker.vue';
import { useFacebookStore } from '@/stores/facebook';
import { threadsOf, usePersonalCommentsStore } from '@/stores/personalComments';
import { useToastStore } from '@/stores/toast';
import type { PersonalComment, PersonalWallPost } from '@/utils/facebookApi';
import { formatDateTimeVN } from '@/utils/time';

const props = defineProps<{ accountId: string }>();

const store = usePersonalCommentsStore();
const fb = useFacebookStore();
const toast = useToastStore();
const link = ref('');
const photo = ref<File | null>(null);
/** Đang mở ô trả lời của bình luận hoặc bài nào */
const replying = ref('');
const waitingOnly = ref(false);

const wall = computed(() => store.walls[props.accountId]);
const busy = computed(() => store.busy[props.accountId] || '');

watch(
  () => props.accountId,
  (id) => {
    replying.value = '';
    void store.load(id);
  },
  { immediate: true }
);

watch(replying, () => (photo.value = null));

/** true = đã nhận một tệp ảnh */
function choosePhoto(files: FileList | null | undefined): boolean {
  const file = [...(files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) return false;
  if (fb.extrasOutdated) toast.error('Cài gói worker mới (v25) để gửi ảnh bằng nick');
  else photo.value = file;
  return true;
}
function pickPhoto(e: Event): void {
  const input = e.target as HTMLInputElement;
  choosePhoto(input.files);
  input.value = '';
}
function onPaste(e: ClipboardEvent): void {
  if (choosePhoto(e.clipboardData?.files)) e.preventDefault();
}

const posts = computed(() =>
  (wall.value?.posts || [])
    .map((post) => {
      const threads = threadsOf(post);
      return {
        post,
        waiting: threads.filter((t) => t.waiting).length,
        threads: waitingOnly.value ? threads.filter((t) => t.waiting) : threads,
      };
    })
    .filter((x) => !waitingOnly.value || x.threads.length > 0)
);
const waitingCount = computed(() => posts.value.reduce((sum, x) => sum + x.waiting, 0));

async function addLink(): Promise<void> {
  if (link.value.trim() && (await store.add(props.accountId, link.value.trim()))) link.value = '';
}
async function send(post: PersonalWallPost, comment: PersonalComment): Promise<void> {
  if (await store.reply(props.accountId, post.id, comment.id, photo.value)) replying.value = '';
}
function onKeydown(e: KeyboardEvent, post: PersonalWallPost, comment: PersonalComment): void {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  if (window.matchMedia('(pointer: coarse)').matches) return;
  e.preventDefault();
  void send(post, comment);
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-3">
    <section class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
      <CommentScopePicker />
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          :disabled="Boolean(busy)"
          class="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          @click="store.refresh(accountId)"
        >
          <RefreshCw class="h-4 w-4" :class="busy === 'refresh' ? 'animate-spin' : ''" />
          {{ busy === 'refresh' ? 'Đang đọc, chờ chừng nửa phút...' : 'Đọc bình luận mới' }}
        </button>
        <button
          type="button"
          class="rounded-xl px-3 py-2.5 text-xs font-semibold"
          :class="waitingOnly ? 'bg-sky-500/20 text-sky-300' : 'text-slate-300 hover:bg-slate-800'"
          :aria-pressed="waitingOnly"
          @click="waitingOnly = !waitingOnly"
        >
          Chưa rep{{ waitingCount ? ` ${waitingCount}` : '' }}
        </button>
        <span v-if="wall?.readAt" class="text-[11px] text-slate-500">
          Đọc lúc {{ formatDateTimeVN(wall.readAt) }}
        </span>
      </div>

      <form class="flex gap-2" @submit.prevent="addLink">
        <label class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 focus-within:border-blue-500">
          <Link2 class="h-4 w-4 shrink-0 text-slate-500" />
          <input
            v-model="link"
            type="text"
            inputmode="url"
            placeholder="Thiếu bài nào thì dán link bài đó"
            aria-label="Link bài viết của nick"
            class="w-full min-w-0 bg-transparent py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-xs"
          />
        </label>
        <button
          type="submit"
          :disabled="!link.trim() || Boolean(busy)"
          class="shrink-0 rounded-xl border border-slate-700 px-3.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
        >
          {{ busy === 'add' ? 'Đang đọc...' : 'Thêm' }}
        </button>
      </form>
      <p class="text-[11px] leading-relaxed text-slate-500">
        SUPER SONAI chỉ mở Facebook khi bấm đọc, không tự quét và không báo bình luận mới. Mỗi lần đọc
        tối đa 5 bài gần nhất, bài nhiều bình luận có thể chỉ thấy một phần.
      </p>
    </section>

    <p v-if="store.errors[accountId]" class="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
      {{
        store.outdated
          ? 'Worker trên điện thoại chưa có phần bình luận nick cá nhân. Cài gói cập nhật mới rồi mở lại.'
          : store.errors[accountId]
      }}
    </p>
    <p v-else-if="wall && posts.length === 0" class="rounded-2xl border border-slate-800 p-6 text-center text-xs text-slate-400">
      {{ waitingOnly ? 'Không có bình luận nào chờ trả lời.' : 'Chưa có bài nào. Bấm "Đọc bình luận mới".' }}
    </p>

    <article
      v-for="{ post, threads, waiting } in posts"
      :key="post.id"
      class="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5"
    >
      <header class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <p class="line-clamp-2 text-sm font-semibold break-words whitespace-pre-line text-white">
            {{ post.text || '[Bài không có chữ]' }}
          </p>
          <p class="mt-0.5 text-[11px] text-slate-400">
            {{ formatDateTimeVN(post.createdAt) }} · {{ post.comments.length }} bình luận
            <span v-if="waiting" class="font-semibold text-red-300"> · {{ waiting }} chưa rep</span>
          </p>
        </div>
        <button
          type="button"
          :disabled="Boolean(busy)"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-50"
          title="Đọc lại bài này"
          aria-label="Đọc lại bài này"
          @click="store.reload(accountId, post.id)"
        >
          <RefreshCw class="h-4 w-4" :class="busy === post.id ? 'animate-spin' : ''" />
        </button>
        <a
          :href="post.url"
          target="_blank"
          rel="noopener noreferrer"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
          title="Mở trên Facebook"
          aria-label="Mở trên Facebook"
        >
          <ExternalLink class="h-4 w-4" />
        </a>
      </header>
      <p v-if="post.error" class="mt-2 flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
        <AlertTriangle class="h-4 w-4 shrink-0" /> {{ post.error }}
      </p>

      <ul v-if="threads.length" class="mt-3 space-y-3">
        <li v-for="t in threads" :key="t.comment.id">
          <div
            v-for="c in [t.comment, ...t.replies]"
            :key="c.id"
            class="mt-1.5 rounded-xl px-3 py-2"
            :class="[c === t.comment ? '' : 'ml-6', c.mine ? 'bg-sky-500/10' : 'bg-slate-950/70']"
          >
            <p class="flex items-center gap-2 text-[11px]">
              <b class="truncate text-slate-100">{{ c.mine ? 'Bạn' : c.authorName || 'Người dùng Facebook' }}</b>
              <span class="shrink-0 text-slate-500">{{ formatDateTimeVN(c.createdAt) }}</span>
              <span v-if="c === t.comment && t.waiting" class="ml-auto shrink-0 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-300">
                Chưa rep
              </span>
            </p>
            <p class="mt-0.5 text-xs break-words whitespace-pre-line text-slate-200">
              {{ c.text }}<span v-if="c.hasMedia" class="text-slate-400"> [Ảnh hoặc nhãn dán]</span>
            </p>
          </div>
          <button
            v-if="t.comment.feedbackId && replying !== t.comment.id"
            type="button"
            class="mt-1 ml-1 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-slate-800 hover:text-white"
            @click="replying = t.comment.id"
          >
            <Reply class="h-3.5 w-3.5" /> Trả lời
          </button>
          <form v-if="replying === t.comment.id" class="mt-2 ml-6" @submit.prevent="send(post, t.comment)">
            <CommentPhoto v-model="photo" />
            <div class="flex items-end gap-2">
              <label
                class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-sky-400"
                title="Kèm một ảnh (tối đa 10 MB)"
              >
                <ImagePlus class="h-4.5 w-4.5" />
                <input type="file" accept="image/*" class="sr-only" aria-label="Kèm ảnh" @change="pickPhoto" />
              </label>
              <textarea
                data-spin="one"
                v-model="store.drafts[t.comment.id]"
                rows="2"
                :aria-label="`Trả lời ${t.comment.authorName}`"
                :placeholder="`Trả lời ${t.comment.authorName}...`"
                class="min-w-0 flex-1 resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-xs"
                @keydown="onKeydown($event, post, t.comment)"
                @paste="onPaste"
              />
              <button
                type="submit"
                :disabled="Boolean(busy) || (!photo && !(store.drafts[t.comment.id] || '').trim())"
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50"
                aria-label="Gửi trả lời"
              >
                <Loader2 v-if="busy === `reply_${t.comment.id}`" class="h-4 w-4 animate-spin" />
                <Send v-else class="h-4 w-4" />
              </button>
            </div>
          </form>
        </li>
      </ul>
    </article>
  </div>
</template>

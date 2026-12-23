<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  ArrowLeft,
  CheckCheck,
  ExternalLink,
  ImagePlus,
  Loader2,
  MessageCircle,
  Send,
  X,
} from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import { useConfirmStore } from '@/stores/confirm';
import { authorOf, NEW_COMMENT, useFacebookCommentsStore } from '@/stores/facebookComments';
import { useToastStore } from '@/stores/toast';
import {
  facebookPagePicture,
  type FacebookComment,
  type FacebookCommentAction,
} from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import { insertAtCursor } from '@/utils/insertText';
import { formatDateTimeVN } from '@/utils/time';

const MAX_PUBLIC = 8000;
const MAX_PRIVATE = 2000;
const PRIVATE_WINDOW_MS = 7 * 24 * 60 * 60_000;

const store = useFacebookCommentsStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const inputRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const photo = ref<File | null>(null);
const photoUrl = ref('');
const privateTo = ref<FacebookComment | null>(null);
const editing = ref<{ id: string; text: string } | null>(null);
const busyId = ref('');

const post = computed(() => store.activePost);
const thread = computed(() => store.activeThread);
const writingNew = computed(() => store.activeId === NEW_COMMENT);
const comments = computed(() =>
  thread.value ? [thread.value.comment, ...thread.value.comment.replies] : []
);
const draft = computed({
  get: () => (store.activeId ? store.drafts[store.activeId] || '' : ''),
  set: (v: string) => {
    if (store.activeId) store.drafts = { ...store.drafts, [store.activeId]: v };
  },
});
const max = computed(() => (privateTo.value ? MAX_PRIVATE : MAX_PUBLIC));
const length = computed(() => draft.value.trim().length);
const canSend = computed(
  () => !store.sending && length.value <= max.value && (length.value > 0 || Boolean(photo.value))
);

function setPhoto(file: File | null): void {
  if (photoUrl.value) URL.revokeObjectURL(photoUrl.value);
  photo.value = file;
  photoUrl.value = file ? URL.createObjectURL(file) : '';
}
watch(
  () => store.activeId,
  () => {
    setPhoto(null);
    privateTo.value = null;
    editing.value = null;
  }
);
onBeforeUnmount(() => setPhoto(null));

function choosePhoto(files: FileList | undefined | null): boolean {
  const file = [...(files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) return false;
  if (privateTo.value) toast.error('Nhắn riêng lần đầu chỉ gửi được chữ');
  else setPhoto(file);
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

function startPrivate(c: FacebookComment): void {
  setPhoto(null);
  privateTo.value = c;
  void nextTick(() => inputRef.value?.focus());
}
const canPrivate = (c: FacebookComment): boolean =>
  !c.fromPage && c.canPrivateReply && Date.now() - c.createdAt < PRIVATE_WINDOW_MS;

async function submit(): Promise<void> {
  if (!canSend.value) return;
  const from = store.activeId;
  if (!(await store.submit(photo.value, privateTo.value))) return;
  if (store.activeId !== from) return;
  setPhoto(null);
  privateTo.value = null;
}
function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  // Điện thoại: Enter là xuống dòng như mọi ô chat khác
  if (!window.matchMedia('(min-width: 1024px)').matches) return;
  e.preventDefault();
  void submit();
}

async function act(c: FacebookComment, action: FacebookCommentAction, text = ''): Promise<boolean> {
  if (!post.value || busyId.value) return false;
  busyId.value = c.id;
  try {
    return await store.act(post.value.pageId, c, action, text);
  } finally {
    busyId.value = '';
  }
}
async function saveEdit(c: FacebookComment): Promise<void> {
  const text = editing.value?.text.trim();
  if (text && (await act(c, 'edit', text))) editing.value = null;
}
async function remove(c: FacebookComment): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xóa bình luận này?',
    message: c.fromPage
      ? 'Bình luận của Trang sẽ mất khỏi bài đăng.'
      : 'Bình luận của khách và các câu trả lời bên dưới sẽ mất khỏi bài. Không muốn mất thì chọn Ẩn.',
    confirmText: 'Xóa',
    variant: 'danger',
  });
  if (ok && (await act(c, 'delete'))) toast.success('Đã xóa bình luận');
}

const link =
  'rounded px-1 py-1.5 font-semibold text-slate-400 transition hover:text-white disabled:opacity-50';
</script>

<template>
  <section v-if="post && (thread || writingNew)" class="flex h-full min-h-0 w-full flex-col bg-slate-950">
    <header
      class="flex shrink-0 items-center gap-2.5 border-b border-slate-800 bg-slate-900/80 px-3 py-2.5"
    >
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800 lg:hidden"
        aria-label="Quay lại danh sách"
        @click="store.activeId = null"
      >
        <ArrowLeft class="h-5 w-5" />
      </button>
      <img
        v-if="post.picture"
        :src="post.picture"
        alt=""
        referrerpolicy="no-referrer"
        class="h-10 w-10 shrink-0 rounded-lg object-cover"
      />
      <FacebookAvatar v-else :src="facebookPagePicture(post.pageId)" :name="post.pageName" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13px] font-bold text-white">{{ post.pageName }}</p>
        <p class="truncate text-xs text-slate-400">{{ post.message || 'Bài đăng không có chữ' }}</p>
      </div>
      <button
        v-if="thread?.waiting"
        type="button"
        class="flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-emerald-300 hover:bg-slate-800"
        title="Không cần trả lời, bỏ khỏi mục Chưa trả lời"
        @click="store.markDone(thread, true)"
      >
        <CheckCheck class="h-4 w-4" />Đã xử lý
      </button>
      <a
        v-if="post.permalink"
        :href="post.permalink"
        target="_blank"
        rel="noopener noreferrer"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-slate-800"
        title="Mở bài trên Facebook"
        aria-label="Mở bài trên Facebook"
      >
        <ExternalLink class="h-4 w-4" />
      </a>
    </header>

    <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 lg:p-5">
      <p v-if="writingNew" class="py-8 text-center text-sm text-slate-400">
        Bình luận mới dưới bài này, với tên Trang {{ post.pageName }}.
      </p>
      <article
        v-for="(c, i) in comments"
        :key="c.id"
        class="flex max-w-3xl gap-2.5"
        :class="i > 0 ? 'ml-8 lg:ml-12' : ''"
      >
        <FacebookAvatar
          :src="c.fromPage ? facebookPagePicture(post.pageId) : ''"
          :name="authorOf(c, post)"
          size="sm"
        />
        <div class="min-w-0">
          <form v-if="editing?.id === c.id" class="space-y-2" @submit.prevent="saveEdit(c)">
            <textarea
              v-model="editing.text"
              rows="3"
              aria-label="Sửa bình luận"
              class="w-full min-w-60 resize-y rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
            />
            <div class="flex gap-2 text-xs">
              <button
                type="submit"
                class="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
              >
                Lưu
              </button>
              <button type="button" :class="link" @click="editing = null">Bỏ qua</button>
            </div>
          </form>
          <template v-else>
            <div
              class="inline-block max-w-full rounded-2xl px-3 py-2"
              :class="[c.fromPage ? 'bg-sky-600/25' : 'bg-slate-800', c.hidden ? 'opacity-60' : '']"
            >
              <p class="text-xs font-bold text-white">{{ authorOf(c, post) }}</p>
              <p
                v-if="c.text"
                class="mt-0.5 text-sm break-words whitespace-pre-wrap text-slate-100 [&_a]:text-sky-400 [&_a]:underline"
                v-html="renderFacebookText(c.text)"
              />
              <a
                v-if="c.image"
                :href="c.image"
                target="_blank"
                rel="noopener noreferrer"
                class="mt-1.5 block"
              >
                <img
                  :src="c.image"
                  alt="Ảnh trong bình luận"
                  referrerpolicy="no-referrer"
                  class="max-h-56 rounded-xl"
                />
              </a>
              <p v-if="!c.text && !c.image" class="mt-0.5 text-sm text-slate-400">
                [Ảnh hoặc nhãn dán]
              </p>
            </div>
            <div class="mt-0.5 flex flex-wrap items-center gap-x-2 px-1 text-[11px] text-slate-500">
              <span>{{ formatDateTimeVN(c.createdAt) }}</span>
              <span v-if="c.likes">👍 {{ c.likes }}</span>
              <span v-if="c.hidden" class="font-semibold text-amber-300">Đang ẩn</span>
              <Loader2 v-if="busyId === c.id" class="h-3 w-3 animate-spin" />
              <button
                type="button"
                :class="[link, c.likedByPage ? 'text-sky-400' : '']"
                @click="act(c, c.likedByPage ? 'unlike' : 'like')"
              >
                {{ c.likedByPage ? 'Đã thích' : 'Thích' }}
              </button>
              <button type="button" :class="link" @click="privateTo = null; inputRef?.focus()">
                Trả lời
              </button>
              <button v-if="canPrivate(c)" type="button" :class="link" @click="startPrivate(c)">
                Nhắn riêng
              </button>
              <button
                v-if="!c.fromPage"
                type="button"
                :class="link"
                :title="
                  c.hidden ? '' : 'Chỉ người viết và bạn bè của họ còn thấy, họ không được báo'
                "
                @click="act(c, c.hidden ? 'unhide' : 'hide')"
              >
                {{ c.hidden ? 'Bỏ ẩn' : 'Ẩn' }}
              </button>
              <button
                v-if="c.fromPage"
                type="button"
                :class="link"
                @click="editing = { id: c.id, text: c.text }"
              >
                Sửa
              </button>
              <button type="button" :class="[link, 'hover:text-rose-300']" @click="remove(c)">
                Xóa
              </button>
              <a v-if="c.link" :href="c.link" target="_blank" rel="noopener noreferrer" :class="link">
                Mở trên Facebook
              </a>
            </div>
          </template>
        </div>
      </article>
    </div>

    <footer
      class="shrink-0 border-t border-slate-800 bg-slate-900/80 p-2.5 lg:p-3"
      style="padding-bottom: max(0.625rem, env(safe-area-inset-bottom))"
    >
      <div
        v-if="privateTo"
        class="mb-2 flex items-center gap-2 rounded-xl border-l-2 border-violet-400 bg-violet-500/10 px-3 py-1.5 text-xs text-violet-100"
      >
        <p class="min-w-0 flex-1">
          <b>Nhắn riêng cho {{ authorOf(privateTo, post) }}.</b> Mỗi bình luận chỉ nhắn được một lần.
        </p>
        <button
          type="button"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-violet-500/20"
          aria-label="Bỏ nhắn riêng"
          @click="privateTo = null"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      <div v-if="photoUrl" class="relative mb-2 w-fit">
        <img :src="photoUrl" alt="Ảnh sắp gửi" class="h-20 rounded-xl ring-1 ring-slate-700" />
        <button
          type="button"
          class="absolute -top-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-700 text-white ring-2 ring-slate-950 hover:bg-rose-500"
          aria-label="Bỏ ảnh"
          @click="setPhoto(null)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
      <div class="flex items-end gap-2">
        <div
          class="flex min-w-0 flex-1 items-end gap-0.5 rounded-[22px] border border-slate-700/75 bg-[#131d2b] px-1.5 py-1 transition focus-within:border-sky-500/75"
        >
          <input ref="fileRef" type="file" accept="image/*" class="hidden" @change="pickPhoto" />
          <button
            type="button"
            :disabled="Boolean(privateTo)"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800/90 hover:text-sky-400 disabled:opacity-40"
            title="Kèm một ảnh (tối đa 10 MB)"
            aria-label="Kèm ảnh"
            @click="fileRef?.click()"
          >
            <ImagePlus class="h-4.5 w-4.5" />
          </button>
          <textarea
            ref="inputRef"
            v-model="draft"
            rows="1"
            :placeholder="
              privateTo ? 'Tin nhắn riêng...' : writingNew ? 'Viết bình luận...' : 'Trả lời công khai...'
            "
            aria-label="Nội dung trả lời"
            class="field-sizing-content max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
            @keydown="onKeydown"
            @paste="onPaste"
          />
          <FacebookEmojiButton
            @pick="(em) => insertAtCursor(inputRef, draft, em, (v) => (draft = v))"
          />
        </div>
        <button
          type="button"
          :disabled="!canSend"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:scale-90"
          :class="
            canSend
              ? privateTo
                ? 'bg-violet-500 text-white hover:bg-violet-400'
                : 'bg-sky-500 text-white hover:bg-sky-400'
              : 'cursor-not-allowed bg-slate-800/80 text-slate-500'
          "
          :aria-label="privateTo ? 'Gửi tin nhắn riêng' : 'Gửi bình luận'"
          @click="submit"
        >
          <Loader2 v-if="store.sending" class="h-4.5 w-4.5 animate-spin" />
          <Send v-else class="h-4.5 w-4.5" />
        </button>
      </div>
      <p v-if="length > max" class="mt-1.5 px-3 text-xs text-rose-300">
        Nội dung dài {{ length }} ký tự, Facebook chỉ cho tối đa {{ max }}.
      </p>
    </footer>
  </section>

  <section
    v-else
    class="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center"
  >
    <MessageCircle class="h-10 w-10 text-slate-600" />
    <p class="text-sm text-slate-400">Chọn một bình luận để đọc và trả lời.</p>
  </section>
</template>

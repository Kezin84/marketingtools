<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { CheckCheck, ExternalLink, Loader2, MessageCircle, X } from 'lucide-vue-next';
import CommentLine from '@/components/facebook/CommentLine.vue';
import CommentInput from '@/components/facebook/comments/CommentInput.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { authorOf, NEW_COMMENT, useFacebookCommentsStore } from '@/stores/facebookComments';
import { useToastStore } from '@/stores/toast';
import {
  facebookPagePicture,
  type FacebookComment,
  type FacebookCommentAction,
} from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import { formatDateTimeVN } from '@/utils/time';

/** Một bình luận của Trang cùng các câu trả lời, và ô trả lời ở dưới. */
const MAX_PUBLIC = 8000;
const MAX_PRIVATE = 2000;
const PRIVATE_WINDOW_MS = 7 * 24 * 60 * 60_000;

const fb = useFacebookStore();
const store = useFacebookCommentsStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const inputRef = ref<InstanceType<typeof CommentInput> | null>(null);
const photo = ref<File | null>(null);
const privateTo = ref<FacebookComment | null>(null);
const editing = ref<{ id: string; text: string } | null>(null);
const busyId = ref('');

const post = computed(() => store.activePost);
const pageHasApiComment = computed(() => {
  const p = fb.enabledPages.find((x) => x.id === post.value?.pageId);
  return Boolean(p && fb.hasPageApi(p) && fb.status?.canComment);
});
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

watch(
  () => store.activeId,
  () => {
    photo.value = null;
    privateTo.value = null;
    editing.value = null;
  }
);

function startPrivate(c: FacebookComment): void {
  photo.value = null;
  privateTo.value = c;
  void nextTick(() => inputRef.value?.focus());
}
function answer(): void {
  privateTo.value = null;
  inputRef.value?.focus();
}
const canPrivate = (c: FacebookComment): boolean =>
  !c.fromPage && c.canPrivateReply && Date.now() - c.createdAt < PRIVATE_WINDOW_MS;

async function submit(): Promise<void> {
  const from = store.activeId;
  if (!(await store.submit(photo.value, privateTo.value))) return;
  if (store.activeId !== from) return;
  photo.value = null;
  privateTo.value = null;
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
    title: 'Xoá bình luận này?',
    message: c.fromPage
      ? 'Bình luận của Trang sẽ mất khỏi bài đăng.'
      : 'Bình luận của khách và các câu trả lời bên dưới sẽ mất khỏi bài. Không muốn mất thì chọn Ẩn.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (ok && (await act(c, 'delete'))) toast.success('Đã xoá bình luận');
}
</script>

<template>
  <template v-if="post && (thread || writingNew)">
    <PageHead
      back
      :title="post.pageName"
      :sub="post.message || 'Bài đăng không có chữ'"
      @back="store.activeId = null"
    >
      <template #lead>
        <img
          v-if="post.picture"
          :src="post.picture"
          alt=""
          referrerpolicy="no-referrer"
          class="h-10 w-10 rounded-xl object-cover"
        />
        <FacebookAvatar
          v-else
          :src="facebookPagePicture(post.pageId)"
          :name="post.pageName"
          size="rail"
        />
      </template>
      <button
        v-if="thread?.waiting"
        type="button"
        class="chip"
        title="Không cần trả lời, bỏ khỏi mục Chưa trả lời"
        @click="store.markDone(thread, true)"
      >
        <CheckCheck class="h-3.5 w-3.5" /> Đã xử lý
      </button>
      <a
        v-if="post.permalink"
        :href="post.permalink"
        target="_blank"
        rel="noopener noreferrer"
        class="icon-btn"
        title="Mở bài trên Facebook"
        aria-label="Mở bài trên Facebook"
      >
        <ExternalLink class="h-4.5 w-4.5" />
      </a>
    </PageHead>

    <div class="tg-chat-bg min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4 lg:px-5">
      <p v-if="writingNew" class="py-8 text-center text-sm text-[#93a3b4]">
        Bình luận mới dưới bài này, với tên Trang {{ post.pageName }}.
      </p>
      <CommentLine
        v-for="(c, i) in comments"
        :key="c.id"
        :name="authorOf(c, post)"
        :src="c.fromPage ? facebookPagePicture(post.pageId) : ''"
        :own="c.fromPage"
        :nested="i > 0"
        :faded="c.hidden"
        :on="privateTo?.id === c.id"
      >
        <form
          v-if="editing?.id === c.id"
          class="w-[min(420px,64vw)] space-y-2 py-1"
          @submit.prevent="saveEdit(c)"
        >
          <textarea
            v-model="editing.text"
            data-spin="one"
            rows="3"
            aria-label="Sửa bình luận"
            class="field"
          />
          <div class="flex gap-2">
            <button type="submit" class="chip is-on">Lưu</button>
            <button type="button" class="chip" @click="editing = null">Bỏ qua</button>
          </div>
        </form>
        <template v-else>
          <!-- eslint-disable vue/no-v-html -->
          <p
            v-if="c.text"
            class="break-words whitespace-pre-wrap [&_a]:underline"
            v-html="renderFacebookText(c.text)"
          />
          <!-- eslint-enable vue/no-v-html -->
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
          <p v-if="!c.text && !c.image" class="opacity-70">[Ảnh hoặc nhãn dán]</p>
        </template>
        <template #foot>
          <span class="px-1.5">{{ formatDateTimeVN(c.createdAt) }}</span>
          <span v-if="c.likes" class="px-1">👍 {{ c.likes }}</span>
          <span v-if="c.hidden" class="px-1 font-semibold text-[#ffc857]">Đang ẩn</span>
          <Loader2 v-if="busyId === c.id" class="h-3 w-3 animate-spin" />
          <button
            v-if="pageHasApiComment || !c.likedByPage"
            type="button"
            :class="c.likedByPage ? 'text-(--chat-tick)' : ''"
            @click="act(c, c.likedByPage ? 'unlike' : 'like')"
          >
            {{ c.likedByPage ? 'Đã thích' : 'Thích' }}
          </button>
          <span v-else class="px-1 text-(--chat-tick)">Đã thích</span>
          <button type="button" @click="answer">Trả lời</button>
          <button v-if="canPrivate(c)" type="button" @click="startPrivate(c)">Nhắn riêng</button>
          <template v-if="pageHasApiComment">
            <button
              v-if="!c.fromPage"
              type="button"
              :title="c.hidden ? '' : 'Chỉ người viết và bạn bè của họ còn thấy, họ không được báo'"
              @click="act(c, c.hidden ? 'unhide' : 'hide')"
            >
              {{ c.hidden ? 'Bỏ ẩn' : 'Ẩn' }}
            </button>
            <button v-else type="button" @click="editing = { id: c.id, text: c.text }">Sửa</button>
            <button type="button" @click="remove(c)">Xoá</button>
          </template>
          <a v-if="c.link" :href="c.link" target="_blank" rel="noopener noreferrer"
            >Mở trên Facebook</a
          >
        </template>
      </CommentLine>
    </div>

    <CommentInput
      ref="inputRef"
      v-model="draft"
      v-model:photo="photo"
      :max="privateTo ? MAX_PRIVATE : MAX_PUBLIC"
      :sending="store.sending"
      :no-photo="privateTo ? 'Nhắn riêng lần đầu chỉ gửi được chữ' : ''"
      :placeholder="
        privateTo ? 'Tin nhắn riêng' : writingNew ? 'Viết bình luận' : 'Trả lời công khai'
      "
      @send="submit"
      @refuse="toast.error($event)"
    >
      <div
        v-if="privateTo"
        class="mb-2 flex items-center gap-2 rounded-xl bg-white/6 py-1 pr-1 pl-3 text-[13px]"
      >
        <p class="min-w-0 flex-1">
          <b class="text-(--chat-tick)">Nhắn riêng cho {{ authorOf(privateTo, post) }}.</b> Mỗi bình
          luận chỉ nhắn được một lần.
        </p>
        <button type="button" class="icon-btn" aria-label="Bỏ nhắn riêng" @click="privateTo = null">
          <X class="h-4 w-4" />
        </button>
      </div>
    </CommentInput>
  </template>

  <div v-else class="m-auto max-w-sm p-6 text-center text-sm">
    <MessageCircle class="mx-auto h-10 w-10 text-[#42525f]" />
    <p class="mt-3 font-semibold text-white">Chọn một bình luận để đọc và trả lời</p>
  </div>
</template>

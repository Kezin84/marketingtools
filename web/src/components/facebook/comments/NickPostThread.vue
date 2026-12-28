<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { ExternalLink, MessageCircle, RefreshCw, X } from 'lucide-vue-next';
import CommentLine from '@/components/facebook/CommentLine.vue';
import CommentInput from '@/components/facebook/comments/CommentInput.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useMessengerStore } from '@/stores/messenger';
import { threadsOf, usePersonalCommentsStore } from '@/stores/personalComments';
import { useToastStore } from '@/stores/toast';
import { useChatPlatform } from '@/utils/chatPlatform';
import { formatDateTimeVN } from '@/utils/time';

/** Bình luận dưới một bài của nick cá nhân */
const props = defineProps<{ accountId: string; postId: string }>();
const emit = defineEmits<{ back: [] }>();
const MAX = 8000;
const store = usePersonalCommentsStore();
const fb = useFacebookStore();
const messenger = useMessengerStore();
const platform = useChatPlatform('messenger');
const toast = useToastStore();
const inputRef = ref<InstanceType<typeof CommentInput> | null>(null);
const photo = ref<File | null>(null);
/** Đang trả lời bình luận nào */
const replying = ref('');

const post = computed(() => store.walls[props.accountId]?.posts.find((p) => p.id === props.postId));
const threads = computed(() => (post.value ? threadsOf(post.value) : []));
const target = computed(() => threads.value.find((t) => t.comment.id === replying.value)?.comment);
const busy = computed(() => store.busy[props.accountId] || '');
const draft = computed({
  get: () => store.drafts[replying.value] || '',
  set: (v: string) => (store.drafts = { ...store.drafts, [replying.value]: v }),
});
watch(
  () => `${props.accountId}|${props.postId}`,
  () => (replying.value = '')
);
watch(replying, () => (photo.value = null));

function answer(id: string): void {
  replying.value = id;
  void nextTick(() => inputRef.value?.focus());
}
async function send(): Promise<void> {
  const id = replying.value;
  if (!post.value || !id) return;
  const ok = await store.reply(props.accountId, post.value.id, id, photo.value);
  if (ok && replying.value === id) replying.value = '';
}
</script>

<template>
  <template v-if="post">
    <PageHead
      back
      :title="post.text || 'Bài không có chữ'"
      :sub="`${post.comments.length} bình luận, đăng ${formatDateTimeVN(post.createdAt)}`"
      @back="emit('back')"
    >
      <button
        type="button"
        class="icon-btn"
        title="Đọc lại bài này"
        aria-label="Đọc lại bài này"
        :disabled="Boolean(busy)"
        @click="store.reload(accountId, post.id)"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="busy === post.id ? 'animate-spin' : ''" />
      </button>
      <a
        :href="post.url"
        target="_blank"
        rel="noopener noreferrer"
        class="icon-btn"
        title="Mở trên Facebook"
        aria-label="Mở trên Facebook"
      >
        <ExternalLink class="h-4.5 w-4.5" />
      </a>
    </PageHead>
    <div class="tg-chat-bg min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4 lg:px-5">
      <p v-if="post.error" class="rounded-xl bg-[#3a2d14] px-3 py-2.5 text-[13px] text-[#ffd685]">
        {{ post.error }}
      </p>
      <p v-if="!threads.length" class="py-10 text-center text-sm text-[#93a3b4]">
        Bài này chưa có bình luận.
      </p>
      <div v-for="t in threads" :key="t.comment.id" class="space-y-2.5">
        <CommentLine
          v-for="c in [t.comment, ...t.replies]"
          :key="c.id"
          :name="c.mine ? messenger.nickName(accountId) : c.authorName || 'Người dùng Facebook'"
          :src="c.mine ? platform.nickAvatar(accountId) : ''"
          :own="c.mine"
          :nested="c !== t.comment"
          :on="replying === c.id"
        >
          <p class="break-words whitespace-pre-line">
            {{ c.text }}<span v-if="c.hasMedia" class="opacity-70"> [Ảnh hoặc nhãn dán]</span>
          </p>
          <template #foot>
            <span class="px-1.5">{{ formatDateTimeVN(c.createdAt) }}</span>
            <template v-if="c === t.comment">
              <button v-if="c.feedbackId" type="button" @click="answer(c.id)">Trả lời</button>
              <span v-if="t.waiting" class="px-1 font-semibold text-[#ffb4a8]">Chưa trả lời</span>
            </template>
          </template>
        </CommentLine>
      </div>
    </div>
    <CommentInput
      v-if="target"
      ref="inputRef"
      v-model="draft"
      v-model:photo="photo"
      :max="MAX"
      :sending="busy === `reply_${replying}`"
      :busy="Boolean(busy)"
      :no-photo="fb.extrasOutdated ? 'Cài bản mới trên điện thoại để gửi ảnh bằng nick' : ''"
      :placeholder="`Trả lời ${target.authorName}`"
      @send="send"
      @refuse="toast.error($event)"
    >
      <div class="mb-2 flex items-center gap-2 rounded-xl bg-white/6 py-1 pr-1 pl-3 text-[13px]">
        <p class="min-w-0 flex-1 truncate">
          <b class="text-(--chat-tick)">Trả lời {{ target.authorName }}:</b>
          {{ target.text || '[Ảnh hoặc nhãn dán]' }}
        </p>
        <button type="button" class="icon-btn" aria-label="Bỏ trả lời" @click="replying = ''">
          <X class="h-4 w-4" />
        </button>
      </div>
    </CommentInput>
  </template>

  <div v-else class="m-auto max-w-sm p-6 text-center text-sm">
    <MessageCircle class="mx-auto h-10 w-10 text-[#42525f]" />
    <p class="mt-3 font-semibold text-white">Chọn một bài để đọc bình luận</p>
    <p class="mt-1 text-[#93a3b4]">
      SUPER SONAI chỉ mở Facebook khi bấm đọc, không tự quét và không báo bình luận mới. Mỗi lần đọc
      tối đa 5 bài gần nhất, bài nhiều bình luận có thể chỉ thấy một phần.
    </p>
  </div>
</template>

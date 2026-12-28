<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  ExternalLink,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  Send,
  Share2,
  Trash2,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useGroupShareStore } from '@/stores/groupShare';
import { useToastStore } from '@/stores/toast';
import { facebookPagePicture, type FacebookPost } from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import { formatDateTimeVN, toLocalDateTimeInput } from '@/utils/time';

/** Một bài đã đăng hoặc đã hẹn của Trang */
const props = defineProps<{ post: FacebookPost }>();
defineEmits<{ back: []; fresh: [] }>();
const router = useRouter();
const store = useFacebookPostsStore();
const comments = useFacebookCommentsStore();
const groupShare = useGroupShareStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const busy = ref(false);
const editing = ref<{ text: string; at: string } | null>(null);
watch(
  () => props.post.id,
  () => (editing.value = null)
);
const when = computed(() =>
  props.post.scheduledAt
    ? `Sẽ đăng ${formatDateTimeVN(props.post.scheduledAt)}`
    : `Đã đăng ${formatDateTimeVN(props.post.createdAt)}`
);

async function run(fn: () => Promise<boolean>, done: string): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    if (await fn()) toast.success(done);
  } finally {
    busy.value = false;
  }
}
function startEdit(): void {
  const { message, scheduledAt } = props.post;
  editing.value = {
    text: message,
    at: scheduledAt ? toLocalDateTimeInput(new Date(scheduledAt)) : '',
  };
}
async function saveEdit(): Promise<void> {
  const e = editing.value;
  if (!e) return;
  const { post } = props;
  const at = post.scheduledAt && e.at ? new Date(e.at).getTime() : 0;
  // Ô giờ chỉ tính tới phút, nên so theo phút
  const moved = Boolean(at) && Math.floor(at / 60_000) !== Math.floor(post.scheduledAt / 60_000);
  const patch = {
    ...(e.text.trim() !== post.message ? { message: e.text.trim() } : {}),
    ...(moved ? { scheduleAt: at } : {}),
  };
  if (!Object.keys(patch).length) {
    editing.value = null;
    return;
  }
  await run(async () => {
    const ok = await store.update(post, patch);
    if (ok) editing.value = null;
    return ok;
  }, 'Đã lưu bài đăng');
}
async function publishNow(): Promise<void> {
  const { post } = props;
  const ok = await confirm.ask({
    title: 'Đăng bài này ngay?',
    message: `Bài sẽ lên Trang ${post.pageName} luôn, không chờ tới giờ hẹn.`,
    confirmText: 'Đăng ngay',
  });
  if (ok) await run(() => store.update(post, { publishNow: true }), 'Đã đăng bài');
}
async function remove(): Promise<void> {
  const { post } = props;
  const ok = await confirm.ask({
    title: post.scheduledAt ? 'Huỷ bài hẹn giờ này?' : 'Xoá bài đăng này?',
    message: post.scheduledAt
      ? `Bài sẽ không được đăng lên Trang ${post.pageName} nữa.`
      : `Bài và mọi bình luận bên dưới sẽ bị xoá khỏi Trang ${post.pageName}. Không lấy lại được.`,
    confirmText: post.scheduledAt ? 'Huỷ bài' : 'Xoá bài',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (ok) await run(() => store.remove(post), 'Đã xoá bài');
}
function openComments(): void {
  comments.focusPost(props.post);
  void router.push('/facebook/comments');
}
function shareToGroups(): void {
  groupShare.pick(props.post);
  void router.push('/facebook/groups');
}
</script>

<template>
  <PageHead back :title="post.pageName" :sub="when" @back="$emit('back')">
    <template #lead>
      <FacebookAvatar :src="facebookPagePicture(post.pageId)" :name="post.pageName" size="rail" />
    </template>
    <button type="button" class="chip" @click="$emit('fresh')">
      <Plus class="h-3.5 w-3.5" /> Bài mới
    </button>
  </PageHead>
  <div class="tg-chat-bg min-h-0 flex-1 overflow-y-auto p-3 text-sm lg:p-5">
    <article class="pcard mx-auto max-w-[560px]">
      <form v-if="editing" class="space-y-3" @submit.prevent="saveEdit">
        <textarea
          v-model="editing.text"
          data-spin="one"
          rows="8"
          aria-label="Sửa nội dung bài đăng"
          class="field resize-y"
        />
        <DateTimeInput24 v-if="post.scheduledAt" v-model="editing.at" class="field" />
        <p v-else class="text-[13px] text-[#93a3b4]">
          Facebook chỉ cho sửa bài đã đăng từ SUPER SONAI.
        </p>
        <div class="flex gap-2">
          <button type="submit" class="pbtn is-main" :disabled="busy">
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
          </button>
          <button type="button" class="pbtn" @click="editing = null">Bỏ qua</button>
        </div>
      </form>
      <template v-else>
        <!-- eslint-disable vue/no-v-html -->
        <p
          v-if="post.message"
          class="text-[14.5px] leading-relaxed break-words whitespace-pre-wrap text-slate-100 [&_a]:text-(--chat-tick) [&_a]:underline"
          v-html="renderFacebookText(post.message)"
        />
        <!-- eslint-enable vue/no-v-html -->
        <p v-else-if="!post.picture" class="text-[#93a3b4]">Bài không có chữ</p>
        <img
          v-if="post.picture"
          :src="post.picture"
          alt="Ảnh trong bài"
          referrerpolicy="no-referrer"
          class="mt-3 max-h-96 rounded-xl object-contain"
        />
        <div
          v-if="!post.scheduledAt"
          class="mt-4 grid grid-cols-3 gap-2 border-t border-black/25 pt-3 text-center"
        >
          <p
            v-for="[n, label] in [
              [post.reactions, 'cảm xúc'],
              [post.comments, 'bình luận'],
              [post.shares, 'chia sẻ'],
            ] as const"
            :key="label"
            class="text-[13px] text-[#93a3b4]"
          >
            <b class="block text-lg text-white tabular-nums">{{ n }}</b>{{ label }}
          </p>
        </div>
      </template>
    </article>
  </div>
  <footer
    v-if="!editing"
    class="flex shrink-0 flex-wrap items-center gap-2 border-t border-black/30 bg-[#17212b] px-3 py-3 max-lg:[&>*]:flex-1 lg:px-4"
  >
    <template v-if="post.scheduledAt">
      <button type="button" class="pbtn is-main" :disabled="busy" @click="publishNow">
        <Send class="h-4 w-4" /> Đăng ngay
      </button>
    </template>
    <template v-else>
      <button type="button" class="pbtn is-main" @click="openComments">
        <MessageCircle class="h-4 w-4" /> Bình luận
      </button>
      <button v-if="post.permalink" type="button" class="pbtn" @click="shareToGroups">
        <Share2 class="h-4 w-4" /> Share vào nhóm
      </button>
    </template>
    <button type="button" class="pbtn" :disabled="busy" @click="startEdit">
      <Pencil class="h-4 w-4" /> {{ post.scheduledAt ? 'Sửa, đổi giờ' : 'Sửa' }}
    </button>
    <a
      v-if="post.permalink && !post.scheduledAt"
      :href="post.permalink"
      target="_blank"
      rel="noopener noreferrer"
      class="pbtn"
    >
      <ExternalLink class="h-4 w-4" /> Mở Facebook
    </a>
    <button type="button" class="pbtn is-bad lg:ml-auto" :disabled="busy" @click="remove">
      <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
      <Trash2 v-else class="h-4 w-4" /> {{ post.scheduledAt ? 'Huỷ bài' : 'Xoá' }}
    </button>
  </footer>
</template>

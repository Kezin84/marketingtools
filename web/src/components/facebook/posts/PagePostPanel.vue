<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  ExternalLink,
  Loader2,
  MessageCircle,
  Pencil,
  Send,
  Share2,
  Trash2,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useGroupShareStore } from '@/stores/groupShare';
import { useToastStore } from '@/stores/toast';
import { facebookPagePicture, type FacebookPost } from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import type { MoreItem } from '@/utils/moreMenu';
import { sayMoment, timeLeft } from '@/utils/postCalendar';
import { toLocalDateTimeInput } from '@/utils/time';

/** Một bài đã đăng hoặc đã hẹn của Trang */
const props = defineProps<{ post: FacebookPost; now: number }>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const fb = useFacebookStore();
const store = useFacebookPostsStore();
const comments = useFacebookCommentsStore();
const groupShare = useGroupShareStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const busy = ref(false);
const editing = ref<{ text: string; at: string } | null>(null);
const waiting = computed(() => props.post.scheduledAt > 0);
const numbers = computed(() => [
  { n: props.post.reactions, label: 'cảm xúc' },
  { n: props.post.comments, label: 'bình luận' },
  { n: props.post.shares, label: 'chia sẻ' },
]);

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
    title: 'Đăng luôn bây giờ?',
    message: `Bài sẽ lên Trang ${post.pageName} luôn, không chờ tới giờ hẹn.`,
    confirmText: 'Đăng luôn',
  });
  if (ok) await run(() => store.update(post, { publishNow: true }), 'Đã đăng bài');
}
async function remove(): Promise<void> {
  const { post } = props;
  const ok = await confirm.ask({
    title: waiting.value ? 'Huỷ bài này?' : 'Xoá bài đăng này?',
    message: waiting.value
      ? `Bài sẽ không được đăng lên Trang ${post.pageName} nữa.`
      : `Bài và mọi bình luận bên dưới sẽ bị xoá khỏi Trang ${post.pageName}. Không lấy lại được.`,
    confirmText: waiting.value ? 'Huỷ bài' : 'Xoá bài',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (ok) await run(() => store.remove(post), waiting.value ? 'Đã huỷ bài' : 'Đã xoá bài');
}
function openComments(): void {
  comments.focusPost(props.post);
  void router.push('/facebook/comments');
}
function shareToGroups(): void {
  groupShare.pick(props.post);
  void router.push('/facebook/groups');
}
const pageHasApiPost = computed(() => {
  const p = fb.enabledPages.find((x) => x.id === props.post.pageId);
  return Boolean(p && fb.hasPageApi(p) && fb.status?.canPost);
});
const menu = computed<MoreItem[]>(() => {
  if (waiting.value) {
    return [
      { label: 'Đăng luôn bây giờ', icon: Send, run: () => void publishNow() },
      { label: 'Sửa bài', icon: Pencil, run: startEdit },
      { label: 'Huỷ bài này', icon: Trash2, run: () => void remove() },
    ];
  }
  if (!pageHasApiPost.value) return [];
  return [
    { label: 'Sửa bài', icon: Pencil, run: startEdit },
    { label: 'Xoá khỏi Trang', icon: Trash2, run: () => void remove() },
  ];
});
</script>

<template>
  <SidePanel
    :title="post.pageName"
    :sub="
      waiting
        ? `Sẽ đăng ${sayMoment(post.scheduledAt)}, ${timeLeft(post.scheduledAt, now).toLowerCase()}`
        : `Đã đăng ${sayMoment(post.createdAt)}`
    "
    @close="emit('close')"
  >
    <template v-if="menu.length" #actions><MoreMenu :items="menu" label="Việc khác" /></template>
    <form v-if="editing" id="fb-edit" class="space-y-3" @submit.prevent="saveEdit">
      <textarea
        v-model="editing.text"
        data-spin="one"
        rows="10"
        aria-label="Sửa nội dung bài đăng"
        class="field resize-y"
      />
      <DateTimeInput24 v-if="waiting" v-model="editing.at" class="field" />
      <p v-else class="text-[13px] text-[#93a3b4]">
        Facebook chỉ cho sửa bài đã đăng từ SUPER SONAI.
      </p>
    </form>
    <template v-else>
      <div class="flex items-center gap-3" style="--av: 40px">
        <FacebookAvatar :src="facebookPagePicture(post.pageId)" :name="post.pageName" size="rail" />
        <div class="min-w-0">
          <b class="block truncate text-white">{{ post.pageName }}</b>
          <span class="text-[13px] text-[#93a3b4]">Trang</span>
        </div>
      </div>
      <!-- eslint-disable vue/no-v-html -->
      <p
        v-if="post.message"
        class="mt-3 text-[14.5px] leading-relaxed break-words whitespace-pre-wrap text-slate-100 [&_a]:text-(--chat-tick) [&_a]:underline"
        v-html="renderFacebookText(post.message)"
      />
      <!-- eslint-enable vue/no-v-html -->
      <p v-else-if="!post.picture" class="mt-3 text-[#93a3b4]">Bài không có chữ</p>
      <img
        v-if="post.picture"
        :src="post.picture"
        alt="Ảnh trong bài"
        referrerpolicy="no-referrer"
        class="mt-3 max-h-96 rounded-xl object-contain"
      />
      <dl v-if="!waiting" class="mt-4 grid grid-cols-3 gap-2 text-center">
        <div v-for="x in numbers" :key="x.label" class="rounded-xl bg-[#0e1621] py-2.5">
          <dd class="text-lg font-bold text-white tabular-nums">{{ x.n }}</dd>
          <dt class="text-[13px] text-[#93a3b4]">{{ x.label }}</dt>
        </div>
      </dl>
      <p v-else class="mt-4 text-[13px] text-[#93a3b4]">
        Facebook tự đăng đúng giờ, không cần bật điện thoại.
      </p>
    </template>
    <template #foot>
      <div v-if="editing" class="flex gap-2">
        <button type="button" class="pbtn flex-1" @click="editing = null">Bỏ qua</button>
        <button type="submit" form="fb-edit" class="pbtn is-main flex-1" :disabled="busy">
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
        </button>
      </div>
      <button
        v-else-if="waiting"
        type="button"
        class="pbtn is-main w-full"
        :disabled="busy"
        @click="startEdit"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Pencil v-else class="h-4 w-4" /> Sửa bài, đổi giờ
      </button>
      <div v-else class="flex flex-wrap gap-2 [&>*]:flex-auto">
        <button type="button" class="pbtn is-main" @click="openComments">
          <MessageCircle class="h-4 w-4" /> Bình luận
        </button>
        <button v-if="post.permalink" type="button" class="pbtn" @click="shareToGroups">
          <Share2 class="h-4 w-4" /> Share vào nhóm
        </button>
        <a
          v-if="post.permalink"
          :href="post.permalink"
          target="_blank"
          rel="noopener noreferrer"
          class="pbtn"
        >
          <ExternalLink class="h-4 w-4" /> Mở Facebook
        </a>
      </div>
    </template>
  </SidePanel>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import PostRunScreen from '@/components/posting/PostRunScreen.vue';
import PostStage from '@/components/posting/PostStage.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { PickRow } from '@/utils/nickPicker';
import { clockOf } from '@/utils/postCalendar';
import type { PostRow } from '@/utils/postView';
import type { ZaloPost, ZaloPostDetail } from '@/utils/zaloApi';
import { useZaloPostDetail } from '@/utils/zaloPostDetail';
import { toAttachment } from '@/utils/zaloPostText';
import { zaloRows, zaloView } from '@/utils/zaloPostView';

/** Một bài Zalo đang đăng hoặc đã đăng */
const props = defineProps<{ post: ZaloPost; now: number; nicks: PickRow[] }>();
const emit = defineEmits<{ back: []; copy: [post: ZaloPostDetail] }>();
const router = useRouter();
const store = useZaloPostsStore();
const chat = useZaloChatStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const { detail, loading } = useZaloPostDetail(() => props.post);

const view = computed(() => zaloView(props.post, chat.nickName));
const rows = computed(() => (detail.value ? zaloRows(detail.value) : []));
const nickOf = (id: string): PickRow | undefined => props.nicks.find((n) => n.id === id);
const pictureOf = (r: PostRow): string =>
  store.groups[r.account]?.list.find((g) => g.chat === r.chat)?.avatar || '';
const group = computed(() =>
  (props.post.names[0] || 'Tên nhóm').replace(/&/g, '&amp;').replace(/</g, '&lt;')
);

const busy = ref(false);
async function act(
  action: 'pause' | 'resume' | 'stop' | 'delete' | 'retry',
  target = ''
): Promise<void> {
  if (busy.value) return;
  const loop = props.post.repeat.kind !== 'none';
  if (
    action === 'stop' &&
    !(await confirmModal.ask({
      title: 'Dừng hẳn bài này?',
      message: `Còn ${props.post.count.waiting} nhóm chưa đăng sẽ bị bỏ${loop ? ', những lần lặp sau cũng không đăng nữa' : ''}. Bài đã đăng vẫn còn trong nhóm.`,
      confirmText: 'Dừng hẳn',
      variant: 'warning',
    }))
  )
    return;
  if (
    action === 'delete' &&
    !(await confirmModal.ask({
      title: 'Xoá khỏi danh sách?',
      message:
        props.post.state === 'done'
          ? 'Chỉ xoá trong danh sách này, bài trong các nhóm vẫn còn.'
          : 'Các nhóm chưa đăng sẽ không nhận được nữa. Bài đã đăng vẫn còn trong nhóm.',
      confirmText: 'Xoá',
      variant: 'danger',
    }))
  )
    return;
  busy.value = true;
  try {
    await store.control(props.post.id, action, target);
    if (action === 'delete') emit('back');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
const open = (r: PostRow): void =>
  void router.push({ path: '/zalo/chat', query: { acc: r.account, chat: r.chat } });
</script>

<template>
  <PostRunScreen
    :run="view"
    :rows="rows"
    :loading="loading"
    :now="now"
    :busy="busy"
    :nick-name="chat.nickName"
    @back="emit('back')"
    @act="act"
    @retry="act('retry', $event?.id)"
    @open="open"
    @copy="detail && emit('copy', detail)"
  >
    <template #face="{ row }">
      <AccountPicture :src="pictureOf(row)" :name="row.name" size="rail" />
    </template>
    <template #nick="{ id }">
      <AccountPicture :src="nickOf(id)?.src" :name="chat.nickName(id)" size="rail" />
    </template>
    <template #preview>
      <PostStage :empty="false">
        <TelegramBubble
          :html="post.html"
          :files="post.files.map(toAttachment)"
          :time="clockOf(post.startAt)"
          :group="group"
        />
      </PostStage>
    </template>
  </PostRunScreen>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Copy, Loader2, Pause, PenLine, Play, Send, Trash2 } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ListRow from '@/components/page/ListRow.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { MoreItem } from '@/utils/moreMenu';
import { clockOf, sayMoment, timeLeft } from '@/utils/postCalendar';
import type { ZaloPost, ZaloPostDetail, ZaloPostGroup } from '@/utils/zaloApi';
import { useZaloPostDetail } from '@/utils/zaloPostDetail';
import { repeatText, toAttachment } from '@/utils/zaloPostText';

/** Một bài Zalo đang chờ tới giờ */
const props = defineProps<{ post: ZaloPost; now: number }>();
const emit = defineEmits<{ close: []; edit: [post: ZaloPostDetail, copy: boolean] }>();
const store = useZaloPostsStore();
const chat = useZaloChatStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const { detail, loading } = useZaloPostDetail(() => props.post);
const paused = computed(() => props.post.state === 'paused');
/** Tới giờ mà điện thoại tắt, chạy tiếp là đăng luôn */
const missed = computed(() => props.post.repeat.kind === 'none' && props.post.startAt < props.now);
const loop = computed(() => repeatText(props.post.repeat));
const group = computed(() =>
  (props.post.names[0] || 'Tên nhóm').replace(/&/g, '&amp;').replace(/</g, '&lt;')
);
const pictureOf = (t: ZaloPostGroup): string =>
  store.groups[t.account]?.list.find((g) => g.chat === t.chat)?.avatar || '';

const busy = ref(false);
async function act(action: 'pause' | 'resume' | 'now' | 'delete'): Promise<void> {
  if (busy.value) return;
  if (
    action === 'delete' &&
    !(await confirmModal.ask({
      title: 'Huỷ bài này?',
      message: 'Các nhóm sẽ không nhận được bài nữa. Bài đã đăng trước đó vẫn còn.',
      confirmText: 'Huỷ bài',
      variant: 'danger',
    }))
  )
    return;
  if (
    action === 'now' &&
    !(await confirmModal.ask({
      title: 'Đăng luôn bây giờ?',
      message: `Bài sẽ đăng vào ${props.post.count.total} nhóm ngay bây giờ${loop.value ? ', các lần lặp sau vẫn giữ nguyên' : ', không chờ tới giờ hẹn'}.`,
      confirmText: 'Đăng luôn',
      variant: 'warning',
    }))
  )
    return;
  busy.value = true;
  try {
    await store.control(props.post.id, action);
    if (action === 'delete') emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
const menu = computed<MoreItem[]>(() => [
  { label: 'Đăng luôn bây giờ', icon: Send, run: () => void act('now') },
  {
    label: 'Soạn bài mới giống vậy',
    icon: Copy,
    disabled: !detail.value,
    run: () => detail.value && emit('edit', detail.value, true),
  },
  { label: 'Huỷ bài này', icon: Trash2, run: () => void act('delete') },
]);
</script>

<template>
  <SidePanel
    :title="paused ? 'Đang tạm dừng' : sayMoment(post.startAt)"
    :sub="[paused ? '' : timeLeft(post.startAt, now), loop].filter(Boolean).join(', ')"
    @close="emit('close')"
  >
    <template #actions><MoreMenu :items="menu" label="Việc khác" /></template>
    <div class="tg-chat-bg -mx-4 -mt-4 px-4 py-5">
      <TelegramBubble
        :html="post.html"
        :files="post.files.map(toAttachment)"
        :time="clockOf(post.startAt)"
        :group="group"
      />
    </div>
    <p v-if="post.reason" class="mt-4 text-[13px] text-[#ffc857]">{{ post.reason }}</p>
    <p v-if="post.rounds" class="mt-4 text-[13px] text-[#93a3b4]">
      Lần trước đăng được {{ post.count.sent }}/{{ post.count.total }} nhóm.
    </p>
    <h4 class="mt-4 mb-1.5 font-semibold text-white">Đăng vào {{ post.count.total }} nơi</h4>
    <Loader2 v-if="loading && !detail" class="mx-auto my-6 h-5 w-5 animate-spin" />
    <div class="-mx-2">
      <ListRow
        v-for="t in detail?.targets"
        :key="`${t.account}|${t.chat}`"
        still
        :title="t.name"
        :sub="[chat.nickName(t.account), post.rounds ? t.error : ''].filter(Boolean).join(', ')"
        :sub-tone="post.rounds && t.error ? 'wait' : 'dim'"
      >
        <template #lead><AccountPicture :src="pictureOf(t)" :name="t.name" size="rail" /></template>
      </ListRow>
    </div>
    <p class="mt-3 text-xs text-[#93a3b4]">Tới giờ điện thoại phải đang bật thì bài mới đăng.</p>
    <template #foot>
      <div class="flex gap-2">
        <button
          type="button"
          class="pbtn flex-1"
          :disabled="busy"
          @click="act(paused ? 'resume' : 'pause')"
        >
          <component :is="paused ? Play : Pause" class="h-4 w-4" />
          {{ paused ? (missed ? 'Đăng bây giờ' : 'Chạy tiếp') : 'Tạm dừng' }}
        </button>
        <button
          v-if="post.kind === 'post'"
          type="button"
          class="pbtn is-main flex-1"
          :disabled="busy || !detail"
          @click="detail && emit('edit', detail, false)"
        >
          <PenLine class="h-4 w-4" /> Sửa bài, đổi giờ
        </button>
      </div>
    </template>
  </SidePanel>
</template>

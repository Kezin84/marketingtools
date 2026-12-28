<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Copy, Pause, PenLine, Play, Plus, RotateCcw, Send, Trash2 } from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import PageHead from '@/components/page/PageHead.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { MoreItem } from '@/utils/moreMenu';
import {
  zaloPostApi,
  type ZaloPost,
  type ZaloPostDetail,
  type ZaloPostTarget,
} from '@/utils/zaloApi';
import {
  postAlarming,
  postCount,
  postSnippet,
  postStatus,
  repeatText,
  toAttachment,
} from '@/utils/zaloPostText';

/** Một bài đã hẹn, đang gửi hoặc đã gửi: nội dung, tiến độ, kết quả từng nhóm. */
const props = defineProps<{ post: ZaloPost; now: number }>();
const emit = defineEmits<{
  back: [];
  fresh: [];
  /** copy = soạn bài mới giống vậy */
  edit: [post: ZaloPostDetail, copy: boolean];
}>();

const TARGET: Record<ZaloPostTarget['state'], { label: string; cls: string }> = {
  waiting: { label: 'Chờ gửi', cls: 'text-[#93a3b4]' },
  sending: { label: 'Đang gửi', cls: 'text-(--chat-tick)' },
  sent: { label: 'Đã gửi', cls: 'text-[#7ee0a0]' },
  failed: { label: 'Lỗi', cls: 'text-[#ffb4a8]' },
};
const store = useZaloPostsStore();
const chat = useZaloChatStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const detail = ref<ZaloPostDetail | null>(null);
const busy = ref(false);
const p = computed(() => props.post);
const files = computed(() => p.value.files.map(toAttachment));
const group = computed(() =>
  (p.value.names[0] || 'Tên nhóm').replace(/&/g, '&amp;').replace(/</g, '&lt;')
);
const percent = (n: number): string => `${(n / Math.max(1, p.value.count.total)) * 100}%`;

watch(
  () =>
    `${p.value.id}|${p.value.count.sent}|${p.value.count.failed}|${p.value.rounds}|${p.value.state}`,
  async () => {
    const { id } = p.value;
    if (detail.value?.id !== id) detail.value = null;
    try {
      const d = await zaloPostApi.one(id);
      if (p.value.id === id) detail.value = d;
    } catch (err) {
      if (p.value.id === id && !detail.value) toast.error((err as Error).message);
    }
  },
  { immediate: true }
);

async function run(action: Parameters<typeof store.control>[1]): Promise<void> {
  if (busy.value) return;
  const { id, state } = p.value;
  if (action === 'delete') {
    const done = state === 'done';
    const ok = await confirm.ask({
      title: done ? 'Xoá bài này khỏi danh sách?' : 'Huỷ bài này?',
      message: done
        ? 'Tin đã gửi trong nhóm vẫn còn.'
        : 'Các nhóm chưa gửi sẽ không nhận được nữa. Tin đã gửi vẫn còn.',
      confirmText: done ? 'Xoá' : 'Huỷ bài',
      variant: 'danger',
    });
    if (!ok) return;
  }
  busy.value = true;
  try {
    await store.control(id, action);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function edit(copy: boolean): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    emit('edit', await zaloPostApi.one(p.value.id), copy);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
const menu = computed<MoreItem[]>(() => [
  ...(p.value.kind === 'post' && p.value.state !== 'done'
    ? [{ label: 'Soạn bài mới giống vậy', icon: Copy, run: () => void edit(true) }]
    : []),
  {
    label: p.value.state === 'done' ? 'Xoá khỏi danh sách' : 'Huỷ bài',
    icon: Trash2,
    run: () => void run('delete'),
  },
]);
</script>

<template>
  <PageHead
    back
    :title="postSnippet(p)"
    :sub="p.kind === 'share' ? 'Chia sẻ tin nhắn vào nhiều nhóm' : 'Bài đăng vào nhóm'"
    @back="emit('back')"
  >
    <button type="button" class="chip" @click="emit('fresh')">
      <Plus class="h-3.5 w-3.5" /> Bài mới
    </button>
    <MoreMenu :items="menu" />
  </PageHead>

  <div class="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#0e1621] p-3 text-sm lg:p-5">
    <section class="pcard">
      <InfoRow
        :title="postCount(p)"
        :sub="postStatus(p, now, chat.nickName)"
        :tone="
          postAlarming(p) || p.state === 'paused' ? 'wait' : p.state === 'done' ? 'good' : 'dim'
        "
      >
        <button
          v-if="p.state === 'running' || p.state === 'waiting'"
          type="button"
          class="pbtn"
          :disabled="busy"
          @click="run('pause')"
        >
          <Pause class="h-4 w-4" /> Tạm dừng
        </button>
        <button
          v-if="p.state === 'paused'"
          type="button"
          class="pbtn is-main"
          :disabled="busy"
          @click="run('resume')"
        >
          <Play class="h-4 w-4" /> Chạy tiếp
        </button>
        <template v-if="!p.inRound && p.state !== 'done'">
          <button type="button" class="pbtn" :disabled="busy" @click="run('now')">
            <Send class="h-4 w-4" /> Gửi luôn
          </button>
          <button type="button" class="pbtn" :disabled="busy" @click="edit(false)">
            <PenLine class="h-4 w-4" /> Sửa
          </button>
        </template>
        <button
          v-if="p.count.failed && p.state !== 'running'"
          type="button"
          class="pbtn"
          :disabled="busy"
          @click="run('retry')"
        >
          <RotateCcw class="h-4 w-4" /> Gửi lại {{ p.count.failed }} nhóm lỗi
        </button>
        <button
          v-if="p.state === 'done'"
          type="button"
          class="pbtn is-main"
          :disabled="busy"
          @click="edit(true)"
        >
          <Copy class="h-4 w-4" /> Đăng lại
        </button>
        <template v-if="p.inRound" #more>
          <div class="mt-3 flex h-1.5 overflow-hidden rounded-full bg-white/12">
            <div
              class="bg-[#4dcd7e] transition-[width] duration-500"
              :style="{ width: percent(p.count.sent) }"
            />
            <div
              class="bg-[#ff8a7a] transition-[width] duration-500"
              :style="{ width: percent(p.count.failed) }"
            />
          </div>
        </template>
      </InfoRow>
      <InfoRow v-if="repeatText(p.repeat)" title="Lặp lại" :sub="repeatText(p.repeat)" />
      <InfoRow title="Nghỉ giữa hai nhóm" :sub="`${p.minSec} đến ${p.maxSec} giây`" />
    </section>

    <section class="tg-chat-bg rounded-2xl p-4">
      <TelegramBubble :html="p.html" :files="files" :group="group" />
    </section>

    <section v-if="detail" class="pcard">
      <h3 class="mb-3 font-bold text-white">Từng nhóm</h3>
      <div
        v-for="t in detail.targets"
        :key="`${t.account}|${t.chat}`"
        class="border-t border-black/25 py-2.5"
      >
        <div class="flex items-center gap-3">
          <RouterLink
            :to="`/zalo/chat?acc=${encodeURIComponent(t.account)}&chat=${encodeURIComponent(t.chat)}`"
            class="min-w-0 flex-1 truncate text-slate-100 hover:underline"
            >{{ t.name }}</RouterLink
          >
          <span v-if="p.accounts.length > 1" class="max-w-28 truncate text-[13px] text-[#93a3b4]">{{
            chat.nickName(t.account)
          }}</span>
          <span class="shrink-0 text-[13px] font-semibold" :class="TARGET[t.state].cls">{{
            TARGET[t.state].label
          }}</span>
        </div>
        <p v-if="t.error" class="mt-0.5 text-[13px] break-words text-[#ffb4a8]">{{ t.error }}</p>
      </div>
    </section>
  </div>
</template>

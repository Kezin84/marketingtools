<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Copy, ExternalLink, Pause, Play, Square, Trash2 } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import PageHead from '@/components/page/PageHead.vue';
import StageBubble from '@/components/page/StageBubble.vue';
import PostCard from '@/components/seeding/PostCard.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useSeedingStore } from '@/stores/seeding';
import { useToastStore } from '@/stores/toast';
import type { SeedingAccountItem, SeedingCampaignDoc } from '@/types';
import type { MoreItem } from '@/utils/moreMenu';
import { sayMoment } from '@/utils/postCalendar';
import { openableLink, readTelegramLink } from '@/utils/telegramLink';

/** Một đợt đang chạy hoặc đã chạy, vẽ như phần bình luận của bài */
const props = defineProps<{ run: SeedingCampaignDoc }>();
const emit = defineEmits<{ back: []; again: [] }>();
const accounts = useAccountsStore();
const store = useSeedingStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const busy = ref(false);
const now = ref(Date.now());
const timer = window.setInterval(() => (now.value = Date.now()), 1000);
onBeforeUnmount(() => clearInterval(timer));

const STATE = {
  running: 'Đang chạy',
  paused: 'Tạm dừng',
  completed: 'Đã xong',
  stopped: 'Đã dừng',
};
const live = computed(() => props.run.status === 'running' || props.run.status === 'paused');
const done = computed(() => props.run.items.filter((i) => i.status === 'done').length);
const hearts = computed(() => {
  const n = new Map<string, number>();
  for (const i of props.run.items)
    if (i.reactedEmoji) n.set(i.reactedEmoji, (n.get(i.reactedEmoji) || 0) + 1);
  return [...n].map(([icon, count]) => ({ icon, n: count })).sort((a, b) => b.n - a.n);
});
const wait = computed(() => {
  const s = Math.ceil(((props.run.waitingUntil || 0) - now.value) / 1000);
  if (props.run.status !== 'running' || s <= 0) return props.run.lastEventText || '';
  return `Nghỉ ${s >= 60 ? `${Math.floor(s / 60)} phút ${s % 60} giây` : `${s} giây`} rồi tới nick tiếp`;
});
function textOf(i: SeedingAccountItem): string {
  if (i.commentText) return i.commentText;
  if (i.status === 'done') return i.reactedEmoji ? `Đã thả ${i.reactedEmoji}` : 'Đã xong';
  if (i.status === 'failed') return 'Không làm được';
  if (i.status === 'skipped') return 'Đã bỏ qua';
  return i.status === 'running' ? 'Đang làm…' : 'Đang chờ tới lượt';
}
function tagOf(i: SeedingAccountItem): string {
  return [
    i.commentText && i.reactedEmoji,
    i.joinedChat && 'đã vào nhóm',
    i.status === 'done' && i.doneAt && sayMoment(i.doneAt),
  ]
    .filter(Boolean)
    .join(' · ');
}
async function act(action: 'pause' | 'resume' | 'stop' | 'delete'): Promise<void> {
  if (action === 'stop') {
    const ok = await confirm.ask({
      title: 'Dừng đợt này?',
      message: 'Các nick chưa tới lượt sẽ không làm nữa.',
      confirmText: 'Dừng',
      variant: 'warning',
    });
    if (!ok) return;
  }
  busy.value = true;
  try {
    await store.controlCampaign(props.run.id, action);
    if (action === 'delete') emit('back');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
const menu = computed<MoreItem[]>(() => [
  { label: 'Làm đợt mới giống đợt này', icon: Copy, run: () => emit('again') },
  live.value
    ? { label: 'Dừng hẳn', icon: Square, disabled: busy.value, run: () => void act('stop') }
    : {
        label: 'Xoá khỏi danh sách',
        icon: Trash2,
        disabled: busy.value,
        run: () => void act('delete'),
      },
]);
</script>

<template>
  <PageHead
    :title="run.name"
    :sub="`${STATE[run.status]}, ${done}/${run.items.length} nick xong`"
    back
    @back="emit('back')"
  >
    <button
      v-if="live"
      type="button"
      class="pbtn"
      :disabled="busy"
      @click="act(run.status === 'running' ? 'pause' : 'resume')"
    >
      <Pause v-if="run.status === 'running'" class="h-4 w-4" />
      <Play v-else class="h-4 w-4" />
      {{ run.status === 'running' ? 'Tạm dừng' : 'Chạy tiếp' }}
    </button>
    <a
      v-else
      :href="openableLink(run.linkUrl)"
      target="_blank"
      rel="noopener noreferrer"
      class="pbtn"
      ><ExternalLink class="h-4 w-4" /> Mở bài</a
    >
    <MoreMenu :items="menu" label="Việc khác với đợt này" />
  </PageHead>
  <span class="block h-1 shrink-0 bg-white/10"
    ><span
      class="block h-full bg-(--chat-tick) transition-[width] duration-500"
      :style="{ width: `${(done / Math.max(1, run.items.length)) * 100}%` }"
  /></span>
  <ChatStage>
    <PostCard
      :label="readTelegramLink(run.linkUrl)?.label || 'Bài viết'"
      :link="run.linkUrl"
      :hearts="hearts"
    />
    <div
      v-for="i in run.items"
      :key="i.accountId"
      :class="i.status === 'pending' || i.status === 'skipped' ? 'opacity-60' : ''"
    >
      <StageBubble side="other" :name="i.accountNick" :time="tagOf(i)">
        <template #avatar>
          <TelegramAvatar
            :account-id="i.accountId"
            entity-id="me"
            :has-photo="accounts.getAccountById(i.accountId)?.hasPhoto"
            :name="i.accountNick"
            :fallback-color="accounts.getAccountById(i.accountId)?.color || i.accountColor"
            size="rail"
          />
        </template>
        <p class="break-words whitespace-pre-wrap">{{ textOf(i) }}</p>
        <p v-if="i.error" class="mt-1 text-[13px] text-[#ffb4a8]">{{ i.error }}</p>
      </StageBubble>
    </div>
    <p
      v-if="live && wait"
      class="mx-auto rounded-full bg-[#1c2935]/90 px-3 py-1 text-center text-xs font-semibold text-slate-200"
      role="status"
    >
      {{ wait }}
    </p>
  </ChatStage>
</template>

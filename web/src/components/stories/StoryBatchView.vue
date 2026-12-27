<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import {
  CircleAlert,
  CircleCheck,
  Clock,
  Loader2,
  Pause,
  Play,
  Square,
  Trash2,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useStoriesStore } from '@/stores/stories';
import { useToastStore } from '@/stores/toast';
import type { StoryBatchAccountItem, StoryBatchDoc } from '@/types';
import { sayMoment } from '@/utils/postCalendar';

/** Một đợt đăng Story: tới nick nào, nick nào lỗi */
const props = defineProps<{ batch: StoryBatchDoc }>();
const emit = defineEmits<{ back: [] }>();
const stories = useStoriesStore();
const toast = useToastStore();
const confirm = useConfirmStore();
const busy = ref(false);
const now = ref(Date.now());
const timer = window.setInterval(() => (now.value = Date.now()), 1000);
onBeforeUnmount(() => clearInterval(timer));

const STATE = {
  running: 'Đang đăng',
  paused: 'Tạm dừng',
  completed: 'Đã xong',
  stopped: 'Đã dừng',
};
const live = computed(() => props.batch.status === 'running' || props.batch.status === 'paused');
const sent = computed(() => props.batch.items.filter((i) => i.status === 'sent').length);
const wait = computed(() => {
  const s = Math.ceil(((props.batch.waitingUntil || 0) - now.value) / 1000);
  if (props.batch.status !== 'running' || s <= 0) return '';
  return `Nghỉ ${s >= 60 ? `${Math.floor(s / 60)} phút ${s % 60} giây` : `${s} giây`} rồi đăng nick tiếp`;
});
const mixed = computed(
  () =>
    (props.batch.contentMode && props.batch.contentMode !== 'shared') ||
    (props.batch.scriptItems?.length || 0) > 1
);
function subOf(i: StoryBatchAccountItem): string {
  const file = mixed.value && i.usedMediaName ? `, ${i.usedMediaName}` : '';
  if (i.error) return i.error;
  if (i.status === 'sent') return `Đã đăng ${i.sentAt ? sayMoment(i.sentAt) : ''}${file}`;
  if (i.status === 'sending') return `Đang đăng${file}`;
  if (i.status === 'skipped') return 'Đã bỏ qua';
  return i.status === 'failed' ? 'Không đăng được' : `Đang chờ${file}`;
}
async function act(action: 'pause' | 'resume' | 'stop' | 'delete'): Promise<void> {
  if (action === 'stop') {
    const ok = await confirm.ask({
      title: 'Dừng đợt này?',
      message: 'Các nick chưa tới lượt sẽ không đăng nữa.',
      confirmText: 'Dừng',
      variant: 'warning',
    });
    if (!ok) return;
  }
  busy.value = true;
  try {
    await stories.controlBatch(props.batch.id, action);
    if (action === 'delete') emit('back');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageHead
    :title="batch.name"
    :sub="`${STATE[batch.status]}, ${sent}/${batch.items.length} nick đã đăng`"
    back
    @back="emit('back')"
  >
    <template v-if="live">
      <button
        type="button"
        class="pbtn"
        :disabled="busy"
        @click="act(batch.status === 'running' ? 'pause' : 'resume')"
      >
        <Pause v-if="batch.status === 'running'" class="h-4 w-4" />
        <Play v-else class="h-4 w-4" />
        {{ batch.status === 'running' ? 'Tạm dừng' : 'Chạy tiếp' }}
      </button>
      <button
        type="button"
        class="icon-btn"
        title="Dừng hẳn"
        aria-label="Dừng hẳn"
        :disabled="busy"
        @click="act('stop')"
      >
        <Square class="h-4 w-4" />
      </button>
    </template>
    <button
      v-else
      type="button"
      class="icon-btn"
      title="Xoá khỏi danh sách"
      aria-label="Xoá khỏi danh sách"
      :disabled="busy"
      @click="act('delete')"
    >
      <Trash2 class="h-4.5 w-4.5" />
    </button>
  </PageHead>
  <div class="min-h-0 flex-1 overflow-y-auto p-3 text-sm lg:p-5">
    <div class="mx-auto max-w-2xl">
      <span class="mx-1 block h-1.5 overflow-hidden rounded-full bg-white/10"
        ><span
          class="block h-full rounded-full bg-(--chat-tick) transition-[width] duration-500"
          :style="{ width: `${(sent / Math.max(1, batch.items.length)) * 100}%` }"
      /></span>
      <p
        v-if="wait || batch.lastEventText"
        class="mx-1 mt-3 text-[13px] text-slate-400"
        role="status"
      >
        {{ wait || batch.lastEventText }}
      </p>
      <div class="mt-3 rounded-2xl bg-[#17212b] p-2">
        <ListRow
          v-for="i in batch.items"
          :key="i.accountId"
          :title="i.accountNick"
          :sub="subOf(i)"
          :sub-tone="
            i.status === 'failed' || i.error ? 'bad' : i.status === 'sent' ? 'good' : 'dim'
          "
          still
        >
          <template #lead>
            <TelegramAvatar
              :account-id="i.accountId"
              entity-id="me"
              :name="i.accountNick"
              :fallback-color="i.accountColor"
              size="rail"
            />
          </template>
          <template #end>
            <Loader2
              v-if="i.status === 'sending'"
              class="h-5 w-5 animate-spin text-(--chat-tick)"
            />
            <CircleCheck v-else-if="i.status === 'sent'" class="h-5 w-5 text-[#4dcd7e]" />
            <CircleAlert v-else-if="i.status === 'failed'" class="h-5 w-5 text-[#ffb4a8]" />
            <Clock v-else class="h-5 w-5 text-slate-500" />
          </template>
        </ListRow>
      </div>
    </div>
  </div>
</template>

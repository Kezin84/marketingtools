<script setup lang="ts">
import { computed, ref } from 'vue';
import { CalendarClock, Loader2, Send, Trash2 } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { NativeScheduledItem } from '@/types';
import type { useNativeSchedule } from '@/utils/nativeSchedule';
import { clockOf, sayMoment, timeLeft } from '@/utils/postCalendar';
import { toLocalDateTimeInput } from '@/utils/time';

/** Một bài đang hẹn trên Telegram, có thể nằm ở nhiều nhóm. */
const props = defineProps<{
  items: NativeScheduledItem[];
  now: number;
  native: ReturnType<typeof useNativeSchedule>;
}>();
const emit = defineEmits<{ close: [] }>();
const accounts = useAccountsStore();
const { busy, removing, loading, sendNow, move, remove } = props.native;

const first = computed(() => props.items[0]!);
const at = computed(() => first.value.scheduleDate * 1000);
const spots = computed(() => new Set(props.items.map((i) => `${i.accountId}|${i.chatId}`)).size);
/** Đang chọn giờ khác, null = chưa bấm Đổi giờ */
const newAt = ref<string | null>(null);
async function changeTime(): Promise<void> {
  const to = new Date(newAt.value || '').getTime();
  if (!Number.isFinite(to) || !(await move(props.items, to - at.value))) return;
  emit('close');
}
const MEDIA: Record<string, string> = { photo: 'có ảnh', video: 'có video' };
const tag = computed(() =>
  first.value.mediaKind ? MEDIA[first.value.mediaKind] || 'có tệp đính kèm' : ''
);
const nick = (id: string): string => accounts.getAccountById(id)?.nick || 'Nick đã xoá';
</script>

<template>
  <SidePanel :title="sayMoment(at)" :sub="timeLeft(at, now)" @close="emit('close')">
    <div class="tg-chat-bg -mx-4 -mt-4 px-4 py-5">
      <TelegramBubble
        :html="first.html || first.snippet || 'Bài chỉ có ảnh hoặc tệp'"
        :time="clockOf(at)"
        :tag="tag"
        :group="first.chatTitle"
      />
    </div>
    <div v-if="newAt !== null" class="mt-4 space-y-2.5 rounded-xl bg-[#0e1621] p-3">
      <DateTimeInput24 v-model="newAt" class="field" />
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="newAt = null">Thôi</button>
        <button type="button" class="pbtn is-main" :disabled="loading" @click="changeTime">
          <Loader2 v-if="loading" class="h-4 w-4 animate-spin" /> Đổi giờ
        </button>
      </div>
    </div>
    <h4 class="mt-4 mb-1.5 font-semibold text-white">Đăng vào {{ spots }} nơi</h4>
    <div class="-mx-2">
      <ListRow
        v-for="i in items"
        :key="`${i.accountId}:${i.id}`"
        :title="i.chatTitle"
        :sub="`${nick(i.accountId)}, ${clockOf(i.scheduleDate * 1000)}`"
        still
      >
        <template #lead>
          <TelegramAvatar
            :account-id="i.accountId"
            :entity-id="i.chatId"
            :name="i.chatTitle"
            :fallback-color="accounts.getAccountById(i.accountId)?.color"
            size="rail"
          />
        </template>
        <template #end>
          <button
            type="button"
            class="icon-btn"
            :disabled="Boolean(busy) || removing"
            :title="`Đăng ngay vào ${i.chatTitle}`"
            :aria-label="`Đăng ngay vào ${i.chatTitle}`"
            @click="sendNow(i)"
          >
            <Loader2 v-if="busy === i.id" class="h-4.5 w-4.5 animate-spin" />
            <Send v-else class="h-4.5 w-4.5" />
          </button>
          <button
            v-if="items.length > 1"
            type="button"
            class="icon-btn"
            :disabled="Boolean(busy) || removing"
            :title="`Xoá bài hẹn ở ${i.chatTitle}`"
            :aria-label="`Xoá bài hẹn ở ${i.chatTitle}`"
            @click="remove([i])"
          >
            <Trash2 class="h-4.5 w-4.5" />
          </button>
        </template>
      </ListRow>
    </div>
    <p class="mt-3 text-xs text-[#93a3b4]">
      Bài này nằm sẵn trên Telegram, tắt điện thoại chạy nick vẫn đăng đúng giờ.
    </p>
    <template #foot>
      <div class="flex gap-2">
        <button
          type="button"
          class="pbtn flex-1"
          :disabled="loading"
          @click="newAt = toLocalDateTimeInput(new Date(at))"
        >
          <CalendarClock class="h-4 w-4" /> Đổi giờ
        </button>
        <button
          type="button"
          class="pbtn is-bad flex-1"
          :disabled="removing || Boolean(busy)"
          @click="remove(items)"
        >
          <Loader2 v-if="removing" class="h-4 w-4 animate-spin" />
          <Trash2 v-else class="h-4 w-4" />
          {{ spots > 1 ? `Xoá cả ${spots} nơi` : 'Xoá bài hẹn' }}
        </button>
      </div>
    </template>
  </SidePanel>
</template>

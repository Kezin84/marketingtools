<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ChevronDown,
  ExternalLink,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  UserCheck,
  X,
} from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import { useConfirmStore } from '@/stores/confirm';
import { isOpen, usePeopleStore } from '@/stores/people';
import { useToastStore } from '@/stores/toast';
import { timeAgo } from '@/utils/clock';
import type { MoreItem } from '@/utils/moreMenu';
import type { Invite } from '@/utils/peopleApi';
import { inviteTimes, inviteWhen } from '@/utils/peoplePlan';
import { queueLine } from '@/utils/peopleQueue';

/** Hàng chờ kết bạn của một nick */
const props = defineProps<{ nick: string }>();
defineEmits<{ nicks: []; paste: [] }>();
const PAGE = 200;
const store = usePeopleStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const queue = computed(() => store.queueOf(props.nick));
const tab = ref<'open' | 'sent' | 'friend' | 'skipped'>('open');
const lists = computed(() => {
  const { items } = queue.value;
  const done = (ok: (i: Invite) => boolean): Invite[] =>
    items.filter(ok).sort((a, b) => b.at - a.at);
  return {
    open: items.filter(isOpen).sort((a) => (a.state === 'sending' ? -1 : 0)),
    sent: done((i) => i.state === 'sent' || i.state === 'friend'),
    friend: done((i) => i.state === 'friend'),
    skipped: done((i) => i.state === 'skipped' || i.state === 'failed'),
  };
});
const tabs = computed(() => [
  { id: 'open' as const, label: 'Đang chờ', count: lists.value.open.length },
  { id: 'sent' as const, label: 'Đã mời', count: lists.value.sent.length },
  { id: 'friend' as const, label: 'Đồng ý', count: lists.value.friend.length },
  { id: 'skipped' as const, label: 'Bỏ qua', count: lists.value.skipped.length },
]);
const shownCount = ref(PAGE);
watch([tab, () => props.nick], () => (shownCount.value = PAGE));
const rows = computed(() => lists.value[tab.value].slice(0, shownCount.value));
/** Giờ dự kiến, tính lại mỗi khi hàng chờ đổi */
const times = computed(() =>
  tab.value === 'open' && !queue.value.paused && !queue.value.offline
    ? inviteTimes(queue.value, rows.value.filter((i) => i.state === 'waiting').length)
    : []
);
const when = (i: Invite, index: number): string => {
  if (i.state === 'sending') return 'Đang mời';
  if (tab.value !== 'open') return timeAgo(i.at);
  const k = index - rows.value.filter((r) => r.state === 'sending').length;
  const at = times.value[k];
  return at ? inviteWhen(at, k === 0) : '';
};
const line = computed(() => queueLine(queue.value));
const nameOf = (i: Invite): string =>
  i.name || (i.uid ? `UID ${i.uid}` : i.url.replace('https://www.facebook.com/', ''));

const retryable = computed(() => queue.value.items.filter((i) => i.retry).length);
const finished = computed(
  () => queue.value.items.filter((i) => !isOpen(i) && i.state !== 'sent').length
);
const menu = computed<MoreItem[]>(() => [
  {
    label: 'Xem ai đã đồng ý',
    icon: UserCheck,
    disabled: lists.value.sent.length === lists.value.friend.length,
    run: () => void check(),
  },
  ...(retryable.value
    ? [
        {
          label: `Mời lại ${retryable.value} người bị lỗi`,
          icon: RotateCcw,
          run: () => void store.controlQueue(props.nick, 'retry'),
        },
      ]
    : []),
  ...(finished.value
    ? [
        {
          label: 'Dọn người đã xong',
          icon: X,
          title: 'Bỏ khỏi danh sách những người đã đồng ý, đã bỏ qua',
          run: () => void store.controlQueue(props.nick, 'clear'),
        },
      ]
    : []),
  {
    label: 'Bỏ hết người đang chờ',
    icon: Trash2,
    disabled: !lists.value.open.length,
    run: () => void dropAll(),
  },
]);
async function check(): Promise<void> {
  if (await store.controlQueue(props.nick, 'check')) {
    toast.info('Đang xem, có người đồng ý thì điện thoại báo');
  }
}
async function dropAll(): Promise<void> {
  const ok = await confirm.ask({
    title: `Bỏ ${lists.value.open.length} người chưa mời?`,
    message: 'Các lời mời đã gửi vẫn giữ nguyên.',
    confirmText: 'Bỏ hết',
    variant: 'danger',
  });
  if (ok) await store.drop(props.nick);
}
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col text-sm">
    <div class="shrink-0 space-y-2.5 border-b border-black/30 bg-[#17212b] px-4 py-3 max-lg:px-3">
      <div class="flex items-center gap-2 lg:hidden">
        <button
          type="button"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
          aria-label="Đổi nick"
          @click="$emit('nicks')"
        >
          <MessengerNickAvatar :id="nick" size="md" />
          <span class="min-w-0 flex-1">
            <span class="flex items-baseline gap-2">
              <span class="min-w-0 flex-1 truncate font-semibold text-white">{{
                store.nickName(nick)
              }}</span>
              <span class="shrink-0 text-[13px] text-[#93a3b4] tabular-nums">{{
                queue.limitNow
                  ? `${queue.today}/${queue.limitNow} hôm nay`
                  : `${queue.today} hôm nay`
              }}</span>
            </span>
            <span
              class="block truncate text-[13px]"
              :class="
                line.tone === 'bad'
                  ? 'text-[#ffb4a8]'
                  : line.tone === 'wait'
                    ? 'text-[#ffc857]'
                    : 'text-[#93a3b4]'
              "
              >{{ line.text }}</span
            >
          </span>
          <ChevronDown class="h-5 w-5 shrink-0 text-[#93a3b4]" />
        </button>
      </div>
      <div class="flex items-center gap-1.5">
        <div class="-mx-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]">
          <button
            v-for="t in tabs"
            :key="t.id"
            type="button"
            class="chip"
            :class="tab === t.id ? 'is-on' : ''"
            :aria-pressed="tab === t.id"
            @click="tab = t.id"
          >
            <span v-if="t.id === 'friend' && t.count" class="h-2 w-2 rounded-full bg-[#4dcd7e]" />
            {{ t.label }} <span class="tabular-nums opacity-75">{{ t.count }}</span>
          </button>
        </div>
        <button
          v-if="lists.open.length || queue.paused"
          type="button"
          class="pbtn max-xl:!px-3"
          :class="queue.paused ? 'is-main' : ''"
          :disabled="store.acting"
          :aria-label="queue.paused ? 'Chạy tiếp' : 'Tạm dừng'"
          @click="store.controlQueue(nick, queue.paused ? 'resume' : 'pause')"
        >
          <Loader2 v-if="store.acting" class="h-4 w-4 animate-spin" />
          <component :is="queue.paused ? Play : Pause" v-else class="h-4 w-4" />
          <span class="max-xl:hidden">{{ queue.paused ? 'Chạy tiếp' : 'Tạm dừng' }}</span>
        </button>
        <MoreMenu :items="menu" label="Thêm" />
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] p-2 lg:p-2.5">
      <p
        v-if="queue.paused && queue.pauseReason"
        role="alert"
        class="mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]"
      >
        <b class="block text-white">Đã tự dừng</b>
        {{ queue.pauseReason }} Xử lý xong trên Facebook rồi bấm Chạy tiếp.
      </p>
      <p
        v-else-if="queue.offline && lists.open.length"
        class="mb-2 rounded-xl bg-[#8a5d10]/25 px-3 py-2.5 text-[#ffd685]"
      >
        {{ queue.offline }}. Hết vướng thì tự mời tiếp.
      </p>
      <div
        v-for="(i, index) in rows"
        :key="i.id"
        class="mb-0.5 flex items-center gap-3 rounded-xl px-2.5 py-2"
        :class="tab === 'open' && index === 0 && !queue.paused ? 'bg-(--chat-own)/45' : ''"
        style="content-visibility: auto; contain-intrinsic-size: auto 58px"
      >
        <FacebookAvatar :src="i.avatar" :name="nameOf(i)" />
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold text-white">{{ nameOf(i) }}</span>
          <span
            class="block truncate text-[13px]"
            :class="i.state === 'failed' ? 'text-[#ffb4a8]' : 'text-[#93a3b4]'"
            :title="i.error || i.source"
            >{{ i.error || i.source }}</span
          >
        </span>
        <span
          v-if="tab === 'sent' && i.state === 'friend'"
          class="shrink-0 rounded-full bg-[#1d4a35] px-2.5 py-0.5 text-xs font-semibold text-[#7ee0a0]"
          >Đồng ý</span
        >
        <span
          class="shrink-0 text-[13px] tabular-nums"
          :class="
            tab === 'open' && index === 0 ? 'font-semibold text-(--chat-tick)' : 'text-[#93a3b4]'
          "
          >{{ when(i, index) }}</span
        >
        <button
          v-if="i.state === 'waiting'"
          type="button"
          class="icon-btn"
          title="Bỏ người này"
          :aria-label="`Bỏ ${nameOf(i)}`"
          :disabled="store.acting"
          @click="store.drop(nick, [i.id])"
        >
          <X class="h-4 w-4" />
        </button>
        <a
          v-else
          :href="i.url"
          target="_blank"
          rel="noopener noreferrer"
          class="icon-btn"
          title="Xem trang cá nhân trên Facebook"
          :aria-label="`Xem trang cá nhân của ${nameOf(i)}`"
        >
          <ExternalLink class="h-4 w-4" />
        </a>
      </div>
      <button
        v-if="lists[tab].length > shownCount"
        type="button"
        class="pbtn mx-auto my-2 !flex"
        @click="shownCount += PAGE"
      >
        Hiện thêm, còn {{ lists[tab].length - shownCount }} người
      </button>
      <div v-if="!lists[tab].length" class="py-14 text-center text-[#93a3b4]">
        <template v-if="tab === 'open'">
          <p>Nick này chưa có ai chờ mời.</p>
          <button type="button" class="pbtn is-main mt-3" @click="$emit('paste')">
            Dán danh sách
          </button>
        </template>
        <p v-else>
          {{
            tab === 'sent'
              ? 'Chưa mời ai.'
              : tab === 'friend'
                ? 'Chưa có ai đồng ý.'
                : 'Không có ai bị bỏ qua.'
          }}
        </p>
      </div>
    </div>
  </div>
</template>

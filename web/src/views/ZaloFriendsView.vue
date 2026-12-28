<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Check,
  Loader2,
  Pause,
  Phone,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import PageRail from '@/components/page/PageRail.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import ZaloAddFriend from '@/components/zalo/ZaloAddFriend.vue';
import ZaloInviteMany from '@/components/zalo/ZaloInviteMany.vue';
import ZaloNickGate from '@/components/zalo/ZaloNickGate.vue';
import NickBody from '@/components/nick/NickBody.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import type { MoreItem } from '@/utils/moreMenu';
import { zaloFriendApi, type ZaloFriendItem } from '@/utils/zaloApi';
import { useZaloFriendQueues } from '@/utils/zaloFriendQueue';
import { useZaloNickRows } from '@/utils/zaloNickRows';

/** Kết bạn Zalo bằng số điện thoại: nhiều số gửi cách quãng, hoặc tìm từng số. */
const MAX_SHOWN = 200;
const STATES: Record<
  ZaloFriendItem['state'],
  { label: string; tone: 'main' | 'good' | 'bad' | 'mute'; sub: 'dim' | 'good' | 'bad' }
> = {
  waiting: { label: 'Đang chờ', tone: 'mute', sub: 'dim' },
  sending: { label: 'Đang gửi', tone: 'main', sub: 'dim' },
  sent: { label: 'Đã gửi lời mời', tone: 'good', sub: 'good' },
  friend: { label: 'Đã kết bạn', tone: 'good', sub: 'good' },
  already: { label: 'Là bạn từ trước', tone: 'mute', sub: 'dim' },
  failed: { label: 'Lỗi', tone: 'bad', sub: 'bad' },
};
const { rows: nicks, nick, pick } = useZaloNickRows('telehub_zalo_friend_nick');
const nickId = computed(() => nick.value?.id || '');
const queues = useZaloFriendQueues(() => nickId.value);
const {
  queue,
  open: waitingList,
  done,
  waiting,
  failed,
  waitingByNick,
  status,
  busy,
  run,
} = queues;
const confirm = useConfirmStore();
const layout = useLayoutStore();

const rows = computed(() =>
  nicks.value.map((r) => ({ ...r, count: waitingByNick.value[r.id] || 0 }))
);
const tab = ref('open');
const tabs = computed(() => [
  { id: 'open', label: 'Đang chờ', count: waitingList.value.length },
  { id: 'done', label: 'Đã xong', count: done.value.length },
]);
const search = ref('');
const localPhone = (phone: string): string => phone.replace(/^84(?=\d{9,10}$)/, '0');
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = tab.value === 'open' ? waitingList.value : done.value;
  return q
    ? list.filter((i) => `${i.name} ${localPhone(i.phone)} ${i.phone}`.toLowerCase().includes(q))
    : list;
});
const iconOf = (i: ZaloFriendItem) =>
  i.state === 'failed' ? X : ['sent', 'friend', 'already'].includes(i.state) ? Check : Phone;

/** Phần chính: thêm nhiều số hay tìm một số. Điện thoại chỉ mở khi bấm dấu cộng */
const pane = ref(false);
const way = ref('many');
const WAYS = [
  { id: 'many', label: 'Nhiều số' },
  { id: 'one', label: 'Một số' },
];
/** Danh sách đang dán dở của từng nick */
const lists = ref<Record<string, string>>({});

const menu = computed<MoreItem[]>(() => [
  ...(failed.value
    ? [
        {
          label: `Gửi lại ${failed.value} số lỗi`,
          icon: RotateCcw,
          run: () => void run(() => zaloFriendApi.control(nickId.value, 'retry')),
        },
      ]
    : []),
  ...(done.value.length
    ? [
        {
          label: 'Dọn số đã xong',
          icon: Check,
          run: () => void run(() => zaloFriendApi.control(nickId.value, 'clear')),
        },
      ]
    : []),
  ...(waiting.value
    ? [{ label: 'Bỏ hết số đang chờ', icon: Trash2, run: () => void dropAll() }]
    : []),
]);
async function dropAll(): Promise<void> {
  const ok = await confirm.ask({
    title: `Bỏ ${waiting.value} số chưa gửi?`,
    message: 'Các lời mời đã gửi vẫn giữ nguyên.',
    confirmText: 'Bỏ hết',
    variant: 'danger',
  });
  if (ok) await run(() => zaloFriendApi.drop(nickId.value));
}
</script>

<template>
  <ZaloNickGate :ready="Boolean(nick)">
    <PageColumns v-if="nick" :open="pane">
      <template #rail>
        <PageRail
          :model-value="nick.id"
          title="Nick Zalo"
          add-to="/zalo"
          :rows="rows"
          count-title="Số đang chờ gửi lời mời"
          @update:model-value="pick"
        />
      </template>
      <template #list>
        <ListPane
          v-model:search="search"
          rail
          title="Kết bạn"
          :sub="nick.name"
          :placeholder="waitingList.length + done.length > 6 ? 'Tìm số, tên' : ''"
        >
          <template #lead><NickPicture :nick="nick" /></template>
          <template #actions>
            <MoreMenu v-if="menu.length" :items="menu" label="Thêm" />
            <button
              type="button"
              class="icon-btn lg:hidden"
              aria-label="Thêm số"
              @click="pane = true"
            >
              <Plus class="h-5 w-5" />
            </button>
          </template>
          <template #filters>
            <SegTabs v-model="tab" :tabs="tabs" label="Lọc số" class="mx-3 mb-2.5" />
          </template>
          <ListRow
            v-for="i in shown.slice(0, MAX_SHOWN)"
            :key="i.id"
            still
            :title="i.name || localPhone(i.phone)"
            :right="i.name ? localPhone(i.phone) : ''"
            :sub="i.error || STATES[i.state].label"
            :sub-tone="STATES[i.state].sub"
            :icon="iconOf(i)"
            :tone="STATES[i.state].tone"
          >
            <template v-if="i.state === 'waiting'" #end>
              <button
                type="button"
                class="icon-btn"
                :disabled="busy"
                :aria-label="`Bỏ số ${localPhone(i.phone)}`"
                title="Bỏ số này"
                @click="run(() => zaloFriendApi.drop(nickId, [i.id]))"
              >
                <X class="h-4 w-4" />
              </button>
            </template>
          </ListRow>
          <p v-if="shown.length > MAX_SHOWN" class="py-3 text-center text-[13px] text-[#93a3b4]">
            Còn {{ shown.length - MAX_SHOWN }} số nữa.
          </p>
          <div v-if="!shown.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
            <p>{{ tab === 'open' ? 'Không có số nào đang chờ.' : 'Chưa có số nào gửi xong.' }}</p>
            <button
              v-if="tab === 'open' && !layout.isDesktop"
              type="button"
              class="pbtn is-main mt-3"
              @click="pane = true"
            >
              <Plus class="h-4 w-4" /> Thêm số
            </button>
          </div>
          <template v-if="queue && waitingList.length" #foot>
            <div class="flex items-center gap-2">
              <p
                class="min-w-0 flex-1 text-[13px] break-words"
                :class="queue.paused || queue.offline ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
              >
                {{ status }}
              </p>
              <button
                type="button"
                class="pbtn"
                :disabled="busy"
                @click="
                  run(() => zaloFriendApi.control(nickId, queue?.paused ? 'resume' : 'pause'))
                "
              >
                <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
                <Play v-else-if="queue.paused" class="h-4 w-4" />
                <Pause v-else class="h-4 w-4" />
                {{ queue.paused ? 'Chạy tiếp' : 'Tạm dừng' }}
              </button>
            </div>
          </template>
        </ListPane>
      </template>

      <PageHead back title="Gửi lời mời kết bạn" :sub="nick.name" @back="pane = false">
        <template #lead>
          <span
            class="flex h-10 w-10 items-center justify-center rounded-full bg-(--chat-main) text-white"
          >
            <UserPlus class="h-5 w-5" />
          </span>
        </template>
        <SegTabs v-model="way" :tabs="WAYS" label="Cách thêm" class="w-52 max-lg:hidden" />
      </PageHead>
      <div class="bg-[#17212b] px-3 pt-1 pb-2.5 lg:hidden">
        <SegTabs v-model="way" :tabs="WAYS" label="Cách thêm" />
      </div>
      <ZaloInviteMany
        v-if="way === 'many'"
        :key="nick.id"
        :model-value="lists[nick.id] || ''"
        :nick="nick.id"
        :queues="queues"
        @update:model-value="lists[nick.id] = $event"
        @added="
          tab = 'open';
          pane = false;
        "
      />
      <NickBody v-else :key="nick.id">
        <section class="pcard"><ZaloAddFriend :nick="nick.id" /></section>
      </NickBody>
    </PageColumns>
  </ZaloNickGate>
</template>

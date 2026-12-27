<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Archive, Bell, BellOff, Eye, EyeOff, Pin, Search } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import type { AccountDoc, DialogDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

/** Nhóm và kênh của một nick Telegram: tắt thông báo, chọn nhóm cho tin vào hộp thư. */
const props = defineProps<{ account: AccountDoc }>();
defineEmits<{ close: [] }>();

const accounts = useAccountsStore();
const toast = useToastStore();
const search = ref('');
const folder = ref('all');
const busy = ref('');
onMounted(() => accounts.watchDialogs(props.account.id));

const all = computed(() => accounts.dialogsByAccount[props.account.id] || []);
const tabs = computed(() => [
  { id: 'all', label: 'Tất cả', count: all.value.length },
  { id: 'main', label: 'Đang dùng' },
  { id: 'archived', label: 'Lưu trữ', count: all.value.filter((d) => d.archived).length },
]);
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return all.value
    .filter(
      (d) =>
        (folder.value === 'all' || Boolean(d.archived) === (folder.value === 'archived')) &&
        (!q || d.title.toLowerCase().includes(q))
    )
    .sort(
      (a, b) =>
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        (b.lastMessageAt || 0) - (a.lastMessageAt || 0)
    );
});

const KIND: Record<DialogDoc['type'], string> = {
  private: 'Chat riêng',
  group: 'Nhóm',
  supergroup: 'Nhóm',
  channel: 'Kênh',
};
const describe = (d: DialogDoc): string =>
  [
    KIND[d.type],
    d.isForum && `${d.topics.length} chủ đề`,
    d.type !== 'private' && (d.canSendMessages ? 'đăng được' : 'chỉ đọc'),
  ]
    .filter(Boolean)
    .join(' · ');

async function run(id: string, work: () => Promise<unknown>, done: string): Promise<void> {
  if (busy.value) return;
  busy.value = id;
  try {
    await work();
    toast.success(done);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}
const mute = (d: DialogDoc): Promise<void> =>
  run(
    d.id,
    () => dispatchWorkerCommand('mute_chat', { chatId: d.id, muted: !d.muted }, props.account.id),
    d.muted ? 'Đã bật lại thông báo' : 'Đã tắt thông báo, trên Telegram cũng tắt'
  );
const watchInbox = (d: DialogDoc): Promise<void> =>
  run(
    d.id,
    () => accounts.toggleDialogWatchInbox(props.account.id, d.id, !d.watchInbox),
    d.watchInbox
      ? `Tin của ${d.title} không vào hộp thư nữa`
      : `Mọi tin của ${d.title} sẽ vào hộp thư`
  );
</script>

<template>
  <SidePanel title="Nhóm và kênh" :sub="account.nick" wide @close="$emit('close')">
    <p class="mb-3 text-[13px] text-[#93a3b4]">
      Bình thường chỉ tin riêng và tin nhắc tên mới vào trang Tin nhắn. Bấm hình con mắt ở nhóm nào
      thì mọi tin của nhóm đó cũng vào.
    </p>
    <SegTabs v-model="folder" :tabs="tabs" label="Lọc nhóm" />
    <label
      class="mt-2.5 flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 max-lg:h-[42px]"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        placeholder="Tìm nhóm"
        aria-label="Tìm nhóm"
        class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
      />
    </label>
    <p v-if="!shown.length" class="py-10 text-center text-[#93a3b4]">
      {{
        all.length
          ? 'Không có nhóm nào khớp.'
          : 'Chưa có nhóm nào. Bấm Tải lại ở trang của nick này.'
      }}
    </p>
    <ul v-else class="-mx-2 mt-2">
      <li
        v-for="d in shown"
        :key="d.id"
        class="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/4"
        style="content-visibility: auto; contain-intrinsic-size: auto 56px"
      >
        <TelegramAvatar
          :account-id="account.id"
          :entity-id="d.id"
          :has-photo="d.hasPhoto !== false"
          :name="d.title"
          size="md"
        />
        <div class="min-w-0 flex-1">
          <p class="flex items-center gap-1.5 text-sm font-semibold text-white">
            <Pin
              v-if="d.pinned"
              class="h-3.5 w-3.5 shrink-0 text-(--chat-tick)"
              aria-label="Đã ghim"
            />
            <span class="truncate">{{ d.title }}</span>
            <Archive
              v-if="d.archived"
              class="h-3.5 w-3.5 shrink-0 text-[#93a3b4]"
              aria-label="Trong lưu trữ"
            />
          </p>
          <p class="truncate text-[13px] text-[#93a3b4]">{{ describe(d) }}</p>
        </div>
        <button
          type="button"
          class="icon-btn"
          :disabled="busy === d.id"
          :title="d.muted ? 'Đang tắt thông báo, bấm để bật lại' : 'Tắt thông báo'"
          :aria-label="`${d.muted ? 'Bật' : 'Tắt'} thông báo ${d.title}`"
          @click="mute(d)"
        >
          <BellOff v-if="d.muted" class="h-4.5 w-4.5 text-[#ffb4a8]" />
          <Bell v-else class="h-4.5 w-4.5" />
        </button>
        <button
          v-if="d.type !== 'private'"
          type="button"
          class="icon-btn"
          :class="d.watchInbox ? 'is-on' : ''"
          :disabled="busy === d.id"
          :aria-pressed="Boolean(d.watchInbox)"
          :title="
            d.watchInbox ? 'Mọi tin đang vào hộp thư, bấm để thôi' : 'Cho mọi tin vào hộp thư'
          "
          :aria-label="`Cho mọi tin của ${d.title} vào hộp thư`"
          @click="watchInbox(d)"
        >
          <Eye v-if="d.watchInbox" class="h-4.5 w-4.5" />
          <EyeOff v-else class="h-4.5 w-4.5" />
        </button>
      </li>
    </ul>
  </SidePanel>
</template>

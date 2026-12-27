<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RefreshCw, Search } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { DialogDoc } from '@/types';
import { foldText } from '@/utils/listChips';

/** Chọn một nhóm để chỉ xem lịch của nhóm đó, đồng thời hỏi Telegram xem nhóm đang hẹn bài nào. */
const props = defineProps<{ account: string; chat: string; loading: boolean }>();
const emit = defineEmits<{ close: []; pick: [accountId: string, d: DialogDoc]; clear: [] }>();
const accounts = useAccountsStore();
const nick = ref(props.account);
const search = ref('');
const kind = ref('all');
const KINDS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'has', label: 'Có bài hẹn' },
  { id: 'group', label: 'Nhóm' },
  { id: 'channel', label: 'Kênh' },
  { id: 'forum', label: 'Có chủ đề' },
  { id: 'private', label: 'Khách' },
  { id: 'archived', label: 'Đã lưu trữ' },
];

watch(
  nick,
  (id) => {
    if (id) accounts.watchDialogs(id);
  },
  { immediate: true }
);
const waiting = computed(() => {
  const n: Record<string, number> = {};
  for (const i of accounts.nativeScheduledByAccount[nick.value] || [])
    n[i.chatId] = (n[i.chatId] || 0) + 1;
  return n;
});
const rows = computed(() => {
  const q = foldText(search.value.trim());
  const k = kind.value;
  return (accounts.dialogsByAccount[nick.value] || [])
    .filter((d) => {
      if (q) return foldText(`${d.title} ${d.username || ''}`).includes(q);
      if (k === 'has') return waiting.value[d.id]! > 0;
      if (k === 'archived') return Boolean(d.archived);
      if (d.archived) return false;
      if (k === 'group') return d.type === 'group' || d.type === 'supergroup';
      if (k === 'forum') return d.isForum;
      return k === 'all' || d.type === k;
    })
    .sort(
      (a, b) =>
        Number(b.id === props.chat) - Number(a.id === props.chat) ||
        Number(Boolean(waiting.value[b.id])) - Number(Boolean(waiting.value[a.id])) ||
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        (b.lastMessageAt || 0) - (a.lastMessageAt || 0)
    );
});
const typeName = (d: DialogDoc): string =>
  d.isForum
    ? 'Nhóm có chủ đề'
    : d.type === 'channel'
      ? 'Kênh'
      : d.type === 'private'
        ? 'Khách'
        : 'Nhóm';
</script>

<template>
  <SidePanel
    title="Xem lịch của một nhóm"
    sub="Bấm nhóm nào thì lấy bài hẹn của nhóm đó"
    @close="emit('close')"
  >
    <label class="block">
      <span class="mb-1 block text-[#93a3b4]">Nick</span>
      <select v-model="nick" class="field w-full">
        <option v-if="!nick" value="" disabled>Chọn nick</option>
        <option v-for="a in accounts.orderedAccounts" :key="a.id" :value="a.id">
          {{ a.nick }}
        </option>
      </select>
    </label>
    <template v-if="nick">
      <label class="relative mt-3 block">
        <Search class="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#93a3b4]" />
        <input
          v-model="search"
          type="search"
          class="field w-full !pl-9"
          placeholder="Tìm nhóm, kênh"
          aria-label="Tìm nhóm, kênh"
        />
      </label>
      <div class="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto">
        <button
          v-for="k in KINDS"
          :key="k.id"
          type="button"
          class="chip"
          :class="kind === k.id && !search ? 'is-on' : ''"
          @click="
            kind = k.id;
            search = '';
          "
        >
          {{ k.label }}
        </button>
      </div>
      <div class="-mx-2 mt-2">
        <ListRow
          v-for="d in rows"
          :key="d.id"
          :title="d.title"
          :sub="typeName(d) + (d.username ? ` · @${d.username}` : '')"
          :on="d.id === chat && nick === account"
          @click="emit('pick', nick, d)"
        >
          <template #lead>
            <TelegramAvatar
              :account-id="nick"
              :entity-id="d.id"
              :has-photo="d.hasPhoto !== false"
              :name="d.title"
              :fallback-color="accounts.getAccountById(nick)?.color"
              size="rail"
            />
          </template>
          <template #end>
            <RefreshCw
              v-if="loading && d.id === chat"
              class="h-4 w-4 animate-spin text-[#93a3b4]"
              aria-label="Đang lấy lịch"
            />
            <span v-else-if="waiting[d.id]" class="text-xs text-[#93a3b4]"
              >{{ waiting[d.id] }} bài</span
            >
          </template>
        </ListRow>
        <p v-if="!rows.length" class="px-4 py-8 text-center text-[#93a3b4]">
          Không có nhóm nào khớp.
        </p>
      </div>
    </template>
    <template v-if="chat" #foot>
      <button type="button" class="pbtn w-full" @click="emit('clear')">Xem lại tất cả nhóm</button>
    </template>
  </SidePanel>
</template>

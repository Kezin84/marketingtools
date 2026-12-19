<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  AtSign,
  Loader2,
  MessageCircle,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-vue-next';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import { dispatchWorkerCommand } from '@/utils/commands';
import { formatShortTime } from '@/utils/time';

const inboxStore = useInboxStore();
const accountsStore = useAccountsStore();
const toast = useToastStore();

const search = ref('');
const activeTab = ref<'all' | 'unread' | 'dm' | 'mention_reply' | 'group'>('all');
const selectedAccountId = ref<string>('all');

// On-demand open any dialog from synced dialogs
const showOpenDialogModal = ref(false);
const pickerAccountId = ref('');
const pickerSearch = ref('');
const openingDialogId = ref<string | null>(null);

const filteredConversations = computed(() => {
  const q = search.value.trim().toLowerCase();
  return inboxStore.conversations.filter((c) => {
    if (selectedAccountId.value !== 'all' && c.accountId !== selectedAccountId.value) {
      return false;
    }
    if (activeTab.value === 'unread' && !(c.unreadCount > 0)) return false;
    if (activeTab.value === 'dm' && c.chatType !== 'private') return false;
    if (activeTab.value === 'mention_reply' && c.category !== 'mention_reply') return false;
    if (activeTab.value === 'group' && c.chatType === 'private') return false;
    if (q) {
      const hay = `${c.chatTitle} ${c.accountNick} ${c.lastMessageText} ${c.lastMessageSender}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

const pickerDialogs = computed(() => {
  if (!pickerAccountId.value) return [];
  const list = accountsStore.dialogsByAccount[pickerAccountId.value] || [];
  const q = pickerSearch.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (d) =>
      d.title.toLowerCase().includes(q) ||
      (d.username || '').toLowerCase().includes(q)
  );
});

function openDialogPicker() {
  const firstOnline = accountsStore.onlineAccounts[0] || accountsStore.accounts[0];
  pickerAccountId.value = firstOnline?.id || '';
  if (pickerAccountId.value) {
    accountsStore.watchDialogs(pickerAccountId.value);
  }
  pickerSearch.value = '';
  showOpenDialogModal.value = true;
}

function handlePickerAccountChange() {
  if (pickerAccountId.value) {
    accountsStore.watchDialogs(pickerAccountId.value);
  }
}

async function openDialogInInbox(chatId: string) {
  if (!pickerAccountId.value) return;
  openingDialogId.value = chatId;
  try {
    const res = await dispatchWorkerCommand<{ conversationId: string }>(
      'fetch_history',
      { chatId, limit: 40 },
      pickerAccountId.value
    );
    inboxStore.selectConversation(res.conversationId || `${pickerAccountId.value}__${chatId}`);
    showOpenDialogModal.value = false;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    openingDialogId.value = null;
  }
}
</script>

<template>
  <div class="flex h-full w-88 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70">
    <!-- Top Header + Search -->
    <div class="space-y-2.5 border-b border-slate-800 p-3.5">
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-bold text-white">Hộp thư 11 tài khoản</h2>
        <button
          type="button"
          class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25"
          title="Tải lịch sử từ bất kỳ nhóm/chat nào"
          @click="openDialogPicker"
        >
          <Plus class="h-3.5 w-3.5" />
          <span>Mở chat</span>
        </button>
      </div>

      <div class="relative">
        <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          v-model="search"
          type="text"
          placeholder="Tìm khách hàng, nhóm, nội dung..."
          class="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
        />
      </div>

      <!-- Category Tabs -->
      <div class="flex gap-1 overflow-x-auto pb-0.5 text-[11px] font-medium">
        <button
          v-for="t in [
            { id: 'all', label: 'Tất cả' },
            { id: 'unread', label: 'Chưa đọc' },
            { id: 'dm', label: 'DM' },
            { id: 'mention_reply', label: 'Reply/Tag' },
            { id: 'group', label: 'Nhóm' },
          ]"
          :key="t.id"
          type="button"
          class="shrink-0 rounded-lg px-2.5 py-1 transition"
          :class="
            activeTab === t.id
              ? 'bg-sky-500 text-white'
              : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
          "
          @click="activeTab = t.id as typeof activeTab"
        >
          {{ t.label }}
        </button>
      </div>

      <!-- Account Filter Pills -->
      <div class="flex gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          class="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] transition"
          :class="
            selectedAccountId === 'all'
              ? 'border-sky-500 bg-sky-500/15 text-sky-300'
              : 'border-slate-700/80 text-slate-400 hover:border-slate-600'
          "
          @click="selectedAccountId = 'all'"
        >
          Tất cả acc
        </button>
        <button
          v-for="acc in accountsStore.accounts"
          :key="acc.id"
          type="button"
          class="flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] transition"
          :class="
            selectedAccountId === acc.id
              ? 'border-sky-500 bg-sky-500/15 text-white'
              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
          "
          @click="selectedAccountId = acc.id"
        >
          <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: acc.color }" />
          <span class="max-w-24 truncate">{{ acc.nick }}</span>
          <span
            v-if="inboxStore.unreadByAccount[acc.id]"
            class="rounded-full bg-sky-500 px-1.5 text-[10px] font-bold text-white"
          >
            {{ inboxStore.unreadByAccount[acc.id] }}
          </span>
        </button>
      </div>
    </div>

    <!-- Conversation List -->
    <div class="flex-1 overflow-y-auto">
      <div
        v-if="filteredConversations.length === 0"
        class="px-5 py-12 text-center text-xs text-slate-500"
      >
        <MessageCircle class="mx-auto mb-2 h-8 w-8 opacity-40" />
        <p class="font-medium text-slate-400">Chưa có hội thoại nào phù hợp</p>
        <p class="mt-1 leading-relaxed">
          Tin nhắn riêng (DM) và người reply/tag bài của 11 acc sẽ tự động đổ về đây realtime. Hoặc bấm <b>+ Mở chat</b> để kéo tin từ nhóm bất kỳ.
        </p>
      </div>

      <button
        v-for="conv in filteredConversations"
        :key="conv.id"
        type="button"
        class="flex w-full items-start gap-3 border-b border-slate-800/60 px-3.5 py-3 text-left transition"
        :class="
          inboxStore.activeConversationId === conv.id
            ? 'bg-sky-500/12'
            : 'hover:bg-slate-800/40'
        "
        @click="inboxStore.selectConversation(conv.id)"
      >
        <!-- Avatar -->
        <div
          class="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
          :style="{ backgroundColor: conv.accountColor || '#0ea5e9' }"
        >
          {{ (conv.chatTitle || '?').slice(0, 1).toUpperCase() }}
          <span
            class="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-slate-900 bg-slate-800 text-slate-200"
          >
            <Users v-if="conv.chatType !== 'private'" class="h-2.5 w-2.5" />
            <MessageCircle v-else class="h-2.5 w-2.5" />
          </span>
        </div>

        <!-- Meta -->
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-2">
            <p class="truncate text-xs font-semibold text-white">
              {{ conv.chatTitle }}
            </p>
            <span class="shrink-0 text-[10px] text-slate-500">
              {{ formatShortTime(conv.lastMessageAt) }}
            </span>
          </div>

          <div class="mt-0.5 flex items-center gap-1.5">
            <span
              class="inline-flex max-w-28 items-center gap-1 truncate rounded px-1.5 py-0.5 text-[10px] font-semibold"
              :style="{
                backgroundColor: `${conv.accountColor || '#0ea5e9'}24`,
                color: conv.accountColor || '#38bdf8',
              }"
            >
              {{ conv.accountNick }}
            </span>
            <span
              v-if="conv.category === 'mention_reply'"
              class="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-300"
            >
              <AtSign class="h-2.5 w-2.5" />
              Reply/Tag
            </span>
          </div>

          <div class="mt-1 flex items-center justify-between gap-2">
            <p class="truncate text-xs text-slate-400">
              <span v-if="conv.lastMessageOut" class="text-sky-400">Bạn: </span>
              <span v-else-if="conv.chatType !== 'private'" class="text-slate-300">
                {{ conv.lastMessageSender }}:
              </span>
              {{ conv.lastMessageText || '...' }}
            </p>
            <span
              v-if="conv.unreadCount > 0"
              class="shrink-0 rounded-full bg-sky-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
            >
              {{ conv.unreadCount }}
            </span>
          </div>
        </div>
      </button>
    </div>

    <!-- Modal: Open any synced dialog on demand -->
    <div
      v-if="showOpenDialogModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      @click.self="showOpenDialogModal = false"
    >
      <div class="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div class="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
          <h3 class="text-sm font-bold text-white">Mở hội thoại / nhóm từ Telegram</h3>
          <button type="button" class="text-slate-400 hover:text-white" @click="showOpenDialogModal = false">
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="space-y-2.5 border-b border-slate-800 p-3.5 text-xs">
          <select
            v-model="pickerAccountId"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            @change="handlePickerAccountChange"
          >
            <option value="">-- Chọn tài khoản --</option>
            <option v-for="acc in accountsStore.accounts" :key="acc.id" :value="acc.id">
              {{ acc.nick }} ({{ acc.status }})
            </option>
          </select>
          <input
            v-model="pickerSearch"
            type="text"
            placeholder="Lọc tên nhóm / người dùng..."
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>

        <div class="flex-1 overflow-y-auto p-2">
          <p v-if="pickerDialogs.length === 0" class="py-8 text-center text-xs text-slate-500">
            Chưa có danh sách nhóm cho tài khoản này. Vào mục <b>Tài khoản</b> bấm <b>Đồng bộ nhóm</b> trước nhé.
          </p>
          <button
            v-for="dlg in pickerDialogs"
            :key="dlg.id"
            type="button"
            class="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs hover:bg-slate-800"
            :disabled="openingDialogId === dlg.id"
            @click="openDialogInInbox(dlg.id)"
          >
            <div class="min-w-0">
              <p class="truncate font-medium text-slate-100">{{ dlg.title }}</p>
              <p class="text-[11px] text-slate-500">
                {{ dlg.type }} {{ dlg.username ? `· @${dlg.username}` : '' }}
              </p>
            </div>
            <Loader2 v-if="openingDialogId === dlg.id" class="h-4 w-4 animate-spin text-sky-400" />
            <span v-else class="text-[11px] text-sky-400">Mở</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

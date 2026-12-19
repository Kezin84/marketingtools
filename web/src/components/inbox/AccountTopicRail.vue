<script setup lang="ts">
import { ref } from 'vue';
import { Layers, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';

defineProps<{
  selectedAccountId: string;
}>();

const emit = defineEmits<{
  (e: 'select', accountId: string): void;
}>();

const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();
const compact = ref(false);
</script>

<template>
  <aside
    class="flex h-full shrink-0 flex-col border-r border-slate-800/90 bg-slate-950/90 transition-all duration-200"
    :class="compact ? 'w-[76px]' : 'w-52'"
  >
    <!-- Header -->
    <div
      class="flex items-center border-b border-slate-800/80 px-3 py-3"
      :class="compact ? 'justify-center' : 'justify-between'"
    >
      <div v-if="!compact" class="min-w-0">
        <p class="truncate text-xs font-bold tracking-wide text-slate-200 uppercase">
          Tài khoản ({{ accountsStore.accounts.length }})
        </p>
        <p class="text-[10px] text-emerald-400">
          {{ accountsStore.onlineAccounts.length }} đang online
        </p>
      </div>
      <button
        type="button"
        class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        :title="compact ? 'Mở rộng cột tài khoản' : 'Thu gọn cột tài khoản'"
        @click="compact = !compact"
      >
        <PanelLeftOpen v-if="compact" class="h-4 w-4" />
        <PanelLeftClose v-else class="h-4 w-4" />
      </button>
    </div>

    <!-- Vertical Topic-Style Accounts Stack -->
    <div class="flex-1 space-y-1 overflow-y-auto p-2">
      <!-- All Accounts Topic -->
      <button
        type="button"
        class="group relative flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition"
        :class="[
          compact ? 'justify-center px-1.5' : '',
          selectedAccountId === 'all'
            ? 'bg-sky-500/15 text-white ring-1 ring-inset ring-sky-500/35'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
        ]"
        title="Tất cả tài khoản"
        @click="emit('select', 'all')"
      >
        <span
          v-if="selectedAccountId === 'all'"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
        />
        <div class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow">
          <Layers class="h-4 w-4" />
          <span
            v-if="compact && inboxStore.totalUnread > 0"
            class="absolute -top-1 -right-1 rounded-full bg-sky-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
          >
            {{ inboxStore.totalUnread > 99 ? '99+' : inboxStore.totalUnread }}
          </span>
        </div>

        <template v-if="!compact">
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-bold">Tất cả nick</p>
            <p class="truncate text-[10px] text-slate-400">
              {{ accountsStore.accounts.length }} tài khoản
            </p>
          </div>
          <span
            v-if="inboxStore.totalUnread > 0"
            class="shrink-0 rounded-full bg-sky-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
          >
            {{ inboxStore.totalUnread > 99 ? '99+' : inboxStore.totalUnread }}
          </span>
        </template>
      </button>

      <div class="my-1.5 border-t border-slate-800/70" />

      <!-- Individual Account Rows (Vertical Topic List) -->
      <button
        v-for="acc in accountsStore.accounts"
        :key="acc.id"
        type="button"
        class="group relative flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition"
        :class="[
          compact ? 'justify-center px-1.5' : '',
          selectedAccountId === acc.id
            ? 'bg-slate-800/90 text-white ring-1 ring-inset ring-slate-700'
            : 'text-slate-300 hover:bg-slate-800/50 hover:text-white',
        ]"
        :title="`${acc.nick}${acc.username ? ` (@${acc.username})` : ''}`"
        @click="emit('select', acc.id)"
      >
        <!-- Active colored vertical bar (Telegram Topic style) -->
        <span
          v-if="selectedAccountId === acc.id"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full"
          :style="{ backgroundColor: acc.color || '#38bdf8' }"
        />

        <!-- Real Telegram Avatar + Live Online Dot -->
        <div class="relative shrink-0">
          <TelegramAvatar
            :account-id="acc.id"
            entity-id="me"
            :has-photo="acc.hasPhoto"
            :name="acc.nick"
            :fallback-color="acc.color"
            size="sm"
          />
          <span
            class="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-slate-950"
            :class="
              acc.status === 'online'
                ? 'bg-emerald-400'
                : acc.status === 'connecting'
                  ? 'bg-amber-400'
                  : 'bg-slate-500'
            "
          />
          <span
            v-if="compact && inboxStore.unreadByAccount[acc.id]"
            class="absolute -top-1 -right-1 rounded-full bg-sky-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
          >
            {{ inboxStore.unreadByAccount[acc.id] > 99 ? '99+' : inboxStore.unreadByAccount[acc.id] }}
          </span>
        </div>

        <template v-if="!compact">
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-semibold leading-tight">
              {{ acc.nick }}
            </p>
            <p class="mt-0.5 truncate text-[10px] text-slate-400">
              <span v-if="acc.username">@{{ acc.username }}</span>
              <span v-else>{{ acc.status === 'online' ? 'Online' : 'Offline' }}</span>
            </p>
          </div>

          <span
            v-if="inboxStore.unreadByAccount[acc.id]"
            class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white"
            :style="{ backgroundColor: acc.color || '#0ea5e9' }"
          >
            {{ inboxStore.unreadByAccount[acc.id] > 99 ? '99+' : inboxStore.unreadByAccount[acc.id] }}
          </span>
        </template>
      </button>
    </div>
  </aside>
</template>

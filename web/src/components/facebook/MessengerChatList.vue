<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlertTriangle, BellOff, Search, SlidersHorizontal, Users } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useAuthStore } from '@/stores/auth';
import { useMessengerStore } from '@/stores/messenger';
import { messengerMediaUrl, messengerPreview } from '@/utils/messengerApi';
import { formatShortTime } from '@/utils/time';

defineEmits<{ manage: [] }>();

const messenger = useMessengerStore();
const authStore = useAuthStore();
const search = ref('');
const unreadOnly = ref(false);

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

const inAccount = computed(() =>
  messenger.rows.filter(
    (r) => messenger.selectedAccount === 'all' || r.account === messenger.selectedAccount
  )
);
const visible = computed(() => {
  const q = normalize(search.value.trim());
  return inAccount.value.filter(
    (r) =>
      (!unreadOnly.value || r.unread > 0) &&
      (!q || normalize(`${r.name} ${messengerPreview(r.last)}`).includes(q))
  );
});
const unreadIn = (id: string) =>
  messenger.rows.filter((r) => r.unread > 0 && !r.muted && (id === 'all' || r.account === id)).length;
const tabs = computed(() => [
  { id: 'all', name: 'Tất cả' },
  ...messenger.enabledIds.map((id) => ({ id, name: messenger.nickName(id) })),
]);
const troubles = computed(() =>
  messenger.enabledIds
    .filter((id) => ['logged_out', 'error'].includes(messenger.states[id].phase))
    .map((id) => ({ id, name: messenger.nickName(id), error: messenger.states[id].error }))
);
const loading = computed(() =>
  messenger.enabledIds.some((id) => ['starting', 'connecting'].includes(messenger.states[id].phase))
);
</script>

<template>
  <section class="flex h-full min-h-0 w-full min-w-0 flex-col bg-slate-900/60">
    <header class="shrink-0 border-b border-slate-800/80 p-3">
      <div class="flex items-center gap-2">
        <h2 class="min-w-0 flex-1 truncate text-sm font-bold text-white">Tin nhắn cá nhân</h2>
        <button
          type="button"
          class="rounded-full px-2.5 py-1 text-[11px] font-semibold transition"
          :class="
            unreadOnly ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
          "
          :aria-pressed="unreadOnly"
          @click="unreadOnly = !unreadOnly"
        >
          Chưa đọc
        </button>
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 transition hover:bg-slate-800 hover:text-white"
          title="Bật, tắt nick và nhập mã PIN"
          aria-label="Bật, tắt nick và nhập mã PIN"
          @click="$emit('manage')"
        >
          <SlidersHorizontal class="h-4 w-4" />
        </button>
      </div>
      <label class="relative mt-2.5 block">
        <Search class="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm người hoặc tin nhắn"
          aria-label="Tìm người hoặc tin nhắn"
          class="w-full rounded-xl border border-slate-700/80 bg-slate-950 py-2 pr-3 pl-9 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-500 lg:text-xs"
        />
      </label>
      <div v-if="tabs.length > 2" class="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
        <button
          v-for="t in tabs"
          :key="t.id"
          type="button"
          class="flex max-w-40 shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition"
          :class="
            messenger.selectedAccount === t.id
              ? 'bg-blue-600 text-white'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          "
          @click="messenger.selectedAccount = t.id"
        >
          <span class="truncate">{{ t.name }}</span>
          <span v-if="unreadIn(t.id)" class="rounded-full bg-red-500 px-1.5 text-[10px] text-white">
            {{ unreadIn(t.id) }}
          </span>
        </button>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <button
        v-for="t in troubles"
        :key="t.id"
        type="button"
        class="m-2 flex w-[calc(100%-1rem)] gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-left text-xs text-amber-200"
        @click="$emit('manage')"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" />
        <span class="min-w-0 break-words"><b>{{ t.name }}:</b> {{ t.error || 'Mất kết nối' }}</span>
      </button>

      <button
        v-for="r in visible"
        :key="`${r.account}|${r.id}`"
        type="button"
        class="flex w-full items-start gap-3 border-b border-slate-800/60 px-3.5 py-3 text-left transition"
        :class="messenger.activeKey === `${r.account}|${r.id}` ? 'bg-sky-500/12' : 'hover:bg-slate-800/40'"
        @click="messenger.select({ account: r.account, chat: r.id })"
      >
        <FacebookAvatar
          :src="messengerMediaUrl(r.account, r.avatar, authStore.idToken || '')"
          :name="r.name"
        />
        <span class="min-w-0 flex-1">
          <span class="flex items-center justify-between gap-1.5">
            <span class="flex min-w-0 items-center gap-1">
              <Users v-if="!r.dm" class="h-3 w-3 shrink-0 text-slate-400" aria-label="Nhóm" />
              <span class="truncate text-xs font-semibold text-white">{{ r.name }}</span>
              <BellOff
                v-if="r.muted"
                class="h-3 w-3 shrink-0 text-slate-400"
                aria-label="Đang tắt thông báo trên Facebook"
              />
            </span>
            <span class="shrink-0 text-[10px] text-slate-400">{{ formatShortTime(r.last.ts) }}</span>
          </span>
          <span
            v-if="messenger.enabledIds.length > 1"
            class="mt-0.5 inline-block max-w-full truncate rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-300"
          >
            {{ r.accountName }}
          </span>
          <span class="mt-1 flex items-center justify-between gap-2">
            <span
              class="min-w-0 truncate text-xs"
              :class="r.unread ? 'font-semibold text-slate-100' : 'text-slate-400'"
            >
              <span v-if="r.last.mine" class="text-sky-400">Bạn: </span
              ><span v-else-if="!r.dm && r.last.senderName">{{ r.last.senderName }}: </span
              >{{ messengerPreview(r.last) }}
            </span>
            <span
              v-if="r.unread"
              class="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-bold text-white"
              :class="r.muted ? 'bg-slate-600' : 'bg-red-500'"
            >
              {{ r.unread > 99 ? '99+' : r.unread }}
            </span>
          </span>
        </span>
      </button>

      <p v-if="visible.length === 0" class="p-6 text-center text-xs text-slate-400">
        {{
          search || unreadOnly
            ? 'Không có cuộc trò chuyện nào khớp.'
            : loading
              ? 'Đang tải tin nhắn từ Facebook...'
              : 'Chưa có tin nhắn nào.'
        }}
      </p>
    </div>
  </section>
</template>

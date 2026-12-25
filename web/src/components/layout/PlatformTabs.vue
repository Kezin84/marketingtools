<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useInboxStore } from '@/stores/inbox';
import { useMessengerStore } from '@/stores/messenger';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { isFacebookPath, isZaloPath, lastPlatformPath } from '@/utils/platform';

defineProps<{ collapsed?: boolean }>();

const route = useRoute();
const accounts = useAccountsStore();
const fb = useFacebookStore();
const fbComments = useFacebookCommentsStore();
const fbPersonal = useFacebookPersonalStore();
const inboxStore = useInboxStore();
const messengerStore = useMessengerStore();
const zalo = useZaloStore();
const zaloChat = useZaloChatStore();

interface Running {
  on: number;
  all: number;
  /** Chưa hỏi được worker thì chưa biết số */
  known: boolean;
}

const telegram = computed<Running>(() => ({
  on: accounts.onlineAccounts.length,
  all: accounts.accounts.length,
  known: true,
}));
/** Trang đang bật cộng với nick cá nhân */
const facebook = computed<Running>(() => {
  const pages = fb.enabledPages.length;
  const pagesOn = fb.status?.connected && !fb.status.needsReconnect ? pages : 0;
  const nicksOn = fbPersonal.accounts.filter(
    (a) =>
      a.status === 'live' &&
      !['logged_out', 'error'].includes(messengerStore.states[a.id]?.phase || '')
  ).length;
  return {
    on: pagesOn + nicksOn,
    all: pages + fbPersonal.accounts.length,
    known: fb.loadState === 'ready' || fbPersonal.loadState === 'ready',
  };
});
const zaloNicks = computed<Running>(() => ({
  on: Object.values(zaloChat.states).filter((s) => s.phase === 'connected').length,
  all: Math.max(zalo.accounts.length, zaloChat.enabledIds.length),
  known: zaloChat.loadState === 'ready',
}));

/** Số nick đang chạy trên tổng số. Worker tắt thì không nick nào chạy */
function running({ on, all, known }: Running, unit: string) {
  if (!known || !accounts.workerChecked) {
    return { text: '–', hint: 'Đang hỏi worker', cls: 'text-slate-500' };
  }
  const now = accounts.isWorkerOnline ? on : 0;
  const off = accounts.isWorkerOnline ? '' : ', worker không chạy';
  return {
    text: `${now}/${all}`,
    hint: all ? `${now}/${all} ${unit} đang chạy${off}` : `Chưa có ${unit} nào`,
    cls: all === 0 ? 'text-slate-500' : now === all ? 'text-emerald-400' : 'text-amber-400',
  };
}

const tabs = computed(() => {
  const onFacebook = isFacebookPath(route.path);
  const onZalo = isZaloPath(route.path);
  return [
    {
      id: 'telegram' as const,
      label: 'Telegram',
      to: lastPlatformPath.telegram,
      active: !onFacebook && !onZalo,
      activeClass: 'bg-sky-500/20 text-sky-200',
      running: running(telegram.value, 'nick'),
      badge: inboxStore.totalUnread,
    },
    {
      id: 'facebook' as const,
      label: 'Facebook',
      to: lastPlatformPath.facebook,
      active: onFacebook,
      activeClass: 'bg-blue-600/30 text-blue-100',
      running: running(facebook.value, 'trang và nick'),
      badge: fb.waitingCount + fbComments.waitingCount + messengerStore.unreadCount,
    },
    {
      id: 'zalo' as const,
      label: 'Zalo',
      to: lastPlatformPath.zalo,
      active: onZalo,
      activeClass: 'bg-cyan-500/20 text-cyan-100',
      running: running(zaloNicks.value, 'nick'),
      badge: zaloChat.unreadCount,
    },
  ];
});
</script>

<template>
  <div
    aria-label="Chọn nền tảng"
    role="group"
    class="@container flex gap-1 rounded-xl bg-slate-950/70 p-1"
    :class="collapsed ? 'flex-col' : ''"
  >
    <RouterLink
      v-for="t in tabs"
      :key="t.id"
      :to="t.to"
      :title="`${t.label}: ${t.running.hint}`"
      :aria-current="t.active ? 'true' : undefined"
      class="relative flex min-w-0 flex-auto flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1.5 text-[10px] font-semibold transition-colors @[190px]:px-1.5 @[190px]:text-xs"
      :class="t.active ? t.activeClass : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'"
    >
      <!-- Menu hẹp thì logo nằm trên chữ để không cắt chữ -->
      <span
        class="flex max-w-full min-w-0 flex-col items-center gap-1 @[270px]:flex-row @[270px]:gap-1.5"
      >
        <PlatformIcon :name="t.id" class="h-[18px] w-[18px] shrink-0" />
        <span v-if="!collapsed" class="max-w-full truncate">{{ t.label }}</span>
      </span>
      <span class="text-[10px] leading-3.5 tabular-nums" :class="t.running.cls">
        <span class="sr-only">{{ t.running.hint }}</span>
        <span aria-hidden="true">{{ t.running.text }}</span>
      </span>
      <span
        v-if="!t.active && t.badge"
        class="absolute -top-1 -right-0.5 rounded-full bg-red-500 px-1 text-[9px] leading-4 font-bold text-white"
      >
        {{ t.badge > 99 ? '99+' : t.badge }}
      </span>
    </RouterLink>
  </div>
</template>

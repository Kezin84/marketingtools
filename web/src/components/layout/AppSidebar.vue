<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  CalendarClock,
  Inbox,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  PenSquare,
  Radar,
  Settings,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-vue-next';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useInboxStore } from '@/stores/inbox';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMonitorStore } from '@/stores/monitor';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const layoutStore = useLayoutStore();

const NAV_COLLAPSED_WIDTH = 68;

const sidebarStyle = computed(() => {
  if (!layoutStore.isDesktop) return undefined;
  return {
    width: `${layoutStore.navCollapsed ? NAV_COLLAPSED_WIDTH : layoutStore.navWidth}px`,
  };
});

const navItems = computed(() => [
  {
    to: '/inbox',
    label: 'Hộp thư (Rep)',
    icon: Inbox,
    badge: inboxStore.totalUnread > 0 ? inboxStore.totalUnread : null,
  },
  {
    to: '/monitor',
    label: 'Lọc từ khoá',
    icon: Radar,
    badge: monitorStore.unreadCount > 0 ? monitorStore.unreadCount : null,
  },
  {
    to: '/composer',
    label: 'Soạn & Đăng bài',
    icon: PenSquare,
    badge: null,
  },
  {
    to: '/scheduler',
    label: 'Lịch hẹn bài',
    icon: CalendarClock,
    badge: null,
  },
  {
    to: '/accounts',
    label: 'Tài khoản',
    icon: Users,
    badge: accountsStore.accounts.length || null,
    badgeMuted: true,
  },
  {
    to: '/settings',
    label: 'Cài đặt',
    icon: Settings,
    badge: null,
  },
]);

async function handleSignOut() {
  await authStore.logout();
  await router.push('/login');
}
</script>

<template>
  <aside
    :style="sidebarStyle"
    class="hidden h-full shrink-0 flex-col overflow-hidden border-r border-slate-800/80 bg-slate-900/95 text-slate-200 lg:flex"
    :class="layoutStore.isResizing ? '' : 'transition-[width] duration-200 ease-out'"
  >
    <!-- Brand + Collapse Toggle -->
    <div
      class="flex items-center border-b border-slate-800/80 py-3.5"
      :class="layoutStore.navCollapsed ? 'flex-col gap-2 px-2' : 'justify-between gap-2 px-3.5'"
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <div
          class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white shadow-lg shadow-sky-500/20 ring-1 ring-white/15"
          title="TeleHub — Multi-Account Console"
        >
          <img
            src="/icon-192.png?v=2"
            alt="TeleHub"
            class="h-full w-full object-cover"
          />
        </div>
        <div v-if="!layoutStore.navCollapsed" class="min-w-0">
          <h1 class="truncate text-sm font-bold tracking-tight text-white">TeleHub</h1>
          <p class="truncate text-[11px] text-slate-400">Multi-Account Console</p>
        </div>
      </div>

      <button
        type="button"
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white"
        :title="layoutStore.navCollapsed ? 'Mở rộng menu chính' : 'Thu gọn menu chính'"
        @click="layoutStore.navCollapsed = !layoutStore.navCollapsed"
      >
        <PanelLeftOpen v-if="layoutStore.navCollapsed" class="h-4 w-4" />
        <PanelLeftClose v-else class="h-4 w-4" />
      </button>
    </div>

    <!-- Worker Live Status -->
    <div :class="layoutStore.navCollapsed ? 'px-2 pt-3' : 'px-3 pt-3'">
      <div
        class="flex items-center rounded-xl border text-xs"
        :class="[
          layoutStore.navCollapsed
            ? 'flex-col justify-center gap-1 px-1 py-2'
            : 'justify-between gap-2 px-2.5 py-2',
          accountsStore.firestoreQuotaExceeded
            ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            : accountsStore.isWorkerOnline
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300',
        ]"
        :title="
          accountsStore.firestoreQuotaExceeded
            ? 'Firebase Firestore đã hết hạn mức miễn phí ngày (RESOURCE_EXHAUSTED). Nâng cấp Blaze hoặc đợi 15:00 giờ VN để reset.'
            : `${accountsStore.isWorkerOnline ? 'Worker Online' : 'Worker Offline'} · ${accountsStore.onlineAccounts.length}/${accountsStore.accounts.length} acc`
        "
      >
        <div class="flex min-w-0 items-center gap-2">
          <Wifi
            v-if="accountsStore.isWorkerOnline && !accountsStore.firestoreQuotaExceeded"
            class="h-4 w-4 shrink-0"
          />
          <WifiOff v-else class="h-4 w-4 shrink-0" />
          <span v-if="!layoutStore.navCollapsed" class="truncate font-medium">
            {{
              accountsStore.firestoreQuotaExceeded
                ? 'Hết Quota Firebase'
                : accountsStore.isWorkerOnline
                  ? 'Worker Online'
                  : 'Worker Offline'
            }}
          </span>
        </div>
        <span
          class="shrink-0 rounded-md bg-slate-950/50 font-semibold"
          :class="layoutStore.navCollapsed ? 'px-1.5 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]'"
        >
          {{
            layoutStore.navCollapsed
              ? `${accountsStore.onlineAccounts.length}/${accountsStore.accounts.length}`
              : `${accountsStore.onlineAccounts.length}/${accountsStore.accounts.length} acc`
          }}
        </span>
      </div>
    </div>

    <!-- Navigation -->
    <nav class="mt-3.5 flex-1 space-y-1" :class="layoutStore.navCollapsed ? 'px-2' : 'px-2.5'">
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        :title="item.label"
        class="group relative flex items-center rounded-xl text-sm font-medium transition-colors"
        :class="[
          layoutStore.navCollapsed
            ? 'justify-center px-0 py-2.5'
            : 'justify-between gap-2 px-3 py-2.5',
          route.path.startsWith(item.to)
            ? 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white',
        ]"
      >
        <span class="flex min-w-0 items-center gap-2.5">
          <component :is="item.icon" class="h-4.5 w-4.5 shrink-0" />
          <span v-if="!layoutStore.navCollapsed" class="truncate">{{ item.label }}</span>
        </span>
        <span
          v-if="item.badge && !layoutStore.navCollapsed"
          class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
          :class="
            item.badgeMuted
              ? 'bg-slate-800 text-slate-300'
              : 'bg-red-500 text-white shadow-sm shadow-red-500/30'
          "
        >
          {{ item.badge > 99 ? '99+' : item.badge }}
        </span>
        <span
          v-else-if="item.badge && layoutStore.navCollapsed"
          class="absolute top-1 right-1 rounded-full px-1 text-[9px] font-bold leading-4"
          :class="
            item.badgeMuted
              ? 'bg-slate-800 text-slate-300 ring-1 ring-slate-700'
              : 'bg-red-500 text-white ring-2 ring-slate-900'
          "
        >
          {{ item.badge > 99 ? '99+' : item.badge }}
        </span>
      </RouterLink>
    </nav>

    <!-- User Footer -->
    <div class="border-t border-slate-800/80" :class="layoutStore.navCollapsed ? 'p-2' : 'p-3'">
      <div
        class="flex items-center rounded-xl bg-slate-800/50"
        :class="layoutStore.navCollapsed ? 'justify-center p-1.5' : 'justify-between gap-2 px-2.5 py-2'"
      >
        <div v-if="!layoutStore.navCollapsed" class="min-w-0">
          <p class="truncate text-xs font-medium text-slate-200">
            {{ authStore.user?.email || 'Admin' }}
          </p>
          <p class="truncate text-[11px] text-slate-400">Firebase Authenticated</p>
        </div>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-700 hover:text-rose-300"
          :title="`Đăng xuất (${authStore.user?.email || 'Admin'})`"
          @click="handleSignOut"
        >
          <LogOut class="h-4 w-4" />
        </button>
      </div>
    </div>
  </aside>

  <!-- Desktop Drag Resizer for Main Navigation Sidebar -->
  <PaneResizer
    v-model="layoutStore.navWidth"
    :min="176"
    :max="320"
    :default-width="LAYOUT_DEFAULTS.navWidth"
    :collapsed="layoutStore.navCollapsed"
    :collapsed-width="NAV_COLLAPSED_WIDTH"
    :collapse-threshold="125"
    :expand-threshold="140"
    tooltip="Kéo đổi rộng menu chính · Kéo sát trái để thu gọn icon · Nhấn đúp để mặc định"
    @collapse="layoutStore.navCollapsed = true"
    @expand="layoutStore.navCollapsed = false"
  />
</template>

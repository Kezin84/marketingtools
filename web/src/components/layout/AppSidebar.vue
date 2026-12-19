<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  CalendarClock,
  Inbox,
  LogOut,
  PenSquare,
  Send,
  Settings,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-vue-next';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useInboxStore } from '@/stores/inbox';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();

const navItems = computed(() => [
  {
    to: '/inbox',
    label: 'Hộp thư (Rep)',
    icon: Inbox,
    badge: inboxStore.totalUnread > 0 ? inboxStore.totalUnread : null,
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
    class="flex h-screen w-56 shrink-0 flex-col border-r border-slate-800/80 bg-slate-900/95 text-slate-200"
  >
    <!-- Brand -->
    <div class="flex items-center gap-3 border-b border-slate-800/80 px-5 py-4">
      <div
        class="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-lg shadow-sky-500/20"
      >
        <Send class="h-5 w-5" />
      </div>
      <div class="min-w-0">
        <h1 class="truncate text-base font-bold tracking-tight text-white">TeleHub</h1>
        <p class="truncate text-xs text-slate-400">Multi-Account Console</p>
      </div>
    </div>

    <!-- Worker Live Status -->
    <div class="px-3.5 pt-3.5">
      <div
        class="flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs"
        :class="
          accountsStore.firestoreQuotaExceeded
            ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            : accountsStore.isWorkerOnline
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
        "
        :title="
          accountsStore.firestoreQuotaExceeded
            ? 'Firebase Firestore đã hết hạn mức miễn phí ngày (RESOURCE_EXHAUSTED). Nâng cấp Blaze hoặc đợi 15:00 giờ VN để reset.'
            : ''
        "
      >
        <div class="flex min-w-0 items-center gap-2">
          <Wifi
            v-if="accountsStore.isWorkerOnline && !accountsStore.firestoreQuotaExceeded"
            class="h-4 w-4 shrink-0"
          />
          <WifiOff v-else class="h-4 w-4 shrink-0" />
          <span class="truncate font-medium">
            {{
              accountsStore.firestoreQuotaExceeded
                ? 'Hết Quota Firebase'
                : accountsStore.isWorkerOnline
                  ? 'Worker Online'
                  : 'Worker Offline'
            }}
          </span>
        </div>
        <span class="shrink-0 rounded-md bg-slate-950/50 px-2 py-0.5 font-semibold">
          {{ accountsStore.onlineAccounts.length }}/{{ accountsStore.accounts.length }} acc
        </span>
      </div>
    </div>

    <!-- Navigation -->
    <nav class="mt-4 flex-1 space-y-1 px-3">
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="group flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors"
        :class="
          route.path.startsWith(item.to)
            ? 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/30'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
        "
      >
        <span class="flex items-center gap-3">
          <component :is="item.icon" class="h-4 w-4 shrink-0" />
          {{ item.label }}
        </span>
        <span
          v-if="item.badge"
          class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
          :class="
            item.badgeMuted
              ? 'bg-slate-800 text-slate-300'
              : 'bg-red-500 text-white shadow-sm shadow-red-500/30'
          "
        >
          {{ item.badge > 99 ? '99+' : item.badge }}
        </span>
      </RouterLink>
    </nav>

    <!-- User Footer -->
    <div class="border-t border-slate-800/80 p-3.5">
      <div class="flex items-center justify-between gap-2 rounded-xl bg-slate-800/50 px-3 py-2">
        <div class="min-w-0">
          <p class="truncate text-xs font-medium text-slate-200">
            {{ authStore.user?.email || 'Admin' }}
          </p>
          <p class="text-[11px] text-slate-400">Firebase Authenticated</p>
        </div>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-700 hover:text-rose-300"
          title="Đăng xuất"
          @click="handleSignOut"
        >
          <LogOut class="h-4 w-4" />
        </button>
      </div>
    </div>
  </aside>
</template>

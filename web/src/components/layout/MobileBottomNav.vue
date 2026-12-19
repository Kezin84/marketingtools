<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  CalendarClock,
  Check,
  Inbox,
  Layers,
  PenSquare,
  Radar,
  Repeat,
  Settings,
  Users,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useMonitorStore } from '@/stores/monitor';
import { useSchedulesStore } from '@/stores/schedules';

const route = useRoute();
const router = useRouter();
const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const schedulesStore = useSchedulesStore();
const mobileAcc = useMobileAccountStore();

type SwitcherContext = 'inbox' | 'composer' | 'scheduler' | 'other';

const currentContext = computed<SwitcherContext>(() => {
  if (route.path.startsWith('/inbox')) return 'inbox';
  if (route.path.startsWith('/composer')) return 'composer';
  if (route.path.startsWith('/scheduler')) return 'scheduler';
  return 'other';
});

const activeAccountId = computed<string>(() => {
  if (currentContext.value === 'composer') return mobileAcc.composerAccountId;
  if (currentContext.value === 'scheduler') return mobileAcc.schedulerAccountId;
  return mobileAcc.inboxAccountId || 'all';
});

const activeAccount = computed(() => {
  const id = activeAccountId.value;
  if (!id || id === 'all' || id === '__selected__') return null;
  return accountsStore.getAccountById(id) || null;
});

const nativeCountByAccount = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {};
  for (const [accId, list] of Object.entries(accountsStore.nativeScheduledByAccount)) {
    map[accId] = list.length;
  }
  return map;
});

const switcherLabel = computed(() => {
  if (activeAccount.value) return activeAccount.value.nick;
  if (currentContext.value === 'composer') return 'Đã chọn';
  if (currentContext.value === 'scheduler') return 'Lịch lặp';
  return 'Tất cả';
});

const switcherBadge = computed<number | null>(() => {
  const id = activeAccountId.value;
  if (currentContext.value === 'composer') {
    if (id === '__selected__') return mobileAcc.composerTargetCountTotal || null;
    return id ? mobileAcc.composerTargetCountByAccount[id] || null : null;
  }
  if (currentContext.value === 'scheduler') {
    if (id === 'all') return schedulesStore.campaigns.length || null;
    return id ? nativeCountByAccount.value[id] || null : null;
  }
  if (!id || id === 'all') return inboxStore.totalUnread || null;
  return inboxStore.unreadByAccount[id] || null;
});

const switcherBadgeColor = computed(() => {
  if (currentContext.value === 'composer') return 'bg-sky-500';
  if (currentContext.value === 'scheduler') {
    return activeAccountId.value === 'all' ? 'bg-emerald-500' : 'bg-sky-500';
  }
  return 'bg-red-500';
});

const sheetTitle = computed(() => {
  if (currentContext.value === 'composer') return 'Chọn tài khoản · Soạn bài';
  if (currentContext.value === 'scheduler') return 'Chọn tài khoản · Lịch hẹn';
  if (currentContext.value === 'inbox') return 'Chọn tài khoản · Hộp thư';
  return 'Chuyển nhanh tài khoản';
});

const sheetSubtitle = computed(() => {
  if (currentContext.value === 'composer') {
    return `Đã tích chọn ${mobileAcc.composerTargetCountTotal} nhóm đích`;
  }
  if (currentContext.value === 'scheduler') {
    return `${accountsStore.onlineAccounts.length}/${accountsStore.orderedAccounts.length} nick đang online`;
  }
  return `${accountsStore.onlineAccounts.length}/${accountsStore.orderedAccounts.length} nick online · ${inboxStore.totalUnread} tin chưa đọc`;
});

const navItems = computed(() => [
  {
    to: '/inbox',
    label: 'Hộp thư',
    icon: Inbox,
    badge: inboxStore.totalUnread > 0 ? inboxStore.totalUnread : null,
  },
  {
    to: '/monitor',
    label: 'Lọc KW',
    icon: Radar,
    badge: monitorStore.unreadCount > 0 ? monitorStore.unreadCount : null,
  },
  {
    to: '/composer',
    label: 'Soạn bài',
    icon: PenSquare,
    badge: null,
  },
  {
    to: '/scheduler',
    label: 'Lịch hẹn',
    icon: CalendarClock,
    badge: null,
  },
  {
    to: '/accounts',
    label: 'Tài khoản',
    icon: Users,
    badge: null,
    statusDot: accountsStore.firestoreQuotaExceeded
      ? 'bg-rose-500'
      : accountsStore.isWorkerOnline
        ? 'bg-emerald-400'
        : 'bg-amber-400',
  },
  {
    to: '/settings',
    label: 'Cài đặt',
    icon: Settings,
    badge: null,
  },
]);

function handlePickSpecialTop() {
  mobileAcc.sheetOpen = false;
  if (currentContext.value === 'composer') {
    mobileAcc.pickComposerAccount('__selected__');
    return;
  }
  if (currentContext.value === 'scheduler') {
    mobileAcc.pickSchedulerAccount('all', 'recurring');
    return;
  }
  mobileAcc.pickInboxAccount('all');
  if (currentContext.value === 'other') {
    void router.push('/inbox');
  }
}

function handlePickAccount(accountId: string) {
  mobileAcc.sheetOpen = false;
  if (currentContext.value === 'composer') {
    mobileAcc.pickComposerAccount(accountId);
    return;
  }
  if (currentContext.value === 'scheduler') {
    mobileAcc.pickSchedulerAccount(accountId);
    return;
  }
  mobileAcc.pickInboxAccount(accountId);
  if (currentContext.value === 'other') {
    void router.push('/inbox');
  }
}

function getRowBadge(accountId: string): { value: number; colorClass: string } | null {
  if (currentContext.value === 'composer') {
    const c = mobileAcc.composerTargetCountByAccount[accountId] || 0;
    return c > 0 ? { value: c, colorClass: 'bg-sky-500 text-white' } : null;
  }
  if (currentContext.value === 'scheduler') {
    const c = nativeCountByAccount.value[accountId] || 0;
    return c > 0 ? { value: c, colorClass: 'bg-sky-500 text-white' } : null;
  }
  const c = inboxStore.unreadByAccount[accountId] || 0;
  return c > 0 ? { value: c, colorClass: 'bg-red-500 text-white' } : null;
}
</script>

<template>
  <nav
    aria-label="Điều hướng chính"
    class="z-30 shrink-0 border-t border-slate-800/90 bg-slate-900/95 backdrop-blur-md lg:hidden"
    style="padding-bottom: env(safe-area-inset-bottom)"
  >
    <div class="grid h-15 grid-cols-7 items-center px-0.5">
      <!-- Slot #1 (First): Active Account Avatar Switcher -->
      <button
        type="button"
        class="relative flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition active:bg-slate-800/70"
        :class="mobileAcc.sheetOpen ? 'text-sky-300' : 'text-sky-300'"
        :title="`Đang chọn: ${switcherLabel} — Nhấn để đổi tài khoản`"
        @click="mobileAcc.sheetOpen = true"
      >
        <span class="relative flex items-center justify-center">
          <!-- Specific Account Real Avatar -->
          <template v-if="activeAccount">
            <TelegramAvatar
              :account-id="activeAccount.id"
              entity-id="me"
              :has-photo="activeAccount.hasPhoto"
              :name="activeAccount.nick"
              :fallback-color="activeAccount.color"
              size="sm"
              class="!h-7 !w-7 ring-2 ring-sky-400/80 ring-offset-1 ring-offset-slate-900"
            />
            <span
              class="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900"
              :class="
                activeAccount.status === 'online'
                  ? 'bg-emerald-400'
                  : activeAccount.status === 'connecting'
                    ? 'bg-amber-400'
                    : 'bg-slate-500'
              "
            />
          </template>

          <!-- Special Mode Icon Avatar (All / Selected / Recurring) -->
          <span
            v-else
            class="flex h-7 w-7 items-center justify-center rounded-full text-white shadow ring-2 ring-offset-1 ring-offset-slate-900"
            :class="
              currentContext === 'scheduler'
                ? 'bg-gradient-to-br from-emerald-500 to-teal-600 ring-emerald-400/80'
                : 'bg-gradient-to-br from-sky-500 to-indigo-600 ring-sky-400/80'
            "
          >
            <Check v-if="currentContext === 'composer'" class="h-3.5 w-3.5" />
            <Repeat v-else-if="currentContext === 'scheduler'" class="h-3.5 w-3.5" />
            <Layers v-else class="h-3.5 w-3.5" />
          </span>

          <!-- Unread / Target / Scheduled Badge -->
          <span
            v-if="switcherBadge"
            class="absolute -top-1.5 -right-2 flex min-w-[16px] items-center justify-center rounded-full px-1 py-[1px] text-[9px] font-bold leading-none text-white ring-2 ring-slate-900"
            :class="switcherBadgeColor"
          >
            {{ switcherBadge > 99 ? '99+' : switcherBadge }}
          </span>
        </span>
        <span class="w-full truncate text-center leading-tight">{{ switcherLabel }}</span>
      </button>

      <!-- Slots #2..#6: 5 Main App Tabs -->
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="relative flex h-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[10px] font-medium transition-colors"
        :class="
          route.path.startsWith(item.to)
            ? 'text-sky-400'
            : 'text-slate-400 active:bg-slate-800/60 active:text-slate-200'
        "
      >
        <span class="relative flex items-center justify-center">
          <component :is="item.icon" class="h-5 w-5" />
          <span
            v-if="item.badge"
            class="absolute -top-1.5 -right-2.5 flex min-w-[17px] items-center justify-center rounded-full bg-red-500 px-1 py-[1px] text-[9px] font-bold leading-none text-white ring-2 ring-slate-900"
          >
            {{ item.badge > 99 ? '99+' : item.badge }}
          </span>
          <span
            v-else-if="item.statusDot"
            class="absolute -top-0.5 -right-1 h-2 w-2 rounded-full ring-2 ring-slate-900"
            :class="item.statusDot"
          />
        </span>
        <span class="w-full truncate text-center leading-tight">{{ item.label }}</span>
      </RouterLink>
    </div>
  </nav>

  <!-- Account Picker Bottom Sheet (Teleported to body to avoid nav stacking context clipping) -->
  <Teleport to="body">
    <div
      v-if="mobileAcc.sheetOpen"
      class="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-xs lg:hidden"
      @click.self="mobileAcc.sheetOpen = false"
    >
      <div
        class="flex max-h-[82dvh] w-full flex-col rounded-t-3xl border-t border-slate-700/80 bg-slate-900 shadow-2xl"
        style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))"
      >
        <!-- Drag Handle -->
        <div class="mx-auto mt-2.5 mb-2 h-1 w-10 shrink-0 rounded-full bg-slate-700" />

        <!-- Sheet Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 pb-3">
          <div class="min-w-0">
            <h3 class="truncate text-sm font-bold text-white">{{ sheetTitle }}</h3>
            <p class="mt-0.5 truncate text-[11px] text-slate-400">{{ sheetSubtitle }}</p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-300 active:bg-slate-700"
            @click="mobileAcc.sheetOpen = false"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Scrollable Account List -->
        <div class="flex-1 space-y-1 overflow-y-auto px-3 py-2.5">
          <!-- Special Top Option (All / Selected / Recurring) -->
          <button
            type="button"
            class="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition"
            :class="
              (currentContext === 'composer' && activeAccountId === '__selected__') ||
              (currentContext === 'scheduler' && activeAccountId === 'all') ||
              ((currentContext === 'inbox' || currentContext === 'other') &&
                (!activeAccountId || activeAccountId === 'all'))
                ? 'bg-sky-500/15 ring-1 ring-inset ring-sky-500/40'
                : 'active:bg-slate-800/70'
            "
            @click="handlePickSpecialTop"
          >
            <div
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow"
              :class="
                currentContext === 'scheduler'
                  ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                  : 'bg-gradient-to-br from-sky-500 to-indigo-600'
              "
            >
              <Check v-if="currentContext === 'composer'" class="h-5 w-5" />
              <Repeat v-else-if="currentContext === 'scheduler'" class="h-5 w-5" />
              <Layers v-else class="h-5 w-5" />
            </div>

            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-bold text-white">
                {{
                  currentContext === 'composer'
                    ? 'Đích đã chọn'
                    : currentContext === 'scheduler'
                      ? 'Tất cả lịch lặp'
                      : 'Tất cả tài khoản'
                }}
              </p>
              <p class="truncate text-xs text-slate-400">
                {{
                  currentContext === 'composer'
                    ? 'Xem toàn bộ nhóm/kênh đã tích chọn'
                    : currentContext === 'scheduler'
                      ? 'Chiến dịch lặp hàng ngày, tuần, đa nhóm'
                      : `${accountsStore.orderedAccounts.length} tài khoản Telegram`
                }}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <span
                v-if="currentContext === 'composer' && mobileAcc.composerTargetCountTotal > 0"
                class="rounded-full bg-sky-500 px-2 py-0.5 text-[11px] font-bold text-white"
              >
                {{ mobileAcc.composerTargetCountTotal }}
              </span>
              <span
                v-else-if="currentContext === 'scheduler' && schedulesStore.campaigns.length > 0"
                class="rounded-full bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-white"
              >
                {{ schedulesStore.campaigns.length }}
              </span>
              <span
                v-else-if="
                  (currentContext === 'inbox' || currentContext === 'other') &&
                  inboxStore.totalUnread > 0
                "
                class="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white"
              >
                {{ inboxStore.totalUnread > 99 ? '99+' : inboxStore.totalUnread }}
              </span>

              <Check
                v-if="
                  (currentContext === 'composer' && activeAccountId === '__selected__') ||
                  (currentContext === 'scheduler' && activeAccountId === 'all') ||
                  ((currentContext === 'inbox' || currentContext === 'other') &&
                    (!activeAccountId || activeAccountId === 'all'))
                "
                class="h-4 w-4 text-sky-400"
              />
            </div>
          </button>

          <div class="my-1.5 border-t border-slate-800/80" />

          <!-- Individual Accounts (ordered by user's saved account order) -->
          <button
            v-for="acc in accountsStore.orderedAccounts"
            :key="acc.id"
            type="button"
            class="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition"
            :class="
              activeAccountId === acc.id
                ? 'bg-slate-800/90 ring-1 ring-inset ring-sky-500/40'
                : 'active:bg-slate-800/60'
            "
            @click="handlePickAccount(acc.id)"
          >
            <div class="relative shrink-0">
              <TelegramAvatar
                :account-id="acc.id"
                entity-id="me"
                :has-photo="acc.hasPhoto"
                :name="acc.nick"
                :fallback-color="acc.color"
                size="md"
              />
              <span
                class="absolute right-0 bottom-0 h-3 w-3 rounded-full ring-2 ring-slate-900"
                :class="
                  acc.status === 'online'
                    ? 'bg-emerald-400'
                    : acc.status === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-slate-500'
                "
              />
            </div>

            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-semibold text-white">{{ acc.nick }}</p>
              <p class="truncate text-xs text-slate-400">
                <span v-if="acc.username">@{{ acc.username }}</span>
                <span v-else>{{ acc.status === 'online' ? 'Online' : 'Offline' }}</span>
                <span v-if="acc.dialogsCount"> · {{ acc.dialogsCount }} nhóm</span>
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <span
                v-if="getRowBadge(acc.id)"
                class="rounded-full px-2 py-0.5 text-[11px] font-bold"
                :class="getRowBadge(acc.id)!.colorClass"
              >
                {{ getRowBadge(acc.id)!.value > 99 ? '99+' : getRowBadge(acc.id)!.value }}
              </span>
              <Check v-if="activeAccountId === acc.id" class="h-4 w-4 text-sky-400" />
            </div>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

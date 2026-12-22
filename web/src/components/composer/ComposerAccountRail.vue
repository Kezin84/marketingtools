<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  CheckCircle2,
  GripVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Trash2,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import type { CampaignTarget } from '@/types';

const props = defineProps<{
  selectedAccountId: string;
  targets: CampaignTarget[];
  scriptBadgeByAccount?: Record<
    string,
    { postsCount: number; scriptsCount: number }
  >;
}>();

const emit = defineEmits<{
  (e: 'select', accountId: string): void;
  (e: 'clear-targets'): void;
}>();

const accountsStore = useAccountsStore();
const layoutStore = useLayoutStore();
const toast = useToastStore();

const compact = computed({
  get: () => layoutStore.accountRailCompact,
  set: (v: boolean) => {
    layoutStore.accountRailCompact = v;
  },
});

const railStyle = computed(() => {
  if (!layoutStore.isDesktop) return undefined;
  return {
    width: `${compact.value ? 72 : layoutStore.accountRailWidth}px`,
  };
});

const draggingId = ref<string | null>(null);
const dragOverId = ref<string | null>(null);

const targetCountByAccount = computed<Record<string, number>>(() => {
  const counts: Record<string, number> = {};
  for (const t of props.targets) {
    counts[t.accountId] = (counts[t.accountId] || 0) + 1;
  }
  return counts;
});

function handleDragStart(ev: DragEvent, accountId: string) {
  draggingId.value = accountId;
  if (ev.dataTransfer) {
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', accountId);
  }
}

function handleDragOver(ev: DragEvent, accountId: string) {
  ev.preventDefault();
  if (ev.dataTransfer) {
    ev.dataTransfer.dropEffect = 'move';
  }
  if (draggingId.value && draggingId.value !== accountId) {
    dragOverId.value = accountId;
  }
}

function handleDragLeave(accountId: string) {
  if (dragOverId.value === accountId) {
    dragOverId.value = null;
  }
}

async function handleDrop(ev: DragEvent, targetAccountId: string) {
  ev.preventDefault();
  const sourceId = draggingId.value || ev.dataTransfer?.getData('text/plain') || null;
  draggingId.value = null;
  dragOverId.value = null;

  if (!sourceId || sourceId === targetAccountId) return;

  const currentIds = accountsStore.orderedAccounts.map((a) => a.id);
  const fromIdx = currentIds.indexOf(sourceId);
  const toIdx = currentIds.indexOf(targetAccountId);
  if (fromIdx === -1 || toIdx === -1) return;

  const nextIds = [...currentIds];
  const [moved] = nextIds.splice(fromIdx, 1);
  nextIds.splice(toIdx, 0, moved);

  try {
    await accountsStore.saveAccountOrder(nextIds);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function handleDragEnd() {
  draggingId.value = null;
  dragOverId.value = null;
}
</script>

<template>
  <aside
    :style="railStyle"
    class="flex h-full shrink-0 flex-col overflow-hidden border-r border-slate-800/90 bg-slate-950/90"
    :class="layoutStore.isResizing ? '' : 'transition-[width] duration-200 ease-out'"
  >
    <!-- Header -->
    <div
      class="flex items-center border-b border-slate-800/80 py-3"
      :class="compact ? 'flex-col gap-1.5 px-1.5' : 'justify-between px-3'"
    >
      <div v-if="!compact" class="min-w-0">
        <p class="truncate text-xs font-bold tracking-wide text-slate-200 uppercase">
          Tài khoản ({{ accountsStore.orderedAccounts.length }})
        </p>
        <p class="truncate text-[10px] text-emerald-400">
          {{ accountsStore.onlineAccounts.length }} đang online · kéo thả để xếp
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-0.5" :class="compact ? 'flex-col gap-1' : ''">
        <button
          v-if="!compact && targets.length > 0"
          type="button"
          class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
          title="Bỏ chọn toàn bộ nhóm đích"
          @click="emit('clear-targets')"
        >
          <Trash2 class="h-4 w-4" />
        </button>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          :title="compact ? 'Mở rộng cột tài khoản' : 'Thu gọn cột tài khoản (chỉ hiện avatar)'"
          @click="compact = !compact"
        >
          <PanelLeftOpen v-if="compact" class="h-4 w-4" />
          <PanelLeftClose v-else class="h-4 w-4" />
        </button>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
          title="Ẩn cột tài khoản"
          @click="layoutStore.accountRailHidden = true"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Vertical Account Stack (Same visual template as Inbox AccountTopicRail) -->
    <div class="flex-1 space-y-1 overflow-y-auto p-2">
      <!-- Selected Targets Overview Row -->
      <button
        type="button"
        class="group relative flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition"
        :class="[
          compact ? 'justify-center px-1.5' : '',
          selectedAccountId === '__selected__'
            ? 'bg-sky-500/15 text-white ring-1 ring-inset ring-sky-500/35'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
        ]"
        title="Xem danh sách nhóm đích đã chọn"
        @click="emit('select', '__selected__')"
      >
        <span
          v-if="selectedAccountId === '__selected__'"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
        />
        <div
          class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow"
          :class="
            targets.length > 0
              ? 'bg-gradient-to-br from-sky-500 to-indigo-600 text-white'
              : 'bg-slate-800 text-slate-400'
          "
        >
          <CheckCircle2 class="h-4 w-4" />
          <span
            v-if="compact && targets.length > 0"
            class="absolute -top-1 -right-1 rounded-full bg-sky-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
          >
            {{ targets.length > 99 ? '99+' : targets.length }}
          </span>
        </div>

        <template v-if="!compact">
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-bold">Đích đã chọn</p>
            <p class="truncate text-[10px] text-slate-400">
              {{
                targets.length > 0
                  ? `${targets.length} đích · ${Object.keys(targetCountByAccount).length} nick`
                  : 'Chưa chọn nhóm nào'
              }}
            </p>
          </div>
          <span
            v-if="targets.length > 0"
            class="shrink-0 rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-bold text-white"
          >
            {{ targets.length > 99 ? '99+' : targets.length }}
          </span>
        </template>
      </button>

      <div class="my-1.5 border-t border-slate-800/70" />

      <!-- Draggable Individual Accounts -->
      <div
        v-for="acc in accountsStore.orderedAccounts"
        :key="acc.id"
        draggable="true"
        class="group relative flex w-full cursor-pointer items-center gap-2 rounded-xl px-2 py-2 text-left transition select-none"
        :class="[
          compact ? 'justify-center px-1.5' : '',
          selectedAccountId === acc.id
            ? 'bg-slate-800/90 text-white ring-1 ring-inset ring-slate-700'
            : 'text-slate-300 hover:bg-slate-800/50 hover:text-white',
          draggingId === acc.id ? 'opacity-40 scale-[0.98]' : '',
          dragOverId === acc.id ? 'ring-2 ring-sky-400 bg-sky-500/10' : '',
        ]"
        :title="`${acc.nick}${acc.username ? ` (@${acc.username})` : ''} — Kéo thả để đổi vị trí`"
        @click="emit('select', acc.id)"
        @dragstart="handleDragStart($event, acc.id)"
        @dragover="handleDragOver($event, acc.id)"
        @dragleave="handleDragLeave(acc.id)"
        @drop="handleDrop($event, acc.id)"
        @dragend="handleDragEnd"
      >
        <span
          v-if="selectedAccountId === acc.id"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
        />

        <GripVertical
          v-if="!compact"
          class="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-600 opacity-30 transition group-hover:opacity-100 active:cursor-grabbing"
        />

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
            v-if="compact && targetCountByAccount[acc.id]"
            class="absolute -top-1 -right-1 rounded-full bg-sky-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
          >
            {{ targetCountByAccount[acc.id] > 99 ? '99+' : targetCountByAccount[acc.id] }}
          </span>
        </div>

        <template v-if="!compact">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <p class="truncate text-xs font-semibold leading-tight">
                {{ acc.nick }}
              </p>
              <span
                v-if="scriptBadgeByAccount?.[acc.id]"
                class="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold"
                :class="
                  scriptBadgeByAccount[acc.id].scriptsCount > 0
                    ? 'bg-violet-500/20 text-violet-300'
                    : 'bg-emerald-500/20 text-emerald-300'
                "
                :title="
                  scriptBadgeByAccount[acc.id].scriptsCount > 0
                    ? `${scriptBadgeByAccount[acc.id].scriptsCount} kịch bản (nhóm + lịch) đã lưu cho nick này`
                    : `Đã soạn riêng (${scriptBadgeByAccount[acc.id].postsCount} bài)`
                "
              >
                {{
                  scriptBadgeByAccount[acc.id].scriptsCount > 0
                    ? `${scriptBadgeByAccount[acc.id].scriptsCount} KB`
                    : scriptBadgeByAccount[acc.id].postsCount > 1
                      ? `${scriptBadgeByAccount[acc.id].postsCount} bài`
                      : 'Riêng'
                }}
              </span>
            </div>
            <p class="mt-0.5 truncate text-[10px] text-slate-400">
              <span v-if="acc.username">@{{ acc.username }}</span>
              <span v-else>{{ acc.status === 'online' ? 'Online' : 'Offline' }}</span>
            </p>
          </div>

          <span
            v-if="targetCountByAccount[acc.id]"
            class="shrink-0 rounded-full bg-sky-500 px-2 py-0.5 text-[10px] font-bold text-white"
          >
            {{ targetCountByAccount[acc.id] > 99 ? '99+' : targetCountByAccount[acc.id] }}
          </span>
        </template>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  GripVertical,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  UserCog,
  X,
} from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { useFacebookInbox } from '@/utils/facebookInbox';
import { useFacebookStore } from '@/stores/facebook';
import { useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { facebookPagePicture } from '@/utils/facebookApi';
import type { MessengerPhase } from '@/utils/messengerApi';

defineEmits<{ manage: [] }>();

const fb = useFacebookStore();
const messenger = useMessengerStore();
const layoutStore = useLayoutStore();
const { scope } = useFacebookInbox();

const compact = computed({
  get: () => layoutStore.accountRailCompact,
  set: (v: boolean) => {
    layoutStore.accountRailCompact = v;
  },
});
const width = computed(() => `${compact.value ? 72 : layoutStore.accountRailWidth}px`);
const PHASE: Record<MessengerPhase, { label: string; dot: string; text: string }> = {
  starting: { label: 'Đang khởi động', dot: 'bg-amber-400', text: 'text-slate-400' },
  connecting: { label: 'Đang kết nối', dot: 'bg-amber-400', text: 'text-slate-400' },
  connected: { label: 'Đang nhận tin', dot: 'bg-emerald-400', text: 'text-slate-400' },
  logged_out: { label: 'Mất đăng nhập', dot: 'bg-rose-400', text: 'text-rose-300' },
  error: { label: 'Đang lỗi', dot: 'bg-rose-400', text: 'text-rose-300' },
};
const nicks = computed(() =>
  messenger.enabledIds.map((id) => ({
    id,
    name: messenger.nickName(id),
    unread: messenger.unreadByAccount[id] || 0,
    ...PHASE[messenger.states[id].phase],
  }))
);
const errorCount = computed(
  () =>
    fb.enabledPages.filter((p) => fb.pageErrors[p.id]).length +
    messenger.enabledIds.filter((id) => ['logged_out', 'error'].includes(messenger.states[id].phase))
      .length
);
const totalCount = computed(() => fb.waitingCount + messenger.unreadCount);
const summary = computed(() =>
  [
    fb.enabledPages.length ? `${fb.enabledPages.length} Trang` : '',
    nicks.value.length ? `${nicks.value.length} nick` : '',
  ]
    .filter(Boolean)
    .join(' · ')
);

const draggingId = ref<string | null>(null);
const dragOverId = ref<string | null>(null);

function onDrop(targetId: string): void {
  if (draggingId.value) fb.movePage(draggingId.value, targetId);
  draggingId.value = null;
  dragOverId.value = null;
}

const badge = (n: number) => (n > 99 ? '99+' : String(n));
</script>

<template>
  <aside
    aria-label="Các Trang và nick Facebook"
    :style="{ width }"
    class="h-full shrink-0 flex-col overflow-hidden border-r border-slate-800/90 bg-slate-950/90"
    :class="layoutStore.isResizing ? '' : 'transition-[width] duration-200 ease-out'"
  >
    <div
      class="flex items-center border-b border-slate-800/80 py-3"
      :class="compact ? 'flex-col gap-1.5 px-1.5' : 'justify-between px-3'"
    >
      <div v-if="!compact" class="min-w-0">
        <p class="truncate text-xs font-bold tracking-wide text-slate-200 uppercase">
          Trang và nick
        </p>
        <p
          class="truncate text-[10px]"
          :class="errorCount ? 'text-amber-300' : 'text-emerald-400'"
        >
          {{ errorCount ? `${errorCount} chỗ đang lỗi` : summary }}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-0.5" :class="compact ? 'flex-col gap-1' : ''">
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          :title="compact ? 'Mở rộng cột này' : 'Thu gọn cột này (chỉ hiện ảnh)'"
          :aria-label="compact ? 'Mở rộng cột này' : 'Thu gọn cột này'"
          @click="compact = !compact"
        >
          <PanelLeftOpen v-if="compact" class="h-4 w-4" />
          <PanelLeftClose v-else class="h-4 w-4" />
        </button>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
          title="Ẩn cột này"
          aria-label="Ẩn cột này"
          @click="layoutStore.accountRailHidden = true"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <div class="flex-1 space-y-1 overflow-y-auto p-2">
      <button
        type="button"
        class="relative flex w-full items-center gap-2.5 rounded-xl py-2 text-left transition"
        :class="[
          compact ? 'justify-center px-1.5' : 'px-2.5',
          scope === 'all'
            ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/35 ring-inset'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
        ]"
        title="Tất cả Trang và nick"
        @click="scope = 'all'"
      >
        <span
          v-if="scope === 'all'"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
        />
        <span
          class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow"
        >
          <Layers class="h-4 w-4" />
          <span
            v-if="compact && totalCount"
            class="absolute -top-1 -right-1 rounded-full bg-red-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
            >{{ badge(totalCount) }}</span
          >
        </span>
        <template v-if="!compact">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-xs font-bold">Tất cả tin nhắn</span>
            <span class="block truncate text-[10px] text-slate-400">
              {{ summary }}
            </span>
          </span>
          <span
            v-if="totalCount"
            class="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white"
            title="Khách chưa được trả lời và tin chưa đọc"
            >{{ badge(totalCount) }}</span
          >
        </template>
      </button>

      <div class="my-1.5 border-t border-slate-800/70" />

      <button
        v-for="p in fb.enabledPages"
        :key="p.id"
        type="button"
        draggable="true"
        class="group relative flex w-full cursor-pointer items-center gap-2 rounded-xl py-2 text-left transition select-none"
        :class="[
          compact ? 'justify-center px-1.5' : 'px-2',
          scope === `page:${p.id}`
            ? 'bg-slate-800/90 text-white ring-1 ring-slate-700 ring-inset'
            : 'text-slate-300 hover:bg-slate-800/50 hover:text-white',
          draggingId === p.id ? 'opacity-40' : '',
          dragOverId === p.id && draggingId !== p.id ? 'bg-sky-500/10 ring-2 ring-sky-400' : '',
        ]"
        :title="fb.pageErrors[p.id] ? `${p.name}: ${fb.pageErrors[p.id]}` : `${p.name} — Kéo thả để đổi vị trí`"
        @click="scope = `page:${p.id}`"
        @dragstart="draggingId = p.id"
        @dragover.prevent="dragOverId = p.id"
        @dragleave="dragOverId = null"
        @drop.prevent="onDrop(p.id)"
        @dragend="draggingId = dragOverId = null"
      >
        <span
          v-if="scope === `page:${p.id}`"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
        />
        <GripVertical
          v-if="!compact"
          class="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-600 opacity-30 transition group-hover:opacity-100"
        />
        <span class="relative shrink-0">
          <FacebookAvatar :src="facebookPagePicture(p.id)" :name="p.name" size="sm" />
          <span
            class="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-slate-950"
            :class="fb.pageErrors[p.id] ? 'bg-amber-400' : 'bg-emerald-400'"
          />
          <span
            v-if="compact && fb.waitingByPage[p.id]"
            class="absolute -top-1 -right-1 rounded-full bg-red-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
            >{{ badge(fb.waitingByPage[p.id]) }}</span
          >
        </span>
        <template v-if="!compact">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-xs leading-tight font-semibold">{{ p.name }}</span>
            <span
              class="mt-0.5 block truncate text-[10px]"
              :class="fb.pageErrors[p.id] ? 'text-amber-300' : 'text-slate-400'"
            >
              {{ fb.pageErrors[p.id] ? 'Đang lỗi' : 'Đang nhận tin' }}
            </span>
          </span>
          <span
            v-if="fb.waitingByPage[p.id]"
            class="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white"
            title="Khách chưa được trả lời"
            >{{ badge(fb.waitingByPage[p.id]) }}</span
          >
        </template>
      </button>

      <RouterLink
        to="/facebook/pages"
        class="flex items-center gap-2 rounded-xl py-2 text-xs font-semibold text-blue-300 transition hover:bg-slate-800/50"
        :class="compact ? 'justify-center px-1.5' : 'px-3'"
        title="Thêm hoặc bớt Trang"
      >
        <Plus class="h-4 w-4 shrink-0" />
        <span v-if="!compact">Thêm hoặc bớt Trang</span>
      </RouterLink>

      <div class="my-1.5 border-t border-slate-800/70" />

      <button
        v-for="n in nicks"
        :key="n.id"
        type="button"
        class="relative flex w-full items-center gap-2 rounded-xl py-2 text-left transition"
        :class="[
          compact ? 'justify-center px-1.5' : 'px-3',
          scope === `nick:${n.id}`
            ? 'bg-slate-800/90 text-white ring-1 ring-slate-700 ring-inset'
            : 'text-slate-300 hover:bg-slate-800/50 hover:text-white',
        ]"
        :title="`Nick ${n.name}: ${n.label}`"
        @click="scope = `nick:${n.id}`"
      >
        <span
          v-if="scope === `nick:${n.id}`"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-violet-400"
        />
        <span class="relative shrink-0">
          <MessengerNickAvatar :id="n.id" size="sm" />
          <span
            class="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-slate-950"
            :class="n.dot"
          />
          <span
            v-if="compact && n.unread"
            class="absolute -top-1 -right-1 rounded-full bg-red-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
            >{{ badge(n.unread) }}</span
          >
        </span>
        <template v-if="!compact">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-xs leading-tight font-semibold">{{ n.name }}</span>
            <span class="mt-0.5 block truncate text-[10px]" :class="n.text">
              Nick cá nhân · {{ n.label }}
            </span>
          </span>
          <span
            v-if="n.unread"
            class="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white"
            title="Cuộc trò chuyện chưa đọc"
            >{{ badge(n.unread) }}</span
          >
        </template>
      </button>

      <button
        type="button"
        class="flex w-full items-center gap-2 rounded-xl py-2 text-xs font-semibold text-violet-300 transition hover:bg-slate-800/50"
        :class="compact ? 'justify-center px-1.5' : 'px-3'"
        title="Bật, tắt nick cá nhân và nhập mã PIN"
        @click="$emit('manage')"
      >
        <UserCog class="h-4 w-4 shrink-0" />
        <span v-if="!compact">Bật hoặc tắt nick cá nhân</span>
      </button>
    </div>
  </aside>
</template>

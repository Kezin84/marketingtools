<script setup lang="ts">
import { computed } from 'vue';
import { Layers, PanelLeftClose, PanelLeftOpen, Plus, X } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { PHASE_LABEL, type MessengerPhase } from '@/utils/messengerApi';

/** Cột nick bên trái trang tin nhắn, dùng chung độ rộng với cột của Telegram và Facebook */
const props = defineProps<{
  /** Tên nền tảng */
  service: string;
  nicks: Array<{
    id: string;
    name: string;
    avatarUrl: string;
    unread: number;
    phase: MessengerPhase;
  }>;
  /** Trang thêm nick */
  addTo: string;
}>();
/** all hoặc mã nick */
const selected = defineModel<string>({ required: true });

const layoutStore = useLayoutStore();
const compact = computed(() => layoutStore.accountRailCompact);
const width = computed(() => `${compact.value ? 72 : layoutStore.accountRailWidth}px`);
const isBad = (phase: MessengerPhase): boolean => phase === 'logged_out' || phase === 'error';
const badCount = computed(() => props.nicks.filter((n) => isBad(n.phase)).length);
const total = computed(() => props.nicks.reduce((sum, n) => sum + n.unread, 0));
const badge = (n: number): string => (n > 99 ? '99+' : String(n));
</script>

<template>
  <template v-if="!layoutStore.accountRailHidden">
    <aside
      :aria-label="`Các nick ${service}`"
      :style="{ width }"
      class="hidden h-full shrink-0 flex-col overflow-hidden border-r border-slate-800/90 bg-slate-950/90 lg:flex"
      :class="layoutStore.isResizing ? '' : 'transition-[width] duration-200 ease-out'"
    >
      <div
        class="flex items-center border-b border-slate-800/80 py-3"
        :class="compact ? 'flex-col gap-1.5 px-1.5' : 'justify-between px-3'"
      >
        <div v-if="!compact" class="min-w-0">
          <p class="truncate text-xs font-bold tracking-wide text-slate-200 uppercase">
            Nick {{ service }}
          </p>
          <p class="truncate text-[10px]" :class="badCount ? 'text-amber-300' : 'text-emerald-400'">
            {{ badCount ? `${badCount} nick đang lỗi` : `${nicks.length} nick` }}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-0.5" :class="compact ? 'flex-col gap-1' : ''">
          <button
            type="button"
            class="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            :title="compact ? 'Mở rộng cột này' : 'Thu gọn cột này (chỉ hiện ảnh)'"
            :aria-label="compact ? 'Mở rộng cột này' : 'Thu gọn cột này'"
            @click="layoutStore.accountRailCompact = !compact"
          >
            <PanelLeftOpen v-if="compact" class="h-4 w-4" />
            <PanelLeftClose v-else class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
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
          class="relative flex w-full cursor-pointer items-center gap-2.5 rounded-xl py-2 text-left transition"
          :class="[
            compact ? 'justify-center px-1.5' : 'px-2.5',
            selected === 'all'
              ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/35 ring-inset'
              : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
          ]"
          title="Tất cả nick"
          :aria-pressed="selected === 'all'"
          @click="selected = 'all'"
        >
          <span
            v-if="selected === 'all'"
            class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
          />
          <span
            class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow"
          >
            <Layers class="h-4 w-4" />
            <span
              v-if="compact && total"
              class="absolute -top-1 -right-1 rounded-full bg-red-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
              >{{ badge(total) }}</span
            >
          </span>
          <template v-if="!compact">
            <span class="min-w-0 flex-1">
              <span class="block truncate text-xs font-bold">Tất cả nick</span>
              <span class="block truncate text-[10px] text-slate-400">{{ nicks.length }} nick</span>
            </span>
            <span
              v-if="total"
              class="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white"
              title="Cuộc trò chuyện chưa đọc"
              >{{ badge(total) }}</span
            >
          </template>
        </button>

        <div class="my-1.5 border-t border-slate-800/70" />

        <button
          v-for="n in nicks"
          :key="n.id"
          type="button"
          class="relative flex w-full cursor-pointer items-center gap-2 rounded-xl py-2 text-left transition"
          :class="[
            compact ? 'justify-center px-1.5' : 'px-3',
            selected === n.id
              ? 'bg-slate-800/90 text-white ring-1 ring-slate-700 ring-inset'
              : 'text-slate-300 hover:bg-slate-800/50 hover:text-white',
          ]"
          :title="`${n.name}: ${PHASE_LABEL[n.phase]}`"
          :aria-pressed="selected === n.id"
          @click="selected = n.id"
        >
          <span
            v-if="selected === n.id"
            class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-violet-400"
          />
          <span class="relative shrink-0">
            <AccountPicture :src="n.avatarUrl" :name="n.name" size="sm" />
            <span
              class="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-slate-950"
              :class="
                isBad(n.phase)
                  ? 'bg-rose-400'
                  : n.phase === 'connected'
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
              "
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
              <span
                class="mt-0.5 block truncate text-[10px]"
                :class="isBad(n.phase) ? 'text-rose-300' : 'text-slate-400'"
                >{{ PHASE_LABEL[n.phase] }}</span
              >
            </span>
            <span
              v-if="n.unread"
              class="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white"
              title="Cuộc trò chuyện chưa đọc"
              >{{ badge(n.unread) }}</span
            >
          </template>
        </button>

        <RouterLink
          :to="addTo"
          class="flex items-center gap-2 rounded-xl py-2 text-xs font-semibold text-violet-300 transition hover:bg-slate-800/50"
          :class="compact ? 'justify-center px-1.5' : 'px-3'"
          :title="`Thêm nick ${service}`"
        >
          <Plus class="h-4 w-4 shrink-0" />
          <span v-if="!compact" class="truncate">Thêm nick {{ service }}</span>
        </RouterLink>
      </div>
    </aside>
    <PaneResizer
      v-model="layoutStore.accountRailWidth"
      :min="172"
      :max="340"
      :default-width="LAYOUT_DEFAULTS.accountRailWidth"
      :collapsed="compact"
      :collapsed-width="72"
      :collapse-threshold="125"
      :expand-threshold="140"
      tooltip="Kéo đổi rộng cột này · Kéo sát trái để thu gọn · Nhấn đúp để mặc định"
      @collapse="layoutStore.accountRailCompact = true"
      @expand="layoutStore.accountRailCompact = false"
    />
  </template>
</template>

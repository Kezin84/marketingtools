<script setup lang="ts">
import { computed, ref } from 'vue';
import { GripVertical, Layers, PanelLeftClose, PanelLeftOpen, Plus, X } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useLayoutStore } from '@/stores/layout';
import { facebookPagePicture } from '@/utils/facebookApi';

const fb = useFacebookStore();
const layoutStore = useLayoutStore();

const compact = computed({
  get: () => layoutStore.accountRailCompact,
  set: (v: boolean) => {
    layoutStore.accountRailCompact = v;
  },
});
const width = computed(() => `${compact.value ? 72 : layoutStore.accountRailWidth}px`);
const errorCount = computed(() => fb.enabledPages.filter((p) => fb.pageErrors[p.id]).length);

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
    aria-label="Các Trang Facebook"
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
          Trang ({{ fb.enabledPages.length }})
        </p>
        <p
          class="truncate text-[10px]"
          :class="errorCount ? 'text-amber-300' : 'text-emerald-400'"
        >
          {{ errorCount ? `${errorCount} Trang đang lỗi` : `Nick ${fb.status?.userName}` }}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-0.5" :class="compact ? 'flex-col gap-1' : ''">
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          :title="compact ? 'Mở rộng cột Trang' : 'Thu gọn cột Trang (chỉ hiện ảnh)'"
          :aria-label="compact ? 'Mở rộng cột Trang' : 'Thu gọn cột Trang'"
          @click="compact = !compact"
        >
          <PanelLeftOpen v-if="compact" class="h-4 w-4" />
          <PanelLeftClose v-else class="h-4 w-4" />
        </button>
        <button
          type="button"
          class="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
          title="Ẩn cột Trang"
          aria-label="Ẩn cột Trang"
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
          fb.selectedPageId === 'all'
            ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/35 ring-inset'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
        ]"
        title="Tất cả Trang"
        @click="fb.selectedPageId = 'all'"
      >
        <span
          v-if="fb.selectedPageId === 'all'"
          class="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-sky-400"
        />
        <span
          class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow"
        >
          <Layers class="h-4 w-4" />
          <span
            v-if="compact && fb.waitingCount"
            class="absolute -top-1 -right-1 rounded-full bg-red-500 px-1.5 text-[9px] font-bold text-white ring-2 ring-slate-950"
            >{{ badge(fb.waitingCount) }}</span
          >
        </span>
        <template v-if="!compact">
          <span class="min-w-0 flex-1">
            <span class="block truncate text-xs font-bold">Tất cả Trang</span>
            <span class="block truncate text-[10px] text-slate-400">
              {{ fb.enabledPages.length }} Trang đang dùng
            </span>
          </span>
          <span
            v-if="fb.waitingCount"
            class="shrink-0 rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white"
            title="Khách chưa được trả lời"
            >{{ badge(fb.waitingCount) }}</span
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
          fb.selectedPageId === p.id
            ? 'bg-slate-800/90 text-white ring-1 ring-slate-700 ring-inset'
            : 'text-slate-300 hover:bg-slate-800/50 hover:text-white',
          draggingId === p.id ? 'opacity-40' : '',
          dragOverId === p.id && draggingId !== p.id ? 'bg-sky-500/10 ring-2 ring-sky-400' : '',
        ]"
        :title="fb.pageErrors[p.id] ? `${p.name}: ${fb.pageErrors[p.id]}` : `${p.name} — Kéo thả để đổi vị trí`"
        @click="fb.selectedPageId = p.id"
        @dragstart="draggingId = p.id"
        @dragover.prevent="dragOverId = p.id"
        @dragleave="dragOverId = null"
        @drop.prevent="onDrop(p.id)"
        @dragend="draggingId = dragOverId = null"
      >
        <span
          v-if="fb.selectedPageId === p.id"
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
    </div>
  </aside>
</template>

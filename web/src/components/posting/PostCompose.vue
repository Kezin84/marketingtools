<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type Component } from 'vue';
import { AlertTriangle, ChevronLeft, ChevronRight, Eye, Loader2 } from 'lucide-vue-next';
import SidePanel from '@/components/page/SidePanel.vue';

/** Màn soạn bài: các bước ở giữa, bên phải là bài xem trước và nút đăng. */
defineProps<{
  /** "Trong nhóm", "Trên Trang" */
  over?: string;
  /** Đang xem trước ở nơi nào */
  place?: string;
  /** Có nhiều nơi để bấm qua lại */
  many?: boolean;
  /** Cột bên phải không phải bài xem trước mà là phần khác, tên của phần đó */
  title?: string;
  facts: Array<{ icon: Component; label: string; value: string | number }>;
  /** Còn thiếu gì, có thì chưa đăng được */
  problem: string;
  /** Trang còn trắng: vẫn nhắc nhưng không tô vàng */
  quiet?: boolean;
  /** Lưu ý thêm, vẫn đăng được */
  hint?: string;
  go: string;
  goIcon: Component;
  busy: boolean;
  /** Chữ của nút đăng thử, rỗng = không có */
  test?: string;
  testing?: boolean;
  /** Điện thoại: dòng nhỏ cạnh nút đăng */
  short: { label: string; value: string };
}>();
const emit = defineEmits<{ turn: [step: 1 | -1]; go: []; test: [] }>();
defineSlots<{
  default(p: { wide: boolean; width: number }): unknown;
  preview(): unknown;
  /** Nút đổi cách đăng, nằm trên các con số. Điện thoại thì đặt trong các bước. */
  above?(): unknown;
  /** Bảng trượt của các bước, che cả màn soạn */
  panel?(): unknown;
}>();

const root = ref<HTMLElement | null>(null);
const width = ref(0);
const seeing = ref(false);
let watcher: ResizeObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  width.value = root.value.clientWidth;
  watcher = new ResizeObserver(([e]) => (width.value = e.contentRect.width));
  watcher.observe(root.value);
});
onBeforeUnmount(() => watcher?.disconnect());
const wide = computed(() => width.value >= 800);
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1" :class="wide ? '' : 'flex-col'">
    <div class="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto p-3 lg:p-4">
      <slot :wide="wide" :width="width" />
    </div>

    <aside
      v-if="wide"
      aria-label="Xem trước và đăng"
      class="flex shrink-0 flex-col border-l border-black/30 bg-[#17212b]"
      :style="{ width: width >= 940 ? '340px' : '290px' }"
    >
      <header class="flex h-[53px] shrink-0 items-center gap-1 pr-2 pl-4">
        <h2 v-if="title" class="truncate font-bold text-white">{{ title }}</h2>
        <span v-else class="flex-1 truncate text-[13px] text-[#93a3b4]">{{ over }}</span>
        <button
          v-if="many"
          type="button"
          class="icon-btn"
          aria-label="Nơi trước"
          @click="emit('turn', -1)"
        >
          <ChevronLeft class="h-4.5 w-4.5" />
        </button>
        <b v-if="place" class="max-w-40 truncate text-white" :class="many ? '' : 'pr-2'">{{
          place
        }}</b>
        <button
          v-if="many"
          type="button"
          class="icon-btn"
          aria-label="Nơi sau"
          @click="emit('turn', 1)"
        >
          <ChevronRight class="h-4.5 w-4.5" />
        </button>
      </header>
      <slot name="preview" />
      <footer class="shrink-0 space-y-2.5 p-4">
        <slot name="above" />
        <dl class="space-y-2.5">
          <div v-for="f in facts" :key="f.label" class="flex items-center gap-2.5">
            <component :is="f.icon" class="h-4 w-4 shrink-0 text-[#93a3b4]" />
            <dt class="flex-1 whitespace-nowrap text-[#93a3b4]">{{ f.label }}</dt>
            <dd class="min-w-0 truncate font-semibold text-white">{{ f.value }}</dd>
          </div>
        </dl>
        <p
          v-if="problem || hint"
          class="flex gap-2 text-[13px]"
          :class="quiet ? 'text-[#93a3b4]' : 'text-[#ffc857]'"
        >
          <AlertTriangle v-if="!quiet" class="mt-0.5 h-4 w-4 shrink-0" />
          <span class="min-w-0 break-words">{{ problem || hint }}</span>
        </p>
        <div class="flex gap-2 pt-1">
          <button
            v-if="test"
            type="button"
            class="pbtn !min-h-11 !px-3"
            :disabled="testing"
            @click="emit('test')"
          >
            <Loader2 v-if="testing" class="h-4 w-4 animate-spin" /> {{ test }}
          </button>
          <button
            type="button"
            class="pbtn is-main !min-h-11 min-w-0 flex-1 !px-2.5"
            :disabled="busy || Boolean(problem)"
            :title="problem"
            @click="emit('go')"
          >
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
            <component :is="goIcon" v-else class="h-4 w-4 shrink-0" />
            <span class="truncate">{{ go }}</span>
          </button>
        </div>
      </footer>
    </aside>

    <footer
      v-else
      class="flex shrink-0 items-center gap-2.5 border-t border-black/30 bg-[#17212b] px-3 py-2.5"
    >
      <button
        type="button"
        class="icon-btn"
        :title="title || 'Xem trước'"
        :aria-label="title || 'Xem trước'"
        @click="seeing = true"
      >
        <Eye class="h-5 w-5" />
      </button>
      <p
        v-if="problem || hint"
        class="min-w-0 flex-1 text-[13px] leading-snug"
        :class="quiet ? 'text-[#93a3b4]' : 'text-[#ffc857]'"
      >
        {{ problem || hint }}
      </p>
      <p v-else class="min-w-0 flex-1 leading-snug">
        <span class="block truncate text-[13px] text-[#93a3b4]">{{ short.label }}</span>
        <b class="block truncate text-white">{{ short.value }}</b>
      </p>
      <button
        type="button"
        class="pbtn is-main !min-h-11 shrink-0"
        :disabled="busy || Boolean(problem)"
        @click="emit('go')"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <component :is="goIcon" v-else class="h-4 w-4" /> {{ go }}
      </button>
    </footer>

    <SidePanel
      v-if="seeing && !wide"
      :title="title || 'Xem trước'"
      :sub="place"
      @close="seeing = false"
    >
      <template v-if="many" #actions>
        <button type="button" class="icon-btn" aria-label="Nơi trước" @click="emit('turn', -1)">
          <ChevronLeft class="h-5 w-5" />
        </button>
        <button type="button" class="icon-btn" aria-label="Nơi sau" @click="emit('turn', 1)">
          <ChevronRight class="h-5 w-5" />
        </button>
      </template>
      <div class="-m-4 flex h-[calc(100%+2rem)]"><slot name="preview" /></div>
      <template v-if="test" #foot>
        <button type="button" class="pbtn w-full" :disabled="testing" @click="emit('test')">
          <Loader2 v-if="testing" class="h-4 w-4 animate-spin" /> {{ test }}
        </button>
      </template>
    </SidePanel>
    <slot name="panel" />
  </div>
</template>

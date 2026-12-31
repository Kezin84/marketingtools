<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useLayoutStore } from '@/stores/layout';
import { crmPlatformOf } from '@/utils/crmTarget';
import { vSheetDrag } from '@/utils/sheetDrag';
import { usePane } from '@/utils/splitPane';

/** Cột bên phải khung chat trên máy tính, bảng kéo từ dưới lên trên điện thoại. */
const props = defineProps<{
  open: boolean;
  label: string;
  convId: string;
  wide?: boolean;
  /** Khung chat rộng từ mức này thì cột đứng cạnh, hẹp hơn thì nổi lên trên */
  dockAt?: number;
}>();
const emit = defineEmits<{ close: [] }>();

/** Hẹp hơn mức này mà chen thêm cột thì không còn chỗ đọc tin, nên cho nổi lên trên */
const MIN_PANE = 620;

const layout = useLayoutStore();
/** Nhiều ô thì bảng của ô đang chọn nằm ở mép phải trang */
const pane = usePane();
const shown = computed(() => props.open && (!pane || pane.selected.value));
const mark = ref<HTMLElement | null>(null);
const narrow = ref(false);
const platform = computed(() => crmPlatformOf(props.convId));

let watcher: ResizeObserver | null = null;
onMounted(() => {
  const parent = mark.value?.parentElement;
  if (!parent) return;
  watcher = new ResizeObserver(() => {
    narrow.value = parent.clientWidth < (props.dockAt ?? MIN_PANE);
  });
  watcher.observe(parent);
});
onBeforeUnmount(() => watcher?.disconnect());

// Trên điện thoại bảng che hết khung chat, nên sang khách khác là đóng
watch(
  () => props.convId,
  () => {
    if (!layout.isDesktop && props.open) emit('close');
  },
  { immediate: true }
);
</script>

<template>
  <span ref="mark" class="hidden" />
  <Teleport v-if="pane && layout.isDesktop" defer to="#split-side">
    <aside
      v-if="shown"
      :data-chat="platform"
      :aria-label="label"
      class="h-full shrink-0 overflow-y-auto border-l border-black/30 bg-[#17212b]"
      :class="wide ? 'w-[340px]' : 'w-[308px]'"
    >
      <slot />
    </aside>
  </Teleport>
  <aside
    v-else-if="layout.isDesktop && shown"
    :data-chat="platform"
    :aria-label="label"
    class="z-20 h-full shrink-0 overflow-y-auto border-l border-black/30 bg-[#17212b]"
    :class="[
      wide ? 'w-[340px]' : 'w-[308px]',
      narrow ? 'absolute inset-y-0 right-0 shadow-2xl' : '',
    ]"
  >
    <slot />
  </aside>
  <Teleport v-else to="body">
    <Transition name="sheet">
      <div
        v-if="shown && !layout.isDesktop"
        class="fixed inset-0 z-40 flex items-end bg-black/65"
        @click.self="emit('close')"
      >
        <div
          v-sheet-drag="() => emit('close')"
          role="dialog"
          aria-modal="true"
          :aria-label="label"
          :data-chat="platform"
          class="max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl border-t border-slate-700/90 bg-[#17212b]"
          style="padding-bottom: max(0.5rem, env(safe-area-inset-bottom))"
        >
          <slot />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

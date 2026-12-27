<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import CustomerProfile from '@/components/crm/CustomerProfile.vue';
import { useCrmStore } from '@/stores/crm';
import { useLayoutStore } from '@/stores/layout';
import { crmPlatformOf, type CrmTarget } from '@/utils/crmTarget';
import type { CustomerLine } from '@/utils/customerText';
import { usePane } from '@/utils/splitPane';

/** Hồ sơ khách: máy tính là cột bên phải khung chat, điện thoại là bảng kéo từ dưới lên. */
const props = defineProps<{ target: CrmTarget; lines: CustomerLine[] }>();

/** Hẹp hơn mức này mà chen thêm cột thì không còn chỗ đọc tin, nên cho nổi lên trên */
const MIN_PANE = 620;

const crm = useCrmStore();
const layout = useLayoutStore();
/** Nhiều ô thì hồ sơ của ô đang chọn nằm ở mép phải trang */
const pane = usePane();
const shown = computed(() => crm.panelOpen && (!pane || pane.selected.value));
const mark = ref<HTMLElement | null>(null);
const narrow = ref(false);
const platform = computed(() => crmPlatformOf(props.target.convId));

let watcher: ResizeObserver | null = null;
onMounted(() => {
  const pane = mark.value?.parentElement;
  if (!pane) return;
  watcher = new ResizeObserver(() => {
    narrow.value = pane.clientWidth < MIN_PANE;
  });
  watcher.observe(pane);
});
onBeforeUnmount(() => watcher?.disconnect());

// Trên điện thoại bảng che hết khung chat, nên sang khách khác là đóng
watch(
  () => props.target.convId,
  () => {
    if (!layout.isDesktop) crm.panelOpen = false;
  },
  { immediate: true }
);
const close = (): void => {
  crm.panelOpen = false;
};
</script>

<template>
  <span ref="mark" class="hidden" />
  <Teleport v-if="pane && layout.isDesktop" defer to="#split-side">
    <aside
      v-if="shown"
      :data-chat="platform"
      aria-label="Hồ sơ khách"
      class="h-full w-[308px] shrink-0 overflow-y-auto border-l border-black/30 bg-[#17212b]"
    >
      <CustomerProfile :key="target.convId" :target="target" :lines="lines" @close="close" />
    </aside>
  </Teleport>
  <aside
    v-else-if="layout.isDesktop && shown"
    :data-chat="platform"
    aria-label="Hồ sơ khách"
    class="z-20 h-full w-[308px] shrink-0 overflow-y-auto border-l border-black/30 bg-[#17212b]"
    :class="narrow ? 'absolute inset-y-0 right-0 shadow-2xl' : ''"
  >
    <CustomerProfile :key="target.convId" :target="target" :lines="lines" @close="close" />
  </aside>
  <Teleport v-else-if="shown" to="body">
    <div class="fixed inset-0 z-40 flex items-end bg-black/65" @click.self="close">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Hồ sơ khách"
        :data-chat="platform"
        class="max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl border-t border-slate-700/90 bg-[#17212b]"
        style="padding-bottom: max(0.5rem, env(safe-area-inset-bottom))"
      >
        <CustomerProfile :key="target.convId" :target="target" :lines="lines" @close="close" />
      </div>
    </div>
  </Teleport>
</template>

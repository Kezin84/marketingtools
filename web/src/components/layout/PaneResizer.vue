<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { useLayoutStore } from '@/stores/layout';

const props = withDefaults(
  defineProps<{
    modelValue: number;
    min: number;
    max: number;
    defaultWidth: number;
    /** 'right' = dragging right widens pane; 'left' = dragging left widens right-docked pane */
    side?: 'right' | 'left';
    /** If set, dragging narrower than this threshold emits 'collapse' */
    collapseThreshold?: number;
    /** When pane is currently compact/collapsed, dragging wider past expandThreshold emits 'expand' */
    collapsed?: boolean;
    collapsedWidth?: number;
    expandThreshold?: number;
    tooltip?: string;
    /** Breakpoint visibility class (default 'lg') */
    breakpoint?: 'lg' | 'xl';
  }>(),
  {
    side: 'right',
    collapsed: false,
    collapsedWidth: 72,
    tooltip: 'Kéo để đổi kích thước · Nhấn đúp để đặt lại mặc định',
    breakpoint: 'lg',
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', width: number): void;
  (e: 'collapse'): void;
  (e: 'expand'): void;
}>();

const layoutStore = useLayoutStore();
const dragging = ref(false);

let startX = 0;
let startWidth = 0;

function onPointerMove(ev: PointerEvent) {
  const delta = props.side === 'right' ? ev.clientX - startX : startX - ev.clientX;
  const rawWidth = startWidth + delta;

  if (props.collapsed) {
    const threshold = props.expandThreshold ?? Math.min(props.min, props.collapsedWidth + 60);
    if (rawWidth >= threshold) {
      emit('expand');
      emit('update:modelValue', Math.max(props.min, Math.min(props.max, Math.round(rawWidth))));
    }
    return;
  }

  if (props.collapseThreshold !== undefined && rawWidth <= props.collapseThreshold) {
    emit('collapse');
    stopDrag();
    return;
  }

  const clamped = Math.max(props.min, Math.min(props.max, Math.round(rawWidth)));
  if (clamped !== props.modelValue) {
    emit('update:modelValue', clamped);
  }
}

function stopDrag() {
  if (!dragging.value) return;
  dragging.value = false;
  layoutStore.isResizing = false;
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', stopDrag);
  window.removeEventListener('pointercancel', stopDrag);
}

function onPointerDown(ev: PointerEvent) {
  if (ev.button !== 0) return;
  ev.preventDefault();
  dragging.value = true;
  layoutStore.isResizing = true;
  startX = ev.clientX;
  startWidth = props.collapsed ? props.collapsedWidth : props.modelValue;

  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);
}

function onDoubleClick() {
  if (props.collapsed) {
    emit('expand');
  }
  emit('update:modelValue', props.defaultWidth);
}

onBeforeUnmount(stopDrag);
</script>

<template>
  <!-- Zero-width layout anchor with generous 10px invisible hit target so panes sit flush -->
  <div
    class="relative z-20 h-full w-0 shrink-0 select-none"
    :class="breakpoint === 'xl' ? 'hidden xl:block' : 'hidden lg:block'"
  >
    <div
      role="separator"
      aria-orientation="vertical"
      :title="tooltip"
      class="group absolute inset-y-0 -left-[5px] flex w-[10px] cursor-col-resize items-center justify-center"
      @pointerdown="onPointerDown"
      @dblclick="onDoubleClick"
    >
      <div
        class="h-full w-[2px] transition-colors duration-150"
        :class="
          dragging
            ? 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.65)]'
            : 'bg-transparent group-hover:bg-sky-400/75'
        "
      />
    </div>
  </div>
</template>

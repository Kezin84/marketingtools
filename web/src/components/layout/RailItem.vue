<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useLayoutStore } from '@/stores/layout';
import { plainName } from '@/utils/plainName';

/** Một dòng trong cột nick. Ảnh đại diện đặt vào slot, dùng size="rail". */
const props = defineProps<{
  name: string;
  sub?: string;
  on: boolean;
  /** Chấm xanh: đang chạy */
  live?: boolean;
  /** Nick tắt hoặc lỗi: ảnh mờ, dòng nhỏ đổi màu */
  off?: boolean;
  count?: number;
  countTitle?: string;
}>();

const layout = useLayoutStore();
const compact = computed(() => layout.accountRailCompact);
const badge = computed(() => ((props.count || 0) > 99 ? '99+' : props.count));
/** Nick được chọn mà nằm khuất thì cột nick cuộn tới */
const root = ref<HTMLElement | null>(null);
watch([root, () => props.on], ([el, on]) => on && el?.scrollIntoView({ block: 'nearest' }), {
  flush: 'post',
});
const press = (e: KeyboardEvent): void => (e.currentTarget as HTMLElement).click();
</script>

<template>
  <div
    ref="root"
    role="button"
    tabindex="0"
    :aria-pressed="on"
    :title="sub ? `${name}: ${sub}` : name"
    class="side-row relative flex w-full select-none"
    :class="[
      on ? 'is-on' : '',
      compact
        ? 'flex-col items-center gap-1 px-0.5 pt-2 pb-1.5'
        : 'items-center gap-[11px] px-2 py-[7px]',
    ]"
    :style="{ '--av': compact ? '44px' : '38px' }"
    @keydown.enter.self.prevent="press"
    @keydown.space.self.prevent="press"
  >
    <span class="relative shrink-0">
      <span class="block" :class="off ? 'opacity-60 grayscale-[.85]' : ''"><slot /></span>
      <span
        v-if="live"
        class="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-(--row-bg) bg-[#4dcd5e]"
      />
    </span>
    <span class="min-w-0" :class="compact ? 'w-full text-center' : 'flex-1'">
      <span class="flex min-w-0 items-center gap-1.5" :class="compact ? 'justify-center' : ''">
        <span class="truncate font-semibold" :class="compact ? 'text-[11.5px]' : 'text-sm'">{{
          compact ? plainName(name) : name
        }}</span>
        <slot v-if="!compact" name="tag" />
      </span>
      <span
        v-if="!compact"
        class="block truncate text-xs"
        :class="off && !on ? 'text-[#ffb4a8]' : 'text-(--dim)'"
        >{{ sub }}</span
      >
    </span>
    <slot v-if="!compact" name="end" />
    <span
      v-if="badge"
      class="count"
      :class="compact ? 'is-corner absolute top-0.5 right-1.5' : ''"
      :title="countTitle"
      >{{ badge }}</span
    >
  </div>
</template>

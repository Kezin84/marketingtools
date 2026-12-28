<script setup lang="ts">
import { computed } from 'vue';
import type { TodoKind } from '@/stores/todos';
import { TODO_KINDS } from '@/utils/todoLook';

const props = defineProps<{ kind: TodoKind }>();
const look = computed(() => TODO_KINDS[props.kind]);
</script>

<template>
  <span
    class="inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-full pr-2.5 pl-2 text-xs font-bold whitespace-nowrap"
    :class="[look.cls, look.ink]"
  >
    <component :is="look.icon" class="h-3.5 w-3.5" /> {{ look.label }}
  </span>
</template>

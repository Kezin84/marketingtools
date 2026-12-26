<script setup lang="ts">
import { Check, CheckCheck } from 'lucide-vue-next';

/** Tin mình gửi: hai dấu xanh = đã xem, một dấu xám = đã gửi. */
defineProps<{ seen: boolean; title?: string }>();
</script>

<template>
  <span
    role="img"
    class="shrink-0"
    :class="seen ? 'text-(--hi,var(--color-sky-400))' : 'text-(--dim,var(--color-slate-500))'"
    :title="title || (seen ? 'Đã xem' : 'Đã gửi')"
    :aria-label="title || (seen ? 'Đã xem' : 'Đã gửi')"
  >
    <component :is="seen ? CheckCheck : Check" class="h-3.5 w-3.5" />
  </span>
</template>

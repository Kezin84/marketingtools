<script setup lang="ts">
import { AlertCircle, Check, CheckCheck, Clock, Eye } from 'lucide-vue-next';
import { formatDateTimeVN } from '@/utils/time';
import { clockTime } from '@/utils/chatLook';

/** Giờ gửi và dấu tích ở góc bong bóng, rê chuột vào giờ thì thấy đủ ngày. */
defineProps<{
  at: number;
  edited?: boolean;
  views?: string;
  viewsTitle?: string;
  /** Rỗng = tin của khách, không có dấu tích */
  state?: '' | 'pending' | 'failed' | 'sent' | 'read';
  canOpenReaders?: boolean;
}>();
const emit = defineEmits<{ readers: [] }>();
</script>

<template>
  <span class="flex items-center gap-1 text-[11px] leading-none whitespace-nowrap">
    <span v-if="views" class="inline-flex items-center gap-0.5" :title="viewsTitle">
      <Eye class="h-3 w-3" />{{ views }}
    </span>
    <span v-if="edited">đã sửa</span>
    <time :title="formatDateTimeVN(at)">{{ clockTime(at) }}</time>
    <Clock v-if="state === 'pending'" class="h-3 w-3 animate-pulse" aria-label="Đang gửi" />
    <AlertCircle
      v-else-if="state === 'failed'"
      class="h-3 w-3 text-rose-300"
      aria-label="Gửi thất bại"
    />
    <button
      v-else-if="state === 'read' && canOpenReaders"
      type="button"
      class="-m-1 cursor-pointer p-1"
      title="Đã xem, bấm để xem ai đã xem"
      @click.stop="emit('readers')"
    >
      <CheckCheck class="h-3.5 w-3.5 text-(--chat-tick)" />
    </button>
    <CheckCheck
      v-else-if="state === 'read'"
      class="h-3.5 w-3.5 text-(--chat-tick)"
      aria-label="Đã xem"
    />
    <Check v-else-if="state === 'sent'" class="h-3 w-3" aria-label="Đã gửi, chưa xem" />
  </span>
</template>

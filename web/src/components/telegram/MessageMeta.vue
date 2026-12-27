<script setup lang="ts">
import { computed } from 'vue';
import { AlertCircle, Bot, Check, CheckCheck, Clock, Eye, Zap } from 'lucide-vue-next';
import { formatDateTimeVN } from '@/utils/time';
import { clockTime } from '@/utils/chatLook';
import { sentByTag } from '@/utils/sentBy';

/** Giờ gửi và dấu tích ở góc bong bóng, rê chuột vào giờ thì thấy đủ ngày. */
const props = defineProps<{
  at: number;
  /** Tin do AI hoặc phần tự động gửi */
  sentBy?: string;
  edited?: boolean;
  views?: string;
  viewsTitle?: string;
  /** Rỗng = tin của khách, không có dấu tích */
  state?: '' | 'pending' | 'failed' | 'sent' | 'read';
  canOpenReaders?: boolean;
}>();
const emit = defineEmits<{ readers: [] }>();
const tag = computed(() => sentByTag(props.sentBy));
</script>

<template>
  <span class="flex items-center gap-1 text-[11px] leading-none whitespace-nowrap">
    <span
      v-if="tag"
      class="sent-by -my-0.5 inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold"
      :class="tag.ai ? 'bg-violet-300/25 text-violet-100' : 'bg-amber-300/20 text-amber-100'"
      :title="tag.title"
    >
      <component :is="tag.ai ? Bot : Zap" class="h-2.5 w-2.5" />{{ tag.label }}
    </span>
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

<script setup lang="ts">
import { computed } from 'vue';
import { PhoneIncoming, PhoneMissed, PhoneOutgoing, Video, VideoOff } from 'lucide-vue-next';
import type { CallInfo } from '@/types';
import { talkTime } from '@/utils/chatLook';

/** Cuộc gọi thoại, gọi video trong khung chat, dùng chung cho mọi nền tảng. */
const props = defineProps<{
  call: CallInfo;
  mine: boolean;
  /** Chừa chỗ cuối dòng cho giờ gửi */
  spaced?: boolean;
}>();

/** Khách gọi mà mình không nghe: cần gọi lại nên tô đỏ */
const lost = computed(() => props.call.result === 'missed' && !props.mine);
const unanswered = computed(
  () => props.call.result === 'missed' || props.call.result === 'declined'
);
const icon = computed(() =>
  props.call.video
    ? unanswered.value
      ? VideoOff
      : Video
    : unanswered.value
      ? PhoneMissed
      : props.mine
        ? PhoneOutgoing
        : PhoneIncoming
);
const title = computed(() => {
  const { group, video } = props.call;
  const name = `Cuộc gọi ${group ? 'nhóm' : video ? 'video' : 'thoại'}`;
  return `${name} ${lost.value ? 'nhỡ' : props.mine ? 'đi' : 'đến'}`;
});
const detail = computed(() => {
  const { result, seconds } = props.call;
  if (result === 'missed') return props.mine ? 'Không trả lời' : 'Bạn chưa nghe máy';
  if (result === 'declined') return props.mine ? 'Máy bận hoặc từ chối' : 'Đã từ chối';
  if (seconds) return talkTime(seconds);
  return result === 'answered' ? 'Đã nghe máy' : '';
});
</script>

<template>
  <div class="flex min-w-52 max-w-full items-center gap-3 py-1">
    <span
      class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
      :class="
        lost
          ? 'bg-rose-500 text-white'
          : unanswered
            ? 'bg-white/15 text-slate-100'
            : 'bg-(--chat-accent) text-white'
      "
    >
      <component :is="icon" class="h-5 w-5" aria-hidden="true" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="block font-semibold" :class="lost ? 'text-rose-300' : ''">{{ title }}</span>
      <span
        class="block min-h-[18px] text-[13px] leading-[18px] text-white/65"
        :class="spaced ? 'tg-meta-space' : ''"
        >{{ detail }}</span
      >
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import PlainBubble from '@/components/page/PlainBubble.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { isFilled, type BulkTarget, type BulkVariant } from '@/utils/bulkForm';
import type { CrmPlatform } from '@/utils/crmTarget';
import { previewGreeting } from '@/utils/outreachApi';
import { shortClock } from '@/utils/restTime';
import { personalizeHtmlPreview } from '@/utils/targetParser';

/** Tin như khách nhận được. Đổi khách thì các chữ thay đổi cũng đổi theo. */
const props = defineProps<{
  platform: CrmPlatform;
  variant: BulkVariant;
  person: BulkTarget;
  turn: number;
  /** Giờ hẹn gửi, 0 = gửi ngay */
  at: number;
}>();
const n = computed(() => Math.abs(props.turn));
const time = computed(() => shortClock(props.at || Date.now()));
const html = computed(() =>
  personalizeHtmlPreview(
    props.variant.html,
    {
      fullName: props.person.name || 'bạn',
      firstName: props.person.name.split(/\s+/)[0] || 'bạn',
      username: props.person.username,
    },
    n.value
  )
);
</script>

<template>
  <div class="tg-chat-bg min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5">
    <div class="flex min-h-full flex-col justify-center">
      <p
        v-if="!isFilled(platform, variant)"
        class="mx-auto rounded-full bg-[#1c2935]/90 px-3 py-1 text-center text-xs font-semibold text-slate-200"
      >
        Soạn nội dung rồi xem ở đây
      </p>
      <TelegramBubble
        v-else-if="platform === 'telegram'"
        :html="html"
        :files="variant.attachments"
        :invert="variant.invertMedia"
        :time="time"
        :tag="variant.silent ? 'gửi im lặng' : ''"
      />
      <PlainBubble
        v-else
        :text="previewGreeting(variant.text, person.name, n)"
        :files="variant.files"
        :time="time"
      />
    </div>
  </div>
</template>

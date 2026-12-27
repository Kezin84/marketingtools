<script setup lang="ts">
import { computed } from 'vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import type { LiveCall } from '@/utils/calls/callApi';
import { useChatPlatform } from '@/utils/chatPlatform';

/** Ảnh người đang gọi, cỡ đặt bằng size (px). */
const props = defineProps<{ call: LiveCall; size: number }>();

const src = computed(() => {
  const { platform, account, avatar } = props.call;
  if (platform === 'zalo' || platform === 'whatsapp') {
    return useChatPlatform(platform).mediaUrl(account, avatar);
  }
  return avatar || '';
});
</script>

<template>
  <span
    class="call-avatar block shrink-0"
    :style="{ '--av': `${size}px`, '--av-text': `${Math.round(size * 0.34)}px` }"
  >
    <TelegramAvatar
      v-if="call.platform === 'telegram'"
      :account-id="call.account"
      :entity-id="call.chat"
      :name="call.name"
      size="rail"
    />
    <FacebookAvatar v-else :src="src" :name="call.name" size="rail" />
  </span>
</template>

<style scoped>
.call-avatar > :deep(*) {
  font-size: var(--av-text);
}
</style>

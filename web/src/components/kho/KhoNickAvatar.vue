<script setup lang="ts">
import { computed } from 'vue';
import { Layers } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { crmTabOf } from '@/utils/crmTarget';
import type { KhoNick } from '@/utils/kho';
import { nickPicture } from '@/utils/nickPicture';

/** Ảnh của nick kèm hình nền tảng. Không có nick = phần chung. */
const props = defineProps<{ nick?: KhoNick; big?: boolean }>();
const box = computed(() => (props.big ? 'h-9 w-9' : 'h-7 w-7'));
</script>

<template>
  <span
    class="relative block shrink-0 [&>:first-child]:h-full [&>:first-child]:w-full"
    :class="box"
  >
    <TelegramAvatar
      v-if="nick?.platform === 'telegram'"
      :account-id="nick.id"
      entity-id="me"
      :name="nick.name"
      size="sm"
    />
    <FacebookAvatar
      v-else-if="nick"
      :src="nickPicture(nick.platform, nick.id)"
      :name="nick.name"
      size="sm"
    />
    <span v-else class="flex items-center justify-center rounded-full bg-(--chat-main) text-white">
      <Layers class="h-3.5 w-3.5" />
    </span>
    <PlatformIcon
      v-if="nick"
      :name="crmTabOf(nick.key)"
      class="absolute -right-1 -bottom-1 h-3.5 w-3.5 rounded-full ring-2 ring-[#17212b]"
    />
  </span>
</template>

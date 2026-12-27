<script setup lang="ts">
import { computed } from 'vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { AiPlatform } from '@/utils/aiApi';
import { useChatPlatform } from '@/utils/chatPlatform';
import { facebookPagePicture } from '@/utils/facebookApi';

/** Ảnh đại diện của một nick, nền tảng nào cũng được. */
const props = withDefaults(
  defineProps<{ platform: AiPlatform; id: string; name: string; size?: 'sm' | 'rail' }>(),
  { size: 'sm' }
);

const accounts = useAccountsStore();
const telegram = computed(() => accounts.getAccountById(props.id));
</script>

<template>
  <TelegramAvatar
    v-if="platform === 'telegram'"
    :account-id="id"
    entity-id="me"
    :has-photo="telegram?.hasPhoto !== false"
    :name="name"
    :fallback-color="telegram?.color"
    :size="size"
  />
  <AccountPicture
    v-else
    :src="platform === 'page' ? facebookPagePicture(id) : useChatPlatform(platform).nickAvatar(id)"
    :name="name"
    :size="size"
  />
</template>

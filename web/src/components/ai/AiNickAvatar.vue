<script setup lang="ts">
import { computed } from 'vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useZaloStore } from '@/stores/zalo';
import type { AiPlatform } from '@/utils/aiApi';
import { facebookPagePicture } from '@/utils/facebookApi';

/** Ảnh đại diện của một nick, nền tảng nào cũng được. */
const props = defineProps<{ platform: AiPlatform; id: string; name: string }>();

const accounts = useAccountsStore();
const zalo = useZaloStore();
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
    size="sm"
  />
  <MessengerNickAvatar v-else-if="platform === 'messenger'" :id="id" size="sm" />
  <AccountPicture
    v-else
    :src="
      platform === 'page'
        ? facebookPagePicture(id)
        : zalo.accounts.find((a) => a.id === id)?.avatarUrl
    "
    :name="name"
    size="sm"
  />
</template>

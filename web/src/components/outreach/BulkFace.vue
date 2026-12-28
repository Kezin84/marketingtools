<script setup lang="ts">
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useChatPlatform } from '@/utils/chatPlatform';
import type { CrmPlatform } from '@/utils/crmTarget';

/** Ảnh một người nhận. Cỡ do chỗ đặt quyết định bằng --av. */
const props = defineProps<{
  platform: CrmPlatform;
  person: { name: string; avatar: string; account: string; chatId: string; photoBy: string };
}>();
const { mediaUrl } =
  props.platform === 'telegram' || props.platform === 'page'
    ? { mediaUrl: (_: string, uri?: string) => uri || '' }
    : useChatPlatform(props.platform);
</script>

<template>
  <TelegramAvatar
    v-if="platform === 'telegram'"
    :account-id="person.photoBy"
    :entity-id="person.chatId"
    :has-photo="Boolean(person.photoBy && person.chatId)"
    :name="person.name.replace(/^@/, '') || '?'"
    fallback-color="#42525f"
    size="rail"
  />
  <AccountPicture
    v-else
    :src="mediaUrl(person.account, person.avatar)"
    :name="person.name || '?'"
    size="rail"
  />
</template>

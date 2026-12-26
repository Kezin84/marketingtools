<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Bookmark } from 'lucide-vue-next';
import { buildTelegramAvatarUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { plainName } from '@/utils/plainName';

const props = withDefaults(
  defineProps<{
    accountId: string;
    entityId: string; // "me", chatId, or senderId
    hasPhoto?: boolean;
    name: string;
    fallbackColor?: string;
    /** rail: cỡ do cột nick đặt bằng --av */
    size?: 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'rail';
    rounded?: 'full' | 'xl';
  }>(),
  {
    hasPhoto: true,
    fallbackColor: '#0ea5e9',
    size: 'md',
    rounded: 'full',
  }
);

const authStore = useAuthStore();
const accountsStore = useAccountsStore();
const loadFailed = ref(false);

const avatarVersion = computed(() => {
  if (props.entityId !== 'me' || !props.accountId) return null;
  return accountsStore.getAccountById(props.accountId)?.avatarUpdatedAt ?? null;
});

watch(
  () => `${props.accountId}::${props.entityId}::${props.hasPhoto}::${avatarVersion.value}::${authStore.idToken}`,
  () => {
    loadFailed.value = false;
  }
);

// Cùng ID này còn dùng cho avatar người gửi trong nhóm, nên phải xét cả tên hội thoại
const isSavedMessages = computed(
  () =>
    props.name === 'Saved Messages' &&
    props.entityId === accountsStore.getAccountById(props.accountId)?.telegramUserId
);

const imgSrc = computed(() => {
  if (isSavedMessages.value) return '';
  if (!props.hasPhoto || !props.accountId || !props.entityId || !authStore.idToken) {
    return '';
  }
  return buildTelegramAvatarUrl(
    props.accountId,
    props.entityId,
    authStore.idToken,
    avatarVersion.value
  );
});

const initials = computed(() => {
  // Tên có biểu tượng hay chữ kiểu thì một chữ dài hơn một ký tự, cắt thẳng sẽ ra dấu �
  const clean = plainName(props.name || '?').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${Array.from(words[0])[0]}${Array.from(words[1])[0]}`.toUpperCase();
  }
  return Array.from(clean).slice(0, 2).join('').toUpperCase();
});

const sizeClass = computed(() => {
  switch (props.size) {
    case 'xxs':
      return 'h-4 w-4 text-[8px]';
    case 'xs':
      return 'h-5 w-5 text-[9px]';
    case 'sm':
      return 'h-8 w-8 text-xs';
    case 'lg':
      return 'h-12 w-12 text-[17px]';
    case 'rail':
      return 'h-(--av) w-(--av) text-sm';
    default:
      return 'h-10 w-10 text-sm';
  }
});

const radiusClass = computed(() =>
  props.rounded === 'xl' ? 'rounded-xl' : 'rounded-full'
);
</script>

<template>
  <div
    class="relative flex shrink-0 items-center justify-center overflow-hidden font-bold text-white select-none"
    :class="[sizeClass, radiusClass]"
    :style="{ backgroundColor: fallbackColor || '#0ea5e9' }"
  >
    <img
      v-if="imgSrc && !loadFailed"
      :src="imgSrc"
      :alt="name"
      loading="lazy"
      class="h-full w-full object-cover"
      @error="loadFailed = true"
    />
    <Bookmark v-else-if="isSavedMessages" class="h-1/2 w-1/2 fill-current" />
    <span v-else>{{ initials }}</span>
  </div>
</template>

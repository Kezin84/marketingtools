<script setup lang="ts">
import { computed } from 'vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useAuthStore } from '@/stores/auth';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { facebookPersonalAvatarUrl } from '@/utils/facebookApi';

const props = defineProps<{ id: string; size?: 'badge' | 'sm' | 'md' | 'rail' }>();

const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const authStore = useAuthStore();

const src = computed(() =>
  personal.accounts.find((a) => a.id === props.id)?.hasAvatar
    ? facebookPersonalAvatarUrl(props.id, authStore.idToken || '')
    : ''
);
</script>

<template>
  <FacebookAvatar :src="src" :name="messenger.nickName(id)" :size="size" />
</template>

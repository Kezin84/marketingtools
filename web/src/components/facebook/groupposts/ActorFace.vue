<script setup lang="ts">
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { facebookPagePicture } from '@/utils/facebookApi';

/** Ảnh của nick hoặc Trang, theo mã "nick:ID" hoặc "page:ID" */
defineProps<{ actor: string; name: string; size?: 'badge' | 'sm' | 'rail' }>();
</script>

<template>
  <FacebookAvatar
    v-if="actor.startsWith('page:')"
    :src="facebookPagePicture(actor.slice(5))"
    :name="name"
    :size="size"
  />
  <MessengerNickAvatar v-else :id="actor.slice(5)" :size="size" />
</template>

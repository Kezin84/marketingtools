<script setup lang="ts">
import { computed } from 'vue';
import { Layers } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { facebookPagePicture } from '@/utils/facebookApi';

/** Ảnh của Trang hoặc nick đang chọn */
const props = defineProps<{ scope: string; name: string }>();
const kind = computed(() => props.scope.slice(0, 5));
const id = computed(() => props.scope.slice(5));
</script>

<template>
  <MessengerNickAvatar v-if="kind === 'nick:'" :id="id" size="rail" />
  <FacebookAvatar
    v-else-if="kind === 'page:'"
    :src="facebookPagePicture(id)"
    :name="name"
    size="rail"
  />
  <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
</template>

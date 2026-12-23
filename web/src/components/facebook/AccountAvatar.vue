<script setup lang="ts">
import { Layers } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { facebookPagePicture } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';

/** Avatar của một mục trong ô chọn acc. */
defineProps<{ option: AccountOption }>();
</script>

<template>
  <span
    v-if="option.kind === 'all'"
    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-700 text-slate-200"
    ><Layers class="h-4 w-4"
  /></span>
  <MessengerNickAvatar v-else-if="option.kind === 'nick'" :id="option.id" size="sm" />
  <FacebookAvatar
    v-else
    :src="option.kind === 'page' ? facebookPagePicture(option.id) : ''"
    :name="option.name"
    size="sm"
  />
</template>

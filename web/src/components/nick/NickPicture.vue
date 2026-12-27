<script setup lang="ts">
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import type { NickEntry } from '@/utils/nickEntry';

/** Ảnh nick kèm chấm xanh khi đang chạy. Cỡ lấy theo --av. */
defineProps<{ nick: Pick<NickEntry, 'name' | 'src' | 'acc' | 'live' | 'off'>; big?: boolean }>();
</script>

<template>
  <span class="relative block shrink-0" :class="big ? '[&_span]:text-2xl' : ''">
    <span class="block" :class="nick.off ? 'opacity-60 grayscale-[.85]' : ''">
      <TelegramAvatar
        v-if="nick.acc"
        :account-id="nick.acc.id"
        entity-id="me"
        :has-photo="nick.acc.hasPhoto"
        :name="nick.name"
        :fallback-color="nick.acc.color"
        size="rail"
      />
      <AccountPicture v-else :src="nick.src" :name="nick.name" size="rail" />
    </span>
    <span
      v-if="nick.live"
      class="absolute rounded-full border-(--row-bg,#17212b) bg-[#4dcd5e]"
      :class="
        big ? 'right-0 bottom-0 h-5 w-5 border-[3px]' : '-right-0.5 -bottom-0.5 h-3 w-3 border-2'
      "
    />
  </span>
</template>

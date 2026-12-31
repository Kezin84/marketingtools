<script setup lang="ts">
import { computed } from 'vue';
import { Globe } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import type { PcBrowserProfile } from '@/utils/pcBrowserApi';
import { siteOf } from '@/utils/pcProfile';

/** Hình tròn của hồ sơ, góc dưới là logo trang hay mở. */
const props = withDefaults(
  defineProps<{ profile: PcBrowserProfile; size?: 'sm' | 'md' | 'lg'; edge?: string }>(),
  { size: 'md', edge: '#17212b' }
);
const site = computed(() => siteOf(props.profile.startUrl));
</script>

<template>
  <span class="relative block shrink-0">
    <FacebookAvatar :name="profile.name" :size="size" />
    <span
      class="absolute -right-1 -bottom-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full"
      :style="{ backgroundColor: edge }"
    >
      <PlatformIcon v-if="site" :name="site" class="h-3.5 w-3.5" />
      <Globe v-else class="h-3 w-3 text-[#93a3b4]" />
    </span>
  </span>
</template>

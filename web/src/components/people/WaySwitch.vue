<script setup lang="ts">
import { Monitor, Smartphone } from 'lucide-vue-next';
import SegTabs from '@/components/page/SegTabs.vue';

/** Chạy bằng điện thoại hay bằng Trình duyệt ảo trên máy tính */
const way = defineModel<'phone' | 'pc'>({ required: true });
const WAYS = [
  { id: 'phone', label: 'Điện thoại', icon: Smartphone },
  { id: 'pc', label: 'Trình duyệt ảo', icon: Monitor },
];
</script>

<template>
  <div>
    <p class="mb-1.5 font-semibold text-white">Chạy bằng</p>
    <SegTabs
      :model-value="way"
      :tabs="WAYS"
      label="Chạy bằng"
      @update:model-value="way = $event === 'pc' ? 'pc' : 'phone'"
    />
    <p v-if="way === 'pc'" class="mt-1.5 text-[13px] text-[#93a3b4]">
      Máy tính phải đang mở và Trình duyệt ảo có hồ sơ của nick này.
    </p>
  </div>
</template>

<script setup lang="ts">
import SidePanel from '@/components/page/SidePanel.vue';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import type { BumpSetup } from '@/utils/facebookApi';

/** Bao lâu một lượt, chạy trong khung giờ nào */
const setup = defineModel<BumpSetup>({ required: true });
const emit = defineEmits<{ close: [] }>();
const store = useFacebookBumpStore();
const EVERY = [2, 3, 4, 6, 8, 12, 24, 48, 72];
const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
</script>

<template>
  <SidePanel title="Giờ chạy" sub="Riêng cho bài này" @close="emit('close')">
    <p class="mb-2 font-semibold text-white">Cách nhau khoảng</p>
    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="h in EVERY"
        :key="h"
        type="button"
        class="chip"
        :class="setup.everyHours === h ? 'is-on' : ''"
        @click="setup.everyHours = h"
      >
        {{ h < 24 ? `${h} giờ` : `${h / 24} ngày` }}
      </button>
    </div>
    <p class="mt-5 mb-2 font-semibold text-white">Nhiều nhất mỗi ngày</p>
    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="n in range(1, store.state?.limits.perPostDay || 5)"
        :key="n"
        type="button"
        class="chip"
        :class="setup.perDay === n ? 'is-on' : ''"
        @click="setup.perDay = n"
      >
        {{ n }} lượt
      </button>
    </div>
    <p class="mt-5 mb-2 font-semibold text-white">Chỉ chạy trong khoảng</p>
    <div class="flex items-center gap-2">
      <select v-model.number="setup.fromHour" class="field" aria-label="Chạy từ">
        <option v-for="h in range(0, 23)" :key="h" :value="h">{{ h }} giờ</option>
      </select>
      <span class="shrink-0 text-[#93a3b4]">tới</span>
      <select v-model.number="setup.toHour" class="field" aria-label="Chạy tới">
        <option v-for="h in range(setup.fromHour + 1, 24)" :key="h" :value="h">{{ h }} giờ</option>
      </select>
    </div>
    <p class="mt-5 text-[13px] leading-relaxed text-[#93a3b4]">
      Giờ thật lệch ngẫu nhiên một chút. Khách vừa bình luận thì lượt đó tự bỏ qua. Mỗi acc nhiều
      nhất {{ store.state?.limits.perActorDay || 15 }} lượt một ngày.
    </p>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="emit('close')">Xong</button>
    </template>
  </SidePanel>
</template>

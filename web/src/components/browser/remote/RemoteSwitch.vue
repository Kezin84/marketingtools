<script setup lang="ts">
import ProfileScreen from '@/components/browser/ProfileScreen.vue';
import RemoteSheet from '@/components/browser/remote/RemoteSheet.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import type { PcBrowserProfile } from '@/utils/pcBrowserApi';
import { statusOf, TONE_TEXT } from '@/utils/pcProfile';

/** Chuyển nhanh sang hồ sơ khác mà không phải quay về danh sách. */
defineProps<{ current: string }>();
const emit = defineEmits<{ pick: [id: string]; close: [] }>();
const store = usePcBrowserStore();
const actionOf = (p: PcBrowserProfile): string =>
  p.live?.mode === 'script' && p.live.hold !== 'code' ? 'Xem' : p.live ? 'Vào' : 'Mở';
</script>

<template>
  <RemoteSheet title="Chọn hồ sơ" @close="emit('close')">
    <ul class="space-y-2">
      <li v-for="p in store.profiles" :key="p.id">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-3 rounded-2xl p-2.5 text-left disabled:cursor-default disabled:opacity-60"
          :class="p.id === current ? 'bg-[#22384f]' : 'bg-[#1d2935]'"
          :disabled="p.status === 'queued' && p.id !== current"
          @click="emit('pick', p.id)"
        >
          <ProfileScreen :profile="p" small class="h-[66px] w-28 shrink-0" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[15px] font-semibold text-white">{{ p.name }}</span>
            <span class="block truncate text-[13px]" :class="TONE_TEXT[statusOf(p).tone]">{{
              statusOf(p).label
            }}</span>
          </span>
          <span v-if="p.id === current" class="pr-1.5 text-[13px] text-(--chat-tick)"
            >Đang xem</span
          >
          <span
            v-else-if="p.status !== 'queued'"
            class="flex h-11 items-center rounded-xl bg-[#2b3a49] px-4 font-semibold"
            >{{ actionOf(p) }}</span
          >
        </button>
      </li>
    </ul>
  </RemoteSheet>
</template>

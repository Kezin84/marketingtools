<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Search } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { CRM_PLATFORM_NAMES, platformTabOf } from '@/utils/crmTarget';
import { useKhoNicks, type KhoNick } from '@/utils/kho';
import { foldText } from '@/utils/listChips';
import type { PlatformTab } from '@/utils/platform';

/** Danh sách nick của mọi nền tảng để chọn một. */
const props = defineProps<{ picked: string; tab?: PlatformTab | '' }>();
const emit = defineEmits<{ pick: [nick: KhoNick] }>();
const nicks = useKhoNicks();
const search = ref('');
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return nicks.value.filter(
    (n) => (!props.tab || platformTabOf(n.platform) === props.tab) && foldText(n.name).includes(q)
  );
});
</script>

<template>
  <div>
    <label
      class="mb-1.5 flex h-10 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        placeholder="Tìm nick"
        aria-label="Tìm nick"
        class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
      />
    </label>
    <div class="max-h-72 overflow-y-auto">
      <button
        v-for="n in shown"
        :key="n.key"
        type="button"
        :aria-pressed="n.key === picked"
        class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-white/6"
        @click="emit('pick', n)"
      >
        <PlatformIcon :name="platformTabOf(n.platform)" class="h-5 w-5 shrink-0" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[13.5px] font-semibold text-white">{{ n.name }}</span>
          <span class="block truncate text-xs text-[#93a3b4]">{{
            CRM_PLATFORM_NAMES[n.platform]
          }}</span>
        </span>
        <Check v-if="n.key === picked" class="h-4 w-4 shrink-0 text-(--chat-tick)" />
      </button>
      <p v-if="!shown.length" class="px-3 py-5 text-center text-[13px] text-[#93a3b4]">
        Không có nick nào khớp.
      </p>
    </div>
  </div>
</template>

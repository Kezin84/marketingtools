<script setup lang="ts">
import { computed, ref } from 'vue';
import { Crosshair, LayoutGrid, Maximize2, Search, X } from 'lucide-vue-next';
import KindRow from '@/components/browser/flow/KindRow.vue';
import SampleCard from '@/components/browser/flow/SampleCard.vue';
import SampleDialog from '@/components/browser/flow/SampleDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { usePcFlowStore } from '@/stores/pcFlow';
import { kindOf, PICKABLE, searchKinds } from '@/utils/pcStepKinds';
import { sampleName } from '@/utils/pcStepSamples';
import type { PcWorkflowStepType } from '@/utils/pcWorkflowApi';

/** Cột Thêm bước: tìm, bấm để thêm, giữ rồi kéo để đặt đúng chỗ, ảnh mẫu ở dưới. */
const props = defineProps<{
  /** Đang chèn vào giữa chứ không phải cuối, ghi rõ cho biết */
  where: string;
  canBox: boolean;
}>();
const emit = defineEmits<{
  pick: [type: PcWorkflowStepType];
  hold: [type: PcWorkflowStepType, e: PointerEvent];
  point: [];
  big: [];
  close: [];
}>();
const flow = usePcFlowStore();
const search = ref('');
const usable = (type: PcWorkflowStepType): boolean =>
  props.canBox || !['loop', 'each_row', 'if', 'changed'].includes(type);
const list = computed(() =>
  (search.value.trim() ? searchKinds(search.value) : flow.favorites.map(kindOf)).filter((k) =>
    usable(k.type)
  )
);
const looking = ref<PcWorkflowStepType | ''>('');
const shown = computed(() =>
  list.value.some((k) => k.type === looking.value) ? looking.value : list.value[0]?.type || ''
);
const zoom = ref('');
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <header class="flex items-center gap-0.5 py-3 pr-2 pl-4">
      <div class="min-w-0 flex-1">
        <h3 class="font-bold text-white">Thêm bước</h3>
        <p class="truncate text-[13px] text-[#a9b8c7]">
          {{ where || 'Bấm để thêm, hoặc kéo vào chỗ cần' }}
        </p>
      </div>
      <button
        type="button"
        class="icon-btn"
        title="Mở bảng lớn"
        aria-label="Mở bảng lớn"
        @click="emit('big')"
      >
        <Maximize2 class="h-4.5 w-4.5" />
      </button>
      <button type="button" class="icon-btn" aria-label="Đóng" @click="emit('close')">
        <X class="h-4.5 w-4.5" />
      </button>
    </header>
    <div class="space-y-2.5 px-3 pb-2.5">
      <label
        class="flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          :placeholder="`Tìm trong ${PICKABLE.length} bước`"
          aria-label="Tìm bước"
          class="w-full min-w-0 bg-transparent text-[13.5px] outline-none placeholder:text-[#93a3b4]"
          @keydown.enter.prevent="list[0] && emit('pick', list[0].type)"
        />
      </label>
      <button type="button" class="pbtn w-full" @click="emit('point')">
        <Crosshair class="h-4 w-4 text-(--chat-tick)" />
        Chỉ vào trang để thêm
      </button>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <p class="px-4 pb-1.5 text-[13px] text-[#a9b8c7]">
        {{ search.trim() ? `Thấy ${list.length} bước` : 'Hay dùng' }}
      </p>
      <div class="space-y-1.5 px-2">
        <KindRow
          v-for="k in list"
          :key="k.type"
          :kind="k"
          :on="shown === k.type"
          grip
          @look="looking = k.type"
          @pick="emit('pick', k.type)"
          @hold="(e) => emit('hold', k.type, e)"
        />
        <p v-if="!list.length" class="px-2 py-3 text-[13px] text-[#a9b8c7]">
          Không có bước nào khớp, thử chữ khác hoặc xem tất cả.
        </p>
        <button type="button" class="pbtn w-full" @click="emit('big')">
          <LayoutGrid class="h-4 w-4" />
          Xem tất cả {{ PICKABLE.length }} bước
        </button>
      </div>
    </div>
    <section
      v-if="shown"
      class="mt-2 max-h-[44%] shrink-0 overflow-y-auto border-t border-black/30 bg-[#0e1621]/60 p-3"
      aria-label="Ảnh mẫu"
    >
      <div class="mb-2.5 flex items-center justify-between gap-3 px-1">
        <h4 class="min-w-0 truncate font-bold text-white">Ảnh mẫu: {{ sampleName(shown) }}</h4>
        <SwitchToggle v-model="flow.prefs.samples" label="Hiện ảnh mẫu" />
      </div>
      <SampleCard v-if="flow.prefs.samples" :kind="shown" brief @open="zoom = shown" />
    </section>
    <SampleDialog v-if="zoom" :kind="zoom" @close="zoom = ''" />
  </div>
</template>

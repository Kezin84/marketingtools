<script setup lang="ts">
import { computed } from 'vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { STEP_KINDS } from '@/utils/pcSteps';
import type { PcWorkflowStepType } from '@/utils/pcWorkflowApi';

/** Chọn việc để thêm vào kịch bản. */
const props = defineProps<{ noLoop?: boolean }>();
const emit = defineEmits<{ close: []; pick: [type: PcWorkflowStepType] }>();
const kinds = computed(() => STEP_KINDS.filter((k) => !props.noLoop || k.type !== 'loop'));
</script>

<template>
  <PageDialog title="Thêm bước" sub="Chọn việc muốn máy làm" @close="emit('close')">
    <div class="-mx-2 space-y-0.5">
      <button
        v-for="k in kinds"
        :key="k.type"
        type="button"
        class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/6"
        @click="emit('pick', k.type)"
      >
        <span
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#24384c] text-(--chat-tick)"
        >
          <component :is="k.icon" class="h-4.5 w-4.5" />
        </span>
        <span class="min-w-0">
          <span class="block font-semibold text-white">{{ k.name }}</span>
          <span class="block text-[13px] text-[#93a3b4]">{{ k.hint }}</span>
        </span>
      </button>
    </div>
  </PageDialog>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue';
import { AtSign } from 'lucide-vue-next';
import ChipPop from '@/components/page/ChipPop.vue';
import { NAMES } from '@/utils/pcFlowContext';
import { BUILT_IN } from '@/utils/pcSteps';

/** Nút Chèn: chọn một thứ kịch bản đang nhớ để đặt vào ô chữ. */
const emit = defineEmits<{ pick: [name: string] }>();
const names = inject(
  NAMES,
  computed(() => [])
);
const list = computed(() => [
  ...names.value.map((n) => ({ id: n.name, name: n.name, from: n.from })),
  ...Object.entries(BUILT_IN).map(([id, name]) => ({
    id,
    name: name!.charAt(0).toUpperCase() + name!.slice(1),
    from: 'Máy tự biết',
  })),
]);
</script>

<template>
  <ChipPop label="Chèn" :icon="AtSign" title="Chèn thứ kịch bản đang nhớ">
    <template #default="{ close }">
      <p class="mb-2 text-[13px] text-[#a9b8c7]">Kịch bản đang nhớ</p>
      <button
        v-for="n in list"
        :key="n.id"
        type="button"
        class="flex w-full cursor-pointer items-baseline gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-white/8"
        @click="
          emit('pick', n.id);
          close();
        "
      >
        <b class="min-w-0 truncate text-[#a9d9ff]">{{ n.name }}</b>
        <span class="ml-auto shrink-0 text-[12.5px] text-[#93a3b4]">{{ n.from }}</span>
      </button>
    </template>
  </ChipPop>
</template>

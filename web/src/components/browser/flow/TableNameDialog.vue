<script setup lang="ts">
import { onMounted, ref } from 'vue';
import PageDialog from '@/components/page/PageDialog.vue';

/** Hỏi một cái tên: tên bảng hoặc tên cột. */
const props = defineProps<{ title: string; old: string; note: string }>();
const emit = defineEmits<{ close: []; save: [name: string] }>();
const name = ref(props.old);
const box = ref<HTMLInputElement | null>(null);
onMounted(() => box.value?.select());
function save(): void {
  const next = name.value.replace(/[{}]/g, '').trim();
  if (!next || next === props.old) emit('close');
  else emit('save', next);
}
</script>

<template>
  <PageDialog :title="title" @close="emit('close')">
    <input
      ref="box"
      v-model="name"
      type="text"
      class="field"
      maxlength="60"
      :aria-label="title"
      @keydown.enter="save"
    />
    <p v-if="note" class="mt-2 text-[13px] text-[#a9b8c7]">{{ note }}</p>
    <template #foot>
      <button
        type="button"
        class="pbtn is-main w-full !min-h-11"
        :disabled="!name.trim()"
        @click="save"
      >
        Lưu
      </button>
    </template>
  </PageDialog>
</template>

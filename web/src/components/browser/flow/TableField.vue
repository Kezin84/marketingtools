<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus } from 'lucide-vue-next';
import NewTableDialog from '@/components/browser/flow/NewTableDialog.vue';
import { usePcFlowStore } from '@/stores/pcFlow';

/** Chọn bảng dữ liệu, hoặc tạo bảng mới ngay tại đây. */
defineProps<{ label: string; optional?: boolean; cols?: string[] }>();
const id = defineModel<string>({ required: true });
const flow = usePcFlowStore();
const adding = ref(false);
const gone = computed(() => id.value && !flow.tables.some((t) => t.id === id.value));
</script>

<template>
  <div>
    <label class="block">
      <span class="mb-1.5 block font-semibold text-white">{{ label }}</span>
      <select v-model="id" class="field">
        <option value="">{{ optional ? 'Không ghi' : 'Chọn một bảng' }}</option>
        <option v-if="gone" :value="id">Bảng đã bị xoá</option>
        <option v-for="t in flow.tables" :key="t.id" :value="t.id">
          {{ t.name }}, {{ t.count }} dòng
        </option>
      </select>
    </label>
    <button type="button" class="chip mt-2" @click="adding = true">
      <Plus class="h-3.5 w-3.5" />
      Tạo bảng mới
    </button>
    <NewTableDialog
      v-if="adding"
      :cols="cols"
      @close="adding = false"
      @made="
        (t) => {
          id = t;
          adding = false;
        }
      "
    />
  </div>
</template>

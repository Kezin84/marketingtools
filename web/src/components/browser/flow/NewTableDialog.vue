<script setup lang="ts">
import { ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcFlowStore } from '@/stores/pcFlow';
import { useToastStore } from '@/stores/toast';
import { pcFlowApi } from '@/utils/pcFlowApi';

/** Tạo một bảng dữ liệu trống: tên bảng và tên các cột. */
const props = defineProps<{ cols?: string[] }>();
const emit = defineEmits<{ close: []; made: [id: string] }>();
const flow = usePcFlowStore();
const browser = usePcBrowserStore();
const toast = useToastStore();
const name = ref('');
const cols = ref((props.cols?.length ? props.cols : ['Tên', 'Link', 'Ghi chú']).join('\n'));
const busy = ref(false);

async function make(): Promise<void> {
  const list = cols.value
    .split(/[\r\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!name.value.trim() || !list.length || busy.value) return;
  busy.value = true;
  try {
    const { table } = await pcFlowApi.createTable(browser.conn, name.value.trim(), list);
    await flow.load();
    emit('made', table.id);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog title="Bảng mới" @close="emit('close')">
    <div class="space-y-4">
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Tên bảng</span>
        <input
          v-model="name"
          type="text"
          class="field"
          maxlength="80"
          placeholder="Ví dụ: Giá đối thủ"
          @keydown.enter="make"
        />
      </label>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Các cột, mỗi dòng một cột</span>
        <textarea v-model="cols" rows="5" class="field" />
      </label>
    </div>
    <template #foot>
      <button
        type="button"
        class="pbtn is-main w-full !min-h-11"
        :disabled="busy || !name.trim() || !cols.trim()"
        @click="make"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        Tạo bảng
      </button>
    </template>
  </PageDialog>
</template>

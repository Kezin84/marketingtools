<script setup lang="ts">
import { ref } from 'vue';
import { Check, Loader2, Plus } from 'lucide-vue-next';
import { CRM_TAG_PALETTE, useCrmStore } from '@/stores/crm';
import { useToastStore } from '@/stores/toast';

/** Chọn nhãn khách hàng, thiếu thì tạo ngay tại đây. */
const picked = defineModel<string[]>({ required: true });

const crm = useCrmStore();
const toast = useToastStore();
const adding = ref(false);
const label = ref('');
const color = ref(CRM_TAG_PALETTE[0]);
const busy = ref(false);

function toggle(id: string): void {
  picked.value = picked.value.includes(id)
    ? picked.value.filter((t) => t !== id)
    : [...picked.value, id];
}
async function create(): Promise<void> {
  const name = label.value.trim();
  if (!name || busy.value) return;
  const id =
    name
      .replace(/đ/gi, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 24) || `tag_${Date.now().toString(36)}`;
  busy.value = true;
  try {
    if (!crm.tagMap[id]) await crm.saveTags([...crm.tags, { id, label: name, color: color.value }]);
    if (!picked.value.includes(id)) picked.value = [...picked.value, id];
    label.value = '';
    adding.value = false;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="flex flex-wrap gap-1.5">
    <button
      v-for="tag in crm.tags"
      :key="tag.id"
      type="button"
      class="chip max-w-full"
      :aria-pressed="picked.includes(tag.id)"
      :style="
        picked.includes(tag.id) ? { backgroundColor: `${tag.color}40`, color: '#fff' } : undefined
      "
      @click="toggle(tag.id)"
    >
      <span class="h-2 w-2 shrink-0 rounded-full" :style="{ backgroundColor: tag.color }" />
      <span class="truncate">{{ tag.label }}</span>
      <Check v-if="picked.includes(tag.id)" class="h-3.5 w-3.5 shrink-0" />
    </button>
    <button type="button" class="chip" :aria-expanded="adding" @click="adding = !adding">
      <Plus class="h-3.5 w-3.5" /> Nhãn mới
    </button>
  </div>
  <div v-if="adding" class="mt-3 space-y-2.5">
    <input
      v-model="label"
      maxlength="32"
      placeholder="Tên nhãn"
      aria-label="Tên nhãn"
      class="field"
      @keydown.enter.prevent="create"
    />
    <div class="flex items-center gap-1.5">
      <button
        v-for="c in CRM_TAG_PALETTE"
        :key="c"
        type="button"
        class="h-5 w-5 cursor-pointer rounded-full"
        :style="{ backgroundColor: c }"
        :class="color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1d2935]' : ''"
        :aria-label="`Màu ${c}`"
        :aria-pressed="color === c"
        @click="color = c"
      />
    </div>
    <button
      type="button"
      class="pbtn is-main w-full"
      :disabled="!label.trim() || busy"
      @click="create"
    >
      <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu nhãn
    </button>
  </div>
</template>

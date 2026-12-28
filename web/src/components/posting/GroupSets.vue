<script setup lang="ts">
import { ref } from 'vue';
import { Loader2, Trash2 } from 'lucide-vue-next';
import SidePanel from '@/components/page/SidePanel.vue';

/** Các bộ nhóm đã lưu, bấm một cái là chọn đủ nhóm */
const props = defineProps<{
  sets: Array<{ id: string; name: string; count: number; on: boolean }>;
  /** Đang chọn mấy nhóm */
  total: number;
  busy: boolean;
}>();
const emit = defineEmits<{
  close: [];
  toggle: [id: string];
  save: [name: string];
  remove: [id: string];
}>();
const name = ref('');
function save(): void {
  const text = name.value.trim();
  if (!text || !props.total || props.busy) return;
  emit('save', text);
  name.value = '';
}
</script>

<template>
  <SidePanel title="Bộ đã lưu" sub="Những nhóm hay đăng, bấm một cái là đủ" @close="emit('close')">
    <ul class="space-y-2">
      <li v-for="s in sets" :key="s.id" class="flex items-center gap-2 rounded-xl bg-white/5 p-3">
        <div class="min-w-0 flex-1">
          <p class="truncate font-semibold text-white">{{ s.name }}</p>
          <p class="text-[13px] text-[#93a3b4]">{{ s.count }} nhóm</p>
        </div>
        <button
          type="button"
          class="pbtn"
          :class="s.on ? '' : 'is-main'"
          @click="emit('toggle', s.id)"
        >
          {{ s.on ? 'Bỏ chọn' : 'Chọn' }}
        </button>
        <button
          type="button"
          class="icon-btn"
          title="Xoá"
          :aria-label="`Xoá bộ ${s.name}`"
          @click="emit('remove', s.id)"
        >
          <Trash2 class="h-4 w-4" />
        </button>
      </li>
    </ul>
    <p v-if="!sets.length" class="px-4 py-8 text-center text-[13px] text-[#93a3b4]">
      Chưa có bộ nào. Chọn nhóm xong thì lưu lại ở bên dưới, lần sau bấm một cái là đủ.
    </p>
    <template #foot>
      <p class="mb-2 text-sm font-semibold text-white">
        {{
          total ? `Lưu ${total} nhóm đang chọn thành bộ mới` : 'Chọn nhóm trước rồi lưu thành bộ'
        }}
      </p>
      <div class="flex gap-2">
        <input
          v-model="name"
          type="text"
          maxlength="80"
          class="field"
          placeholder="Đặt tên dễ nhớ"
          aria-label="Tên bộ"
          @keydown.enter.prevent="save"
        />
        <button
          type="button"
          class="pbtn is-main"
          :disabled="!name.trim() || !total || busy"
          @click="save"
        >
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
        </button>
      </div>
    </template>
  </SidePanel>
</template>

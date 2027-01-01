<script setup lang="ts">
import { ref } from 'vue';
import { Plus, Trash2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';

/** Tên, mô tả và phần dữ liệu dùng chung của kịch bản. */
const props = defineProps<{ name: string; description: string; vars: Record<string, string> }>();
const emit = defineEmits<{
  close: [];
  save: [info: { name: string; description: string; vars: Record<string, string> }];
}>();
const name = ref(props.name);
const description = ref(props.description);
const rows = ref(Object.entries(props.vars).map(([key, value]) => ({ key, value })));
const NAMES: Record<string, string> = {
  keywords: 'Từ khóa cần bắt',
  exclude_keywords: 'Từ khóa bỏ qua',
  group_urls: 'Link các nhóm',
  trang: 'Trang cần mở',
};
/** Tên dữ liệu chỉ dùng được chữ không dấu, số và gạch dưới */
const plain = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_');
function save(): void {
  if (!name.value.trim()) return;
  const vars: Record<string, string> = {};
  for (const r of rows.value) {
    const key = r.key in props.vars ? r.key : plain(r.key);
    if (key) vars[key] = r.value;
  }
  emit('save', { name: name.value.trim(), description: description.value.trim(), vars });
}
</script>

<template>
  <PageDialog
    title="Đổi tên, sửa dữ liệu"
    sub="Dữ liệu ghi một lần, dùng ở nhiều bước"
    @close="emit('close')"
  >
    <form id="script-info" class="space-y-4" @submit.prevent="save">
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Tên kịch bản</span>
        <input v-model="name" type="text" class="field" maxlength="120" />
      </label>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Mô tả ngắn</span>
        <input v-model="description" type="text" class="field" />
      </label>
      <section class="space-y-3">
        <div class="flex items-center justify-between">
          <h4 class="font-bold text-white">Dữ liệu dùng chung</h4>
          <button type="button" class="chip" @click="rows.push({ key: '', value: '' })">
            <Plus class="h-3.5 w-3.5" />
            Thêm
          </button>
        </div>
        <p v-if="!rows.length" class="text-[13px] text-[#93a3b4]">
          Chưa có. Thêm một cái tên rồi ghi tên đó trong hai dấu ngoặc nhọn ở bước nào cần dùng.
        </p>
        <div v-for="(r, i) in rows" :key="i" class="rounded-xl bg-[#0e1621] p-3">
          <div class="flex items-center gap-2">
            <input
              v-if="!(r.key in vars)"
              v-model="r.key"
              type="text"
              class="field !bg-[#17212b] !py-1.5"
              placeholder="Tên, ví dụ: ten_san_pham"
              aria-label="Tên dữ liệu"
            />
            <span v-else class="min-w-0 flex-1 truncate font-semibold text-white">
              {{ NAMES[r.key] || r.key }}
              <code class="ml-1 text-xs font-normal text-[#93a3b4]">{{ `\{\{${r.key}\}\}` }}</code>
            </span>
            <button
              type="button"
              class="icon-btn"
              :aria-label="`Xoá ${r.key || 'dòng này'}`"
              @click="rows.splice(i, 1)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
          <textarea
            v-model="r.value"
            rows="2"
            class="field mt-2 !bg-[#17212b]"
            :aria-label="`Nội dung của ${NAMES[r.key] || r.key || 'dữ liệu mới'}`"
          />
        </div>
      </section>
    </form>
    <template #foot>
      <button type="submit" form="script-info" class="pbtn is-main w-full" :disabled="!name.trim()">
        Xong
      </button>
    </template>
  </PageDialog>
</template>

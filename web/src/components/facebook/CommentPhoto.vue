<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { Undo2, WandSparkles, X } from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';

/** Ảnh kèm bình luận: xem trước, sửa, lấy lại ảnh gốc, bỏ. */
const photo = defineModel<File | null>({ required: true });

const url = ref('');
const editing = ref(false);
const original = ref<File | null>(null);
/** Bản vừa sửa, để phân biệt với ảnh mới chọn */
let edited: File | null = null;

watch(
  photo,
  (file) => {
    if (url.value) URL.revokeObjectURL(url.value);
    url.value = file ? URL.createObjectURL(file) : '';
    if (file !== edited) original.value = null;
    if (!file) editing.value = false;
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  if (url.value) URL.revokeObjectURL(url.value);
});

function save(file: File): void {
  const before = original.value || photo.value;
  edited = file;
  photo.value = file;
  original.value = before;
  editing.value = false;
}
</script>

<template>
  <div v-if="photo" class="mb-2 flex items-end gap-2">
    <div class="relative w-fit">
      <button
        type="button"
        class="block overflow-hidden rounded-xl ring-1 ring-slate-700"
        aria-label="Sửa ảnh"
        title="Cắt, chỉnh màu, chèn chữ, vẽ, che mờ"
        @click="editing = true"
      >
        <img :src="url" alt="Ảnh sắp gửi" class="max-h-40 min-h-16 max-w-56 min-w-24 object-cover" />
        <span
          class="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 rounded-b-xl bg-black/65 py-1 text-[11px] font-semibold text-white"
        >
          <WandSparkles class="h-3 w-3" />Sửa ảnh
        </span>
      </button>
      <button
        type="button"
        class="absolute -top-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-700 text-white ring-2 ring-slate-950 hover:bg-rose-500"
        aria-label="Bỏ ảnh"
        @click="photo = null"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    </div>
    <button
      v-if="original"
      type="button"
      class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800"
      @click="photo = original"
    >
      <Undo2 class="h-3.5 w-3.5" />Lấy lại ảnh gốc
    </button>
    <ImageEditModal
      :open="editing"
      :image-url="url"
      :file-name="photo.name"
      feed
      @close="editing = false"
      @save="save"
    />
  </div>
</template>

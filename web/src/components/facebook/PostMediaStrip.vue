<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronLeft, ChevronRight, Loader2, Undo2, WandSparkles, X } from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import { buildUploadedMediaUrl, uploadMediaFiles } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import type { DraftFile } from '@/utils/postExtras';

/** Ảnh, video của bài đang soạn: sửa ảnh, đổi thứ tự, mô tả ảnh. */
defineProps<{
  allowAlt?: boolean;
  /** Tin 24 giờ: khung sửa ảnh có tỉ lệ 9:16 */
  story?: boolean;
}>();
const files = defineModel<DraftFile[]>({ required: true });
const uploading = defineModel<boolean>('uploading', { required: true });

const authStore = useAuthStore();
const toast = useToastStore();
const editingId = ref('');
const savingId = ref('');
const altId = ref('');

const url = (filename: string) => buildUploadedMediaUrl(filename, authStore.idToken || '');
const isVideo = (f: DraftFile) => f.mimeType.startsWith('video/');
const editing = computed(() => files.value.find((f) => f.id === editingId.value));
const describing = computed(() => files.value.find((f) => f.id === altId.value));

function patch(id: string, change: (f: DraftFile) => DraftFile): void {
  files.value = files.value.map((f) => (f.id === id ? change(f) : f));
}
function move(index: number, by: number): void {
  const next = [...files.value];
  [next[index], next[index + by]] = [next[index + by], next[index]];
  files.value = next;
}
async function save(file: File): Promise<void> {
  const id = editingId.value;
  editingId.value = '';
  if (!id || uploading.value) return;
  uploading.value = true;
  savingId.value = id;
  try {
    const [done] = await uploadMediaFiles([file]);
    if (!done) throw new Error('Chưa lưu được ảnh đã sửa');
    patch(id, ({ original, alt, ...before }) => ({ ...done, alt, original: original || before }));
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploading.value = false;
    savingId.value = '';
  }
}
</script>

<template>
  <div v-if="files.length" class="pb-2">
    <ul class="flex gap-2.5 overflow-x-auto pt-1.5 pr-2">
      <li v-for="(f, i) in files" :key="f.id" class="relative w-24 shrink-0">
        <video
          v-if="isVideo(f)"
          :src="url(f.filename)"
          muted
          preload="metadata"
          class="h-24 w-24 rounded-xl bg-black object-cover"
        />
        <button
          v-else
          type="button"
          class="group relative block h-24 w-24 overflow-hidden rounded-xl"
          :disabled="uploading"
          :aria-label="`Sửa ảnh ${i + 1}`"
          title="Cắt, chỉnh màu, chèn chữ, vẽ, che mờ"
          @click="editingId = f.id"
        >
          <img :src="url(f.filename)" :alt="f.originalName" class="h-full w-full object-cover" />
          <span
            class="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/65 py-1 text-[11px] font-semibold text-white group-hover:bg-(--chat-main)"
          >
            <Loader2 v-if="savingId === f.id" class="h-3 w-3 animate-spin" />
            <WandSparkles v-else class="h-3 w-3" />
            {{ savingId === f.id ? 'Đang lưu' : 'Sửa ảnh' }}
          </span>
        </button>
        <button
          type="button"
          class="absolute -top-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#42525f] text-white ring-2 ring-[#17212b] hover:bg-[#dc2f2f]"
          :aria-label="`Bỏ tệp ${f.originalName}`"
          @click="files = files.filter((x) => x.id !== f.id)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
        <div
          class="mt-1 flex h-6 items-center justify-between text-[#93a3b4] [&>button]:cursor-pointer"
        >
          <button
            type="button"
            class="rounded p-1 hover:bg-white/8 hover:text-white disabled:invisible"
            :disabled="i === 0"
            :aria-label="`Đưa ảnh ${i + 1} lên trước`"
            @click="move(i, -1)"
          >
            <ChevronLeft class="h-4 w-4" />
          </button>
          <button
            v-if="f.original"
            type="button"
            class="rounded p-1 hover:bg-white/8 hover:text-white"
            title="Lấy lại ảnh gốc"
            :aria-label="`Lấy lại ảnh gốc ${i + 1}`"
            @click="patch(f.id, (x) => ({ ...(x.original || x), alt: x.alt }))"
          >
            <Undo2 class="h-3.5 w-3.5" />
          </button>
          <button
            v-if="allowAlt && !isVideo(f)"
            type="button"
            class="rounded px-1 py-0.5 text-[10px] font-bold hover:bg-white/8 hover:text-white"
            :class="f.alt?.trim() ? 'text-[#7ee0a0]' : ''"
            title="Mô tả ảnh cho người khiếm thị"
            :aria-label="`Mô tả ảnh ${i + 1}`"
            :aria-pressed="altId === f.id"
            @click="altId = altId === f.id ? '' : f.id"
          >
            ALT
          </button>
          <button
            type="button"
            class="rounded p-1 hover:bg-white/8 hover:text-white disabled:invisible"
            :disabled="i === files.length - 1"
            :aria-label="`Đưa ảnh ${i + 1} ra sau`"
            @click="move(i, 1)"
          >
            <ChevronRight class="h-4 w-4" />
          </button>
        </div>
      </li>
    </ul>
    <label v-if="describing" class="mt-2 block text-[13px] text-[#93a3b4]">
      Mô tả ảnh {{ files.indexOf(describing) + 1 }}, chỉ người dùng trình đọc màn hình nghe thấy
      <input
        :value="describing.alt || ''"
        type="text"
        maxlength="1000"
        placeholder="Ví dụ: đĩa cơm sườn trứng ốp la"
        class="field mt-1.5"
        @input="patch(altId, (x) => ({ ...x, alt: ($event.target as HTMLInputElement).value }))"
      />
    </label>
    <ImageEditModal
      :open="Boolean(editing)"
      :image-url="editing ? url(editing.filename) : ''"
      :file-name="editing?.originalName"
      :feed="!story"
      @close="editingId = ''"
      @save="save"
    />
  </div>
</template>

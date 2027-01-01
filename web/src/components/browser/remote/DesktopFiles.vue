<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Download, FileText, Loader2, Share } from 'lucide-vue-next';
import RemoteSheet from '@/components/browser/remote/RemoteSheet.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { timeAgo } from '@/utils/clock';
import { pcDesktopApi, type DesktopFile } from '@/utils/pcDesktopApi';

/** Lấy tệp từ thư mục Downloads và màn hình nền của máy tính về máy đang cầm. */
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const toast = useToastStore();

/** Tệp phải nằm trọn trong bộ nhớ trình duyệt trước khi lưu, to quá thì điện thoại tự tắt trang */
const MAX = 500 * 1024 * 1024;
const files = ref<DesktopFile[] | null>(null);
const find = ref('');
const failed = ref('');
const busy = ref('');
const share = ref(0);
/** Đã lấy về, chờ bấm Lưu: iPhone chỉ mở bảng lưu ngay khi chạm */
const ready = ref<{ key: string; file: File } | null>(null);
const keyOf = (f: DesktopFile): string => `${f.place}/${f.name}`;
const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
const shown = computed(() =>
  (files.value || []).filter((f) => fold(f.name).includes(fold(find.value.trim())))
);
const sizeOf = (n: number): string =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} MB`;

async function load(): Promise<void> {
  failed.value = '';
  try {
    files.value = (await pcDesktopApi.files(store.conn)).files;
  } catch (err) {
    failed.value = (err as Error).message;
  }
}
onMounted(load);

const phone = /iPhone|iPad|Android/.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
async function save(file: File): Promise<void> {
  if (phone && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
async function take(f: DesktopFile): Promise<void> {
  const key = keyOf(f);
  if (ready.value?.key === key) return save(ready.value.file);
  if (busy.value) return;
  if (f.size > MAX) {
    toast.info('Tệp trên 500 MB, hãy đưa lên Google Drive rồi tải về');
    return;
  }
  busy.value = key;
  share.value = 0;
  try {
    const file = await pcDesktopApi.download(store.conn, f, (s) => (share.value = s));
    if (phone) ready.value = { key, file };
    else await save(file);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <RemoteSheet
    title="Lấy tệp về"
    sub="Tệp mới nhất trong Downloads và màn hình nền"
    @close="emit('close')"
  >
    <input
      v-if="files && files.length > 6"
      v-model="find"
      type="search"
      class="field mb-2"
      placeholder="Tìm theo tên"
      aria-label="Tìm tệp theo tên"
    />
    <div v-if="failed" class="space-y-3 p-6 text-center">
      <p>{{ failed }}</p>
      <button type="button" class="pbtn !min-h-11" @click="load">Thử lại</button>
    </div>
    <div v-else-if="!files" class="flex justify-center p-8">
      <Loader2 class="h-6 w-6 animate-spin" />
    </div>
    <p v-else-if="!shown.length" class="p-6 text-center text-[#a9b8c7]">
      {{ files.length ? 'Không có tệp nào tên như vậy' : 'Hai thư mục này chưa có tệp nào' }}
    </p>
    <ul v-else class="space-y-1">
      <li v-for="f in shown" :key="keyOf(f)">
        <button
          type="button"
          class="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5 text-left hover:bg-white/7"
          :aria-label="`${ready?.key === keyOf(f) ? 'Lưu' : 'Lấy'} ${f.name}`"
          @click="take(f)"
        >
          <FileText class="h-5 w-5 shrink-0 text-[#a5b3c2]" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[15px] text-white">{{ f.name }}</span>
            <span class="block truncate text-[13px] text-[#a9b8c7]">
              {{ f.place === 'desktop' ? 'Màn hình nền' : 'Downloads' }}, {{ sizeOf(f.size) }},
              {{ timeAgo(f.at).toLowerCase() }}
            </span>
          </span>
          <span
            v-if="busy === keyOf(f)"
            class="flex items-center gap-1.5 text-[13px] tabular-nums"
            role="status"
          >
            <Loader2 class="h-4 w-4 animate-spin" />{{ Math.round(share * 100) }}%
          </span>
          <span v-else-if="ready?.key === keyOf(f)" class="pbtn is-main !min-h-10">
            <Share class="h-4 w-4" />
            Lưu
          </span>
          <Download v-else class="h-5 w-5 shrink-0 text-[#a5b3c2]" />
        </button>
      </li>
    </ul>
  </RemoteSheet>
</template>

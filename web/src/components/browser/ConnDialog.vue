<script setup lang="ts">
import { ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { DEFAULT_PC_BROWSER_URL } from '@/utils/pcBrowserApi';

/** Nối app với phần trình duyệt ảo trên máy tính. */
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const toast = useToastStore();
const url = ref(store.conn.url || DEFAULT_PC_BROWSER_URL);
const token = ref(store.conn.token || '');
const busy = ref(false);
const error = ref('');
async function save(): Promise<void> {
  busy.value = true;
  error.value = '';
  try {
    const ok = await store.updateConnection({
      url: url.value.trim() || DEFAULT_PC_BROWSER_URL,
      token: token.value.trim(),
    });
    if (!ok) {
      error.value = store.error || 'Chưa nối được với máy tính';
      return;
    }
    toast.success('Đã nối với máy tính');
    emit('close');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog title="Nối với máy tính" @close="emit('close')">
    <form id="pc-conn" class="space-y-4" @submit.prevent="save">
      <label class="block">
        <span class="mb-1.5 flex items-center justify-between text-[13px] text-[#93a3b4]">
          Địa chỉ máy tính
          <button
            type="button"
            class="cursor-pointer text-(--chat-tick) hover:underline"
            @click="url = DEFAULT_PC_BROWSER_URL"
          >
            Đang ngồi ở máy tính
          </button>
        </span>
        <input v-model="url" type="text" spellcheck="false" autocomplete="off" class="field" />
        <span class="mt-1.5 block text-xs text-[#93a3b4]">
          Mở app trên điện thoại thì dùng địa chỉ Tailscale, dạng https://tên-máy.ts.net:8443
        </span>
      </label>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Mã kết nối</span>
        <input v-model="token" type="text" spellcheck="false" autocomplete="off" class="field" />
        <span class="mt-1.5 block text-xs text-[#93a3b4]">
          Xem mã bằng tệp xem-ma-ket-noi.bat trên máy tính
        </span>
      </label>
      <p v-if="error" class="text-[13px] text-[#ffb4a8]">{{ error }}</p>
    </form>
    <template #foot>
      <button type="submit" form="pc-conn" class="pbtn is-main w-full" :disabled="busy">
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        Kiểm tra và lưu
      </button>
    </template>
  </PageDialog>
</template>

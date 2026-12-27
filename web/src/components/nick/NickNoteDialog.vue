<script setup lang="ts">
import { ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import ProxyFields from '@/components/common/ProxyFields.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import type { FacebookPersonalProxyInput } from '@/utils/facebookApi';
import { proxyFormFrom, proxyInput, proxyProblem, proxyUntouched } from '@/utils/proxyForm';

/** Sửa proxy và ghi chú của một nick. Không đụng tới proxy thì không gửi, vì đổi proxy là nick phải nối lại. */
const props = defineProps<{
  name: string;
  note: string;
  proxySummary: string;
  /** Nick Facebook có thêm hai phần này */
  saved?: { id: string; username: string };
  userAgent?: string;
  save: (patch: {
    note: string;
    userAgent?: string;
    proxy?: FacebookPersonalProxyInput | null;
  }) => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();

const note = ref(props.note);
const agent = ref(props.userAgent || '');
const here = navigator.userAgent;
const proxy = ref(proxyFormFrom(props.proxySummary));
const saving = ref(false);
const error = ref('');

async function submit(): Promise<void> {
  if (saving.value || proxyProblem(proxy.value)) return;
  saving.value = true;
  error.value = '';
  try {
    await props.save({
      note: note.value,
      ...(props.userAgent === undefined ? {} : { userAgent: agent.value }),
      ...(proxyUntouched(proxy.value) ? {} : { proxy: proxyInput(proxy.value) }),
    });
    emit('close');
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <PageDialog title="Proxy và ghi chú" :sub="name" wide @close="emit('close')">
    <form class="space-y-4" autocomplete="off" @submit.prevent="submit">
      <ProxyFields v-model="proxy" :disabled="saving" :saved="saved" />
      <label class="block text-[13px] text-[#93a3b4]">
        Ghi chú
        <input
          v-model="note"
          type="text"
          maxlength="120"
          placeholder="Ví dụ: nick bán hàng"
          class="field mt-1.5"
        />
      </label>
      <div v-if="userAgent !== undefined">
        <div class="flex items-center justify-between gap-2 text-[13px] text-[#93a3b4]">
          <label for="nick-agent">Trình duyệt giả làm (User-Agent)</label>
          <button
            type="button"
            class="cursor-pointer font-semibold text-(--chat-tick) hover:underline"
            @click="agent = here"
          >
            Lấy của máy này
          </button>
        </div>
        <input
          id="nick-agent"
          v-model="agent"
          type="text"
          maxlength="400"
          placeholder="Để trống thì dùng Chrome trên máy tính"
          class="field mt-1.5"
        />
      </div>
      <p v-if="error" role="alert" class="text-[#ffb4a8]">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="emit('close')">Huỷ</button>
        <button
          type="submit"
          class="pbtn is-main"
          :disabled="saving || Boolean(proxyProblem(proxy))"
        >
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu
        </button>
      </div>
    </form>
  </PageDialog>
</template>

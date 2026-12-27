<script setup lang="ts">
import { ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { useToastStore } from '@/stores/toast';
import { dispatchWorkerCommand } from '@/utils/commands';

defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const toast = useToastStore();
const busy = ref(false);
const nick = ref('');
const phone = ref('+84');
const apiId = ref('');
const apiHash = ref('');
const color = ref('#0ea5e9');
const deviceModel = ref('Desktop Windows 11');

const presetColors = [
  '#3b82f6',
  '#10b981',
  '#f97316',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#eab308',
  '#ef4444',
];

async function submit() {
  if (!nick.value.trim() || !phone.value.trim() || !apiId.value || !apiHash.value.trim()) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand('add_account', {
      nick: nick.value.trim(),
      phone: phone.value.trim(),
      apiId: Number(apiId.value),
      apiHash: apiHash.value.trim(),
      color: color.value,
      deviceModel: deviceModel.value.trim() || 'Desktop Windows 11',
    });
    toast.success(`Đã thêm ${nick.value.trim()}, bấm Đăng nhập để nhận mã`);
    nick.value = '';
    phone.value = '+84';
    apiId.value = '';
    apiHash.value = '';
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog v-if="open" title="Thêm nick Telegram" @close="emit('close')">
    <form class="space-y-3.5" autocomplete="off" @submit.prevent="submit">
      <label class="block text-[13px] text-[#93a3b4]">
        Tên gợi nhớ
        <input v-model="nick" required placeholder="Ví dụ: Bếp Nhà Làm" class="field mt-1.5" />
      </label>
      <label class="block text-[13px] text-[#93a3b4]">
        Số điện thoại, có mã nước
        <input
          v-model="phone"
          type="tel"
          required
          placeholder="+849xxxxxxxx"
          class="field mt-1.5"
        />
      </label>
      <div class="grid grid-cols-2 gap-2.5">
        <label class="block text-[13px] text-[#93a3b4]">
          api_id
          <input v-model="apiId" type="number" required class="field mt-1.5" />
        </label>
        <label class="block text-[13px] text-[#93a3b4]">
          Tên thiết bị
          <input v-model="deviceModel" class="field mt-1.5" />
        </label>
      </div>
      <label class="block text-[13px] text-[#93a3b4]">
        api_hash
        <input
          v-model="apiHash"
          required
          spellcheck="false"
          autocapitalize="off"
          class="field mt-1.5"
        />
      </label>
      <p class="text-[13px] text-[#93a3b4]">
        Lấy api_id và api_hash ở
        <a
          href="https://my.telegram.org/apps"
          target="_blank"
          rel="noopener noreferrer"
          class="text-(--chat-tick) underline"
          >my.telegram.org</a
        >. Hai mã này được khoá lại và chỉ nằm trên điện thoại chạy worker.
      </p>
      <div>
        <p class="text-[13px] text-[#93a3b4]">Màu của nick</p>
        <div class="mt-2 flex flex-wrap gap-2.5">
          <button
            v-for="c in presetColors"
            :key="c"
            type="button"
            :aria-label="`Màu ${c}`"
            :aria-pressed="color === c"
            class="h-7 w-7 cursor-pointer rounded-full transition"
            :style="{ backgroundColor: c }"
            :class="color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#17212b]' : ''"
            @click="color = c"
          />
        </div>
      </div>
      <button type="submit" class="pbtn is-main w-full" :disabled="busy">
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Thêm nick
      </button>
    </form>
  </PageDialog>
</template>

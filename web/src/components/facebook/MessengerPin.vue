<script setup lang="ts">
import { ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import type { MessengerPinResult } from '@/utils/messengerApi';

/** Nhập mã PIN Messenger để đọc tin mã hoá cũ của một nick. */
const props = defineProps<{ id: string }>();
const messenger = useMessengerStore();
const toast = useToastStore();
const pin = ref('');
const error = ref('');

function explain(res: MessengerPinResult): string {
  switch (res.outcome) {
    case 'wrong':
      return `Sai mã PIN, còn ${res.attemptsLeft} lần thử. Hết lượt là Facebook khoá, nên nếu không chắc thì dừng lại.`;
    case 'not-ready':
      return 'Phần tin mã hoá chưa kết nối xong nên chưa thử mã. Chờ khoảng một phút rồi bấm lại.';
    default:
      return 'Facebook chưa mở được tin mã hoá cũ. Tin mới vẫn nhận bình thường.';
  }
}

async function submit(): Promise<void> {
  if (!/^\d{6}$/.test(pin.value) || messenger.busy[props.id]) return;
  const code = pin.value;
  pin.value = '';
  error.value = '';
  try {
    const res = await messenger.submitPin(props.id, code);
    if (res.outcome === 'ok') {
      messenger.pinFor = '';
      toast.success('Mã PIN đúng, đang tải tin mã hoá cũ');
    } else if (res.outcome === 'no-backup') {
      messenger.pinFor = '';
      toast.success('Nick này không có tin mã hoá cũ, không cần mã PIN');
    } else {
      error.value = explain(res);
    }
  } catch (err) {
    error.value = (err as Error).message;
  }
}
</script>

<template>
  <form class="mt-2.5" @submit.prevent="submit">
    <label :for="`pin-${id}`" class="text-[13px] text-[#93a3b4]">Mã PIN Messenger, 6 số</label>
    <div class="mt-1.5 flex flex-wrap gap-2">
      <input
        :id="`pin-${id}`"
        v-model="pin"
        type="password"
        inputmode="numeric"
        maxlength="6"
        autocomplete="off"
        class="field !w-36 tracking-[0.3em]"
      />
      <button
        type="submit"
        class="pbtn is-main"
        :disabled="!/^\d{6}$/.test(pin) || messenger.busy[id]"
      >
        <Loader2 v-if="messenger.busy[id]" class="h-4 w-4 animate-spin" /> Mở tin cũ
      </button>
      <button type="button" class="pbtn" @click="messenger.pinFor = ''">Để sau</button>
    </div>
    <p v-if="error" role="alert" class="mt-2 text-[13px] text-[#ffb4a8]">{{ error }}</p>
    <p class="mt-2 text-[13px] text-[#93a3b4]">
      Không nhập cũng nhận và gửi tin mới bình thường. Mã chỉ dùng một lần để mở khoá, SUPER SONAI
      không lưu lại.
    </p>
  </form>
</template>

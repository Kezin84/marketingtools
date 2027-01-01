<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, Plug } from 'lucide-vue-next';
import OtherDevices from '@/components/browser/OtherDevices.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import DirectRouteCard from '@/components/settings/DirectRouteCard.vue';
import { getWorkerBaseUrl, setWorkerBaseUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';

/** Web này nối tới điện thoại chạy app bằng địa chỉ nào, có thông không. */
const accounts = useAccountsStore();
const toast = useToastStore();
const clean = (url: string): string => url.trim().replace(/\/+$/, '');

const saved = ref(getWorkerBaseUrl());
const url = ref(saved.value);
const changed = computed(() => clean(url.value) !== clean(saved.value));
function save(): void {
  if (!changed.value) return;
  setWorkerBaseUrl(url.value);
  saved.value = getWorkerBaseUrl();
  url.value = saved.value;
  toast.success('Đã lưu địa chỉ');
}

const checking = ref(false);
const result = ref<{ tone: 'good' | 'wait' | 'bad'; text: string } | null>(null);
async function check(): Promise<void> {
  checking.value = true;
  result.value = null;
  try {
    const res = await fetch(`${clean(url.value)}/api/health`);
    const data = await res.json();
    result.value =
      res.ok && data.ok
        ? { tone: 'good', text: `Nối được, ${data.accountsConnected ?? 0} nick Telegram đang chạy` }
        : { tone: 'wait', text: `Địa chỉ này trả lời lạ (mã ${res.status})` };
  } catch (err) {
    result.value = { tone: 'bad', text: `Không nối được (${(err as Error).message})` };
  } finally {
    checking.value = false;
  }
}
const state = computed<{ text: string; tone: 'good' | 'wait' | 'bad' }>(() => {
  if (result.value) return result.value;
  if (accounts.firestoreQuotaExceeded)
    return { text: 'Firebase hết lượt miễn phí hôm nay', tone: 'bad' };
  return accounts.isWorkerOnline
    ? {
        text: `Đang chạy, ${accounts.onlineAccounts.length}/${accounts.accounts.length} nick Telegram`,
        tone: 'good',
      }
    : { text: 'Điện thoại chưa chạy app', tone: 'wait' };
});
</script>

<template>
  <section class="pcard">
    <InfoRow title="Điện thoại chạy app" :sub="state.text" :tone="state.tone">
      <button type="button" class="pbtn" :disabled="checking" @click="check">
        <Loader2 v-if="checking" class="h-4 w-4 animate-spin" />
        <Plug v-else class="h-4 w-4" /> Kiểm tra
      </button>
    </InfoRow>
    <InfoRow title="Địa chỉ" sub="Web này gửi tin và tải ảnh qua địa chỉ này. Mỗi máy lưu riêng">
      <template #more>
        <form class="mt-2.5 flex gap-2" @submit.prevent="save">
          <input
            v-model="url"
            type="url"
            spellcheck="false"
            autocapitalize="off"
            aria-label="Địa chỉ điện thoại chạy app"
            class="field flex-1"
          />
          <button type="submit" class="pbtn is-main" :disabled="!changed">Lưu</button>
        </form>
      </template>
    </InfoRow>
  </section>
  <DirectRouteCard />
  <section class="pcard">
    <h3 class="mb-3 text-[15px] font-bold text-white">Máy tính chạy Trình duyệt ảo</h3>
    <OtherDevices />
  </section>
</template>

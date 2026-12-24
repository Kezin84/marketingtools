<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Loader2, QrCode } from 'lucide-vue-next';
import { useZaloStore } from '@/stores/zalo';
import { WorkerUnreachableError } from '@/utils/facebookApi';
import { zaloApi, type ZaloAccount, type ZaloQr } from '@/utils/zaloApi';

/** Lấy mã QR từ Zalo, hiện ra và chờ người dùng quét bằng app Zalo. */
const props = defineProps<{ note: string; target: ZaloAccount | null }>();
const emit = defineEmits<{ done: [account: ZaloAccount] }>();

const POLL_MS = 2_000;

const zalo = useZaloStore();
const qr = ref<ZaloQr | null>(null);
const image = ref('');
const loading = ref(false);
const error = ref('');
let timer = 0;
/** Tăng mỗi lần lấy mã mới hoặc rời trang, để câu trả lời của mã cũ bị bỏ qua */
let turn = 0;

const active = computed(() => qr.value?.status === 'waiting' || qr.value?.status === 'scanned');
const problem = computed(() => {
  if (error.value) return error.value;
  if (qr.value?.status === 'expired') return 'Mã đã hết hạn.';
  if (qr.value?.status === 'declined') return 'Bạn đã từ chối đăng nhập trên điện thoại.';
  return qr.value?.status === 'failed' ? qr.value.error : '';
});

function drop(): void {
  turn++;
  window.clearTimeout(timer);
  if (qr.value && active.value) void zaloApi.qrCancel(qr.value.job).catch(() => undefined);
  qr.value = null;
  image.value = '';
}

async function start(): Promise<void> {
  if (loading.value) return;
  drop();
  const mine = turn;
  loading.value = true;
  error.value = '';
  try {
    const res = await zaloApi.qrStart(props.note, props.target?.id);
    if (mine !== turn) return void zaloApi.qrCancel(res.job).catch(() => undefined);
    qr.value = res;
    image.value = `data:image/png;base64,${res.image}`;
    timer = window.setTimeout(() => void poll(mine), POLL_MS);
  } catch (err) {
    if (mine === turn) error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

async function poll(mine: number): Promise<void> {
  if (!qr.value) return;
  try {
    const res = await zaloApi.qrStatus(qr.value.job);
    if (mine !== turn) return;
    qr.value = res;
    if (res.status === 'done' && res.account) {
      zalo.put(res.account);
      drop();
      return emit('done', res.account);
    }
    if (!active.value) return;
  } catch (err) {
    if (mine !== turn) return;
    // Mạng chập chờn thì hỏi lại; mã không còn trên worker thì dừng
    if (!(err instanceof WorkerUnreachableError)) {
      error.value = (err as Error).message;
      qr.value = null;
      return;
    }
  }
  timer = window.setTimeout(() => void poll(mine), POLL_MS);
}

onBeforeUnmount(drop);
</script>

<template>
  <div class="mt-4 flex flex-col items-center gap-3 text-center">
    <template v-if="active && qr">
      <div class="relative rounded-2xl bg-white p-3">
        <img
          :src="image"
          alt="Mã QR đăng nhập Zalo"
          class="h-56 w-56 object-contain"
          :class="qr.status === 'scanned' ? 'opacity-15' : ''"
        />
      </div>
      <p v-if="qr.status === 'scanned'" role="status" class="font-semibold text-emerald-300">
        {{ qr.scannedBy || 'Đã quét' }}: bấm Đăng nhập trên điện thoại để hoàn tất
      </p>
      <p v-else role="status" class="text-slate-300">
        Mở app Zalo và quét mã này. Còn {{ qr.secondsLeft }} giây.
      </p>
      <button type="button" class="text-slate-400 underline hover:text-white" @click="drop">
        Hủy
      </button>
    </template>
    <template v-else>
      <p
        v-if="problem"
        role="alert"
        class="w-full rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200"
      >
        {{ problem }}
      </p>
      <button
        type="button"
        :disabled="loading"
        class="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50 sm:w-auto"
        @click="start"
      >
        <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
        <QrCode v-else class="h-4 w-4" />
        {{ loading ? 'Đang lấy mã...' : problem ? 'Lấy mã mới' : 'Hiện mã QR' }}
      </button>
    </template>
  </div>
</template>

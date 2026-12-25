<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Copy, Loader2, QrCode, Smartphone } from 'lucide-vue-next';
import { encode } from 'uqr';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerUnreachableError,
  type FacebookPersonalAccount,
  type FacebookPersonalProxyInput,
  type FacebookQr,
} from '@/utils/facebookApi';

/** Lấy mã QR của trang đăng nhập Facebook, hiện ra và chờ người dùng quét rồi đồng ý trên điện thoại. */
const props = defineProps<{
  accountId?: string;
  note?: string;
  proxy?: FacebookPersonalProxyInput;
  /** Khác rỗng = chưa lấy mã được, nói lý do */
  blocked?: string;
}>();
const emit = defineEmits<{ done: [account: FacebookPersonalAccount] }>();
/** Đang có mã trên màn hình: nơi gọi khóa các ô đi kèm, vì worker đã nhận chúng lúc lấy mã */
const busy = defineModel<boolean>('busy', { default: false });

const POLL_MS = 2_000;

const personal = useFacebookPersonalStore();
const toast = useToastStore();
const qr = ref<FacebookQr | null>(null);
const loading = ref(false);
const error = ref('');
let timer = 0;
/** Tăng mỗi lần lấy mã mới hoặc rời trang, để câu trả lời của mã cũ bị bỏ qua */
let turn = 0;

const active = computed(() => qr.value?.status === 'waiting' || qr.value?.status === 'finishing');
const problem = computed(() => {
  if (error.value) return error.value;
  if (qr.value?.status === 'expired') return 'Đã 10 phút mà chưa ai quét nên mã đã tắt.';
  if (qr.value?.status === 'declined') return 'Bạn đã từ chối đăng nhập trên điện thoại.';
  return qr.value?.status === 'failed' ? qr.value.error : '';
});
const code = computed(() => {
  const c = qr.value?.code || '';
  return c.length === 10 ? `${c.slice(0, 3)}-${c.slice(3, 6)}-${c.slice(6)}` : c;
});
/** Hình mã QR: mỗi ô đen là một hình vuông 1x1 */
const picture = computed(() => {
  if (!qr.value?.url) return null;
  const { data, size } = encode(qr.value.url, { ecc: 'L', border: 2 });
  let path = '';
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    })
  );
  return { path, size };
});

watch([active, loading], () => (busy.value = active.value || loading.value));

function drop(): void {
  turn++;
  window.clearTimeout(timer);
  if (qr.value?.status === 'waiting') {
    void facebookApi.personalQrCancel(qr.value.job).catch(() => undefined);
  }
  qr.value = null;
}

async function start(): Promise<void> {
  if (loading.value || props.blocked) return;
  drop();
  const mine = turn;
  loading.value = true;
  error.value = '';
  try {
    const res = await facebookApi.personalQrStart({
      accountId: props.accountId,
      note: props.note?.trim() || undefined,
      proxy: props.proxy,
    });
    if (mine !== turn) return void facebookApi.personalQrCancel(res.job).catch(() => undefined);
    qr.value = res;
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
    const res = await facebookApi.personalQrStatus(qr.value.job);
    if (mine !== turn) return;
    qr.value = res;
    if (res.status === 'done' && res.account) {
      const { account } = res;
      drop();
      await personal.refreshAfterLogin();
      return emit('done', account);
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

async function copyCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(qr.value?.code || '');
    toast.success('Đã sao chép mã');
  } catch {
    toast.error('Không sao chép được');
  }
}

onBeforeUnmount(() => {
  drop();
  busy.value = false;
});
</script>

<template>
  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
    <div v-if="qr?.status === 'finishing'" role="status" class="flex flex-col items-center gap-3 py-8">
      <Loader2 class="h-8 w-8 animate-spin text-emerald-400" />
      <p class="text-center font-semibold text-emerald-300">
        Điện thoại đã đồng ý, đang vào nick...
      </p>
    </div>

    <div
      v-else-if="active && qr && picture"
      class="flex flex-col items-center gap-5 sm:flex-row sm:items-start sm:justify-center"
    >
      <svg
        role="img"
        aria-label="Mã QR đăng nhập Facebook"
        :viewBox="`0 0 ${picture.size} ${picture.size}`"
        class="h-60 w-60 shrink-0 rounded-2xl bg-white p-1"
        shape-rendering="crispEdges"
      >
        <path :d="picture.path" fill="#000" />
      </svg>
      <div class="w-full max-w-xs space-y-3 text-slate-300">
        <p>
          <b class="text-white">1.</b> Cầm điện thoại đang vào sẵn nick này, mở <b>Camera</b> và quét
          mã.
        </p>
        <div>
          <p><b class="text-white">2.</b> Điện thoại hỏi mã thì nhập:</p>
          <button
            type="button"
            title="Sao chép mã"
            class="mt-1.5 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-lg font-bold tracking-wider whitespace-nowrap text-white transition hover:border-blue-500"
            @click="copyCode"
          >
            {{ code }}
            <Copy class="h-4 w-4 text-slate-400" />
          </button>
        </div>
        <p><b class="text-white">3.</b> Bấm đồng ý đăng nhập, rồi chờ vài giây.</p>
        <a
          :href="qr.url"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-blue-300 underline hover:text-blue-200 lg:hidden"
        >
          <Smartphone class="h-4 w-4 shrink-0" />
          Nick ở ngay điện thoại này? Mở app Facebook
        </a>
        <p class="flex items-center gap-2 text-xs text-slate-400" role="status">
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
          Đang chờ quét. Mã tự đổi khi hết hạn.
          <button
            type="button"
            class="cursor-pointer underline hover:text-white"
            @click="drop"
          >
            Hủy
          </button>
        </p>
      </div>
    </div>

    <div v-else class="flex flex-col items-center gap-3 text-center">
      <p
        v-if="problem"
        role="alert"
        class="w-full rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200"
      >
        {{ problem }}
      </p>
      <p v-else class="text-slate-400">
        Quét mã bằng điện thoại đang vào sẵn nick Facebook, không cần mật khẩu hay Cookie.
      </p>
      <button
        type="button"
        :disabled="loading || Boolean(blocked)"
        class="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-50 sm:w-auto"
        @click="start"
      >
        <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
        <QrCode v-else class="h-4 w-4" />
        {{ loading ? 'Đang lấy mã...' : problem ? 'Lấy mã mới' : 'Hiện mã QR' }}
      </button>
      <p v-if="blocked" class="text-xs text-amber-300">{{ blocked }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Copy, KeyRound, Loader2, QrCode } from 'lucide-vue-next';
import HowTo from '@/components/nick/HowTo.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import ProxyFields from '@/components/common/ProxyFields.vue';
import QrPicture from '@/components/common/QrPicture.vue';
import { useSocialStore } from '@/stores/social';
import { useToastStore } from '@/stores/toast';
import { WorkerUnreachableError } from '@/utils/facebookApi';
import {
  createSocialApi,
  SOCIALS,
  type SocialAccount,
  type SocialId,
  type SocialLink,
} from '@/utils/socialApi';
import { proxyFormFrom, proxyInput, proxyProblem } from '@/utils/proxyForm';

/** Liên kết nick như một thiết bị mới: quét mã QR, hoặc gõ mã 8 ký tự trên điện thoại. */
const props = defineProps<{ platform: SocialId; target: SocialAccount | null }>();
const emit = defineEmits<{ done: [account: SocialAccount] }>();

const POLL_MS = 1_500;

const { name: service } = SOCIALS[props.platform];
const api = createSocialApi(props.platform);
const store = useSocialStore(props.platform);
const toast = useToastStore();

const MODES = [
  { id: 'qr', label: 'Quét mã QR' },
  { id: 'code', label: 'Dùng số điện thoại' },
];
// Đang mở web ngay trên điện thoại thì không tự quét được màn hình của mình
const mode = ref<'qr' | 'code'>(window.matchMedia('(pointer: coarse)').matches ? 'code' : 'qr');
const phone = ref(props.target?.username || '');
const note = ref('');
const proxy = ref(proxyFormFrom());
const proxyError = computed(() => (props.target ? '' : proxyProblem(proxy.value)));
const link = ref<SocialLink | null>(null);
const loading = ref(false);
const error = ref('');
let timer = 0;
/** Tăng mỗi lần lấy mã mới hoặc rời trang, để câu trả lời của mã cũ bị bỏ qua */
let turn = 0;

const waiting = computed(() => link.value?.status === 'waiting');
const locked = computed(() => loading.value || waiting.value);

function drop(): void {
  turn++;
  window.clearTimeout(timer);
  if (link.value && waiting.value) void api.cancelLink(link.value.key).catch(() => undefined);
  link.value = null;
}

function pick(next: 'qr' | 'code'): void {
  if (mode.value === next || loading.value) return;
  drop();
  error.value = '';
  mode.value = next;
}

async function start(): Promise<void> {
  if (loading.value || proxyError.value || (mode.value === 'code' && !phone.value.trim())) return;
  drop();
  const mine = turn;
  loading.value = true;
  error.value = '';
  try {
    const res = await api.link({
      id: props.target?.id || '',
      phone: mode.value === 'code' ? phone.value.trim() : '',
      ...(props.target ? {} : { note: note.value, proxy: proxyInput(proxy.value) }),
    });
    if (mine !== turn) return void api.cancelLink(res.key).catch(() => undefined);
    take(res, mine);
  } catch (err) {
    if (mine === turn) error.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function take(res: SocialLink, mine: number): void {
  link.value = res;
  if (res.status === 'waiting') {
    timer = window.setTimeout(() => void poll(res.key, mine), POLL_MS);
  } else if (res.status === 'done' && res.account) {
    link.value = null;
    note.value = '';
    proxy.value = proxyFormFrom();
    phone.value = '';
    store.linked(res.account);
    emit('done', res.account);
  } else {
    error.value = res.error || 'Chưa đăng nhập được, hãy lấy mã mới';
    link.value = null;
  }
}

async function poll(key: string, mine: number): Promise<void> {
  try {
    const res = await api.linkStatus(key);
    if (mine === turn) take(res, mine);
  } catch (err) {
    if (mine !== turn) return;
    // Mạng chập chờn thì hỏi lại; mã không còn trên worker thì dừng
    if (err instanceof WorkerUnreachableError) {
      timer = window.setTimeout(() => void poll(key, mine), POLL_MS);
      return;
    }
    error.value = (err as Error).message;
    link.value = null;
  }
}

async function copyCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText((link.value?.data || '').replace('-', ''));
    toast.success('Đã sao chép mã');
  } catch {
    toast.error('Không sao chép được');
  }
}

onBeforeUnmount(drop);
</script>

<template>
  <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-[1fr_300px]">
    <form class="pcard space-y-4 self-start" @submit.prevent="start">
      <SegTabs
        :model-value="mode"
        :tabs="MODES"
        label="Cách đăng nhập"
        @update:model-value="pick($event as 'qr' | 'code')"
      />

      <div v-if="waiting && link" class="flex flex-col items-center gap-4 py-3 text-center">
        <template v-if="link.data">
          <QrPicture
            v-if="link.kind === 'qr'"
            :value="link.data"
            :label="`Mã QR đăng nhập ${service}`"
            class="h-64 w-64 max-w-full"
          />
          <template v-else>
            <p class="text-slate-300">Gõ mã này vào {{ service }} trên điện thoại:</p>
            <button
              type="button"
              title="Sao chép mã"
              class="inline-flex cursor-pointer items-center gap-3 rounded-xl bg-[#0e1621] px-4 py-3 font-mono text-2xl font-bold tracking-widest whitespace-nowrap text-white transition hover:bg-white/8"
              @click="copyCode"
            >
              {{ link.data }}
              <Copy class="h-5 w-5 text-[#93a3b4]" />
            </button>
          </template>
        </template>
        <p
          class="flex flex-wrap items-center justify-center gap-2 text-[13px] text-[#93a3b4]"
          role="status"
        >
          <Loader2 class="h-4 w-4 animate-spin" />
          {{
            link.kind === 'qr' ? 'Đang chờ quét. Mã tự đổi khi hết hạn.' : 'Đang chờ điện thoại.'
          }}
          <button type="button" class="cursor-pointer underline hover:text-white" @click="drop">
            Huỷ
          </button>
        </p>
      </div>

      <template v-else>
        <label v-if="mode === 'code'" class="block text-[13px] text-[#93a3b4]">
          Số điện thoại {{ service }}
          <input
            v-model="phone"
            type="tel"
            autocomplete="off"
            :disabled="locked"
            placeholder="0912 345 678"
            class="field mt-1.5"
          />
        </label>
        <template v-if="!target">
          <label class="block text-[13px] text-[#93a3b4]">
            Ghi chú, bỏ trống cũng được
            <input
              v-model="note"
              type="text"
              maxlength="120"
              :disabled="locked"
              placeholder="Ví dụ: số bán hàng"
              class="field mt-1.5"
            />
          </label>
          <ProxyFields v-model="proxy" :disabled="locked" />
        </template>
        <p v-if="error" role="alert" class="rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]">
          {{ error }}
        </p>
        <button
          type="submit"
          class="pbtn is-main w-full"
          :disabled="loading || Boolean(proxyError) || (mode === 'code' && !phone.trim())"
        >
          <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
          <component :is="mode === 'qr' ? QrCode : KeyRound" v-else class="h-4 w-4" />
          {{ loading ? 'Đang lấy mã' : mode === 'qr' ? 'Hiện mã QR' : 'Lấy mã' }}
        </button>
      </template>
    </form>

    <HowTo title="Làm trên điện thoại">
      <li>Mở {{ service }}.</li>
      <li>
        Vào <b class="text-white">Thiết bị đã liên kết</b> (Android: dấu ba chấm ở góc trên, iPhone:
        Cài đặt).
      </li>
      <li>
        Bấm <b class="text-white">Liên kết thiết bị</b
        ><template v-if="mode === 'qr'"> rồi quét mã.</template
        ><template v-else
          >, chọn <b class="text-white">Liên kết bằng số điện thoại</b> rồi gõ mã.</template
        >
      </li>
      <template #note>
        <p>
          Sau đó tắt {{ service }} trên điện thoại vẫn chạy. Nhưng 2 tuần không mở app lần nào thì
          nick tự thoát.
        </p>
        <p class="text-[#ffd685]">
          {{ service }} không hỗ trợ chính thức cách này và có thể khoá số, nhất là khi nhắn nhiều
          người lạ. Nên dùng số phụ.
        </p>
      </template>
    </HowTo>
  </div>
</template>

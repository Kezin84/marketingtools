<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Copy, KeyRound, Loader2, QrCode } from 'lucide-vue-next';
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

/** Liên kết nick như một thiết bị mới: quét mã QR, hoặc gõ mã 8 ký tự trên điện thoại. */
const props = defineProps<{ platform: SocialId; target: SocialAccount | null }>();
const emit = defineEmits<{ done: [account: SocialAccount]; cancel: [] }>();

const POLL_MS = 1_500;

const { name: service } = SOCIALS[props.platform];
const api = createSocialApi(props.platform);
const store = useSocialStore(props.platform);
const toast = useToastStore();

const MODES = [
  { id: 'qr', label: 'Quét mã QR', icon: QrCode },
  { id: 'code', label: 'Dùng số điện thoại', icon: KeyRound },
] as const;
// Đang mở web ngay trên điện thoại thì không tự quét được màn hình của mình
const mode = ref<'qr' | 'code'>(window.matchMedia('(pointer: coarse)').matches ? 'code' : 'qr');
const phone = ref(props.target?.username || '');
const note = ref('');
const proxy = ref('');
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
  if (loading.value || (mode.value === 'code' && !phone.value.trim())) return;
  drop();
  const mine = turn;
  loading.value = true;
  error.value = '';
  try {
    const res = await api.link({
      id: props.target?.id || '',
      phone: mode.value === 'code' ? phone.value.trim() : '',
      ...(props.target ? {} : { note: note.value, proxy: proxy.value.trim() || null }),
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
    proxy.value = '';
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

const inputCls =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 disabled:opacity-60 lg:text-sm';
</script>

<template>
  <section
    class="grid grid-cols-1 gap-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:grid-cols-[1fr_320px] lg:p-5"
  >
    <form @submit.prevent="start">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="font-bold text-white">
          {{ target ? `Đăng nhập lại ${target.name}` : 'Thêm nick' }}
        </h2>
        <div class="flex gap-1 rounded-xl bg-slate-950/70 p-1">
          <button
            v-for="m in MODES"
            :key="m.id"
            type="button"
            :aria-pressed="mode === m.id"
            :disabled="loading"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:cursor-default"
            :class="mode === m.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
            @click="pick(m.id)"
          >
            <component :is="m.icon" class="h-3.5 w-3.5" />
            {{ m.label }}
          </button>
        </div>
      </div>

      <div
        v-if="waiting && link"
        class="mt-4 flex flex-col items-center gap-4 rounded-xl bg-slate-950/70 p-5 text-center"
      >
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
              class="inline-flex cursor-pointer items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 font-mono text-2xl font-bold tracking-widest whitespace-nowrap text-white transition hover:border-blue-500"
              @click="copyCode"
            >
              {{ link.data }}
              <Copy class="h-5 w-5 text-slate-400" />
            </button>
          </template>
        </template>
        <p
          class="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-400"
          role="status"
        >
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
          {{
            link.kind === 'qr' ? 'Đang chờ quét. Mã tự đổi khi hết hạn.' : 'Đang chờ điện thoại.'
          }}
          <button type="button" class="cursor-pointer underline hover:text-white" @click="drop">
            Hủy
          </button>
        </p>
      </div>

      <template v-else>
        <template v-if="mode === 'code'">
          <label class="mt-4 block font-medium" for="link-phone">Số điện thoại {{ service }}</label>
          <input
            id="link-phone"
            v-model="phone"
            type="tel"
            autocomplete="off"
            :disabled="locked"
            placeholder="0912 345 678"
            :class="inputCls"
          />
        </template>
        <template v-if="!target">
          <label class="mt-3 block font-medium" for="link-note">Ghi chú (không bắt buộc)</label>
          <input
            id="link-note"
            v-model="note"
            type="text"
            maxlength="120"
            :disabled="locked"
            placeholder="Ví dụ: số bán hàng"
            :class="inputCls"
          />
          <label class="mt-3 block font-medium" for="link-proxy"
            >Proxy riêng cho nick (không bắt buộc)</label
          >
          <input
            id="link-proxy"
            v-model="proxy"
            type="text"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            :disabled="locked"
            placeholder="host:port:user:pass"
            :class="inputCls"
          />
        </template>
        <p
          v-if="error"
          role="alert"
          class="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200"
        >
          {{ error }}
        </p>
        <div class="mt-4 flex flex-wrap gap-2">
          <button
            type="submit"
            :disabled="loading || (mode === 'code' && !phone.trim())"
            class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-50"
          >
            <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
            <component :is="mode === 'qr' ? QrCode : KeyRound" v-else class="h-4 w-4" />
            {{ loading ? 'Đang lấy mã...' : mode === 'qr' ? 'Hiện mã QR' : 'Lấy mã' }}
          </button>
          <button
            v-if="target"
            type="button"
            :disabled="loading"
            class="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-default disabled:opacity-50"
            @click="emit('cancel')"
          >
            Thôi, không đăng nhập lại
          </button>
        </div>
      </template>
    </form>

    <aside class="rounded-xl bg-slate-950/70 p-4 text-slate-300">
      <h3 class="font-semibold text-white">Làm trên điện thoại</h3>
      <ol class="mt-2 list-decimal space-y-1.5 pl-4.5 marker:text-slate-500">
        <li>Mở {{ service }}.</li>
        <li>
          Vào <b class="text-white">Thiết bị đã liên kết</b> (Android: dấu ba chấm ở góc trên,
          iPhone: Cài đặt).
        </li>
        <li>
          Bấm <b class="text-white">Liên kết thiết bị</b
          ><template v-if="mode === 'qr'"> rồi quét mã.</template
          ><template v-else
            >, chọn <b class="text-white">Liên kết bằng số điện thoại</b> rồi gõ mã.</template
          >
        </li>
      </ol>
      <p class="mt-3 text-slate-400">
        Sau đó tắt {{ service }} trên điện thoại vẫn chạy. Nhưng 2 tuần không mở app lần nào thì
        nick tự thoát.
      </p>
      <p class="mt-2 text-amber-200/90">
        {{ service }} không hỗ trợ chính thức cách này và có thể khóa số, nhất là khi nhắn nhiều
        người lạ. Nên dùng số phụ.
      </p>
    </aside>
  </section>
</template>

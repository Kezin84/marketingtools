<script setup lang="ts">
import { ref, watch } from 'vue';
import { KeyRound, Loader2, ShieldCheck, Smartphone, X } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';
import type { AccountDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

const props = defineProps<{
  account: AccountDoc | null;
  initialTab?: 'auth' | 'proxy';
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const toast = useToastStore();
const tab = ref<'auth' | 'proxy'>(props.initialTab || 'auth');
const otpCode = ref('');
const password2fa = ref('');
const busy = ref(false);

const proxyEnabled = ref(false);
const proxyType = ref<'socks5' | 'socks4' | 'http'>('socks5');
const proxyHost = ref('');
const proxyPort = ref<number | string>('');
const proxyUsername = ref('');
const proxyPassword = ref('');

watch(
  () => props.account,
  (acc) => {
    if (!acc) return;
    tab.value = props.initialTab || 'auth';
    otpCode.value = '';
    password2fa.value = '';
    proxyEnabled.value = Boolean(acc.proxyEnabled);
    if (acc.proxySummary) {
      const m = acc.proxySummary.match(/^(SOCKS5|SOCKS4|HTTP):\/\/([^:]+):(\d+)$/i);
      if (m) {
        proxyType.value = m[1].toLowerCase() as 'socks5' | 'socks4' | 'http';
        proxyHost.value = m[2];
        proxyPort.value = Number(m[3]);
      }
    } else {
      proxyHost.value = '';
      proxyPort.value = '';
    }
    proxyUsername.value = '';
    proxyPassword.value = '';
  },
  { immediate: true }
);

async function startOtpLogin() {
  if (!props.account) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand('auth_start', {}, props.account.id);
    toast.info('Đã gửi yêu cầu mã OTP tới Telegram của tài khoản này.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function submitCode() {
  if (!props.account || !otpCode.value.trim()) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand(
      'auth_submit_code',
      { code: otpCode.value.trim() },
      props.account.id
    );
    otpCode.value = '';
    toast.info('Đã gửi mã OTP lên Worker, đang xác thực...');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function submitPassword() {
  if (!props.account || !password2fa.value) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand(
      'auth_submit_password',
      { password: password2fa.value },
      props.account.id
    );
    password2fa.value = '';
    toast.info('Đã gửi mật khẩu 2FA, đang hoàn tất đăng nhập...');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function cancelAuth() {
  if (!props.account) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand('auth_cancel', {}, props.account.id);
  } catch {
    // ignore
  } finally {
    busy.value = false;
  }
}

async function saveProxy() {
  if (!props.account) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand(
      'update_proxy',
      {
        proxy: proxyEnabled.value
          ? {
              enabled: true,
              type: proxyType.value,
              host: proxyHost.value.trim(),
              port: Number(proxyPort.value),
              username: proxyUsername.value.trim() || undefined,
              password: proxyPassword.value || undefined,
            }
          : { enabled: false, type: 'socks5', host: '', port: 0 },
      },
      props.account.id
    );
    toast.success('Đã cập nhật cấu hình Proxy cho tài khoản.');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div
    v-if="account"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-md overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
      <!-- Header -->
      <div class="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div class="flex items-center gap-2.5">
          <span
            class="h-3 w-3 rounded-full"
            :style="{ backgroundColor: account.color }"
          />
          <div>
            <h3 class="text-sm font-bold text-white">{{ account.nick }}</h3>
            <p class="text-xs text-slate-400">{{ account.phoneMasked }} · {{ account.deviceModel }}</p>
          </div>
        </div>
        <button
          type="button"
          class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <!-- Tabs -->
      <div class="flex border-b border-slate-800 px-5 pt-2 text-xs font-medium">
        <button
          type="button"
          class="border-b-2 px-3 py-2 transition"
          :class="
            tab === 'auth'
              ? 'border-sky-400 text-sky-300'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          "
          @click="tab = 'auth'"
        >
          Đăng nhập OTP / 2FA
        </button>
        <button
          type="button"
          class="border-b-2 px-3 py-2 transition"
          :class="
            tab === 'proxy'
              ? 'border-sky-400 text-sky-300'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          "
          @click="tab = 'proxy'"
        >
          Cấu hình Proxy riêng
        </button>
      </div>

      <!-- Tab: Auth -->
      <div v-if="tab === 'auth'" class="space-y-4 p-5">
        <div
          v-if="account.lastError"
          class="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          {{ account.lastError }}
        </div>

        <!-- Already Online -->
        <div
          v-if="account.status === 'online' && account.authState === 'authenticated'"
          class="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-center"
        >
          <ShieldCheck class="mx-auto h-10 w-10 text-emerald-400" />
          <p class="text-sm font-semibold text-emerald-200">
            Đã đăng nhập thành công & Online!
          </p>
          <p class="text-xs text-emerald-300/80">
            Session đã được mã hoá AES-256-GCM trong vault cục bộ của Worker.
          </p>
          <button
            type="button"
            class="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-400"
            @click="emit('close')"
          >
            Hoàn tất
          </button>
        </div>

        <!-- Step 2: Awaiting OTP -->
        <form
          v-else-if="account.authState === 'awaiting_code'"
          class="space-y-3"
          @submit.prevent="submitCode"
        >
          <div class="flex items-center gap-2 text-xs text-sky-300">
            <Smartphone class="h-4 w-4" />
            <span>Telegram đã gửi mã xác nhận về app Telegram hoặc SMS của số {{ account.phoneMasked }}.</span>
          </div>
          <input
            v-model="otpCode"
            type="text"
            inputmode="numeric"
            placeholder="Nhập mã OTP (VD: 12345)"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-center text-lg font-bold tracking-[0.35em] text-white outline-none focus:border-sky-500"
            autofocus
          />
          <div class="flex gap-2">
            <button
              type="submit"
              :disabled="busy || !otpCode.trim()"
              class="flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-400 disabled:opacity-50"
            >
              <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
              <span>Xác nhận OTP</span>
            </button>
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
              @click="cancelAuth"
            >
              Huỷ
            </button>
          </div>
        </form>

        <!-- Step 3: Awaiting 2FA Password -->
        <form
          v-else-if="account.authState === 'awaiting_password'"
          class="space-y-3"
          @submit.prevent="submitPassword"
        >
          <div class="flex items-center gap-2 text-xs text-amber-300">
            <KeyRound class="h-4 w-4" />
            <span>Tài khoản này có bật mật khẩu bảo mật 2 lớp (2FA Cloud Password).</span>
          </div>
          <input
            v-model="password2fa"
            type="password"
            placeholder="Nhập mật khẩu 2FA..."
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-500"
            autofocus
          />
          <div class="flex gap-2">
            <button
              type="submit"
              :disabled="busy || !password2fa"
              class="flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-400 disabled:opacity-50"
            >
              <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
              <span>Xác nhận 2FA</span>
            </button>
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
              @click="cancelAuth"
            >
              Huỷ
            </button>
          </div>
        </form>

        <!-- Step 1: Start Login -->
        <div v-else class="space-y-3">
          <p class="text-xs leading-relaxed text-slate-300">
            Bấm nút bên dưới để Worker kết nối Telegram và yêu cầu gửi mã đăng nhập cho tài khoản
            <strong class="text-white">{{ account.nick }}</strong> ({{ account.phoneMasked }}).
          </p>
          <p class="rounded-xl bg-slate-950/70 p-3 text-[11px] text-slate-400">
            Mẹo an toàn: Nếu tài khoản có đầu số nước ngoài ({{ account.phoneCountry }}) và bạn muốn gắn Proxy riêng, hãy cấu hình ở tab <b>Cấu hình Proxy riêng</b> trước khi đăng nhập.
          </p>
          <button
            type="button"
            :disabled="busy"
            class="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-400 disabled:opacity-50"
            @click="startOtpLogin"
          >
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
            <span>Gửi mã OTP đăng nhập</span>
          </button>
        </div>
      </div>

      <!-- Tab: Proxy -->
      <form v-else class="space-y-3.5 p-5 text-xs" @submit.prevent="saveProxy">
        <label class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5">
          <span class="font-medium text-slate-200">Bật Proxy riêng cho tài khoản này</span>
          <input v-model="proxyEnabled" type="checkbox" class="h-4 w-4 accent-sky-500" />
        </label>

        <div v-if="proxyEnabled" class="space-y-3">
          <div class="grid grid-cols-3 gap-2">
            <div>
              <label class="mb-1 block text-slate-400">Loại</label>
              <select
                v-model="proxyType"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
              >
                <option value="socks5">SOCKS5</option>
                <option value="socks4">SOCKS4</option>
                <option value="http">HTTP</option>
              </select>
            </div>
            <div class="col-span-2">
              <label class="mb-1 block text-slate-400">Host / IP</label>
              <input
                v-model="proxyHost"
                type="text"
                required
                placeholder="1.2.3.4"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <div>
              <label class="mb-1 block text-slate-400">Port</label>
              <input
                v-model="proxyPort"
                type="number"
                required
                placeholder="1080"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label class="mb-1 block text-slate-400">User (tuỳ chọn)</label>
              <input
                v-model="proxyUsername"
                type="text"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label class="mb-1 block text-slate-400">Pass (tuỳ chọn)</label>
              <input
                v-model="proxyPassword"
                type="password"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
          </div>
        </div>

        <button
          type="submit"
          :disabled="busy"
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-400 disabled:opacity-50"
        >
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
          <span>Lưu cấu hình Proxy</span>
        </button>
      </form>
    </div>
  </div>
</template>

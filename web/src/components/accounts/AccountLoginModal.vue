<script setup lang="ts">
import { ref, watch } from 'vue';
import { Loader2, ShieldCheck } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useToastStore } from '@/stores/toast';
import type { AccountDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { parseQuickProxy } from '@/utils/proxyForm';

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
const quick = ref('');
function applyQuick(): void {
  const p = parseQuickProxy(quick.value, proxyType.value === 'http' ? 'http' : 'socks5');
  if (!p) return;
  proxyType.value = p.type === 'https' ? 'http' : p.type;
  proxyHost.value = p.host;
  proxyPort.value = p.port;
  proxyUsername.value = p.username;
  proxyPassword.value = p.password;
}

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
    quick.value = '';
  },
  { immediate: true }
);

async function startOtpLogin() {
  if (!props.account) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand('auth_start', {}, props.account.id);
    toast.info('Đã xin mã, Telegram đang gửi tới nick này');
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
    toast.info('Đang kiểm tra mã...');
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
    toast.info('Đang kiểm tra mật khẩu...');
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
    toast.success('Đã lưu proxy');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog
    v-if="account"
    :title="account.nick"
    :sub="[account.phoneMasked, account.deviceModel].filter(Boolean).join(' · ')"
    @close="emit('close')"
  >
    <SegTabs
      :model-value="tab"
      :tabs="[
        { id: 'auth', label: 'Đăng nhập' },
        { id: 'proxy', label: 'Proxy riêng' },
      ]"
      label="Đăng nhập hoặc proxy"
      class="mb-4"
      @update:model-value="tab = $event as 'auth' | 'proxy'"
    />

    <div v-if="tab === 'auth'" class="space-y-3.5">
      <p
        v-if="account.lastError"
        class="rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] break-words text-[#ffb4a8]"
      >
        {{ account.lastError }}
      </p>

      <div
        v-if="account.status === 'online' && account.authState === 'authenticated'"
        class="flex flex-col items-center gap-3 py-5 text-center"
      >
        <ShieldCheck class="h-10 w-10 text-[#4dcd7e]" />
        <p class="font-semibold text-white">Nick đã đăng nhập và đang chạy</p>
        <button type="button" class="pbtn is-main" @click="emit('close')">Xong</button>
      </div>

      <form
        v-else-if="account.authState === 'awaiting_code'"
        class="space-y-3"
        @submit.prevent="submitCode"
      >
        <label class="block text-slate-300" for="tg-code">
          Telegram đã gửi mã vào app Telegram hoặc tin nhắn của số {{ account.phoneMasked }}.
        </label>
        <input
          id="tg-code"
          v-model="otpCode"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          placeholder="Nhập mã"
          class="field text-center !text-lg font-bold tracking-[0.3em]"
          autofocus
        />
        <div class="flex justify-end gap-2">
          <button type="button" class="pbtn" :disabled="busy" @click="cancelAuth">Huỷ</button>
          <button type="submit" class="pbtn is-main" :disabled="busy || !otpCode.trim()">
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Đăng nhập
          </button>
        </div>
      </form>

      <form
        v-else-if="account.authState === 'awaiting_password'"
        class="space-y-3"
        @submit.prevent="submitPassword"
      >
        <label class="block text-slate-300" for="tg-pass">
          Nick này có đặt mật khẩu hai lớp trên Telegram. Nhập mật khẩu đó để vào.
        </label>
        <input
          id="tg-pass"
          v-model="password2fa"
          type="password"
          autocomplete="off"
          placeholder="Mật khẩu hai lớp"
          class="field"
          autofocus
        />
        <div class="flex justify-end gap-2">
          <button type="button" class="pbtn" :disabled="busy" @click="cancelAuth">Huỷ</button>
          <button type="submit" class="pbtn is-main" :disabled="busy || !password2fa">
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Đăng nhập
          </button>
        </div>
      </form>

      <template v-else>
        <p class="text-slate-300">
          Bấm nút bên dưới, Telegram sẽ gửi mã đăng nhập tới
          <b class="text-white">{{ account.nick }}</b> ({{ account.phoneMasked }}).
        </p>
        <p class="text-[13px] text-[#93a3b4]">
          Muốn nick đi mạng riêng thì gắn proxy trước rồi mới đăng nhập.
        </p>
        <button type="button" class="pbtn is-main w-full" :disabled="busy" @click="startOtpLogin">
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Gửi mã đăng nhập
        </button>
      </template>
    </div>

    <form v-else class="space-y-3.5" autocomplete="off" @submit.prevent="saveProxy">
      <div class="flex items-center justify-between gap-3">
        <span class="font-semibold text-white">Dùng proxy riêng cho nick này</span>
        <SwitchToggle v-model="proxyEnabled" label="Dùng proxy riêng cho nick này" />
      </div>
      <template v-if="proxyEnabled">
        <label class="block text-[13px] text-[#93a3b4]">
          Dán nhanh cả chuỗi, các ô dưới tự điền
          <input
            v-model="quick"
            type="text"
            spellcheck="false"
            autocapitalize="off"
            placeholder="103.12.34.56:1080:user:pass"
            class="field mt-1.5"
            @input="applyQuick"
          />
        </label>
        <div class="grid grid-cols-3 gap-2.5">
          <label class="text-[13px] text-[#93a3b4]">
            Loại
            <select v-model="proxyType" class="field mt-1.5">
              <option value="socks5">SOCKS5</option>
              <option value="socks4">SOCKS4</option>
              <option value="http">HTTP</option>
            </select>
          </label>
          <label class="col-span-2 text-[13px] text-[#93a3b4]">
            Địa chỉ
            <input
              v-model="proxyHost"
              type="text"
              required
              spellcheck="false"
              autocapitalize="off"
              placeholder="103.12.34.56"
              class="field mt-1.5"
            />
          </label>
          <label class="text-[13px] text-[#93a3b4]">
            Cổng
            <input
              v-model="proxyPort"
              type="number"
              required
              placeholder="1080"
              class="field mt-1.5"
            />
          </label>
          <label class="text-[13px] text-[#93a3b4]">
            Tên (nếu có)
            <input v-model="proxyUsername" type="text" autocapitalize="off" class="field mt-1.5" />
          </label>
          <label class="text-[13px] text-[#93a3b4]">
            Mật khẩu
            <input
              v-model="proxyPassword"
              type="password"
              autocomplete="new-password"
              class="field mt-1.5"
            />
          </label>
        </div>
      </template>
      <button type="submit" class="pbtn is-main w-full" :disabled="busy">
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu proxy
      </button>
    </form>
  </PageDialog>
</template>

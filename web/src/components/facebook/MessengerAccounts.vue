<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { KeyRound, Loader2, MessageCircle, PowerOff } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { facebookPersonalAvatarUrl, type FacebookPersonalAccount } from '@/utils/facebookApi';
import type { MessengerPhase, MessengerPinResult } from '@/utils/messengerApi';

const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const authStore = useAuthStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const pin = ref('');
const pinError = ref('');
const errors = ref<Record<string, string>>({});

onMounted(() => void personal.load(personal.loadState === 'ready'));

const PHASE: Record<MessengerPhase, { label: string; dot: string }> = {
  starting: { label: 'Đang khởi động...', dot: 'bg-amber-400 animate-pulse' },
  connecting: { label: 'Đang kết nối...', dot: 'bg-amber-400 animate-pulse' },
  connected: { label: 'Đang nhận tin', dot: 'bg-emerald-400' },
  logged_out: { label: 'Mất đăng nhập', dot: 'bg-rose-400' },
  error: { label: 'Đang lỗi', dot: 'bg-rose-400' },
};
const stateOf = (id: string) => messenger.states[id];

function openPin(id: string): void {
  messenger.pinFor = messenger.pinFor === id ? '' : id;
  pin.value = '';
  pinError.value = '';
}

async function enable(a: FacebookPersonalAccount): Promise<void> {
  if (messenger.busy[a.id]) return;
  if (!stateOf(a.id)) {
    const ok = await confirm.ask({
      title: `Bật tin nhắn cho ${messenger.nickName(a.id)}?`,
      message:
        'Facebook không cho phép dùng công cụ ngoài với nick cá nhân, nên nick có thể bị checkpoint hoặc khóa. Nên thử bằng nick phụ trước. Facebook sẽ thấy thêm một thiết bị đăng nhập. Tin nhắn được lưu trên điện thoại chạy worker.',
      confirmText: 'Bật tin nhắn',
    });
    if (!ok) return;
  }
  errors.value = { ...errors.value, [a.id]: '' };
  try {
    const { needPin } = await messenger.enable(a.id);
    toast.success('Đã bật tin nhắn, đang tải các cuộc trò chuyện');
    if (needPin) openPin(a.id);
  } catch (err) {
    errors.value = { ...errors.value, [a.id]: (err as Error).message };
  }
}

async function disable(a: FacebookPersonalAccount): Promise<void> {
  const ok = await confirm.ask({
    title: `Tắt tin nhắn của ${messenger.nickName(a.id)}?`,
    message:
      'Tin đã lưu trên điện thoại chạy worker sẽ bị xóa. Tin nhắn trên Facebook vẫn còn nguyên.',
    confirmText: 'Tắt và xóa',
    variant: 'danger',
  });
  if (!ok) return;
  messenger.pinFor = '';
  try {
    await messenger.disable(a.id);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function explainPin(res: MessengerPinResult): string {
  switch (res.outcome) {
    case 'wrong':
      return `Sai mã PIN, còn ${res.attemptsLeft} lần thử. Hết lượt là Facebook khóa, nên nếu không chắc thì dừng lại.`;
    case 'not-ready':
      return 'Phần tin mã hóa chưa kết nối xong nên chưa thử mã. Chờ khoảng một phút rồi bấm lại.';
    default:
      return 'Facebook chưa mở được tin mã hóa cũ. Tin mới vẫn nhận bình thường.';
  }
}

async function submitPin(id: string): Promise<void> {
  if (!/^\d{6}$/.test(pin.value) || messenger.busy[id]) return;
  const code = pin.value;
  pin.value = '';
  pinError.value = '';
  try {
    const res = await messenger.submitPin(id, code);
    if (res.outcome === 'ok') {
      messenger.pinFor = '';
      toast.success('Mã PIN đúng, đang tải tin mã hóa cũ');
    } else if (res.outcome === 'no-backup') {
      messenger.pinFor = '';
      toast.success('Nick này không có tin mã hóa cũ được sao lưu, không cần mã PIN');
    } else {
      pinError.value = explainPin(res);
    }
  } catch (err) {
    pinError.value = (err as Error).message;
  }
}
</script>

<template>
  <div class="space-y-2.5">
    <p v-if="personal.accounts.length === 0" class="text-xs text-slate-400">
      Chưa có nick nào.
      <RouterLink to="/facebook/personal" class="font-semibold text-blue-300 hover:underline">
        Thêm nick cá nhân
      </RouterLink>
      bằng cookie trước đã.
    </p>
    <article
      v-for="a in personal.accounts"
      :key="a.id"
      class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3"
    >
      <div class="flex flex-wrap items-center gap-3">
        <FacebookAvatar
          :src="a.hasAvatar ? facebookPersonalAvatarUrl(a.id, authStore.idToken || '') : ''"
          :name="a.name"
        />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold text-white">{{ messenger.nickName(a.id) }}</p>
          <p v-if="stateOf(a.id)" class="flex items-center gap-1.5 text-[11px] text-slate-400">
            <span class="h-2 w-2 rounded-full" :class="PHASE[stateOf(a.id).phase].dot" />
            {{ PHASE[stateOf(a.id).phase].label }}
          </p>
          <p v-else class="text-[11px] text-slate-500">Chưa bật tin nhắn</p>
        </div>
        <button
          v-if="!stateOf(a.id) || ['logged_out', 'error'].includes(stateOf(a.id).phase)"
          type="button"
          :disabled="messenger.busy[a.id]"
          class="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-60"
          @click="enable(a)"
        >
          <Loader2 v-if="messenger.busy[a.id]" class="h-3.5 w-3.5 animate-spin" />
          <MessageCircle v-else class="h-3.5 w-3.5" />
          {{ messenger.busy[a.id] ? 'Đang kết nối...' : stateOf(a.id) ? 'Kết nối lại' : 'Bật tin nhắn' }}
        </button>
        <button
          v-if="stateOf(a.id)"
          type="button"
          :disabled="messenger.busy[a.id]"
          class="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700 text-slate-300 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-60"
          title="Tắt tin nhắn của nick này"
          aria-label="Tắt tin nhắn của nick này"
          @click="disable(a)"
        >
          <PowerOff class="h-4 w-4" />
        </button>
      </div>

      <p
        v-if="errors[a.id] || stateOf(a.id)?.error"
        class="mt-2.5 rounded-xl bg-rose-500/10 px-3 py-2 text-xs break-words text-rose-200"
      >
        {{ errors[a.id] || stateOf(a.id)?.error }}
      </p>

      <template v-if="stateOf(a.id) && !stateOf(a.id).history">
        <button
          v-if="messenger.pinFor !== a.id"
          type="button"
          class="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-300 hover:underline"
          @click="openPin(a.id)"
        >
          <KeyRound class="h-3.5 w-3.5" /> Nhập mã PIN để đọc tin mã hóa cũ
        </button>
        <form v-else class="mt-2.5" @submit.prevent="submitPin(a.id)">
          <label :for="`pin-${a.id}`" class="text-xs font-semibold text-slate-200">
            Mã PIN Messenger (6 số)
          </label>
          <div class="mt-1.5 flex gap-2">
            <input
              :id="`pin-${a.id}`"
              v-model="pin"
              type="password"
              inputmode="numeric"
              maxlength="6"
              autocomplete="off"
              class="w-32 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base tracking-[0.3em] text-white outline-none focus:border-blue-500 lg:text-sm"
            />
            <button
              type="submit"
              :disabled="!/^\d{6}$/.test(pin) || messenger.busy[a.id]"
              class="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              <Loader2 v-if="messenger.busy[a.id]" class="h-3.5 w-3.5 animate-spin" />
              Mở tin cũ
            </button>
            <button
              type="button"
              class="rounded-xl px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              @click="openPin(a.id)"
            >
              Để sau
            </button>
          </div>
          <p v-if="pinError" class="mt-2 text-xs text-rose-300">{{ pinError }}</p>
          <p class="mt-2 text-[11px] leading-relaxed text-slate-400">
            Không nhập cũng nhận và gửi tin mới bình thường. Mã chỉ dùng một lần để mở khóa, SUPER SONAI
            không lưu lại.
          </p>
        </form>
      </template>
    </article>
  </div>
</template>

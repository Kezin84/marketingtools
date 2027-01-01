<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, Copy, Loader2 } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { useSharedPcStore } from '@/stores/sharedPc';
import { useToastStore } from '@/stores/toast';

/** Cách dùng trình duyệt ảo từ điện thoại hay máy khác, địa chỉ và mã ghi sẵn để chép. */
withDefaults(defineProps<{ title?: string }>(), { title: 'Dùng trên thiết bị khác' });
const shared = useSharedPcStore();
const auth = useAuthStore();
const toast = useToastStore();
onMounted(() => void shared.load());

const pc = computed(() => shared.shown);
const email = computed(() => auth.user?.email || '');
const host = window.location.hostname;
/** Mở web ngay trên máy tính thì địa chỉ đó máy khác không vào được */
const web =
  window.location.protocol === 'https:' && host !== 'localhost' ? window.location.origin : '';

/** Chưa có gì để ghi sẵn: nói đúng một việc cần làm */
const missing = computed(() => {
  const a = shared.access;
  if (a === 'old')
    return 'Phần trình duyệt ảo trên máy tính còn bản cũ. Khởi động lại máy tính rồi mở lại trang này.';
  if (a?.state === 'missing') return 'Máy tính chưa cài Tailscale. Cài ở tailscale.com/download.';
  if (a?.state === 'off') return 'Tailscale trên máy tính đang tắt. Hãy bật lên và đăng nhập.';
  if (a?.state === 'closed')
    return 'Trên máy tính, chạy tệp bat-tailscale-dien-thoai.bat trong thư mục pc-browser một lần.';
  if (shared.phone === 'old') return 'Điện thoại chạy app còn bản cũ, cần cài bản v100.';
  if (shared.phone === 'down')
    return 'Chưa hỏi được điện thoại chạy app. Xem điện thoại còn bật không.';
  return 'Mở trang Trình duyệt ảo trên máy tính một lần, app sẽ tự ghi địa chỉ và mã vào đây.';
});
const note = computed(() => {
  if (shared.pc) return '';
  return shared.phone === 'old'
    ? 'Điện thoại chạy app chưa có bản v100 nên thiết bị kia chưa tự nối, phải dán địa chỉ và mã bên dưới.'
    : 'Chưa lưu được vào điện thoại chạy app nên thiết bị kia phải dán địa chỉ và mã bên dưới.';
});

const rows = computed(() =>
  pc.value
    ? [
        { id: 'url', label: 'Địa chỉ máy tính', value: pc.value.url },
        { id: 'token', label: 'Mã kết nối', value: pc.value.token },
      ]
    : []
);
const copied = ref('');
async function copy(id: string, value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    copied.value = id;
    window.setTimeout(() => copied.value === id && (copied.value = ''), 1500);
  } catch {
    toast.error('Trình duyệt không cho chép, hãy bôi đen rồi chép tay');
  }
}

const saving = ref(false);
async function change(): Promise<void> {
  saving.value = true;
  try {
    await shared.save();
    toast.success('Đã đổi sang máy tính này');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section>
    <h4 class="text-sm font-bold text-white">{{ title }}</h4>
    <div v-if="!pc && shared.phone === 'idle' && !shared.access" class="py-5 text-center">
      <Loader2 class="mx-auto h-5 w-5 animate-spin text-[#93a3b4]" />
    </div>
    <p v-else-if="!pc" class="mt-2 text-[#ffc857]">{{ missing }}</p>
    <template v-else>
      <ol class="mt-2 list-decimal space-y-2 pl-5 text-[#b7c4d1]">
        <li>
          Để máy tính <b class="break-words text-white">{{ pc.name }}</b> bật.
        </li>
        <li>
          Trên thiết bị cần dùng, cài
          <a
            href="https://tailscale.com/download"
            target="_blank"
            rel="noopener"
            class="text-(--chat-tick) hover:underline"
            >Tailscale</a
          ><template v-if="pc.account">
            và đăng nhập bằng
            <button
              type="button"
              class="cursor-pointer font-semibold break-all text-white hover:underline"
              title="Chép tài khoản"
              @click="copy('account', pc.account)"
            >
              {{ pc.account }}
              <Check v-if="copied === 'account'" class="inline h-3.5 w-3.5 text-[#7ee0a0]" />
              <Copy v-else class="inline h-3.5 w-3.5 text-[#93a3b4]" /></button></template
          >, rồi bật lên.
        </li>
        <li>
          Mở web
          <b v-if="web" class="break-all text-white">{{ web }}</b><template v-else
            >SUPER SONAI</template
          >, đăng nhập<template v-if="email">
            bằng <b class="break-all text-white">{{ email }}</b></template
          >.
        </li>
        <li v-if="!note">Vào Trình duyệt ảo là tự nối, không phải nhập mã.</li>
        <li v-else>Vào Trình duyệt ảo, bấm Nối với máy tính rồi dán địa chỉ và mã.</li>
      </ol>
      <p v-if="note" class="mt-3 text-[13px] text-[#ffc857]">{{ note }}</p>

      <p v-else class="mt-4 text-[13px] text-[#93a3b4]">Nếu không tự nối, dán hai dòng này:</p>
      <div class="mt-2 space-y-2">
        <div
          v-for="r in rows"
          :key="r.id"
          class="flex items-center gap-2 rounded-xl bg-black/20 py-2 pr-2 pl-3"
        >
          <div class="min-w-0 flex-1">
            <p class="text-xs text-[#93a3b4]">{{ r.label }}</p>
            <p class="text-[13px] break-all text-white select-all">{{ r.value }}</p>
          </div>
          <button
            type="button"
            class="icon-btn shrink-0"
            :aria-label="`Chép ${r.label.toLowerCase()}`"
            :title="`Chép ${r.label.toLowerCase()}`"
            @click="copy(r.id, r.value)"
          >
            <Check v-if="copied === r.id" class="h-4.5 w-4.5 text-[#7ee0a0]" />
            <Copy v-else class="h-4.5 w-4.5" />
          </button>
        </div>
      </div>
      <p class="mt-3 text-[13px] text-[#93a3b4]">
        Ai có mã và vào được Tailscale của bạn là điều khiển được máy tính, đừng gửi cho người khác.
        Nhắn tin, đăng bài thì không cần Tailscale, đăng nhập web là dùng được.
      </p>
      <div
        v-if="shared.another"
        class="mt-3 rounded-xl bg-[#3a301c] p-3 text-[13px] text-[#ffc857]"
      >
        <p>Bạn đang nối với máy {{ shared.another }}, khác máy đã lưu ở trên.</p>
        <button type="button" class="pbtn mt-2" :disabled="saving" @click="change">
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
          Đổi sang {{ shared.another }}
        </button>
      </div>
    </template>
  </section>
</template>

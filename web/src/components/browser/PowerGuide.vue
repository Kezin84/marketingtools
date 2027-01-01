<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { Check, CircleAlert, Copy, Loader2, RefreshCw } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePowerCheckStore } from '@/stores/powerCheck';
import { useSharedPcStore } from '@/stores/sharedPc';
import { useToastStore } from '@/stores/toast';

/** Cách tắt mở máy tính từ thiết bị khác và phần chỉnh máy một lần, thông tin ghi sẵn để chép. */
const props = defineProps<{
  /** Tên máy tính */
  name: string;
  /** Hỏi được điện thoại chạy app, và điện thoại đã biết phải bật máy nào */
  phone: 'ready' | 'nomac' | 'down' | 'wait';
}>();
const store = usePcBrowserStore();
const shared = useSharedPcStore();
const auth = useAuthStore();
const toast = useToastStore();

const email = computed(() => auth.user?.email || '');
const account = computed(() => shared.shown?.account || '');
const web =
  window.location.protocol === 'https:' && window.location.hostname !== 'localhost'
    ? window.location.origin
    : '';

const power = usePowerCheckStore();
const { check, checking, old, windows, marks, left } = storeToRefs(power);
const look = power.look;
onMounted(() => void shared.load());
const summary = computed(() => {
  if (checking.value) return 'Đang xem máy tính đã chỉnh tới đâu';
  if (check.value)
    return left.value
      ? `Còn ${left.value} bước cần làm trên máy tính`
      : 'Máy tính đã chỉnh đủ, chỉ còn mục BIOS phải tự xem';
  if (old.value) return 'Khởi động lại máy tính một lần thì app tự đánh dấu bước nào đã xong';
  return 'Khi máy tính bật và nối được, app tự đánh dấu bước nào đã xong';
});

const COMMAND = [
  'powercfg /deviceenablewake (Get-NetAdapter -Physical | ? MediaType -eq 802.3 | select -First 1).InterfaceDescription',
  'reg add "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power" /v HiberbootEnabled /t REG_DWORD /d 0 /f',
  'powercfg /setacvalueindex scheme_current sub_sleep unattendsleep 0',
  'powercfg /setacvalueindex scheme_current sub_none consolelock 0',
  'powercfg /setactive scheme_current',
].join('; ');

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

const FIXES = [
  [
    'Bật lúc ngủ được, lúc tắt hẳn thì không',
    'Xem lại mục BIOS ở bước 2, và tắt máy bằng nút trong app.',
  ],
  [
    'Máy đã bật mà app vẫn ghi đang tắt',
    'Thiết bị bạn đang cầm chưa bật Tailscale, hoặc Windows còn đứng ở màn hình mật khẩu.',
  ],
  [
    'Bấm Bật máy tính mà báo lỗi',
    'Điện thoại chạy app đang tắt hoặc mất Wi-Fi. Bật lại rồi bấm lần nữa.',
  ],
  [
    'Vừa mất điện hoặc rút nguồn',
    'Có thể phải bấm nút nguồn trên máy một lần rồi mới bật từ xa được.',
  ],
];
</script>

<template>
  <section class="pcard !bg-black/15">
    <h3 class="text-[15px] font-bold text-white">Tắt mở từ thiết bị khác</h3>
    <ol class="mt-3 list-decimal space-y-2.5 pl-5 text-[#b7c4d1]">
      <li>
        Để điện thoại chạy app luôn bật và nối Wi-Fi ở nhà, cùng mạng với
        <b class="break-words text-white">{{ name }}</b>. Điện thoại này bấm nguồn hộ bạn.
        <span v-if="phone === 'ready'" class="state is-ok"><Check /> Đã sẵn sàng</span>
        <span v-else-if="phone === 'nomac'" class="state is-todo">
          <CircleAlert /> Chưa biết phải bật máy nào, mở trang này lúc máy tính đang bật một lần
        </span>
        <span v-else-if="phone === 'down'" class="state is-todo">
          <CircleAlert /> Chưa nối được điện thoại
        </span>
      </li>
      <li>
        Trên thiết bị cần dùng, mở web
        <b v-if="web" class="break-all text-white">{{ web }}</b><template v-else
          >SUPER SONAI</template
        >, đăng nhập<template v-if="email">
          bằng <b class="break-all text-white">{{ email }}</b></template
        >.
      </li>
      <li>
        Vào trang này, bấm <b class="text-white">Bật máy tính</b> rồi chờ khoảng nửa phút. Ở xa nhà
        vẫn bật được.
      </li>
      <li>
        Muốn cho máy ngủ, tắt máy hoặc thấy máy đang bật hay tắt thì bật thêm
        <a
          href="https://tailscale.com/download"
          target="_blank"
          rel="noopener"
          class="text-(--chat-tick) hover:underline"
          >Tailscale</a
        >
        trên thiết bị đó<template v-if="account">
          và đăng nhập bằng
          <button
            type="button"
            class="cursor-pointer font-semibold break-all text-white hover:underline"
            title="Chép tài khoản"
            @click="copy('account', account)"
          >
            {{ account }}
            <Check v-if="copied === 'account'" class="inline h-3.5 w-3.5 text-[#7ee0a0]" />
            <Copy v-else class="inline h-3.5 w-3.5 text-[#93a3b4]" /></button></template
        >.
      </li>
    </ol>
    <div class="mt-4 grid gap-2 sm:grid-cols-2">
      <div class="rounded-xl bg-black/20 p-3">
        <p class="font-semibold text-white">Cho máy ngủ, nên dùng hằng ngày</p>
        <p class="mt-1 text-[13px] text-[#93a3b4]">
          Bật lại chỉ vài giây, chương trình đang mở vẫn còn nguyên.
        </p>
      </div>
      <div class="rounded-xl bg-black/20 p-3">
        <p class="font-semibold text-white">Tắt máy, khi nghỉ lâu</p>
        <p class="mt-1 text-[13px] text-[#93a3b4]">
          {{
            check?.password
              ? 'Bật lại thì Windows dừng ở màn hình mật khẩu, phải có người gõ thì app mới nối được.'
              : 'Bật lại lâu hơn vì Windows phải mở từ đầu.'
          }}
        </p>
      </div>
    </div>
  </section>

  <section class="pcard !bg-black/15">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h3 class="text-[15px] font-bold text-white">Chỉnh máy tính, làm một lần</h3>
        <p class="mt-0.5 text-[13px]" :class="left ? 'text-[#ffc857]' : 'text-[#93a3b4]'">
          {{ summary }}
        </p>
      </div>
      <button
        v-if="store.status === 'online' && !old"
        type="button"
        class="pbtn shrink-0"
        :disabled="checking"
        @click="look"
      >
        <Loader2 v-if="checking" class="h-4 w-4 animate-spin" />
        <RefreshCw v-else class="h-4 w-4" />
        Xem lại
      </button>
    </div>

    <ol class="mt-4 list-decimal space-y-4 pl-5 text-[#b7c4d1] marker:font-bold marker:text-white">
      <li>
        <p class="step">
          Cắm dây mạng
          <span v-if="marks.wire === 'ok'" class="state is-ok"><Check /> Đã xong</span>
          <span v-else-if="marks.wire" class="state is-todo"><CircleAlert /> Cần làm</span>
        </p>
        Cắm vào cùng bộ phát Wi-Fi mà điện thoại chạy app đang dùng. Máy tính nối bằng Wi-Fi thì
        thường không bật từ xa được.
      </li>
      <li>
        <p class="step">Bật trong BIOS <span class="state">Phải tự xem</span></p>
        Chỉ cần cho lúc tắt máy hẳn. Tên mục dưới đây theo máy ASRock B660M Pro RS, máy khác thì tìm
        chữ Wake on LAN.
        <ul class="mt-1.5 list-disc space-y-1.5 pl-4 marker:text-[#93a3b4]">
          <li>
            Bấm Restart, máy vừa lên thì bấm liên tục phím <kbd>F2</kbd> hoặc <kbd>Delete</kbd>.
          </li>
          <li>Bấm <kbd>F6</kbd> để sang <b>Advanced Mode</b>, rồi vào mục <b>Advanced</b>.</li>
          <li>
            Chọn <b>ACPI Configuration</b>, đổi <b>I219 LAN Power On</b> và
            <b>PCIE Devices Power On</b> thành <b>Enabled</b>.
          </li>
          <li>
            Quay lại bằng <kbd>Esc</kbd>, chọn <b>Chipset Configuration</b>, đổi
            <b>Deep Sleep</b> thành <b>Disabled</b>.
          </li>
          <li>Bấm <kbd>F10</kbd>, chọn <b>OK</b> để lưu.</li>
        </ul>
      </li>
      <li>
        <p class="step">
          Chỉnh Windows
          <span v-if="marks.windows === 'ok'" class="state is-ok"><Check /> Đã xong</span>
          <span v-else-if="marks.windows" class="state is-todo"><CircleAlert /> Cần làm</span>
        </p>
        <template v-if="marks.windows !== 'ok'">
          Trên máy tính, bấm chuột phải vào nút Start, chọn <b>Terminal (Admin)</b>, dán dòng này
          rồi Enter:
          <div class="mt-2 flex items-start gap-2 rounded-xl bg-black/25 py-2 pr-2 pl-3">
            <code
              class="max-h-24 min-w-0 flex-1 overflow-y-auto py-1 text-xs break-all text-white select-all"
              >{{ COMMAND }}</code
            >
            <button
              type="button"
              class="icon-btn shrink-0"
              aria-label="Chép lệnh"
              title="Chép lệnh"
              @click="copy('command', COMMAND)"
            >
              <Check v-if="copied === 'command'" class="h-4.5 w-4.5 text-[#7ee0a0]" />
              <Copy v-else class="h-4.5 w-4.5" />
            </button>
          </div>
          <p class="mt-2 text-[13px] text-[#93a3b4]">Dòng này làm bốn việc:</p>
        </template>
        <ul class="mt-1.5 space-y-1.5 text-[13px]">
          <li v-for="w in windows" :key="w.text" class="flex gap-2">
            <Check v-if="w.mark === 'ok'" class="mt-0.5 h-4 w-4 shrink-0 text-[#7ee0a0]" />
            <CircleAlert
              v-else-if="w.mark === 'todo'"
              class="mt-0.5 h-4 w-4 shrink-0 text-[#ffc857]"
            />
            <span v-else class="mx-1.5 mt-2 h-1 w-1 shrink-0 rounded-full bg-[#93a3b4]" />
            {{ w.text }}
          </li>
        </ul>
      </li>
      <li>
        <p class="step">
          Cho app tự chạy khi mở Windows
          <span v-if="marks.start === 'ok'" class="state is-ok"><Check /> Đã xong</span>
          <span v-else-if="marks.start" class="state is-todo"><CircleAlert /> Cần làm</span>
        </p>
        <template v-if="marks.start === 'ok'"
          >Bật máy lên là app tự nối, không phải mở gì thêm.</template
        >
        <template v-else>
          Mở thư mục <b>pc-browser</b> trên máy tính, chạy tệp <b>cai-tu-chay-ngam.bat</b> một lần.
        </template>
      </li>
      <li>
        <p class="step">Thử một lần</p>
        Bấm <b>Nguồn máy tính</b>, <b>Cho máy ngủ</b>, chờ một phút rồi bấm <b>Bật máy tính</b>.
        Được rồi thì thử tiếp với <b>Tắt máy</b>, lúc này nên ngồi gần máy.
      </li>
    </ol>

    <h4 class="mt-5 font-bold text-white">Không bật được thì xem</h4>
    <dl class="mt-2 space-y-2.5">
      <div v-for="[what, how] in FIXES" :key="what">
        <dt class="text-white">{{ what }}</dt>
        <dd class="text-[13px] text-[#93a3b4]">{{ how }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.step {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 10px;
  margin-bottom: 2px;
  font-weight: 600;
  color: #fff;
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  font-weight: 500;
  color: #93a3b4;
}
.state :deep(svg) {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
}
.state.is-ok {
  color: #7ee0a0;
}
.state.is-todo {
  color: #ffc857;
}
li b {
  color: #fff;
  font-weight: 600;
}
kbd {
  padding: 1px 6px;
  border-radius: 6px;
  background: rgb(255 255 255 / 0.1);
  color: #fff;
  font-family: inherit;
  font-size: 13px;
}
</style>

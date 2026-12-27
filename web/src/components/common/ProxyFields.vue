<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { Globe, Loader2 } from 'lucide-vue-next';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { facebookApi, type FacebookPersonalProxyTestResult } from '@/utils/facebookApi';
import {
  parseQuickProxy,
  proxyAuthHidden,
  proxyInput,
  proxyProblem,
  type ProxyForm,
} from '@/utils/proxyForm';

/** Khối gắn Proxy riêng cho nick, cùng kiểu với trang nick Facebook. */
const props = withDefaults(
  defineProps<{
    label?: string;
    disabled?: boolean;
    /** Nick Facebook: worker tự lấy mật khẩu đã lưu nên thử lại được mà không cần gõ */
    saved?: { id: string; username: string };
  }>(),
  { label: 'Dùng proxy riêng cho nick này', saved: undefined }
);
const form = defineModel<ProxyForm>({ required: true });

const id = useId();
const quick = ref('');
const testing = ref(false);
const result = ref<FacebookPersonalProxyTestResult | null>(null);
const error = ref('');
const problem = computed(() => proxyProblem(form.value));
const authHidden = computed(() => proxyAuthHidden(form.value));
const mustRetype = computed(() => authHidden.value && !props.saved);

// Sửa một ô, hoặc mở nick khác: kết quả kiểm tra cũ không còn đúng
watch(
  form,
  (now, before) => {
    if (now !== before) quick.value = '';
    result.value = null;
    error.value = '';
  },
  { deep: true, flush: 'sync' }
);

function applyQuick(): void {
  const parsed = parseQuickProxy(quick.value, form.value.type);
  if (parsed) Object.assign(form.value, parsed);
}

async function test(): Promise<void> {
  const input = proxyInput(form.value);
  if (!input || testing.value) return;
  const asked = JSON.stringify(input);
  const current = (): boolean => JSON.stringify(proxyInput(form.value)) === asked;
  testing.value = true;
  result.value = null;
  error.value = '';
  try {
    const res = await facebookApi.personalTestProxy(
      authHidden.value ? { ...input, username: props.saved?.username } : input,
      props.saved?.id
    );
    if (current()) result.value = res;
  } catch (err) {
    if (current()) error.value = (err as Error).message;
  } finally {
    testing.value = false;
  }
}

const labelCls = 'block text-[13px] text-[#93a3b4]';
const inputCls = 'field mt-1.5';
</script>

<template>
  <fieldset :disabled="disabled" class="min-w-0 disabled:opacity-50">
    <div class="flex items-center justify-between gap-3">
      <span class="text-sm font-semibold text-white">{{ label }}</span>
      <SwitchToggle v-model="form.enabled" :label="label" :disabled="disabled" />
    </div>

    <div v-if="form.enabled" class="mt-3 space-y-3">
      <div>
        <label :class="labelCls" :for="`${id}-quick`">Dán nhanh cả chuỗi, các ô dưới tự điền</label>
        <input
          :id="`${id}-quick`"
          v-model="quick"
          type="text"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          placeholder="103.12.34.56:8080:user:pass"
          :class="inputCls"
          @input="applyQuick"
        />
      </div>

      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div class="sm:col-span-3">
          <label :class="labelCls" :for="`${id}-type`">Loại</label>
          <select :id="`${id}-type`" v-model="form.type" :class="inputCls">
            <option value="http">HTTP</option>
            <option value="https">HTTPS</option>
            <option value="socks5">SOCKS5</option>
          </select>
        </div>
        <div class="sm:col-span-6">
          <label :class="labelCls" :for="`${id}-host`">Địa chỉ</label>
          <input
            :id="`${id}-host`"
            v-model="form.host"
            type="text"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            placeholder="103.12.34.56"
            :class="inputCls"
          />
        </div>
        <div class="sm:col-span-3">
          <label :class="labelCls" :for="`${id}-port`">Cổng</label>
          <input
            :id="`${id}-port`"
            v-model="form.port"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            placeholder="8080"
            :class="inputCls"
          />
        </div>
      </div>

      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <label :class="labelCls" :for="`${id}-user`">Tên (nếu có)</label>
          <input
            :id="`${id}-user`"
            v-model="form.username"
            type="text"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            :placeholder="authHidden ? 'Đã lưu' : ''"
            :class="inputCls"
          />
        </div>
        <div>
          <label :class="labelCls" :for="`${id}-pass`">Mật khẩu (nếu có)</label>
          <input
            :id="`${id}-pass`"
            v-model="form.password"
            type="password"
            autocomplete="new-password"
            :placeholder="authHidden ? 'Đã lưu' : '••••••'"
            :class="inputCls"
          />
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2.5 text-[13px]">
        <button
          type="button"
          :disabled="testing || Boolean(problem) || mustRetype"
          class="pbtn"
          @click="test"
        >
          <Loader2 v-if="testing" class="h-4 w-4 animate-spin" />
          <Globe v-else class="h-4 w-4" />
          Thử proxy
        </button>
        <span v-if="result" class="text-[#7ee0a0]" role="status">
          ✓ IP {{ result.ip }}<template v-if="result.country"> · {{ result.country }}</template> ·
          {{ result.latencyMs }}ms
        </span>
        <span v-else-if="error" class="text-[#ffb4a8]" role="alert">{{ error }}</span>
        <span v-else-if="problem" class="text-[#ffc857]">{{ problem }}</span>
        <span v-else-if="mustRetype" class="text-slate-400"
          >Muốn thử thì nhập lại tên và mật khẩu.</span
        >
      </div>
    </div>
  </fieldset>
</template>

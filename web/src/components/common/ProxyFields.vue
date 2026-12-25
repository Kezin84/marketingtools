<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { Globe, Loader2 } from 'lucide-vue-next';
import { facebookApi, type FacebookPersonalProxyTestResult } from '@/utils/facebookApi';
import {
  parseQuickProxy,
  proxyAuthHidden,
  proxyInput,
  proxyProblem,
  type ProxyForm,
} from '@/utils/proxyForm';

/** Khối gắn Proxy riêng cho nick, cùng kiểu với trang nick Facebook. */
withDefaults(defineProps<{ label?: string; disabled?: boolean }>(), {
  label: 'Gắn Proxy riêng cho nick này (chống nhảy IP)',
});
const form = defineModel<ProxyForm>({ required: true });

const id = useId();
const quick = ref('');
const testing = ref(false);
const result = ref<FacebookPersonalProxyTestResult | null>(null);
const error = ref('');
const problem = computed(() => proxyProblem(form.value));
const authHidden = computed(() => proxyAuthHidden(form.value));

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
    const res = await facebookApi.personalTestProxy(input);
    if (current()) result.value = res;
  } catch (err) {
    if (current()) error.value = (err as Error).message;
  } finally {
    testing.value = false;
  }
}

const labelCls = 'block text-[11px] font-medium text-slate-400';
const inputCls =
  'mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-xs';
</script>

<template>
  <fieldset
    :disabled="disabled"
    class="min-w-0 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 disabled:opacity-50"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <label class="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-slate-200">
        <input
          v-model="form.enabled"
          type="checkbox"
          class="h-4 w-4 cursor-pointer accent-blue-600"
        />
        <Globe class="h-4 w-4 shrink-0 text-emerald-400" />
        <span>{{ label }}</span>
      </label>
      <span class="text-[11px] text-slate-500">HTTP / HTTPS / SOCKS5</span>
    </div>

    <div v-if="form.enabled" class="mt-3 space-y-3 border-t border-slate-800/80 pt-3">
      <div>
        <label :class="labelCls" :for="`${id}-quick`"
          >Dán nhanh chuỗi Proxy (tự điền các ô bên dưới)</label
        >
        <input
          :id="`${id}-quick`"
          v-model="quick"
          type="text"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          placeholder="VD: 103.12.34.56:8080:user:pass  hoặc  socks5://user:pass@103.12.34.56:1080"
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
          <label :class="labelCls" :for="`${id}-host`">Host / IP</label>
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
          <label :class="labelCls" :for="`${id}-port`">Port</label>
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
          <label :class="labelCls" :for="`${id}-user`"
            >Username <span class="text-slate-500">(nếu có)</span></label
          >
          <input
            :id="`${id}-user`"
            v-model="form.username"
            type="text"
            spellcheck="false"
            autocomplete="off"
            autocapitalize="off"
            :placeholder="authHidden ? 'Đã lưu' : 'proxy_user'"
            :class="inputCls"
          />
        </div>
        <div>
          <label :class="labelCls" :for="`${id}-pass`"
            >Password <span class="text-slate-500">(nếu có)</span></label
          >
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

      <div class="flex flex-wrap items-center gap-2.5 text-xs">
        <button
          type="button"
          :disabled="testing || Boolean(problem) || authHidden"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:cursor-default disabled:opacity-50"
          @click="test"
        >
          <Loader2 v-if="testing" class="h-3.5 w-3.5 animate-spin" />
          <Globe v-else class="h-3.5 w-3.5" />
          Kiểm tra Proxy
        </button>
        <span v-if="result" class="text-emerald-300" role="status">
          ✓ IP {{ result.ip }}<template v-if="result.country"> · {{ result.country }}</template> ·
          {{ result.latencyMs }}ms
        </span>
        <span v-else-if="error" class="text-rose-300" role="alert">{{ error }}</span>
        <span v-else-if="problem" class="text-amber-300">{{ problem }}</span>
        <span v-else-if="authHidden" class="text-slate-400"
          >Muốn kiểm tra thì nhập lại Username và Password.</span
        >
      </div>
    </div>
  </fieldset>
</template>

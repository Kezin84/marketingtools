<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Globe, Loader2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  pcBrowserApi,
  type PcBrowserProfile,
  type PcProxyInput,
  type PcProxyTestResult,
  type PcProxyType,
} from '@/utils/pcBrowserApi';
import { isNoStart, NO_START_URL } from '@/utils/pcProfile';
import { parseQuickProxy } from '@/utils/proxyForm';

/** Thêm hoặc sửa một hồ sơ: tên, nhóm, trang mở sẵn, proxy. */
const props = defineProps<{ profile?: PcBrowserProfile | null; group?: string }>();
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const toast = useToastStore();

const GROUP_PRESETS = ['Facebook', 'TikTok', 'Instagram', 'Threads', 'Gmail', 'Chạy Ads', 'Khác'];
const URL_PRESETS = [
  { label: 'Không', url: NO_START_URL },
  { label: 'Facebook', url: 'https://www.facebook.com/' },
  { label: 'TikTok', url: 'https://www.tiktok.com/' },
  { label: 'Instagram', url: 'https://www.instagram.com/' },
  { label: 'Threads', url: 'https://www.threads.net/' },
  { label: 'Gmail', url: 'https://mail.google.com/' },
];

type ProfileProxyMode = 'none' | 'pool' | 'custom';
const editingId = props.profile?.id || '';
const formName = ref('');
const formGroup = ref('Facebook');
const formStartUrl = ref('https://www.facebook.com/');
const formNote = ref('');
const formProxyMode = ref<ProfileProxyMode>('none');
const formProxyId = ref('');
const formProxyQuick = ref('');
const formProxyType = ref<PcProxyType>('http');
const formProxyHost = ref('');
const formProxyPort = ref('');
const formProxyUser = ref('');
const formProxyPass = ref('');
const formProxyHadAuth = ref(false);
const formSaving = ref(false);
const formError = ref('');
const proxyTesting = ref(false);
const proxyResult = ref<PcProxyTestResult | null>(null);
const proxyError = ref('');

const p = props.profile;
if (p) {
  formName.value = p.name;
  formGroup.value = p.group || 'Facebook';
  formStartUrl.value = isNoStart(p.startUrl)
    ? NO_START_URL
    : p.startUrl || 'https://www.facebook.com/';
  formNote.value = p.note;
  formProxyMode.value = p.proxyId ? 'pool' : p.proxyEnabled ? 'custom' : 'none';
  formProxyId.value = p.proxyId;
  formProxyType.value = p.proxyType || 'http';
  formProxyHost.value = p.proxyHost;
  formProxyPort.value = p.proxyPort ? String(p.proxyPort) : '';
  formProxyUser.value = p.proxyUsername;
  formProxyHadAuth.value = p.proxyHasAuth;
} else {
  if (props.group) formGroup.value = props.group;
  if (store.proxies.length) formProxyMode.value = 'pool';
}

const noStart = computed(() => formStartUrl.value === NO_START_URL);

function applyQuickProxy(): void {
  const parsed = parseQuickProxy(formProxyQuick.value, formProxyType.value);
  if (!parsed) return;
  formProxyType.value = parsed.type;
  formProxyHost.value = parsed.host;
  formProxyPort.value = parsed.port;
  formProxyUser.value = parsed.username;
  formProxyPass.value = parsed.password;
  proxyResult.value = null;
  proxyError.value = '';
}

function buildCustomProxyPayload(): PcProxyInput {
  const host = formProxyHost.value.trim();
  const port = Number(formProxyPort.value);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Cần nhập đúng địa chỉ và cổng proxy.');
  }
  return {
    enabled: true,
    type: formProxyType.value,
    host,
    port,
    ...(formProxyUser.value.trim() ? { username: formProxyUser.value.trim() } : {}),
    ...(formProxyPass.value ? { password: formProxyPass.value } : {}),
  };
}

async function testFormProxy(): Promise<void> {
  proxyResult.value = null;
  proxyError.value = '';
  let proxy: PcProxyInput;
  try {
    proxy = buildCustomProxyPayload();
  } catch (err) {
    proxyError.value = (err as Error).message;
    return;
  }
  proxyTesting.value = true;
  try {
    proxyResult.value = await pcBrowserApi.testProxy(store.conn, proxy, editingId || undefined);
  } catch (err) {
    proxyError.value = (err as Error).message;
  } finally {
    proxyTesting.value = false;
  }
}

async function saveProfileForm(): Promise<void> {
  formError.value = '';
  const name = formName.value.trim();
  if (!name) {
    formError.value = 'Hãy nhập tên gợi nhớ cho hồ sơ.';
    return;
  }

  let proxyId: string | null = null;
  let proxy: PcProxyInput | null = null;
  if (formProxyMode.value === 'pool') {
    if (!formProxyId.value) {
      formError.value = 'Hãy chọn 1 proxy trong kho, hoặc chuyển sang Mạng trực tiếp.';
      return;
    }
    proxyId = formProxyId.value;
  } else if (formProxyMode.value === 'custom') {
    try {
      proxy = buildCustomProxyPayload();
    } catch (err) {
      formError.value = (err as Error).message;
      return;
    }
  }

  formSaving.value = true;
  try {
    const payload = {
      name,
      group: formGroup.value.trim() || 'Facebook',
      startUrl: formStartUrl.value.trim() || 'https://www.facebook.com/',
      note: formNote.value.trim(),
      proxyId: proxyId || '',
      proxy,
    };
    if (editingId) {
      await store.updateProfile(editingId, {
        ...payload,
        proxyId: proxyId,
      });
      toast.success('Đã cập nhật hồ sơ');
    } else {
      await store.createProfile({
        ...payload,
        proxyId: proxyId || undefined,
      });
      toast.success(`Đã tạo hồ sơ "${name}"`);
    }
    emit('close');
  } catch (err) {
    formError.value = (err as Error).message;
  } finally {
    formSaving.value = false;
  }
}
</script>

<template>
  <PageDialog
    :title="editingId ? 'Sửa hồ sơ' : 'Thêm hồ sơ'"
    sub="Mỗi hồ sơ là một máy riêng, giữ đăng nhập riêng"
    wide
    @close="emit('close')"
  >
    <form class="space-y-4" @submit.prevent="saveProfileForm">
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label class="block text-[13px] text-[#93a3b4]" for="prof-name">Tên hồ sơ</label>
          <input
            id="prof-name"
            v-model="formName"
            type="text"
            placeholder="VD: FB bán hàng 01"
            class="field mt-1.5"
          />
        </div>
        <div>
          <label class="block text-[13px] text-[#93a3b4]" for="prof-group">Nhóm</label>
          <input
            id="prof-group"
            v-model="formGroup"
            type="text"
            list="group-presets"
            placeholder="Facebook, Gmail, Công việc"
            class="field mt-1.5"
          />
          <datalist id="group-presets">
            <option
              v-for="g in [...new Set([...GROUP_PRESETS, ...store.groups])]"
              :key="g"
              :value="g"
            />
          </datalist>
        </div>
      </div>

      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="prof-url"
          >Trang mở sẵn khi bấm Mở</label
        >
        <p v-if="noStart" class="field mt-1.5 text-[#93a3b4]">
          Không mở sẵn trang nào, kịch bản sẽ tự mở
        </p>
        <input
          v-else
          id="prof-url"
          v-model="formStartUrl"
          type="text"
          spellcheck="false"
          placeholder="https://www.facebook.com/"
          class="field mt-1.5"
        />
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <button
            v-for="u in URL_PRESETS"
            :key="u.label"
            type="button"
            class="chip h-6 px-2.5 text-[11.5px]"
            :class="formStartUrl === u.url ? 'is-on' : ''"
            @click="formStartUrl = u.url"
          >
            {{ u.label }}
          </button>
        </div>
      </div>

      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="prof-note"
          >Ghi chú (không bắt buộc)</label
        >
        <input
          id="prof-note"
          v-model="formNote"
          type="text"
          placeholder="VD: Nick chính, chạy quảng cáo, proxy Viettel"
          class="field mt-1.5"
        />
      </div>

      <!-- Khối Proxy 3 chế độ -->
      <div class="space-y-3 rounded-xl bg-[#0e1621] p-3.5">
        <p class="font-semibold text-white">Mạng</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            type="button"
            class="chip"
            :class="formProxyMode === 'none' ? 'is-on' : ''"
            @click="formProxyMode = 'none'"
          >
            Mạng của PC
          </button>
          <button
            type="button"
            class="chip"
            :class="formProxyMode === 'pool' ? 'is-on' : ''"
            @click="formProxyMode = 'pool'"
          >
            Chọn trong kho proxy ({{ store.proxies.length }})
          </button>
          <button
            type="button"
            class="chip"
            :class="formProxyMode === 'custom' ? 'is-on' : ''"
            @click="formProxyMode = 'custom'"
          >
            Nhập proxy riêng
          </button>
        </div>

        <template v-if="formProxyMode === 'pool'">
          <div v-if="store.proxies.length === 0" class="text-xs text-[#93a3b4]">
            Kho proxy đang trống. Thêm ở mục Proxy, hoặc chọn Nhập proxy riêng.
          </div>
          <select v-else v-model="formProxyId" class="field bg-[#17212b]">
            <option value="">Chọn một proxy</option>
            <option v-for="px in store.proxies" :key="px.id" :value="px.id">
              {{ px.name }}, {{ px.summary }} ({{ px.assignedCount }} hồ sơ)
            </option>
          </select>
        </template>

        <template v-else-if="formProxyMode === 'custom'">
          <div>
            <label class="block text-xs text-[#93a3b4]" for="p-quick">
              Dán nhanh cả chuỗi (các ô dưới tự điền)
            </label>
            <input
              id="p-quick"
              v-model="formProxyQuick"
              type="text"
              spellcheck="false"
              autocomplete="off"
              placeholder="103.12.34.56:8080:user:pass hoặc socks5://user:pass@host:port"
              class="field mt-1.5 bg-[#17212b]"
              @input="applyQuickProxy"
            />
          </div>

          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div class="sm:col-span-3">
              <label class="block text-xs text-[#93a3b4]" for="p-type">Loại</label>
              <select id="p-type" v-model="formProxyType" class="field mt-1 bg-[#17212b]">
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
                <option value="socks5">SOCKS5</option>
              </select>
            </div>
            <div class="sm:col-span-6">
              <label class="block text-xs text-[#93a3b4]" for="p-host">Địa chỉ</label>
              <input
                id="p-host"
                v-model="formProxyHost"
                type="text"
                spellcheck="false"
                placeholder="103.12.34.56"
                class="field mt-1 bg-[#17212b]"
              />
            </div>
            <div class="sm:col-span-3">
              <label class="block text-xs text-[#93a3b4]" for="p-port">Cổng</label>
              <input
                id="p-port"
                v-model="formProxyPort"
                type="text"
                inputmode="numeric"
                placeholder="8080"
                class="field mt-1 bg-[#17212b]"
              />
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label class="block text-xs text-[#93a3b4]" for="p-user">Tên (nếu có)</label>
              <input
                id="p-user"
                v-model="formProxyUser"
                type="text"
                spellcheck="false"
                autocomplete="off"
                :placeholder="formProxyHadAuth ? 'Đã lưu' : ''"
                class="field mt-1 bg-[#17212b]"
              />
            </div>
            <div>
              <label class="block text-xs text-[#93a3b4]" for="p-pass">Mật khẩu (nếu có)</label>
              <input
                id="p-pass"
                v-model="formProxyPass"
                type="password"
                autocomplete="new-password"
                :placeholder="formProxyHadAuth ? 'Giữ nguyên nếu để trống' : '••••••'"
                class="field mt-1 bg-[#17212b]"
              />
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2.5 text-xs">
            <button type="button" class="pbtn" :disabled="proxyTesting" @click="testFormProxy">
              <Loader2 v-if="proxyTesting" class="h-4 w-4 animate-spin" />
              <Globe v-else class="h-4 w-4" />
              Thử proxy
            </button>
            <span v-if="proxyResult" class="text-[#7ee0a0]">
              Vào được, IP {{ proxyResult.ip
              }}<template v-if="proxyResult.country">, {{ proxyResult.country }}</template
              >, {{ proxyResult.latencyMs }}ms
            </span>
            <span v-else-if="proxyError" class="text-[#ffb4a8]">{{ proxyError }}</span>
          </div>
        </template>
      </div>

      <p v-if="formError" class="text-xs text-[#ffb4a8]">{{ formError }}</p>

      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="emit('close')">Huỷ</button>
        <button type="submit" class="pbtn is-main" :disabled="formSaving">
          <Loader2 v-if="formSaving" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" />
          {{ editingId ? 'Lưu thay đổi' : 'Tạo hồ sơ' }}
        </button>
      </div>
    </form>
  </PageDialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Cpu, Globe, Loader2, Shuffle } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import type { PcProxyInput, PcProxyType } from '@/utils/pcBrowserApi';
import {
  pcEmulatorApi,
  type PcEmulatorInstance,
  type PcEmulatorState,
  type PcEmulatorTargetApp,
} from '@/utils/pcEmulatorApi';
import { parseQuickProxy } from '@/utils/proxyForm';

const props = defineProps<{
  mode: 'create' | 'clone' | 'edit';
  emuState: PcEmulatorState;
  instance?: PcEmulatorInstance | null;
}>();

const emit = defineEmits<{
  close: [];
  saved: [];
}>();

const browserStore = usePcBrowserStore();
const toast = useToastStore();

const isEdit = computed(() => props.mode === 'edit' && Boolean(props.instance));
const isClone = computed(() => props.mode === 'clone' && Boolean(props.instance));
const lockedHardware = computed(() => isEdit.value && Boolean(props.instance?.running));

const title = computed(() => {
  if (isClone.value) return `Nhân bản từ "${props.instance?.name}"`;
  if (isEdit.value) return `Chỉnh sửa máy ảo "${props.instance?.name}"`;
  return 'Tạo máy ảo Android mới';
});

const name = ref(
  isClone.value
    ? `${props.instance?.name || 'Android'} - Bản sao`
    : isEdit.value
      ? props.instance?.name || ''
      : `Android ${props.emuState.instances.length + 1}`
);
const group = ref(props.instance?.group || 'Facebook');
const targetApp = ref<PcEmulatorTargetApp>(props.instance?.targetApp || 'facebook');
const note = ref(props.instance?.note || '');
const randomizeCloneDevice = ref(true);

// Thiết bị & phần cứng
const phonePresetId = ref(props.emuState.presets.phones[0]?.id || 'samsung-s23u');
const manufacturer = ref(props.instance?.device.manufacturer || 'samsung');
const model = ref(props.instance?.device.model || 'SM-S918B');
const imei = ref(props.instance?.device.imei || '');
const phoneNumber = ref(props.instance?.device.phoneNumber || '');
const resWidth = ref(props.instance?.device.resolutionWidth || 720);
const resHeight = ref(props.instance?.device.resolutionHeight || 1280);
const resDpi = ref(props.instance?.device.dpi || 320);
const cpu = ref(props.instance?.device.cpu || 2);
const memoryMb = ref(props.instance?.device.memoryMb || 2048);
const randomizeIdsOnSave = ref(false);

// Giữ mức đang dùng trong danh sách chọn dù nó không nằm trong các mức gợi ý
const resolutionOptions = computed(() => {
  const list = props.emuState.presets.resolutions;
  if (list.some((r) => r.width === resWidth.value && r.height === resHeight.value)) return list;
  return [
    {
      label: `${resWidth.value} × ${resHeight.value} (đang dùng)`,
      width: resWidth.value,
      height: resHeight.value,
      dpi: resDpi.value,
    },
    ...list,
  ];
});
const cpuChoices = computed(() => withCurrent(props.emuState.presets.cpuOptions, cpu.value));
const memoryChoices = computed(() =>
  withCurrent(props.emuState.presets.memoryOptions, memoryMb.value)
);

function withCurrent(list: number[], current: number): number[] {
  return list.includes(current) ? list : [...list, current].sort((a, b) => a - b);
}

function deviceForm() {
  return {
    manufacturer: manufacturer.value.trim(),
    model: model.value.trim(),
    imei: imei.value.trim(),
    phoneNumber: phoneNumber.value.trim(),
    resolutionWidth: resWidth.value,
    resolutionHeight: resHeight.value,
    dpi: resDpi.value,
    cpu: cpu.value,
    memoryMb: memoryMb.value,
  };
}
const deviceAtOpen = JSON.stringify(deviceForm());

/** Chỉ sửa tên/nhóm/proxy thì không gửi phần thiết bị, để máy ảo giữ nguyên kiểu máy và IMEI */
function changedDevice() {
  if (lockedHardware.value) return {};
  const now = deviceForm();
  if (JSON.stringify(now) === deviceAtOpen && !randomizeIdsOnSave.value) return {};
  return { device: now, randomizeIds: randomizeIdsOnSave.value };
}

// Proxy
const proxyMode = ref<'none' | 'pool' | 'custom'>(
  props.instance?.proxyId ? 'pool' : props.instance?.proxyEnabled ? 'custom' : 'none'
);
const proxyId = ref(props.instance?.proxyId || '');
const proxyQuick = ref('');
const proxyType = ref<PcProxyType>((props.instance?.proxyType as PcProxyType) || 'http');
const proxyHost = ref(props.instance?.proxyHost || '');
const proxyPort = ref(props.instance?.proxyPort || 8080);
const proxyUser = ref(props.instance?.proxyUsername || '');
const proxyPass = ref('');

const saving = ref(false);
const error = ref('');

function applyPhonePreset(id: string): void {
  phonePresetId.value = id;
  const preset = props.emuState.presets.phones.find((p) => p.id === id);
  if (!preset) return;
  manufacturer.value = preset.manufacturer;
  model.value = preset.model;
  imei.value = '';
  randomizeIdsOnSave.value = true;
}

function pickRandomPhone(): void {
  const list = props.emuState.presets.phones;
  if (!list.length) return;
  const pick = list[Math.floor(Math.random() * list.length)]!;
  applyPhonePreset(pick.id);
}

function applyResolution(w: number, h: number, d: number): void {
  resWidth.value = w;
  resHeight.value = h;
  resDpi.value = d;
}

function onResolutionChange(e: Event): void {
  const val = (e.target as HTMLSelectElement).value;
  const sel = resolutionOptions.value.find((r) => `${r.width}x${r.height}` === val);
  if (sel) applyResolution(sel.width, sel.height, sel.dpi);
}

function onQuickProxyChange(): void {
  const parsed = parseQuickProxy(proxyQuick.value, proxyType.value);
  if (!parsed) return;
  proxyType.value = parsed.type;
  proxyHost.value = parsed.host;
  proxyPort.value = Number(parsed.port);
  proxyUser.value = parsed.username || '';
  proxyPass.value = parsed.password || '';
}

function buildProxyPayload(): { proxyId?: string | null; proxy?: PcProxyInput | null } {
  if (proxyMode.value === 'none') {
    return { proxyId: null, proxy: null };
  }
  if (proxyMode.value === 'pool') {
    if (!proxyId.value) throw new Error('Hãy chọn một Proxy trong Kho Proxy');
    return { proxyId: proxyId.value, proxy: null };
  }
  if (!proxyHost.value.trim() || !proxyPort.value) {
    throw new Error('Hãy nhập đầy đủ địa chỉ và cổng Proxy');
  }
  return {
    proxyId: null,
    proxy: {
      enabled: true,
      type: proxyType.value,
      host: proxyHost.value.trim(),
      port: Number(proxyPort.value),
      ...(proxyUser.value.trim() ? { username: proxyUser.value.trim() } : {}),
      ...(proxyPass.value ? { password: proxyPass.value } : {}),
    },
  };
}

async function submit(): Promise<void> {
  if (saving.value) return;
  if (!name.value.trim()) {
    error.value = 'Hãy nhập tên cho máy ảo Android.';
    return;
  }

  saving.value = true;
  error.value = '';
  try {
    const proxyPayload = buildProxyPayload();

    if (props.mode === 'create') {
      await pcEmulatorApi.createInstance(browserStore.conn, {
        name: name.value.trim(),
        group: group.value,
        note: note.value.trim(),
        targetApp: targetApp.value,
        presetId: phonePresetId.value,
        ...(proxyPayload.proxyId ? { proxyId: proxyPayload.proxyId } : {}),
        ...(proxyPayload.proxy ? { proxy: proxyPayload.proxy } : {}),
        device: {
          manufacturer: manufacturer.value.trim(),
          model: model.value.trim(),
          ...(imei.value.trim() ? { imei: imei.value.trim() } : {}),
          ...(phoneNumber.value.trim() ? { phoneNumber: phoneNumber.value.trim() } : {}),
          resolutionWidth: resWidth.value,
          resolutionHeight: resHeight.value,
          dpi: resDpi.value,
          cpu: cpu.value,
          memoryMb: memoryMb.value,
        },
      });
      toast.success(`Đã tạo máy ảo "${name.value.trim()}"`);
    } else if (props.mode === 'clone' && props.instance) {
      await pcEmulatorApi.cloneInstance(browserStore.conn, props.instance.index, {
        name: name.value.trim(),
        group: group.value,
        note: note.value.trim(),
        targetApp: targetApp.value,
        randomizeDevice: randomizeCloneDevice.value,
        presetId: phonePresetId.value,
        proxyId: proxyPayload.proxyId,
        proxy: proxyPayload.proxy,
      });
      toast.success(`Đã nhân bản máy ảo "${name.value.trim()}"`);
    } else if (props.mode === 'edit' && props.instance) {
      await pcEmulatorApi.updateInstance(browserStore.conn, props.instance.index, {
        name: name.value.trim(),
        group: group.value,
        note: note.value.trim(),
        targetApp: targetApp.value,
        proxyId: proxyPayload.proxyId,
        proxy: proxyPayload.proxy,
        ...changedDevice(),
      });
      toast.success(`Đã lưu thay đổi cho "${name.value.trim()}"`);
    }

    emit('saved');
    emit('close');
  } catch (err) {
    error.value = (err as Error).message || 'Không lưu được cấu hình máy ảo.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <PageDialog :title="title" wide @close="!saving && emit('close')">
    <form class="space-y-4" @submit.prevent="submit">
      <!-- Thông tin cơ bản -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Tên máy ảo</label>
          <input v-model="name" type="text" class="field mt-1" placeholder="VD: FB Nuôi 01" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Nhóm</label>
          <select v-model="group" class="field mt-1">
            <option v-for="g in emuState.presets.groups" :key="g" :value="g">{{ g }}</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Ứng dụng chính (khi tự lướt)</label>
          <select v-model="targetApp" class="field mt-1">
            <option v-for="a in emuState.presets.apps" :key="a.id" :value="a.id">
              {{ a.label }}
            </option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Ghi chú</label>
          <input v-model="note" type="text" class="field mt-1" placeholder="Tài khoản, sim, mục đích..." />
        </div>
      </div>

      <!-- Proxy (dùng chung Kho Proxy) -->
      <div class="space-y-2.5 rounded-xl bg-[#0e1621] p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="flex items-center gap-1.5 text-[13px] font-semibold text-white">
            <Globe class="h-4 w-4 text-sky-300" />
            Proxy cho máy ảo Android
          </p>
          <div class="flex gap-1.5">
            <button
              type="button"
              class="chip"
              :class="proxyMode === 'none' && 'is-on'"
              @click="proxyMode = 'none'"
            >
              Mạng máy tính
            </button>
            <button
              type="button"
              class="chip"
              :class="proxyMode === 'pool' && 'is-on'"
              @click="proxyMode = 'pool'"
            >
              Kho Proxy ({{ browserStore.proxies.length }})
            </button>
            <button
              type="button"
              class="chip"
              :class="proxyMode === 'custom' && 'is-on'"
              @click="proxyMode = 'custom'"
            >
              Nhập riêng
            </button>
          </div>
        </div>

        <p class="text-[11.5px] text-[#93a3b4]">
          Hỗ trợ đầy đủ HTTP / HTTPS / SOCKS5 (kể cả có tài khoản & mật khẩu) qua cầu nối nội bộ — không cần cài app ngoài trong Android.
        </p>

        <div v-if="proxyMode === 'pool'">
          <select v-model="proxyId" class="field text-xs">
            <option value="">— Chọn proxy trong Kho Proxy —</option>
            <option v-for="px in browserStore.proxies" :key="px.id" :value="px.id">
              {{ px.name }} ({{ px.summary }}) · đang gắn {{ px.assignedCount }}
            </option>
          </select>
        </div>

        <div v-else-if="proxyMode === 'custom'" class="space-y-2">
          <input
            v-model="proxyQuick"
            type="text"
            class="field text-xs"
            placeholder="Dán nhanh: ip:port:user:pass hoặc socks5://user:pass@ip:port"
            @input="onQuickProxyChange"
          />
          <div class="grid grid-cols-3 gap-2">
            <select v-model="proxyType" class="field text-xs">
              <option value="http">HTTP</option>
              <option value="https">HTTPS</option>
              <option value="socks5">SOCKS5</option>
            </select>
            <input v-model="proxyHost" type="text" class="field text-xs" placeholder="Host / IP" />
            <input v-model.number="proxyPort" type="number" class="field text-xs" placeholder="Cổng" />
          </div>
          <div class="grid grid-cols-2 gap-2">
            <input v-model="proxyUser" type="text" class="field text-xs" placeholder="Tài khoản (nếu có)" />
            <input v-model="proxyPass" type="password" class="field text-xs" placeholder="Mật khẩu (để trống = giữ cũ)" />
          </div>
        </div>
      </div>

      <!-- Clone option -->
      <div
        v-if="isClone"
        class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3"
      >
        <div class="min-w-0 flex-1">
          <p class="text-[13px] font-semibold text-white">
            Đổi mới IMEI, Android ID, MAC & Model máy (khuyên bật)
          </p>
          <p class="text-xs text-[#93a3b4]">
            Giúp máy sao có danh tính phần cứng hoàn toàn độc lập với máy gốc, vẫn giữ nguyên app đã cài.
          </p>
        </div>
        <SwitchToggle v-model="randomizeCloneDevice" label="Đổi mới thiết bị khi nhân bản" />
      </div>

      <!-- Thiết bị & phần cứng -->
      <div v-if="!isClone" class="space-y-3 rounded-xl bg-[#0e1621] p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="flex items-center gap-1.5 text-[13px] font-semibold text-white">
            <Cpu class="h-4 w-4 text-sky-300" />
            Cấu hình điện thoại ảo & phần cứng
          </p>
          <button
            v-if="!lockedHardware"
            type="button"
            class="chip"
            @click="pickRandomPhone"
          >
            <Shuffle class="h-3.5 w-3.5" />
            Đổi ngẫu nhiên điện thoại
          </button>
        </div>

        <p v-if="lockedHardware" class="text-xs text-amber-300">
          Máy ảo đang chạy — chỉ sửa được tên, nhóm, ứng dụng và Proxy. Muốn đổi Model / IMEI / CPU / RAM, hãy tắt máy ảo trước.
        </p>

        <template v-else>
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label class="block text-[11.5px] text-[#93a3b4]">Mẫu điện thoại có sẵn</label>
              <select
                :value="phonePresetId"
                class="field mt-1 text-xs"
                @change="applyPhonePreset(($event.target as HTMLSelectElement).value)"
              >
                <option v-for="ph in emuState.presets.phones" :key="ph.id" :value="ph.id">
                  {{ ph.label }} ({{ ph.model }})
                </option>
              </select>
            </div>
            <div>
              <label class="block text-[11.5px] text-[#93a3b4]">Độ phân giải</label>
              <select
                class="field mt-1 text-xs"
                :value="`${resWidth}x${resHeight}`"
                @change="onResolutionChange"
              >
                <option
                  v-for="r in resolutionOptions"
                  :key="r.label"
                  :value="`${r.width}x${r.height}`"
                >
                  {{ r.label }}
                </option>
              </select>
            </div>
            <div>
              <label class="block text-[11.5px] text-[#93a3b4]">Hãng sản xuất</label>
              <input v-model="manufacturer" type="text" class="field mt-1 text-xs" />
            </div>
            <div>
              <label class="block text-[11.5px] text-[#93a3b4]">Mã máy (Model)</label>
              <input v-model="model" type="text" class="field mt-1 text-xs" />
            </div>
            <div>
              <label class="block text-[11.5px] text-[#93a3b4]">IMEI (để trống = tự sinh chuẩn Luhn)</label>
              <input v-model="imei" type="text" class="field mt-1 font-mono text-xs" placeholder="Tự sinh 15 số..." />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[11.5px] text-[#93a3b4]">CPU (nhân)</label>
                <select v-model.number="cpu" class="field mt-1 text-xs">
                  <option v-for="c in cpuChoices" :key="c" :value="c">
                    {{ c }} nhân
                  </option>
                </select>
              </div>
              <div>
                <label class="block text-[11.5px] text-[#93a3b4]">RAM</label>
                <select v-model.number="memoryMb" class="field mt-1 text-xs">
                  <option v-for="m in memoryChoices" :key="m" :value="m">
                    {{ m / 1024 }} GB
                  </option>
                </select>
              </div>
            </div>
          </div>
        </template>
      </div>

      <p v-if="error" role="alert" class="rounded-xl bg-rose-500/12 p-3 text-xs text-rose-200">
        {{ error }}
      </p>

      <div class="flex justify-end gap-2 pt-1">
        <button type="button" class="pbtn" :disabled="saving" @click="emit('close')">Hủy</button>
        <button type="submit" class="pbtn is-main" :disabled="saving">
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" />
          {{
            saving
              ? isClone
                ? 'Đang nhân bản...'
                : 'Đang lưu...'
              : isClone
                ? 'Nhân bản ngay'
                : isEdit
                  ? 'Lưu thay đổi'
                  : 'Tạo máy ảo'
          }}
        </button>
      </div>
    </form>
  </PageDialog>
</template>

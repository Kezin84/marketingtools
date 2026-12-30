<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cookie,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Monitor,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Settings2,
  Sliders,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  DEFAULT_PC_BROWSER_URL,
  pcBrowserApi,
  type PcBrowserProfile,
  type PcProfileStatus,
  type PcProxyInput,
  type PcProxyTestResult,
  type PcProxyType,
  type PcSurfSettings,
} from '@/utils/pcBrowserApi';
import { parseQuickProxy } from '@/utils/proxyForm';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const store = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

onMounted(() => store.setViewing(true));
onBeforeUnmount(() => store.setViewing(false));

type TabId = 'profiles' | 'settings' | 'logs';
const activeTab = ref<TabId>('profiles');
const tabs = computed(() => [
  { id: 'profiles', label: 'Hồ sơ nick', icon: Users, count: store.profiles.length || undefined },
  { id: 'settings', label: 'Cấu hình lướt', icon: Sliders },
  { id: 'logs', label: 'Nhật ký', icon: ScrollText, count: store.logs.length || undefined },
]);

// ---- Kết nối Trạm PC ----
const connOpen = ref(false);
const connUrl = ref(store.conn.url || DEFAULT_PC_BROWSER_URL);
const connToken = ref(store.conn.token || '');
const connBusy = ref(false);
const connErr = ref('');
const quickToken = ref(store.conn.token || '');

function openConnDialog(): void {
  connUrl.value = store.conn.url || DEFAULT_PC_BROWSER_URL;
  connToken.value = store.conn.token || '';
  connErr.value = '';
  connOpen.value = true;
}

async function saveConnection(urlVal = connUrl.value, tokenVal = connToken.value): Promise<void> {
  connBusy.value = true;
  connErr.value = '';
  try {
    const ok = await store.updateConnection({
      url: urlVal.trim() || DEFAULT_PC_BROWSER_URL,
      token: tokenVal.trim(),
    });
    if (ok) {
      connOpen.value = false;
      toast.success('Đã kết nối Trạm trình duyệt ảo trên máy tính');
    } else {
      connErr.value = store.error || 'Chưa kết nối được Trạm PC';
    }
  } finally {
    connBusy.value = false;
  }
}

// ---- Chọn nhiều nick để lướt ----
const selectedIds = ref<string[]>([]);
const selectedSet = computed(() => new Set(selectedIds.value));

watch(
  () => store.profiles.map((p) => p.id),
  (ids) => {
    const valid = new Set(ids);
    selectedIds.value = selectedIds.value.filter((id) => valid.has(id));
  }
);

function togglePick(id: string): void {
  if (selectedSet.value.has(id)) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id);
  } else {
    selectedIds.value = [...selectedIds.value, id];
  }
}

const allPicked = computed(
  () => store.profiles.length > 0 && store.profiles.every((p) => selectedSet.value.has(p.id))
);

function togglePickAll(): void {
  selectedIds.value = allPicked.value ? [] : store.profiles.map((p) => p.id);
}

// ---- Điều khiển chạy lướt ----
const runBusy = ref(false);

async function startSurf(ids?: string[]): Promise<void> {
  runBusy.value = true;
  try {
    const res = await store.startRun(ids);
    if (res.queued > 0) {
      toast.success(`Đã bắt đầu xếp ${res.queued} nick lướt bảng tin`);
      if (res.skipped.length > 0) {
        toast.info(`Bỏ qua: ${res.skipped.join(', ')}`);
      }
    } else if (res.skipped.length > 0) {
      toast.error(`Chưa chạy được: ${res.skipped.join(', ')}`);
    } else {
      toast.error('Chưa có nick nào được bật để lướt');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    runBusy.value = false;
  }
}

async function togglePause(): Promise<void> {
  runBusy.value = true;
  try {
    if (store.paused) {
      await store.resumeRun();
      toast.success('Đã tiếp tục lướt bảng tin');
    } else {
      await store.pauseRun();
      toast.info('Đã tạm dừng lướt bảng tin');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    runBusy.value = false;
  }
}

async function stopAll(): Promise<void> {
  runBusy.value = true;
  try {
    await store.stopRun();
    toast.info('Đã gửi lệnh dừng tất cả lượt lướt');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    runBusy.value = false;
  }
}

// ---- Thao tác từng hồ sơ ----
const busyProfileId = ref('');

async function openManual(p: PcBrowserProfile): Promise<void> {
  busyProfileId.value = p.id;
  try {
    await store.openManual(p.id);
    toast.success(`Đã mở cửa sổ trình duyệt cho "${p.name}" trên máy tính`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyProfileId.value = '';
  }
}

async function closeBrowser(p: PcBrowserProfile): Promise<void> {
  busyProfileId.value = p.id;
  try {
    await store.closeProfile(p.id);
    toast.info(`Đã đóng trình duyệt của "${p.name}"`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyProfileId.value = '';
  }
}

async function toggleEnabled(p: PcBrowserProfile, next: boolean): Promise<void> {
  try {
    await store.updateProfile(p.id, { enabled: next });
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function removeProfile(p: PcBrowserProfile): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xóa hồ sơ "${p.name}"?`,
    message:
      'Thư mục trình duyệt và phiên đăng nhập Facebook của nick này trên máy tính sẽ bị xóa sạch.',
    confirmText: 'Xóa hồ sơ',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await store.deleteProfile(p.id);
    toast.success(`Đã xóa hồ sơ "${p.name}"`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// ---- Dialog Thêm / Sửa hồ sơ ----
const editOpen = ref(false);
const editingId = ref('');
const formName = ref('');
const formNote = ref('');
const formEnabled = ref(true);
const formProxyEnabled = ref(false);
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

function openCreateProfile(): void {
  editingId.value = '';
  formName.value = '';
  formNote.value = '';
  formEnabled.value = true;
  formProxyEnabled.value = false;
  formProxyQuick.value = '';
  formProxyType.value = 'http';
  formProxyHost.value = '';
  formProxyPort.value = '';
  formProxyUser.value = '';
  formProxyPass.value = '';
  formProxyHadAuth.value = false;
  formError.value = '';
  proxyResult.value = null;
  proxyError.value = '';
  editOpen.value = true;
}

function openEditProfile(p: PcBrowserProfile): void {
  editingId.value = p.id;
  formName.value = p.name;
  formNote.value = p.note;
  formEnabled.value = p.enabled;
  formProxyEnabled.value = p.proxyEnabled;
  formProxyQuick.value = '';
  formProxyType.value = (p.proxyType || 'http') as PcProxyType;
  formProxyHost.value = p.proxyHost || '';
  formProxyPort.value = p.proxyPort ? String(p.proxyPort) : '';
  formProxyUser.value = p.proxyUsername || '';
  formProxyPass.value = '';
  formProxyHadAuth.value = p.proxyHasAuth;
  formError.value = '';
  proxyResult.value = null;
  proxyError.value = '';
  editOpen.value = true;
}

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

function buildProxyPayload(): PcProxyInput | null {
  if (!formProxyEnabled.value) return null;
  const host = formProxyHost.value.trim();
  const port = Number(formProxyPort.value);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Cần nhập đúng địa chỉ và cổng proxy, hoặc tắt proxy.');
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
  let proxy: PcProxyInput | null;
  try {
    proxy = buildProxyPayload();
  } catch (err) {
    proxyError.value = (err as Error).message;
    return;
  }
  if (!proxy) return;
  proxyTesting.value = true;
  try {
    proxyResult.value = await pcBrowserApi.testProxy(store.conn, proxy, editingId.value || undefined);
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
    formError.value = 'Hãy nhập tên gợi nhớ cho hồ sơ nick.';
    return;
  }
  let proxy: PcProxyInput | null;
  try {
    proxy = buildProxyPayload();
  } catch (err) {
    formError.value = (err as Error).message;
    return;
  }

  formSaving.value = true;
  try {
    if (editingId.value) {
      await store.updateProfile(editingId.value, {
        name,
        note: formNote.value.trim(),
        enabled: formEnabled.value,
        proxy,
      });
      toast.success('Đã cập nhật hồ sơ nick');
    } else {
      await store.createProfile({
        name,
        note: formNote.value.trim(),
        enabled: formEnabled.value,
        proxy,
      });
      toast.success(`Đã tạo hồ sơ "${name}". Bấm "Mở tay" hoặc "Nạp cookie" để đăng nhập Facebook.`);
    }
    editOpen.value = false;
  } catch (err) {
    formError.value = (err as Error).message;
  } finally {
    formSaving.value = false;
  }
}

// ---- Dialog Nạp cookie ----
const cookieOpen = ref(false);
const cookieProfile = ref<PcBrowserProfile | null>(null);
const cookieText = ref('');
const cookieBusy = ref(false);
const cookieErr = ref('');

function openCookieDialog(p: PcBrowserProfile): void {
  cookieProfile.value = p;
  cookieText.value = '';
  cookieErr.value = '';
  cookieOpen.value = true;
}

async function submitCookies(): Promise<void> {
  if (!cookieProfile.value) return;
  if (!cookieText.value.trim()) {
    cookieErr.value = 'Hãy dán chuỗi cookie Facebook vào ô bên trên.';
    return;
  }
  cookieBusy.value = true;
  cookieErr.value = '';
  try {
    const res = await store.importCookies(cookieProfile.value.id, cookieText.value);
    cookieOpen.value = false;
    if (res.status === 'ready') {
      toast.success(res.message);
    } else {
      toast.error(res.message);
    }
  } catch (err) {
    cookieErr.value = (err as Error).message;
  } finally {
    cookieBusy.value = false;
  }
}

// ---- Cấu hình lướt ----
const draft = ref<PcSurfSettings | null>(null);
const settingsDirty = ref(false);
const settingsSaving = ref(false);

watch(
  () => store.settings,
  (val) => {
    if (!val) return;
    if (!draft.value || !settingsDirty.value) {
      draft.value = { ...val };
    }
  },
  { immediate: true }
);

function patchDraft<K extends keyof PcSurfSettings>(key: K, value: PcSurfSettings[K]): void {
  if (!draft.value) return;
  draft.value[key] = value;
  settingsDirty.value = true;
}

async function saveSettings(): Promise<void> {
  if (!draft.value) return;
  settingsSaving.value = true;
  try {
    await store.saveSettings(draft.value);
    settingsDirty.value = false;
    toast.success('Đã lưu cấu hình lướt bảng tin');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    settingsSaving.value = false;
  }
}

async function toggleHeadlessQuick(): Promise<void> {
  if (!store.settings) return;
  try {
    const next = !store.settings.headless;
    await store.saveSettings({ headless: next });
    if (draft.value && !settingsDirty.value) draft.value.headless = next;
    toast.info(next ? 'Đã chuyển sang Chạy ẩn (ngầm)' : 'Đã chuyển sang Hiện cửa sổ trình duyệt');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// ---- Nhật ký ----
const logFilter = ref('all');
const filteredLogs = computed(() =>
  logFilter.value === 'all'
    ? store.logs
    : store.logs.filter((l) => l.profileId === logFilter.value)
);

async function clearAllLogs(): Promise<void> {
  try {
    await store.clearLogs();
    toast.info('Đã xóa nhật ký');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// ---- Tải Camoufox nếu chưa cài ----
const installingCamoufox = ref(false);
async function triggerInstallCamoufox(): Promise<void> {
  installingCamoufox.value = true;
  try {
    await store.setupCamoufox();
    toast.info('Máy tính đang tải lõi Camoufox (~100 MB), chờ khoảng 1–2 phút nhé');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    installingCamoufox.value = false;
  }
}

// ---- Hiển thị trạng thái ----
const STATUS_META: Record<PcProfileStatus, { label: string; cls: string }> = {
  new: { label: 'Chưa đăng nhập', cls: 'bg-white/10 text-slate-300' },
  ready: { label: 'Sẵn sàng', cls: 'bg-emerald-500/20 text-[#7ee0a0]' },
  queued: { label: 'Chờ lượt', cls: 'bg-amber-500/20 text-[#ffc857]' },
  surfing: { label: 'Đang lướt', cls: 'bg-sky-500/25 text-sky-300' },
  manual: { label: 'Đang mở tay', cls: 'bg-cyan-500/20 text-cyan-200' },
  login_required: { label: 'Cần đăng nhập lại', cls: 'bg-amber-500/20 text-[#ffc857]' },
  checkpoint: { label: 'Bị xác minh (CP)', cls: 'bg-rose-500/25 text-[#ffb4a8]' },
  error: { label: 'Gặp lỗi', cls: 'bg-rose-500/25 text-[#ffb4a8]' },
};

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function progressPct(p: PcBrowserProfile): number {
  if (!p.live || p.live.mode !== 'surf' || !p.live.targetSec) return 0;
  return Math.min(100, Math.round((p.live.elapsedSec / p.live.targetSec) * 100));
}

const pageSub = computed(() => {
  if (store.status === 'online' && store.state) {
    const sys = store.state.system;
    const parts = [
      `Trạm PC đã nối`,
      `RAM trống ${sys.freeRamGb}/${sys.totalRamGb} GB`,
      store.activeCount > 0
        ? `Đang lướt ${store.activeCount}/${store.state.settings.concurrency} cửa sổ`
        : `${store.profiles.length} hồ sơ`,
    ];
    return parts.join(' · ');
  }
  if (store.status === 'needs_token') return 'Trạm PC đang bật · Cần nhập mã kết nối';
  return 'Chạy trên máy tính khi bật máy · Không ảnh hưởng điện thoại';
});

const isProfileActive = (p: PcBrowserProfile): boolean =>
  p.status === 'surfing' || p.status === 'manual' || p.status === 'queued';
</script>

<template>
  <PageWide title="Trình duyệt ảo (PC)" :sub="pageSub">
    <template #tabs>
      <SegTabs v-model="activeTab" :tabs="tabs" label="Mục trình duyệt ảo" scroll />
    </template>

    <template #actions>
      <button
        type="button"
        class="pbtn max-sm:px-2.5"
        :title="store.status === 'online' ? 'Cài đặt kết nối Trạm PC' : 'Kết nối Trạm PC'"
        @click="openConnDialog"
      >
        <span
          class="h-2.5 w-2.5 shrink-0 rounded-full"
          :class="
            store.status === 'online'
              ? 'bg-[#7ee0a0]'
              : store.status === 'needs_token'
                ? 'bg-[#ffc857]'
                : 'bg-slate-500'
          "
        />
        <span class="hidden sm:inline">{{
          store.status === 'online'
            ? 'PC đã nối'
            : store.status === 'needs_token'
              ? 'Nhập mã PC'
              : 'PC chưa bật'
        }}</span>
        <Settings2 class="h-4 w-4 sm:hidden" />
      </button>
      <button
        type="button"
        class="icon-btn"
        title="Làm mới trạng thái"
        aria-label="Làm mới trạng thái"
        :disabled="store.loading"
        @click="store.refresh(false)"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="store.loading ? 'animate-spin' : ''" />
      </button>
    </template>

    <div class="min-h-0 flex-1 overflow-y-auto px-3 py-4 lg:px-6 lg:py-5">
      <div class="mx-auto max-w-5xl space-y-4">
        <!-- Trạng thái chưa kết nối hoặc cần mã -->
        <div
          v-if="store.status === 'needs_token'"
          class="pcard border border-amber-400/25 bg-[#1a2530]"
        >
          <div class="flex items-start gap-3">
            <KeyRound class="mt-0.5 h-5 w-5 shrink-0 text-[#ffc857]" />
            <div class="min-w-0 flex-1 space-y-3">
              <div>
                <h2 class="text-[15px] font-bold text-white">
                  Trạm PC đang bật — nhập Mã kết nối 1 lần là xong
                </h2>
                <p class="mt-1 text-[13px] text-[#93a3b4]">
                  Copy dòng <strong>Ma ket noi</strong> đang hiện trên cửa sổ màu đen ở máy tính rồi
                  dán vào ô dưới đây.
                </p>
              </div>
              <form
                class="flex flex-col gap-2 sm:flex-row"
                @submit.prevent="saveConnection(store.conn.url, quickToken)"
              >
                <input
                  v-model="quickToken"
                  type="text"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="Dán mã kết nối (32 ký tự)..."
                  class="field flex-1"
                />
                <button type="submit" class="pbtn is-main" :disabled="connBusy || !quickToken.trim()">
                  <Loader2 v-if="connBusy" class="h-4 w-4 animate-spin" />
                  <Check v-else class="h-4 w-4" />
                  Kết nối ngay
                </button>
              </form>
              <p v-if="connErr" class="text-xs text-[#ffb4a8]">{{ connErr }}</p>
            </div>
          </div>
        </div>

        <div
          v-else-if="store.status !== 'online'"
          class="pcard border border-white/10"
        >
          <div class="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/8 text-sky-300"
            >
              <Monitor class="h-6 w-6" />
            </div>
            <div class="min-w-0 flex-1 space-y-2.5">
              <h2 class="text-[15.5px] font-bold text-white">
                Trạm trình duyệt ảo trên máy tính đang tắt
              </h2>
              <p class="text-[13.5px] leading-relaxed text-[#9fb0c2]">
                Phần này chỉ chạy trên máy tính Windows khi anh bật máy để lướt bảng tin nuôi nick
                bằng trình duyệt thật (<strong>Camoufox</strong>). Tắt máy đi không ảnh hưởng gì tới
                worker trên điện thoại.
              </p>
              <ol class="list-decimal space-y-1.5 pl-5 text-[13.5px] text-slate-200">
                <li>
                  Mở thư mục <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">C:\marketingtool\pc-browser</code> và bấm đúp file
                  <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">bat-trinh-duyet-ao.bat</code>.
                </li>
                <li>
                  Copy <strong>Mã kết nối</strong> hiện trên cửa sổ đen (chỉ cần nhập 1 lần).
                </li>
                <li>
                  Nếu trình duyệt Chrome/Edge hiện thông báo hỏi quyền kết nối mạng nội bộ, bấm
                  <strong>Cho phép</strong>.
                </li>
              </ol>
              <div class="flex flex-wrap items-center gap-2 pt-1">
                <button type="button" class="pbtn is-main" :disabled="store.loading" @click="store.refresh(false)">
                  <RefreshCw class="h-4 w-4" :class="store.loading ? 'animate-spin' : ''" />
                  Kiểm tra lại
                </button>
                <button type="button" class="pbtn" @click="openConnDialog">
                  <KeyRound class="h-4 w-4" />
                  Nhập địa chỉ / Mã kết nối
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Cảnh báo chưa tải lõi Camoufox -->
        <div
          v-if="store.status === 'online' && store.state && !store.state.camoufoxInstalled"
          class="pcard border border-amber-400/30 bg-amber-500/10"
        >
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-start gap-2.5">
              <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0 text-[#ffc857]" />
              <div>
                <p class="font-semibold text-white">Máy tính chưa tải lõi trình duyệt Camoufox</p>
                <p class="text-xs text-[#c7d3e0]">
                  Tải 1 lần duy nhất (~100 MB) để mở được trình duyệt chống lộ dấu vết.
                </p>
              </div>
            </div>
            <button
              type="button"
              class="pbtn is-main"
              :disabled="installingCamoufox || store.state.camoufoxInstalling"
              @click="triggerInstallCamoufox"
            >
              <Loader2
                v-if="installingCamoufox || store.state.camoufoxInstalling"
                class="h-4 w-4 animate-spin"
              />
              <Download v-else class="h-4 w-4" />
              {{ store.state.camoufoxInstalling ? 'Đang tải lõi...' : 'Tải lõi Camoufox' }}
            </button>
          </div>
        </div>

        <!-- ==================== TAB 1: HỒ SƠ NICK ==================== -->
        <template v-if="store.status === 'online' && store.state && activeTab === 'profiles'">
          <!-- Thanh trạng thái nhanh & nút điều khiển -->
          <div class="pcard space-y-3">
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span class="chip is-on">
                Đang lướt {{ store.activeCount }}/{{ store.state.settings.concurrency }} cửa sổ
              </span>
              <span v-if="store.queuedCount > 0" class="chip">
                Đang chờ {{ store.queuedCount }} nick
              </span>
              <span v-if="store.manualCount > 0" class="chip">
                Đang mở tay {{ store.manualCount }}
              </span>
              <button
                type="button"
                class="chip"
                title="Bấm để đổi nhanh giữa Hiện cửa sổ và Chạy ẩn"
                @click="toggleHeadlessQuick"
              >
                <EyeOff v-if="store.state.settings.headless" class="h-3.5 w-3.5" />
                <Eye v-else class="h-3.5 w-3.5" />
                {{ store.state.settings.headless ? 'Chạy ẩn (ngầm)' : 'Hiện cửa sổ' }}
              </button>
              <button type="button" class="chip" @click="activeTab = 'settings'">
                Lướt {{ store.state.settings.minMinutes }}–{{ store.state.settings.maxMinutes }} phút
                · {{ store.state.settings.likeEnabled ? `Thả tối đa ${store.state.settings.maxLikesPerSession} Like` : 'Chỉ đọc' }}
              </button>
              <span v-if="store.state.settings.autoScheduleEnabled" class="chip text-[#7ee0a0]">
                Tự động {{ store.state.settings.scheduleStartHour }}h–{{ store.state.settings.scheduleEndHour }}h
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button
                v-if="store.profiles.length > 0"
                type="button"
                class="pbtn"
                @click="togglePickAll"
              >
                <CheckCircle2 class="h-4 w-4" :class="allPicked ? 'text-(--chat-tick)' : 'opacity-60'" />
                {{ allPicked ? 'Bỏ chọn hết' : `Chọn tất cả (${store.profiles.length})` }}
              </button>

              <button
                type="button"
                class="pbtn is-main"
                :disabled="runBusy || store.profiles.length === 0 || !store.state.camoufoxInstalled"
                @click="startSurf(selectedIds.length > 0 ? selectedIds : undefined)"
              >
                <Loader2 v-if="runBusy" class="h-4 w-4 animate-spin" />
                <Play v-else class="h-4 w-4" />
                {{
                  selectedIds.length > 0
                    ? `Lướt ${selectedIds.length} nick đã chọn`
                    : 'Lướt tất cả nick đang bật'
                }}
              </button>

              <button
                v-if="store.isBusy"
                type="button"
                class="pbtn"
                :disabled="runBusy"
                @click="togglePause"
              >
                <Play v-if="store.paused" class="h-4 w-4" />
                <Pause v-else class="h-4 w-4" />
                {{ store.paused ? 'Tiếp tục' : 'Tạm dừng' }}
              </button>

              <button
                v-if="store.isBusy"
                type="button"
                class="pbtn is-bad"
                :disabled="runBusy"
                @click="stopAll"
              >
                <Square class="h-4 w-4" />
                Dừng hẳn
              </button>

              <button type="button" class="pbtn sm:ml-auto" @click="openCreateProfile">
                <Plus class="h-4 w-4" />
                Thêm hồ sơ nick
              </button>
            </div>
          </div>

          <!-- Danh sách rỗng -->
          <div v-if="store.profiles.length === 0" class="pcard py-10 text-center">
            <Monitor class="mx-auto h-10 w-10 text-slate-500" />
            <h3 class="mt-3 text-[15px] font-bold text-white">Chưa có hồ sơ trình duyệt nào</h3>
            <p class="mx-auto mt-1 max-w-md text-[13.5px] text-[#93a3b4]">
              Mỗi hồ sơ là 1 máy ảo trình duyệt Camoufox riêng biệt, giữ dấu vân tay và phiên đăng
              nhập độc lập. Anh tạo bao nhiêu hồ sơ tùy thích.
            </p>
            <button type="button" class="pbtn is-main mt-4" @click="openCreateProfile">
              <Plus class="h-4 w-4" />
              Tạo hồ sơ nick đầu tiên
            </button>
          </div>

          <!-- Danh sách hồ sơ nick -->
          <div v-else class="grid grid-cols-1 gap-3">
            <article
              v-for="p in store.profiles"
              :key="p.id"
              class="pcard transition"
              :class="
                selectedSet.has(p.id)
                  ? 'ring-1 ring-(--chat-accent)'
                  : p.status === 'checkpoint'
                    ? 'ring-1 ring-rose-500/40'
                    : ''
              "
            >
              <div class="flex flex-wrap items-start gap-3">
                <!-- Checkbox chọn -->
                <button
                  type="button"
                  class="mt-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md border transition"
                  :class="
                    selectedSet.has(p.id)
                      ? 'border-(--chat-main) bg-(--chat-main) text-white'
                      : 'border-slate-600 bg-[#0e1621] text-transparent hover:border-slate-400'
                  "
                  :aria-label="`Chọn ${p.name}`"
                  @click="togglePick(p.id)"
                >
                  <Check class="h-3.5 w-3.5" />
                </button>

                <!-- Thông tin chính -->
                <div class="min-w-0 flex-1 space-y-1.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="truncate text-[15px] font-bold text-white">{{ p.name }}</h3>
                    <span
                      class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                      :class="STATUS_META[p.status].cls"
                    >
                      <Loader2 v-if="p.status === 'surfing'" class="h-3 w-3 animate-spin" />
                      {{ STATUS_META[p.status].label }}
                    </span>
                    <span v-if="p.fbName || p.fbUid" class="truncate text-xs text-[#93a3b4]">
                      {{ p.fbName ? `${p.fbName} · ` : '' }}{{ p.fbUid ? `UID ${p.fbUid}` : '' }}
                    </span>
                  </div>

                  <p v-if="p.note" class="text-[13px] text-[#b7c4d1]">{{ p.note }}</p>

                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#93a3b4]">
                    <span class="inline-flex items-center gap-1">
                      <Globe class="h-3.5 w-3.5" :class="p.proxyEnabled ? 'text-sky-300' : 'opacity-50'" />
                      {{ p.proxyEnabled ? p.proxySummary : 'Mạng trực tiếp máy tính' }}
                    </span>
                    <span>Hôm nay: <strong class="text-slate-200">{{ p.todaySessions }}</strong> lượt</span>
                    <span>Tổng: <strong class="text-slate-200">{{ p.totalSessions }}</strong></span>
                    <span v-if="p.lastSurfedAt">
                      Lướt cuối: {{ formatRelativeTime(p.lastSurfedAt) }}
                    </span>
                  </div>

                  <!-- Tiến trình trực tiếp khi đang lướt / mở tay -->
                  <div
                    v-if="p.live"
                    class="mt-2 rounded-xl bg-[#0e1621] p-2.5 text-xs text-slate-200"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="font-medium text-sky-300">{{ p.live.currentAction }}</span>
                      <span v-if="p.live.mode === 'surf'" class="tabular-nums text-[#93a3b4]">
                        {{ fmtDuration(p.live.elapsedSec) }} / {{ fmtDuration(p.live.targetSec) }}
                      </span>
                    </div>
                    <div
                      v-if="p.live.mode === 'surf'"
                      class="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"
                    >
                      <div
                        class="h-full rounded-full bg-(--chat-main) transition-all duration-500"
                        :style="{ width: `${progressPct(p)}%` }"
                      />
                    </div>
                    <div
                      v-if="p.live.mode === 'surf'"
                      class="mt-1.5 flex flex-wrap gap-3 text-[11.5px] text-[#93a3b4]"
                    >
                      <span>Cuộn: {{ p.live.scrollCount }}</span>
                      <span v-if="p.live.expandedCount">Xem thêm: {{ p.live.expandedCount }}</span>
                      <span v-if="p.live.photosViewed">Xem ảnh: {{ p.live.photosViewed }}</span>
                      <span v-if="p.live.likesDone">Like: {{ p.live.likesDone }}</span>
                    </div>
                  </div>

                  <!-- Lỗi gần nhất -->
                  <p v-if="p.lastError" class="text-xs text-[#ffb4a8]">
                    {{ p.lastError }}
                  </p>
                </div>

                <!-- Công tắc bật tự động -->
                <div class="flex items-center gap-2">
                  <span class="text-xs text-[#93a3b4]">Tự động</span>
                  <SwitchToggle
                    :model-value="p.enabled"
                    :label="`Bật tự động cho ${p.name}`"
                    small
                    @update:model-value="(v) => toggleEnabled(p, v)"
                  />
                </div>
              </div>

              <!-- Hàng nút thao tác từng nick -->
              <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-white/6 pt-3">
                <button
                  v-if="isProfileActive(p)"
                  type="button"
                  class="pbtn is-bad"
                  :disabled="busyProfileId === p.id"
                  @click="closeBrowser(p)"
                >
                  <X class="h-4 w-4" />
                  {{ p.status === 'queued' ? 'Bỏ khỏi hàng đợi' : 'Đóng cửa sổ' }}
                </button>
                <template v-else>
                  <button
                    type="button"
                    class="pbtn"
                    :disabled="busyProfileId === p.id || !store.state.camoufoxInstalled"
                    title="Mở cửa sổ trình duyệt thật trên màn hình để đăng nhập hoặc xử lý xác minh"
                    @click="openManual(p)"
                  >
                    <Loader2 v-if="busyProfileId === p.id" class="h-4 w-4 animate-spin" />
                    <ExternalLink v-else class="h-4 w-4" />
                    Mở tay
                  </button>
                  <button
                    type="button"
                    class="pbtn is-main"
                    :disabled="
                      busyProfileId === p.id ||
                      p.status === 'checkpoint' ||
                      !store.state.camoufoxInstalled
                    "
                    @click="startSurf([p.id])"
                  >
                    <Play class="h-4 w-4" />
                    Lướt ngay
                  </button>
                  <button
                    type="button"
                    class="pbtn"
                    :disabled="busyProfileId === p.id || !store.state.camoufoxInstalled"
                    @click="openCookieDialog(p)"
                  >
                    <Cookie class="h-4 w-4" />
                    Nạp cookie
                  </button>
                </template>

                <div class="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    class="icon-btn"
                    title="Sửa hồ sơ & proxy"
                    aria-label="Sửa hồ sơ"
                    @click="openEditProfile(p)"
                  >
                    <Pencil class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    class="icon-btn text-[#ffb4a8]"
                    title="Xóa hồ sơ"
                    aria-label="Xóa hồ sơ"
                    :disabled="isProfileActive(p)"
                    @click="removeProfile(p)"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </div>
              </div>
            </article>
          </div>
        </template>

        <!-- ==================== TAB 2: CẤU HÌNH LƯỚT ==================== -->
        <template v-else-if="store.status === 'online' && store.state && draft && activeTab === 'settings'">
          <!-- Khối 1: Số cửa sổ & chế độ ẩn/hiện -->
          <div class="pcard space-y-4">
            <h2 class="text-[15px] font-bold text-white">Cửa sổ trình duyệt & tài nguyên máy</h2>

            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0">
                <p class="font-semibold text-white">Số cửa sổ mở chạy cùng lúc</p>
                <p class="text-xs text-[#93a3b4]">
                  Máy anh có <strong>{{ store.state.system.totalRamGb }} GB RAM</strong> (đang trống
                  {{ store.state.system.freeRamGb }} GB) · Khuyên dùng
                  <strong>1–{{ store.state.system.recommendedConcurrency }} cửa sổ</strong> cho mượt.
                  Chọn nhiều nick hơn thì tự xếp hàng đợi.
                </p>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  class="pbtn w-10 px-0"
                  :disabled="draft.concurrency <= 1"
                  @click="patchDraft('concurrency', Math.max(1, draft.concurrency - 1))"
                >
                  −
                </button>
                <input
                  :value="draft.concurrency"
                  type="number"
                  min="1"
                  max="20"
                  class="field w-20 text-center font-bold tabular-nums"
                  @input="
                    patchDraft(
                      'concurrency',
                      Math.max(1, Math.min(20, Number(($event.target as HTMLInputElement).value) || 1))
                    )
                  "
                />
                <button
                  type="button"
                  class="pbtn w-10 px-0"
                  :disabled="draft.concurrency >= 20"
                  @click="patchDraft('concurrency', Math.min(20, draft.concurrency + 1))"
                >
                  +
                </button>
              </div>
            </div>

            <p
              v-if="draft.concurrency > store.state.system.recommendedConcurrency + 1"
              class="rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-[#ffc857]"
            >
              Mở {{ draft.concurrency }} cửa sổ cùng lúc có thể tốn nhiều RAM (khoảng
              {{ Math.round(draft.concurrency * 0.45 * 10) / 10 }} GB). Anh vẫn chạy được bình
              thường nếu máy còn đủ RAM trống.
            </p>

            <div class="flex items-center justify-between gap-3 border-t border-white/6 pt-4">
              <div class="min-w-0">
                <p class="font-semibold text-white">Chạy ẩn cửa sổ trình duyệt (chạy ngầm)</p>
                <p class="text-xs text-[#93a3b4]">
                  <strong>Tắt (khuyên dùng):</strong> Hiện cửa sổ thật để nhìn máy lướt và ít bị
                  Facebook soi hơn. <strong>Bật:</strong> Chạy ngầm hoàn toàn cho gọn màn hình.
                  *(Nút "Mở tay" luôn hiện cửa sổ.)*
                </p>
              </div>
              <SwitchToggle
                :model-value="draft.headless"
                label="Chạy ẩn cửa sổ trình duyệt"
                @update:model-value="(v) => patchDraft('headless', v)"
              />
            </div>
          </div>

          <!-- Khối 2: Kịch bản lướt bảng tin -->
          <div class="pcard space-y-4">
            <div>
              <h2 class="text-[15px] font-bold text-white">Nhịp lướt bảng tin tự nhiên</h2>
              <p class="mt-0.5 text-xs text-[#93a3b4]">
                Chỉ lướt bảng tin nuôi nick — tuyệt đối không đăng bài, không bình luận, không nhắn tin.
              </p>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div class="rounded-xl bg-[#0e1621] p-3">
                <p class="text-xs font-semibold text-[#93a3b4]">Thời gian lướt mỗi nick (phút)</p>
                <div class="mt-2 flex items-center gap-2">
                  <span class="text-xs text-slate-400">Từ</span>
                  <input
                    :value="draft.minMinutes"
                    type="number"
                    min="1"
                    max="60"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft('minMinutes', Math.max(1, Number(($event.target as HTMLInputElement).value) || 1))
                    "
                  />
                  <span class="text-xs text-slate-400">đến</span>
                  <input
                    :value="draft.maxMinutes"
                    type="number"
                    min="1"
                    max="90"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft('maxMinutes', Math.max(1, Number(($event.target as HTMLInputElement).value) || 1))
                    "
                  />
                  <span class="text-xs text-slate-400">phút</span>
                </div>
              </div>

              <div class="rounded-xl bg-[#0e1621] p-3">
                <p class="text-xs font-semibold text-[#93a3b4]">Dừng đọc bài mỗi nhịp cuộn (giây)</p>
                <div class="mt-2 flex items-center gap-2">
                  <span class="text-xs text-slate-400">Từ</span>
                  <input
                    :value="draft.scrollPauseMinSec"
                    type="number"
                    min="2"
                    max="60"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft('scrollPauseMinSec', Math.max(2, Number(($event.target as HTMLInputElement).value) || 2))
                    "
                  />
                  <span class="text-xs text-slate-400">đến</span>
                  <input
                    :value="draft.scrollPauseMaxSec"
                    type="number"
                    min="2"
                    max="120"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft('scrollPauseMaxSec', Math.max(2, Number(($event.target as HTMLInputElement).value) || 2))
                    "
                  />
                  <span class="text-xs text-slate-400">giây</span>
                </div>
              </div>
            </div>

            <div class="space-y-3 border-t border-white/6 pt-3">
              <div class="flex items-center justify-between gap-3">
                <div>
                  <p class="font-semibold text-white">Bấm "Xem thêm" ở bài dài</p>
                  <p class="text-xs text-[#93a3b4]">
                    Thỉnh thoảng bấm mở rộng bài viết trên bảng tin rồi dừng đọc vài giây.
                  </p>
                </div>
                <SwitchToggle
                  :model-value="draft.expandSeeMore"
                  label="Bấm Xem thêm ở bài dài"
                  @update:model-value="(v) => patchDraft('expandSeeMore', v)"
                />
              </div>

              <div class="flex items-center justify-between gap-3">
                <div>
                  <p class="font-semibold text-white">Mở xem ảnh rồi đóng lại</p>
                  <p class="text-xs text-[#93a3b4]">
                    Thỉnh thoảng bấm xem ảnh bài viết trong 3–7 giây rồi quay lại bảng tin.
                  </p>
                </div>
                <SwitchToggle
                  :model-value="draft.viewPhotos"
                  label="Mở xem ảnh rồi đóng"
                  @update:model-value="(v) => patchDraft('viewPhotos', v)"
                />
              </div>

              <div class="space-y-2.5 rounded-xl bg-[#0e1621] p-3">
                <div class="flex items-center justify-between gap-3">
                  <div>
                    <p class="font-semibold text-white">Thả Like ngẫu nhiên trên bảng tin</p>
                    <p class="text-xs text-[#93a3b4]">
                      Mặc định tắt để 100% chỉ đọc bài. Khi bật chỉ bấm nút Thích nhẹ, giới hạn rõ số bài.
                    </p>
                  </div>
                  <SwitchToggle
                    :model-value="draft.likeEnabled"
                    label="Thả Like ngẫu nhiên"
                    @update:model-value="(v) => patchDraft('likeEnabled', v)"
                  />
                </div>
                <div v-if="draft.likeEnabled" class="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  <span class="text-[#93a3b4]">Tối đa</span>
                  <input
                    :value="draft.maxLikesPerSession"
                    type="number"
                    min="0"
                    max="15"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft(
                        'maxLikesPerSession',
                        Math.max(0, Math.min(15, Number(($event.target as HTMLInputElement).value) || 0))
                      )
                    "
                  />
                  <span class="text-[#93a3b4]">bài mỗi lần lướt (cách nhau tối thiểu 35 giây)</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Khối 3: Tự động lướt khi bật máy -->
          <div class="pcard space-y-4">
            <div class="flex items-center justify-between gap-3">
              <div>
                <h2 class="text-[15px] font-bold text-white">Tự động lướt định kỳ khi máy tính đang bật</h2>
                <p class="text-xs text-[#93a3b4]">
                  Tắt máy là tự nghỉ, hôm sau bật máy lại sẽ không chạy dồn.
                </p>
              </div>
              <SwitchToggle
                :model-value="draft.autoScheduleEnabled"
                label="Tự động lướt định kỳ"
                @update:model-value="(v) => patchDraft('autoScheduleEnabled', v)"
              />
            </div>

            <div
              v-if="draft.autoScheduleEnabled"
              class="grid grid-cols-1 gap-3 sm:grid-cols-2"
            >
              <div class="rounded-xl bg-[#0e1621] p-3">
                <p class="text-xs font-semibold text-[#93a3b4]">Khung giờ sinh hoạt (giờ Việt Nam)</p>
                <div class="mt-2 flex items-center gap-2">
                  <span class="text-xs text-slate-400">Từ</span>
                  <input
                    :value="draft.scheduleStartHour"
                    type="number"
                    min="0"
                    max="23"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft(
                        'scheduleStartHour',
                        Math.max(0, Math.min(23, Number(($event.target as HTMLInputElement).value) || 0))
                      )
                    "
                  />
                  <span class="text-xs text-slate-400">h đến</span>
                  <input
                    :value="draft.scheduleEndHour"
                    type="number"
                    min="1"
                    max="24"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft(
                        'scheduleEndHour',
                        Math.max(1, Math.min(24, Number(($event.target as HTMLInputElement).value) || 1))
                      )
                    "
                  />
                  <span class="text-xs text-slate-400">h</span>
                </div>
              </div>

              <div class="rounded-xl bg-[#0e1621] p-3">
                <p class="text-xs font-semibold text-[#93a3b4]">Giãn cách giữa 2 lần lướt của 1 nick</p>
                <div class="mt-2 flex items-center gap-2">
                  <span class="text-xs text-slate-400">Nghỉ ít nhất</span>
                  <input
                    :value="draft.repeatEveryHours"
                    type="number"
                    min="1"
                    max="48"
                    class="field w-20 bg-[#17212b] text-center tabular-nums"
                    @input="
                      patchDraft(
                        'repeatEveryHours',
                        Math.max(1, Math.min(48, Number(($event.target as HTMLInputElement).value) || 1))
                      )
                    "
                  />
                  <span class="text-xs text-slate-400">tiếng (tự lệch ±15%)</span>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2">
            <button
              v-if="settingsDirty"
              type="button"
              class="pbtn"
              @click="
                draft = { ...store.state.settings };
                settingsDirty = false;
              "
            >
              Hoàn tác
            </button>
            <button
              type="button"
              class="pbtn is-main"
              :disabled="settingsSaving || !settingsDirty"
              @click="saveSettings"
            >
              <Loader2 v-if="settingsSaving" class="h-4 w-4 animate-spin" />
              <Check v-else class="h-4 w-4" />
              Lưu cấu hình
            </button>
          </div>
        </template>

        <!-- ==================== TAB 3: NHẬT KÝ ==================== -->
        <template v-else-if="store.status === 'online' && store.state && activeTab === 'logs'">
          <div class="pcard space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <label for="log-filter" class="text-xs text-[#93a3b4]">Lọc theo nick:</label>
                <select id="log-filter" v-model="logFilter" class="field w-auto py-1.5 text-xs">
                  <option value="all">Tất cả ({{ store.logs.length }})</option>
                  <option v-for="p in store.profiles" :key="p.id" :value="p.id">
                    {{ p.name }}
                  </option>
                </select>
              </div>
              <button
                v-if="store.logs.length > 0"
                type="button"
                class="pbtn is-bad"
                @click="clearAllLogs"
              >
                <Trash2 class="h-4 w-4" />
                Xóa nhật ký
              </button>
            </div>

            <div v-if="filteredLogs.length === 0" class="py-8 text-center text-xs text-[#93a3b4]">
              Chưa có hoạt động nào được ghi lại.
            </div>
            <div v-else class="divide-y divide-white/6">
              <div
                v-for="l in filteredLogs"
                :key="l.id"
                class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 py-2 text-[13px]"
              >
                <span class="shrink-0 text-[11.5px] tabular-nums text-[#7f8fa0]">
                  {{ formatDateTimeVN(l.at) }}
                </span>
                <span
                  v-if="l.profileName"
                  class="shrink-0 rounded-md bg-white/8 px-2 py-0.5 text-[11.5px] font-semibold text-slate-200"
                >
                  {{ l.profileName }}
                </span>
                <span
                  class="min-w-0 flex-1 break-words"
                  :class="
                    l.level === 'ok'
                      ? 'text-[#7ee0a0]'
                      : l.level === 'warn'
                        ? 'text-[#ffc857]'
                        : l.level === 'error'
                          ? 'text-[#ffb4a8]'
                          : 'text-slate-200'
                  "
                >
                  {{ l.message }}
                </span>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </PageWide>

  <!-- ==================== DIALOG KẾT NỐI TRẠM PC ==================== -->
  <PageDialog
    v-if="connOpen"
    title="Kết nối Trạm trình duyệt ảo (PC)"
    sub="Chỉ kết nối khi máy tính bật file bat-trinh-duyet-ao.bat"
    @close="connOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="saveConnection()">
      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="pc-url">Địa chỉ Trạm PC</label>
        <input
          id="pc-url"
          v-model="connUrl"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="http://127.0.0.1:3849"
          class="field mt-1.5"
        />
        <p class="mt-1 text-xs text-[#7f8fa0]">
          Mở web ngay trên cùng máy tính thì giữ nguyên <code>http://127.0.0.1:3849</code>.
        </p>
      </div>
      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="pc-token">Mã kết nối (Token)</label>
        <input
          id="pc-token"
          v-model="connToken"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="Copy dòng Ma ket noi trên cửa sổ đen..."
          class="field mt-1.5 font-mono text-[13px]"
        />
      </div>
      <p v-if="connErr" class="text-xs text-[#ffb4a8]">{{ connErr }}</p>
      <div class="flex justify-end gap-2 pt-1">
        <button type="button" class="pbtn" @click="connOpen = false">Đóng</button>
        <button type="submit" class="pbtn is-main" :disabled="connBusy">
          <Loader2 v-if="connBusy" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" />
          Kiểm tra & Lưu
        </button>
      </div>
    </form>
  </PageDialog>

  <!-- ==================== DIALOG THÊM / SỬA HỒ SƠ NICK ==================== -->
  <PageDialog
    v-if="editOpen"
    :title="editingId ? 'Sửa hồ sơ trình duyệt' : 'Thêm hồ sơ nick mới'"
    sub="Mỗi hồ sơ giữ một dấu vân tay máy tính và phiên đăng nhập riêng"
    wide
    @close="editOpen = false"
  >
    <form class="space-y-4" @submit.prevent="saveProfileForm">
      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="prof-name">Tên gợi nhớ cho nick</label>
        <input
          id="prof-name"
          v-model="formName"
          type="text"
          placeholder="VD: Nick bán hàng 01"
          class="field mt-1.5"
        />
      </div>

      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="prof-note">Ghi chú (không bắt buộc)</label>
        <input
          id="prof-note"
          v-model="formNote"
          type="text"
          placeholder="VD: Proxy Viettel HCM, nick chính..."
          class="field mt-1.5"
        />
      </div>

      <div class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3">
        <div>
          <p class="font-semibold text-white">Cho phép chạy trong lượt tự động</p>
          <p class="text-xs text-[#93a3b4]">
            Tắt đi nếu anh chỉ muốn giữ hồ sơ này để mở tay.
          </p>
        </div>
        <SwitchToggle v-model="formEnabled" label="Cho phép chạy tự động" />
      </div>

      <!-- Khối Proxy riêng -->
      <div class="space-y-3 rounded-xl bg-[#0e1621] p-3.5">
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="font-semibold text-white">Gắn Proxy riêng cho nick này</p>
            <p class="text-xs text-[#93a3b4]">
              Khuyên dùng 1 proxy dân cư VN cố định cho mỗi nick khi chạy từ 3 nick trở lên.
            </p>
          </div>
          <SwitchToggle v-model="formProxyEnabled" label="Gắn proxy riêng" />
        </div>

        <template v-if="formProxyEnabled">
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
              Thử proxy qua PC
            </button>
            <span v-if="proxyResult" class="text-[#7ee0a0]">
              ✓ IP {{ proxyResult.ip
              }}<template v-if="proxyResult.country"> · {{ proxyResult.country }}</template> ·
              {{ proxyResult.latencyMs }}ms
            </span>
            <span v-else-if="proxyError" class="text-[#ffb4a8]">{{ proxyError }}</span>
          </div>
        </template>
      </div>

      <p v-if="formError" class="text-xs text-[#ffb4a8]">{{ formError }}</p>

      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="editOpen = false">Hủy</button>
        <button type="submit" class="pbtn is-main" :disabled="formSaving">
          <Loader2 v-if="formSaving" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" />
          {{ editingId ? 'Lưu thay đổi' : 'Tạo hồ sơ' }}
        </button>
      </div>
    </form>
  </PageDialog>

  <!-- ==================== DIALOG NẠP COOKIE ==================== -->
  <PageDialog
    v-if="cookieOpen && cookieProfile"
    :title="`Nạp cookie cho ${cookieProfile.name}`"
    sub="Chỉ lưu cục bộ trong thư mục trình duyệt trên máy tính của anh"
    wide
    @close="cookieOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="submitCookies">
      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="cookie-input">
          Dán chuỗi cookie (<code>c_user=...; xs=...; datr=...;</code>) hoặc mảng JSON từ tiện ích
          xuất cookie
        </label>
        <textarea
          id="cookie-input"
          v-model="cookieText"
          rows="5"
          spellcheck="false"
          placeholder="c_user=1000...; xs=...; datr=...; sb=...;"
          class="field mt-1.5 font-mono text-xs"
        />
        <p class="mt-1.5 text-xs text-[#93a3b4]">
          Mẹo: Nên giữ đủ <code>datr</code>, <code>sb</code> và dùng đúng proxy cùng khu vực với lúc
          lấy cookie để hạn chế xác minh. Hoặc dùng nút <strong>Mở tay</strong> đăng nhập trực tiếp
          là sạch phiên nhất.
        </p>
      </div>

      <p v-if="cookieErr" class="text-xs text-[#ffb4a8]">{{ cookieErr }}</p>

      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" :disabled="cookieBusy" @click="cookieOpen = false">
          Hủy
        </button>
        <button type="submit" class="pbtn is-main" :disabled="cookieBusy || !cookieText.trim()">
          <Loader2 v-if="cookieBusy" class="h-4 w-4 animate-spin" />
          <Cookie v-else class="h-4 w-4" />
          {{ cookieBusy ? 'Đang nạp & kiểm tra...' : 'Nạp vào trình duyệt' }}
        </button>
      </div>
    </form>
  </PageDialog>
</template>

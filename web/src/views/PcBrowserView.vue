<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Cookie,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  Folder,
  Globe,
  KeyRound,
  ListPlus,
  Loader2,
  Monitor,
  Network,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Settings2,
  Smartphone,
  Square,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-vue-next';
import PcEmulatorTab from '@/components/browser/PcEmulatorTab.vue';
import PcFbImportBatchDialog from '@/components/browser/PcFbImportBatchDialog.vue';
import PcFbPushDialog from '@/components/browser/PcFbPushDialog.vue';
import PcWorkflowTab from '@/components/browser/PcWorkflowTab.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerOutdatedError,
  type FacebookPersonalAccount,
} from '@/utils/facebookApi';
import {
  DEFAULT_PC_BROWSER_URL,
  pcBrowserApi,
  type PcBrowserProfile,
  type PcDeviceFingerprint,
  type PcDeviceOs,
  type PcFingerprintPresets,
  type PcProfileStatus,
  type PcProxyInput,
  type PcProxyPoolItem,
  type PcProxyTestResult,
  type PcProxyType,
  type PcSurfSettings,
  type PcWebRtcMode,
} from '@/utils/pcBrowserApi';
import { parseQuickProxy } from '@/utils/proxyForm';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const store = usePcBrowserStore();
const fbPersonal = useFacebookPersonalStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

onMounted(() => {
  store.setViewing(true);
  void fbPersonal.load(fbPersonal.loadState === 'ready');
});
onBeforeUnmount(() => store.setViewing(false));

type TabId = 'profiles' | 'emulator' | 'proxies' | 'automation' | 'logs';
const activeTab = ref<TabId>('profiles');
const tabs = computed(() => [
  { id: 'profiles', label: 'Hồ sơ', icon: Users, count: store.profiles.length || undefined },
  { id: 'emulator', label: 'Giả lập Android', icon: Smartphone },
  { id: 'proxies', label: 'Kho Proxy', icon: Network, count: store.proxies.length || undefined },
  { id: 'automation', label: 'Kịch bản', icon: Bot },
  { id: 'logs', label: 'Nhật ký', icon: ScrollText, count: store.logs.length || undefined },
]);

const GROUP_PRESETS = ['Facebook', 'TikTok', 'Instagram', 'Threads', 'Gmail', 'Chạy Ads', 'Khác'];
const URL_PRESETS = [
  { label: 'Facebook', url: 'https://www.facebook.com/' },
  { label: 'TikTok', url: 'https://www.tiktok.com/' },
  { label: 'Instagram', url: 'https://www.instagram.com/' },
  { label: 'Threads', url: 'https://www.threads.net/' },
  { label: 'Gmail', url: 'https://mail.google.com/' },
];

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

// ---- Lọc & Chọn nhiều hồ sơ ----
const groupFilter = ref('all');
const searchText = ref('');
const selectedIds = ref<string[]>([]);
const selectedSet = computed(() => new Set(selectedIds.value));

const filteredProfiles = computed(() => {
  const q = searchText.value.trim().toLowerCase();
  return store.profiles.filter((p) => {
    if (groupFilter.value !== 'all' && (p.group || 'Facebook') !== groupFilter.value) return false;
    if (!q) return true;
    const hay = `${p.name} ${p.group} ${p.note} ${p.fbName} ${p.fbUid} ${p.proxyName} ${p.proxySummary} ${p.startUrl}`.toLowerCase();
    return hay.includes(q);
  });
});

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

const allFilteredPicked = computed(
  () =>
    filteredProfiles.value.length > 0 &&
    filteredProfiles.value.every((p) => selectedSet.value.has(p.id))
);

function togglePickAll(): void {
  if (allFilteredPicked.value) {
    const remove = new Set(filteredProfiles.value.map((p) => p.id));
    selectedIds.value = selectedIds.value.filter((id) => !remove.has(id));
  } else {
    const merged = new Set([...selectedIds.value, ...filteredProfiles.value.map((p) => p.id)]);
    selectedIds.value = [...merged];
  }
}

function groupCount(name: string): number {
  return store.profiles.filter((p) => (p.group || 'Facebook') === name).length;
}

// ---- Điều khiển chạy lướt & mở tay hàng loạt ----
const runBusy = ref(false);

async function startSurf(ids?: string[]): Promise<void> {
  runBusy.value = true;
  try {
    const res = await store.startRun(ids);
    if (res.queued > 0) {
      toast.success(`Đã xếp ${res.queued} hồ sơ lướt bảng tin Facebook`);
      if (res.skipped.length > 0) toast.info(`Bỏ qua: ${res.skipped.join(', ')}`);
    } else if (res.skipped.length > 0) {
      toast.error(`Chưa chạy được: ${res.skipped.join(', ')}`);
    } else {
      toast.error('Chưa có hồ sơ nào được bật để lướt');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    runBusy.value = false;
  }
}

async function openSelectedManual(): Promise<void> {
  if (selectedIds.value.length === 0) return;
  runBusy.value = true;
  try {
    const res = await store.openManualBatch(selectedIds.value);
    if (res.opened > 0) toast.success(`Đã mở ${res.opened} cửa sổ trình duyệt trên máy tính`);
    if (res.skipped.length > 0) toast.info(`Bỏ qua: ${res.skipped.join(', ')}`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    runBusy.value = false;
  }
}

async function closeAllManual(): Promise<void> {
  runBusy.value = true;
  try {
    const n = await store.closeAllManual();
    toast.info(`Đã đóng ${n} cửa sổ mở tay`);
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
      toast.success('Đã tiếp tục kịch bản');
    } else {
      await store.pauseRun();
      toast.info('Đã tạm dừng kịch bản');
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
    toast.info('Đã gửi lệnh dừng tất cả lượt tự động');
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
    toast.success(`Đã mở cửa sổ trình duyệt "${p.name}" trên máy tính`);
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
    toast.info(`Đã đóng trình duyệt "${p.name}"`);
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
    message: 'Thư mục trình duyệt, dấu vân tay và phiên đăng nhập của hồ sơ này trên máy tính sẽ bị xóa sạch.',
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
type ProfileProxyMode = 'none' | 'pool' | 'custom';
const editOpen = ref(false);
const editingId = ref('');
const formName = ref('');
const formGroup = ref('Facebook');
const formStartUrl = ref('https://www.facebook.com/');
const formNote = ref('');
const formEnabled = ref(true);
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

function openCreateProfile(): void {
  editingId.value = '';
  formName.value = '';
  formGroup.value = groupFilter.value !== 'all' ? groupFilter.value : 'Facebook';
  formStartUrl.value = 'https://www.facebook.com/';
  formNote.value = '';
  formEnabled.value = true;
  formProxyMode.value = store.proxies.length > 0 ? 'pool' : 'none';
  formProxyId.value = '';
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
  formGroup.value = p.group || 'Facebook';
  formStartUrl.value = p.startUrl || 'https://www.facebook.com/';
  formNote.value = p.note;
  formEnabled.value = p.enabled;
  if (p.proxyId) {
    formProxyMode.value = 'pool';
    formProxyId.value = p.proxyId;
  } else if (p.proxyEnabled) {
    formProxyMode.value = 'custom';
    formProxyId.value = '';
  } else {
    formProxyMode.value = 'none';
    formProxyId.value = '';
  }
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
      enabled: formEnabled.value,
      proxyId: proxyId || '',
      proxy,
    };
    if (editingId.value) {
      await store.updateProfile(editingId.value, {
        ...payload,
        proxyId: proxyId,
      });
      toast.success('Đã cập nhật hồ sơ');
    } else {
      await store.createProfile({
        ...payload,
        proxyId: proxyId || undefined,
      });
      toast.success(`Đã tạo hồ sơ "${name}". Bấm "Mở tay" để bắt đầu dùng.`);
    }
    editOpen.value = false;
  } catch (err) {
    formError.value = (err as Error).message;
  } finally {
    formSaving.value = false;
  }
}

// ---- Dialog Kho Proxy (Thêm / Sửa & Nhập nhiều dòng) ----
const poolDialogOpen = ref(false);
const poolEditId = ref('');
const poolName = ref('');
const poolQuick = ref('');
const poolType = ref<PcProxyType>('http');
const poolHost = ref('');
const poolPort = ref('');
const poolUser = ref('');
const poolPass = ref('');
const poolHadAuth = ref(false);
const poolNote = ref('');
const poolSaving = ref(false);
const poolErr = ref('');
const testingPoolId = ref('');

function openAddPoolProxy(): void {
  poolEditId.value = '';
  poolName.value = '';
  poolQuick.value = '';
  poolType.value = 'http';
  poolHost.value = '';
  poolPort.value = '';
  poolUser.value = '';
  poolPass.value = '';
  poolHadAuth.value = false;
  poolNote.value = '';
  poolErr.value = '';
  poolDialogOpen.value = true;
}

function openEditPoolProxy(px: PcProxyPoolItem): void {
  poolEditId.value = px.id;
  poolName.value = px.name;
  poolQuick.value = '';
  poolType.value = px.type;
  poolHost.value = px.host;
  poolPort.value = String(px.port);
  poolUser.value = px.username || '';
  poolPass.value = '';
  poolHadAuth.value = px.hasAuth;
  poolNote.value = px.note || '';
  poolErr.value = '';
  poolDialogOpen.value = true;
}

function applyPoolQuick(): void {
  const parsed = parseQuickProxy(poolQuick.value, poolType.value);
  if (!parsed) return;
  poolType.value = parsed.type;
  poolHost.value = parsed.host;
  poolPort.value = parsed.port;
  poolUser.value = parsed.username;
  poolPass.value = parsed.password;
}

async function savePoolProxy(): Promise<void> {
  poolErr.value = '';
  const host = poolHost.value.trim();
  const port = Number(poolPort.value);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    poolErr.value = 'Nhập đúng địa chỉ và cổng proxy.';
    return;
  }
  poolSaving.value = true;
  try {
    if (poolEditId.value) {
      await store.updateProxy(poolEditId.value, {
        name: poolName.value.trim(),
        type: poolType.value,
        host,
        port,
        username: poolUser.value.trim(),
        ...(poolPass.value ? { password: poolPass.value } : {}),
        note: poolNote.value.trim(),
      });
      toast.success('Đã cập nhật proxy');
    } else {
      await store.createProxy({
        name: poolName.value.trim() || `${host}:${port}`,
        type: poolType.value,
        host,
        port,
        username: poolUser.value.trim() || undefined,
        password: poolPass.value || undefined,
        note: poolNote.value.trim() || undefined,
      });
      toast.success('Đã thêm proxy vào Kho Proxy');
    }
    poolDialogOpen.value = false;
  } catch (err) {
    poolErr.value = (err as Error).message;
  } finally {
    poolSaving.value = false;
  }
}

async function testSavedPoolProxy(px: PcProxyPoolItem): Promise<void> {
  testingPoolId.value = px.id;
  try {
    const res = await store.testPoolProxy(px.id);
    toast.success(`${px.name}: IP ${res.ip}${res.country ? ` (${res.country})` : ''} · ${res.latencyMs}ms`);
  } catch (err) {
    toast.error(`${px.name}: ${(err as Error).message}`);
  } finally {
    testingPoolId.value = '';
  }
}

async function removePoolProxy(px: PcProxyPoolItem): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xóa proxy "${px.name}"?`,
    message:
      px.assignedCount > 0
        ? `Proxy này đang gắn cho ${px.assignedCount} hồ sơ. Xóa đi các hồ sơ đó sẽ chuyển về mạng trực tiếp.`
        : 'Xóa proxy này khỏi Kho Proxy.',
    confirmText: 'Xóa proxy',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await store.deleteProxy(px.id);
    toast.success(`Đã xóa proxy "${px.name}"`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// Nhập nhiều proxy cùng lúc
const bulkOpen = ref(false);
const bulkText = ref('');
const bulkType = ref<PcProxyType>('http');
const bulkBusy = ref(false);
const bulkErr = ref('');

async function submitBulkProxies(): Promise<void> {
  if (!bulkText.value.trim()) {
    bulkErr.value = 'Hãy dán ít nhất 1 dòng proxy.';
    return;
  }
  bulkBusy.value = true;
  bulkErr.value = '';
  try {
    const res = await store.bulkCreateProxies(bulkText.value, bulkType.value);
    if (res.addedCount > 0) {
      toast.success(
        `Đã nhập ${res.addedCount} proxy vào kho${res.invalidLines ? ` (bỏ qua ${res.invalidLines} dòng sai định dạng)` : ''}`
      );
      bulkOpen.value = false;
      bulkText.value = '';
    } else {
      bulkErr.value = 'Không đọc được dòng proxy hợp lệ nào. Hãy kiểm tra định dạng host:port:user:pass.';
    }
  } catch (err) {
    bulkErr.value = (err as Error).message;
  } finally {
    bulkBusy.value = false;
  }
}

// ---- Dialog Xem / Tự custom Thông số trình duyệt ảo (Fingerprint) ----
interface FpDraft {
  osKey: PcDeviceOs;
  screenWidth: number;
  screenHeight: number;
  windowWidth: number;
  windowHeight: number;
  devicePixelRatio: number;
  cpuCores: number;
  webglIndex: number;
  canvasOffset: number;
  fontSeed: number;
  locale: string;
  timezone: string;
  webrtcMode: PcWebRtcMode;
}

const fpOpen = ref(false);
const fpProfile = ref<PcBrowserProfile | null>(null);
const fpData = ref<PcDeviceFingerprint | null>(null);
const fpPresets = ref<PcFingerprintPresets | null>(null);
const fpDraft = ref<FpDraft | null>(null);
const fpDirty = ref(false);
const fpLoading = ref(false);
const fpSaving = ref(false);
const fpRegenerating = ref(false);
const fpErr = ref('');

const fpGpuOptions = computed(() => {
  if (!fpPresets.value || !fpDraft.value) return [];
  return fpPresets.value.webglByOs[fpDraft.value.osKey] || [];
});

const fpLocked = computed(() => Boolean(fpProfile.value && isProfileActive(fpProfile.value)));

function syncFpDraft(d: PcDeviceFingerprint): void {
  const gpus = fpPresets.value?.webglByOs[d.osKey || 'windows'] || [];
  const idx = gpus.findIndex(
    (g) => g.vendor === d.webglVendor && g.renderer === d.webglRenderer
  );
  fpDraft.value = {
    osKey: d.osKey || 'windows',
    screenWidth: d.screenWidth,
    screenHeight: d.screenHeight,
    windowWidth: d.windowWidth,
    windowHeight: d.windowHeight,
    devicePixelRatio: d.devicePixelRatio || 1,
    cpuCores: d.cpuCores || 8,
    webglIndex: idx >= 0 ? idx : 0,
    canvasOffset: d.canvasOffset,
    fontSeed: d.fontSeed,
    locale: d.locale || 'vi-VN',
    timezone: d.timezone || 'Asia/Ho_Chi_Minh',
    webrtcMode: d.webrtcMode || 'auto',
  };
  fpDirty.value = false;
}

function setFpOs(osKey: PcDeviceOs): void {
  if (!fpDraft.value || fpDraft.value.osKey === osKey) return;
  fpDraft.value.osKey = osKey;
  fpDraft.value.webglIndex = 0;
  fpDirty.value = true;
}

function pickFpScreen(w: number, h: number): void {
  if (!fpDraft.value) return;
  fpDraft.value.screenWidth = w;
  fpDraft.value.screenHeight = h;
  if (fpDraft.value.windowWidth > w) fpDraft.value.windowWidth = w;
  if (fpDraft.value.windowHeight > h) fpDraft.value.windowHeight = h;
  fpDirty.value = true;
}

function shuffleFpGpu(): void {
  if (!fpDraft.value || fpGpuOptions.value.length <= 1) return;
  let next = Math.floor(Math.random() * fpGpuOptions.value.length);
  if (next === fpDraft.value.webglIndex) {
    next = (next + 1) % fpGpuOptions.value.length;
  }
  fpDraft.value.webglIndex = next;
  fpDirty.value = true;
}

function applyLocalePreset(idxStr: string): void {
  const idx = Number(idxStr);
  const item = fpPresets.value?.locales[idx];
  if (!item || !fpDraft.value) return;
  fpDraft.value.locale = item.locale;
  fpDraft.value.timezone = item.timezone;
  fpDirty.value = true;
}

async function openFingerprintDialog(p: PcBrowserProfile): Promise<void> {
  fpProfile.value = p;
  fpData.value = null;
  fpDraft.value = null;
  fpDirty.value = false;
  fpErr.value = '';
  fpOpen.value = true;
  fpLoading.value = true;
  try {
    const [fpRes, presetRes] = await Promise.all([
      pcBrowserApi.getFingerprint(store.conn, p.id),
      fpPresets.value
        ? Promise.resolve({ ok: true, presets: fpPresets.value })
        : pcBrowserApi.getFingerprintPresets(store.conn).catch(() => null),
    ]);
    if (presetRes?.presets) fpPresets.value = presetRes.presets;
    fpData.value = fpRes.fingerprint;
    syncFpDraft(fpRes.fingerprint);
    void store.refresh(true);
  } catch (err) {
    fpErr.value = (err as Error).message;
  } finally {
    fpLoading.value = false;
  }
}

async function saveFingerprintCustom(): Promise<void> {
  if (!fpProfile.value || !fpDraft.value) return;
  const d = fpDraft.value;
  const gpu = fpGpuOptions.value[d.webglIndex];
  fpSaving.value = true;
  fpErr.value = '';
  try {
    const res = await pcBrowserApi.updateFingerprint(store.conn, fpProfile.value.id, {
      osKey: d.osKey,
      screenWidth: d.screenWidth,
      screenHeight: d.screenHeight,
      windowWidth: Math.min(d.windowWidth, d.screenWidth),
      windowHeight: Math.min(d.windowHeight, d.screenHeight),
      devicePixelRatio: d.devicePixelRatio,
      cpuCores: d.cpuCores,
      ...(gpu ? { webglVendor: gpu.vendor, webglRenderer: gpu.renderer } : {}),
      canvasOffset: d.canvasOffset,
      fontSeed: d.fontSeed,
      locale: d.locale.trim(),
      timezone: d.timezone.trim(),
      webrtcMode: d.webrtcMode,
    });
    fpData.value = res.fingerprint;
    syncFpDraft(res.fingerprint);
    await store.refresh(true);
    toast.success('Đã lưu thông số tùy chỉnh cho máy ảo');
  } catch (err) {
    fpErr.value = (err as Error).message;
  } finally {
    fpSaving.value = false;
  }
}

async function regenerateFingerprint(): Promise<void> {
  if (!fpProfile.value) return;
  const p = fpProfile.value;
  const ok = await confirmModal.ask({
    title: `Tạo ngẫu nhiên dấu vân tay mới cho "${p.name}"?`,
    message:
      'Máy ảo sẽ được cấp lại màn hình, CPU, card đồ họa và mã vẽ Canvas mới theo hệ điều hành đang chọn. Lưu ý: nếu nick đã đăng nhập Facebook thì không nên đổi để tránh bị nghi ngờ đổi máy.',
    confirmText: 'Tạo ngẫu nhiên',
    variant: 'warning',
  });
  if (!ok) return;
  fpRegenerating.value = true;
  fpErr.value = '';
  try {
    const res = await pcBrowserApi.regenerateFingerprint(
      store.conn,
      p.id,
      fpDraft.value?.osKey
    );
    fpData.value = res.fingerprint;
    syncFpDraft(res.fingerprint);
    await store.refresh(true);
    toast.success('Đã tạo bộ dấu vân tay máy ảo mới');
  } catch (err) {
    fpErr.value = (err as Error).message;
  } finally {
    fpRegenerating.value = false;
  }
}

async function copyFingerprintSummary(): Promise<void> {
  if (!fpData.value || !fpProfile.value) return;
  const d = fpData.value;
  const lines = [
    `Hồ sơ: ${fpProfile.value.name} (${fpProfile.value.group || 'Facebook'})`,
    `Lõi: ${d.engine}`,
    `Hệ điều hành: ${d.os} (${d.platform})`,
    `Màn hình ảo: ${d.screenWidth}×${d.screenHeight} (${d.devicePixelRatio}x, ${d.colorDepth}-bit)`,
    `Cửa sổ: ${d.windowWidth}×${d.windowHeight}`,
    `CPU: ${d.cpuCores} nhân`,
    `WebGL Vendor: ${d.webglVendor}`,
    `WebGL Renderer: ${d.webglRenderer}`,
    `Canvas Offset: ${d.canvasOffset} · Font Seed: ${d.fontSeed}`,
    `Ngôn ngữ / Múi giờ: ${d.locale} · ${d.timezone}`,
    `WebRTC: ${d.webrtcBlocked ? 'Chặn rò IP' : 'Mở mặc định'} (${d.webrtcMode}) · WebDriver: Ẩn (false)`,
    `User-Agent: ${d.userAgent}`,
  ].join('\n');
  try {
    await navigator.clipboard.writeText(lines);
    toast.success('Đã sao chép toàn bộ thông số trình duyệt ảo');
  } catch {
    toast.error('Không sao chép được vào bộ nhớ tạm');
  }
}

// ---- Dialog Nạp cookie Facebook & Đồng bộ 2 chiều với Nick FB ----
const fbBatchOpen = ref(false);
const pushProfile = ref<PcBrowserProfile | null>(null);

const cookieOpen = ref(false);
const cookieProfile = ref<PcBrowserProfile | null>(null);
const cookieMode = ref<'pick' | 'paste'>('pick');
const cookiePickedNickId = ref('');
const cookieNickSearch = ref('');
const cookieCopyProxy = ref(true);
const cookieText = ref('');
const cookieBusy = ref(false);
const cookieErr = ref('');

const FB_STATUS_RANK: Record<FacebookPersonalAccount['status'], number> = {
  live: 0,
  checkpoint: 1,
  expired: 2,
  error: 3,
};

const fbCookieAccounts = computed(() => {
  const targetUid = cookieProfile.value?.fbUid || '';
  return [...fbPersonal.accounts]
    .filter((a) => a.hasCookie)
    .sort((a, b) => {
      if (targetUid) {
        if (a.uid === targetUid && b.uid !== targetUid) return -1;
        if (b.uid === targetUid && a.uid !== targetUid) return 1;
      }
      return FB_STATUS_RANK[a.status] - FB_STATUS_RANK[b.status] || a.name.localeCompare(b.name, 'vi');
    });
});

const filteredFbCookieAccounts = computed(() => {
  const q = cookieNickSearch.value.trim().toLowerCase();
  if (!q) return fbCookieAccounts.value;
  return fbCookieAccounts.value.filter((a) =>
    `${a.name} ${a.uid} ${a.username} ${a.note} ${a.proxySummary}`.toLowerCase().includes(q)
  );
});

const pickedFbAccount = computed(
  () => fbCookieAccounts.value.find((a) => a.id === cookiePickedNickId.value) || null
);

function openCookieDialog(p: PcBrowserProfile): void {
  cookieProfile.value = p;
  cookieText.value = '';
  cookieErr.value = '';
  cookieNickSearch.value = '';
  cookieCopyProxy.value = true;
  void fbPersonal.load(true);
  const exact = fbPersonal.accounts.find((a) => a.hasCookie && p.fbUid && a.uid === p.fbUid);
  const hasAny = fbPersonal.accounts.some((a) => a.hasCookie);
  cookieMode.value = hasAny ? 'pick' : 'paste';
  cookiePickedNickId.value = exact?.id || '';
  cookieOpen.value = true;
}

async function submitCookies(): Promise<void> {
  if (!cookieProfile.value) return;
  if (cookieMode.value === 'pick') {
    if (!cookiePickedNickId.value) {
      cookieErr.value = 'Hãy chọn một nick Facebook trong danh sách bên trên.';
      return;
    }
  } else if (!cookieText.value.trim()) {
    cookieErr.value = 'Hãy dán chuỗi cookie Facebook vào ô bên trên.';
    return;
  }

  cookieBusy.value = true;
  cookieErr.value = '';
  try {
    let rawCookie = cookieText.value;
    let copiedProxy = false;

    if (cookieMode.value === 'pick') {
      let session;
      try {
        session = await facebookApi.personalExportSession(cookiePickedNickId.value);
      } catch (err) {
        if (err instanceof WorkerOutdatedError) {
          throw new Error(
            'Điện thoại chưa cập nhật gói v97 để lấy cookie từ nick FB. Hãy cập nhật gói điện thoại v97 hoặc chuyển sang tab Dán tay.'
          );
        }
        throw err;
      }
      rawCookie = session.cookie;
      if (cookieCopyProxy.value && session.proxy) {
        await store.updateProfile(cookieProfile.value.id, {
          proxyId: null,
          proxy: session.proxy,
        });
        copiedProxy = true;
      }
    }

    const res = await store.importCookies(cookieProfile.value.id, rawCookie);
    cookieOpen.value = false;
    const suffix = copiedProxy ? ' (đã chép kèm Proxy)' : '';
    if (res.status === 'ready') toast.success(`${res.message}${suffix}`);
    else toast.error(res.message);
  } catch (err) {
    cookieErr.value = (err as Error).message;
  } finally {
    cookieBusy.value = false;
  }
}

// ---- Cấu hình kịch bản ----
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
    toast.success('Đã lưu cấu hình kịch bản');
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

// ---- Tải Camoufox ----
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

// ---- Trạng thái & định dạng ----
const STATUS_META: Record<PcProfileStatus, { label: string; cls: string }> = {
  new: { label: 'Mới tạo', cls: 'bg-white/10 text-slate-300' },
  ready: { label: 'Sẵn sàng', cls: 'bg-emerald-500/20 text-[#7ee0a0]' },
  queued: { label: 'Chờ lượt', cls: 'bg-amber-500/20 text-[#ffc857]' },
  surfing: { label: 'Đang lướt', cls: 'bg-sky-500/25 text-sky-300' },
  manual: { label: 'Đang mở tay', cls: 'bg-cyan-500/20 text-cyan-200' },
  login_required: { label: 'Cần đăng nhập', cls: 'bg-amber-500/20 text-[#ffc857]' },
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

function shortHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const pageSub = computed(() => {
  if (store.status === 'online' && store.state) {
    const sys = store.state.system;
    const parts = [
      'Trạm PC đã nối',
      `RAM trống ${sys.freeRamGb}/${sys.totalRamGb} GB`,
      store.activeCount > 0
        ? `Đang chạy ${store.activeCount}/${store.state.settings.concurrency} cửa sổ`
        : `${store.profiles.length} hồ sơ · ${store.proxies.length} proxy`,
    ];
    return parts.join(' · ');
  }
  if (store.status === 'needs_token') return 'Trạm PC đang bật · Cần nhập mã kết nối';
  return 'Quản lý hồ sơ trình duyệt ảo trên máy tính · Tách biệt với điện thoại';
});

const isProfileActive = (p: PcBrowserProfile): boolean =>
  p.status === 'surfing' || p.status === 'manual' || p.status === 'queued';
</script>

<template>
  <PageWide title="Trình duyệt ảo (PC)" :sub="pageSub">
    <template #tabs>
      <SegTabs v-model="activeTab" :tabs="tabs" label="Mục trình duyệt ảo" fit scroll />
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
      <div class="max-w-6xl space-y-4">
        <!-- Trạng thái cần nhập mã kết nối -->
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

        <!-- Trạng thái Trạm PC chưa bật -->
        <div v-else-if="store.status !== 'online'" class="pcard border border-white/10">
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
                Quản lý nhiều hồ sơ trình duyệt chống lộ dấu vết (<strong>Camoufox</strong>), Kho
                Proxy dùng chung và kịch bản nuôi nick ngay trên máy tính Windows. Tắt máy không ảnh
                hưởng tới worker điện thoại.
              </p>
              <ol class="list-decimal space-y-1.5 pl-5 text-[13.5px] text-slate-200">
                <li>
                  <strong>Trên máy tính:</strong> Vào <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">C:\marketingtool\pc-browser</code>, bấm
                  <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">cai-tu-chay-ngam.bat</code> 1 lần để tự chạy ngầm mỗi khi mở Windows (hoặc mở tay bằng <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">bat-trinh-duyet-ao.bat</code>).
                </li>
                <li>
                  <strong>Nếu đang mở trên điện thoại:</strong> Bật Tailscale trên điện thoại, đảm bảo máy tính ở nhà đang bật và đã chạy <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">bat-tailscale-dien-thoai.bat</code>, rồi nhập địa chỉ <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">https://&lt;tên-máy&gt;.ts.net:8443</code>.
                </li>
                <li>
                  Dán <strong>Mã kết nối</strong> 1 lần (xem bằng <code class="rounded bg-black/35 px-1.5 py-0.5 text-xs">xem-ma-ket-noi.bat</code>). Nếu trình duyệt hỏi quyền kết nối mạng cục bộ, bấm <strong>Cho phép</strong>.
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

        <!-- ==================== TAB 1: HỒ SƠ MÁY ẢO ==================== -->
        <template v-if="store.status === 'online' && store.state && activeTab === 'profiles'">
          <!-- Thanh trạng thái, lọc nhóm & nút thao tác hàng loạt -->
          <div class="pcard space-y-3">
            <!-- Hàng chip trạng thái -->
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span class="chip is-on">
                Đang chạy {{ store.activeCount }}/{{ store.state.settings.concurrency }} luồng
              </span>
              <span v-if="store.queuedCount > 0" class="chip">
                Chờ lượt: {{ store.queuedCount }}
              </span>
              <span v-if="store.manualCount > 0" class="chip">
                Đang mở tay: {{ store.manualCount }}
              </span>
              <button
                type="button"
                class="chip"
                title="Đổi nhanh giữa Hiện cửa sổ và Chạy ẩn"
                @click="toggleHeadlessQuick"
              >
                <EyeOff v-if="store.state.settings.headless" class="h-3.5 w-3.5" />
                <Eye v-else class="h-3.5 w-3.5" />
                {{ store.state.settings.headless ? 'Chạy ẩn (ngầm)' : 'Hiện cửa sổ' }}
              </button>
              <button type="button" class="chip" @click="activeTab = 'automation'">
                Lướt FB {{ store.state.settings.minMinutes }}–{{ store.state.settings.maxMinutes }}p
                · {{ store.state.settings.likeEnabled ? `Tối đa ${store.state.settings.maxLikesPerSession} Like` : 'Chỉ đọc' }}
              </button>
              <span v-if="store.state.settings.autoScheduleEnabled" class="chip text-[#7ee0a0]">
                Tự động {{ store.state.settings.scheduleStartHour }}h–{{ store.state.settings.scheduleEndHour }}h
              </span>
            </div>

            <!-- Hàng lọc nhóm + tìm kiếm -->
            <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div class="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                <button
                  type="button"
                  class="chip"
                  :class="groupFilter === 'all' ? 'is-on' : ''"
                  @click="groupFilter = 'all'"
                >
                  <Folder class="h-3.5 w-3.5" />
                  Tất cả ({{ store.profiles.length }})
                </button>
                <button
                  v-for="g in store.groups"
                  :key="g"
                  type="button"
                  class="chip"
                  :class="groupFilter === g ? 'is-on' : ''"
                  @click="groupFilter = g"
                >
                  {{ g }} ({{ groupCount(g) }})
                </button>
              </div>
              <div class="relative w-full sm:w-60">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]" />
                <input
                  v-model="searchText"
                  type="text"
                  placeholder="Tìm tên, UID, proxy..."
                  class="field py-1.5 pl-9 text-[13px]"
                />
              </div>
            </div>

            <!-- Hàng nút hành động -->
            <div class="flex flex-wrap items-center gap-2 border-t border-white/6 pt-3">
              <button
                v-if="filteredProfiles.length > 0"
                type="button"
                class="pbtn"
                @click="togglePickAll"
              >
                <CheckCircle2
                  class="h-4 w-4"
                  :class="allFilteredPicked ? 'text-(--chat-tick)' : 'opacity-60'"
                />
                {{ allFilteredPicked ? 'Bỏ chọn' : `Chọn tất cả (${filteredProfiles.length})` }}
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
                    ? `Lướt FB (${selectedIds.length})`
                    : 'Lướt FB tất cả hồ sơ bật'
                }}
              </button>

              <button
                v-if="selectedIds.length > 0"
                type="button"
                class="pbtn"
                :disabled="runBusy || !store.state.camoufoxInstalled"
                @click="openSelectedManual"
              >
                <ExternalLink class="h-4 w-4" />
                Mở tay ({{ selectedIds.length }})
              </button>

              <button
                v-if="store.manualCount > 0"
                type="button"
                class="pbtn is-bad"
                :disabled="runBusy"
                @click="closeAllManual"
              >
                <X class="h-4 w-4" />
                Đóng {{ store.manualCount }} cửa sổ tay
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

              <div class="flex flex-wrap items-center gap-2 sm:ml-auto">
                <button
                  type="button"
                  class="pbtn"
                  :disabled="!store.state.camoufoxInstalled"
                  title="Chọn một hoặc nhiều nick Facebook đã lưu trên điện thoại để nạp sang Trình duyệt ảo"
                  @click="fbBatchOpen = true"
                >
                  <Download class="h-4 w-4" />
                  Lấy từ nick FB
                </button>
                <button type="button" class="pbtn" @click="openCreateProfile">
                  <Plus class="h-4 w-4" />
                  Tạo hồ sơ mới
                </button>
              </div>
            </div>
          </div>

          <!-- Rỗng -->
          <div v-if="filteredProfiles.length === 0" class="pcard py-10 text-center">
            <Monitor class="mx-auto h-10 w-10 text-slate-500" />
            <h3 class="mt-3 text-[15px] font-bold text-white">
              {{ store.profiles.length === 0 ? 'Chưa có hồ sơ trình duyệt nào' : 'Không thấy hồ sơ khớp bộ lọc' }}
            </h3>
            <p class="mx-auto mt-1 max-w-md text-[13.5px] text-[#93a3b4]">
              Mỗi hồ sơ là 1 máy ảo Camoufox độc lập với dấu vân tay, cookie và proxy riêng — dùng
              được cho Facebook, TikTok, Instagram, Gmail hay bất kỳ web nào.
            </p>
            <div v-if="store.profiles.length === 0" class="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                class="pbtn is-main"
                :disabled="!store.state.camoufoxInstalled"
                @click="fbBatchOpen = true"
              >
                <Download class="h-4 w-4" />
                Lấy từ nick FB đã lưu
              </button>
              <button type="button" class="pbtn" @click="openCreateProfile">
                <Plus class="h-4 w-4" />
                Tạo hồ sơ mới
              </button>
            </div>
          </div>

          <!-- Danh sách hồ sơ -->
          <div v-else class="grid grid-cols-1 gap-3">
            <article
              v-for="p in filteredProfiles"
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

                <div class="min-w-0 flex-1 space-y-1.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="truncate text-[15px] font-bold text-white">{{ p.name }}</h3>
                    <span class="rounded-md bg-white/8 px-2 py-0.5 text-[11.5px] font-semibold text-sky-200">
                      {{ p.group || 'Facebook' }}
                    </span>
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

                  <div class="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-[#93a3b4]">
                    <button
                      type="button"
                      class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 -ml-1 text-left transition hover:bg-white/8 hover:text-white"
                      title="Bấm để xem chi tiết thông số trình duyệt ảo (Fingerprint)"
                      @click="openFingerprintDialog(p)"
                    >
                      <Cpu class="h-3.5 w-3.5 text-sky-300/80" />
                      {{ p.deviceSummary || 'Windows · vi-VN' }}
                    </button>
                    <span class="inline-flex items-center gap-1">
                      <Globe class="h-3.5 w-3.5" :class="p.proxyEnabled ? 'text-sky-300' : 'opacity-50'" />
                      <template v-if="p.proxyEnabled">
                        <strong v-if="p.proxyName" class="text-slate-200">{{ p.proxyName }}</strong>
                        <span v-if="p.proxyName"> ({{ p.proxySummary }})</span>
                        <span v-else>{{ p.proxySummary }}</span>
                      </template>
                      <template v-else>Mạng trực tiếp máy tính</template>
                    </span>
                    <span v-if="p.startUrl && !p.startUrl.includes('facebook.com')">
                      Web: <strong class="text-slate-200">{{ shortHost(p.startUrl) }}</strong>
                    </span>
                    <span>Hôm nay: <strong class="text-slate-200">{{ p.todaySessions }}</strong> lượt</span>
                    <span v-if="p.lastSurfedAt">
                      Lướt cuối: {{ formatRelativeTime(p.lastSurfedAt) }}
                    </span>
                  </div>

                  <!-- Tiến trình trực tiếp -->
                  <div v-if="p.live" class="mt-2 rounded-xl bg-[#0e1621] p-2.5 text-xs text-slate-200">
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

                  <p v-if="p.lastError" class="text-xs text-[#ffb4a8]">{{ p.lastError }}</p>
                </div>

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

              <!-- Hàng nút thao tác -->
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
                    class="pbtn is-main"
                    :disabled="busyProfileId === p.id || !store.state.camoufoxInstalled"
                    title="Mở cửa sổ trình duyệt thật trên màn hình"
                    @click="openManual(p)"
                  >
                    <Loader2 v-if="busyProfileId === p.id" class="h-4 w-4 animate-spin" />
                    <ExternalLink v-else class="h-4 w-4" />
                    Mở trình duyệt
                  </button>
                  <button
                    type="button"
                    class="pbtn"
                    :disabled="
                      busyProfileId === p.id ||
                      p.status === 'checkpoint' ||
                      !store.state.camoufoxInstalled
                    "
                    @click="startSurf([p.id])"
                  >
                    <Play class="h-4 w-4" />
                    Lướt FB ngay
                  </button>
                  <button
                    type="button"
                    class="pbtn"
                    :disabled="busyProfileId === p.id || !store.state.camoufoxInstalled"
                    @click="openCookieDialog(p)"
                  >
                    <Cookie class="h-4 w-4" />
                    Nạp cookie FB
                  </button>
                </template>

                <button
                  v-if="p.status === 'ready' || p.status === 'manual' || Boolean(p.fbUid)"
                  type="button"
                  class="pbtn"
                  :disabled="
                    p.status === 'queued' || p.status === 'surfing' || !store.state.camoufoxInstalled
                  "
                  title="Trích cookie Facebook mới nhất từ hồ sơ này đẩy ngược về mục Nick Facebook trên điện thoại"
                  @click="pushProfile = p"
                >
                  <Upload class="h-4 w-4" />
                  Đẩy về nick FB
                </button>

                <button
                  type="button"
                  class="pbtn"
                  title="Xem chi tiết cấu hình máy ảo & dấu vân tay"
                  @click="openFingerprintDialog(p)"
                >
                  <Fingerprint class="h-4 w-4" />
                  Thông số
                </button>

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

        <!-- ==================== TAB 1B: GIẢ LẬP ANDROID (LDPlayer + ADB) ==================== -->
        <template v-else-if="store.status === 'online' && store.state && activeTab === 'emulator'">
          <PcEmulatorTab />
        </template>

        <!-- ==================== TAB 2: KHO PROXY ==================== -->
        <template v-else-if="store.status === 'online' && store.state && activeTab === 'proxies'">
          <div class="pcard flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-[15px] font-bold text-white">Kho Proxy dùng chung</h2>
              <p class="mt-0.5 text-xs text-[#93a3b4]">
                Lưu sẵn dàn Proxy dân cư tại đây để chọn nhanh khi tạo hồ sơ và theo dõi xem mỗi
                proxy đang gắn bao nhiêu nick.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="pbtn"
                @click="
                  bulkErr = '';
                  bulkOpen = true;
                "
              >
                <ListPlus class="h-4 w-4" />
                Nhập nhiều dòng
              </button>
              <button type="button" class="pbtn is-main" @click="openAddPoolProxy">
                <Plus class="h-4 w-4" />
                Thêm 1 proxy
              </button>
            </div>
          </div>

          <div v-if="store.proxies.length === 0" class="pcard py-10 text-center">
            <Network class="mx-auto h-10 w-10 text-slate-500" />
            <h3 class="mt-3 text-[15px] font-bold text-white">Kho Proxy đang trống</h3>
            <p class="mx-auto mt-1 max-w-md text-[13.5px] text-[#93a3b4]">
              Nếu anh chỉ chạy 1–2 nick bằng Wi-Fi nhà thì chưa cần proxy. Từ 3 nick trở lên nên
              thêm Proxy dân cư VN vào đây để mỗi nick giữ 1 IP sạch cố định.
            </p>
          </div>

          <div v-else class="grid grid-cols-1 gap-3">
            <article v-for="px in store.proxies" :key="px.id" class="pcard">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="text-[15px] font-bold text-white">{{ px.name }}</h3>
                    <span class="rounded-md bg-white/8 px-2 py-0.5 text-[11.5px] font-semibold text-sky-200 uppercase">
                      {{ px.type }}
                    </span>
                    <span
                      class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                      :class="
                        px.assignedCount === 0
                          ? 'bg-white/8 text-slate-300'
                          : px.assignedCount === 1
                            ? 'bg-emerald-500/20 text-[#7ee0a0]'
                            : 'bg-amber-500/20 text-[#ffc857]'
                      "
                    >
                      Đang gắn {{ px.assignedCount }} hồ sơ
                    </span>
                  </div>

                  <p class="font-mono text-xs text-[#b7c4d1]">{{ px.summary }}</p>
                  <p v-if="px.note" class="text-xs text-[#93a3b4]">{{ px.note }}</p>

                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span v-if="px.lastIp && !px.lastError" class="text-[#7ee0a0]">
                      ✓ IP {{ px.lastIp
                      }}<template v-if="px.lastCountry"> · {{ px.lastCountry }}</template> ·
                      {{ px.lastLatencyMs }}ms
                    </span>
                    <span v-else-if="px.lastError" class="text-[#ffb4a8]">
                      ✗ {{ px.lastError }}
                    </span>
                    <span v-if="px.lastCheckedAt" class="text-[#7f8fa0]">
                      Kiểm tra {{ formatRelativeTime(px.lastCheckedAt) }}
                    </span>
                  </div>
                </div>

                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    class="pbtn"
                    :disabled="testingPoolId === px.id"
                    @click="testSavedPoolProxy(px)"
                  >
                    <Loader2 v-if="testingPoolId === px.id" class="h-4 w-4 animate-spin" />
                    <Globe v-else class="h-4 w-4" />
                    Kiểm tra IP
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    title="Sửa proxy"
                    aria-label="Sửa proxy"
                    @click="openEditPoolProxy(px)"
                  >
                    <Pencil class="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    class="icon-btn text-[#ffb4a8]"
                    title="Xóa proxy"
                    aria-label="Xóa proxy"
                    @click="removePoolProxy(px)"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </div>
              </div>
            </article>
          </div>
        </template>

        <!-- ==================== TAB 3: KỊCH BẢN TỰ ĐỘNG ==================== -->
        <template v-else-if="store.status === 'online' && store.state && activeTab === 'automation'">
          <PcWorkflowTab>
            <template #default-settings>
              <template v-if="draft">
          <!-- Khối 1: Tài nguyên chung -->
          <div class="pcard space-y-4">
            <h2 class="text-[15px] font-bold text-white">Cửa sổ trình duyệt & tài nguyên máy</h2>

            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="min-w-0">
                <p class="font-semibold text-white">Số cửa sổ chạy tự động cùng lúc</p>
                <p class="text-xs text-[#93a3b4]">
                  Máy anh có <strong>{{ store.state.system.totalRamGb }} GB RAM</strong> (đang trống
                  {{ store.state.system.freeRamGb }} GB) · Khuyên dùng
                  <strong>1–{{ store.state.system.recommendedConcurrency }} cửa sổ</strong> cho mượt.
                  Chọn nhiều hồ sơ hơn thì tự xếp hàng đợi.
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
              Mở {{ draft.concurrency }} cửa sổ cùng lúc ước tính cần khoảng
              {{ Math.round(draft.concurrency * 0.45 * 10) / 10 }} GB RAM. Anh vẫn chỉnh chạy tự do
              được nếu máy còn đủ RAM trống.
            </p>

            <div class="flex items-center justify-between gap-3 border-t border-white/6 pt-4">
              <div class="min-w-0">
                <p class="font-semibold text-white">Chạy ẩn cửa sổ trình duyệt (chạy ngầm)</p>
                <p class="text-xs text-[#93a3b4]">
                  <strong>Tắt (khuyên dùng):</strong> Hiện cửa sổ thật để nhìn máy lướt và ít bị soi
                  hơn. <strong>Bật:</strong> Chạy ngầm hoàn toàn cho gọn màn hình. *(Nút "Mở trình
                  duyệt" luôn hiện cửa sổ.)*
                </p>
              </div>
              <SwitchToggle
                :model-value="draft.headless"
                label="Chạy ẩn cửa sổ trình duyệt"
                @update:model-value="(v) => patchDraft('headless', v)"
              />
            </div>
          </div>

          <!-- Khối 2: Kịch bản #1 — Lướt bảng tin Facebook -->
          <div class="pcard space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 class="text-[15px] font-bold text-white">Kịch bản #1: Lướt bảng tin Facebook</h2>
                <p class="mt-0.5 text-xs text-[#93a3b4]">
                  Chỉ cuộn bảng tin nuôi nick tự nhiên — không đăng bài, không bình luận, không nhắn tin.
                </p>
              </div>
              <span class="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-[#7ee0a0]">
                Đang hoạt động
              </span>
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
                <p class="text-xs font-semibold text-[#93a3b4]">Dừng đọc bài mỗi đợt cuộn (giây)</p>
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
                    Mở xem ảnh vài giây rồi đóng ngay giữ nguyên vị trí bảng tin (không tải lại trang).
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
                      Mặc định tắt để 100% chỉ đọc bài. Khi bật chỉ bấm nút Thích nhẹ, có giới hạn.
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

          <!-- Khối 3: Tự động chạy định kỳ khi máy tính đang bật -->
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

            <div v-if="draft.autoScheduleEnabled" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
            </template>
          </PcWorkflowTab>
        </template>

        <!-- ==================== TAB 4: NHẬT KÝ ==================== -->
        <template v-else-if="store.status === 'online' && store.state && activeTab === 'logs'">
          <div class="pcard space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <label for="log-filter" class="text-xs text-[#93a3b4]">Lọc theo hồ sơ:</label>
                <select id="log-filter" v-model="logFilter" class="field w-auto py-1.5 text-xs">
                  <option value="all">Tất cả ({{ store.logs.length }})</option>
                  <option v-for="p in store.profiles" :key="p.id" :value="p.id">
                    {{ p.name }}
                  </option>
                </select>
              </div>
              <button v-if="store.logs.length > 0" type="button" class="pbtn is-bad" @click="clearAllLogs">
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
    sub="Trên máy tính dùng 127.0.0.1 · Trên điện thoại dùng địa chỉ Tailscale HTTPS"
    @close="connOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="saveConnection()">
      <div>
        <div class="flex items-center justify-between gap-2">
          <label class="block text-[13px] text-[#93a3b4]" for="pc-url">Địa chỉ Trạm PC</label>
          <button
            type="button"
            class="chip h-6 px-2 text-[11px]"
            @click="connUrl = DEFAULT_PC_BROWSER_URL"
          >
            Mặc định máy tính
          </button>
        </div>
        <input
          id="pc-url"
          v-model="connUrl"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="http://127.0.0.1:3849 hoặc https://ten-may.ts.net:8443"
          class="field mt-1.5"
        />
        <p class="mt-1.5 text-xs leading-relaxed text-[#7f8fa0]">
          • <strong>Mở trên máy tính:</strong> dùng <code>http://127.0.0.1:3849</code>.<br />
          • <strong>Mở trên điện thoại (qua Tailscale):</strong> dùng <code>https://&lt;tên-máy&gt;.ts.net:8443</code> (xem chính xác trong file <code>xem-ma-ket-noi.bat</code> trên PC).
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
          placeholder="Dán mã từ xem-ma-ket-noi.bat..."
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

  <!-- ==================== DIALOG THÊM / SỬA HỒ SƠ ==================== -->
  <PageDialog
    v-if="editOpen"
    :title="editingId ? 'Sửa hồ sơ trình duyệt' : 'Tạo hồ sơ máy ảo mới'"
    sub="Mỗi hồ sơ giữ một dấu vân tay máy tính và phiên đăng nhập độc lập"
    wide
    @close="editOpen = false"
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
          <label class="block text-[13px] text-[#93a3b4]" for="prof-group">Nhóm / Thư mục</label>
          <input
            id="prof-group"
            v-model="formGroup"
            type="text"
            list="group-presets"
            placeholder="Facebook, TikTok, Gmail..."
            class="field mt-1.5"
          />
          <datalist id="group-presets">
            <option v-for="g in [...new Set([...GROUP_PRESETS, ...store.groups])]" :key="g" :value="g" />
          </datalist>
        </div>
      </div>

      <div>
        <label class="block text-[13px] text-[#93a3b4]" for="prof-url">Trang mở mặc định khi bấm "Mở trình duyệt"</label>
        <input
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
        <label class="block text-[13px] text-[#93a3b4]" for="prof-note">Ghi chú (không bắt buộc)</label>
        <input
          id="prof-note"
          v-model="formNote"
          type="text"
          placeholder="VD: Nick chính, chạy quảng cáo, proxy Viettel..."
          class="field mt-1.5"
        />
      </div>

      <div class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3">
        <div>
          <p class="font-semibold text-white">Cho phép chạy kịch bản tự động</p>
          <p class="text-xs text-[#93a3b4]">Tắt đi nếu hồ sơ này chỉ dùng để mở tay.</p>
        </div>
        <SwitchToggle v-model="formEnabled" label="Cho phép chạy tự động" />
      </div>

      <!-- Khối Proxy 3 chế độ -->
      <div class="space-y-3 rounded-xl bg-[#0e1621] p-3.5">
        <p class="font-semibold text-white">Cấu hình mạng / Proxy</p>
        <div class="flex flex-wrap gap-1.5">
          <button
            type="button"
            class="chip"
            :class="formProxyMode === 'none' ? 'is-on' : ''"
            @click="formProxyMode = 'none'"
          >
            Mạng trực tiếp
          </button>
          <button
            type="button"
            class="chip"
            :class="formProxyMode === 'pool' ? 'is-on' : ''"
            @click="formProxyMode = 'pool'"
          >
            Chọn từ Kho Proxy ({{ store.proxies.length }})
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
            Kho Proxy đang trống. Anh có thể sang tab <strong>Kho Proxy</strong> để thêm trước, hoặc
            chọn <strong>Nhập proxy riêng</strong> ngay đây.
          </div>
          <select v-else v-model="formProxyId" class="field bg-[#17212b]">
            <option value="">-- Chọn 1 proxy trong kho --</option>
            <option v-for="px in store.proxies" :key="px.id" :value="px.id">
              {{ px.name }} · {{ px.summary }} ({{ px.assignedCount }} hồ sơ)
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

  <!-- ==================== DIALOG THÊM / SỬA 1 PROXY TRONG KHO ==================== -->
  <PageDialog
    v-if="poolDialogOpen"
    :title="poolEditId ? 'Sửa proxy trong kho' : 'Thêm proxy vào Kho Proxy'"
    wide
    @close="poolDialogOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="savePoolProxy">
      <div>
        <label class="block text-xs text-[#93a3b4]" for="pl-name">Tên gợi nhớ (VD: Viettel HCM #1)</label>
        <input id="pl-name" v-model="poolName" type="text" placeholder="Để trống tự lấy theo IP:cổng" class="field mt-1" />
      </div>
      <div>
        <label class="block text-xs text-[#93a3b4]" for="pl-quick">Dán nhanh cả chuỗi</label>
        <input
          id="pl-quick"
          v-model="poolQuick"
          type="text"
          spellcheck="false"
          placeholder="103.12.34.56:8080:user:pass hoặc socks5://user:pass@host:port"
          class="field mt-1"
          @input="applyPoolQuick"
        />
      </div>
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div class="sm:col-span-3">
          <label class="block text-xs text-[#93a3b4]" for="pl-type">Loại</label>
          <select id="pl-type" v-model="poolType" class="field mt-1">
            <option value="http">HTTP</option>
            <option value="https">HTTPS</option>
            <option value="socks5">SOCKS5</option>
          </select>
        </div>
        <div class="sm:col-span-6">
          <label class="block text-xs text-[#93a3b4]" for="pl-host">Địa chỉ</label>
          <input id="pl-host" v-model="poolHost" type="text" spellcheck="false" placeholder="103.12.34.56" class="field mt-1" />
        </div>
        <div class="sm:col-span-3">
          <label class="block text-xs text-[#93a3b4]" for="pl-port">Cổng</label>
          <input id="pl-port" v-model="poolPort" type="text" inputmode="numeric" placeholder="8080" class="field mt-1" />
        </div>
      </div>
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <label class="block text-xs text-[#93a3b4]" for="pl-user">Tên (nếu có)</label>
          <input id="pl-user" v-model="poolUser" type="text" spellcheck="false" class="field mt-1" />
        </div>
        <div>
          <label class="block text-xs text-[#93a3b4]" for="pl-pass">Mật khẩu (nếu có)</label>
          <input
            id="pl-pass"
            v-model="poolPass"
            type="password"
            autocomplete="new-password"
            :placeholder="poolHadAuth ? 'Giữ nguyên nếu để trống' : '••••••'"
            class="field mt-1"
          />
        </div>
      </div>
      <div>
        <label class="block text-xs text-[#93a3b4]" for="pl-note">Ghi chú (nhà mạng / ngày hết hạn)</label>
        <input id="pl-note" v-model="poolNote" type="text" placeholder="VD: Hết hạn 30/01" class="field mt-1" />
      </div>
      <p v-if="poolErr" class="text-xs text-[#ffb4a8]">{{ poolErr }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="poolDialogOpen = false">Hủy</button>
        <button type="submit" class="pbtn is-main" :disabled="poolSaving">
          <Loader2 v-if="poolSaving" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" />
          {{ poolEditId ? 'Lưu proxy' : 'Thêm vào kho' }}
        </button>
      </div>
    </form>
  </PageDialog>

  <!-- ==================== DIALOG NHẬP NHIỀU PROXY ==================== -->
  <PageDialog
    v-if="bulkOpen"
    title="Nhập nhiều Proxy vào kho"
    sub="Mỗi dòng 1 proxy — hỗ trợ thêm tên trước dấu |"
    wide
    @close="bulkOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="submitBulkProxies">
      <div>
        <label class="block text-xs text-[#93a3b4]" for="bk-type">Loại mặc định (nếu dòng không ghi http:// hay socks5://)</label>
        <select id="bk-type" v-model="bulkType" class="field mt-1 w-40">
          <option value="http">HTTP</option>
          <option value="https">HTTPS</option>
          <option value="socks5">SOCKS5</option>
        </select>
      </div>
      <div>
        <label class="block text-xs text-[#93a3b4]" for="bk-text">Danh sách proxy</label>
        <textarea
          id="bk-text"
          v-model="bulkText"
          rows="6"
          spellcheck="false"
          placeholder="Viettel HCM 1 | 103.12.34.56:8080:user:pass&#10;socks5://user:pass@103.12.34.57:1080&#10;103.12.34.58:8080"
          class="field mt-1 font-mono text-xs"
        />
      </div>
      <p v-if="bulkErr" class="text-xs text-[#ffb4a8]">{{ bulkErr }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="bulkOpen = false">Hủy</button>
        <button type="submit" class="pbtn is-main" :disabled="bulkBusy || !bulkText.trim()">
          <Loader2 v-if="bulkBusy" class="h-4 w-4 animate-spin" />
          <ListPlus v-else class="h-4 w-4" />
          Nhập vào kho
        </button>
      </div>
    </form>
  </PageDialog>

  <!-- ==================== DIALOG THÔNG SỐ & CUSTOM TRÌNH DUYỆT ẢO ==================== -->
  <PageDialog
    v-if="fpOpen && fpProfile"
    :title="`Thông số trình duyệt ảo — ${fpProfile.name}`"
    sub="Xem và tự tùy chỉnh cấu hình máy ảo (tự rào tránh thông số mâu thuẫn)"
    wide
    @close="fpOpen = false"
  >
    <div v-if="fpLoading" class="flex items-center justify-center gap-2 py-10 text-sm text-[#93a3b4]">
      <Loader2 class="h-5 w-5 animate-spin" />
      Đang đọc thông số máy ảo từ PC...
    </div>

    <div v-else-if="fpErr && !fpDraft" class="space-y-3 py-4">
      <p class="text-sm text-[#ffb4a8]">{{ fpErr }}</p>
      <p class="text-xs text-[#93a3b4]">
        Nếu anh vừa cập nhật app, hãy tắt rồi mở lại cửa sổ <code>bat-trinh-duyet-ao.bat</code> trên máy tính nhé.
      </p>
    </div>

    <form v-else-if="fpData && fpDraft" class="space-y-3.5" @submit.prevent="saveFingerprintCustom">
      <p
        v-if="fpLocked"
        class="rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-[#ffc857]"
      >
        Hồ sơ này đang mở trình duyệt. Hãy đóng cửa sổ trình duyệt trước rồi mới lưu thay đổi thông số.
      </p>

      <fieldset :disabled="fpLocked || fpSaving || fpRegenerating" class="space-y-3.5 disabled:opacity-60">
        <!-- 1. Hệ điều hành -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Hệ điều hành (OS)</p>
            <span class="text-[11.5px] text-[#7f8fa0]">Tự khớp User-Agent & danh sách card đồ họa</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="item in [
                { id: 'windows' as const, label: 'Windows' },
                { id: 'macos' as const, label: 'macOS' },
                { id: 'linux' as const, label: 'Linux' },
              ]"
              :key="item.id"
              type="button"
              class="chip"
              :class="fpDraft.osKey === item.id ? 'is-on' : ''"
              @click="setFpOs(item.id)"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <!-- 2. Card đồ họa WebGL -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <label for="fp-gpu" class="text-xs font-semibold text-[#93a3b4]">
              Card đồ họa giả lập (WebGL — {{ fpGpuOptions.length }} mẫu thật cho {{ fpDraft.osKey }})
            </label>
            <button
              type="button"
              class="chip h-6 px-2 text-[11.5px]"
              :disabled="fpGpuOptions.length <= 1"
              @click="shuffleFpGpu"
            >
              <RefreshCw class="h-3 w-3" />
              Đổi ngẫu nhiên
            </button>
          </div>
          <select
            v-if="fpGpuOptions.length > 0"
            id="fp-gpu"
            v-model.number="fpDraft.webglIndex"
            class="field bg-[#17212b] text-xs"
            @change="fpDirty = true"
          >
            <option v-for="(g, i) in fpGpuOptions" :key="`${g.vendor}-${g.renderer}`" :value="i">
              {{ g.vendor }} — {{ g.renderer }}
            </option>
          </select>
          <p v-else class="font-mono text-xs text-slate-300">{{ fpData.webglVendor }} · {{ fpData.webglRenderer }}</p>
        </div>

        <!-- 3. Màn hình ảo & Cỡ cửa sổ -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2.5">
          <p class="text-xs font-semibold text-[#93a3b4]">Màn hình ảo (Screen) & Cỡ cửa sổ trình duyệt</p>
          <div v-if="fpPresets" class="flex flex-wrap gap-1.5">
            <button
              v-for="[sw, sh] in fpPresets.screens"
              :key="`${sw}x${sh}`"
              type="button"
              class="chip h-6 px-2.5 text-[11.5px]"
              :class="fpDraft.screenWidth === sw && fpDraft.screenHeight === sh ? 'is-on' : ''"
              @click="pickFpScreen(sw, sh)"
            >
              {{ sw }}×{{ sh }}
            </button>
          </div>
          <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-sw">Màn hình rộng</label>
              <input
                id="fp-sw"
                v-model.number="fpDraft.screenWidth"
                type="number"
                min="800"
                max="3840"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-sh">Màn hình cao</label>
              <input
                id="fp-sh"
                v-model.number="fpDraft.screenHeight"
                type="number"
                min="600"
                max="2160"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-ww">Cửa sổ rộng</label>
              <input
                id="fp-ww"
                v-model.number="fpDraft.windowWidth"
                type="number"
                min="640"
                :max="fpDraft.screenWidth"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-wh">Cửa sổ cao</label>
              <input
                id="fp-wh"
                v-model.number="fpDraft.windowHeight"
                type="number"
                min="480"
                :max="fpDraft.screenHeight"
                class="field mt-1 bg-[#17212b] text-center text-xs tabular-nums"
                @input="fpDirty = true"
              />
            </div>
            <div class="col-span-2 sm:col-span-1">
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-dpr">Tỷ lệ ảnh</label>
              <select
                id="fp-dpr"
                v-model.number="fpDraft.devicePixelRatio"
                class="field mt-1 bg-[#17212b] text-xs"
                @change="fpDirty = true"
              >
                <option v-for="d in fpPresets?.dprOptions || [1, 1.25, 1.5, 2]" :key="d" :value="d">
                  {{ d }}x
                </option>
              </select>
            </div>
          </div>
        </div>

        <!-- 4. CPU & WebRTC -->
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Số nhân CPU giả lập</p>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="c in fpPresets?.cpuOptions || [2, 4, 6, 8, 12, 16]"
                :key="c"
                type="button"
                class="chip h-7 px-2.5 text-xs"
                :class="fpDraft.cpuCores === c ? 'is-on' : ''"
                @click="
                  fpDraft.cpuCores = c;
                  fpDirty = true;
                "
              >
                {{ c }}
              </button>
            </div>
          </div>

          <div class="rounded-xl bg-[#0e1621] p-3 space-y-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Chống rò IP WebRTC</p>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="m in [
                  { id: 'auto' as const, label: 'Theo Proxy' },
                  { id: 'block' as const, label: 'Luôn chặn' },
                  { id: 'allow' as const, label: 'Mở mặc định' },
                ]"
                :key="m.id"
                type="button"
                class="chip h-7 px-2.5 text-xs"
                :class="fpDraft.webrtcMode === m.id ? 'is-on' : ''"
                @click="
                  fpDraft.webrtcMode = m.id;
                  fpDirty = true;
                "
              >
                {{ m.label }}
              </button>
            </div>
          </div>
        </div>

        <!-- 5. Ngôn ngữ & Múi giờ -->
        <div class="rounded-xl bg-[#0e1621] p-3 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-xs font-semibold text-[#93a3b4]">Ngôn ngữ & Múi giờ</p>
            <select
              v-if="fpPresets"
              class="field w-auto bg-[#17212b] py-1 text-xs"
              value=""
              @change="applyLocalePreset(($event.target as HTMLSelectElement).value)"
            >
              <option value="">Chọn nhanh quốc gia...</option>
              <option v-for="(loc, i) in fpPresets.locales" :key="loc.label" :value="i">
                {{ loc.label }}
              </option>
            </select>
          </div>
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-locale">Ngôn ngữ (Locale)</label>
              <input
                id="fp-locale"
                v-model="fpDraft.locale"
                type="text"
                spellcheck="false"
                placeholder="vi-VN"
                class="field mt-1 bg-[#17212b] text-xs"
                @input="fpDirty = true"
              />
            </div>
            <div>
              <label class="block text-[11px] text-[#7f8fa0]" for="fp-tz">Múi giờ (Timezone)</label>
              <input
                id="fp-tz"
                v-model="fpDraft.timezone"
                type="text"
                spellcheck="false"
                placeholder="Asia/Ho_Chi_Minh"
                class="field mt-1 bg-[#17212b] text-xs"
                @input="fpDirty = true"
              />
            </div>
          </div>
        </div>

        <!-- 6. Mã Canvas & Font Seed -->
        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div class="rounded-xl bg-[#0e1621] p-3">
            <div class="flex items-center justify-between">
              <label for="fp-canvas" class="text-[11.5px] text-[#93a3b4]">Mã vẽ Canvas (-50 → 50)</label>
              <button
                type="button"
                class="chip h-6 px-2 text-[11px]"
                @click="
                  fpDraft.canvasOffset = Math.floor(Math.random() * 101) - 50;
                  fpDirty = true;
                "
              >
                Random
              </button>
            </div>
            <input
              id="fp-canvas"
              v-model.number="fpDraft.canvasOffset"
              type="number"
              min="-50"
              max="50"
              class="field mt-1.5 bg-[#17212b] font-mono text-xs tabular-nums"
              @input="fpDirty = true"
            />
          </div>

          <div class="rounded-xl bg-[#0e1621] p-3">
            <div class="flex items-center justify-between">
              <label for="fp-font" class="text-[11.5px] text-[#93a3b4]">Mã khoảng cách Font</label>
              <button
                type="button"
                class="chip h-6 px-2 text-[11px]"
                @click="
                  fpDraft.fontSeed = Math.floor(Math.random() * 1_073_741_824);
                  fpDirty = true;
                "
              >
                Random
              </button>
            </div>
            <input
              id="fp-font"
              v-model.number="fpDraft.fontSeed"
              type="number"
              min="0"
              max="1073741823"
              class="field mt-1.5 bg-[#17212b] font-mono text-xs tabular-nums"
              @input="fpDirty = true"
            />
          </div>
        </div>
      </fieldset>

      <!-- Thông tin lõi tự đồng bộ (chỉ đọc) -->
      <div class="rounded-xl bg-[#0e1621]/70 p-3 space-y-1.5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2 text-[#93a3b4]">
          <span>Lõi: <strong class="text-slate-200">{{ fpData.engine }}</strong></span>
          <span class="text-[#7ee0a0]">WebDriver: Đã ẩn (false)</span>
        </div>
        <p class="break-all font-mono text-[11.5px] text-slate-300">UA: {{ fpData.userAgent }}</p>
        <p class="break-all font-mono text-[11px] text-[#7f8fa0]">Thư mục: {{ fpData.profileDir }}</p>
      </div>

      <p v-if="fpErr" class="text-xs text-[#ffb4a8]">{{ fpErr }}</p>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="pbtn"
            :disabled="fpRegenerating || fpLocked"
            @click="regenerateFingerprint"
          >
            <Loader2 v-if="fpRegenerating" class="h-4 w-4 animate-spin" />
            <RefreshCw v-else class="h-4 w-4" />
            Ngẫu nhiên hết
          </button>
          <button type="button" class="pbtn" @click="copyFingerprintSummary">
            <Copy class="h-4 w-4" />
            Sao chép
          </button>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" class="pbtn" @click="fpOpen = false">Đóng</button>
          <button
            type="submit"
            class="pbtn is-main"
            :disabled="fpSaving || fpLocked || !fpDirty"
          >
            <Loader2 v-if="fpSaving" class="h-4 w-4 animate-spin" />
            <Check v-else class="h-4 w-4" />
            Lưu thông số
          </button>
        </div>
      </div>
    </form>
  </PageDialog>

  <!-- ==================== DIALOG NẠP COOKIE FACEBOOK ==================== -->
  <PageDialog
    v-if="cookieOpen && cookieProfile"
    :title="`Nạp cookie Facebook cho ${cookieProfile.name}`"
    sub="Chỉ lưu cục bộ trong thư mục trình duyệt trên máy tính của anh"
    wide
    @close="!cookieBusy && (cookieOpen = false)"
  >
    <form class="space-y-3.5" @submit.prevent="submitCookies">
      <!-- Chọn nguồn: Từ nick FB đã lưu hoặc Dán tay -->
      <div class="grid grid-cols-2 gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-xl border px-3 py-2 text-left transition"
          :class="
            cookieMode === 'pick'
              ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
              : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
          "
          :disabled="cookieBusy"
          @click="cookieMode = 'pick'"
        >
          <span class="block text-[13px] font-semibold">Chọn từ nick FB đã lưu</span>
          <span class="block text-[11.5px] text-[#93a3b4]">
            {{ fbCookieAccounts.length }} nick có cookie trên điện thoại
          </span>
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl border px-3 py-2 text-left transition"
          :class="
            cookieMode === 'paste'
              ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
              : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
          "
          :disabled="cookieBusy"
          @click="cookieMode = 'paste'"
        >
          <span class="block text-[13px] font-semibold">Dán chuỗi cookie tay</span>
          <span class="block text-[11.5px] text-[#93a3b4]">Dạng c_user=...; xs=... hoặc JSON</span>
        </button>
      </div>

      <!-- Chế độ 1: Chọn từ nick FB đã lưu -->
      <div v-if="cookieMode === 'pick'" class="space-y-3">
        <div class="flex items-center gap-2">
          <div class="relative flex-1">
            <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]" />
            <input
              v-model="cookieNickSearch"
              type="search"
              placeholder="Tìm tên nick, UID, ghi chú..."
              class="field !pl-9 !py-1.5 text-sm"
              :disabled="cookieBusy"
            />
          </div>
          <button
            type="button"
            class="icon-btn"
            title="Tải lại danh sách nick FB"
            :disabled="cookieBusy || fbPersonal.loadState === 'loading'"
            @click="fbPersonal.load(false)"
          >
            <RefreshCw class="h-4 w-4" :class="fbPersonal.loadState === 'loading' && 'animate-spin'" />
          </button>
        </div>

        <div
          v-if="fbPersonal.loadState === 'loading' && !fbCookieAccounts.length"
          class="py-8 text-center text-xs text-[#93a3b4]"
        >
          <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-(--chat-accent)" />
          Đang tải danh sách nick Facebook...
        </div>

        <p
          v-else-if="fbPersonal.loadError && !fbCookieAccounts.length"
          class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          {{ fbPersonal.loadError }}
        </p>

        <div
          v-else-if="!fbCookieAccounts.length"
          class="rounded-xl bg-[#0e1621] p-5 text-center text-xs text-[#93a3b4]"
        >
          Chưa có nick Facebook nào lưu cookie trên điện thoại. Anh có thể chuyển sang tab
          <strong>Dán chuỗi cookie tay</strong>.
        </div>

        <div v-else class="max-h-60 space-y-1.5 overflow-y-auto pr-1">
          <button
            v-for="acc in filteredFbCookieAccounts"
            :key="acc.id"
            type="button"
            class="flex w-full cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition"
            :class="
              cookiePickedNickId === acc.id
                ? 'border-(--chat-accent) bg-(--chat-accent)/15'
                : 'border-white/8 bg-[#0e1621] hover:border-white/20'
            "
            :disabled="cookieBusy"
            @click="cookiePickedNickId = acc.id"
          >
            <span
              class="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border transition"
              :class="
                cookiePickedNickId === acc.id
                  ? 'border-(--chat-main) bg-(--chat-main) text-white'
                  : 'border-slate-500 text-transparent'
              "
            >
              <Check class="h-3 w-3" />
            </span>
            <span class="min-w-0 flex-1 space-y-0.5">
              <span class="flex flex-wrap items-center gap-1.5">
                <strong class="truncate text-[13.5px] text-white">{{ acc.name || acc.uid }}</strong>
                <span
                  class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                  :class="
                    acc.status === 'live'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : acc.status === 'checkpoint'
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-amber-500/15 text-amber-200'
                  "
                >
                  {{
                    acc.status === 'live'
                      ? 'Hoạt động'
                      : acc.status === 'checkpoint'
                        ? 'Checkpoint'
                        : 'Hết hạn'
                  }}
                </span>
                <span
                  v-if="cookieProfile.fbUid && acc.uid === cookieProfile.fbUid"
                  class="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[11px] text-sky-200"
                >
                  Khớp hồ sơ này
                </span>
              </span>
              <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[#93a3b4]">
                <span>UID {{ acc.uid }}</span>
                <span class="inline-flex items-center gap-1">
                  <Globe class="h-3 w-3" :class="acc.proxyEnabled ? 'text-sky-300' : 'opacity-50'" />
                  {{ acc.proxyEnabled ? acc.proxySummary : 'Không có proxy' }}
                </span>
                <span
                  v-if="acc.missingDeviceCookies.length"
                  class="inline-flex items-center gap-1 text-amber-300"
                >
                  <AlertTriangle class="h-3 w-3" />
                  Thiếu {{ acc.missingDeviceCookies.join(', ') }}
                </span>
              </span>
            </span>
          </button>
        </div>

        <div
          v-if="pickedFbAccount?.proxyEnabled"
          class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3"
        >
          <div class="min-w-0 flex-1">
            <p class="text-[13px] font-semibold text-white">
              Chép kèm Proxy của nick FB sang hồ sơ này
            </p>
            <p class="text-xs text-[#93a3b4]">
              {{ pickedFbAccount.proxySummary }} · Giúp 2 bên dùng cùng IP, giảm checkpoint.
            </p>
          </div>
          <SwitchToggle
            v-model="cookieCopyProxy"
            label="Chép kèm Proxy sang hồ sơ này"
            :disabled="cookieBusy"
          />
        </div>
      </div>

      <!-- Chế độ 2: Dán cookie tay -->
      <div v-else>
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
          Mẹo: Giữ đủ <code>datr</code>, <code>sb</code> hoặc dùng nút <strong>Mở trình duyệt</strong>
          đăng nhập trực tiếp để phiên bền nhất.
        </p>
      </div>

      <p v-if="cookieErr" class="text-xs text-[#ffb4a8]">{{ cookieErr }}</p>

      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" :disabled="cookieBusy" @click="cookieOpen = false">Hủy</button>
        <button
          type="submit"
          class="pbtn is-main"
          :disabled="
            cookieBusy || (cookieMode === 'pick' ? !cookiePickedNickId : !cookieText.trim())
          "
        >
          <Loader2 v-if="cookieBusy" class="h-4 w-4 animate-spin" />
          <Cookie v-else class="h-4 w-4" />
          {{ cookieBusy ? 'Đang nạp & kiểm tra...' : 'Nạp vào trình duyệt' }}
        </button>
      </div>
    </form>
  </PageDialog>

  <PcFbImportBatchDialog
    v-if="fbBatchOpen"
    :groups="store.groups"
    @close="fbBatchOpen = false"
  />

  <PcFbPushDialog
    v-if="pushProfile"
    :profile="pushProfile"
    @close="pushProfile = null"
  />
</template>

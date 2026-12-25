<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  AlertTriangle,
  CheckCircle2,
  Cookie,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  UserRound,
  X,
  XCircle,
} from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookQrLogin from '@/components/facebook/FacebookQrLogin.vue';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useToastStore } from '@/stores/toast';
import {
  facebookPersonalAvatarUrl,
  type FacebookPersonalAccount,
  type FacebookPersonalAuthMethod,
  type FacebookPersonalProxyInput,
  type FacebookPersonalProxyTestResult,
  type FacebookPersonalProxyType,
} from '@/utils/facebookApi';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const authStore = useAuthStore();
const personal = useFacebookPersonalStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

type LoginMode = 'qr' | FacebookPersonalAuthMethod;

// Form đăng nhập mới
const mode = ref<LoginMode>('qr');
const qrBusy = ref(false);
const cookieInput = ref('');
const tokenInput = ref('');
const showToken = ref(false);
const noteInput = ref('');
const userAgentInput = ref('');
const submitting = ref(false);

// Cấu hình Proxy trong form đăng nhập mới
const proxyEnabled = ref(false);
const proxyQuickInput = ref('');
const proxyType = ref<FacebookPersonalProxyType>('http');
const proxyHost = ref('');
const proxyPort = ref<string>('');
const proxyUsername = ref('');
const proxyPassword = ref('');
const testingProxy = ref(false);
const proxyTestResult = ref<FacebookPersonalProxyTestResult | null>(null);
const proxyTestError = ref('');

// Bộ lọc danh sách nick
const searchQuery = ref('');
const statusFilter = ref<'all' | 'live' | 'checkpoint' | 'expired'>('all');

// Trạng thái thao tác trên từng nick
const checkingAll = computed(() => personal.checkAllProgress !== null);
const busyById = ref<Record<string, string>>({});

// Modal cập nhật Cookie / Token cho nick đã có
const reloginTarget = ref<FacebookPersonalAccount | null>(null);
const reloginMode = ref<LoginMode>('qr');
const reloginCookie = ref('');
const reloginToken = ref('');
const reloginShowToken = ref(false);
const reloginBusy = ref(false);

// Modal sửa Proxy, ghi chú & User-Agent
const editTarget = ref<FacebookPersonalAccount | null>(null);
const editNote = ref('');
const editUserAgent = ref('');
const editProxyEnabled = ref(false);
const editProxyQuick = ref('');
const editProxyType = ref<FacebookPersonalProxyType>('http');
const editProxyHost = ref('');
const editProxyPort = ref<string>('');
const editProxyUsername = ref('');
const editProxyPassword = ref('');
const editTestingProxy = ref(false);
const editProxyResult = ref<FacebookPersonalProxyTestResult | null>(null);
const editProxyError = ref('');
const editBusy = ref(false);

onMounted(() => {
  void personal.load();
});

interface CookieHint {
  ok: boolean;
  tone: 'ok' | 'warn' | 'error';
  uid: string;
  count: number;
  format: string;
  missingDevice: string[];
  message: string;
}

function inspectCookieText(raw: string): CookieHint | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const map = new Map<string, string>();
  let format = 'Cookie header';

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { cookies?: unknown[] }).cookies)
          ? (parsed as { cookies: unknown[] }).cookies
          : null;
      if (arr) {
        format = 'JSON (Extension / AppState)';
        for (const item of arr) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const domain = typeof obj.domain === 'string' ? obj.domain.toLowerCase() : '';
          if (domain && !domain.includes('facebook.com')) continue;
          const k = String(obj.name ?? obj.key ?? '').trim();
          const v = String(obj.value ?? '').trim();
          if (k && v) map.set(k, v);
        }
      }
    } catch {
      // Thử định dạng text bên dưới
    }
  }

  if (map.size === 0 && trimmed.includes('\t')) {
    format = 'Netscape cookies.txt';
    for (const line of trimmed.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || (t.startsWith('#') && !t.startsWith('#HttpOnly_'))) continue;
      const cols = t.replace(/^#HttpOnly_/, '').split('\t');
      if (cols.length >= 7 && cols[0].toLowerCase().includes('facebook.com')) {
        map.set(cols[5].trim(), cols[6].trim());
      }
    }
  }

  if (map.size === 0) {
    let src = trimmed;
    if (src.includes('|')) {
      const seg = src
        .split('|')
        .map((s) => s.trim())
        .find((s) => /\bc_user\s*=/i.test(s) && /\bxs\s*=/i.test(s));
      if (seg) {
        src = seg;
        format = 'Chuỗi định dạng |';
      }
    }
    src = src.replace(/^cookie\s*:\s*/i, '');
    for (const part of src.split(/[;\r\n]+/)) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim();
      const v = part.slice(eq + 1).trim();
      if (k && v) map.set(k, v);
    }
  }

  const cUser = map.get('c_user') || '';
  const xs = map.get('xs') || '';
  const hasUid = /^\d{5,30}$/.test(cUser);
  const hasXs = xs.length >= 10;
  const missingDevice = ['datr', 'sb'].filter((k) => !map.has(k));

  if (hasUid && hasXs) {
    if (missingDevice.length > 0) {
      return {
        ok: true,
        tone: 'warn',
        uid: cUser,
        count: map.size,
        format,
        missingDevice,
        message: `Nhận diện ${format} · UID ${cUser} · thiếu cookie thiết bị (${missingDevice.join(', ')}) — vẫn đăng nhập được nhưng dễ Checkpoint hơn, nên copy full cookie.`,
      };
    }
    return {
      ok: true,
      tone: 'ok',
      uid: cUser,
      count: map.size,
      format,
      missingDevice: [],
      message: `Cookie đầy đủ (${format}) · UID ${cUser} · có đủ c_user, xs, datr, sb (${map.size} trường)`,
    };
  }
  const missing: string[] = [];
  if (!hasUid) missing.push('c_user');
  if (!hasXs) missing.push('xs');
  return {
    ok: false,
    tone: 'error',
    uid: '',
    count: map.size,
    format,
    missingDevice,
    message: `Thiếu trường bắt buộc: ${missing.join(', ')}`,
  };
}

function inspectTokenText(raw: string): { ok: boolean; message: string } | null {
  let clean = raw.trim().replace(/^["']+|["']+$/g, '');
  if (!clean) return null;
  const m = clean.match(/(?:[?&#]|^)access_token=([A-Za-z0-9_|-]+)/i);
  if (m) clean = m[1];
  else if (clean.includes('|') && !/^\d+\|[A-Za-z0-9_-]+$/.test(clean)) {
    const seg = clean
      .split('|')
      .map((s) => s.trim())
      .find((s) => /^EA[A-Za-z0-9_-]{25,}$/.test(s));
    if (seg) clean = seg;
  }

  if (/^[A-Za-z0-9_|-]{20,2500}$/.test(clean)) {
    const prefix = clean.slice(0, 6);
    return {
      ok: true,
      message: `Nhận diện Token (${prefix}… · ${clean.length} ký tự)`,
    };
  }
  return {
    ok: false,
    message: 'Token không đúng dạng (thường bắt đầu bằng EAA..., không chứa khoảng trắng)',
  };
}

/** Tự phân tách chuỗi proxy dán nhanh (http://..., socks5://..., host:port:user:pass, host:port) */
function parseQuickProxy(
  raw: string,
  fallbackType: FacebookPersonalProxyType
): {
  type: FacebookPersonalProxyType;
  host: string;
  port: string;
  username: string;
  password: string;
} | null {
  const s = raw.trim();
  if (!s) return null;
  let type: FacebookPersonalProxyType = fallbackType;
  let rest = s;
  const sm = rest.match(/^(https?|socks5h?):\/\/(.+)$/i);
  if (sm) {
    const sc = sm[1].toLowerCase();
    type = sc.startsWith('socks5') ? 'socks5' : sc === 'https' ? 'https' : 'http';
    rest = sm[2].replace(/\/+$/, '');
  }
  let host = '';
  let port = '';
  let username = '';
  let password = '';
  if (rest.includes('@')) {
    const at = rest.lastIndexOf('@');
    const auth = rest.slice(0, at);
    const hp = rest.slice(at + 1);
    const c = auth.indexOf(':');
    if (c >= 0) {
      username = auth.slice(0, c);
      password = auth.slice(c + 1);
    } else {
      username = auth;
    }
    const idx = hp.lastIndexOf(':');
    if (idx > 0) {
      host = hp.slice(0, idx);
      port = hp.slice(idx + 1);
    }
  } else {
    const parts = rest.split(':');
    if (parts.length === 2 && /^\d{1,5}$/.test(parts[1])) {
      host = parts[0];
      port = parts[1];
    } else if (parts.length >= 4 && /^\d{1,5}$/.test(parts[1])) {
      host = parts[0];
      port = parts[1];
      username = parts[2];
      password = parts.slice(3).join(':');
    }
  }
  if (!host || !/^\d{1,5}$/.test(port)) return null;
  return { type, host, port, username, password };
}

function applyQuickProxyLogin(): void {
  const parsed = parseQuickProxy(proxyQuickInput.value, proxyType.value);
  if (!parsed) return;
  proxyType.value = parsed.type;
  proxyHost.value = parsed.host;
  proxyPort.value = parsed.port;
  proxyUsername.value = parsed.username;
  proxyPassword.value = parsed.password;
  proxyTestResult.value = null;
  proxyTestError.value = '';
}

function applyQuickProxyEdit(): void {
  const parsed = parseQuickProxy(editProxyQuick.value, editProxyType.value);
  if (!parsed) return;
  editProxyType.value = parsed.type;
  editProxyHost.value = parsed.host;
  editProxyPort.value = parsed.port;
  editProxyUsername.value = parsed.username;
  editProxyPassword.value = parsed.password;
  editProxyResult.value = null;
  editProxyError.value = '';
}

function buildLoginProxyPayload(): FacebookPersonalProxyInput | null {
  if (!proxyEnabled.value) return null;
  return {
    enabled: true,
    type: proxyType.value,
    host: proxyHost.value.trim(),
    port: Number(proxyPort.value) || 0,
    username: proxyUsername.value.trim() || undefined,
    password: proxyPassword.value || undefined,
  };
}

function buildEditProxyPayload(): FacebookPersonalProxyInput | null {
  if (!editProxyEnabled.value) return null;
  return {
    enabled: true,
    type: editProxyType.value,
    host: editProxyHost.value.trim(),
    port: Number(editProxyPort.value) || 0,
    username: editProxyUsername.value.trim() || undefined,
    password: editProxyPassword.value || undefined,
  };
}

async function handleTestLoginProxy(): Promise<void> {
  const payload = buildLoginProxyPayload();
  if (!payload || !payload.host || !payload.port) {
    toast.error('Hãy nhập Host và Port của Proxy trước khi kiểm tra');
    return;
  }
  testingProxy.value = true;
  proxyTestResult.value = null;
  proxyTestError.value = '';
  try {
    proxyTestResult.value = await personal.testProxy(payload);
    toast.success(`Proxy hoạt động tốt · IP ${proxyTestResult.value.ip}`);
  } catch (err) {
    proxyTestError.value = (err as Error).message;
    toast.error(proxyTestError.value);
  } finally {
    testingProxy.value = false;
  }
}

async function handleTestEditProxy(): Promise<void> {
  const payload = buildEditProxyPayload();
  if (!payload || !payload.host || !payload.port) {
    toast.error('Hãy nhập Host và Port của Proxy trước khi kiểm tra');
    return;
  }
  editTestingProxy.value = true;
  editProxyResult.value = null;
  editProxyError.value = '';
  try {
    editProxyResult.value = await personal.testProxy(payload, editTarget.value?.id);
    toast.success(`Proxy hoạt động tốt · IP ${editProxyResult.value.ip}`);
  } catch (err) {
    editProxyError.value = (err as Error).message;
    toast.error(editProxyError.value);
  } finally {
    editTestingProxy.value = false;
  }
}

function useCurrentBrowserUa(target: 'login' | 'edit'): void {
  const ua = navigator.userAgent || '';
  if (!ua) return;
  if (target === 'login') userAgentInput.value = ua;
  else editUserAgent.value = ua;
  toast.success('Đã điền User-Agent của trình duyệt hiện tại');
}

const cookieHint = computed(() => inspectCookieText(cookieInput.value));
const tokenHint = computed(() => inspectTokenText(tokenInput.value));
const reloginCookieHint = computed(() => inspectCookieText(reloginCookie.value));
const reloginTokenHint = computed(() => inspectTokenText(reloginToken.value));

const qrBlocked = computed(() =>
  proxyEnabled.value && (!proxyHost.value.trim() || !Number(proxyPort.value))
    ? 'Nhập đủ Host và Port của Proxy, hoặc bỏ tick Proxy.'
    : ''
);

const canSubmit = computed(() => {
  if (submitting.value || mode.value === 'qr') return false;
  if (proxyEnabled.value && (!proxyHost.value.trim() || !Number(proxyPort.value))) return false;
  if (mode.value === 'cookie') return Boolean(cookieInput.value.trim());
  if (mode.value === 'token') return Boolean(tokenInput.value.trim());
  return Boolean(cookieInput.value.trim() && tokenInput.value.trim());
});

const filteredAccounts = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return personal.accounts.filter((acc) => {
    if (statusFilter.value === 'live' && acc.status !== 'live') return false;
    if (statusFilter.value === 'checkpoint' && acc.status !== 'checkpoint') return false;
    if (
      statusFilter.value === 'expired' &&
      acc.status !== 'expired' &&
      acc.status !== 'error'
    ) {
      return false;
    }
    if (!q) return true;
    return (
      acc.name.toLowerCase().includes(q) ||
      acc.uid.includes(q) ||
      acc.username.toLowerCase().includes(q) ||
      acc.note.toLowerCase().includes(q) ||
      acc.proxySummary.toLowerCase().includes(q)
    );
  });
});

function avatarSrc(acc: FacebookPersonalAccount): string {
  if (!acc.hasAvatar || !authStore.idToken) return '';
  return facebookPersonalAvatarUrl(acc.id, authStore.idToken, personal.avatarVersion);
}

function resetLoginForm(): void {
  cookieInput.value = '';
  tokenInput.value = '';
  noteInput.value = '';
  userAgentInput.value = '';
  proxyQuickInput.value = '';
  proxyTestResult.value = null;
  proxyTestError.value = '';
}

function handleQrDone(account: FacebookPersonalAccount): void {
  resetLoginForm();
  toast.success(`Đã đăng nhập nick ${account.name} (${account.uid})`);
}

function handleReloginQrDone(account: FacebookPersonalAccount): void {
  reloginTarget.value = null;
  toast.success(`Đã cập nhật phiên cho nick ${account.name}`);
}

async function handleLogin(): Promise<void> {
  if (!canSubmit.value || mode.value === 'qr') return;
  submitting.value = true;
  try {
    const { account, updated } = await personal.login({
      mode: mode.value,
      cookie: mode.value === 'cookie' || mode.value === 'both' ? cookieInput.value : undefined,
      token: mode.value === 'token' || mode.value === 'both' ? tokenInput.value : undefined,
      note: noteInput.value.trim() || undefined,
      userAgent: userAgentInput.value.trim() || undefined,
      // Không bật thì bỏ trống: nick đã lưu giữ nguyên Proxy cũ, muốn gỡ thì vào phần cấu hình nick
      proxy: buildLoginProxyPayload() ?? undefined,
    });
    resetLoginForm();
    toast.success(
      updated
        ? `Đã cập nhật phiên cho nick ${account.name} (${account.uid})`
        : `Đã đăng nhập nick cá nhân ${account.name} (${account.uid})`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

async function handleCheckOne(acc: FacebookPersonalAccount): Promise<void> {
  if (busyById.value[acc.id]) return;
  busyById.value = { ...busyById.value, [acc.id]: 'check' };
  try {
    const updated = await personal.check(acc.id);
    if (updated.status === 'live') {
      toast.success(
        updated.lastError
          ? `Nick ${updated.name} còn Live (${updated.lastError})`
          : `Nick ${updated.name} đang Live bình thường`
      );
    } else if (updated.status === 'checkpoint') {
      toast.error(`Nick ${updated.name} đang bị Checkpoint`);
    } else {
      toast.error(updated.lastError || `Nick ${updated.name} đã hết hạn phiên`);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    const next = { ...busyById.value };
    delete next[acc.id];
    busyById.value = next;
  }
}

async function handleCheckAll(): Promise<void> {
  if (checkingAll.value || personal.accounts.length === 0) return;
  try {
    const { checked, skipped } = await personal.checkAll();
    const skipText = skipped > 0 ? ` (bỏ qua ${skipped} nick vừa check)` : '';
    toast.success(
      `Đã kiểm tra ${checked} nick${skipText}: ${personal.liveCount}/${personal.accounts.length} Live`
    );
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function openReloginModal(acc: FacebookPersonalAccount): void {
  reloginTarget.value = acc;
  reloginMode.value = acc.hasToken && !acc.hasCookie ? 'token' : 'qr';
  reloginCookie.value = '';
  reloginToken.value = '';
  reloginShowToken.value = false;
}

async function handleReloginSubmit(): Promise<void> {
  const acc = reloginTarget.value;
  if (!acc || reloginBusy.value || reloginMode.value === 'qr') return;
  reloginBusy.value = true;
  try {
    const { account } = await personal.login({
      mode: reloginMode.value,
      cookie:
        reloginMode.value === 'cookie' || reloginMode.value === 'both'
          ? reloginCookie.value
          : undefined,
      token:
        reloginMode.value === 'token' || reloginMode.value === 'both'
          ? reloginToken.value
          : undefined,
      accountId: acc.id,
    });
    reloginTarget.value = null;
    toast.success(`Đã cập nhật phiên cho nick ${account.name}`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    reloginBusy.value = false;
  }
}

async function handleClearCredential(
  acc: FacebookPersonalAccount,
  kind: 'cookie' | 'token'
): Promise<void> {
  const ok = await confirmModal.ask({
    title: kind === 'cookie' ? 'Gỡ Cookie khỏi nick này?' : 'Gỡ Access Token khỏi nick này?',
    message: `Nick ${acc.name} vẫn giữ lại ${kind === 'cookie' ? 'Access Token' : 'Cookie'} đang có.`,
    confirmText: 'Gỡ bỏ',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await personal.updateMeta(
      acc.id,
      kind === 'cookie' ? { clearCookie: true } : { clearToken: true }
    );
    reloginTarget.value = personal.accounts.find((a) => a.id === acc.id) || null;
    toast.success(kind === 'cookie' ? 'Đã gỡ Cookie' : 'Đã gỡ Access Token');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function openEditModal(acc: FacebookPersonalAccount): void {
  editTarget.value = acc;
  editNote.value = acc.note || '';
  editUserAgent.value = acc.userAgent || '';
  editProxyEnabled.value = acc.proxyEnabled;
  editProxyQuick.value = '';
  editProxyType.value = acc.proxyType || 'http';
  editProxyHost.value = acc.proxyHost || '';
  editProxyPort.value = acc.proxyPort ? String(acc.proxyPort) : '';
  editProxyUsername.value = acc.proxyUsername || '';
  editProxyPassword.value = '';
  editProxyResult.value = null;
  editProxyError.value = '';
}

async function handleEditSubmit(): Promise<void> {
  const acc = editTarget.value;
  if (!acc || editBusy.value) return;
  editBusy.value = true;
  try {
    await personal.updateMeta(acc.id, {
      note: editNote.value,
      userAgent: editUserAgent.value,
      proxy: editProxyEnabled.value ? buildEditProxyPayload() : null,
    });
    editTarget.value = null;
    toast.success('Đã lưu Proxy, ghi chú & cấu hình nick');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    editBusy.value = false;
  }
}

async function handleDelete(acc: FacebookPersonalAccount): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá nick "${acc.name}"?`,
    message: `Gỡ nick cá nhân ${acc.name} (UID ${acc.uid}) khỏi SUPER SONAI?`,
    detail:
      'Cookie, Token và Proxy đã mã hoá trên worker sẽ bị xoá. Nick trên Facebook không bị ảnh hưởng.',
    confirmText: 'Xoá nick',
    variant: 'danger',
  });
  if (!ok) return;
  busyById.value = { ...busyById.value, [acc.id]: 'delete' };
  try {
    await personal.remove(acc.id);
    toast.success(`Đã xoá nick ${acc.name}`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    const next = { ...busyById.value };
    delete next[acc.id];
    busyById.value = next;
  }
}

async function copyText(value: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`Đã sao chép ${label}`);
  } catch {
    toast.error('Không sao chép được');
  }
}

function statusMeta(status: FacebookPersonalAccount['status']): {
  label: string;
  classes: string;
} {
  if (status === 'live') {
    return {
      label: 'Live',
      classes: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35',
    };
  }
  if (status === 'checkpoint') {
    return {
      label: 'Checkpoint',
      classes: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35',
    };
  }
  if (status === 'expired') {
    return {
      label: 'Hết hạn',
      classes: 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/35',
    };
  }
  return {
    label: 'Lỗi',
    classes: 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/35',
  };
}

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5';
const inputCls =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const primaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50';
const secondaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-5xl space-y-5">
      <!-- Header -->
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="text-lg font-bold text-white">Đăng nhập nick Facebook cá nhân</h1>
            <span
              v-if="personal.accounts.length > 0"
              class="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300"
            >
              {{ personal.liveCount }}/{{ personal.accounts.length }} Live
            </span>
          </div>
          <p class="mt-1 text-slate-400">
            Đăng nhập bằng mã QR, Cookie hoặc Access Token, có thể gắn Proxy riêng cho từng nick.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <RouterLink to="/facebook/pages" :class="secondaryBtn">
            Trang &amp; kết nối
          </RouterLink>
          <button
            v-if="personal.accounts.length > 0"
            type="button"
            :disabled="checkingAll"
            :class="secondaryBtn"
            title="Kiểm tra lần lượt từng nick, cách nhau 3 giây"
            @click="handleCheckAll"
          >
            <RefreshCw class="h-4 w-4" :class="checkingAll ? 'animate-spin text-blue-400' : ''" />
            {{
              personal.checkAllProgress
                ? `Đang kiểm tra ${personal.checkAllProgress.done}/${personal.checkAllProgress.total}...`
                : 'Kiểm tra tất cả'
            }}
          </button>
        </div>
      </header>

      <!-- Worker lỗi / bản cũ -->
      <div
        v-if="personal.loadState === 'outdated' || personal.loadState === 'error'"
        :class="card"
      >
        <p class="font-semibold text-white">
          {{
            personal.loadState === 'outdated'
              ? 'Worker chưa cập nhật chức năng nick cá nhân'
              : 'Chưa kết nối được Worker'
          }}
        </p>
        <p class="mt-1 text-slate-400">
          {{
            personal.loadState === 'outdated'
              ? 'Hãy khởi động lại hoặc cập nhật Worker lên bản mới rồi bấm Thử lại.'
              : personal.loadError
          }}
        </p>
        <button type="button" :class="[secondaryBtn, 'mt-3']" @click="personal.load()">
          Thử lại
        </button>
      </div>

      <!-- Khung đăng nhập bằng mã QR, Cookie hoặc Token -->
      <section :class="card">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="flex items-center gap-2 font-bold text-white">
              <UserPlus class="h-4.5 w-4.5 text-blue-400" />
              Thêm / đăng nhập nick cá nhân
            </h2>
            <p class="mt-0.5 text-xs text-slate-400">
              Quét mã QR là dễ nhất. Không quét được thì dùng Cookie hoặc Access Token.
            </p>
          </div>

          <div class="grid grid-cols-4 gap-1 rounded-xl bg-slate-950 p-1 text-xs font-semibold">
            <button
              type="button"
              class="inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 whitespace-nowrap transition sm:px-3"
              :class="
                mode === 'qr'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="mode = 'qr'"
            >
              <QrCode class="hidden h-3.5 w-3.5 shrink-0 sm:block" />
              Mã QR
            </button>
            <button
              type="button"
              class="inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 whitespace-nowrap transition sm:px-3"
              :class="
                mode === 'cookie'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="mode = 'cookie'"
            >
              <Cookie class="hidden h-3.5 w-3.5 shrink-0 sm:block" />
              Cookie
            </button>
            <button
              type="button"
              class="inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 whitespace-nowrap transition sm:px-3"
              :class="
                mode === 'token'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="mode = 'token'"
            >
              <KeyRound class="hidden h-3.5 w-3.5 shrink-0 sm:block" />
              Token
            </button>
            <button
              type="button"
              class="inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 whitespace-nowrap transition sm:px-3"
              :class="
                mode === 'both'
                  ? 'bg-blue-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="mode = 'both'"
            >
              <ShieldCheck class="hidden h-3.5 w-3.5 shrink-0 sm:block" />
              Cả hai
            </button>
          </div>
        </div>

        <form class="mt-4 space-y-4" autocomplete="off" @submit.prevent="handleLogin">
          <template v-if="mode === 'qr'">
            <FacebookQrLogin
              v-model:busy="qrBusy"
              :note="noteInput"
              :proxy="buildLoginProxyPayload() ?? undefined"
              :blocked="qrBlocked"
              @done="handleQrDone"
            />
            <p class="text-xs text-slate-400">
              Nick đã có trong danh sách bên dưới thì bấm <b class="text-slate-200">Cập nhật</b> ở nick
              đó để quét lại, sẽ giữ đúng Proxy của nó.
            </p>
          </template>

          <!-- Ô nhập Cookie -->
          <div v-if="mode === 'cookie' || mode === 'both'">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label for="fb-personal-cookie" class="font-medium text-slate-200">
                Cookie Facebook
              </label>
              <span class="text-[11px] text-slate-400">
                Hỗ trợ: <code class="text-slate-300">c_user=...; xs=...; datr=...; sb=...</code> ·
                JSON · Netscape · <code class="text-slate-300">uid|pass|2fa|cookie</code>
              </span>
            </div>
            <textarea
              id="fb-personal-cookie"
              v-model="cookieInput"
              rows="4"
              spellcheck="false"
              placeholder="Dán full Cookie (khuyên dùng bản có đủ c_user, xs, datr, sb, fr) hoặc JSON từ Cookie-Editor / J2TEAM..."
              :class="[inputCls, 'font-mono text-xs leading-relaxed']"
            />
            <p
              v-if="cookieHint"
              class="mt-1.5 flex items-start gap-1.5 text-xs leading-snug"
              :class="
                cookieHint.tone === 'ok'
                  ? 'text-emerald-300'
                  : cookieHint.tone === 'warn'
                    ? 'text-amber-300'
                    : 'text-rose-300'
              "
            >
              <CheckCircle2 v-if="cookieHint.tone === 'ok'" class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <AlertTriangle v-else class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{{ cookieHint.message }}</span>
            </p>
          </div>

          <!-- Ô nhập Access Token -->
          <div v-if="mode === 'token' || mode === 'both'">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label for="fb-personal-token" class="font-medium text-slate-200">
                Access Token cá nhân
              </label>
              <button
                type="button"
                class="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-200"
                @click="showToken = !showToken"
              >
                <EyeOff v-if="showToken" class="h-3.5 w-3.5" />
                <Eye v-else class="h-3.5 w-3.5" />
                {{ showToken ? 'Ẩn token' : 'Hiện token' }}
              </button>
            </div>
            <input
              v-if="!showToken"
              id="fb-personal-token"
              v-model="tokenInput"
              type="password"
              autocomplete="new-password"
              spellcheck="false"
              placeholder="Dán Access Token (EAAG..., EAAB..., EAAAAU..., EAAD6V7...)"
              :class="[inputCls, 'font-mono text-xs']"
            />
            <textarea
              v-else
              id="fb-personal-token"
              v-model="tokenInput"
              rows="3"
              spellcheck="false"
              placeholder="Dán Access Token (EAAG..., EAAB..., EAAAAU..., EAAD6V7...)"
              :class="[inputCls, 'font-mono text-xs leading-relaxed']"
            />
            <p
              v-if="tokenHint"
              class="mt-1.5 flex items-center gap-1.5 text-xs"
              :class="tokenHint.ok ? 'text-emerald-300' : 'text-amber-300'"
            >
              <CheckCircle2 v-if="tokenHint.ok" class="h-3.5 w-3.5 shrink-0" />
              <AlertTriangle v-else class="h-3.5 w-3.5 shrink-0" />
              <span>{{ tokenHint.message }}</span>
            </p>
          </div>

          <!-- Khối Proxy riêng chống Checkpoint -->
          <fieldset
            :disabled="mode === 'qr' && qrBusy"
            class="min-w-0 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 disabled:opacity-50"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-slate-200">
                <input
                  v-model="proxyEnabled"
                  type="checkbox"
                  class="h-4 w-4 accent-blue-600"
                />
                <Globe class="h-4 w-4 text-emerald-400" />
                <span>Gắn Proxy riêng cho nick này (chống nhảy IP &amp; Checkpoint)</span>
              </label>
              <span class="text-[11px] text-slate-500">HTTP / HTTPS / SOCKS5</span>
            </div>

            <div v-if="proxyEnabled" class="mt-3 space-y-3 border-t border-slate-800/80 pt-3">
              <div>
                <label class="block text-[11px] font-medium text-slate-400">
                  Dán nhanh chuỗi Proxy (tự điền các ô bên dưới)
                </label>
                <input
                  v-model="proxyQuickInput"
                  type="text"
                  spellcheck="false"
                  placeholder="VD: 103.12.34.56:8080:user:pass  hoặc  socks5://user:pass@103.12.34.56:1080"
                  :class="[inputCls, 'mt-1 font-mono text-xs']"
                  @input="applyQuickProxyLogin"
                />
              </div>

              <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <div class="sm:col-span-3">
                  <label class="block text-[11px] font-medium text-slate-400">Loại</label>
                  <select v-model="proxyType" :class="[inputCls, 'mt-1 text-xs']">
                    <option value="http">HTTP</option>
                    <option value="https">HTTPS</option>
                    <option value="socks5">SOCKS5</option>
                  </select>
                </div>
                <div class="sm:col-span-6">
                  <label class="block text-[11px] font-medium text-slate-400">Host / IP</label>
                  <input
                    v-model="proxyHost"
                    type="text"
                    placeholder="103.12.34.56"
                    :class="[inputCls, 'mt-1 font-mono text-xs']"
                  />
                </div>
                <div class="sm:col-span-3">
                  <label class="block text-[11px] font-medium text-slate-400">Port</label>
                  <input
                    v-model="proxyPort"
                    type="text"
                    inputmode="numeric"
                    placeholder="8080"
                    :class="[inputCls, 'mt-1 font-mono text-xs']"
                  />
                </div>
              </div>

              <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label class="block text-[11px] font-medium text-slate-400">
                    Username <span class="text-slate-500">(nếu có)</span>
                  </label>
                  <input
                    v-model="proxyUsername"
                    type="text"
                    autocomplete="off"
                    placeholder="proxy_user"
                    :class="[inputCls, 'mt-1 font-mono text-xs']"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-medium text-slate-400">
                    Password <span class="text-slate-500">(nếu có)</span>
                  </label>
                  <input
                    v-model="proxyPassword"
                    type="password"
                    autocomplete="new-password"
                    placeholder="••••••"
                    :class="[inputCls, 'mt-1 font-mono text-xs']"
                  />
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  :disabled="testingProxy || !proxyHost.trim() || !Number(proxyPort)"
                  class="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                  @click="handleTestLoginProxy"
                >
                  <Loader2 v-if="testingProxy" class="h-3.5 w-3.5 animate-spin" />
                  <Globe v-else class="h-3.5 w-3.5" />
                  Kiểm tra Proxy
                </button>
                <span
                  v-if="proxyTestResult"
                  class="text-xs text-emerald-300"
                >
                  ✓ IP {{ proxyTestResult.ip }}
                  <span v-if="proxyTestResult.country">· {{ proxyTestResult.country }}</span>
                  · {{ proxyTestResult.latencyMs }}ms
                </span>
                <span v-else-if="proxyTestError" class="text-xs text-rose-300">
                  {{ proxyTestError }}
                </span>
              </div>
            </div>
          </fieldset>

          <!-- Ghi chú + User-Agent -->
          <fieldset
            :disabled="mode === 'qr' && qrBusy"
            class="grid min-w-0 gap-3 disabled:opacity-50"
            :class="mode === 'qr' ? '' : 'md:grid-cols-2'"
          >
            <div>
              <label for="fb-personal-note" class="block font-medium text-slate-200">
                Ghi chú / Tên gợi nhớ <span class="font-normal text-slate-500">(tuỳ chọn)</span>
              </label>
              <input
                id="fb-personal-note"
                v-model="noteInput"
                type="text"
                maxlength="120"
                placeholder="VD: Nick chính, Nick bán hàng 01..."
                :class="inputCls"
              />
            </div>

            <div v-if="mode !== 'qr'">
              <div class="flex items-center justify-between gap-2">
                <label for="fb-personal-ua" class="font-medium text-slate-200">
                  User-Agent <span class="font-normal text-slate-500">(khuyên khớp trình duyệt lấy Cookie)</span>
                </label>
                <button
                  type="button"
                  class="text-xs font-medium text-blue-300 hover:text-blue-200"
                  @click="useCurrentBrowserUa('login')"
                >
                  Lấy UA máy này
                </button>
              </div>
              <input
                id="fb-personal-ua"
                v-model="userAgentInput"
                type="text"
                maxlength="400"
                placeholder="Để trống để dùng Chrome 133 Desktop mặc định"
                :class="[inputCls, 'text-xs']"
              />
            </div>
          </fieldset>

          <div
            v-if="mode !== 'qr'"
            class="flex flex-wrap items-center justify-between gap-3 pt-1"
          >
            <button type="submit" :disabled="!canSubmit" :class="primaryBtn">
              <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
              <UserRound v-else class="h-4 w-4" />
              {{ submitting ? 'Đang kiểm tra với Facebook...' : 'Đăng nhập & Kiểm tra nick' }}
            </button>

            <details class="text-xs text-slate-400">
              <summary class="cursor-pointer font-medium text-slate-300 hover:text-white">
                Mẹo đăng nhập ít dính Checkpoint
              </summary>
              <div
                class="mt-2 max-w-xl space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/90 p-3 text-slate-300"
              >
                <p>
                  <b class="text-white">1. Dùng Full Cookie:</b> Export đủ
                  <code class="text-blue-300">c_user</code>, <code class="text-blue-300">xs</code>,
                  <code class="text-blue-300">datr</code>, <code class="text-blue-300">sb</code>,
                  <code class="text-blue-300">fr</code> bằng Cookie-Editor hoặc J2TEAM Cookies.
                </p>
                <p>
                  <b class="text-white">2. Giữ đúng IP &amp; User-Agent:</b> Nếu lấy Cookie từ
                  mạng/quốc gia khác hoặc nuôi từ 2 nick trở lên, hãy gắn <b>Proxy riêng</b> (khớp
                  quốc gia/nhà mạng của nick) và bấm <b>Lấy UA máy này</b> nếu lấy Cookie ngay trên
                  trình duyệt này.
                </p>
                <p>
                  <b class="text-white">3. Access Token:</b> Hỗ trợ trực tiếp
                  <code class="text-blue-300">EAAG...</code>,
                  <code class="text-blue-300">EAAB...</code>,
                  <code class="text-blue-300">EAAAAU...</code>,
                  <code class="text-blue-300">EAAD6V7...</code> — nếu nick có Proxy, cả Cookie và
                  Token đều đi qua cùng Proxy đó.
                </p>
              </div>
            </details>
          </div>
        </form>
      </section>

      <!-- Cảnh báo nếu có từ 2 nick trở lên dùng chung IP trực tiếp của Worker -->
      <div
        v-if="personal.directIpCount >= 2"
        class="flex items-start gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-200"
      >
        <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
        <p class="leading-relaxed">
          Đang có <b>{{ personal.directIpCount }} nick cá nhân</b> chạy chung IP trực tiếp của
          Worker. Để hạn chế Checkpoint chùm, nên bấm biểu tượng quả cầu
          <b>Proxy</b> trên từng thẻ nick để gắn IP riêng cho mỗi tài khoản.
        </p>
      </div>

      <!-- Danh sách nick cá nhân đã đăng nhập -->
      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-bold text-white">
              Nick cá nhân đã kết nối ({{ personal.accounts.length }})
            </h2>
            <p class="text-xs text-slate-400">
              {{ personal.liveCount }} Live · {{ personal.checkpointCount }} Checkpoint ·
              {{ personal.expiredCount }} Hết hạn/Lỗi
            </p>
          </div>

          <div v-if="personal.accounts.length > 0" class="flex flex-wrap items-center gap-2">
            <div
              class="flex rounded-xl bg-slate-900 p-0.5 text-xs font-semibold ring-1 ring-slate-800"
            >
              <button
                v-for="tab in [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'live', label: 'Live' },
                  { id: 'checkpoint', label: 'Checkpoint' },
                  { id: 'expired', label: 'Hết hạn' },
                ]"
                :key="tab.id"
                type="button"
                class="rounded-lg px-2.5 py-1 transition"
                :class="
                  statusFilter === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="statusFilter = tab.id as typeof statusFilter"
              >
                {{ tab.label }}
              </button>
            </div>

            <div class="relative">
              <Search
                class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
              />
              <input
                v-model="searchQuery"
                type="text"
                placeholder="Tìm tên, UID, proxy..."
                class="w-48 rounded-xl border border-slate-800 bg-slate-900 py-1.5 pr-3 pl-8 text-xs text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        <!-- Loading ban đầu -->
        <div
          v-if="personal.loadState === 'loading' && personal.accounts.length === 0"
          :class="card"
          class="flex items-center justify-center gap-2 py-10 text-slate-400"
        >
          <Loader2 class="h-4 w-4 animate-spin" />
          Đang tải danh sách nick cá nhân...
        </div>

        <!-- Trạng thái trống -->
        <div
          v-else-if="personal.accounts.length === 0"
          :class="card"
          class="py-10 text-center"
        >
          <UserRound class="mx-auto h-9 w-9 text-slate-600" />
          <p class="mt-2 font-semibold text-slate-200">Chưa có nick Facebook cá nhân nào</p>
          <p class="mt-1 text-xs text-slate-400">
            Dán Cookie hoặc Access Token vào khung phía trên để đăng nhập nick cá nhân đầu tiên.
          </p>
        </div>

        <!-- Không khớp bộ lọc -->
        <div
          v-else-if="filteredAccounts.length === 0"
          :class="card"
          class="py-8 text-center text-xs text-slate-400"
        >
          Không có nick nào khớp bộ lọc hiện tại.
        </div>

        <!-- Grid thẻ tài khoản -->
        <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2">
          <article
            v-for="acc in filteredAccounts"
            :key="acc.id"
            class="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-slate-700"
          >
            <div>
              <!-- Top: Avatar + Name + Status -->
              <div class="flex items-start justify-between gap-2.5">
                <div class="flex min-w-0 items-center gap-3">
                  <FacebookAvatar :src="avatarSrc(acc)" :name="acc.name" size="md" />
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <a
                        :href="acc.profileUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="truncate text-sm font-bold text-white hover:text-blue-300"
                        :title="acc.name"
                      >
                        {{ acc.name }}
                      </a>
                      <a
                        :href="acc.profileUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="shrink-0 text-slate-500 hover:text-blue-300"
                        title="Mở trang cá nhân Facebook"
                      >
                        <ExternalLink class="h-3.5 w-3.5" />
                      </a>
                    </div>
                    <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[11px] text-slate-300 hover:bg-slate-700"
                        title="Sao chép UID"
                        @click="copyText(acc.uid, 'UID')"
                      >
                        <span>{{ acc.uid }}</span>
                        <Copy class="h-2.5 w-2.5 text-slate-400" />
                      </button>
                      <span v-if="acc.username" class="truncate text-[11px] text-blue-300">
                        @{{ acc.username }}
                      </span>
                    </div>
                  </div>
                </div>

                <span
                  class="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                  :class="statusMeta(acc.status).classes"
                >
                  <CheckCircle2 v-if="acc.status === 'live'" class="h-3 w-3" />
                  <AlertTriangle v-else-if="acc.status === 'checkpoint'" class="h-3 w-3" />
                  <XCircle v-else class="h-3 w-3" />
                  {{ statusMeta(acc.status).label }}
                </span>
              </div>

              <!-- Ghi chú -->
              <p
                v-if="acc.note"
                class="mt-2.5 rounded-xl bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-200 ring-1 ring-blue-500/20"
              >
                {{ acc.note }}
              </p>

              <!-- Chi tiết Cookie / Token / Proxy -->
              <div class="mt-3 space-y-2 rounded-xl bg-slate-950/70 p-3 text-xs">
                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-1.5 text-slate-400">
                    <Cookie class="h-3.5 w-3.5 text-amber-400" />
                    Cookie
                  </span>
                  <div class="flex min-w-0 items-center gap-1.5">
                    <span
                      v-if="acc.hasCookie"
                      class="truncate font-mono text-[11px] text-slate-200"
                      :title="acc.cookiePreview"
                    >
                      {{ acc.cookiePreview }}
                    </span>
                    <span v-else class="text-slate-500">Chưa gắn</span>
                    <span
                      v-if="acc.hasDtsg"
                      class="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300"
                      title="Đã lấy được mã phiên fb_dtsg từ Cookie"
                    >
                      dtsg ✓
                    </span>
                    <span
                      v-if="acc.hasCookie && acc.missingDeviceCookies?.length"
                      class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
                      :title="`Thiếu cookie thiết bị (${acc.missingDeviceCookies.join(', ')}) — nên cập nhật full cookie để hạn chế Checkpoint`"
                    >
                      thiếu {{ acc.missingDeviceCookies.join('/') }}
                    </span>
                  </div>
                </div>

                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-1.5 text-slate-400">
                    <KeyRound class="h-3.5 w-3.5 text-sky-400" />
                    Token
                  </span>
                  <div class="flex min-w-0 items-center gap-1.5">
                    <span
                      v-if="acc.hasToken"
                      class="truncate font-mono text-[11px] text-slate-200"
                      :title="acc.tokenPreview"
                    >
                      {{ acc.tokenPreview }}
                    </span>
                    <span v-else class="text-slate-500">Chưa gắn</span>
                    <span
                      v-if="acc.tokenAppName"
                      class="max-w-[130px] truncate rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                      :title="`App phát hành token: ${acc.tokenAppName}`"
                    >
                      {{ acc.tokenAppName }}
                    </span>
                  </div>
                </div>

                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-1.5 text-slate-400">
                    <Globe class="h-3.5 w-3.5 text-emerald-400" />
                    Proxy
                  </span>
                  <span
                    class="truncate font-mono text-[11px]"
                    :class="acc.proxyEnabled ? 'text-emerald-300' : 'text-slate-500'"
                    :title="acc.proxySummary || 'Đang dùng IP trực tiếp của máy chạy Worker'"
                  >
                    {{ acc.proxyEnabled ? acc.proxySummary : 'IP trực tiếp (Worker)' }}
                  </span>
                </div>

                <div
                  class="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2 text-[11px] text-slate-500"
                >
                  <span>Kiểm tra gần nhất:</span>
                  <span :title="formatDateTimeVN(acc.lastCheckedAt)">
                    {{ formatRelativeTime(acc.lastCheckedAt) }}
                  </span>
                </div>
              </div>

              <!-- Cảnh báo / Lỗi -->
              <p
                v-if="acc.lastError"
                class="mt-2.5 rounded-xl border px-3 py-2 text-xs leading-relaxed"
                :class="
                  acc.status === 'checkpoint' || acc.status === 'live'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                "
              >
                {{ acc.lastError }}
              </p>
            </div>

            <!-- Thanh thao tác -->
            <div
              class="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-3 text-xs"
            >
              <button
                type="button"
                :disabled="Boolean(busyById[acc.id])"
                class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600/15 px-3 py-2 font-semibold text-blue-300 ring-1 ring-blue-500/30 transition hover:bg-blue-600/25 disabled:opacity-50"
                @click="handleCheckOne(acc)"
              >
                <RefreshCw
                  class="h-3.5 w-3.5"
                  :class="busyById[acc.id] === 'check' ? 'animate-spin' : ''"
                />
                Kiểm tra live
              </button>

              <button
                type="button"
                :disabled="Boolean(busyById[acc.id])"
                class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 px-3 py-2 font-medium text-slate-200 transition hover:bg-slate-800"
                title="Đăng nhập lại bằng mã QR, Cookie hoặc Access Token"
                @click="openReloginModal(acc)"
              >
                <KeyRound class="h-3.5 w-3.5" />
                <span>Cập nhật</span>
              </button>

              <button
                type="button"
                :disabled="Boolean(busyById[acc.id])"
                class="rounded-xl border border-slate-700/80 p-2 transition hover:bg-slate-800"
                :class="
                  acc.proxyEnabled
                    ? 'text-emerald-300 hover:text-emerald-200'
                    : 'text-slate-300 hover:text-emerald-300'
                "
                title="Cấu hình Proxy riêng, ghi chú & User-Agent"
                @click="openEditModal(acc)"
              >
                <Globe class="h-4 w-4" />
              </button>

              <button
                type="button"
                :disabled="Boolean(busyById[acc.id])"
                class="rounded-xl border border-slate-700/80 p-2 text-slate-300 transition hover:bg-slate-800 hover:text-white"
                title="Sửa ghi chú & User-Agent"
                @click="openEditModal(acc)"
              >
                <Pencil class="h-4 w-4" />
              </button>

              <button
                type="button"
                :disabled="Boolean(busyById[acc.id])"
                class="rounded-xl border border-slate-700/80 p-2 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
                title="Xoá nick khỏi SUPER SONAI"
                @click="handleDelete(acc)"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            </div>
          </article>
        </div>
      </section>
    </div>

    <!-- Modal đăng nhập lại: mã QR / Cookie / Token -->
    <Teleport to="body">
      <div
        v-if="reloginTarget"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        @click.self="reloginTarget = null"
      >
        <div
          class="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900 p-5 shadow-2xl"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <h3 class="truncate text-base font-bold text-white">
                Cập nhật phiên · {{ reloginTarget.name }}
              </h3>
              <p class="mt-0.5 font-mono text-xs text-slate-400">
                UID {{ reloginTarget.uid }}
                <span v-if="reloginTarget.proxyEnabled" class="ml-1.5 text-emerald-300">
                  · {{ reloginTarget.proxySummary }}
                </span>
              </p>
            </div>
            <button
              type="button"
              class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="reloginTarget = null"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <div class="mt-4 grid grid-cols-4 gap-1 rounded-xl bg-slate-950 p-1 text-xs font-semibold">
            <button
              type="button"
              class="rounded-lg py-1.5 transition"
              :class="
                reloginMode === 'qr'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="reloginMode = 'qr'"
            >
              Mã QR
            </button>
            <button
              type="button"
              class="rounded-lg py-1.5 transition"
              :class="
                reloginMode === 'cookie'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="reloginMode = 'cookie'"
            >
              Cookie
            </button>
            <button
              type="button"
              class="rounded-lg py-1.5 transition"
              :class="
                reloginMode === 'token'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="reloginMode = 'token'"
            >
              Token
            </button>
            <button
              type="button"
              class="rounded-lg py-1.5 transition"
              :class="
                reloginMode === 'both'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="reloginMode = 'both'"
            >
              Cả hai
            </button>
          </div>

          <FacebookQrLogin
            v-if="reloginMode === 'qr'"
            :key="reloginTarget.id"
            class="mt-4"
            :account-id="reloginTarget.id"
            @done="handleReloginQrDone"
          />

          <form
            v-else
            class="mt-4 space-y-3"
            autocomplete="off"
            @submit.prevent="handleReloginSubmit"
          >
            <div v-if="reloginMode === 'cookie' || reloginMode === 'both'">
              <label class="block text-xs font-medium text-slate-300">Cookie mới</label>
              <textarea
                v-model="reloginCookie"
                rows="3"
                spellcheck="false"
                placeholder="Dán full Cookie mới của nick này (đủ c_user, xs, datr, sb)..."
                :class="[inputCls, 'font-mono text-xs']"
              />
              <p
                v-if="reloginCookieHint"
                class="mt-1 text-xs"
                :class="
                  reloginCookieHint.tone === 'ok'
                    ? 'text-emerald-300'
                    : reloginCookieHint.tone === 'warn'
                      ? 'text-amber-300'
                      : 'text-rose-300'
                "
              >
                {{ reloginCookieHint.message }}
              </p>
            </div>

            <div v-if="reloginMode === 'token' || reloginMode === 'both'">
              <div class="flex items-center justify-between">
                <label class="text-xs font-medium text-slate-300">Access Token mới</label>
                <button
                  type="button"
                  class="text-xs text-slate-400 hover:text-slate-200"
                  @click="reloginShowToken = !reloginShowToken"
                >
                  {{ reloginShowToken ? 'Ẩn' : 'Hiện' }}
                </button>
              </div>
              <input
                v-if="!reloginShowToken"
                v-model="reloginToken"
                type="password"
                autocomplete="new-password"
                placeholder="Dán Access Token mới..."
                :class="[inputCls, 'font-mono text-xs']"
              />
              <textarea
                v-else
                v-model="reloginToken"
                rows="2"
                spellcheck="false"
                placeholder="Dán Access Token mới..."
                :class="[inputCls, 'font-mono text-xs']"
              />
              <p
                v-if="reloginTokenHint"
                class="mt-1 text-xs"
                :class="reloginTokenHint.ok ? 'text-emerald-300' : 'text-amber-300'"
              >
                {{ reloginTokenHint.message }}
              </p>
            </div>

            <!-- Gỡ bớt 1 phương thức nếu đang có cả 2 -->
            <div
              v-if="reloginTarget.hasCookie && reloginTarget.hasToken"
              class="flex flex-wrap gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 text-xs"
            >
              <span class="w-full text-slate-400">Nick đang gắn cả Cookie và Token:</span>
              <button
                type="button"
                class="rounded-lg border border-slate-700 px-2.5 py-1 text-rose-300 hover:bg-slate-800"
                @click="handleClearCredential(reloginTarget, 'cookie')"
              >
                Gỡ Cookie
              </button>
              <button
                type="button"
                class="rounded-lg border border-slate-700 px-2.5 py-1 text-rose-300 hover:bg-slate-800"
                @click="handleClearCredential(reloginTarget, 'token')"
              >
                Gỡ Token
              </button>
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" :class="secondaryBtn" @click="reloginTarget = null">Huỷ</button>
              <button
                type="submit"
                :disabled="
                  reloginBusy ||
                  (reloginMode === 'cookie' && !reloginCookie.trim()) ||
                  (reloginMode === 'token' && !reloginToken.trim()) ||
                  (reloginMode === 'both' && (!reloginCookie.trim() || !reloginToken.trim()))
                "
                :class="primaryBtn"
              >
                <Loader2 v-if="reloginBusy" class="h-4 w-4 animate-spin" />
                Kiểm tra &amp; Lưu
              </button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>

    <!-- Modal cấu hình Proxy riêng, ghi chú & User-Agent -->
    <Teleport to="body">
      <div
        v-if="editTarget"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        @click.self="editTarget = null"
      >
        <div
          class="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900 p-5 shadow-2xl"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <h3 class="truncate text-base font-bold text-white">
                Cấu hình chống Checkpoint · {{ editTarget.name }}
              </h3>
              <p class="mt-0.5 font-mono text-xs text-slate-400">UID {{ editTarget.uid }}</p>
            </div>
            <button
              type="button"
              class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              @click="editTarget = null"
            >
              <X class="h-4 w-4" />
            </button>
          </div>

          <form class="mt-4 space-y-4" autocomplete="off" @submit.prevent="handleEditSubmit">
            <!-- Proxy riêng -->
            <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
              <label class="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-200">
                <input
                  v-model="editProxyEnabled"
                  type="checkbox"
                  class="h-4 w-4 accent-blue-600"
                />
                <Globe class="h-4 w-4 text-emerald-400" />
                <span>Bật Proxy riêng cho nick này</span>
              </label>

              <div v-if="editProxyEnabled" class="mt-3 space-y-2.5 border-t border-slate-800 pt-3">
                <div>
                  <label class="block text-[11px] text-slate-400">
                    Dán nhanh chuỗi Proxy (host:port:user:pass hoặc socks5://...)
                  </label>
                  <input
                    v-model="editProxyQuick"
                    type="text"
                    spellcheck="false"
                    placeholder="103.12.34.56:8080:user:pass"
                    :class="[inputCls, 'mt-1 font-mono text-xs']"
                    @input="applyQuickProxyEdit"
                  />
                </div>

                <div class="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <div class="sm:col-span-3">
                    <label class="block text-[11px] text-slate-400">Loại</label>
                    <select v-model="editProxyType" :class="[inputCls, 'mt-1 text-xs']">
                      <option value="http">HTTP</option>
                      <option value="https">HTTPS</option>
                      <option value="socks5">SOCKS5</option>
                    </select>
                  </div>
                  <div class="sm:col-span-6">
                    <label class="block text-[11px] text-slate-400">Host / IP</label>
                    <input
                      v-model="editProxyHost"
                      type="text"
                      placeholder="103.12.34.56"
                      :class="[inputCls, 'mt-1 font-mono text-xs']"
                    />
                  </div>
                  <div class="sm:col-span-3">
                    <label class="block text-[11px] text-slate-400">Port</label>
                    <input
                      v-model="editProxyPort"
                      type="text"
                      inputmode="numeric"
                      placeholder="8080"
                      :class="[inputCls, 'mt-1 font-mono text-xs']"
                    />
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label class="block text-[11px] text-slate-400">Username</label>
                    <input
                      v-model="editProxyUsername"
                      type="text"
                      autocomplete="off"
                      placeholder="(tuỳ chọn)"
                      :class="[inputCls, 'mt-1 font-mono text-xs']"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] text-slate-400">Password</label>
                    <input
                      v-model="editProxyPassword"
                      type="password"
                      autocomplete="new-password"
                      :placeholder="
                        editTarget.proxyHasAuth ? 'Đã lưu — để trống nếu không đổi' : '(tuỳ chọn)'
                      "
                      :class="[inputCls, 'mt-1 font-mono text-xs']"
                    />
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    :disabled="editTestingProxy || !editProxyHost.trim() || !Number(editProxyPort)"
                    class="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                    @click="handleTestEditProxy"
                  >
                    <Loader2 v-if="editTestingProxy" class="h-3.5 w-3.5 animate-spin" />
                    <Globe v-else class="h-3.5 w-3.5" />
                    Kiểm tra Proxy
                  </button>
                  <span v-if="editProxyResult" class="text-xs text-emerald-300">
                    ✓ IP {{ editProxyResult.ip }}
                    <span v-if="editProxyResult.country">· {{ editProxyResult.country }}</span>
                    · {{ editProxyResult.latencyMs }}ms
                  </span>
                  <span v-else-if="editProxyError" class="text-xs text-rose-300">
                    {{ editProxyError }}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <label class="block text-xs font-medium text-slate-300">Ghi chú / Tên gợi nhớ</label>
              <input
                v-model="editNote"
                type="text"
                maxlength="120"
                placeholder="VD: Nick chính, Nick chạy bài..."
                :class="inputCls"
              />
            </div>

            <div>
              <div class="flex items-center justify-between">
                <label class="text-xs font-medium text-slate-300">User-Agent riêng</label>
                <button
                  type="button"
                  class="text-xs font-medium text-blue-300 hover:text-blue-200"
                  @click="useCurrentBrowserUa('edit')"
                >
                  Lấy UA máy này
                </button>
              </div>
              <input
                v-model="editUserAgent"
                type="text"
                maxlength="400"
                placeholder="Để trống để dùng Chrome 133 Desktop mặc định"
                :class="[inputCls, 'text-xs']"
              />
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" :class="secondaryBtn" @click="editTarget = null">Huỷ</button>
              <button
                type="submit"
                :disabled="
                  editBusy ||
                  (editProxyEnabled && (!editProxyHost.trim() || !Number(editProxyPort)))
                "
                :class="primaryBtn"
              >
                <Loader2 v-if="editBusy" class="h-4 w-4 animate-spin" />
                Lưu thay đổi
              </button>
            </div>
          </form>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Archive,
  Bell,
  BellOff,
  CheckCircle2,
  Crown,
  FolderSync,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  Pin,
  Plus,
  Power,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPen,
  Users,
} from 'lucide-vue-next';
import AccountLoginModal from '@/components/accounts/AccountLoginModal.vue';
import AccountProfileModal from '@/components/accounts/AccountProfileModal.vue';
import AddAccountModal from '@/components/accounts/AddAccountModal.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import type { AccountDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { formatRelativeTime } from '@/utils/time';

const accountsStore = useAccountsStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const loginModalAccountId = ref<string | null>(null);
const loginModalTab = ref<'auth' | 'proxy'>('auth');
const profileModalAccountId = ref<string | null>(null);
const syncingAllProfiles = ref(false);
const showAddModal = ref(false);
const busyMap = ref<Record<string, string>>({});
const expandedDialogsAccId = ref<string | null>(null);
const dialogFilter = ref('');
const dialogFolderFilter = ref<'all' | 'main' | 'archived'>('all');

const modalAccount = computed<AccountDoc | null>(() =>
  loginModalAccountId.value
    ? accountsStore.getAccountById(loginModalAccountId.value) || null
    : null
);

const profileModalAccount = computed<AccountDoc | null>(() =>
  profileModalAccountId.value
    ? accountsStore.getAccountById(profileModalAccountId.value) || null
    : null
);

async function syncAllAccountProfiles() {
  syncingAllProfiles.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      synced?: number;
      failed?: number;
      profiles?: Array<{
        accountId: string;
        nick?: string;
        firstName?: string;
        lastName?: string;
        username?: string;
        bio?: string;
        hasPhoto?: boolean;
        isPremium?: boolean;
        avatarUpdatedAt?: number;
      }>;
    }>('sync_all_profiles', {});

    for (const p of res.profiles || []) {
      accountsStore.patchAccountLocal(p.accountId, {
        nick: p.nick,
        firstName: p.firstName,
        lastName: p.lastName,
        username: p.username,
        bio: p.bio,
        hasPhoto: p.hasPhoto,
        isPremium: p.isPremium,
        avatarUpdatedAt: p.avatarUpdatedAt ?? Date.now(),
      });
    }
    toast.success(`Đã đồng bộ tên, @username, gói Thường/Premium & ảnh đại diện thật cho ${res.synced ?? 0} nick!`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    syncingAllProfiles.value = false;
  }
}

const expandedDialogs = computed(() => {
  if (!expandedDialogsAccId.value) return [];
  const list = accountsStore.dialogsByAccount[expandedDialogsAccId.value] || [];
  const q = dialogFilter.value.trim().toLowerCase();
  return list
    .filter((d) => {
      if (dialogFolderFilter.value === 'main' && d.archived) return false;
      if (dialogFolderFilter.value === 'archived' && !d.archived) return false;
      if (q && !d.title.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
    });
});

function openLoginModal(acc: AccountDoc, tab: 'auth' | 'proxy' = 'auth') {
  loginModalTab.value = tab;
  loginModalAccountId.value = acc.id;
}

function toggleDialogsDrawer(accId: string) {
  if (expandedDialogsAccId.value === accId) {
    expandedDialogsAccId.value = null;
    return;
  }
  expandedDialogsAccId.value = accId;
  dialogFilter.value = '';
  accountsStore.watchDialogs(accId);
}

async function runAction(accId: string, actionName: string, cmdType: string, payload: Record<string, unknown> = {}) {
  busyMap.value = { ...busyMap.value, [accId]: actionName };
  try {
    const res = await dispatchWorkerCommand<Record<string, unknown>>(cmdType, payload, accId);
    if (cmdType === 'sync_dialogs') {
      const mainC = res.mainCount ?? 0;
      const archC = res.archivedCount ?? 0;
      toast.success(`Đã đồng bộ ${res.count ?? 0} nhóm/hội thoại (${mainC} bên ngoài, ${archC} trong Archive).`);
    } else if (cmdType === 'check_spambot') {
      toast.info(`@SpamBot: ${String(res.status || '')}`);
    } else {
      toast.success('Thực hiện thành công!');
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    const next = { ...busyMap.value };
    delete next[accId];
    busyMap.value = next;
  }
}

async function handleDeleteAccount(acc: AccountDoc) {
  const ok = await confirmModal.ask({
    title: `Xoá tài khoản "${acc.nick}"`,
    message: `Bạn có chắc muốn gỡ tài khoản "${acc.nick}" khỏi hệ thống SUPER SONAI?`,
    detail: 'Session đăng nhập cục bộ của tài khoản này trong Worker sẽ bị xoá (tài khoản Telegram trên điện thoại không bị ảnh hưởng).',
    confirmText: 'Xoá tài khoản',
    variant: 'danger',
  });
  if (!ok) return;
  await runAction(acc.id, 'delete', 'delete_account');
}

async function toggleDialogMute(accountId: string, chatId: string, nextMuted: boolean) {
  try {
    await dispatchWorkerCommand('mute_chat', { chatId, muted: nextMuted }, accountId);
    toast.success(nextMuted ? 'Đã tắt thông báo (đồng bộ Telegram).' : 'Đã bật lại thông báo.');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 lg:p-6">
    <div class="mx-auto max-w-7xl space-y-6">
      <!-- Header -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-bold text-white">Quản lý Tài khoản Telegram ({{ accountsStore.accounts.length }})</h1>
          <p class="mt-0.5 text-xs text-slate-400">
            Session & api_hash được mã hoá AES-256-GCM tại Worker local. Đăng nhập tuần tự từng tài khoản để an toàn tối đa.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            :disabled="syncingAllProfiles || accountsStore.onlineAccounts.length === 0"
            class="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-500/40 hover:bg-slate-800 hover:text-sky-300 disabled:opacity-45"
            title="Cập nhật tên, @username, tiểu sử và ảnh đại diện thật từ Telegram cho tất cả nick đang online"
            @click="syncAllAccountProfiles"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="syncingAllProfiles ? 'animate-spin text-sky-400' : ''" />
            <span>Đồng bộ tên & @username</span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-400"
            @click="showAddModal = true"
          >
            <Plus class="h-4 w-4" />
            <span>Thêm tài khoản</span>
          </button>
        </div>
      </div>

      <!-- Firestore Quota Exceeded Banner -->
      <div
        v-if="accountsStore.firestoreQuotaExceeded"
        class="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200"
      >
        <p class="font-bold">⚠️ Firebase Firestore đã chạm hạn mức miễn phí trong ngày (RESOURCE_EXHAUSTED).</p>
        <p class="mt-1 leading-relaxed text-rose-200/85">
          {{ accountsStore.workerHealthOnline ? 'Node.js Worker vẫn đang chạy cục bộ, nhưng ' : '' }}Firebase Spark (miễn phí) chỉ cho 50.000 lượt đọc & 20.000 lượt ghi/ngày. Bạn có thể nâng cấp lên gói <b>Blaze (Pay as you go)</b> trên Firebase Console để mở khóa ngay (vẫn miễn phí 50k đọc + 20k ghi/ngày), hoặc đợi tới <b>15:00 giờ VN</b> để Google tự reset hạn mức.
        </p>
      </div>

      <!-- Worker Offline Banner -->
      <div
        v-else-if="!accountsStore.isWorkerOnline"
        class="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200"
      >
        <p class="font-bold">⚠️ Node.js Worker hiện chưa chạy (hoặc mất kết nối Firebase).</p>
        <p class="mt-1 text-amber-200/80">
          Hãy đảm bảo bạn đã đặt file <code class="rounded bg-black/30 px-1.5 py-0.5">serviceAccountKey.json</code> vào thư mục <code class="rounded bg-black/30 px-1.5 py-0.5">worker/</code> và chạy lệnh <code class="rounded bg-black/30 px-1.5 py-0.5">yarn dev</code> trong <code class="rounded bg-black/30 px-1.5 py-0.5">C:\marketingtool\worker</code>.
        </p>
      </div>

      <!-- Accounts Grid -->
      <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div
          v-for="acc in accountsStore.accounts"
          :key="acc.id"
          class="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-slate-700"
        >
          <div>
            <!-- Top Row -->
            <div class="flex items-start justify-between gap-2">
              <div class="flex min-w-0 items-center gap-3">
                <TelegramAvatar
                  :account-id="acc.id"
                  entity-id="me"
                  :has-photo="acc.hasPhoto"
                  :name="acc.nick"
                  :fallback-color="acc.color"
                  size="md"
                  rounded="xl"
                />
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <h3 class="truncate text-sm font-bold text-white">{{ acc.nick }}</h3>
                    <span
                      v-if="acc.isPremium"
                      class="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-500/35"
                      title="Tài khoản Telegram Premium — tự động đồng bộ mỗi 4 giờ và khi kết nối"
                    >
                      <Crown class="h-2.5 w-2.5" />
                      Premium
                    </span>
                    <span
                      v-else
                      class="inline-flex shrink-0 items-center rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300 ring-1 ring-slate-700/80"
                      title="Tài khoản thường (Non-Premium) — tự động cập nhật khi nâng cấp"
                    >
                      Thường
                    </span>
                  </div>
                  <p class="truncate text-xs text-slate-400">
                    {{ acc.phoneMasked }}
                    <span class="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                      {{ acc.phoneCountry }}
                    </span>
                    <span v-if="acc.username" class="ml-1 text-sky-400">@{{ acc.username }}</span>
                  </p>
                </div>
              </div>

              <!-- Connection Pill -->
              <span
                class="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                :class="{
                  'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30': acc.status === 'online',
                  'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30': acc.status === 'connecting',
                  'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30': acc.status === 'flood_wait',
                  'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30': acc.status === 'error',
                  'bg-slate-800 text-slate-400': acc.status === 'offline',
                }"
              >
                {{
                  acc.status === 'online'
                    ? 'Online'
                    : acc.status === 'connecting'
                      ? 'Đang kết nối...'
                      : acc.status === 'flood_wait'
                        ? 'FloodWait'
                        : acc.status === 'error'
                          ? 'Lỗi'
                          : 'Offline'
                }}
              </span>
            </div>

            <!-- Metadata Info -->
            <div class="mt-3 space-y-1.5 rounded-xl bg-slate-950/60 p-3 text-[11px] text-slate-400">
              <div class="flex items-center justify-between">
                <span>Thiết bị giả lập:</span>
                <span class="font-medium text-slate-200">{{ acc.deviceModel }}</span>
              </div>
              <div class="flex items-center justify-between">
                <span>Proxy:</span>
                <span :class="acc.proxyEnabled ? 'text-emerald-300' : 'text-slate-500'">
                  {{ acc.proxyEnabled ? acc.proxySummary : 'IP trực tiếp' }}
                </span>
              </div>
              <div class="flex items-center justify-between">
                <span>Nhóm đã đồng bộ:</span>
                <span class="font-medium text-slate-200">
                  {{ acc.dialogsCount ?? 0 }} · {{ formatRelativeTime(acc.lastSyncedAt) }}
                </span>
              </div>
              <div v-if="acc.bio" class="border-t border-slate-800/80 pt-1.5 text-[11px] text-slate-300">
                <span class="line-clamp-2">{{ acc.bio }}</span>
              </div>
            </div>

            <!-- Error / Spam Status -->
            <p
              v-if="acc.lastError"
              class="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200"
            >
              {{ acc.lastError }}
            </p>
            <p
              v-if="acc.spamStatus"
              class="mt-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-300"
            >
              <strong class="text-sky-400">@SpamBot:</strong> {{ acc.spamStatus }}
            </p>
          </div>

          <!-- Action Buttons -->
          <div class="mt-4 flex flex-wrap gap-1.5 border-t border-slate-800/80 pt-3 text-xs">
            <button
              v-if="!acc.hasSession"
              type="button"
              class="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3 py-2 font-semibold text-white hover:bg-sky-400"
              @click="openLoginModal(acc, 'auth')"
            >
              <KeyRound class="h-3.5 w-3.5" />
              <span>Đăng nhập OTP</span>
            </button>

            <template v-else>
              <button
                v-if="acc.status !== 'online'"
                type="button"
                class="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                :disabled="Boolean(busyMap[acc.id])"
                @click="runAction(acc.id, 'connect', 'connect_account')"
              >
                <Loader2 v-if="busyMap[acc.id] === 'connect'" class="h-3.5 w-3.5 animate-spin" />
                <Power v-else class="h-3.5 w-3.5" />
                <span>Kết nối</span>
              </button>

              <button
                v-else
                type="button"
                class="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500/15 px-3 py-2 font-semibold text-sky-300 ring-1 ring-sky-500/30 hover:bg-sky-500/25 disabled:opacity-50"
                :disabled="Boolean(busyMap[acc.id])"
                @click="runAction(acc.id, 'sync', 'sync_dialogs')"
              >
                <Loader2 v-if="busyMap[acc.id] === 'sync'" class="h-3.5 w-3.5 animate-spin" />
                <FolderSync v-else class="h-3.5 w-3.5" />
                <span>Đồng bộ nhóm</span>
              </button>
            </template>

            <button
              v-if="acc.status === 'online'"
              type="button"
              class="rounded-xl border border-slate-700/80 p-2 text-slate-300 hover:bg-slate-800 hover:text-sky-300"
              title="Chỉnh sửa tên, @username, bio & ảnh đại diện Telegram"
              @click="profileModalAccountId = acc.id"
            >
              <UserPen class="h-4 w-4" />
            </button>

            <button
              type="button"
              class="rounded-xl border border-slate-700/80 p-2 text-slate-300 hover:bg-slate-800 hover:text-sky-300"
              title="Danh sách nhóm & bật theo dõi Inbox"
              @click="toggleDialogsDrawer(acc.id)"
            >
              <Users class="h-4 w-4" />
            </button>

            <button
              type="button"
              class="rounded-xl border border-slate-700/80 p-2 text-slate-300 hover:bg-slate-800 hover:text-emerald-300"
              title="Cấu hình Proxy riêng"
              @click="openLoginModal(acc, 'proxy')"
            >
              <Globe class="h-4 w-4" />
            </button>

            <button
              v-if="acc.status === 'online'"
              type="button"
              class="rounded-xl border border-slate-700/80 p-2 text-slate-300 hover:bg-slate-800 hover:text-amber-300"
              title="Kiểm tra hạn chế qua @SpamBot"
              :disabled="Boolean(busyMap[acc.id])"
              @click="runAction(acc.id, 'spam', 'check_spambot')"
            >
              <ShieldAlert class="h-4 w-4" />
            </button>

            <button
              v-if="acc.status === 'online'"
              type="button"
              class="rounded-xl border border-slate-700/80 p-2 text-slate-400 hover:bg-slate-800 hover:text-amber-300"
              title="Ngắt kết nối tạm thời"
              @click="runAction(acc.id, 'disconnect', 'disconnect_account')"
            >
              <Power class="h-4 w-4" />
            </button>

            <button
              v-if="acc.hasSession"
              type="button"
              class="rounded-xl border border-slate-700/80 p-2 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
              title="Đăng xuất phiên Telegram (LogOut)"
              @click="runAction(acc.id, 'logout', 'logout_account')"
            >
              <LogOut class="h-4 w-4" />
            </button>

            <button
              type="button"
              class="rounded-xl border border-slate-700/80 p-2 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
              title="Xoá tài khoản khỏi tool"
              @click="handleDeleteAccount(acc)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <!-- Expanded Dialogs Panel for Watchlist Inbox toggle -->
      <div
        v-if="expandedDialogsAccId"
        class="rounded-2xl border border-sky-500/30 bg-slate-900 p-5"
      >
        <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-sm font-bold text-white">
              Danh sách nhóm/kênh của {{ accountsStore.getAccountById(expandedDialogsAccId)?.nick }}
            </h3>
            <p class="text-xs text-slate-400">
              Bật chuông <b>Theo dõi Inbox</b> cho những nhóm quan trọng bạn muốn mọi tin nhắn đổ trực tiếp vào mục Tin nhắn (mặc định chỉ DM & Reply/Tag mới đổ để tiết kiệm Firestore).
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <div class="flex rounded-xl bg-slate-950 p-0.5 text-[11px] font-semibold">
              <button
                v-for="f in [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'main', label: 'Bên ngoài' },
                  { id: 'archived', label: 'Archive' },
                ]"
                :key="f.id"
                type="button"
                class="rounded-lg px-2.5 py-1 transition"
                :class="
                  dialogFolderFilter === f.id
                    ? 'bg-sky-500 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                "
                @click="dialogFolderFilter = f.id as typeof dialogFolderFilter"
              >
                {{ f.label }}
              </button>
            </div>
            <input
              v-model="dialogFilter"
              type="text"
              placeholder="Tìm tên nhóm..."
              class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
            />
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              @click="expandedDialogsAccId = null"
            >
              Đóng
            </button>
          </div>
        </div>

        <div v-if="expandedDialogs.length === 0" class="py-8 text-center text-xs text-slate-500">
          Chưa có nhóm nào. Hãy đăng nhập và bấm <b>Đồng bộ nhóm</b> trên thẻ tài khoản.
        </div>

        <div v-else class="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto md:grid-cols-2">
          <div
            v-for="dlg in expandedDialogs"
            :key="dlg.id"
            class="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <TelegramAvatar
                :account-id="expandedDialogsAccId!"
                :entity-id="dlg.id"
                :has-photo="dlg.hasPhoto !== false"
                :name="dlg.title"
                size="sm"
              />
              <div class="min-w-0">
                <p class="flex items-center gap-1 truncate font-semibold text-slate-100">
                  <Pin v-if="dlg.pinned" class="h-3 w-3 shrink-0 text-sky-400" />
                  <span class="truncate">{{ dlg.title }}</span>
                  <span
                    v-if="dlg.archived"
                    class="inline-flex shrink-0 items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300"
                  >
                    <Archive class="h-2.5 w-2.5" />
                    Archive
                  </span>
                </p>
                <p class="text-[11px] text-slate-500">
                  {{ dlg.type }}
                  <span v-if="dlg.isForum"> · Forum ({{ dlg.topics.length }} topics)</span>
                  <span v-if="!dlg.canSendMessages" class="ml-1 text-rose-400">· Chỉ đọc</span>
                  <span v-else class="ml-1 text-emerald-400">
                    <CheckCircle2 class="inline h-3 w-3" /> Có thể đăng
                  </span>
                </p>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition"
                :class="
                  dlg.muted
                    ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                "
                :title="dlg.muted ? 'Bật lại thông báo' : 'Tắt thông báo trên Telegram & Tool'"
                @click="toggleDialogMute(expandedDialogsAccId!, dlg.id, !dlg.muted)"
              >
                <BellOff v-if="dlg.muted" class="h-3.5 w-3.5" />
                <Bell v-else class="h-3.5 w-3.5" />
                <span>{{ dlg.muted ? 'Đã tắt TB' : 'Tắt TB' }}</span>
              </button>

              <button
                v-if="dlg.type !== 'private'"
                type="button"
                class="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition"
                :class="
                  dlg.watchInbox
                    ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                    : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                "
                @click="accountsStore.toggleDialogWatchInbox(expandedDialogsAccId!, dlg.id, !dlg.watchInbox)"
              >
                <span>{{ dlg.watchInbox ? 'Đang theo dõi' : 'Theo dõi' }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <AccountLoginModal
      :account="modalAccount"
      :initial-tab="loginModalTab"
      @close="loginModalAccountId = null"
    />
    <AccountProfileModal
      :account="profileModalAccount"
      @close="profileModalAccountId = null"
    />
    <AddAccountModal :open="showAddModal" @close="showAddModal = false" />
  </div>
</template>

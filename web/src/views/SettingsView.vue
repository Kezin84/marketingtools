<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  BellRing,
  CheckCircle2,
  Loader2,
  Plus,
  Save,
  Server,
  Trash2,
  Volume2,
  Zap,
} from 'lucide-vue-next';
import { getWorkerBaseUrl, setWorkerBaseUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import { playNotificationChime } from '@/utils/sound';

const accountsStore = useAccountsStore();
const inboxStore = useInboxStore();
const toast = useToastStore();

// Worker / Cloudflare Tunnel URL
const workerUrl = ref(getWorkerBaseUrl());
const checkingHealth = ref(false);
const healthMessage = ref('');

// Notification settings form
const notifyDm = ref(true);
const muteArchive = ref(true);
const notifyArchivedDm = ref(false);
const notifyGroupReply = ref(true);
const notifyGroupMention = ref(true);
const notifyWatchlistGroups = ref(true);
const notifyArchivedGroups = ref(false);
const soundEnabled = ref(true);
const browserNotifEnabled = ref(true);
const keywordsText = ref('');
const alertBotEnabled = ref(false);
const alertBotToken = ref('');
const alertBotChatId = ref('');
const savingNotif = ref(false);
const enablingPush = ref(false);

// Quick reply form
const qrShortcut = ref('');
const qrTitle = ref('');
const qrAccountId = ref('all');
const qrContent = ref('');

onMounted(() => {
  const s = inboxStore.notifSettings;
  notifyDm.value = s.notifyDm;
  muteArchive.value = s.muteArchive ?? true;
  notifyArchivedDm.value = s.notifyArchivedDm ?? false;
  notifyGroupReply.value = s.notifyGroupReply;
  notifyGroupMention.value = s.notifyGroupMention;
  notifyWatchlistGroups.value = s.notifyWatchlistGroups;
  notifyArchivedGroups.value = s.notifyArchivedGroups ?? false;
  soundEnabled.value = s.soundEnabled;
  browserNotifEnabled.value = s.browserNotifEnabled;
  keywordsText.value = (s.keywords || []).join(', ');
  alertBotEnabled.value = Boolean(s.alertBotEnabled);
  alertBotToken.value = s.alertBotToken || '';
  alertBotChatId.value = s.alertBotChatId || '';
});

function saveWorkerEndpoint() {
  setWorkerBaseUrl(workerUrl.value);
  toast.success('Đã lưu địa chỉ Worker Media Server.');
}

async function testWorkerHealth() {
  checkingHealth.value = true;
  healthMessage.value = '';
  try {
    const base = workerUrl.value.trim().replace(/\/+$/, '');
    const res = await fetch(`${base}/api/health`);
    const data = await res.json();
    if (res.ok && data.ok) {
      healthMessage.value = `✅ Kết nối thành công! Đang online ${data.accountsConnected} tài khoản Telegram.`;
    } else {
      healthMessage.value = `⚠️ Phản hồi bất thường (HTTP ${res.status})`;
    }
  } catch (err) {
    healthMessage.value = `❌ Không kết nối được Worker tại ${workerUrl.value} (${(err as Error).message})`;
  } finally {
    checkingHealth.value = false;
  }
}

async function saveNotificationRules() {
  savingNotif.value = true;
  try {
    const keywords = keywordsText.value
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    await inboxStore.saveNotificationSettings({
      notifyDm: notifyDm.value,
      muteArchive: muteArchive.value,
      notifyArchivedDm: muteArchive.value ? false : notifyArchivedDm.value,
      notifyGroupReply: notifyGroupReply.value,
      notifyGroupMention: notifyGroupMention.value,
      notifyWatchlistGroups: notifyWatchlistGroups.value,
      notifyArchivedGroups: muteArchive.value ? false : notifyArchivedGroups.value,
      soundEnabled: soundEnabled.value,
      browserNotifEnabled: browserNotifEnabled.value,
      keywords,
      alertBotEnabled: alertBotEnabled.value,
      alertBotToken: alertBotToken.value.trim(),
      alertBotChatId: alertBotChatId.value.trim(),
    });
    toast.success('Đã lưu cài đặt thông báo.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingNotif.value = false;
  }
}

async function handleEnablePush() {
  enablingPush.value = true;
  try {
    const msg = await inboxStore.enableBrowserAndFcmPush();
    toast.success(msg);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    enablingPush.value = false;
  }
}

async function addQuickReply() {
  if (!qrShortcut.value.trim() || !qrContent.value.trim()) {
    toast.error('Hãy nhập mã gõ tắt (VD: menu) và nội dung trả lời.');
    return;
  }
  await inboxStore.saveQuickReply({
    shortcut: qrShortcut.value,
    title: qrTitle.value.trim() || qrShortcut.value.trim(),
    accountId: qrAccountId.value,
    content: qrContent.value,
  });
  qrShortcut.value = '';
  qrTitle.value = '';
  qrContent.value = '';
  toast.success('Đã thêm mẫu trả lời nhanh!');
}
</script>

<template>
  <div class="h-screen overflow-y-auto bg-slate-950 p-6">
    <div class="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 class="text-xl font-bold text-white">Cài đặt Hệ thống & Thông báo</h1>
        <p class="mt-0.5 text-xs text-slate-400">
          Cấu hình kết nối Worker / Cloudflare Tunnel, quy tắc lọc thông báo để tiết kiệm Firestore và quản lý mẫu trả lời nhanh.
        </p>
      </div>

      <!-- 1. Worker Media Server / Cloudflare Tunnel -->
      <section class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-5 text-xs">
        <div class="flex items-center gap-2 text-sm font-bold text-white">
          <Server class="h-4 w-4 text-sky-400" />
          <span>Kết nối Worker Media Server (Local hoặc Cloudflare Tunnel)</span>
        </div>
        <p class="text-slate-400">
          Dùng để tải ảnh/video đính kèm lên bài đăng và xem ảnh khách gửi trong Inbox mà không tốn dung lượng Firebase Storage. Khi host Web lên Cloudflare Pages, điền URL Cloudflare Tunnel của Worker vào đây (VD: <code class="text-sky-300">https://worker.yourdomain.com</code>).
        </p>
        <div class="flex flex-wrap gap-2">
          <input
            v-model="workerUrl"
            type="url"
            placeholder="http://localhost:3847"
            class="min-w-64 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
          <button
            type="button"
            class="rounded-xl bg-sky-500 px-4 py-2 font-semibold text-white hover:bg-sky-400"
            @click="saveWorkerEndpoint"
          >
            Lưu URL
          </button>
          <button
            type="button"
            :disabled="checkingHealth"
            class="flex items-center gap-1.5 rounded-xl border border-slate-700 px-3.5 py-2 text-slate-200 hover:bg-slate-800"
            @click="testWorkerHealth"
          >
            <Loader2 v-if="checkingHealth" class="h-3.5 w-3.5 animate-spin" />
            <CheckCircle2 v-else class="h-3.5 w-3.5 text-emerald-400" />
            <span>Kiểm tra kết nối</span>
          </button>
        </div>
        <p v-if="healthMessage" class="rounded-xl bg-slate-950/70 px-3 py-2 text-slate-200">
          {{ healthMessage }}
        </p>
      </section>

      <!-- 2. Notifications & FCM Push -->
      <section class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-sm font-bold text-white">
            <BellRing class="h-4 w-4 text-sky-400" />
            <span>Thông báo tin nhắn & Bộ lọc Inbox thông minh</span>
          </div>
          <div class="flex gap-2">
            <button
              type="button"
              class="flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
              @click="playNotificationChime"
            >
              <Volume2 class="h-3.5 w-3.5 text-sky-400" />
              <span>Thử chuông</span>
            </button>
            <button
              type="button"
              :disabled="enablingPush"
              class="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              @click="handleEnablePush"
            >
              <Loader2 v-if="enablingPush" class="h-3.5 w-3.5 animate-spin" />
              <span>Bật thông báo đẩy (Web / FCM)</span>
            </button>
          </div>
        </div>

        <!-- Master Archive Mute Banner -->
        <label class="flex cursor-pointer items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-rose-100">
          <div>
            <p class="font-bold">🔇 Tắt toàn bộ thông báo của mục Archive</p>
            <p class="mt-0.5 text-[11px] text-rose-200/80">
              Khi bật: mọi tin nhắn riêng, nhóm, reply hay mention nằm trong Archive sẽ không đổ chuông, không hiện popup và không cộng vào badge chưa đọc.
            </p>
          </div>
          <input v-model="muteArchive" type="checkbox" class="h-4 w-4 shrink-0 accent-rose-500" />
        </label>

        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
            <span>Báo khi có tin nhắn riêng (DM bên ngoài)</span>
            <input v-model="notifyDm" type="checkbox" class="h-4 w-4 accent-sky-500" />
          </label>
          <label
            class="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5"
            :class="muteArchive ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'"
          >
            <span>Báo khi có tin nhắn riêng (DM trong Archive)</span>
            <input
              v-model="notifyArchivedDm"
              type="checkbox"
              :disabled="muteArchive"
              class="h-4 w-4 accent-sky-500"
            />
          </label>
          <label class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
            <span>Báo khi có người Reply bài mình trong nhóm</span>
            <input v-model="notifyGroupReply" type="checkbox" class="h-4 w-4 accent-sky-500" />
          </label>
          <label class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
            <span>Báo khi có người @mention trong nhóm</span>
            <input v-model="notifyGroupMention" type="checkbox" class="h-4 w-4 accent-sky-500" />
          </label>
          <label class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
            <span>Báo tin từ nhóm bên ngoài bật "Theo dõi Inbox"</span>
            <input v-model="notifyWatchlistGroups" type="checkbox" class="h-4 w-4 accent-sky-500" />
          </label>
          <label
            class="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5"
            :class="muteArchive ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'"
          >
            <span>Báo tin từ nhóm trong Archive bật "Theo dõi Inbox"</span>
            <input
              v-model="notifyArchivedGroups"
              type="checkbox"
              :disabled="muteArchive"
              class="h-4 w-4 accent-sky-500"
            />
          </label>
          <label class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
            <span>Âm thanh chuông trên trình duyệt</span>
            <input v-model="soundEnabled" type="checkbox" class="h-4 w-4 accent-sky-500" />
          </label>
          <label class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
            <span>Popup thông báo màn hình Windows/Mac</span>
            <input v-model="browserNotifEnabled" type="checkbox" class="h-4 w-4 accent-sky-500" />
          </label>
        </div>

        <div>
          <label class="mb-1 block text-slate-400">
            Từ khoá bắt khách trong nhóm (phân tách bằng dấu phẩy — gặp từ này trong nhóm bất kỳ sẽ tự kéo về Inbox & báo chuông)
          </label>
          <input
            v-model="keywordsText"
            type="text"
            placeholder="VD: giá bao nhiêu, đặt hàng, ship quận, còn hàng không, ib"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>

        <!-- Optional Personal Telegram Alert Bot -->
        <div class="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
          <label class="flex cursor-pointer items-center justify-between font-semibold text-slate-200">
            <span>Chuyển tiếp thông báo sang Telegram cá nhân trên điện thoại (qua Bot phụ)</span>
            <input v-model="alertBotEnabled" type="checkbox" class="h-4 w-4 accent-sky-500" />
          </label>
          <div v-if="alertBotEnabled" class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              v-model="alertBotToken"
              type="text"
              placeholder="Bot Token từ @BotFather"
              class="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
            />
            <input
              v-model="alertBotChatId"
              type="text"
              placeholder="Chat ID Telegram cá nhân của bạn"
              class="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
            />
          </div>
        </div>

        <button
          type="button"
          :disabled="savingNotif"
          class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 font-semibold text-white hover:bg-sky-400 disabled:opacity-50"
          @click="saveNotificationRules"
        >
          <Loader2 v-if="savingNotif" class="h-3.5 w-3.5 animate-spin" />
          <Save v-else class="h-3.5 w-3.5" />
          <span>Lưu cài đặt thông báo</span>
        </button>
      </section>

      <!-- 3. Quick Replies Manager -->
      <section class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5 text-xs">
        <div class="flex items-center gap-2 text-sm font-bold text-white">
          <Zap class="h-4 w-4 text-amber-400" />
          <span>Mẫu trả lời nhanh (gõ <code>/</code> trong khung chat để chèn)</span>
        </div>

        <form class="grid grid-cols-1 gap-2.5 sm:grid-cols-3" @submit.prevent="addQuickReply">
          <input
            v-model="qrShortcut"
            required
            placeholder="Mã tắt (VD: menu, stk, ship)"
            class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />
          <input
            v-model="qrTitle"
            placeholder="Tên gợi nhớ (VD: Số tài khoản)"
            class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />
          <select
            v-model="qrAccountId"
            class="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          >
            <option value="all">Dùng cho tất cả 11 acc</option>
            <option v-for="acc in accountsStore.accounts" :key="acc.id" :value="acc.id">
              Chỉ riêng: {{ acc.nick }}
            </option>
          </select>
          <textarea
            v-model="qrContent"
            required
            rows="2"
            placeholder="Nội dung trả lời nhanh (hỗ trợ HTML chuẩn Telegram như <b>in đậm</b>)..."
            class="sm:col-span-3 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
          <div class="sm:col-span-3">
            <button
              type="submit"
              class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 font-semibold text-white hover:bg-sky-400"
            >
              <Plus class="h-3.5 w-3.5" />
              <span>Thêm mẫu trả lời nhanh</span>
            </button>
          </div>
        </form>

        <div v-if="inboxStore.quickReplies.length > 0" class="space-y-2 pt-2">
          <div
            v-for="qr in inboxStore.quickReplies"
            :key="qr.id"
            class="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono font-bold text-sky-300">
                  /{{ qr.shortcut }}
                </span>
                <span class="font-semibold text-white">{{ qr.title }}</span>
                <span class="text-[10px] text-slate-500">
                  ({{ qr.accountId === 'all' ? 'Tất cả acc' : accountsStore.getAccountById(qr.accountId)?.nick || qr.accountId }})
                </span>
              </div>
              <p class="mt-1 whitespace-pre-wrap text-slate-400">{{ qr.content }}</p>
            </div>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
              @click="inboxStore.deleteQuickReply(qr.id)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

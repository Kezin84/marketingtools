<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Check,
  Clock,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  Send,
  ShieldAlert,
  Square,
  X,
  Zap,
} from 'lucide-vue-next';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { CrmCustomerDoc, MediaAttachment, QuickReplyDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { extractPlainText } from '@/utils/telegramFormat';

const props = defineProps<{
  open: boolean;
  initialAccountId?: string;
  initialTagId?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const accountsStore = useAccountsStore();
const authStore = useAuthStore();
const crmStore = useCrmStore();
const inboxStore = useInboxStore();
const toast = useToastStore();

const accountId = ref('');
const selectedTagId = ref('all_tagged');
const onlyPrivateDm = ref(true);
const skipRecentHours = ref(12);
const selectedConvIds = ref<string[]>([]);
const messageText = ref('');
const attachments = ref<MediaAttachment[]>([]);
const delayMinSec = ref(30);
const delayMaxSec = ref(60);

const sending = ref(false);
const cancelRequested = ref(false);
const progress = ref({
  done: 0,
  total: 0,
  ok: 0,
  failed: 0,
  currentName: '',
  waitSec: 0,
});

const DELAY_PRESETS = [
  { label: '15–30s', min: 15, max: 30 },
  { label: '30–60s (Khuyên dùng)', min: 30, max: 60 },
  { label: '45–90s (Siêu an toàn)', min: 45, max: 90 },
];

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    if (props.initialAccountId && props.initialAccountId !== 'all') {
      accountId.value = props.initialAccountId;
    } else if (!accountId.value && accountsStore.orderedAccounts.length > 0) {
      accountId.value = accountsStore.orderedAccounts[0].id;
    }
    selectedTagId.value = props.initialTagId || 'all_tagged';
    cancelRequested.value = false;
    syncDefaultSelection();
  }
);

const matchingCustomers = computed<CrmCustomerDoc[]>(() => {
  if (!accountId.value) return [];
  const now = Date.now();
  const recentCutoffMs = skipRecentHours.value > 0 ? now - skipRecentHours.value * 3600_000 : 0;

  // Map latest message timestamps from inbox conversations
  const lastMsgMap = new Map<string, number>();
  for (const c of inboxStore.conversations) {
    lastMsgMap.set(c.id, c.lastMessageAt || 0);
  }
  for (const c of inboxStore.conversationsByAccount[accountId.value] || []) {
    lastMsgMap.set(c.id, Math.max(lastMsgMap.get(c.id) || 0, c.lastMessageAt || 0));
  }

  return Object.values(crmStore.customers)
    .filter((cust) => {
      if (cust.accountId !== accountId.value) return false;
      if (onlyPrivateDm.value && cust.chatType !== 'private') return false;
      if (selectedTagId.value === 'all_tagged') {
        if (cust.tags.length === 0) return false;
        // Automatically protect against broadcasting to blacklisted / "Bom hàng" customers!
        if (cust.tags.includes('blacklist')) return false;
      } else if (!cust.tags.includes(selectedTagId.value)) {
        return false;
      }
      if (recentCutoffMs > 0) {
        const lastTs = lastMsgMap.get(cust.convId) || 0;
        if (lastTs >= recentCutoffMs) return false;
      }
      return true;
    })
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
});

function syncDefaultSelection() {
  selectedConvIds.value = matchingCustomers.value.map((c) => c.convId);
}

watch([accountId, selectedTagId, onlyPrivateDm, skipRecentHours], () => {
  if (!sending.value) syncDefaultSelection();
});

const availableQuickReplies = computed<QuickReplyDoc[]>(() =>
  inboxStore.quickReplies.filter(
    (q) => q.accountId === 'all' || q.accountId === accountId.value
  )
);

function toggleRecipient(convId: string) {
  if (selectedConvIds.value.includes(convId)) {
    selectedConvIds.value = selectedConvIds.value.filter((id) => id !== convId);
  } else {
    selectedConvIds.value = [...selectedConvIds.value, convId];
  }
}

function toggleSelectAll() {
  if (selectedConvIds.value.length === matchingCustomers.value.length) {
    selectedConvIds.value = [];
  } else {
    selectedConvIds.value = matchingCustomers.value.map((c) => c.convId);
  }
}

function applyQuickReply(qr: QuickReplyDoc) {
  messageText.value = extractPlainText(qr.content || '');
  attachments.value = (qr.attachments || []).slice(0, 10).map((a) => ({ ...a }));
}

function removeAttachment(idx: number) {
  attachments.value = attachments.value.filter((_, i) => i !== idx);
}

function uploadThumb(att: MediaAttachment): string {
  return buildUploadedMediaUrl(att.filename, authStore.idToken);
}

/** Resolve {A|B|C} spin-text and {ten} personalization safely per recipient */
function personalizeAndSpin(raw: string, customerName: string): string {
  const firstName = customerName.trim().split(/\s+/)[0] || customerName || 'anh/chị';
  const withVars = raw
    .replace(/\{ten\}/gi, customerName || 'anh/chị')
    .replace(/\{ho_ten\}/gi, customerName || 'anh/chị')
    .replace(/\{ten_ngan\}/gi, firstName);

  // Spin-text: {Chào bạn|Hello|Xin chào}
  return withVars.replace(/\{([^{}|]+\|[^{}]+)\}/g, (_match, group: string) => {
    const parts = group.split('|').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) return '';
    return parts[Math.floor(Math.random() * parts.length)];
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function sleepWithCountdown(seconds: number): Promise<boolean> {
  for (let s = seconds; s > 0; s--) {
    if (cancelRequested.value) return false;
    progress.value.waitSec = s;
    await new Promise((r) => setTimeout(r, 1000));
  }
  progress.value.waitSec = 0;
  return !cancelRequested.value;
}

async function handleStartBroadcast() {
  const recipients = matchingCustomers.value.filter((c) =>
    selectedConvIds.value.includes(c.convId)
  );
  if (recipients.length === 0) {
    toast.error('Chưa chọn khách hàng nào để gửi.');
    return;
  }
  if (!messageText.value.trim() && attachments.value.length === 0) {
    toast.error('Hãy nhập nội dung tin nhắn hoặc chọn mẫu trả lời nhanh.');
    return;
  }

  sending.value = true;
  cancelRequested.value = false;
  progress.value = {
    done: 0,
    total: recipients.length,
    ok: 0,
    failed: 0,
    currentName: '',
    waitSec: 0,
  };

  let floodStopped = false;
  for (let i = 0; i < recipients.length; i++) {
    if (cancelRequested.value) break;
    const cust = recipients[i];
    progress.value.currentName = cust.chatTitle;

    try {
      const rendered = personalizeAndSpin(messageText.value.trim(), cust.chatTitle);
      await dispatchWorkerCommand(
        'send_reply',
        {
          chatId: cust.chatId,
          html: escapeHtml(rendered),
          attachments: attachments.value,
        },
        accountId.value,
        35_000
      );
      progress.value.ok++;
    } catch (err) {
      const msg = (err as Error).message || '';
      progress.value.failed++;
      if (/flood/i.test(msg)) {
        floodStopped = true;
        toast.error(`Telegram báo FloodWait — tự dừng chiến dịch để bảo vệ tài khoản! (${msg})`);
        break;
      }
    } finally {
      progress.value.done = i + 1;
    }

    // Randomized human delay before next customer
    if (i < recipients.length - 1 && !cancelRequested.value) {
      const lo = Math.max(5, Math.min(delayMinSec.value, delayMaxSec.value));
      const hi = Math.max(lo, delayMaxSec.value);
      const wait = Math.floor(lo + Math.random() * (hi - lo + 1));
      const cont = await sleepWithCountdown(wait);
      if (!cont) break;
    }
  }

  sending.value = false;
  progress.value.waitSec = 0;

  if (!floodStopped) {
    if (cancelRequested.value) {
      toast.info(`Đã dừng Remarketing: gửi thành công ${progress.value.ok}/${progress.value.total} khách.`);
    } else {
      toast.success(
        `Hoàn tất Remarketing: gửi thành công ${progress.value.ok}/${progress.value.total} khách${progress.value.failed ? ` (${progress.value.failed} lỗi)` : ''}!`
      );
    }
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      @click.self="!sending && emit('close')"
    >
      <div
        class="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-slate-700/90 bg-slate-900 shadow-2xl sm:rounded-2xl"
      >
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div class="flex min-w-0 items-center gap-2.5">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-purple-500/15 text-purple-400 ring-1 ring-purple-500/30">
              <Megaphone class="h-4.5 w-4.5" />
            </div>
            <div class="min-w-0">
              <h3 class="truncate text-sm font-bold text-white">
                Remarketing khách cũ theo Nhãn CRM
              </h3>
              <p class="truncate text-[11px] text-slate-400">
                Gửi giãn cách ngẫu nhiên · Hỗ trợ {ten} và Spin-text {A|B} · Tự dừng nếu FloodWait
              </p>
            </div>
          </div>
          <button
            type="button"
            :disabled="sending"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Body -->
        <div class="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <!-- Step 1: Account & Tag Filter -->
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="space-y-1.5">
              <label class="block text-[11px] font-semibold text-slate-300">Tài khoản gửi</label>
              <AccountSelectDropdown
                v-model="accountId"
                placeholder="Chọn tài khoản..."
                show-online-badge
              />
            </div>

            <div class="space-y-1.5">
              <label class="block text-[11px] font-semibold text-slate-300">
                Bỏ qua khách vừa nhắn gần đây
              </label>
              <select
                v-model.number="skipRecentHours"
                :disabled="sending"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
              >
                <option :value="0">Không bỏ qua ai</option>
                <option :value="6">Bỏ qua khách vừa nhắn trong 6 giờ</option>
                <option :value="12">Bỏ qua khách vừa nhắn trong 12 giờ</option>
                <option :value="24">Bỏ qua khách vừa nhắn trong 24 giờ</option>
              </select>
            </div>
          </div>

          <!-- Tag Pills -->
          <div class="space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="text-[11px] font-semibold text-slate-300">Lọc theo nhãn khách hàng</label>
              <label class="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
                <input
                  v-model="onlyPrivateDm"
                  type="checkbox"
                  :disabled="sending"
                  class="h-3.5 w-3.5 accent-sky-500"
                />
                <span>Chỉ gửi tin nhắn riêng (DM)</span>
              </label>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                type="button"
                :disabled="sending"
                class="rounded-full px-2.5 py-1 text-[11px] font-semibold transition"
                :class="
                  selectedTagId === 'all_tagged'
                    ? 'bg-sky-500 text-white shadow'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                "
                @click="selectedTagId = 'all_tagged'"
              >
                Tất cả khách có nhãn (trừ Bom hàng)
              </button>
              <button
                v-for="tag in crmStore.tags"
                :key="tag.id"
                type="button"
                :disabled="sending"
                class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition"
                :style="
                  selectedTagId === tag.id
                    ? {
                        backgroundColor: `${tag.color}30`,
                        color: tag.color,
                        boxShadow: `inset 0 0 0 1px ${tag.color}`,
                      }
                    : undefined
                "
                :class="
                  selectedTagId === tag.id
                    ? ''
                    : 'bg-slate-950 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800'
                "
                @click="selectedTagId = tag.id"
              >
                <span class="h-1.5 w-1.5 rounded-full" :style="{ backgroundColor: tag.color }" />
                <span>{{ tag.label }}</span>
                <span class="opacity-70">({{ crmStore.countCustomersByTag(tag.id, accountId) }})</span>
              </button>
            </div>
          </div>

          <!-- Matching Recipients Checklist -->
          <div class="space-y-1.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
            <div class="flex items-center justify-between text-[11px]">
              <span class="font-semibold text-slate-200">
                Danh sách khách nhận ({{ selectedConvIds.length }}/{{ matchingCustomers.length }})
              </span>
              <button
                v-if="matchingCustomers.length > 0 && !sending"
                type="button"
                class="font-semibold text-sky-400 hover:underline"
                @click="toggleSelectAll"
              >
                {{
                  selectedConvIds.length === matchingCustomers.length ? 'Bỏ chọn hết' : 'Chọn tất cả'
                }}
              </button>
            </div>

            <div
              v-if="matchingCustomers.length === 0"
              class="py-5 text-center text-[11px] text-slate-500"
            >
              Chưa có khách nào của nick này khớp nhãn & bộ lọc đang chọn. Hãy gắn nhãn cho khách ngay trong khung chat Hộp thư!
            </div>

            <div v-else class="max-h-40 space-y-1 overflow-y-auto pr-0.5">
              <button
                v-for="cust in matchingCustomers"
                :key="cust.convId"
                type="button"
                :disabled="sending"
                class="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition"
                :class="
                  selectedConvIds.includes(cust.convId)
                    ? 'bg-sky-500/12 ring-1 ring-inset ring-sky-500/30'
                    : 'hover:bg-slate-800/60'
                "
                @click="toggleRecipient(cust.convId)"
              >
                <TelegramAvatar
                  :account-id="cust.accountId"
                  :entity-id="cust.chatId"
                  :has-photo="true"
                  :name="cust.chatTitle"
                  fallback-color="#334155"
                  size="xs"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate font-semibold text-slate-100">{{ cust.chatTitle }}</span>
                    <span
                      v-for="tid in cust.tags.slice(0, 2)"
                      :key="tid"
                      class="rounded-full px-1.5 py-0.2 text-[9.5px] font-semibold"
                      :style="
                        crmStore.tagMap[tid]
                          ? {
                              backgroundColor: `${crmStore.tagMap[tid].color}22`,
                              color: crmStore.tagMap[tid].color,
                            }
                          : undefined
                      "
                    >
                      {{ crmStore.tagMap[tid]?.label || tid }}
                    </span>
                  </div>
                  <p v-if="cust.address || cust.phone" class="truncate text-[10px] text-slate-400">
                    {{ [cust.phone, cust.address].filter(Boolean).join(' · ') }}
                  </p>
                </div>
                <span
                  class="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border"
                  :class="
                    selectedConvIds.includes(cust.convId)
                      ? 'border-sky-400 bg-sky-500 text-white'
                      : 'border-slate-600 bg-slate-950 text-transparent'
                  "
                >
                  <Check class="h-3 w-3 stroke-[3]" />
                </span>
              </button>
            </div>
          </div>

          <!-- Quick Replies Strip -->
          <div v-if="availableQuickReplies.length > 0 && !sending" class="space-y-1.5">
            <span class="flex items-center gap-1 text-[11px] font-semibold text-sky-400">
              <Zap class="h-3.5 w-3.5" />
              <span>Chèn nhanh từ mẫu Quick Reply</span>
            </span>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="qr in availableQuickReplies"
                :key="qr.id"
                type="button"
                class="inline-flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 hover:border-sky-500/50 hover:bg-sky-500/15"
                @click="applyQuickReply(qr)"
              >
                <span class="font-mono font-bold text-sky-400">/{{ qr.shortcut }}</span>
                <span>{{ qr.title }}</span>
                <span v-if="qr.attachments?.length" class="inline-flex items-center gap-0.5 text-[10px] text-amber-300">
                  <ImageIcon class="h-2.5 w-2.5" />
                  {{ qr.attachments.length }}
                </span>
              </button>
            </div>
          </div>

          <!-- Message Content + Spin-text Tip -->
          <div class="space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-1">
              <label class="text-[11px] font-semibold text-slate-300">Nội dung gửi khách cũ</label>
              <span class="text-[10.5px] text-slate-400">
                Dùng <code class="text-sky-300">{ten}</code> gọi tên khách · <code class="text-amber-300">{Chào|Hello}</code> trộn câu chống spam
              </span>
            </div>
            <textarea
              v-model="messageText"
              :disabled="sending"
              rows="4"
              placeholder="{Em chào|Chào} {ten} ạ! Hôm nay bên em vừa về thịt tươi & rau sạch VietGAP, anh/chị cần đi chợ gì nhắn em gửi menu nha!"
              class="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500 disabled:opacity-60"
            />
          </div>

          <!-- Quick Reply Attached Photos -->
          <div v-if="attachments.length > 0" class="flex flex-wrap gap-2">
            <div
              v-for="(att, idx) in attachments"
              :key="att.id"
              class="relative h-13 w-13 overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
            >
              <img
                v-if="att.kind === 'photo'"
                :src="uploadThumb(att)"
                :alt="att.originalName"
                class="h-full w-full object-cover"
              />
              <button
                v-if="!sending"
                type="button"
                class="absolute top-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/75 text-white hover:bg-rose-500"
                @click="removeAttachment(idx)"
              >
                <X class="h-2.5 w-2.5" />
              </button>
            </div>
          </div>

          <!-- Safe Delay Presets -->
          <div class="space-y-1.5">
            <label class="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
              <Clock class="h-3.5 w-3.5 text-emerald-400" />
              <span>Giãn cách ngẫu nhiên giữa mỗi khách (chống khoá nick)</span>
            </label>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="p in DELAY_PRESETS"
                :key="p.label"
                type="button"
                :disabled="sending"
                class="rounded-xl px-3 py-1.5 text-[11px] font-semibold transition"
                :class="
                  delayMinSec === p.min && delayMaxSec === p.max
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50'
                    : 'bg-slate-950 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                "
                @click="delayMinSec = p.min; delayMaxSec = p.max"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <!-- Live Sending Progress Bar -->
          <div
            v-if="sending || progress.total > 0"
            class="space-y-2 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-3"
          >
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-sky-200">
                <template v-if="sending && progress.waitSec > 0">
                  Đang chờ chống spam {{ progress.waitSec }}s trước khách tiếp theo...
                </template>
                <template v-else-if="sending">
                  Đang gửi tới {{ progress.currentName }}...
                </template>
                <template v-else>
                  Kết quả: {{ progress.ok }} thành công · {{ progress.failed }} lỗi
                </template>
              </span>
              <span class="font-mono font-bold text-white">
                {{ progress.done }}/{{ progress.total }}
              </span>
            </div>
            <div class="h-2 overflow-hidden rounded-full bg-slate-950">
              <div
                class="h-full rounded-full bg-sky-400 transition-all duration-300"
                :style="{
                  width: progress.total > 0 ? `${Math.round((progress.done / progress.total) * 100)}%` : '0%',
                }"
              />
            </div>
          </div>

          <div class="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/85">
            <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Chỉ nên Remarketing cho khách cũ đã từng nhắn tin (tối đa ~20–30 khách/lượt/nick) để giữ độ tin cậy tài khoản cao nhất.
            </span>
          </div>
        </div>

        <!-- Footer -->
        <div
          class="flex shrink-0 items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/95 px-4 py-3"
          style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))"
        >
          <button
            v-if="sending"
            type="button"
            class="flex items-center gap-1.5 rounded-xl bg-rose-500 px-4 py-2 text-xs font-bold text-white hover:bg-rose-400"
            @click="cancelRequested = true"
          >
            <Square class="h-3.5 w-3.5 fill-current" />
            <span>Dừng gửi ngay</span>
          </button>

          <template v-else>
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              @click="emit('close')"
            >
              Đóng
            </button>
            <button
              type="button"
              :disabled="selectedConvIds.length === 0 || (!messageText.trim() && attachments.length === 0)"
              class="flex items-center gap-1.5 rounded-xl bg-purple-500 px-4 py-2 text-xs font-bold text-white shadow shadow-purple-500/25 transition hover:bg-purple-400 disabled:opacity-45"
              @click="handleStartBroadcast"
            >
              <Loader2 v-if="sending" class="h-3.5 w-3.5 animate-spin" />
              <Send v-else class="h-3.5 w-3.5" />
              <span>Bắt đầu gửi ({{ selectedConvIds.length }} khách)</span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

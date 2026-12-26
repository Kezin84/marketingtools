<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlertCircle,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Reply,
  Send,
  X,
  Zap,
} from 'lucide-vue-next';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useInboxStore } from '@/stores/inbox';
import { useMonitorStore } from '@/stores/monitor';
import { useToastStore } from '@/stores/toast';
import type {
  ConversationDoc,
  KeywordHitDoc,
  MediaAttachment,
  MessageDoc,
  QuickReplyDoc,
} from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { extractPlainText } from '@/utils/telegramFormat';

const props = defineProps<{
  open: boolean;
  hit: KeywordHitDoc | null;
  initialMode?: 'dm' | 'group_reply';
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'sent'): void;
}>();

const router = useRouter();
const authStore = useAuthStore();
const inboxStore = useInboxStore();
const monitorStore = useMonitorStore();
const toast = useToastStore();

const mode = ref<'dm' | 'group_reply'>('dm');
const selectedAccountId = ref('');
const messageHtml = ref('');
const attachments = ref<MediaAttachment[]>([]);
const openInboxAfterSend = ref(false);
const sending = ref(false);

const canDmAnyAccount = computed(() => Boolean(props.hit?.senderUsername));
const dmAccountMismatchWarning = computed(
  () =>
    mode.value === 'dm' &&
    Boolean(props.hit) &&
    !props.hit!.senderUsername &&
    selectedAccountId.value !== props.hit!.accountId
);

const availableQuickReplies = computed<QuickReplyDoc[]>(() => {
  if (!selectedAccountId.value) return inboxStore.quickReplies;
  return inboxStore.quickReplies.filter(
    (q) => q.accountId === 'all' || q.accountId === selectedAccountId.value
  );
});

watch(
  () => [props.open, props.hit?.id, props.initialMode] as const,
  ([isOpen, , initMode]) => {
    if (!isOpen || !props.hit) return;
    mode.value = initMode || (props.hit.senderId || props.hit.senderUsername ? 'dm' : 'group_reply');
    selectedAccountId.value = props.hit.accountId;
    messageHtml.value = '';
    attachments.value = [];
  }
);

function uploadThumb(att: MediaAttachment): string {
  return buildUploadedMediaUrl(att.filename, authStore.idToken);
}

function applyQuickReply(qr: QuickReplyDoc) {
  const plain = extractPlainText(qr.content || '');
  messageHtml.value = plain;
  attachments.value = (qr.attachments || []).slice(0, 10).map((a) => ({ ...a }));
}

function removeAttachment(idx: number) {
  attachments.value = attachments.value.filter((_, i) => i !== idx);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function handleSend() {
  const hit = props.hit;
  if (!hit) return;
  const text = messageHtml.value.trim();
  if (!text && attachments.value.length === 0) {
    toast.error('Hãy nhập nội dung tin nhắn hoặc chọn 1 mẫu trả lời nhanh.');
    return;
  }
  if (!selectedAccountId.value) {
    toast.error('Hãy chọn tài khoản để gửi.');
    return;
  }

  sending.value = true;
  try {
    const htmlPayload = escapeHtml(text);
    if (mode.value === 'dm') {
      const target = hit.senderUsername
        ? `@${hit.senderUsername.replace(/^@/, '')}`
        : hit.senderId || '';
      if (!target) {
        throw new Error('Không xác định được tài khoản Telegram của người nhắn này.');
      }

      const res = await dispatchWorkerCommand<{
        conversationId?: string;
        conversation?: ConversationDoc;
        sentMessages?: MessageDoc[];
      }>(
        'send_quick_dm',
        {
          target,
          sourceChatId: hit.chatId,
          sourceMsgId: hit.telegramMsgId,
          html: htmlPayload,
          attachments: attachments.value,
          previewText: text || `[${attachments.value.length} tệp]`,
        },
        selectedAccountId.value,
        30_000
      );

      if (!hit.read) {
        void monitorStore.markRead({ ids: [hit.id] });
      }
      if (res.conversation) {
        inboxStore.upsertLocalConversation(res.conversation);
      }
      toast.success(`Đã nhắn riêng tới ${hit.senderName} thành công!`);
      emit('sent');
      emit('close');

      if (openInboxAfterSend.value && res.conversationId) {
        inboxStore.selectConversation(res.conversationId);
        await router.push({ path: '/inbox', query: { conv: res.conversationId } });
      }
    } else {
      await dispatchWorkerCommand(
        'send_reply',
        {
          chatId: hit.chatId,
          html: htmlPayload,
          attachments: attachments.value,
          replyToMsgId: hit.telegramMsgId,
          replyPreview: hit.text.slice(0, 120),
        },
        selectedAccountId.value,
        30_000
      );

      if (!hit.read) {
        void monitorStore.markRead({ ids: [hit.id] });
      }
      toast.success(`Đã Reply vào tin nhắn của ${hit.senderName} trong "${hit.chatTitle}"!`);
      emit('sent');
      emit('close');

      if (openInboxAfterSend.value) {
        const convId = `${selectedAccountId.value}__${hit.chatId}`;
        inboxStore.openConversationAtMessage(convId, hit.telegramMsgId);
        await router.push({
          path: '/inbox',
          query: { conv: convId, msgId: String(hit.telegramMsgId) },
        });
      }
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && hit"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      @click.self="emit('close')"
    >
      <div
        class="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-slate-700/90 bg-slate-900 shadow-2xl sm:rounded-2xl"
      >
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div class="flex min-w-0 items-center gap-2.5">
            <TelegramAvatar
              v-if="hit.senderId"
              :account-id="hit.accountId"
              :entity-id="hit.senderId"
              :has-photo="hit.senderHasPhoto !== false"
              :name="hit.senderName"
              fallback-color="#334155"
              size="sm"
            />
            <div class="min-w-0">
              <h3 class="truncate text-sm font-bold text-white">
                Tiếp cận nhanh · {{ hit.senderName }}
              </h3>
              <p class="truncate text-[11px] text-slate-400">
                <span v-if="hit.senderUsername" class="text-sky-400">@{{ hit.senderUsername }} · </span>
                <span>{{ hit.chatTitle }}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-white"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Body -->
        <div class="flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
          <!-- Mode Switcher: DM vs Reply in Group -->
          <div class="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-1">
            <button
              type="button"
              :disabled="!hit.senderId && !hit.senderUsername"
              class="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition disabled:opacity-40"
              :class="
                mode === 'dm'
                  ? 'bg-emerald-500 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="mode = 'dm'"
            >
              <MessageCircle class="h-3.5 w-3.5" />
              <span>Nhắn riêng (DM)</span>
            </button>
            <button
              type="button"
              class="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition"
              :class="
                mode === 'group_reply'
                  ? 'bg-sky-500 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="mode = 'group_reply'"
            >
              <Reply class="h-3.5 w-3.5" />
              <span>Reply trong nhóm</span>
            </button>
          </div>

          <!-- Quoted Customer Message -->
          <div class="rounded-xl border-l-2 border-amber-400 bg-slate-950/80 px-3 py-2">
            <div class="mb-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
              <span class="font-semibold text-amber-300">Tin nhắn khách vừa hỏi:</span>
              <span
                v-for="kw in hit.matchedKeywords"
                :key="kw"
                class="rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-amber-200"
              >
                #{{ kw }}
              </span>
            </div>
            <p class="line-clamp-3 whitespace-pre-wrap text-xs text-slate-300">
              {{ hit.text }}
            </p>
          </div>

          <!-- Choose Account to Send From -->
          <div class="space-y-1.5">
            <label class="block text-[11px] font-semibold text-slate-300">
              {{ mode === 'dm' ? 'Chọn nick đi nhắn riêng cho khách' : 'Chọn nick Reply trong nhóm' }}
            </label>
            <AccountSelectDropdown
              v-model="selectedAccountId"
              placeholder="Chọn tài khoản Telegram..."
              show-online-badge
            />
            <p
              v-if="dmAccountMismatchWarning"
              class="flex items-start gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200"
            >
              <AlertCircle class="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Khách chưa đặt <b>@username</b> — nên dùng đúng nick <b>{{ hit.accountNick }}</b> (nick đã thấy tin trong nhóm) để Telegram cho phép gửi DM.
              </span>
            </p>
            <p
              v-else-if="mode === 'dm' && canDmAnyAccount"
              class="text-[10.5px] text-slate-400"
            >
              Khách có <b>@{{ hit.senderUsername }}</b> → bạn có thể chọn bất kỳ nick nào trong 11 nick để đi chốt đơn.
            </p>
          </div>

          <!-- Quick Replies Strip -->
          <div v-if="availableQuickReplies.length > 0" class="space-y-1.5">
            <div class="flex items-center gap-1 text-[11px] font-semibold text-sky-400">
              <Zap class="h-3.5 w-3.5" />
              <span>Chèn mẫu trả lời nhanh (gồm cả ảnh nếu có)</span>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="qr in availableQuickReplies"
                :key="qr.id"
                type="button"
                class="inline-flex items-center gap-1 rounded-xl border border-slate-700/90 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-sky-500/15 hover:text-sky-200"
                @click="applyQuickReply(qr)"
              >
                <span class="font-mono font-bold text-sky-400">/{{ qr.shortcut }}</span>
                <span>{{ qr.title }}</span>
                <span
                  v-if="qr.attachments && qr.attachments.length > 0"
                  class="inline-flex items-center gap-0.5 text-[10px] text-amber-300"
                >
                  <ImageIcon class="h-2.5 w-2.5" />
                  {{ qr.attachments.length }}
                </span>
              </button>
            </div>
          </div>

          <!-- Message Input -->
          <div class="space-y-1.5">
            <label class="block text-[11px] font-semibold text-slate-300">
              Nội dung tin nhắn
            </label>
            <textarea
              data-spin="one"
              v-model="messageHtml"
              rows="4"
              :placeholder="
                mode === 'dm'
                  ? `VD: Chào ${hit.senderName}, bên em có nhận đi chợ hộ & giao tận nơi ạ, em gửi anh/chị menu hôm nay nhé...`
                  : `VD: Dạ bên em có ạ, em nhắn riêng gửi menu cho anh/chị nha!`
              "
              class="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
              @keydown.ctrl.enter.prevent="handleSend"
            />
          </div>

          <!-- Attached Photos from Quick Reply -->
          <div v-if="attachments.length > 0" class="flex flex-wrap gap-2">
            <div
              v-for="(att, idx) in attachments"
              :key="att.id"
              class="relative h-14 w-14 overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
            >
              <img
                v-if="att.kind === 'photo'"
                :src="uploadThumb(att)"
                :alt="att.originalName"
                class="h-full w-full object-cover"
              />
              <div
                v-else
                class="flex h-full w-full items-center justify-center text-[10px] text-slate-400"
              >
                {{ att.kind }}
              </div>
              <button
                type="button"
                class="absolute top-0.5 right-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-black/75 text-white hover:bg-rose-500"
                @click="removeAttachment(idx)"
              >
                <X class="h-3 w-3" />
              </button>
            </div>
          </div>

          <!-- Open Chat Checkbox -->
          <label class="flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-300">
            <input
              v-model="openInboxAfterSend"
              type="checkbox"
              class="h-3.5 w-3.5 accent-sky-500"
            />
            <span>Gửi xong tự mở luôn khung chat này trong mục Tin nhắn</span>
          </label>
        </div>

        <!-- Footer -->
        <div
          class="flex shrink-0 items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/95 px-4 py-3"
          style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))"
        >
          <button
            type="button"
            class="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            @click="emit('close')"
          >
            Đóng
          </button>
          <button
            type="button"
            :disabled="sending || (!messageHtml.trim() && attachments.length === 0)"
            class="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold shadow transition disabled:opacity-45"
            :class="
              mode === 'dm'
                ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                : 'bg-sky-500 text-white hover:bg-sky-400'
            "
            @click="handleSend"
          >
            <Loader2 v-if="sending" class="h-3.5 w-3.5 animate-spin" />
            <Send v-else class="h-3.5 w-3.5" />
            <span>{{ mode === 'dm' ? 'Gửi DM ngay' : 'Gửi Reply ngay' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

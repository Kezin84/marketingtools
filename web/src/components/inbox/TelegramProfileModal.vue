<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  AtSign,
  BadgeCheck,
  Bot,
  Copy,
  ExternalLink,
  Hash,
  Loader2,
  MessageCircle,
  Phone,
  RefreshCw,
  Sparkles,
  Users,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { fetchTelegramEntityProfile } from '@/config/firebase';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc, MessageDoc, TelegramEntityProfile } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';
import { usePane } from '@/utils/splitPane';

const props = defineProps<{
  open: boolean;
  accountId: string;
  target: string; // @username or numeric peer ID
  allowTag?: boolean;
  /** Mã nhóm đang mở, xem đúng nhóm này thì có nút Thành viên */
  membersOf?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'members'): void;
  (e: 'navigate-target', nextTarget: string): void;
  (e: 'tag-user', user: { id: string; name: string; username: string | null; hasPhoto: boolean }): void;
}>();

const inboxStore = useInboxStore();
const pane = usePane();
const toast = useToastStore();

const loading = ref(false);
const openingChat = ref(false);
const errorMsg = ref('');
const profile = ref<TelegramEntityProfile | null>(null);

async function loadProfile(forceRefresh = false) {
  if (!props.open || !props.accountId || !props.target) return;
  loading.value = true;
  errorMsg.value = '';
  if (!forceRefresh) {
    profile.value = null;
  }
  try {
    profile.value = await fetchTelegramEntityProfile(props.accountId, props.target, forceRefresh);
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.open, props.accountId, props.target] as const,
  ([isOpen]) => {
    if (isOpen) {
      void loadProfile(false);
    } else {
      profile.value = null;
      errorMsg.value = '';
    }
  },
  { immediate: true }
);

function handleKeydown(ev: KeyboardEvent) {
  if (props.open && ev.key === 'Escape') {
    emit('close');
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown));

async function copyText(val: string, label: string) {
  try {
    await navigator.clipboard.writeText(val);
    toast.success(`Đã sao chép ${label}.`);
  } catch {
    toast.error('Không thể sao chép vào clipboard.');
  }
}

function handleBioClick(ev: MouseEvent) {
  // Link mở cuộc trò chuyện khác trong SUPER SONAI thì cất bảng này đi
  if ((ev.target as HTMLElement | null)?.closest('a[data-in-app]')) return emit('close');
  const mentionBtn = (ev.target as HTMLElement | null)?.closest('.tg-mention') as HTMLElement | null;
  if (!mentionBtn) return;
  ev.preventDefault();
  ev.stopPropagation();
  const uname = mentionBtn.dataset.tgUsername;
  const uid = mentionBtn.dataset.tgUserId;
  if (uname) emit('navigate-target', `@${uname}`);
  else if (uid) emit('navigate-target', uid);
}

async function handleOpenChat() {
  if (!profile.value || !props.accountId) return;
  openingChat.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      conversationId?: string;
      conversation?: ConversationDoc;
      messages?: MessageDoc[];
    }>('fetch_history', { chatId: profile.value.id, limit: 40 }, props.accountId, 30_000);

    const convId = res.conversationId || `${props.accountId}__${profile.value.id}`;
    if (res.conversation) {
      inboxStore.upsertLocalConversation(res.conversation);
    }
    if (pane) {
      pane.openTelegram(props.accountId, profile.value.id, res.conversation?.chatTitle || '');
      emit('close');
      return;
    }
    inboxStore.selectConversation(convId);
    if (res.messages && res.messages.length > 0) {
      inboxStore.mergeLocalMessages(convId, res.messages);
    }
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    openingChat.value = false;
  }
}

function handleTagUser() {
  if (!profile.value) return;
  emit('tag-user', {
    id: profile.value.id,
    name: profile.value.title,
    username: profile.value.username || null,
    hasPhoto: profile.value.hasPhoto !== false,
  });
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[55] flex items-end justify-center bg-black/70 p-3 backdrop-blur-xs sm:items-center sm:p-4"
      @click.self="emit('close')"
    >
      <div
        class="w-full max-w-md overflow-hidden rounded-3xl border border-white/10 bg-[#1d2935] shadow-2xl sm:rounded-2xl"
        style="padding-bottom: env(safe-area-inset-bottom)"
      >
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <h3 class="truncate text-sm font-bold text-white">
            {{
              profile
                ? profile.kind === 'user'
                  ? 'Thông tin người dùng'
                  : profile.kind === 'channel'
                    ? 'Thông tin kênh'
                    : 'Thông tin nhóm'
                : `Đang tìm ${target}...`
            }}
          </h3>
          <div class="flex items-center gap-1">
            <button
              v-if="profile"
              type="button"
              :disabled="loading"
              class="rounded-lg p-1.5 text-[#93a3b4] transition hover:bg-white/8 hover:text-(--chat-tick) disabled:opacity-45"
              title="Làm mới thông tin từ Telegram"
              @click="loadProfile(true)"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="loading ? 'animate-spin text-(--chat-tick)' : ''" />
            </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-[#93a3b4] transition hover:bg-white/8 hover:text-white"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Loading State -->
        <div v-if="loading && !profile" class="flex flex-col items-center justify-center gap-2.5 py-14 text-xs text-[#93a3b4]">
          <Loader2 class="h-6 w-6 animate-spin text-(--chat-tick)" />
          <span>Đang tải hồ sơ Telegram cho <b class="text-slate-200">{{ target }}</b>...</span>
        </div>

        <!-- Error State -->
        <div v-else-if="errorMsg && !profile" class="space-y-3 p-6 text-center">
          <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30">
            <AlertTriangle class="h-5 w-5" />
          </div>
          <p class="text-xs leading-relaxed text-slate-300">{{ errorMsg }}</p>
          <button
            type="button"
            class="rounded-xl border border-white/10 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/8"
            @click="emit('close')"
          >
            Đóng
          </button>
        </div>

        <!-- Loaded Profile -->
        <template v-else-if="profile">
          <!-- Identity Banner -->
          <div class="flex items-center gap-4 border-b border-white/10 bg-[#0e1621] px-5 py-4">
            <div class="relative shrink-0">
              <TelegramAvatar
                :account-id="accountId"
                :entity-id="profile.id"
                :has-photo="profile.hasPhoto !== false"
                :name="profile.title"
                size="lg"
                class="!h-16 !w-16 ring-2 ring-slate-700/80"
              />
              <span
                v-if="profile.isOnline"
                class="absolute right-0.5 bottom-0.5 h-3.5 w-3.5 rounded-full bg-emerald-400 ring-2 ring-[#1d2935]"
                title="Đang hoạt động"
              />
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <h4 class="truncate text-base font-bold text-white">{{ profile.title }}</h4>
                <BadgeCheck
                  v-if="profile.isVerified"
                  class="h-4 w-4 shrink-0 text-(--chat-tick)"
                  title="Tài khoản đã xác minh"
                />
                <Sparkles
                  v-if="profile.isPremium"
                  class="h-4 w-4 shrink-0 text-amber-400"
                  title="Telegram Premium"
                />
                <span
                  v-if="profile.isBot"
                  class="inline-flex items-center gap-0.5 rounded bg-white/8 px-1.5 py-0.5 text-[10px] font-semibold text-(--chat-tick)"
                >
                  <Bot class="h-2.5 w-2.5" /> BOT
                </span>
                <span
                  v-if="profile.isScam || profile.isFake"
                  class="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 ring-1 ring-rose-500/40"
                >
                  {{ profile.isScam ? 'SCAM' : 'FAKE' }}
                </span>
              </div>

              <p
                class="mt-0.5 text-xs font-medium"
                :class="profile.isOnline ? 'text-emerald-400' : 'text-[#93a3b4]'"
              >
                <template v-if="profile.kind === 'user'">
                  {{ profile.statusLabel || 'Người dùng Telegram' }}
                </template>
                <template v-else>
                  {{
                    profile.kind === 'channel'
                      ? 'Kênh Telegram'
                      : profile.isForum
                        ? 'Nhóm Forum'
                        : 'Nhóm Telegram'
                  }}
                  <span v-if="profile.participantsCount">
                    · {{ profile.participantsCount.toLocaleString('vi-VN') }} thành viên
                  </span>
                </template>
              </p>
            </div>
          </div>

          <!-- Metadata Rows -->
          <div class="space-y-2.5 p-5 text-xs">
            <div class="divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/10 bg-[#0e1621]">
              <!-- Username -->
              <div
                v-if="profile.username"
                class="flex items-center justify-between gap-2 px-3.5 py-2.5"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <AtSign class="h-4 w-4 shrink-0 text-(--chat-tick)" />
                  <div class="min-w-0">
                    <p class="truncate font-semibold text-(--chat-tick)">@{{ profile.username }}</p>
                    <p class="text-[10px] text-[#7f8fa0]">Username</p>
                  </div>
                </div>
                <button
                  type="button"
                  class="rounded-lg p-1.5 text-[#93a3b4] transition hover:bg-white/8 hover:text-white"
                  title="Sao chép @username"
                  @click="copyText(`@${profile.username}`, `@${profile.username}`)"
                >
                  <Copy class="h-3.5 w-3.5" />
                </button>
              </div>

              <!-- Phone (if public) -->
              <div
                v-if="profile.phone"
                class="flex items-center justify-between gap-2 px-3.5 py-2.5"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <Phone class="h-4 w-4 shrink-0 text-emerald-400" />
                  <div class="min-w-0">
                    <p class="truncate font-semibold text-slate-100">{{ profile.phone }}</p>
                    <p class="text-[10px] text-[#7f8fa0]">Số điện thoại</p>
                  </div>
                </div>
                <button
                  type="button"
                  class="rounded-lg p-1.5 text-[#93a3b4] transition hover:bg-white/8 hover:text-white"
                  title="Sao chép số điện thoại"
                  @click="copyText(profile.phone, 'số điện thoại')"
                >
                  <Copy class="h-3.5 w-3.5" />
                </button>
              </div>

              <!-- Telegram ID -->
              <div class="flex items-center justify-between gap-2 px-3.5 py-2.5">
                <div class="flex min-w-0 items-center gap-2.5">
                  <Hash class="h-4 w-4 shrink-0 text-[#93a3b4]" />
                  <div class="min-w-0">
                    <p class="truncate font-mono text-slate-200">{{ profile.id }}</p>
                    <p class="text-[10px] text-[#7f8fa0]">Telegram ID</p>
                  </div>
                </div>
                <button
                  type="button"
                  class="rounded-lg p-1.5 text-[#93a3b4] transition hover:bg-white/8 hover:text-white"
                  title="Sao chép ID"
                  @click="copyText(profile.id, 'Telegram ID')"
                >
                  <Copy class="h-3.5 w-3.5" />
                </button>
              </div>

              <!-- Common Groups -->
              <div
                v-if="profile.kind === 'user' && profile.commonChatsCount"
                class="flex items-center gap-2.5 px-3.5 py-2.5 text-slate-300"
              >
                <Users class="h-4 w-4 shrink-0 text-[#93a3b4]" />
                <span>{{ profile.commonChatsCount }} nhóm chung với tài khoản này</span>
              </div>
            </div>

            <!-- Bio / About -->
            <div
              v-if="profile.bio"
              class="rounded-2xl border border-white/10 bg-[#0e1621] px-3.5 py-2.5"
            >
              <p class="mb-1 text-[10px] font-semibold tracking-wide text-[#7f8fa0] uppercase">
                {{ profile.kind === 'user' ? 'Tiểu sử (Bio)' : 'Giới thiệu' }}
              </p>
              <div
                class="tg-html max-h-28 overflow-y-auto text-xs leading-relaxed text-slate-200"
                :data-link-nick="accountId"
                @click="handleBioClick"
                v-html="renderTelegramHtmlSafe(profile.bio)"
              />
            </div>

            <!-- Action Buttons -->
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                :disabled="openingChat"
                class="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-(--chat-main) px-4 py-2.5 font-bold text-white shadow-lg shadow-black/20 transition hover:brightness-110 disabled:opacity-50"
                @click="handleOpenChat"
              >
                <Loader2 v-if="openingChat" class="h-4 w-4 animate-spin" />
                <MessageCircle v-else class="h-4 w-4" />
                <span>{{ profile.kind === 'user' ? 'Nhắn tin ngay' : 'Mở hội thoại' }}</span>
              </button>

              <button
                v-if="allowTag && profile.kind === 'user'"
                type="button"
                class="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/8 px-3.5 py-2.5 font-semibold text-slate-200 transition hover:bg-white/13 hover:text-(--chat-tick)"
                @click="handleTagUser"
              >
                <AtSign class="h-4 w-4" />
                <span>Tag @</span>
              </button>

              <button
                v-if="membersOf && membersOf === profile.id"
                type="button"
                class="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-white/8 px-3.5 py-2.5 font-semibold text-slate-200 transition hover:bg-white/13 hover:text-(--chat-tick)"
                @click="emit('members')"
              >
                <Users class="h-4 w-4" />
                <span>Thành viên</span>
              </button>

              <a
                v-if="profile.username"
                :href="`https://t.me/${profile.username}`"
                target="_blank"
                rel="noopener noreferrer"
                class="flex items-center gap-1 rounded-xl border border-white/10 bg-white/8 px-3 py-2.5 font-semibold text-slate-300 transition hover:bg-white/13 hover:text-white"
                title="Mở bằng ứng dụng Telegram"
              >
                <ExternalLink class="h-4 w-4" />
              </a>
            </div>
          </div>
        </template>
      </div>
    </div>
  </Teleport>
</template>

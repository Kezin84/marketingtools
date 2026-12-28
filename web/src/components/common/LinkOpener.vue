<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Clock3, ExternalLink, Loader2, Search, TriangleAlert, Users, X } from 'lucide-vue-next';
import KhoNickAvatar from '@/components/kho/KhoNickAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useSplitStore } from '@/stores/split';
import type { ConversationDoc, MessageDoc } from '@/types';
import { readChatLink, type ChatLink } from '@/utils/chatLink';
import { useChatPlatform } from '@/utils/chatPlatform';
import { dispatchWorkerCommand } from '@/utils/commands';
import { CRM_PLATFORM_NAMES, crmConvId } from '@/utils/crmTarget';
import { callWorker, WorkerOutdatedError } from '@/utils/facebookApi';
import { useKhoNicks, type KhoNick } from '@/utils/kho';
import { foldText } from '@/utils/listChips';
import { paneJumps, telegramDrafts, useOpenChat } from '@/utils/openChat';

/**
 * Bấm link của các nền tảng ở bất cứ đâu trong app thì mở ngay trong SUPER SONAI thay vì ra web của nền tảng.
 * Chỉ bắt các link có gắn data-in-app, giữ Ctrl hoặc bấm chuột giữa thì vẫn mở ra ngoài.
 */
const PackModal = defineAsyncComponent(() => import('@/components/telegram/PackModal.vue'));

interface Opened {
  chat?: string;
  name?: string;
  waiting?: boolean;
  invite?: { name: string; about: string; members: number; approval: boolean };
  conversationId?: string;
  conversation?: ConversationDoc;
  messages?: MessageDoc[];
}

const LAST_KEY = 'telehub_link_nick';
const HISTORY = 40;
const WAIT_MS = 90_000;

const route = useRoute();
const accounts = useAccountsStore();
const inbox = useInboxStore();
const split = useSplitStore();
const nicks = useKhoNicks();
const openChat = useOpenChat();

const link = ref<ChatLink | null>(null);
const step = ref<'pick' | 'busy' | 'invite' | 'waiting' | 'error'>('busy');
const nick = ref<KhoNick | null>(null);
const invite = ref<Opened['invite'] | null>(null);
const error = ref('');
const search = ref('');
const pack = ref<{ account: string; set: string } | null>(null);
/** Đóng hộp hoặc bấm link khác thì kết quả cũ bỏ đi */
let turn = 0;

const platformName = computed(() => (link.value ? CRM_PLATFORM_NAMES[link.value.platform] : ''));

const isLive = (n: KhoNick): boolean =>
  n.platform === 'telegram'
    ? accounts.getAccountById(n.id)?.status === 'online'
    : n.platform !== 'page' &&
      useChatPlatform(n.platform).store.states[n.id]?.phase === 'connected';
const lastNicks = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
};
/** Nick đang chạy của nền tảng, nick dùng lần trước đứng đầu */
const choices = computed<KhoNick[]>(() => {
  const at = link.value;
  if (!at) return [];
  const last = lastNicks()[at.platform];
  return nicks.value
    .filter((n) => n.platform === at.platform && isLive(n))
    .sort((a, b) => Number(b.key === last) - Number(a.key === last));
});
const shown = computed(() => {
  const needle = foldText(search.value.trim());
  return choices.value.filter((n) => foldText(n.name).includes(needle));
});

function close(): void {
  turn++;
  link.value = null;
}
function fail(message: string): void {
  error.value = message;
  step.value = 'error';
}

function begin(found: ChatLink, from: string): void {
  turn++;
  link.value = found;
  nick.value = null;
  search.value = '';
  const list = choices.value;
  if (!list.length) {
    return fail(`Chưa có nick ${platformName.value} nào đang chạy để mở link này.`);
  }
  // Nhóm kín thì dùng nick đang ở trong nhóm đó
  const inside =
    found.kind === 'inside'
      ? list.filter((n) => inbox.conversations.some((c) => c.id === `${n.id}__${found.to}`))
      : [];
  const own =
    [...inside, ...list].find((n) => n.key === from && (!inside.length || inside.includes(n))) ||
    inside[0] ||
    (list.length === 1 ? list[0] : null);
  if (own) void run(own);
  else step.value = 'pick';
}

function choose(n: KhoNick): void {
  localStorage.setItem(LAST_KEY, JSON.stringify({ ...lastNicks(), [n.platform]: n.key }));
  void run(n);
}

async function ask(at: ChatLink, account: string, join: boolean): Promise<Opened> {
  if (at.platform === 'telegram') {
    if (at.kind === 'inside') {
      return dispatchWorkerCommand<Opened>(
        'fetch_history',
        { chatId: at.to, limit: HISTORY, aroundMsgId: at.message || null },
        account,
        WAIT_MS
      ).catch((err: Error) => {
        throw /input entity|CHANNEL_(PRIVATE|INVALID)|PEER_ID_INVALID/i.test(err.message)
          ? new Error('Nick này không ở trong nhóm đó.')
          : err;
      });
    }
    if (at.kind === 'person' && !at.to.startsWith('+')) {
      return dispatchWorkerCommand<Opened>(
        'open_chat_by_target',
        { target: at.to, limit: HISTORY },
        account,
        WAIT_MS
      );
    }
  }
  return callWorker<Opened>(
    'open-link',
    { platform: at.platform, account, kind: at.kind, to: at.to, join },
    WAIT_MS
  );
}

async function run(n: KhoNick, join = false): Promise<void> {
  const at = link.value;
  if (!at) return;
  nick.value = n;
  if (at.kind === 'pack') {
    pack.value = { account: n.id, set: at.to };
    return close();
  }
  const mine = ++turn;
  step.value = 'busy';
  try {
    const res = await ask(at, n.id, join);
    if (mine !== turn) return;
    if (res.waiting) {
      step.value = 'waiting';
    } else if (res.invite) {
      invite.value = res.invite;
      step.value = 'invite';
    } else {
      await show(at, n, res);
      if (mine === turn) close();
    }
  } catch (err) {
    if (mine !== turn) return;
    fail(
      err instanceof WorkerOutdatedError
        ? 'Cần cài gói mới trên điện thoại thì mới mở được link này trong SUPER SONAI.'
        : (err as Error).message
    );
  }
}

/** Mở cuộc trò chuyện vừa tìm được. Ở trang chia màn hình thì mở vào ô trống, hết ô thì vào ô đang chọn. */
async function show(at: ChatLink, n: KhoNick, res: Opened): Promise<void> {
  const chat = res.conversation?.chatId || res.chat;
  if (!chat) throw new Error('Không mở được cuộc trò chuyện này');
  const name = res.conversation?.chatTitle || res.name || at.label;
  const place = { platform: n.platform, account: n.id, chat };
  const conv = crmConvId(n.platform, n.id, chat);
  if (n.platform === 'telegram') {
    if (res.conversation) inbox.upsertLocalConversation(res.conversation);
    if (at.text) telegramDrafts.set(conv, at.text);
  } else if (n.platform !== 'page') {
    await useChatPlatform(n.platform).store.openNew(n.id, {
      chat,
      name,
      dm: at.kind === 'person',
      text: at.text,
    });
  }
  if (route.path === '/split') {
    if (at.message) paneJumps.set(conv, at.message);
    const panes = split.shown;
    const open = panes.some((p) => p && crmConvId(p.platform, p.account, p.chat) === conv);
    const free = panes.findIndex((p) => !p);
    split.open({ ...place, name, nick: n.name }, open || free < 0 ? undefined : free);
    return;
  }
  if (n.platform === 'telegram' && at.message) inbox.openConversationAtMessage(conv, at.message);
  openChat(place);
  if (n.platform === 'telegram' && res.messages?.length) {
    inbox.mergeLocalMessages(conv, res.messages);
  }
}

function outside(): void {
  if (link.value) window.open(link.value.url, '_blank', 'noopener');
  close();
}

function onClick(e: MouseEvent): void {
  if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('a[data-in-app]');
  const found = a && readChatLink(a.href);
  if (!a || !found) return;
  e.preventDefault();
  begin(found, a.closest<HTMLElement>('[data-link-nick]')?.dataset.linkNick || '');
}
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !link.value) return;
  e.stopPropagation();
  close();
}
// Bắt sớm vì vài khung chat chặn cú bấm lại
onMounted(() => {
  document.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey, true);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', onClick, true);
  window.removeEventListener('keydown', onKey, true);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="link-fade">
      <div
        v-if="link"
        :data-chat="link.platform"
        class="link-opener fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-3 sm:items-center sm:p-4"
        @click.self="close"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mở link"
          class="flex max-h-[min(560px,85dvh)] w-full max-w-sm flex-col rounded-2xl bg-[#1f2c3a] p-4 text-slate-100 shadow-2xl ring-1 ring-black/40"
          style="margin-bottom: env(safe-area-inset-bottom)"
        >
          <header class="flex shrink-0 items-start gap-2">
            <div class="min-w-0 flex-1">
              <h3 class="truncate text-[15px] font-bold text-white">
                {{
                  step === 'pick'
                    ? 'Mở bằng nick nào?'
                    : step === 'invite'
                      ? invite?.name
                      : step === 'waiting'
                        ? 'Đã gửi yêu cầu vào nhóm'
                        : step === 'error'
                          ? 'Chưa mở được link này'
                          : 'Đang mở'
                }}
              </h3>
              <p class="truncate text-[13px] text-[#93a3b4]">
                {{ platformName }}: {{ link.label }}
              </p>
            </div>
            <button type="button" class="icon-btn -mt-1 -mr-1" aria-label="Đóng" @click="close">
              <X class="h-4.5 w-4.5" />
            </button>
          </header>

          <template v-if="step === 'pick'">
            <label
              v-if="choices.length > 6"
              class="mt-3 flex h-10 shrink-0 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
            >
              <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
              <input
                v-model="search"
                type="search"
                placeholder="Tìm nick"
                aria-label="Tìm nick"
                class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
              />
            </label>
            <div class="-mx-2 mt-2 min-h-0 flex-1 overflow-y-auto">
              <button
                v-for="n in shown"
                :key="n.key"
                type="button"
                class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-white/6"
                @click="choose(n)"
              >
                <KhoNickAvatar :nick="n" big />
                <span class="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-white">
                  {{ n.name }}
                </span>
              </button>
              <p v-if="!shown.length" class="px-3 py-6 text-center text-[13px] text-[#93a3b4]">
                Không có nick nào khớp.
              </p>
            </div>
          </template>

          <p
            v-else-if="step === 'busy'"
            role="status"
            class="flex items-center gap-2.5 py-5 text-[13.5px] text-slate-300"
          >
            <Loader2 class="h-4.5 w-4.5 shrink-0 animate-spin text-(--chat-tick)" />
            <span class="min-w-0 truncate">Đang mở bằng {{ nick?.name }}</span>
          </p>

          <template v-else-if="step === 'invite' && invite && nick">
            <p v-if="invite.members" class="mt-3 flex items-center gap-2 text-[13.5px]">
              <Users class="h-4 w-4 shrink-0 text-[#93a3b4]" />
              {{ invite.members.toLocaleString('vi-VN') }} thành viên
            </p>
            <p
              v-if="invite.about"
              class="mt-2 max-h-32 overflow-y-auto text-[13px] leading-relaxed break-words whitespace-pre-line text-slate-300"
            >
              {{ invite.about }}
            </p>
            <p class="mt-3 text-[13px] leading-relaxed text-[#93a3b4]">
              <b class="text-white">{{ nick.name }}</b> chưa ở trong nhóm này.
              <template v-if="invite.approval">Trưởng nhóm phải duyệt thì mới vào được.</template>
            </p>
            <div class="mt-4 grid grid-cols-2 gap-2">
              <button v-if="choices.length > 1" type="button" class="pbtn" @click="step = 'pick'">
                Chọn nick khác
              </button>
              <button v-else type="button" class="pbtn" @click="close">Để sau</button>
              <button type="button" class="pbtn is-main" @click="run(nick, true)">
                {{ invite.approval ? 'Xin vào nhóm' : 'Vào nhóm' }}
              </button>
            </div>
          </template>

          <template v-else-if="step === 'waiting'">
            <p class="mt-3 flex gap-2.5 text-[13.5px] leading-relaxed text-slate-300">
              <Clock3 class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              Trưởng nhóm duyệt xong thì nhóm sẽ hiện trong danh sách tin nhắn của {{ nick?.name }}.
            </p>
            <button type="button" class="pbtn is-main mt-4" @click="close">Đã hiểu</button>
          </template>

          <template v-else-if="step === 'error'">
            <p class="mt-3 flex gap-2.5 text-[13.5px] leading-relaxed text-slate-300">
              <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <span class="min-w-0 break-words">{{ error }}</span>
            </p>
            <div class="mt-4 flex flex-wrap gap-2">
              <button
                v-if="choices.length > 1"
                type="button"
                class="pbtn is-main flex-1"
                @click="step = 'pick'"
              >
                Chọn nick khác
              </button>
              <button type="button" class="pbtn flex-1" @click="outside">
                <ExternalLink class="h-4 w-4" /> Mở bên ngoài
              </button>
            </div>
          </template>
        </div>
      </div>
    </Transition>
    <PackModal
      v-if="pack"
      :account="pack.account"
      :set="pack.set"
      @close="pack = null"
      @pick="pack = null"
    />
  </Teleport>
</template>

<style scoped>
.link-fade-enter-active,
.link-fade-leave-active {
  transition: opacity 0.15s ease;
}
.link-fade-enter-from,
.link-fade-leave-to {
  opacity: 0;
}
</style>

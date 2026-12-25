<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  AlertTriangle,
  CheckCheck,
  Loader2,
  Lock,
  MessageCircle,
  PanelLeftOpen,
  RotateCcw,
  Search,
  SquarePen,
  UserPlus,
} from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ChatPane from '@/components/facebook/MessengerChat.vue';
import ChatRow from '@/components/facebook/MessengerChatRow.vue';
import NickRail from '@/components/layout/NickRail.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import ZaloChatMenu from '@/components/zalo/ZaloChatMenu.vue';
import ZaloContactPicker from '@/components/zalo/ZaloContactPicker.vue';
import ZaloHiddenGate from '@/components/zalo/ZaloHiddenGate.vue';
import { useConfirmStore } from '@/stores/confirm';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { messengerPreview } from '@/utils/messengerApi';
import type { PersonalChatRow } from '@/utils/personalChat';

const zalo = useZaloStore();
const chat = useZaloChatStore();
const layoutStore = useLayoutStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

const TABS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'unread', label: 'Chưa đọc' },
  { id: 'dm', label: 'Riêng' },
  { id: 'group', label: 'Nhóm' },
  { id: 'hidden', label: 'Ẩn' },
] as const;
const tab = ref<(typeof TABS)[number]['id']>('all');
const search = ref('');
const picking = ref(false);
const markingAll = ref(false);
const menu = ref<InstanceType<typeof ZaloChatMenu> | null>(null);

const nicks = computed(() =>
  chat.enabledIds.map((id) => ({
    id,
    name: chat.nickName(id),
    avatarUrl: zalo.accounts.find((a) => a.id === id)?.avatarUrl || '',
    unread: chat.unreadByAccount[id] || 0,
    phase: chat.states[id].phase,
  }))
);
const readyNicks = computed(() => nicks.value.filter((n) => n.phase === 'connected'));
/** Nick chọn sẵn khi mở hộp thoại nhắn tin */
const startNick = computed(
  () =>
    (readyNicks.value.find((n) => n.id === chat.selectedAccount) || readyNicks.value[0])?.id || ''
);
const connecting = computed(() =>
  nicks.value.some((n) => n.phase === 'starting' || n.phase === 'connecting')
);

const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

const ofNick = computed(() =>
  chat.rows.filter((r) => chat.selectedAccount === 'all' || r.account === chat.selectedAccount)
);
/** Tab Ẩn chỉ hiện của nick đã nhập đúng mã PIN, các tab khác không bao giờ hiện trò chuyện ẩn */
const inNick = computed(() =>
  tab.value === 'hidden'
    ? ofNick.value.filter((r) => r.hidden && chat.isUnlocked(r.account))
    : ofNick.value.filter((r) => !r.hidden)
);
const hiddenNicks = computed(() =>
  nicks.value.filter(
    (n) =>
      (chat.selectedAccount === 'all' || n.id === chat.selectedAccount) &&
      (chat.hasHidden(n.id) || chat.isUnlocked(n.id))
  )
);
const allLocked = computed(() => !hiddenNicks.value.some((n) => chat.isUnlocked(n.id)));

// Như app Zalo: rời khỏi mục ẩn, hoặc bỏ đó không dùng, là khóa lại
watch(tab, (now, before) => {
  if (before === 'hidden' && now !== 'hidden') chat.lock();
});
const IDLE_LOCK_MS = 10 * 60_000;
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
let lastUsed = Date.now();
let idleTimer = 0;
const touch = (): void => {
  lastUsed = Date.now();
};
function lockIfIdle(): void {
  if (Date.now() - lastUsed > IDLE_LOCK_MS) chat.lock();
}
const unread = computed(() => inNick.value.filter((r) => r.unread > 0));
/** Số trên tab Chưa đọc, không tính trò chuyện ẩn */
const unreadTab = computed(() => ofNick.value.filter((r) => !r.hidden && r.unread > 0).length);
const visible = computed(() => {
  const q = normalize(search.value.trim());
  return inNick.value.filter((r) => {
    if (tab.value === 'unread' && r.unread === 0) return false;
    if (tab.value === 'dm' && !r.dm) return false;
    if (tab.value === 'group' && r.dm) return false;
    return !q || normalize(`${r.name} ${messengerPreview(r.last)}`).includes(q);
  });
});

function openMenu(row: PersonalChatRow, x: number, y: number): void {
  menu.value?.open(row, x, y);
}

async function markAllRead(): Promise<void> {
  const rows = unread.value;
  const ok = await confirm.ask({
    title: `Đánh dấu đã xem ${rows.length} cuộc trò chuyện?`,
    message: 'Chỉ xóa số đỏ trên SUPER SONAI, người nhắn không thấy "đã xem".',
    confirmText: 'Đã xem hết',
  });
  if (!ok || markingAll.value) return;
  markingAll.value = true;
  let failed = 0;
  for (const r of rows) if (!(await chat.clearUnread(r, true))) failed++;
  markingAll.value = false;
  if (failed) toast.error(`Còn ${failed}/${rows.length} cuộc trò chuyện chưa đánh dấu được`);
  else toast.success(`Đã đánh dấu đã xem ${rows.length} cuộc trò chuyện`);
}

async function reconnect(id: string): Promise<void> {
  try {
    await chat.reconnect(id);
    toast.success(`Đã nối lại ${chat.nickName(id)}`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// Bấm vào thông báo: mở đúng cuộc trò chuyện, chờ danh sách tải xong nếu vừa mở web
watch(
  () => [route.query.acc, route.query.chat, chat.rows] as const,
  ([acc, id]) => {
    if (typeof acc !== 'string' || typeof id !== 'string') return;
    if (!chat.rows.some((r) => r.account === acc && r.id === id)) return;
    chat.select({ account: acc, chat: id });
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => {
  chat.setViewing(true);
  for (const e of ACTIVITY) window.addEventListener(e, touch, { passive: true, capture: true });
  // Máy vừa ngủ dậy thì khóa ngay khi mở lại trang, không chờ tới nhịp sau
  document.addEventListener('visibilitychange', lockIfIdle);
  idleTimer = window.setInterval(lockIfIdle, 15_000);
});
onBeforeUnmount(() => {
  chat.lock();
  chat.setViewing(false);
  for (const e of ACTIVITY) window.removeEventListener(e, touch, { capture: true });
  document.removeEventListener('visibilitychange', lockIfIdle);
  window.clearInterval(idleTimer);
});

const primaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500';
</script>

<template>
  <div
    v-if="chat.loadState !== 'ready' || nicks.length === 0"
    class="flex h-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center"
  >
    <template v-if="chat.loadState === 'idle'">
      <Loader2 class="h-6 w-6 animate-spin text-sky-400" />
      <p class="text-sm text-slate-400">Đang hỏi worker...</p>
    </template>
    <template v-else-if="chat.loadState === 'ready'">
      <MessageCircle class="h-10 w-10 text-slate-600" />
      <h1 class="text-base font-bold text-white">Chưa có nick Zalo nào</h1>
      <p class="text-sm text-slate-400">Đăng nhập nick rồi tin nhắn sẽ hiện ở đây.</p>
      <RouterLink to="/zalo" :class="primaryBtn">Thêm nick Zalo</RouterLink>
    </template>
    <template v-else>
      <h1 class="text-base font-bold text-white">
        {{
          chat.loadState === 'outdated'
            ? 'Worker trên điện thoại chưa có tin nhắn Zalo'
            : 'Chưa kết nối được worker'
        }}
      </h1>
      <p class="max-w-md text-sm text-slate-400">
        {{ chat.loadState === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : chat.loadError }}
      </p>
      <button type="button" :class="primaryBtn" @click="chat.nudge()">Thử lại</button>
    </template>
  </div>

  <div v-else class="flex h-full w-full overflow-hidden">
    <NickRail
      v-if="nicks.length > 1"
      v-model="chat.selectedAccount"
      service="Zalo"
      :nicks="nicks"
      add-to="/zalo"
    />
    <div
      :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
      class="min-h-0 w-full shrink-0 lg:flex"
      :class="chat.active ? 'hidden' : 'flex'"
    >
      <section class="flex h-full min-h-0 w-full min-w-0 flex-col bg-slate-900/60">
        <header class="shrink-0 space-y-2.5 border-b border-slate-800/80 p-3">
          <div class="flex items-center gap-2">
            <button
              v-if="layoutStore.accountRailHidden && nicks.length > 1"
              type="button"
              class="hidden h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/15 hover:text-sky-300 lg:inline-flex"
              title="Mở lại cột nick"
              aria-label="Mở lại cột nick"
              @click="layoutStore.accountRailHidden = false"
            >
              <PanelLeftOpen class="h-3.5 w-3.5" />
            </button>
            <h1 class="min-w-0 flex-1 truncate text-sm font-bold text-white">Tin nhắn Zalo</h1>
            <button
              type="button"
              :disabled="markingAll || unread.length === 0"
              class="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 px-2 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300 disabled:pointer-events-none disabled:opacity-40"
              @click="markAllRead"
            >
              <Loader2 v-if="markingAll" class="h-3.5 w-3.5 animate-spin" />
              <CheckCheck v-else class="h-3.5 w-3.5" />
              Đã xem hết
            </button>
            <RouterLink
              to="/zalo/friends"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-sky-300"
              title="Kết bạn bằng số điện thoại"
              aria-label="Kết bạn bằng số điện thoại"
            >
              <UserPlus class="h-4 w-4" />
            </RouterLink>
            <button
              type="button"
              :disabled="readyNicks.length === 0"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white transition hover:bg-blue-500 disabled:opacity-40"
              title="Nhắn bạn bè hoặc nhóm khác"
              aria-label="Nhắn bạn bè hoặc nhóm khác"
              @click="picking = true"
            >
              <SquarePen class="h-4 w-4" />
            </button>
          </div>

          <div
            v-if="nicks.length > 1"
            role="group"
            aria-label="Chọn nick"
            class="flex gap-1.5 overflow-x-auto pb-1 lg:max-h-[72px] lg:flex-wrap"
            :class="layoutStore.accountRailHidden ? '' : 'lg:hidden'"
          >
            <button
              type="button"
              :aria-pressed="chat.selectedAccount === 'all'"
              class="shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition"
              :class="
                chat.selectedAccount === 'all'
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              "
              @click="chat.selectedAccount = 'all'"
            >
              Mọi nick
            </button>
            <button
              v-for="n in nicks"
              :key="n.id"
              type="button"
              :aria-pressed="chat.selectedAccount === n.id"
              :title="n.name"
              class="flex max-w-44 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1 text-xs font-semibold transition"
              :class="
                chat.selectedAccount === n.id
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              "
              @click="chat.selectedAccount = n.id"
            >
              <AccountPicture :src="n.avatarUrl" :name="n.name" size="badge" />
              <span class="truncate">{{ n.name }}</span>
              <span
                v-if="n.unread"
                class="rounded-full bg-red-500 px-1.5 text-[10px] leading-4 font-bold text-white"
                >{{ n.unread > 99 ? '99+' : n.unread }}</span
              >
            </button>
          </div>

          <label
            class="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 focus-within:border-blue-500"
          >
            <Search class="h-4 w-4 shrink-0 text-slate-500" />
            <input
              v-model="search"
              type="search"
              placeholder="Tìm tên, nội dung..."
              class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-[13px]"
            />
          </label>

          <div class="flex gap-1 rounded-xl bg-slate-950/80 p-1 text-[11px] font-semibold">
            <button
              v-for="t in TABS"
              :key="t.id"
              type="button"
              :aria-pressed="tab === t.id"
              class="flex min-w-0 flex-auto items-center justify-center gap-1 rounded-lg px-1 py-1.5 whitespace-nowrap transition"
              :class="
                tab === t.id
                  ? 'bg-slate-800 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              "
              @click="tab = t.id"
            >
              <Lock v-if="t.id === 'hidden'" class="h-3 w-3 shrink-0" />
              {{ t.label }}
              <span
                v-if="t.id === 'unread' && unreadTab"
                class="rounded-full bg-red-500 px-1.5 text-[10px] text-white"
                >{{ unreadTab > 99 ? '99+' : unreadTab }}</span
              >
            </button>
          </div>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto">
          <div
            v-for="t in chat.troubles"
            :key="t.id"
            class="m-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100"
          >
            <p class="flex items-start gap-2">
              <AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span class="min-w-0 break-words"
                ><b>{{ t.name }}:</b> {{ t.error || 'Đang mất kết nối' }}</span
              >
            </p>
            <RouterLink
              v-if="t.expired"
              to="/zalo"
              class="mt-2 ml-5.5 inline-block rounded-lg bg-amber-500/20 px-3 py-1.5 font-semibold hover:bg-amber-500/30"
            >
              Đăng nhập lại
            </RouterLink>
            <button
              v-else
              type="button"
              :disabled="chat.reconnecting !== ''"
              class="mt-2 ml-5.5 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 font-semibold hover:bg-amber-500/30 disabled:opacity-60"
              @click="reconnect(t.id)"
            >
              <Loader2 v-if="chat.reconnecting === t.id" class="h-3.5 w-3.5 animate-spin" />
              <RotateCcw v-else class="h-3.5 w-3.5" />
              Nối lại
            </button>
          </div>
          <p
            v-if="connecting"
            class="flex items-center justify-center gap-2 py-2 text-[11px] text-slate-400"
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin text-sky-400" /> Đang kết nối với Zalo...
          </p>

          <ZaloHiddenGate v-if="tab === 'hidden' && hiddenNicks.length" :nicks="hiddenNicks" />

          <ChatRow
            v-for="r in visible"
            :key="`${r.account}|${r.id}`"
            :row="r"
            platform="zalo"
            :hide-nick="nicks.length === 1 || chat.selectedAccount !== 'all'"
            :online="chat.isOnline(r.account, r.id)"
            :typing="chat.isTyping(r.account, r.id)"
            @menu="openMenu"
          />
          <p
            v-if="tab === 'hidden' && hiddenNicks.length === 0"
            class="px-6 py-10 text-center text-xs text-slate-400"
          >
            Chưa ẩn cuộc trò chuyện nào. Bấm chuột phải hoặc nhấn giữ một cuộc trò chuyện rồi chọn
            Ẩn trò chuyện.
          </p>
          <p
            v-else-if="visible.length === 0 && !connecting && !(tab === 'hidden' && allLocked)"
            class="px-6 py-10 text-center text-xs text-slate-400"
          >
            {{
              inNick.length
                ? 'Không có cuộc trò chuyện nào khớp.'
                : tab === 'hidden'
                  ? 'Các cuộc trò chuyện ẩn chưa có tin nào trên SUPER SONAI. Tin mới sẽ hiện ở đây.'
                  : 'Chưa có tin nhắn. Tin mới sẽ hiện ở đây, hoặc bấm nút bút chì để nhắn trước.'
            }}
          </p>
        </div>
      </section>
    </div>
    <PaneResizer
      v-model="layoutStore.inboxListWidth"
      :min="240"
      :max="560"
      :default-width="LAYOUT_DEFAULTS.inboxListWidth"
      tooltip="Kéo đổi rộng danh sách hội thoại · Nhấn đúp để mặc định"
    />
    <div class="chat-pane min-h-0 min-w-0 flex-1 lg:flex" :class="chat.active ? 'flex' : 'hidden'">
      <ChatPane
        platform="zalo"
        :activity="chat.activity.text"
        :online="chat.activity.on"
        @menu="openMenu"
      />
    </div>
  </div>

  <ZaloChatMenu ref="menu" />
  <ZaloContactPicker
    v-if="picking"
    :nicks="readyNicks"
    :account="startNick"
    @close="picking = false"
  />
</template>

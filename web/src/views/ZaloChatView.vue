<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  AlertTriangle,
  CheckCheck,
  Loader2,
  Lock,
  MessageCircle,
  RotateCcw,
  SquarePen,
  UserPlus,
  UserRound,
} from 'lucide-vue-next';
import ChatPane from '@/components/facebook/MessengerChat.vue';
import ChatRow from '@/components/facebook/MessengerChatRow.vue';
import ListChips from '@/components/inbox/ListChips.vue';
import ListHead from '@/components/inbox/ListHead.vue';
import TagStrip from '@/components/inbox/TagStrip.vue';
import NickRail from '@/components/layout/NickRail.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import ZaloChatMenu from '@/components/zalo/ZaloChatMenu.vue';
import ZaloContactPicker from '@/components/zalo/ZaloContactPicker.vue';
import ZaloHiddenGate from '@/components/zalo/ZaloHiddenGate.vue';
import { useConfirmStore } from '@/stores/confirm';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useChatNicks } from '@/utils/chatNicks';
import { useChatStage } from '@/utils/chatStage';
import { useCrmFilter } from '@/utils/crmFilter';
import { crmConvId } from '@/utils/crmTarget';
import { foldText, type ListChip } from '@/utils/listChips';
import { messengerPreview, PHASE_LABEL } from '@/utils/messengerApi';
import type { MoreItem } from '@/utils/moreMenu';
import { phaseNickState } from '@/utils/nickState';
import type { PersonalChatRow } from '@/utils/personalChat';
import { useRevealChat } from '@/utils/revealChat';

const chat = useZaloChatStore();
const layoutStore = useLayoutStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

const { listEl, paneEl, listClass, paneClass } = useChatStage({
  chat: () => chat.activeKey,
  close: () => chat.select(null),
});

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

const nicks = useChatNicks('zalo');
const readyNicks = computed(() => nicks.value.filter((n) => n.phase === 'connected'));
/** Nick chọn sẵn khi mở hộp thoại nhắn tin */
const startNick = computed(
  () =>
    (readyNicks.value.find((n) => n.id === chat.selectedAccount) || readyNicks.value[0])?.id || ''
);
const connecting = computed(() =>
  nicks.value.some((n) => n.phase === 'starting' || n.phase === 'connecting')
);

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
const convId = (r: PersonalChatRow): string => crmConvId('zalo', r.account, r.id);
const crmFilter = useCrmFilter(() => inNick.value.map(convId));
const crmTag = crmFilter.tag;
const visible = computed(() => {
  const q = foldText(search.value.trim());
  return inNick.value.filter((r) => {
    if (tab.value === 'unread' && r.unread === 0) return false;
    if (tab.value === 'dm' && !r.dm) return false;
    if (tab.value === 'group' && r.dm) return false;
    if (!crmFilter.matches(convId(r))) return false;
    return (
      !q ||
      foldText(`${r.name} ${messengerPreview(r.last)} ${crmFilter.text(convId(r))}`).includes(q)
    );
  });
});

function openMenu(row: PersonalChatRow, x: number, y: number): void {
  menu.value?.open(row, x, y);
}

const listBox = ref<HTMLElement | null>(null);
useRevealChat(listBox, {
  platforms: ['zalo'],
  show: () => {
    tab.value = 'all';
    search.value = '';
    crmFilter.clear();
  },
  ready: (t) => chat.activeKey === `${t.account}|${t.chat}`,
});

const picked = computed(() => nicks.value.find((n) => n.id === chat.selectedAccount));
const headSub = computed(() => {
  if (picked.value && phaseNickState(picked.value.phase).off)
    return PHASE_LABEL[picked.value.phase];
  const n = unreadTab.value;
  return n ? `${n} cuộc chưa đọc` : 'Đã đọc hết';
});
const chips = computed<ListChip[]>(() => [
  ...TABS.map((t) => ({
    id: t.id,
    label: t.label,
    on: tab.value === t.id,
    count: t.id === 'unread' ? unreadTab.value : 0,
    icon: t.id === 'hidden' ? Lock : undefined,
  })),
  ...crmFilter.chips.value,
]);
function pickChip(id: string): void {
  if (!crmFilter.pick(id)) tab.value = id as typeof tab.value;
}
const headMenu = computed<MoreItem[]>(() => [
  {
    label: 'Đã xem hết',
    icon: CheckCheck,
    disabled: markingAll.value || unread.value.length === 0,
    run: markAllRead,
  },
  { label: 'Kết bạn bằng số điện thoại', icon: UserPlus, to: '/zalo/friends' },
  { label: 'Quản lý nick Zalo', icon: UserRound, to: '/zalo' },
]);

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
      <p class="text-sm text-slate-400">Đang kết nối điện thoại...</p>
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
            ? 'Điện thoại chưa có tin nhắn Zalo'
            : 'Chưa kết nối được điện thoại'
        }}
      </h1>
      <p class="max-w-md text-sm text-slate-400">
        {{ chat.loadState === 'outdated' ? 'Cài gói cập nhật mới rồi bấm Thử lại.' : chat.loadError }}
      </p>
      <button type="button" :class="primaryBtn" @click="chat.nudge()">Thử lại</button>
    </template>
  </div>

  <div v-else class="relative flex h-full w-full overflow-hidden">
    <NickRail
      v-if="nicks.length"
      v-model="chat.selectedAccount"
      service="Zalo"
      :nicks="nicks"
      add-to="/zalo"
    />
    <div
      ref="listEl"
      :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
      class="flex min-h-0 w-full shrink-0"
      :class="listClass"
    >
      <section
        class="flex h-full min-h-0 w-full min-w-0 flex-col border-r border-black/30 bg-[#17212b]"
      >
        <ListHead
          v-model:search="search"
          :title="picked ? picked.name : 'Tin nhắn'"
          :sub="headSub"
          :menu="headMenu"
          :rail="nicks.length > 0"
        >
          <template #actions>
            <button
              type="button"
              :disabled="readyNicks.length === 0"
              class="icon-btn"
              title="Nhắn bạn bè hoặc nhóm khác"
              aria-label="Nhắn bạn bè hoặc nhóm khác"
              @click="picking = true"
            >
              <SquarePen class="h-4.5 w-4.5" />
            </button>
          </template>
          <ListChips :chips="chips" @pick="pickChip" />
          <TagStrip v-if="crmFilter.tagsOpen.value" v-model="crmTag" />
        </ListHead>

        <div ref="listBox" class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <div
            v-for="t in chat.troubles"
            :key="t.id"
            class="mb-2 rounded-xl bg-amber-500/12 p-3 text-xs text-amber-100"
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
            :typers="chat.typersOf(r.account, r.id)"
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
      tooltip="Kéo đổi rộng danh sách tin nhắn · Nhấn đúp để mặc định"
    />
    <div ref="paneEl" class="min-h-0 min-w-0 flex-1" :class="paneClass">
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

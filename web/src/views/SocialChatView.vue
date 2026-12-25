<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  AlertTriangle,
  CheckCheck,
  Loader2,
  MessageCircle,
  PanelLeftOpen,
  RotateCcw,
  Search,
  SquarePen,
} from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ChatPane from '@/components/facebook/MessengerChat.vue';
import ChatRow from '@/components/facebook/MessengerChatRow.vue';
import NickRail from '@/components/layout/NickRail.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import SocialPersonPicker from '@/components/social/SocialPersonPicker.vue';
import { useConfirmStore } from '@/stores/confirm';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import { useSocialStore } from '@/stores/social';
import { useChatPlatform } from '@/utils/chatPlatform';
import { messengerPreview } from '@/utils/messengerApi';
import { SOCIALS, type SocialId } from '@/utils/socialApi';

const props = defineProps<{ platform: SocialId }>();

const info = SOCIALS[props.platform];
const chat = useSocialStore(props.platform);
const platform = useChatPlatform(props.platform);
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
] as const;
const tab = ref<(typeof TABS)[number]['id']>('all');
const search = ref('');
const picking = ref(false);
const markingAll = ref(false);

const nicks = computed(() =>
  chat.enabledIds.map((id) => ({
    id,
    name: chat.nickName(id),
    avatarUrl: platform.nickAvatar(id),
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
const unread = computed(() => ofNick.value.filter((r) => r.unread > 0));
const visible = computed(() => {
  const q = normalize(search.value.trim());
  return ofNick.value.filter((r) => {
    if (tab.value === 'unread' && r.unread === 0) return false;
    if (tab.value === 'dm' && !r.dm) return false;
    if (tab.value === 'group' && r.dm) return false;
    return !q || normalize(`${r.name} ${messengerPreview(r.last)}`).includes(q);
  });
});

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

onMounted(() => chat.setViewing(true));
onBeforeUnmount(() => chat.setViewing(false));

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
      <h1 class="text-base font-bold text-white">Chưa có nick {{ info.name }} nào</h1>
      <p class="text-sm text-slate-400">Đăng nhập nick rồi tin nhắn sẽ hiện ở đây.</p>
      <RouterLink :to="`/${props.platform}`" :class="primaryBtn"
        >Thêm nick {{ info.name }}</RouterLink
      >
    </template>
    <template v-else>
      <h1 class="text-base font-bold text-white">
        {{
          chat.loadState === 'outdated'
            ? `Worker trên điện thoại chưa có tin nhắn ${info.name}`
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
      :service="info.name"
      :nicks="nicks"
      :add-to="`/${props.platform}`"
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
            <h1 class="min-w-0 flex-1 truncate text-sm font-bold text-white">
              Tin nhắn {{ info.name }}
            </h1>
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
            <button
              type="button"
              :disabled="readyNicks.length === 0"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white transition hover:bg-blue-500 disabled:opacity-40"
              title="Nhắn người khác"
              aria-label="Nhắn người khác"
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
              {{ t.label }}
              <span
                v-if="t.id === 'unread' && unread.length"
                class="rounded-full bg-red-500 px-1.5 text-[10px] text-white"
                >{{ unread.length > 99 ? '99+' : unread.length }}</span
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
              :to="`/${props.platform}`"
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
            <Loader2 class="h-3.5 w-3.5 animate-spin text-sky-400" /> Đang kết nối với
            {{ info.name }}...
          </p>

          <ChatRow
            v-for="r in visible"
            :key="`${r.account}|${r.id}`"
            :row="r"
            :platform="props.platform"
            :hide-nick="nicks.length === 1 || chat.selectedAccount !== 'all'"
            :online="chat.isOnline(r.account, r.id)"
            :typing="chat.isTyping(r.account, r.id)"
          />
          <p
            v-if="visible.length === 0 && !connecting"
            class="px-6 py-10 text-center text-xs text-slate-400"
          >
            {{
              ofNick.length
                ? 'Không có cuộc trò chuyện nào khớp.'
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
        :platform="props.platform"
        :activity="chat.activity.text"
        :online="chat.activity.on"
      />
    </div>
  </div>

  <SocialPersonPicker
    v-if="picking"
    :platform="props.platform"
    :nicks="readyNicks"
    :account="startNick"
    @close="picking = false"
  />
</template>

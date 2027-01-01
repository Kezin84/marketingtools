<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  AlertTriangle,
  CheckCheck,
  Loader2,
  MessageCircle,
  RotateCcw,
  SquarePen,
  UserRound,
} from 'lucide-vue-next';
import ChatPane from '@/components/facebook/MessengerChat.vue';
import ChatRow from '@/components/facebook/MessengerChatRow.vue';
import ListChips from '@/components/inbox/ListChips.vue';
import ListHead from '@/components/inbox/ListHead.vue';
import TagStrip from '@/components/inbox/TagStrip.vue';
import NickRail from '@/components/layout/NickRail.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import SocialPersonPicker from '@/components/social/SocialPersonPicker.vue';
import { useConfirmStore } from '@/stores/confirm';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import { useSocialStore } from '@/stores/social';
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
import { SOCIALS, type SocialId } from '@/utils/socialApi';

const props = defineProps<{ platform: SocialId }>();

const info = SOCIALS[props.platform];
const chat = useSocialStore(props.platform);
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
] as const;
const tab = ref<(typeof TABS)[number]['id']>('all');
const search = ref('');
const picking = ref(false);
const markingAll = ref(false);

const nicks = useChatNicks(props.platform);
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
const unread = computed(() => ofNick.value.filter((r) => r.unread > 0));
const convId = (r: PersonalChatRow): string => crmConvId(props.platform, r.account, r.id);
const crmFilter = useCrmFilter(() => ofNick.value.map(convId));
const crmTag = crmFilter.tag;
const visible = computed(() => {
  const q = foldText(search.value.trim());
  return ofNick.value.filter((r) => {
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

const listBox = ref<HTMLElement | null>(null);
useRevealChat(listBox, {
  platforms: [props.platform],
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
  const n = unread.value.length;
  return n ? `${n} cuộc chưa đọc` : 'Đã đọc hết';
});
const chips = computed<ListChip[]>(() => [
  ...TABS.map((t) => ({
    id: t.id,
    label: t.label,
    on: tab.value === t.id,
    count: t.id === 'unread' ? unread.value.length : 0,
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
  { label: `Quản lý nick ${info.name}`, icon: UserRound, to: `/${props.platform}` },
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
      <p class="text-sm text-slate-400">Đang kết nối điện thoại...</p>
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
            ? `Điện thoại chưa có tin nhắn ${info.name}`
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
      :service="info.name"
      :nicks="nicks"
      :add-to="`/${props.platform}`"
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
              title="Nhắn người khác"
              aria-label="Nhắn người khác"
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
            :typers="chat.typersOf(r.account, r.id)"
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
      tooltip="Kéo đổi rộng danh sách tin nhắn · Nhấn đúp để mặc định"
    />
    <div ref="paneEl" class="min-h-0 min-w-0 flex-1" :class="paneClass">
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

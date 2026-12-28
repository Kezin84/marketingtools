<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  ArrowUp,
  CheckCheck,
  Layers,
  ListChecks,
  Loader2,
  Plus,
  Radar,
  Search,
  SlidersHorizontal,
  Trash2,
  UserX,
  Users,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramProfileModal from '@/components/inbox/TelegramProfileModal.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import HitCard from '@/components/monitor/HitCard.vue';
import MonitorPanel from '@/components/monitor/MonitorPanel.vue';
import PageRail from '@/components/page/PageRail.vue';
import PageWide from '@/components/page/PageWide.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { useMonitorStore } from '@/stores/monitor';
import { useToastStore } from '@/stores/toast';
import type { KeywordHitDoc } from '@/types';
import { hitState, sentHits, type HitState } from '@/utils/hitText';
import { foldText } from '@/utils/listChips';
import { useMonitorDraft } from '@/utils/monitorDraft';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';

type Show = 'unread' | 'sent' | 'back' | 'all';

const router = useRouter();
const accounts = useAccountsStore();
const inbox = useInboxStore();
const layout = useLayoutStore();
const monitor = useMonitorStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const form = useMonitorDraft();

const nickId = ref('all');
const show = ref<Show>(monitor.unreadCount ? 'unread' : 'all');
const word = ref('');
const groupId = ref('');
const searching = ref(false);
const search = ref('');
const searchBox = ref<HTMLInputElement | null>(null);
/** Tin vừa xem ở đây vẫn nằm trong "Chưa xem" cho tới khi đổi mục khác */
const kept = ref(new Set<string>());
const writing = ref<{ id: string; mode: 'dm' | 'group' } | null>(null);
/** Đang gõ mà có tin mới thì giữ lại, để thẻ đang gõ không bị đẩy đi */
const holdFrom = ref(0);
const panel = ref('');
const panelNick = ref('');
const choosing = ref(false);
const chosen = ref<string[]>([]);
const deleting = ref(false);
const profile = ref<{ account: string; target: string } | null>(null);
const PAGE = 30;
const limit = ref(PAGE);
const feed = ref<HTMLElement | null>(null);

void monitor.refreshState(false);
// Điện thoại mở bảng cài đặt thì che cả thanh dưới
watch(panel, (tab) => (layout.paneOpen = Boolean(tab)));
onBeforeUnmount(() => (layout.paneOpen = false));

/** Nick này đang quét gì, theo bản đang sửa */
function scanText(id: string): string {
  const rule = form.rule(id);
  if (!form.draft.enabled || !rule.enabled) return 'Chưa bật';
  if (rule.scopeMode === 'all_groups') return 'Đang quét mọi nhóm';
  const n = rule.selectedChatIds.length;
  return n ? `Đang quét ${n} nhóm` : 'Chưa chọn nhóm';
}
const rows = computed<PickRow[]>(() =>
  accounts.orderedAccounts.map((acc) => {
    const state = telegramNickState(acc);
    const fresh = monitor.unreadByAccount[acc.id] || 0;
    return {
      ...state,
      id: acc.id,
      name: acc.nick,
      sub: state.off ? state.sub : fresh ? `${fresh} tin mới` : scanText(acc.id),
      count: fresh,
      acc,
    };
  })
);
const nick = computed(() => accounts.getAccountById(nickId.value));
const scanning = computed(
  () => accounts.orderedAccounts.filter((a) => scanText(a.id).startsWith('Đang')).length
);

const mine = computed(() =>
  monitor.hits.filter((h) => nickId.value === 'all' || h.accountId === nickId.value)
);
const states = computed(() => {
  const chats = new Map(
    [...Object.values(inbox.conversationsByAccount).flat(), ...inbox.conversations].map((c) => [
      c.id,
      c,
    ])
  );
  const sent = new Map(sentHits.value.map((s) => [s.id, s]));
  return new Map<string, HitState>(
    monitor.hits.map((h) => [h.id, hitState(h, sent.get(h.id), (id) => chats.get(id))])
  );
});
const stateOf = (h: KeywordHitDoc): HitState => states.value.get(h.id)!;

const unread = computed(() => mine.value.filter((h) => !h.read).length);
const replied = computed(() => mine.value.filter((h) => stateOf(h).kind === 'back').length);
const FILTERS = computed(
  () =>
    [
      ['unread', 'Chưa xem', unread.value],
      ['sent', 'Đã nhắn', 0],
      ['back', 'Khách trả lời', replied.value],
      ['all', 'Tất cả', 0],
    ] as const
);
/** Lọc theo mục, nhóm và ô tìm. Số ở hàng từ khoá đếm trên phần này. */
const base = computed(() => {
  const q = foldText(search.value.trim());
  return mine.value.filter((h) => {
    if (h.id === writing.value?.id) return true;
    const { kind } = stateOf(h);
    return (
      (show.value !== 'unread' || !h.read || kept.value.has(h.id)) &&
      (show.value !== 'sent' || kind !== 'new') &&
      (show.value !== 'back' || kind === 'back') &&
      (!groupId.value || h.chatId === groupId.value) &&
      (!q ||
        foldText(
          `${h.text} ${h.matchedKeywords.join(' ')} ${h.chatTitle} ${h.senderName} ${h.senderUsername || ''} ${h.accountNick}`
        ).includes(q))
    );
  });
});
const wordRows = computed(() => {
  const count = new Map<string, { word: string; n: number }>();
  for (const h of base.value) {
    for (const w of new Set(h.matchedKeywords)) {
      const key = w.toLowerCase();
      const row = count.get(key);
      if (row) row.n++;
      else count.set(key, { word: w, n: 1 });
    }
  }
  if (word.value && !count.has(word.value)) count.set(word.value, { word: word.value, n: 0 });
  return [...count.entries()].map(([key, r]) => ({ key, ...r })).sort((a, b) => b.n - a.n);
});
const found = computed(() =>
  word.value
    ? base.value.filter(
        (h) =>
          h.id === writing.value?.id ||
          h.matchedKeywords.some((w) => w.toLowerCase() === word.value)
      )
    : base.value
);
const shown = computed(() =>
  writing.value ? found.value.filter((h) => h.createdAt <= holdFrom.value) : found.value
);
const held = computed(() => found.value.length - shown.value.length);

/** Nhóm nào ra nhiều khách nhất trong các tin đang giữ */
const groups = computed(() => {
  const count = new Map<string, { id: string; title: string; n: number }>();
  for (const h of mine.value) {
    const row = count.get(h.chatId);
    if (row) row.n++;
    else count.set(h.chatId, { id: h.chatId, title: h.chatTitle, n: 1 });
  }
  return [...count.values()].sort((a, b) => b.n - a.n);
});
const groupName = computed(() => groups.value.find((g) => g.id === groupId.value)?.title || '');
const words = computed(() => {
  const own = nick.value
    ? form.rule(nick.value.id).keywords
    : Object.values(form.draft.byAccount).flatMap((r) => r.keywords);
  const seen = new Set<string>();
  return [...form.draft.globalKeywords, ...own].filter((w) => {
    const key = w.toLowerCase();
    return !seen.has(key) && Boolean(seen.add(key));
  });
});

watch(nickId, () => {
  groupId.value = '';
  word.value = '';
});
watch([nickId, show, word, groupId, search], () => {
  kept.value = new Set();
  limit.value = PAGE;
  chosen.value = [];
  if (!writing.value) feed.value?.scrollTo({ top: 0 });
});
function onScroll(): void {
  const el = feed.value;
  if (
    el &&
    el.scrollTop + el.clientHeight > el.scrollHeight - 900 &&
    limit.value < shown.value.length
  )
    limit.value += PAGE;
}
function toggleSearch(): void {
  searching.value = !searching.value;
  if (searching.value) void nextTick(() => searchBox.value?.focus());
  else search.value = '';
}

function flip(id: string): void {
  chosen.value = chosen.value.includes(id)
    ? chosen.value.filter((x) => x !== id)
    : [...chosen.value, id];
}
function stopChoosing(): void {
  choosing.value = false;
  chosen.value = [];
}
const allChosen = computed(
  () => shown.value.length > 0 && shown.value.every((h) => chosen.value.includes(h.id))
);
function seen(h: KeywordHitDoc): void {
  if (h.read) return;
  kept.value.add(h.id);
  void monitor.markRead({ ids: [h.id] });
}
function write(h: KeywordHitDoc, mode: '' | 'dm' | 'group'): void {
  if (!mode) return void (writing.value = null);
  seen(h);
  if (!writing.value) holdFrom.value = Math.max(0, ...found.value.map((x) => x.createdAt));
  writing.value = { id: h.id, mode };
}
function openPanel(tab: string): void {
  panelNick.value = tab === 'nicks' && nick.value ? nick.value.id : '';
  panel.value = tab;
}
function openChat(conv: string): void {
  void router.push({ path: '/inbox', query: { conv } });
}

function openGroup(h: KeywordHitDoc): void {
  const id = `${h.accountId}__${h.chatId}`;
  inbox.openConversationAtMessage(id, h.telegramMsgId, {
    id,
    accountId: h.accountId,
    accountNick: h.accountNick,
    accountColor: h.accountColor,
    chatId: h.chatId,
    chatTitle: h.chatTitle,
    chatUsername: h.chatUsername || null,
    chatType: h.chatType,
    category: h.chatType === 'private' ? 'dm' : 'group',
    archived: Boolean(h.archived),
    hasPhoto: true,
    lastMessageText: h.text.slice(0, 160),
    lastMessageSender: h.senderName,
    lastMessageOut: false,
    lastMessageAt: h.createdAt,
    lastMessageId: h.telegramMsgId,
    unreadCount: 0,
    updatedAt: h.createdAt,
  });
  void router.push({ path: '/inbox', query: { conv: id, msgId: String(h.telegramMsgId) } });
}
function openProfile(h: KeywordHitDoc): void {
  const target = h.senderUsername ? `@${h.senderUsername}` : h.senderId || '';
  if (target) profile.value = { account: h.accountId, target };
}

async function ignore(h: KeywordHitDoc): Promise<void> {
  if (!h.senderId) return;
  const ids = monitor.hits.filter((x) => x.senderId === h.senderId).map((x) => x.id);
  const ok = await confirmModal.ask({
    title: `Bỏ qua ${h.senderName}?`,
    message: `Người này nhắn trúng từ khoá cũng không bắt nữa. ${ids.length} tin đã bắt của họ sẽ bị xoá khỏi danh sách. Muốn bắt lại thì vào Cài đặt, mục Từ khoá.`,
    confirmText: 'Bỏ qua người này',
    variant: 'danger',
  });
  if (!ok) return;
  const list = [
    ...monitor.settings.ignoredSenders.filter((s) => s.id !== h.senderId),
    { id: h.senderId, name: h.senderName },
  ];
  if (!(await form.saveNow({ ignoredSenders: list }))) return;
  if (ids.includes(writing.value?.id || '')) writing.value = null;
  await remove({ ids }, ids.length);
  toast.success(`Từ giờ không bắt tin của ${h.senderName} nữa.`);
}

async function remove(
  what: Parameters<typeof monitor.deleteHits>[0],
  count: number,
  ask = ''
): Promise<void> {
  if (!count) return;
  if (ask) {
    const ok = await confirmModal.ask({
      title: ask,
      message: 'Chỉ xoá khỏi danh sách này, tin gốc trong nhóm Telegram vẫn còn.',
      confirmText: `Xoá ${count} tin`,
      variant: 'danger',
    });
    if (!ok) return;
  }
  deleting.value = true;
  try {
    await monitor.deleteHits(what);
    stopChoosing();
    if (ask) toast.success(`Đã xoá ${count} tin khỏi danh sách.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    deleting.value = false;
  }
}
const menu = computed<MoreItem[]>(() => [
  {
    label: 'Đánh dấu tất cả đã xem',
    icon: CheckCheck,
    disabled: !monitor.unreadCount,
    run: () => void monitor.markRead({ all: true }),
  },
  {
    label: 'Chọn nhiều tin',
    icon: ListChecks,
    disabled: !shown.value.length,
    on: choosing.value,
    run: () => (choosing.value ? stopChoosing() : (choosing.value = true)),
  },
  ...(nick.value
    ? [
        {
          label: `Xoá tin của ${nick.value.nick}`,
          icon: Trash2,
          disabled: !mine.value.length,
          run: () =>
            void remove(
              { accountId: nickId.value },
              mine.value.length,
              `Xoá ${mine.value.length} tin của ${nick.value?.nick}?`
            ),
        },
      ]
    : []),
  {
    label: 'Xoá tất cả tin đã bắt',
    icon: Trash2,
    disabled: !monitor.hits.length,
    run: () =>
      void remove(
        { clearAll: true },
        monitor.hits.length,
        `Xoá tất cả ${monitor.hits.length} tin đã bắt?`
      ),
  },
]);

const avoided = computed(() => [
  ...new Set([
    ...form.draft.globalExcludeKeywords,
    ...(nick.value ? form.rule(nick.value.id).excludeKeywords : []),
  ]),
]);
const botWaiting = computed(() => form.draft.botAlertEnabled && !form.draft.botChatId.trim());
function pickGroup(id: string): void {
  groupId.value = groupId.value === id ? '' : id;
  // Số bên cạnh nhóm là mọi tin đã bắt, nên bấm vào thì hiện hết
  if (groupId.value) show.value = 'all';
}
const filtered = computed(
  () => show.value !== 'all' || Boolean(word.value || groupId.value || search.value.trim())
);
const nothing = computed(() => {
  if (word.value || groupId.value || search.value.trim()) return 'Không có tin nào khớp.';
  if (show.value === 'unread') return 'Đã xem hết tin mới.';
  if (show.value === 'back') return 'Chưa có khách nào trả lời.';
  return 'Chưa nhắn khách nào từ các tin này.';
});
function showAll(): void {
  show.value = 'all';
  word.value = '';
  groupId.value = '';
  searching.value = false;
  search.value = '';
}

/** Ba việc cần làm để bắt đầu bắt được tin */
const steps = computed(() => [
  {
    tab: 'words',
    title: 'Từ khoá',
    done: words.value.length > 0,
    text: words.value.length ? `${words.value.length} từ` : 'Chưa có từ nào',
  },
  {
    tab: 'nicks',
    title: 'Nick và nhóm',
    done: scanning.value > 0,
    text: scanning.value ? `${scanning.value} nick đang quét` : 'Chưa bật nick nào',
  },
  {
    tab: 'bot',
    title: 'Báo qua bot Telegram',
    done: form.draft.botAlertEnabled && Boolean(form.draft.botChatId.trim()),
    text: !form.draft.botAlertEnabled
      ? 'Đang tắt'
      : form.draft.botChatId.trim()
        ? 'Đang bật'
        : 'Chưa nối bot',
  },
]);
</script>

<template>
  <PageWide
    title="Tìm khách trong nhóm"
    :sub="unread ? `${unread} tin mới, ${mine.length} tin đã bắt` : `${mine.length} tin đã bắt`"
  >
    <template #rail>
      <PageRail
        v-model="nickId"
        title="Nick Telegram"
        add-to="/accounts"
        :rows="rows"
        :top="{
          id: 'all',
          name: 'Tất cả nick',
          short: 'Tất cả',
          sub: `${scanning} nick đang quét`,
          icon: Layers,
        }"
        count-title="tin chưa xem"
        sortable
      />
    </template>
    <template #lead>
      <TelegramAvatar
        v-if="nick"
        :account-id="nick.id"
        entity-id="me"
        :has-photo="nick.hasPhoto"
        :name="nick.nick"
        :fallback-color="nick.color"
        size="rail"
      />
      <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </template>
    <template #actions>
      <span class="mr-1 flex items-center gap-2.5 max-lg:hidden">
        <span
          class="text-[13.5px] font-semibold"
          :class="form.draft.enabled ? 'text-[#7ee0a0]' : 'text-[#93a3b4]'"
          >{{ form.draft.enabled ? 'Đang quét' : 'Đang tắt' }}</span
        >
        <SwitchToggle
          :model-value="form.draft.enabled"
          label="Bật tìm khách trong nhóm"
          @update:model-value="form.saveNow({ enabled: $event })"
        />
      </span>
      <NewsBell class="max-lg:hidden" />
      <button
        type="button"
        class="icon-btn"
        :class="panel ? 'is-on' : ''"
        title="Cài đặt từ khoá, nhóm, bot"
        aria-label="Cài đặt từ khoá, nhóm, bot"
        @click="panel ? (panel = '') : openPanel(nick ? 'nicks' : 'words')"
      >
        <SlidersHorizontal class="h-5 w-5" />
      </button>
      <MoreMenu :items="menu" />
    </template>

    <div class="flex min-h-0 flex-1 gap-3.5 px-3 lg:px-4">
      <section class="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Tin đã bắt">
        <div class="flex shrink-0 items-center gap-2 pt-3">
          <div class="no-scrollbar -ml-3 flex min-w-0 flex-1 gap-2 overflow-x-auto pl-3">
            <button
              v-for="[key, label, n] in FILTERS"
              :key="key"
              type="button"
              class="chip"
              :class="show === key ? 'is-on' : ''"
              :aria-pressed="show === key"
              @click="show = key"
            >
              {{ label }}
              <b
                v-if="n"
                class="tabular-nums"
                :class="show !== key && key === 'back' ? 'text-[#ffc857]' : ''"
                >{{ n }}</b
              >
            </button>
          </div>
          <button
            type="button"
            class="icon-btn"
            :class="searching ? 'is-on' : ''"
            title="Tìm trong các tin đã bắt"
            aria-label="Tìm trong các tin đã bắt"
            :aria-expanded="searching"
            @click="toggleSearch"
          >
            <Search class="h-4.5 w-4.5" />
          </button>
        </div>
        <label
          v-if="searching"
          class="mt-2.5 flex h-[42px] shrink-0 items-center gap-2.5 rounded-full bg-[#17212b] px-4 ring-(--chat-accent) focus-within:ring-1"
        >
          <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
          <input
            ref="searchBox"
            v-model="search"
            type="search"
            placeholder="Tên, nhóm hoặc câu trong tin"
            aria-label="Tìm trong các tin đã bắt"
            class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-sm [&::-webkit-search-cancel-button]:hidden"
            @keydown.esc="toggleSearch"
          />
        </label>
        <div
          v-if="wordRows.length || groupId"
          class="no-scrollbar -mx-3 mt-2.5 flex shrink-0 gap-2 overflow-x-auto px-3 lg:-mr-0 lg:-ml-4 lg:pr-0 lg:pl-4"
        >
          <button v-if="groupId" type="button" class="chip is-on" @click="groupId = ''">
            <Users class="h-3.5 w-3.5" /><span class="max-w-52 truncate">{{ groupName }}</span>
            <X class="h-3.5 w-3.5" aria-label="Bỏ lọc nhóm" />
          </button>
          <button
            type="button"
            class="chip"
            :class="word ? '' : 'is-on'"
            :aria-pressed="!word"
            @click="word = ''"
          >
            Mọi từ khoá <b class="tabular-nums">{{ base.length }}</b>
          </button>
          <button
            v-for="w in wordRows"
            :key="w.key"
            type="button"
            class="chip"
            :class="word === w.key ? 'is-on' : ''"
            :aria-pressed="word === w.key"
            @click="word = word === w.key ? '' : w.key"
          >
            <span class="max-w-44 truncate">{{ w.word }}</span>
            <b class="tabular-nums" :class="word === w.key ? '' : 'text-(--chat-tick)'">{{
              w.n
            }}</b>
          </button>
        </div>

        <div class="relative mt-3 flex min-h-0 flex-1 flex-col">
          <button
            v-if="held"
            type="button"
            class="absolute top-2 left-1/2 z-10 flex h-9 -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-(--chat-main) px-4 text-[13px] font-semibold text-white shadow-lg"
            title="Đóng ô đang soạn (câu đang gõ vẫn giữ) và xem tin mới"
            @click="
              writing = null;
              feed?.scrollTo({ top: 0 });
            "
          >
            <ArrowUp class="h-4 w-4" /> {{ held }} tin mới
          </button>
          <div
            ref="feed"
            class="-mx-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 lg:mx-0 lg:px-0 lg:pr-1"
            @scroll.passive="onScroll"
          >
            <HitCard
              v-for="h in shown.slice(0, limit)"
              :key="h.id"
              :hit="h"
              :state="stateOf(h)"
              :writing="writing?.id === h.id ? writing.mode : ''"
              :choosing="choosing"
              :chosen="chosen.includes(h.id)"
              @seen="seen(h)"
              @flip="flip(h.id)"
              @write="write(h, $event)"
              @chat="openChat"
              @group="openGroup(h)"
              @profile="openProfile(h)"
              @ignore="ignore(h)"
              @remove="remove({ ids: [h.id] }, 1)"
            />

            <div v-if="!mine.length" class="m-auto w-full max-w-sm rounded-2xl bg-[#17212b] p-5">
              <Radar class="mx-auto h-9 w-9 text-(--chat-tick)" />
              <h2 class="mt-3 text-center text-base font-bold text-white">
                {{ monitor.loading ? 'Đang tải...' : 'Chưa bắt được tin nào' }}
              </h2>
              <p class="mt-1 text-center text-[13px] text-slate-400">
                Có người nhắn trúng từ khoá trong nhóm thì tin hiện ở đây.
              </p>
              <ul class="mt-4 space-y-1.5">
                <li v-for="s in steps" :key="s.tab">
                  <button
                    type="button"
                    class="flex w-full cursor-pointer items-center gap-3 rounded-xl bg-white/5 px-3.5 py-2.5 hover:bg-white/10"
                    @click="openPanel(s.tab)"
                  >
                    <span class="min-w-0 flex-1 text-left">
                      <b class="block text-sm text-white">{{ s.title }}</b>
                      <span
                        class="text-[13px]"
                        :class="s.done ? 'text-[#7ee0a0]' : 'text-[#ffc857]'"
                        >{{ s.text }}</span
                      >
                    </span>
                    <span class="text-[13px] font-semibold text-(--chat-tick)">{{
                      s.done ? 'Sửa' : 'Cài đặt'
                    }}</span>
                  </button>
                </li>
              </ul>
            </div>
            <div v-else-if="!shown.length" class="px-4 py-14 text-center text-sm text-slate-400">
              <p>{{ nothing }}</p>
              <button v-if="filtered" type="button" class="pbtn mt-3" @click="showAll">
                Xem tất cả {{ mine.length }} tin
              </button>
            </div>
          </div>
        </div>

        <footer
          v-if="choosing || form.dirty"
          class="-mx-3 shrink-0 border-t border-black/30 bg-[#17212b] p-3 lg:mx-0 lg:mb-3 lg:rounded-2xl"
        >
          <div v-if="choosing" class="flex items-center gap-2">
            <button type="button" class="pbtn" @click="stopChoosing">Thôi</button>
            <button
              type="button"
              class="pbtn"
              @click="chosen = allChosen ? [] : shown.map((h) => h.id)"
            >
              {{ allChosen ? 'Bỏ chọn' : `Chọn hết ${shown.length}` }}
            </button>
            <button
              type="button"
              class="pbtn is-bad ml-auto"
              :disabled="!chosen.length || deleting"
              @click="
                remove({ ids: [...chosen] }, chosen.length, `Xoá ${chosen.length} tin đã chọn?`)
              "
            >
              <Loader2 v-if="deleting" class="h-4 w-4 animate-spin" />
              <Trash2 v-else class="h-4 w-4" /> Xoá {{ chosen.length || '' }}
            </button>
          </div>
          <div v-else class="flex items-center justify-between gap-3">
            <span class="text-[13px] text-[#ffc857]">Cài đặt có thay đổi chưa lưu</span>
            <button type="button" class="pbtn is-main" :disabled="form.saving" @click="form.save()">
              <Loader2 v-if="form.saving" class="h-4 w-4 animate-spin" /> Lưu
            </button>
          </div>
        </footer>
      </section>

      <aside
        class="hidden w-[292px] shrink-0 flex-col gap-3 overflow-y-auto py-3 xl:flex"
        aria-label="Đang quét"
      >
        <section class="rounded-2xl bg-[#17212b] px-4 py-3.5">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-[15px] font-bold text-white">Từ khoá</h2>
            <button type="button" class="chip" @click="openPanel('words')">
              <Plus class="h-3.5 w-3.5" /> Thêm
            </button>
          </div>
          <p v-if="!words.length" class="mt-2 text-[13px] text-[#ffc857]">
            Chưa có từ nào nên chưa bắt được tin.
          </p>
          <ul v-else class="mt-3 flex flex-wrap gap-1.5">
            <li
              v-for="w in words.slice(0, 16)"
              :key="w"
              class="max-w-full truncate rounded-full bg-[#8a5d10]/45 px-2.5 py-1 text-[13px] font-semibold text-[#ffe2a6]"
            >
              {{ w }}
            </li>
            <li v-if="words.length > 16" class="px-1 py-1 text-[13px] text-[#93a3b4]">
              và {{ words.length - 16 }} từ nữa
            </li>
          </ul>
          <template v-if="avoided.length">
            <p class="mt-3 text-[13px] text-[#93a3b4]">Bỏ qua tin có từ</p>
            <ul class="mt-2 flex flex-wrap gap-1.5">
              <li
                v-for="w in avoided.slice(0, 10)"
                :key="w"
                class="max-w-full truncate rounded-full bg-[#dc2f2f]/20 px-2.5 py-1 text-[13px] font-semibold text-[#ffb4a8]"
              >
                {{ w }}
              </li>
              <li v-if="avoided.length > 10" class="px-1 py-1 text-[13px] text-[#93a3b4]">
                và {{ avoided.length - 10 }} từ nữa
              </li>
            </ul>
          </template>
          <button
            v-if="form.draft.ignoredSenders.length"
            type="button"
            class="mt-3 flex cursor-pointer items-center gap-1.5 text-[13px] text-(--chat-tick) hover:underline"
            @click="openPanel('words')"
          >
            <UserX class="h-3.5 w-3.5" /> Đang bỏ qua {{ form.draft.ignoredSenders.length }} người
          </button>
        </section>

        <section v-if="groups.length" class="rounded-2xl bg-[#17212b] px-2 pt-3.5 pb-2">
          <h2 class="px-2 pb-1 text-[15px] font-bold text-white">Nhóm có nhiều khách</h2>
          <button
            v-for="g in groups.slice(0, 6)"
            :key="g.id"
            type="button"
            class="side-row flex h-[38px] w-full items-center gap-2.5 px-2 text-sm"
            :class="groupId === g.id ? 'is-on' : ''"
            :aria-pressed="groupId === g.id"
            :title="g.title"
            @click="pickGroup(g.id)"
          >
            <Users class="h-4 w-4 shrink-0 text-(--dim)" />
            <span class="min-w-0 flex-1 truncate">{{ g.title }}</span>
            <b class="text-(--hi) tabular-nums">{{ g.n }}</b>
          </button>
        </section>

        <section class="flex items-center gap-3 rounded-2xl bg-[#17212b] px-4 py-3.5">
          <button
            type="button"
            class="min-w-0 flex-1 cursor-pointer text-left"
            title="Cài đặt bot"
            @click="openPanel('bot')"
          >
            <h2 class="text-[15px] font-bold text-white">Báo qua bot</h2>
            <p class="text-[13px]" :class="botWaiting ? 'text-[#ffc857]' : 'text-[#93a3b4]'">
              {{ botWaiting ? 'Chưa nối bot, bấm để nối' : 'Có khách là bot nhắn liền' }}
            </p>
          </button>
          <SwitchToggle
            :model-value="form.draft.botAlertEnabled"
            label="Báo qua bot Telegram"
            @update:model-value="form.saveNow({ botAlertEnabled: $event })"
          />
        </section>
      </aside>
    </div>

    <MonitorPanel
      v-if="panel"
      v-model:tab="panel"
      v-model:nick="panelNick"
      :form="form"
      :scan-text="scanText"
      @close="panel = ''"
    />
    <TelegramProfileModal
      :open="Boolean(profile)"
      :account-id="profile?.account || ''"
      :target="profile?.target || ''"
      @close="profile = null"
      @navigate-target="(next) => profile && (profile = { ...profile, target: next })"
    />
  </PageWide>
</template>

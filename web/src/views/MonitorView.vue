<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  Check,
  CheckCheck,
  Layers,
  ListChecks,
  Loader2,
  Radar,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramProfileModal from '@/components/inbox/TelegramProfileModal.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import HitChat from '@/components/monitor/HitChat.vue';
import MarkedText from '@/components/monitor/MarkedText.vue';
import MonitorPanel from '@/components/monitor/MonitorPanel.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageRail from '@/components/page/PageRail.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useMonitorStore } from '@/stores/monitor';
import { useToastStore } from '@/stores/toast';
import type { KeywordHitDoc } from '@/types';
import { mediaName, sentHits } from '@/utils/hitText';
import { foldText } from '@/utils/listChips';
import { useMonitorDraft } from '@/utils/monitorDraft';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';
import { formatRelativeTime } from '@/utils/time';

const router = useRouter();
const accounts = useAccountsStore();
const inbox = useInboxStore();
const monitor = useMonitorStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const form = useMonitorDraft();

const nickId = ref('all');
const hitId = ref('');
const search = ref('');
const show = ref<'all' | 'unread' | 'sent' | 'bot'>('all');
const panel = ref('');
const panelNick = ref('');
const choosing = ref(false);
const chosen = ref<string[]>([]);
const deleting = ref(false);
const profile = ref<{ account: string; target: string } | null>(null);

void monitor.refreshState(false);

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
const shown = computed(() => {
  const q = foldText(search.value.trim());
  const sent = new Set(sentHits.value);
  return mine.value.filter(
    (h) =>
      // Tin đang mở vẫn nằm trong "Chưa xem" cho tới khi đổi qua tin khác
      (show.value !== 'unread' || !h.read || h.id === hitId.value) &&
      (show.value !== 'sent' || sent.has(h.id)) &&
      (show.value !== 'bot' || h.botAlertSent) &&
      (!q ||
        foldText(
          `${h.text} ${h.matchedKeywords.join(' ')} ${h.chatTitle} ${h.senderName} ${h.senderUsername || ''} ${h.accountNick}`
        ).includes(q))
  );
});
const unread = computed(() => mine.value.filter((h) => !h.read).length);
const FILTERS = computed(
  () =>
    [
      ['all', 'Tất cả'],
      ['unread', unread.value ? `Chưa xem ${unread.value}` : 'Chưa xem'],
      ['sent', 'Đã nhắn'],
      ['bot', 'Đã báo bot'],
    ] as const
);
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

const hit = computed(() => monitor.hits.find((h) => h.id === hitId.value));
watch(nickId, () => {
  hitId.value = '';
  chosen.value = [];
});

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
function pick(h: KeywordHitDoc): void {
  if (choosing.value) return flip(h.id);
  panel.value = '';
  hitId.value = h.id;
  if (!h.read) void monitor.markRead({ ids: [h.id] });
}
function openPanel(tab: string): void {
  panelNick.value = tab === 'nicks' && nick.value ? nick.value.id : '';
  panel.value = tab;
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
    if (count > 1) toast.success(`Đã xoá ${count} tin khỏi danh sách.`);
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
  <PageColumns :open="Boolean(hit || panel)">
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

    <template #list>
      <ListPane
        v-model:search="search"
        title="Tìm khách trong nhóm"
        :sub="
          !form.draft.enabled
            ? 'Đang tắt'
            : unread
              ? `${unread} tin mới`
              : `${mine.length} tin đã bắt`
        "
        rail
        placeholder="Tìm trong các tin đã bắt"
      >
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
        <template #filters>
          <div class="no-scrollbar flex gap-1.5 overflow-x-auto px-3 pb-2.5">
            <button
              v-for="[key, label] in FILTERS"
              :key="key"
              type="button"
              class="chip"
              :class="show === key ? 'is-on' : ''"
              @click="show = key"
            >
              {{ label }}
            </button>
          </div>
        </template>

        <ListRow
          v-for="h in shown"
          :key="h.id"
          :title="h.senderName"
          :right="formatRelativeTime(h.createdAt).replace(' trước', '')"
          :on="choosing ? chosen.includes(h.id) : h.id === hitId"
          @click="pick(h)"
        >
          <template #lead>
            <TelegramAvatar
              :account-id="h.accountId"
              :entity-id="h.senderId || h.chatId"
              :has-photo="h.senderHasPhoto !== false"
              :name="h.senderName"
              fallback-color="#4a5d70"
              size="rail"
            />
          </template>
          <template #sub>
            <MarkedText
              class="truncate text-[13px]"
              :class="h.read ? 'text-(--dim)' : 'text-slate-100'"
              :text="(h.text || `[${mediaName(h.mediaKind)}]`).replace(/\s+/g, ' ')"
              :words="h.matchedKeywords"
            />
            <span
              class="mt-0.5 flex w-fit max-w-full items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 text-xs text-slate-300"
              :title="h.chatTitle"
            >
              <Users class="h-3 w-3 shrink-0" /><span class="truncate">{{ h.chatTitle }}</span>
            </span>
          </template>
          <template #end>
            <span
              v-if="choosing"
              class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
              :class="
                chosen.includes(h.id) ? 'bg-white text-(--chat-main)' : 'ring-2 ring-[#42525f]'
              "
            >
              <Check v-if="chosen.includes(h.id)" class="h-3.5 w-3.5" stroke-width="3" />
            </span>
            <span
              v-else-if="!h.read"
              class="h-2.5 w-2.5 shrink-0 rounded-full bg-[#dc2f2f]"
              title="Chưa xem"
            />
          </template>
        </ListRow>
        <p v-if="!shown.length" class="px-4 py-10 text-center text-[13px] text-slate-400">
          {{
            monitor.loading
              ? 'Đang tải...'
              : mine.length
                ? 'Không có tin nào khớp.'
                : 'Chưa bắt được tin nào.'
          }}
        </p>

        <template v-if="choosing || form.dirty || words.length" #foot>
          <div v-if="choosing" class="flex items-center gap-2">
            <button type="button" class="pbtn" @click="stopChoosing">Thôi</button>
            <button
              type="button"
              class="pbtn"
              @click="chosen = allChosen ? [] : shown.map((h) => h.id)"
            >
              {{ allChosen ? 'Bỏ chọn' : 'Chọn hết' }}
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
          <div v-else-if="form.dirty" class="flex items-center justify-between gap-3">
            <span class="text-[13px] text-[#ffc857]">Có thay đổi chưa lưu</span>
            <button type="button" class="pbtn is-main" :disabled="form.saving" @click="form.save()">
              <Loader2 v-if="form.saving" class="h-4 w-4 animate-spin" /> Lưu
            </button>
          </div>
          <div v-else class="flex items-center gap-1.5 overflow-hidden">
            <span class="mr-1 shrink-0 text-[13px] text-slate-400">Từ khoá</span>
            <button
              v-for="w in words.slice(0, 2)"
              :key="w"
              type="button"
              class="chip min-w-0 !shrink"
              @click="openPanel('words')"
            >
              <span class="truncate">{{ w }}</span>
            </button>
            <button
              v-if="words.length > 2"
              type="button"
              class="chip"
              title="Xem mọi từ khoá"
              @click="openPanel('words')"
            >
              +{{ words.length - 2 }}
            </button>
          </div>
        </template>
      </ListPane>
    </template>

    <HitChat
      v-if="hit"
      :key="hit.id"
      :hit="hit"
      @back="hitId = ''"
      @open="openGroup(hit)"
      @profile="openProfile(hit)"
      @remove="remove({ ids: [hit.id] }, 1)"
    />
    <div v-else class="tg-chat-bg flex min-h-0 flex-1 flex-col items-center justify-center p-6">
      <div class="w-full max-w-sm rounded-2xl bg-[#17212b] p-5 text-center">
        <Radar class="mx-auto h-9 w-9 text-(--chat-tick)" />
        <h2 class="mt-3 text-base font-bold text-white">
          {{ shown.length ? 'Chọn một tin bên trái' : 'Chưa bắt được tin nào' }}
        </h2>
        <p class="mt-1 text-[13px] text-slate-400">
          {{
            shown.length
              ? 'Xem các tin xung quanh trong nhóm và nhắn khách ngay tại đây.'
              : 'Có người nhắn trúng từ khoá trong nhóm thì tin hiện ở cột bên trái.'
          }}
        </p>
        <ul class="mt-4 space-y-1.5 text-left">
          <li v-for="s in steps" :key="s.tab">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-3 rounded-xl bg-white/5 px-3.5 py-2.5 hover:bg-white/10"
              @click="openPanel(s.tab)"
            >
              <span class="min-w-0 flex-1 text-left">
                <b class="block text-sm text-white">{{ s.title }}</b>
                <span class="text-[13px]" :class="s.done ? 'text-[#7ee0a0]' : 'text-[#ffc857]'">{{
                  s.text
                }}</span>
              </span>
              <span class="text-[13px] font-semibold text-(--chat-tick)">{{
                s.done ? 'Sửa' : 'Cài đặt'
              }}</span>
            </button>
          </li>
        </ul>
      </div>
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
  </PageColumns>
</template>

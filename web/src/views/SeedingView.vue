<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  Check,
  Heart,
  Layers,
  ListPlus,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Plus,
  Timer,
  UserCheck,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import NicksPanel from '@/components/page/NicksPanel.vue';
import NickTick from '@/components/page/NickTick.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import PageRail from '@/components/page/PageRail.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import StageBubble from '@/components/page/StageBubble.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import PostCard from '@/components/seeding/PostCard.vue';
import SeedingRun from '@/components/seeding/SeedingRun.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useLayoutStore } from '@/stores/layout';
import { useSeedingStore } from '@/stores/seeding';
import { useToastStore } from '@/stores/toast';
import type {
  SeedingActionMode,
  SeedingCampaignDoc,
  SeedingCommentStrategy,
  SeedingReactionStrategy,
} from '@/types';
import { foldText } from '@/utils/listChips';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';
import { expandSpin } from '@/utils/spintax';
import { readTelegramLink } from '@/utils/telegramLink';
import { shortDay } from '@/utils/time';

const accounts = useAccountsStore();
const layout = useLayoutStore();
const store = useSeedingStore();
const toast = useToastStore();
onMounted(() => store.start());

const EMOJIS = ['👍', '❤️', '🔥', '🎉', '👏', '😍', '🤩', '💯', '🙏', '⚡', '👌', '😂'];
const MODES: Array<{ id: SeedingActionMode; label: string }> = [
  { id: 'both', label: 'Thả tim và bình luận' },
  { id: 'react', label: 'Chỉ thả tim' },
  { id: 'comment', label: 'Chỉ bình luận' },
];

// Đợt đang soạn
const name = ref('');
const link = ref('');
const invite = ref('');
const nicks = ref<string[]>([]);
const mode = ref<SeedingActionMode>('both');
const emojis = ref<string[]>(['👍', '❤️', '🔥']);
const emojiTurn = ref<SeedingReactionStrategy>('random');
const lines = ref<string[]>([
  '{Bài viết rất hữu ích!|Thông tin quá chi tiết luôn|Uy tín quá ạ}',
  '{Mình đang quan tâm, tư vấn giúp mình nhé|Cho mình xin thêm thông tin chi tiết với}',
  '{Đã trải nghiệm thấy cực ổn|Cảm ơn bạn đã chia sẻ!}',
]);
const lineTurn = ref<SeedingCommentStrategy>('unique_round_robin');
const autoJoin = ref(true);
const typing = ref(true);
const min = ref(25);
const max = ref(60);
const mix = ref(true);
const sending = ref(false);

// Trang
const search = ref('');
const sel = ref('');
const pane = ref(false);
const panel = ref<'' | 'nicks' | 'lines'>('');
/** Câu đang sửa trong ô soạn, -1 là thêm câu mới */
const editing = ref(-1);
const typed = ref('');
const bulk = ref('');
const area = ref<HTMLTextAreaElement | null>(null);

const info = computed(() => readTelegramLink(link.value));
const reacts = computed(() => mode.value !== 'comment');
const comments = computed(() => mode.value !== 'react');
const run = computed(() => store.campaigns.find((c) => c.id === sel.value) || null);
const nickName = (id: string): string => accounts.getAccountById(id)?.nick || 'Nick đã xoá';

const rows = computed<PickRow[]>(() =>
  accounts.orderedAccounts.map((a) => {
    const state = telegramNickState(a);
    return {
      ...state,
      sub: state.off ? state.sub : a.username ? `@${a.username}` : 'Đang chạy',
      id: a.id,
      name: a.nick,
      count: 0,
      acc: a,
    };
  })
);
const flip = (id: string): void => {
  nicks.value = nicks.value.includes(id)
    ? nicks.value.filter((x) => x !== id)
    : [...nicks.value, id];
};
const allLive = computed(
  () =>
    accounts.onlineAccounts.length > 0 &&
    accounts.onlineAccounts.every((a) => nicks.value.includes(a.id))
);
function pickLive(): void {
  nicks.value = accounts.onlineAccounts.map((a) => a.id);
}
const railPicked = computed({
  get: () => '',
  set: (id: string) => {
    if (id !== 'live') flip(id);
    else if (allLive.value) nicks.value = [];
    else pickLive();
  },
});

const shown = computed(() => {
  const q = foldText(search.value.trim());
  return store.campaigns.filter((c) => foldText(`${c.name} ${c.linkUrl}`).includes(q));
});
// Dán link vào ô tìm thì mở luôn đợt mới với link đó
watch(search, (s) => {
  const found = /t(?:elegram)?\.(?:me|dog)\//i.test(s) ? readTelegramLink(s) : null;
  if (!found?.ok) return;
  link.value = s.trim();
  search.value = '';
  openNew();
});
const isLive = (c: SeedingCampaignDoc): boolean => c.status === 'running' || c.status === 'paused';
const doneOf = (c: SeedingCampaignDoc): number => c.items.filter((i) => i.status === 'done').length;
function subOf(c: SeedingCampaignDoc): string {
  if (c.status === 'paused') return 'Tạm dừng';
  const what = { both: 'thả tim và bình luận', react: 'thả tim', comment: 'bình luận' }[
    c.actionMode
  ];
  if (c.status === 'running') return what[0]!.toUpperCase() + what.slice(1);
  const failed = c.items.filter((i) => i.status === 'failed').length;
  return `${doneOf(c)} nick ${what}${failed ? `, ${failed} nick lỗi` : ''}`;
}

function openNew(): void {
  sel.value = '';
  pane.value = true;
}
function open(id: string): void {
  sel.value = id;
  pane.value = true;
}
function back(): void {
  sel.value = '';
  pane.value = false;
}
function again(c: SeedingCampaignDoc): void {
  link.value = c.linkUrl;
  invite.value = c.inviteLink || '';
  nicks.value = c.accountIds.filter((id) => accounts.getAccountById(id));
  mode.value = c.actionMode;
  if (c.reactionEmojis?.length) emojis.value = [...c.reactionEmojis];
  emojiTurn.value = c.reactionStrategy;
  if (c.comments?.length) lines.value = [...c.comments];
  lineTurn.value = c.commentStrategy;
  autoJoin.value = c.autoJoin;
  typing.value = c.simulateTyping;
  min.value = c.delayMinSec;
  max.value = c.delayMaxSec;
  mix.value = c.shuffleAccounts;
  openNew();
}
async function clearDone(): Promise<void> {
  try {
    await store.clearHistory(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function flipEmoji(e: string): void {
  if (!emojis.value.includes(e)) emojis.value = [...emojis.value, e];
  else if (emojis.value.length > 1) emojis.value = emojis.value.filter((x) => x !== e);
}
const EMOJI_TURN: Record<SeedingReactionStrategy, string> = {
  random: 'Mỗi nick một cái ngẫu nhiên',
  round_robin: 'Các nick thả lần lượt từng cái',
  fixed: 'Nick nào cũng thả cái đầu tiên',
};
function nextEmojiTurn(): void {
  const all = Object.keys(EMOJI_TURN) as SeedingReactionStrategy[];
  emojiTurn.value = all[(all.indexOf(emojiTurn.value) + 1) % all.length]!;
}

/** Câu nào nick nào nói, chỉ biết trước khi chia lần lượt và không xáo thứ tự */
function whoSays(i: number): string {
  const n = nicks.value.length;
  if (!n) return '';
  if (lineTurn.value === 'random') return 'Chọn ngẫu nhiên';
  const count = Math.floor(n / lines.value.length) + (i < n % lines.value.length ? 1 : 0);
  return count ? `${count} nick dùng câu này` : 'Dư câu, chưa dùng tới';
}
const saysOf = (line: string): string =>
  expandSpin(line, { html: true, pick: () => 0 }).replace(/<[^>]+>/g, '');
const spins = (line: string): number => (line.match(/\{[^{}]*\|[^{}]*\}/g) ? 1 : 0);

function edit(i: number): void {
  editing.value = i;
  typed.value = lines.value[i] || '';
  area.value?.focus();
}
function putLine(): void {
  const text = typed.value.replace(/\s*\n\s*/g, ' ').trim();
  if (editing.value >= 0) {
    if (text) lines.value[editing.value] = text;
    else lines.value.splice(editing.value, 1);
  } else if (text) lines.value.push(text);
  editing.value = -1;
  typed.value = '';
}
function dropLine(i: number): void {
  lines.value.splice(i, 1);
  if (editing.value === i) {
    editing.value = -1;
    typed.value = '';
  } else if (editing.value > i) editing.value--;
}
function openBulk(): void {
  bulk.value = lines.value.join('\n');
  panel.value = 'lines';
}
function saveBulk(): void {
  lines.value = bulk.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  editing.value = -1;
  typed.value = '';
  panel.value = '';
}

const pace = computed(() => `Nghỉ ${min.value} tới ${max.value} giây`);
async function go(): Promise<void> {
  if (typed.value.trim()) putLine();
  if (!info.value?.ok) {
    toast.error(info.value ? info.value.label : 'Dán link bài viết trước đã.');
    return;
  }
  if (!nicks.value.length) {
    toast.error('Chưa chọn nick nào.');
    if (!layout.isDesktop) panel.value = 'nicks';
    return;
  }
  if (comments.value && !lines.value.length) {
    toast.error('Chưa có câu bình luận nào.');
    return;
  }
  const low = Math.max(5, Number(min.value) || 25);
  sending.value = true;
  try {
    const made = await store.createCampaign({
      name: name.value.trim() || undefined,
      linkUrl: link.value.trim(),
      inviteLink: info.value.isPrivate ? invite.value.trim() || undefined : undefined,
      accountIds: nicks.value,
      actionMode: mode.value,
      reactionEmojis: emojis.value,
      reactionStrategy: emojiTurn.value,
      comments: lines.value,
      commentStrategy: lineTurn.value,
      autoJoin: autoJoin.value,
      simulateTyping: typing.value,
      delayMinSec: low,
      delayMaxSec: Math.max(low, Number(max.value) || 60),
      shuffleAccounts: mix.value,
      autoStart: true,
    });
    toast.success(`${nicks.value.length} nick đang bắt đầu.`);
    name.value = '';
    if (made?.id) open(made.id);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <PageColumns :open="pane">
    <template #rail>
      <PageRail
        v-model="railPicked"
        title="Nick Telegram"
        add-to="/accounts"
        :rows="rows"
        :top="{
          id: 'live',
          name: allLive ? 'Bỏ chọn hết' : 'Chọn nick đang chạy',
          short: 'Đang chạy',
          sub: nicks.length ? `${nicks.length} nick đang chọn` : 'Chưa chọn nick nào',
          icon: UserCheck,
        }"
        sortable
      >
        <template #end="{ id }">
          <NickTick
            v-if="id !== 'live'"
            :on="nicks.includes(id)"
            :label="`Dùng nick ${nickName(id)}`"
            @flip="flip(id)"
          />
        </template>
      </PageRail>
    </template>

    <template #list>
      <ListPane
        v-model:search="search"
        title="Thả tim, bình luận"
        :sub="store.campaigns.length ? `${store.campaigns.length} đợt` : 'Chưa có đợt nào'"
        rail
        placeholder="Tìm đợt, hoặc dán link bài viết"
      >
        <template #lead>
          <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
        </template>
        <template #actions>
          <button
            type="button"
            class="icon-btn"
            title="Đợt mới"
            aria-label="Đợt mới"
            @click="openNew"
          >
            <Plus class="h-5 w-5" />
          </button>
        </template>
        <ListRow
          title="Đợt mới"
          :sub="info?.ok ? info.label : 'Dán link rồi chọn nick'"
          :icon="Heart"
          :on="!run"
          @click="openNew"
        />
        <div v-if="store.campaigns.length" class="flex items-center px-2.5 pt-3 pb-1">
          <h2 class="flex-1 text-xs font-semibold text-[#93a3b4]">Các đợt đã chạy</h2>
          <button
            v-if="store.campaigns.some((c) => !isLive(c))"
            type="button"
            class="cursor-pointer text-xs font-semibold text-(--chat-tick) hover:underline"
            @click="clearDone"
          >
            Dọn đợt đã xong
          </button>
        </div>
        <ListRow
          v-for="c in shown"
          :key="c.id"
          :title="c.name"
          :sub="subOf(c)"
          :sub-tone="c.status === 'paused' ? 'wait' : 'dim'"
          :right="isLive(c) ? `${doneOf(c)}/${c.items.length}` : shortDay(c.createdAt)"
          :icon="c.status === 'running' ? Heart : c.status === 'paused' ? Pause : Check"
          :tone="c.status === 'running' ? 'good' : c.status === 'paused' ? 'wait' : 'mute'"
          :progress="isLive(c) ? (doneOf(c) / Math.max(1, c.items.length)) * 100 : null"
          :on="run?.id === c.id"
          @click="open(c.id)"
        />
        <p v-if="search && !shown.length" class="px-5 py-8 text-center text-sm text-slate-400">
          Không có đợt nào khớp.
        </p>
      </ListPane>
    </template>

    <SeedingRun v-if="run" :key="run.id" :run="run" @back="back" @again="again(run)" />
    <template v-else>
      <PageHead
        title="Đợt mới"
        :sub="nicks.length ? `Dùng ${nicks.length} nick` : 'Chưa chọn nick nào'"
        back
        @back="pane = false"
      >
        <template #lead>
          <span class="rail-all"><Heart class="h-1/2 w-1/2" /></span>
        </template>
      </PageHead>
      <div class="shrink-0 space-y-2 border-b border-black/30 bg-[#17212b] px-4 py-2.5 text-[13px]">
        <input
          v-model="link"
          type="url"
          class="field"
          placeholder="Dán link bài viết, Story hoặc link nhóm"
          aria-label="Link bài viết"
        />
        <p v-if="info && !info.ok" class="px-1 text-[#ffb4a8]" role="alert">{{ info.label }}</p>
        <p v-else-if="info?.latest" class="px-1 text-slate-400">
          Link này không kèm bài nào, app sẽ dùng bài mới nhất trong nhóm.
        </p>
        <template v-else-if="info?.isPrivate">
          <p class="px-1 text-slate-400">
            Nhóm kín: nick chưa ở trong nhóm thì cần thêm link mời để tự vào.
          </p>
          <input
            v-model="invite"
            type="url"
            class="field"
            placeholder="Link mời vào nhóm, không bắt buộc"
            aria-label="Link mời vào nhóm"
          />
        </template>
        <div class="no-scrollbar flex gap-1.5 overflow-x-auto">
          <button
            v-for="m in MODES"
            :key="m.id"
            type="button"
            class="chip"
            :class="mode === m.id ? 'is-on' : ''"
            :aria-pressed="mode === m.id"
            @click="mode = m.id"
          >
            {{ m.label }}
          </button>
        </div>
      </div>

      <ChatStage>
        <p v-if="!info?.ok" class="m-auto max-w-xs text-center text-sm text-slate-400">
          Dán link bài viết ở ô trên. Trong Telegram, bấm vào bài rồi chọn Sao chép liên kết.
        </p>
        <PostCard
          v-else
          :label="info.label"
          :link="link.trim()"
          :hearts="reacts ? emojis.map((icon) => ({ icon })) : []"
        />
        <template v-if="comments">
          <div v-for="(l, i) in lines" :key="i" class="flex items-end gap-1.5">
            <StageBubble
              side="other"
              press
              class="max-w-[min(460px,88%)] min-w-0 [&>div]:max-w-none"
              :on="editing === i"
              :name="`Câu ${i + 1}`"
              :time="whoSays(i)"
              :tag="spins(l) ? 'có nhiều cách nói' : ''"
              @click="edit(i)"
            >
              <p class="break-words">{{ saysOf(l) }}</p>
            </StageBubble>
            <button
              type="button"
              class="icon-btn"
              :title="`Bỏ câu ${i + 1}`"
              :aria-label="`Bỏ câu ${i + 1}`"
              @click="dropLine(i)"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </template>
      </ChatStage>

      <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
        <div v-if="reacts" class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div class="no-scrollbar flex min-w-0 gap-1 overflow-x-auto">
            <button
              v-for="e in EMOJIS"
              :key="e"
              type="button"
              class="flex h-9 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-lg transition"
              :class="
                emojis.includes(e)
                  ? 'bg-(--chat-own) ring-1 ring-(--chat-tick) ring-inset'
                  : 'bg-white/5 opacity-70 hover:opacity-100'
              "
              :aria-pressed="emojis.includes(e)"
              :aria-label="`Thả ${e}`"
              @click="flipEmoji(e)"
            >
              {{ e }}
            </button>
          </div>
          <button
            type="button"
            class="cursor-pointer text-[13px] text-slate-400 underline decoration-dotted underline-offset-4 hover:text-white lg:ml-auto"
            title="Bấm để đổi"
            @click="nextEmojiTurn"
          >
            {{ EMOJI_TURN[emojiTurn] }}
          </button>
        </div>
        <div v-if="comments" class="flex items-end gap-1">
          <textarea
            ref="area"
            v-model="typed"
            rows="1"
            data-spin="many"
            data-spin-html
            data-spin-line
            aria-label="Câu bình luận"
            :placeholder="editing >= 0 ? `Sửa câu ${editing + 1}` : 'Thêm một câu bình luận'"
            class="block max-h-32 min-h-[44px] min-w-0 flex-1 resize-none rounded-[22px] bg-[#0e1621] px-4 py-2.5 text-base leading-normal text-slate-100 ring-(--chat-accent) outline-none placeholder:text-[#7f8fa0] focus:ring-1 lg:text-sm"
            style="field-sizing: content"
            @keydown.enter.exact.prevent="putLine"
          />
          <button
            type="button"
            class="icon-btn my-1"
            :title="editing >= 0 ? 'Lưu câu này' : 'Thêm câu này'"
            :aria-label="editing >= 0 ? 'Lưu câu này' : 'Thêm câu này'"
            :disabled="editing < 0 && !typed.trim()"
            @click="putLine"
          >
            <Check v-if="editing >= 0" class="h-5 w-5" />
            <Plus v-else class="h-5 w-5" />
          </button>
          <button
            type="button"
            class="icon-btn my-1"
            title="Dán nhiều câu một lúc"
            aria-label="Dán nhiều câu một lúc"
            @click="openBulk"
          >
            <ListPlus class="h-5 w-5" />
          </button>
        </div>
        <div class="flex items-center gap-1.5 max-lg:flex-wrap">
          <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full [&>*]:shrink-0">
            <button
              v-if="!layout.isDesktop || layout.accountRailHidden"
              type="button"
              class="chip"
              @click="panel = 'nicks'"
            >
              <UserCheck class="h-3.5 w-3.5" />
              {{ nicks.length ? `${nicks.length} nick` : 'Chọn nick' }}
            </button>
            <button
              v-if="comments"
              type="button"
              class="chip"
              title="Bấm để đổi"
              @click="lineTurn = lineTurn === 'random' ? 'unique_round_robin' : 'random'"
            >
              <MessageCircle class="h-3.5 w-3.5" />
              {{ lineTurn === 'random' ? 'Câu ngẫu nhiên' : 'Mỗi nick một câu' }}
            </button>
            <ChipPop
              :label="pace"
              :icon="Timer"
              title="Nghỉ giữa hai nick và cách làm cho tự nhiên"
            >
              <h3 class="mb-2 font-bold text-white">Nghỉ giữa hai nick</h3>
              <div class="grid grid-cols-2 gap-3">
                <label>
                  <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
                  <input v-model.number="min" type="number" min="5" max="3600" class="field" />
                </label>
                <label>
                  <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
                  <input v-model.number="max" type="number" min="5" max="3600" class="field" />
                </label>
              </div>
              <div class="mt-3 flex items-center justify-between gap-3">
                <span>Xáo thứ tự nick</span>
                <SwitchToggle v-model="mix" small label="Xáo thứ tự nick" />
              </div>
              <div class="mt-3 flex items-center justify-between gap-3">
                <span>Chưa ở trong nhóm thì tự vào</span>
                <SwitchToggle v-model="autoJoin" small label="Chưa ở trong nhóm thì tự vào" />
              </div>
              <div class="mt-3 flex items-center justify-between gap-3">
                <span>Hiện "đang nhập" vài giây trước khi gửi</span>
                <SwitchToggle v-model="typing" small label="Hiện đang nhập trước khi gửi" />
              </div>
              <label class="mt-3 block">
                <span class="mb-1.5 block text-[13px] text-slate-400">Tên đợt, không bắt buộc</span>
                <input v-model="name" type="text" class="field" placeholder="Ví dụ Kho áo khoác" />
              </label>
            </ChipPop>
          </div>
          <button
            type="button"
            class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
            :disabled="sending"
            @click="go"
          >
            <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
            <Play v-else class="h-4 w-4" />
            {{ nicks.length ? `Chạy ${nicks.length} nick` : 'Chạy' }}
          </button>
        </div>
      </footer>
    </template>

    <NicksPanel
      v-if="panel === 'nicks'"
      :rows="rows"
      :picked="nicks"
      @close="panel = ''"
      @toggle="flip"
      @ready="pickLive"
      @none="nicks = []"
    />
    <SidePanel
      v-else-if="panel === 'lines'"
      title="Các câu bình luận"
      sub="Mỗi dòng là một câu"
      @close="panel = ''"
    >
      <textarea
        v-model="bulk"
        data-spin="many"
        data-spin-html
        data-spin-line
        class="field min-h-[50dvh] resize-none leading-relaxed"
        aria-label="Các câu bình luận, mỗi dòng một câu"
        placeholder="Mỗi dòng một câu"
      />
      <p class="mt-2 text-[13px] text-slate-400">
        Viết {câu này|câu kia} thì mỗi nick chọn một cách nói.
      </p>
      <template #foot>
        <button type="button" class="pbtn is-main w-full" @click="saveBulk">Lưu các câu này</button>
      </template>
    </SidePanel>
  </PageColumns>
</template>

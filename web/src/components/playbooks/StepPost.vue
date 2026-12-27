<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Clock, FileText, Plus, Repeat, Send, Users, X } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import SchedulePanel from '@/components/composer/SchedulePanel.vue';
import TargetList from '@/components/composer/TargetList.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import TemplatePanel from '@/components/composer/TemplatePanel.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { CampaignTarget, PlaybookPostTarget, PlaybookStepDef, PostTemplateDoc } from '@/types';
import {
  cloneScriptPost,
  createEmptyScriptPost,
  draftHasContent,
  postItemHasContent,
  sayWhen,
  type ComposerDraftConfig,
} from '@/utils/composerDraft';
import { nickPost, readPost, saveSharedPost, sharedPost, writePost } from '@/utils/playbookPost';
import { getTelegramCharLimit, sentLength } from '@/utils/telegramFormat';

/** Việc "Đăng bài vào nhóm": chọn nhóm, soạn bài, chọn giờ, giống trang Đăng bài */
const props = defineProps<{
  step: PlaybookStepDef;
  /** Đang sửa riêng cho một nick của đợt đang chạy */
  own?: string;
}>();
const accounts = useAccountsStore();
const panel = ref<'' | 'groups' | 'time' | 'templates'>('');
const c = computed(() => props.step.config);
const nick = ref(
  props.own ||
    c.value.postTargets?.find((t) => accounts.getAccountById(t.accountId || ''))?.accountId ||
    accounts.onlineAccounts[0]?.id ||
    accounts.orderedAccounts[0]?.id ||
    ''
);
watch(nick, (id) => id && accounts.watchDialogs(id), { immediate: true });

const perNick = computed({
  get: () => !props.own && c.value.postContentMode === 'per_account',
  set: (on: boolean) => {
    c.value.postContentMode = on ? 'per_account' : 'shared';
    load();
  },
});
const hasOwn = (id: string): boolean => {
  const o = c.value.postPerAccountContent?.[id];
  return Boolean(o && draftHasContent(readPost(o)));
};

// Bản nháp đổi thì ghi ngay vào việc
const draft = reactive<ComposerDraftConfig>(readPost(sharedPost(c.value)));
let quiet = '';
function load(): void {
  Object.assign(
    draft,
    readPost(perNick.value ? nickPost(c.value, nick.value) : sharedPost(c.value))
  );
  quiet = JSON.stringify(draft);
}
load();
watch(
  draft,
  () => {
    const said = JSON.stringify({ ...draft, activePostIndex: 0 });
    if (said === JSON.stringify({ ...JSON.parse(quiet), activePostIndex: 0 })) return;
    quiet = JSON.stringify(draft);
    if (!perNick.value) return saveSharedPost(c.value, draft);
    const all = (c.value.postPerAccountContent ||= {});
    const chats = all[nick.value]?.targetChats;
    if (draftHasContent(draft) || chats?.length) {
      all[nick.value] = { ...all[nick.value], ...writePost(draft) };
    } else delete all[nick.value];
  },
  { deep: true }
);
function pickNick(id: string): void {
  nick.value = id;
  if (perNick.value) load();
}
function copyShared(): void {
  const all = (c.value.postPerAccountContent ||= {});
  all[nick.value] = { ...all[nick.value], ...writePost(readPost(sharedPost(c.value))) };
  load();
}
function dropOwn(): void {
  if (c.value.postPerAccountContent) delete c.value.postPerAccountContent[nick.value];
  load();
}

const post = computed(
  () => draft.posts[Math.min(draft.activePostIndex, draft.posts.length - 1)] || draft.posts[0]!
);
function addPost(): void {
  draft.posts.push(createEmptyScriptPost());
  draft.activePostIndex = draft.posts.length - 1;
}
function dropPost(i: number): void {
  draft.posts.splice(i, 1);
  draft.activePostIndex = Math.max(0, i - 1);
}
function loadTemplate(tpl: PostTemplateDoc, append: boolean): void {
  const posts = tpl.scriptPosts?.length
    ? tpl.scriptPosts.map((p) => cloneScriptPost(p, true))
    : [
        {
          ...createEmptyScriptPost(),
          html: tpl.html,
          attachments: [...(tpl.attachments || [])],
          linkPreview: tpl.linkPreview !== false,
          silent: Boolean(tpl.silent),
          invertMedia: Boolean(tpl.invertMedia),
        },
      ];
  draft.posts = append ? [...draft.posts.filter(postItemHasContent), ...posts] : posts;
  draft.activePostIndex = append ? draft.posts.length - posts.length : 0;
  panel.value = '';
}

// Nhóm
const allSame = computed({
  get: () => Boolean(c.value.postTargetsApplyToAllAccounts),
  set: (on: boolean) => (c.value.postTargetsApplyToAllAccounts = on),
});
const ownerOf = (t: PlaybookPostTarget): string => props.own || t.accountId || nick.value;
const mine = (t: PlaybookPostTarget): boolean =>
  !props.own || allSame.value || !t.accountId || t.accountId === props.own;
const targets = computed<CampaignTarget[]>(() => {
  const seen = new Set<string>();
  return (c.value.postTargets || []).filter(mine).flatMap((t) => {
    const key = `${ownerOf(t)}|${t.chatId}|${t.topMsgId ?? ''}`;
    if (!t.chatId || seen.has(key)) return [];
    seen.add(key);
    return [
      {
        accountId: ownerOf(t),
        chatId: t.chatId,
        chatTitle: t.chatTitle || t.chatId,
        topMsgId: t.topMsgId ?? null,
        topicTitle: t.topicTitle ?? null,
      },
    ];
  });
});
const same = (t: PlaybookPostTarget, x: CampaignTarget): boolean =>
  mine(t) &&
  t.chatId === x.chatId &&
  (t.topMsgId ?? null) === (x.topMsgId ?? null) &&
  ownerOf(t) === x.accountId;
function keep(fn: (t: PlaybookPostTarget) => boolean): void {
  c.value.postTargets = (c.value.postTargets || []).filter(fn);
}
function add(list: CampaignTarget[]): void {
  const now = c.value.postTargets || [];
  c.value.postTargets = [
    ...now,
    ...list
      .filter((x) => !now.some((t) => same(t, x)))
      .map((x) => ({
        accountId: props.own || x.accountId,
        chatId: x.chatId,
        chatTitle: x.chatTitle,
        topMsgId: x.topMsgId ?? null,
        topicTitle: x.topicTitle ?? null,
      })),
  ];
}
function toggle(x: CampaignTarget): void {
  if ((c.value.postTargets || []).some((t) => same(t, x))) keep((t) => !same(t, x));
  else add([x]);
}
const typed = computed({
  get: () =>
    (
      (perNick.value
        ? c.value.postPerAccountContent?.[nick.value]?.targetChats
        : c.value.postTargetChats) || []
    ).join('\n'),
  set: (raw: string) => {
    const list = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!perNick.value) return void (c.value.postTargetChats = list);
    const all = (c.value.postPerAccountContent ||= {});
    all[nick.value] = { ...all[nick.value], targetChats: list };
  },
});
const typedCount = computed(() => typed.value.split('\n').filter(Boolean).length);
const groups = computed(() => targets.value.length + typedCount.value);
const countOf = (id: string): number => targets.value.filter((t) => t.accountId === id).length;

const sender = computed(
  () =>
    accounts.getAccountById(
      props.own || (perNick.value ? nick.value : targets.value[0]?.accountId) || nick.value
    ) || null
);
const over = computed(() => {
  const limit = getTelegramCharLimit(
    post.value.attachments.length > 0,
    Boolean(sender.value?.isPremium)
  );
  const n = sentLength(post.value.html);
  return n > limit ? `Bài dài ${n} ký tự, Telegram chỉ cho ${limit}.` : '';
});
const when = computed(() => sayWhen(draft));
const pace = computed(() =>
  draft.nowDelayMaxSec
    ? `Nghỉ ${draft.nowDelayMinSec} tới ${draft.nowDelayMaxSec} giây`
    : 'Đăng liền nhau'
);
function setMode(mode: ComposerDraftConfig['dispatchMode']): void {
  draft.dispatchMode = mode;
  if (mode !== 'now') panel.value = 'time';
}
</script>

<template>
  <div class="shrink-0 space-y-2 border-b border-black/30 bg-[#17212b] px-4 py-2.5 text-[13px]">
    <div v-if="perNick" class="no-scrollbar flex gap-1.5 overflow-x-auto">
      <button
        v-for="a in accounts.orderedAccounts"
        :key="a.id"
        type="button"
        class="chip"
        :class="a.id === nick ? 'is-on' : ''"
        @click="pickNick(a.id)"
      >
        <span class="h-2 w-2 rounded-full" :class="hasOwn(a.id) ? 'bg-[#4dcd7e]' : 'bg-white/30'" />
        {{ a.nick }}
      </button>
    </div>
    <div class="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        class="chip"
        :class="groups ? 'is-on' : '!text-[#ffc857]'"
        @click="panel = 'groups'"
      >
        <Users class="h-3.5 w-3.5" /> {{ groups ? `${groups} nhóm` : 'Chọn nhóm' }}
      </button>
      <template v-if="draft.posts.length > 1">
        <span
          v-for="(p, i) in draft.posts"
          :key="p.id"
          class="chip !gap-0 !px-0"
          :class="post.id === p.id ? 'is-on' : ''"
        >
          <button
            type="button"
            class="h-full max-w-40 cursor-pointer truncate px-3"
            :aria-pressed="post.id === p.id"
            @click="draft.activePostIndex = i"
          >
            {{ p.label?.trim() || `Bài ${i + 1}` }}
          </button>
          <button
            v-if="post.id === p.id"
            type="button"
            class="-ml-1.5 h-full cursor-pointer pr-2.5 opacity-80 hover:opacity-100"
            :aria-label="`Xoá bài ${i + 1}`"
            @click="dropPost(i)"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </span>
      </template>
      <button
        type="button"
        class="chip"
        title="Nhiều bài thì mỗi nhóm hoặc mỗi giờ đăng một bài khác nhau"
        @click="addPost"
      >
        <Plus class="h-3.5 w-3.5" /> Thêm bài
      </button>
      <button type="button" class="chip" @click="panel = 'templates'">
        <FileText class="h-3.5 w-3.5" /> Bài mẫu
      </button>
      <label v-if="!own" class="ml-auto flex cursor-pointer items-center gap-2 text-slate-300">
        Mỗi nick một bài riêng
        <SwitchToggle v-model="perNick" small label="Mỗi nick một bài riêng" />
      </label>
    </div>
    <div
      v-if="perNick || draft.posts.length > 1"
      class="flex flex-wrap items-center gap-x-4 gap-y-1.5 [&>button]:cursor-pointer [&>button]:text-slate-400 [&>button]:underline [&>button]:decoration-dotted [&>button]:underline-offset-4 [&>button]:hover:text-white"
    >
      <button
        v-if="draft.posts.length > 1"
        type="button"
        title="Bấm để đổi"
        @click="
          draft.scriptRotationMode =
            draft.scriptRotationMode === 'random' ? 'round_robin' : 'random'
        "
      >
        {{
          draft.scriptRotationMode === 'random' ? 'Chọn bài ngẫu nhiên' : 'Đăng lần lượt từng bài'
        }}
      </button>
      <template v-if="perNick">
        <button
          type="button"
          title="Bấm để đổi"
          @click="
            c.postPerAccountFallback = c.postPerAccountFallback === 'skip' ? 'shared' : 'skip'
          "
        >
          {{
            c.postPerAccountFallback === 'skip'
              ? 'Nick chưa có bài riêng thì bỏ qua'
              : 'Nick chưa có bài riêng thì đăng bài chung'
          }}
        </button>
        <button type="button" @click="copyShared">Chép từ bài chung</button>
        <button v-if="hasOwn(nick)" type="button" @click="dropOwn">Bỏ bài riêng này</button>
      </template>
    </div>
  </div>

  <ChatStage :note="postItemHasContent(post) ? 'Bài sẽ hiện trong nhóm như thế này' : ''">
    <p v-if="!postItemHasContent(post)" class="m-auto max-w-xs text-center text-sm text-slate-400">
      Gõ bài hoặc thêm ảnh ở ô bên dưới, bài sẽ hiện ở đây.
    </p>
    <TelegramBubble
      v-else
      :html="post.html"
      :files="post.attachments"
      :invert="post.invertMedia"
      :time="when"
      :tag="post.silent ? 'không báo chuông' : ''"
      :group="targets[0]?.chatTitle"
    >
      <template v-if="sender" #avatar>
        <TelegramAvatar
          :account-id="sender.id"
          entity-id="me"
          :has-photo="sender.hasPhoto"
          :name="sender.nick"
          :fallback-color="sender.color"
          size="rail"
        />
      </template>
    </TelegramBubble>
  </ChatStage>

  <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
    <TelegramEditor
      :key="`${perNick ? nick : 'chung'}_${post.id}`"
      v-model="post.html"
      v-model:attachments="post.attachments"
      v-model:link-preview="post.linkPreview"
      v-model:silent="post.silent"
      v-model:invert-media="post.invertMedia"
      bar
      :is-premium="Boolean(sender?.isPremium)"
      placeholder="Viết bài đăng"
    />
    <div class="no-scrollbar flex gap-1.5 overflow-x-auto">
      <button
        type="button"
        class="chip"
        :class="draft.dispatchMode === 'now' ? 'is-on' : ''"
        @click="setMode('now')"
      >
        <Send class="h-3.5 w-3.5" /> Đăng ngay
      </button>
      <button
        type="button"
        class="chip"
        :class="draft.dispatchMode === 'native_schedule' ? 'is-on' : ''"
        @click="setMode('native_schedule')"
      >
        <Clock class="h-3.5 w-3.5" />
        {{ draft.dispatchMode === 'native_schedule' ? when : 'Hẹn giờ' }}
      </button>
      <button
        type="button"
        class="chip"
        :class="draft.dispatchMode === 'recurring_campaign' ? 'is-on' : ''"
        @click="setMode('recurring_campaign')"
      >
        <Repeat class="h-3.5 w-3.5" />
        {{ draft.dispatchMode === 'recurring_campaign' ? when : 'Lặp lại' }}
      </button>
      <button
        v-if="draft.dispatchMode === 'now'"
        type="button"
        class="chip"
        title="Nghỉ giữa hai nhóm để khỏi bị Telegram chặn"
        @click="panel = 'time'"
      >
        {{ pace }}
      </button>
    </div>
    <p v-if="over" class="!mt-1.5 text-xs text-[#ffb4a8]">{{ over }}</p>
  </footer>

  <SidePanel
    v-if="panel === 'groups'"
    title="Đăng vào nhóm nào"
    :sub="groups ? `Đang chọn ${groups} nhóm` : 'Chưa chọn nhóm nào'"
    @close="panel = ''"
  >
    <div class="-m-4 flex h-[calc(100%+2rem)] flex-col">
      <div
        v-if="!own"
        class="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-black/30 px-3 py-2.5"
      >
        <button
          v-for="a in accounts.orderedAccounts"
          :key="a.id"
          type="button"
          class="chip"
          :class="a.id === nick ? 'is-on' : ''"
          @click="pickNick(a.id)"
        >
          {{ a.nick }}
          <span v-if="countOf(a.id)" class="tabular-nums opacity-80">{{ countOf(a.id) }}</span>
        </button>
      </div>
      <TargetList
        class="min-h-0 flex-1"
        :selected-account-id="nick"
        :targets="targets"
        embedded
        @toggle-target="toggle"
        @add-targets="add"
        @remove-target="(x) => keep((t) => !same(t, x))"
        @clear-account-targets="(id) => keep((t) => !mine(t) || ownerOf(t) !== id)"
        @clear-all-targets="keep((t) => !mine(t))"
      />
      <div class="shrink-0 space-y-2.5 border-t border-black/30 px-4 py-3 text-[13px]">
        <div v-if="!own && !perNick" class="flex items-center justify-between gap-3">
          <span>Nick nào cũng đăng vào tất cả nhóm đã chọn</span>
          <SwitchToggle v-model="allSame" small label="Nick nào cũng đăng vào tất cả nhóm" />
        </div>
        <details>
          <summary class="cursor-pointer text-slate-400 hover:text-white">
            Gõ tay tên nhóm{{ typedCount ? ` (${typedCount})` : '' }}
          </summary>
          <textarea
            v-model.lazy="typed"
            rows="3"
            class="field mt-2 resize-none"
            aria-label="Tên nhóm gõ tay, mỗi dòng một nhóm"
            placeholder="Mỗi dòng một nhóm, ví dụ @tennhom"
          />
        </details>
      </div>
    </div>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="panel = ''">Xong</button>
    </template>
  </SidePanel>
  <SchedulePanel
    v-else-if="panel === 'time'"
    :draft="draft"
    :groups="groups"
    :sub="perNick ? `Riêng cho ${accounts.getAccountById(nick)?.nick || ''}` : when"
    by-worker
    @close="panel = ''"
  />
  <TemplatePanel
    v-else-if="panel === 'templates'"
    :draft="draft"
    :nick="sender"
    @close="panel = ''"
    @load="loadTemplate"
  />
</template>

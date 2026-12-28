<script lang="ts">
import type { MediaAttachment } from '@/types';

/** Câu đang gõ dở của từng tin, đổi qua tin khác rồi quay lại vẫn còn */
const drafts = new Map<string, { html: string; files: MediaAttachment[] }>();
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  CornerUpRight,
  ExternalLink,
  Loader2,
  SendHorizontal,
  Trash2,
  UserRound,
  Users,
  Zap,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import MarkedText from '@/components/monitor/MarkedText.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageHead from '@/components/page/PageHead.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import StageBubble from '@/components/page/StageBubble.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc, KeywordHitDoc, MessageDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { mediaName, rememberSent } from '@/utils/hitText';
import type { MoreItem } from '@/utils/moreMenu';
import { extractPlainText, renderTelegramHtmlSafe } from '@/utils/telegramFormat';
import { formatShortTime } from '@/utils/time';

/** Tin bắt được nằm giữa các tin khác trong nhóm, trả lời ngay bên dưới */
const props = defineProps<{ hit: KeywordHitDoc }>();
const emit = defineEmits<{ back: []; open: []; profile: []; remove: [] }>();

const router = useRouter();
const accounts = useAccountsStore();
const inbox = useInboxStore();
const toast = useToastStore();

const canDm = Boolean(props.hit.senderId || props.hit.senderUsername);
const mode = ref<'dm' | 'group'>(canDm ? 'dm' : 'group');
const by = ref(props.hit.accountId);
const html = ref(drafts.get(props.hit.id)?.html || '');
const files = ref<MediaAttachment[]>(drafts.get(props.hit.id)?.files || []);
const editorKey = ref(0);
const picking = ref(false);
const sending = ref(false);
const around = ref<MessageDoc[]>([]);
const loading = ref(true);
/** Tin vừa gửi từ đây: trả lời trong nhóm thì hiện bong bóng, nhắn riêng thì hiện dòng báo */
const sent = ref<Array<{ id: number; dm: string; html: string; time: string; conv: string }>>([]);
const stage = ref<HTMLElement | null>(null);

const nick = computed(() => accounts.getAccountById(by.value));
const quick = computed(() =>
  inbox.quickReplies.filter((q) => q.accountId === 'all' || q.accountId === by.value)
);
const empty = computed(() => !extractPlainText(html.value).trim() && !files.value.length);
const wrongNick = computed(
  () => mode.value === 'dm' && !props.hit.senderUsername && by.value !== props.hit.accountId
);

interface Row {
  id: number;
  name: string;
  senderId: string;
  photo: boolean;
  own: boolean;
  html: string;
  media: string;
  at: number;
}
const rows = computed<Row[]>(() => {
  const h = props.hit;
  const list = around.value
    .filter((m) => m.telegramMsgId !== h.telegramMsgId)
    .filter((m, i, all) => m.text || !m.groupedId || all[i - 1]?.groupedId !== m.groupedId)
    .map<Row>((m) => ({
      id: m.telegramMsgId,
      name: m.senderName,
      senderId: m.senderId || '',
      photo: m.senderHasPhoto !== false,
      own: m.isOutgoing,
      html: renderTelegramHtmlSafe(m.html || ''),
      media: mediaName(m.mediaKind),
      at: m.createdAt,
    }));
  list.push({
    id: h.telegramMsgId,
    name: h.senderName,
    senderId: h.senderId || '',
    photo: h.senderHasPhoto !== false,
    own: false,
    html: '',
    media: mediaName(h.mediaKind),
    at: h.createdAt,
  });
  return list.sort((a, b) => a.id - b.id);
});

const link = computed(() => {
  const { chatUsername, chatId, telegramMsgId } = props.hit;
  if (chatUsername) return `https://t.me/${chatUsername.replace(/^@/, '')}/${telegramMsgId}`;
  return /^-100\d+$/.test(chatId) ? `https://t.me/c/${chatId.slice(4)}/${telegramMsgId}` : '';
});
const menu = computed<MoreItem[]>(() => [
  ...(canDm
    ? [{ label: 'Xem hồ sơ người nhắn', icon: UserRound, run: () => emit('profile') }]
    : []),
  ...(link.value
    ? [
        {
          label: 'Mở trong ứng dụng Telegram',
          icon: ExternalLink,
          run: () => void window.open(link.value, '_blank', 'noopener'),
        },
      ]
    : []),
  { label: 'Xoá tin này khỏi danh sách', icon: Trash2, run: () => emit('remove') },
]);

const toHit = (): void =>
  void nextTick(() =>
    stage.value?.querySelector('[data-hit]')?.scrollIntoView({ block: 'center' })
  );
let gone = false;
onMounted(async () => {
  toHit();
  try {
    // Lấy kiểu xem tin cũ: không ghi gì xuống máy chủ, không làm nhóm bị tính là đã đọc
    const res = await dispatchWorkerCommand<{ messages?: MessageDoc[] }>(
      'fetch_history',
      { chatId: props.hit.chatId, limit: 24, beforeMsgId: props.hit.telegramMsgId + 9 },
      props.hit.accountId,
      20_000
    );
    if (gone) return;
    around.value = res.messages || [];
    toHit();
  } catch {
    // Nick đang tắt hoặc đã rời nhóm thì vẫn còn tin bắt được
  } finally {
    loading.value = false;
  }
});
onBeforeUnmount(() => {
  gone = true;
  if (empty.value) drafts.delete(props.hit.id);
  else drafts.set(props.hit.id, { html: html.value, files: files.value });
});

function useQuick(id: string): void {
  const q = quick.value.find((x) => x.id === id);
  picking.value = false;
  if (!q) return;
  html.value = q.content || '';
  files.value = (q.attachments || []).slice(0, 10).map((a) => ({ ...a }));
  editorKey.value++;
}

async function send(): Promise<void> {
  if (empty.value || sending.value) return;
  const { hit } = props;
  const dm = mode.value === 'dm';
  const text = extractPlainText(html.value).trim();
  sending.value = true;
  try {
    let conv = `${by.value}__${hit.chatId}`;
    if (dm) {
      const res = await dispatchWorkerCommand<{
        conversationId?: string;
        conversation?: ConversationDoc;
      }>(
        'send_quick_dm',
        {
          target: hit.senderUsername ? `@${hit.senderUsername.replace(/^@/, '')}` : hit.senderId,
          sourceChatId: hit.chatId,
          sourceMsgId: hit.telegramMsgId,
          html: html.value,
          attachments: files.value,
          previewText: text || `[${files.value.length} tệp]`,
        },
        by.value,
        30_000
      );
      if (res.conversation) inbox.upsertLocalConversation(res.conversation);
      conv = res.conversationId || '';
    } else {
      await dispatchWorkerCommand(
        'send_reply',
        {
          chatId: hit.chatId,
          html: html.value,
          attachments: files.value,
          replyToMsgId: hit.telegramMsgId,
          replyPreview: hit.text.slice(0, 120),
        },
        by.value,
        30_000
      );
    }
    rememberSent(hit.id);
    sent.value.push({
      id: Date.now(),
      dm: dm ? hit.senderName : '',
      html: renderTelegramHtmlSafe(html.value) + (text ? '' : `<i>${files.value.length} tệp</i>`),
      time: formatShortTime(Date.now()),
      conv,
    });
    html.value = '';
    files.value = [];
    editorKey.value++;
    void nextTick(() => stage.value?.querySelector('[data-end]')?.scrollIntoView());
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <PageHead back @back="emit('back')">
    <template #lead>
      <TelegramAvatar
        :account-id="hit.accountId"
        :entity-id="hit.chatId"
        has-photo
        :name="hit.chatTitle"
        fallback-color="#334155"
        size="rail"
      />
    </template>
    <template #title>
      <h2 class="truncate text-[15.5px] leading-snug font-bold text-white">{{ hit.chatTitle }}</h2>
    </template>
    <template #sub>
      <p class="truncate text-xs text-[#93a3b4]">Thấy bằng {{ hit.accountNick }}</p>
    </template>
    <button type="button" class="pbtn" title="Mở nhóm ngay tại tin này" @click="emit('open')">
      <ExternalLink class="h-4 w-4" /> Mở nhóm
    </button>
    <MoreMenu :items="menu" />
  </PageHead>

  <div ref="stage" class="flex min-h-0 flex-1 flex-col">
    <ChatStage :note="loading ? 'Đang lấy các tin xung quanh...' : ''">
      <StageBubble
        v-for="m in rows"
        :key="m.id"
        :data-hit="m.id === hit.telegramMsgId || undefined"
        :side="m.own ? 'own' : 'other'"
        :name="m.own ? '' : m.name"
        :time="formatShortTime(m.at)"
        :warn="m.id === hit.telegramMsgId"
      >
        <template v-if="!m.own" #avatar>
          <TelegramAvatar
            :account-id="hit.accountId"
            :entity-id="m.senderId || hit.chatId"
            :has-photo="m.photo && Boolean(m.senderId)"
            :name="m.name"
            fallback-color="#4a5d70"
            size="rail"
          />
        </template>
        <p
          v-if="m.id === hit.telegramMsgId"
          class="mt-0.5 mb-1.5 flex w-fit max-w-full items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-slate-200"
          :title="hit.chatTitle"
        >
          <Users class="h-3.5 w-3.5 shrink-0" /><span class="truncate">{{ hit.chatTitle }}</span>
        </p>
        <p v-if="m.media" class="text-[13px] opacity-75">[{{ m.media }}]</p>
        <MarkedText
          v-if="m.id === hit.telegramMsgId"
          class="break-words whitespace-pre-wrap"
          :text="hit.text"
          :words="hit.matchedKeywords"
        />
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div v-else-if="m.html" class="tg-html break-words" v-html="m.html" />
        <button
          v-if="m.id === hit.telegramMsgId"
          type="button"
          class="mt-2 flex min-h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white/10 px-3 text-[13px] font-semibold text-(--chat-tick) hover:bg-white/15"
          @click="emit('open')"
        >
          <CornerUpRight class="h-4 w-4 shrink-0" /> Tới tin này trong nhóm
        </button>
      </StageBubble>
      <template v-for="s in sent" :key="s.id">
        <button
          v-if="s.dm"
          type="button"
          class="mx-auto cursor-pointer rounded-full bg-[#1f7a45] px-3.5 py-1.5 text-[13px] font-semibold text-white hover:brightness-110"
          @click="router.push({ path: '/inbox', query: { conv: s.conv } })"
        >
          Đã nhắn riêng {{ s.dm }} lúc {{ s.time }} · Mở cuộc trò chuyện
        </button>
        <StageBubble v-else :time="s.time" tag="đã gửi">
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div class="tg-html break-words" v-html="s.html" />
        </StageBubble>
      </template>
      <span data-end />
    </ChatStage>
  </div>

  <footer class="shrink-0 border-t border-black/30 bg-[#17212b] px-3 pt-2.5 pb-3">
    <div class="mb-2 flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        class="chip"
        :class="mode === 'group' ? 'is-on' : ''"
        @click="mode = 'group'"
      >
        Trả lời trong nhóm
      </button>
      <button
        v-if="canDm"
        type="button"
        class="chip"
        :class="mode === 'dm' ? 'is-on' : ''"
        @click="mode = 'dm'"
      >
        <span class="max-w-44 truncate">Nhắn riêng {{ hit.senderName }}</span>
      </button>
      <button v-if="quick.length" type="button" class="chip" @click="picking = true">
        <Zap class="h-3.5 w-3.5" /> Mẫu nhanh
      </button>
      <ChipPop
        v-slot="{ close }"
        class="lg:ml-auto"
        :label="`Gửi bằng ${nick?.nick || hit.accountNick}`"
      >
        <button
          v-for="a in accounts.orderedAccounts"
          :key="a.id"
          type="button"
          class="side-row flex w-full items-center gap-2.5 px-2 py-1.5 text-left"
          :class="a.id === by ? 'is-on' : ''"
          style="--av: 32px"
          @click="
            by = a.id;
            close();
          "
        >
          <TelegramAvatar
            :account-id="a.id"
            entity-id="me"
            :has-photo="a.hasPhoto"
            :name="a.nick"
            :fallback-color="a.color"
            size="rail"
          />
          <span class="min-w-0 flex-1 truncate font-semibold">{{ a.nick }}</span>
          <span v-if="a.status !== 'online'" class="text-xs text-[#ffb4a8]">Đang tắt</span>
        </button>
      </ChipPop>
    </div>
    <p v-if="wrongNick" class="mb-2 text-[13px] text-[#ffc857]">
      Khách không có @username, nên gửi bằng {{ hit.accountNick }} là nick đã thấy tin này.
    </p>
    <div class="flex items-end gap-2">
      <TelegramEditor
        :key="editorKey"
        v-model="html"
        v-model:attachments="files"
        class="min-w-0 flex-1"
        bar
        spin="one"
        :is-premium="Boolean(nick?.isPremium)"
        :placeholder="mode === 'dm' ? `Nhắn riêng cho ${hit.senderName}` : 'Trả lời trong nhóm'"
        @keydown.ctrl.enter.prevent="send"
      />
      <button
        type="button"
        class="pbtn is-main !min-h-11 !rounded-full !px-0 w-11"
        aria-label="Gửi"
        title="Gửi (Ctrl+Enter)"
        :disabled="empty || sending"
        @click="send"
      >
        <Loader2 v-if="sending" class="h-5 w-5 animate-spin" />
        <SendHorizontal v-else class="h-5 w-5" />
      </button>
    </div>
  </footer>

  <PickDialog
    v-if="picking"
    title="Lấy từ kho nội dung"
    :rows="
      quick.map((q) => ({
        id: q.id,
        title: q.title || `/${q.shortcut}`,
        sub: extractPlainText(q.content || ''),
      }))
    "
    @close="picking = false"
    @pick="useQuick"
  />
</template>

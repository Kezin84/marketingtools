<script lang="ts">
import type { MediaAttachment } from '@/types';

/** Câu đang gõ dở của từng tin, đóng ô soạn rồi mở lại vẫn còn */
const drafts = new Map<string, { html: string; files: MediaAttachment[] }>();
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { Loader2, SendHorizontal, X, Zap } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc, KeywordHitDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { rememberSent } from '@/utils/hitText';
import { extractPlainText } from '@/utils/telegramFormat';

/** Ô soạn nằm ngay trong thẻ: nhắn riêng khách hoặc trả lời tin đó trong nhóm */
const props = defineProps<{ hit: KeywordHitDoc; mode: 'dm' | 'group' }>();
const emit = defineEmits<{ close: [] }>();

const accounts = useAccountsStore();
const inbox = useInboxStore();
const toast = useToastStore();

const by = ref(props.hit.accountId);
const html = ref(drafts.get(props.hit.id)?.html || '');
const files = ref<MediaAttachment[]>(drafts.get(props.hit.id)?.files || []);
const editorKey = ref(0);
const picking = ref(false);
const sending = ref(false);
const root = ref<HTMLElement | null>(null);

const nick = computed(() => accounts.getAccountById(by.value));
const quick = computed(() =>
  inbox.quickReplies.filter((q) => q.accountId === 'all' || q.accountId === by.value)
);
const empty = computed(() => !extractPlainText(html.value).trim() && !files.value.length);
const wrongNick = computed(
  () => props.mode === 'dm' && !props.hit.senderUsername && by.value !== props.hit.accountId
);

onMounted(() => {
  void nextTick(() => {
    root.value?.scrollIntoView({ block: 'nearest' });
    root.value
      ?.querySelector<HTMLElement>('[contenteditable="true"]')
      ?.focus({ preventScroll: true });
  });
});
onBeforeUnmount(() => {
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
  const { hit, mode } = props;
  const text = extractPlainText(html.value).trim() || `[${files.value.length} tệp]`;
  sending.value = true;
  try {
    let conv = '';
    if (mode === 'dm') {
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
          previewText: text,
        },
        by.value,
        30_000
      );
      if (res.conversation) inbox.upsertLocalConversation(res.conversation);
      conv = res.conversationId || `${by.value}__${hit.senderId}`;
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
    rememberSent({ id: hit.id, text: text.slice(0, 200), at: Date.now(), conv });
    html.value = '';
    files.value = [];
    toast.success(mode === 'dm' ? `Đã nhắn riêng ${hit.senderName}.` : 'Đã trả lời trong nhóm.');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <div ref="root" class="border-t border-black/30 pt-3" @click.stop>
    <div class="mb-2 flex flex-wrap items-center gap-1.5">
      <b class="mr-1 text-[13px] text-slate-200">
        {{
          mode === 'dm' ? `Nhắn riêng ${hit.senderName}` : 'Trả lời trong nhóm, mọi người đều thấy'
        }}
      </b>
      <button v-if="quick.length" type="button" class="chip" @click="picking = true">
        <Zap class="h-3.5 w-3.5" /> Mẫu nhanh
      </button>
      <ChipPop v-slot="{ close }" :label="`Gửi bằng ${nick?.nick || hit.accountNick}`">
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
      <button
        type="button"
        class="icon-btn -my-1 ml-auto"
        title="Đóng ô soạn, câu đang gõ vẫn giữ lại"
        aria-label="Đóng ô soạn"
        @click="emit('close')"
      >
        <X class="h-4.5 w-4.5" />
      </button>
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
  </div>
</template>

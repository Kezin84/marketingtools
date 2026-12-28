<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import BulkFace from '@/components/outreach/BulkFace.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import PostRunScreen from '@/components/posting/PostRunScreen.vue';
import PostStage from '@/components/posting/PostStage.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useComposerStore } from '@/stores/composer';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { usePostRunsStore } from '@/stores/postRuns';
import { useToastStore } from '@/stores/toast';
import { clockOf } from '@/utils/postCalendar';
import { postRunApi, type PostRun, type PostRunDetail } from '@/utils/postRunApi';
import type { PostRow } from '@/utils/postView';
import { runRows, runView } from '@/utils/telegramPosts';

/** Một đợt đăng bài Telegram */
const props = defineProps<{ run: PostRun; now: number }>();
const emit = defineEmits<{ back: []; copied: [] }>();
const router = useRouter();
const accounts = useAccountsStore();
const store = useComposerStore();
const inbox = useInboxStore();
const runs = usePostRunsStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const detail = ref<PostRunDetail | null>(null);
const loading = ref(false);
/** Đang xem bài thứ mấy */
const at = ref('0');
let turn = 0;
async function load(): Promise<void> {
  const my = ++turn;
  loading.value = true;
  try {
    const got = await postRunApi.one(props.run.id);
    if (my === turn) detail.value = got;
  } catch (err) {
    if (my === turn && !detail.value) toast.error((err as Error).message);
  } finally {
    if (my === turn) loading.value = false;
  }
}
const mark = computed(() => {
  const { id, state, count: c } = props.run;
  return [id, state, c.sent, c.failed, c.waiting].join();
});
watch(
  mark,
  () => {
    if (detail.value?.id !== props.run.id) {
      detail.value = null;
      at.value = '0';
    }
    void load();
  },
  { immediate: true, flush: 'post' }
);
onBeforeUnmount(() => turn++);

const view = computed(() => runView(props.run, store.nickName));
const rows = computed<PostRow[]>(() => (detail.value ? runRows(detail.value) : []));
const posts = computed(() => detail.value?.posts || []);
const post = computed(() => posts.value[Number(at.value)] || posts.value[0]);
const sender = computed(() => accounts.getAccountById(props.run.accounts[0]) || null);

const busy = ref(false);
async function act(
  action: 'pause' | 'resume' | 'stop' | 'delete' | 'retry',
  target = ''
): Promise<void> {
  if (busy.value) return;
  const left = props.run.count.waiting;
  if (
    action === 'stop' &&
    !(await confirmModal.ask({
      title: 'Dừng hẳn bài này?',
      message: `Còn ${left} nơi chưa đăng sẽ bị bỏ. Bài đã đăng vẫn giữ nguyên trong nhóm.`,
      confirmText: 'Dừng hẳn',
      variant: 'warning',
    }))
  )
    return;
  if (
    action === 'delete' &&
    !(await confirmModal.ask({
      title: 'Xoá khỏi danh sách?',
      message: 'Chỉ xoá trong danh sách này, bài trong các nhóm vẫn còn.',
      confirmText: 'Xoá',
      variant: 'danger',
    }))
  )
    return;
  busy.value = true;
  try {
    await runs.control(props.run.id, action, target);
    if (action === 'delete') emit('back');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
function open(row: PostRow): void {
  const t = detail.value?.targets.find((x) => x.id === row.id);
  if (!t) return;
  const id = `${t.account}__${t.chat}`;
  const d = accounts.dialogsByAccount[t.account]?.find((x) => x.id === t.chat);
  const acc = accounts.getAccountById(t.account);
  inbox.openConversationAtMessage(id, t.message, {
    id,
    accountId: t.account,
    accountNick: acc?.nick || '',
    accountColor: acc?.color || '',
    chatId: t.chat,
    chatTitle: t.title,
    chatUsername: d?.username || null,
    chatType: d?.type || 'group',
    category: 'group',
    archived: Boolean(d?.archived),
    hasPhoto: true,
    lastMessageText: '',
    lastMessageSender: '',
    lastMessageOut: true,
    lastMessageAt: t.at,
    lastMessageId: t.message,
    unreadCount: 0,
    updatedAt: t.at,
  });
  void router.push({ path: '/inbox', query: { conv: id, msgId: String(t.message) } });
}
function copy(): void {
  if (!detail.value) return;
  store.copyPosts(
    detail.value.posts,
    detail.value.targets.map((t) => ({
      accountId: t.account,
      chatId: t.chat,
      chatTitle: t.title,
      topMsgId: t.topic,
      topicTitle: t.topicTitle || null,
    }))
  );
  emit('copied');
}
</script>

<template>
  <PostRunScreen
    :run="view"
    :rows="rows"
    :loading="loading"
    :now="now"
    :busy="busy"
    :nick-name="store.nickName"
    @back="emit('back')"
    @act="act"
    @retry="act('retry', $event?.id)"
    @open="open"
    @copy="copy"
  >
    <template #face="{ row }">
      <BulkFace
        platform="telegram"
        :person="{
          name: row.name,
          avatar: '',
          account: row.account,
          chatId: row.chat,
          photoBy: row.account,
        }"
      />
    </template>
    <template #nick="{ id }">
      <TelegramAvatar
        :account-id="id"
        entity-id="me"
        :has-photo="accounts.getAccountById(id)?.hasPhoto"
        :name="store.nickName(id)"
        :fallback-color="accounts.getAccountById(id)?.color"
        size="rail"
      />
    </template>
    <template #preview>
      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
        <SegTabs
          v-if="posts.length > 1"
          v-model="at"
          class="mx-3 mb-2.5 shrink-0"
          label="Bài"
          :tabs="posts.map((p, i) => ({ id: String(i), label: p.label?.trim() || `Bài ${i + 1}` }))"
        />
        <PostStage :empty="false">
          <TelegramBubble
            v-if="post"
            :html="post.html"
            :files="post.attachments"
            :invert="post.invertMedia"
            :time="clockOf(run.createdAt)"
            :tag="post.silent ? 'không báo chuông' : ''"
            :group="rows[0]?.name"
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
        </PostStage>
      </div>
    </template>
  </PostRunScreen>
</template>

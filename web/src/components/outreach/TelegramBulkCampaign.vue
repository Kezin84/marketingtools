<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { RotateCcw } from 'lucide-vue-next';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import BulkCampaign from '@/components/outreach/BulkCampaign.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { BulkDmCampaignDoc, BulkDmRecipientItem, ConversationDoc } from '@/types';
import { telegramRun, type BulkPerson, type BulkRunNick } from '@/utils/bulkView';
import { downloadCsv } from '@/utils/csv';
import { formatDuration } from '@/utils/outreachApi';
import { formatDateTimeVN } from '@/utils/time';

/** Một đợt nhắn hàng loạt của Telegram */
const props = defineProps<{ campaign: BulkDmCampaignDoc; back: boolean }>();
const emit = defineEmits<{ back: [] }>();

const router = useRouter();
const accounts = useAccountsStore();
const store = useBulkDmStore();
const confirm = useConfirmStore();
const inbox = useInboxStore();
const toast = useToastStore();
const busy = ref(false);
const retryNick = ref('');
const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

const run = computed(() => telegramRun(props.campaign));
const line = computed(() => {
  const c = props.campaign;
  const left = c.waitingUntil ? Math.ceil((c.waitingUntil - now.value) / 1000) : 0;
  if (c.status === 'running' && left > 0) {
    return `${c.waitingReason || 'Đang nghỉ giữa hai người'}, còn ${left > 90 ? formatDuration(left) : `${left} giây`}`;
  }
  // Đang chờ tới giờ hẹn thì dòng trên đã ghi giờ rồi
  return c.status === 'scheduled' ? '' : c.lastEventText || '';
});
const NICK_STATE: Record<string, string> = {
  peer_flood: 'Telegram đang chặn nhắn người lạ',
  flood_wait: 'Telegram bắt chờ',
  offline: 'đang tắt',
  capped: 'đã đủ số người một lượt',
};
const nicks = computed<BulkRunNick[]>(() =>
  props.campaign.accountIds.map((id) => {
    const s = props.campaign.accountStates[id];
    const left = props.campaign.recipients.filter(
      (r) => r.boundAccountId === id && r.status === 'pending'
    ).length;
    const state = s ? NICK_STATE[s.status] : '';
    return {
      id,
      name: accounts.getAccountById(id)?.nick || id,
      text: [
        `Đã gửi ${s?.sentCount || 0}`,
        s?.failedCount && `lỗi ${s.failedCount}`,
        left && `còn ${left}`,
        state,
      ]
        .filter(Boolean)
        .join(', '),
      warn: Boolean(state),
    };
  })
);
const byId = computed(() => new Map(props.campaign.recipients.map((r) => [r.id, r])));
const people = computed<BulkPerson[]>(() =>
  props.campaign.recipients.map((r) => ({
    id: r.id,
    name: r.resolvedName || r.customName || r.normalizedTarget,
    sub: [
      r.normalizedTarget.startsWith('@') && r.normalizedTarget,
      props.campaign.accountIds.length > 1 && r.sentAccountNick && `${r.sentAccountNick} gửi`,
    ]
      .filter(Boolean)
      .join(', '),
    state: r.status === 'pending' ? 'waiting' : r.status,
    note:
      (r.status === 'failed' ? r.errorMessage : r.status === 'skipped' ? r.skipReason : '') || '',
    chat: r.status === 'sent' ? r.convId || '' : '',
    again: r.status === 'failed',
    variant: r.variantIndex ?? -1,
    at: r.sentAt || (r.status === 'pending' ? 0 : r.updatedAt),
    reply: r.reply || '',
    replyAt: r.replyAt || 0,
    answered: r.answered || '',
  }))
);

watch(
  () => props.campaign.id,
  () => {
    const used = props.campaign.accountIds;
    const other =
      accounts.onlineAccounts.find((a) => !used.includes(a.id)) || accounts.onlineAccounts[0];
    retryNick.value = other?.id || used[0] || '';
  },
  { immediate: true }
);

const DONE = {
  pause: 'Đã tạm dừng.',
  resume: 'Đã gửi tiếp.',
  now: 'Bắt đầu gửi.',
  stop: 'Đã dừng đợt gửi.',
  delete: 'Đã xoá đợt gửi.',
  retry_failed: 'Đã xếp những người lỗi vào hàng chờ gửi lại.',
};
async function control(
  action: keyof typeof DONE,
  extra?: { reassignAccountIds?: string[]; recipientIds?: string[] }
): Promise<void> {
  const c = props.campaign;
  if (action === 'stop' || action === 'delete') {
    const ok = await confirm.ask({
      title: action === 'stop' ? 'Dừng hẳn đợt gửi này?' : 'Xoá đợt gửi này?',
      message:
        action === 'stop'
          ? `Những người chưa gửi trong "${c.name}" sẽ không được gửi nữa.`
          : c.status === 'scheduled'
            ? `"${c.name}" sẽ không được gửi nữa.`
            : `Chỉ xoá bảng theo dõi của "${c.name}". Tin đã gửi vẫn còn.`,
      confirmText: action === 'stop' ? 'Dừng hẳn' : 'Xoá',
      variant: action === 'stop' ? 'warning' : 'danger',
    });
    if (!ok) return;
  }
  busy.value = true;
  try {
    await store.controlCampaign({
      campaignId: c.id,
      action: action === 'now' ? 'start' : action,
      ...extra,
    });
    toast.success(DONE[action]);
    if (action === 'delete') emit('back');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function copyFailed(): Promise<void> {
  const list = props.campaign.recipients
    .filter((r) => r.status === 'failed')
    .map((r) => r.normalizedTarget);
  try {
    await navigator.clipboard.writeText(list.join('\n'));
    toast.success(`Đã chép ${list.length} người lỗi.`);
  } catch {
    toast.error('Trình duyệt không cho chép.');
  }
}
const LABEL: Record<BulkDmRecipientItem['status'], string> = {
  sent: 'Đã gửi',
  failed: 'Lỗi',
  skipped: 'Bỏ qua',
  sending: 'Đang gửi',
  pending: 'Đang chờ',
};
function exportCsv(): void {
  downloadCsv(
    'nhan-hang-loat.csv',
    ['Người nhận', 'Tên', 'Trạng thái', 'Nick gửi', 'Ghi chú', 'Lúc', 'Khách trả lời'],
    props.campaign.recipients.map((r) => [
      r.normalizedTarget,
      r.resolvedName || r.customName || '',
      LABEL[r.status],
      r.sentAccountNick || '',
      r.errorMessage || r.skipReason || '',
      r.sentAt ? formatDateTimeVN(r.sentAt) : '',
      r.reply || '',
    ])
  );
}

async function openChat(p: BulkPerson): Promise<void> {
  const r = byId.value.get(p.id);
  if (!r?.convId || !r.sentAccountId || !r.resolvedChatId) return;
  if (!inbox.conversations.some((c) => c.id === r.convId)) {
    const acc = accounts.getAccountById(r.sentAccountId);
    const fallback: ConversationDoc = {
      id: r.convId,
      accountId: r.sentAccountId,
      accountNick: acc?.nick || r.sentAccountNick || r.sentAccountId,
      accountColor: acc?.color || r.sentAccountColor || '#0ea5e9',
      chatId: r.resolvedChatId,
      chatTitle: r.resolvedName || r.normalizedTarget,
      chatUsername: r.resolvedUsername || r.username,
      chatType: 'private',
      category: 'dm',
      archived: false,
      hasPhoto: Boolean(r.resolvedHasPhoto),
      lastMessageText: 'Đã gửi tin nhắn chào',
      lastMessageSender: acc?.nick || r.sentAccountNick || '',
      lastMessageOut: true,
      lastMessageAt: r.sentAt || r.updatedAt,
      unreadCount: 0,
      updatedAt: r.updatedAt,
    };
    inbox.upsertLocalConversation(fallback);
  }
  inbox.selectConversation(r.convId);
  await router.push({ path: '/inbox', query: { conv: r.convId } });
}
</script>

<template>
  <BulkCampaign
    :run="run"
    :line="line"
    :nicks="nicks"
    :people="people"
    :variants="campaign.variants.length"
    :replies="store.version > 1"
    :back="back"
    :busy="busy"
    @back="emit('back')"
    @act="control"
    @chat="openChat"
    @again="control('retry_failed', { recipientIds: [$event.id] })"
    @csv="exportCsv"
    @copy="copyFailed"
  >
    <template #avatar="{ person }">
      <TelegramAvatar
        :account-id="byId.get(person.id)?.sentAccountId || ''"
        :entity-id="byId.get(person.id)?.resolvedChatId || ''"
        :has-photo="Boolean(byId.get(person.id)?.resolvedHasPhoto)"
        :name="person.name.replace(/^@/, '')"
        fallback-color="#42525f"
        size="rail"
      />
    </template>
    <template #nick="{ id, label }">
      <TelegramAvatar
        :account-id="id"
        entity-id="me"
        :has-photo="accounts.getAccountById(id)?.hasPhoto"
        :name="label"
        :fallback-color="accounts.getAccountById(id)?.color"
        size="rail"
      />
    </template>
    <template #message>
      <TelegramBubble
        v-for="v in campaign.variants"
        :key="v.id"
        :html="v.html"
        :files="v.attachments"
        :invert="v.invertMedia"
        :tag="campaign.variants.length > 1 ? v.label : ''"
      />
    </template>
    <template v-if="run.count.failed && campaign.status !== 'running'" #retry>
      <ChipPop :label="`Gửi lại ${run.count.failed} người lỗi`" :icon="RotateCcw">
        <template #default="{ close }">
          <p class="mb-2.5 font-semibold text-white">Gửi lại {{ run.count.failed }} người lỗi</p>
          <button
            type="button"
            class="pbtn w-full"
            :disabled="busy"
            @click="
              close();
              control('retry_failed');
            "
          >
            Bằng nick cũ
          </button>
          <p class="mt-4 mb-1.5 text-xs text-slate-400">Hoặc đổi sang nick khác</p>
          <AccountSelectDropdown v-model="retryNick" placeholder="Chọn nick" show-online-badge />
          <button
            type="button"
            class="pbtn is-main mt-2 w-full"
            :disabled="busy || !retryNick"
            @click="
              close();
              control('retry_failed', { reassignAccountIds: [retryNick] });
            "
          >
            Gửi bằng nick này
          </button>
        </template>
      </ChipPop>
    </template>
  </BulkCampaign>
</template>

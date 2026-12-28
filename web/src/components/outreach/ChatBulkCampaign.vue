<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { RotateCcw } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import BulkCampaign from '@/components/outreach/BulkCampaign.vue';
import PlainBubble from '@/components/page/PlainBubble.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useOutreachStore } from '@/stores/outreach';
import { useToastStore } from '@/stores/toast';
import { chatRun, type BulkPerson, type BulkRunNick } from '@/utils/bulkView';
import { useChatPlatform } from '@/utils/chatPlatform';
import { downloadCsv } from '@/utils/csv';
import { nickPicture } from '@/utils/nickPicture';
import {
  formatDuration,
  outreachApi,
  type OutreachAction,
  type OutreachCampaign,
  type OutreachGroup,
  type OutreachRecipient,
  type RecipientState,
} from '@/utils/outreachApi';
import { formatDateTimeVN } from '@/utils/time';

/** Một đợt nhắn hàng loạt của Facebook, Zalo, Instagram, Threads, WhatsApp */
const props = defineProps<{ group: OutreachGroup; campaign: OutreachCampaign; back: boolean }>();
const emit = defineEmits<{ back: [] }>();

const router = useRouter();
const store = useOutreachStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const busy = ref(false);
const recipients = ref<OutreachRecipient[]>([]);
const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

// Có người đổi trạng thái thì mới tải lại danh sách
let version = 0;
watch(
  () => {
    const { id, count, replied, open } = props.campaign;
    return `${id}|${JSON.stringify([count, replied, open])}`;
  },
  async (_, before) => {
    const { id } = props.campaign;
    const at = ++version;
    if (!before?.startsWith(id)) recipients.value = [];
    const list = await outreachApi.recipients(id).catch(() => null);
    if (list && at === version) recipients.value = list;
  },
  { immediate: true }
);

function nickText(c: OutreachCampaign, n: OutreachCampaign['nicks'][number]): string {
  const mine = recipients.value.filter((r) => r.account === n.id);
  const of = (state: RecipientState): number => mine.filter((r) => r.state === state).length;
  const done = [
    `Đã gửi ${of('sent')}`,
    of('failed') && `lỗi ${of('failed')}`,
    of('waiting') && `còn ${of('waiting')}`,
  ]
    .filter(Boolean)
    .join(', ');
  const wait = ((): string => {
    if (n.stopped) return n.stopped;
    if (c.state !== 'running' || (c.startAt || 0) > now.value) return '';
    if (n.offline) return `Chờ kết nối lại: ${n.offline}`;
    if (n.dayFull) return 'Đã đủ số người trong 24 giờ, sẽ tự gửi tiếp';
    if (c.perNick && n.round >= c.perNick) return `Đã đủ ${c.perNick} người trong lượt này`;
    if (c.count.waiting === 0) return '';
    const left = Math.ceil((n.nextAt - now.value) / 1000);
    if (left <= 0) return 'Đang gửi';
    return `Gửi tiếp sau ${left < 90 ? `${left} giây` : formatDuration(left)}`;
  })();
  return [done, wait].filter(Boolean).join('. ');
}
const nicks = computed<BulkRunNick[]>(() =>
  props.campaign.nicks.map((n) => ({
    id: n.id,
    name: n.name,
    text: nickText(props.campaign, n),
    warn: Boolean(n.stopped || n.offline),
  }))
);
const shownTo = (r: OutreachRecipient): string => {
  const { platform } = props.campaign;
  // Người chọn từ danh sách thì chỉ có mã, khách đọc không ra gì
  if (platform === 'page' || /^(u\d+$|chat:|person:|!)/.test(r.to)) return '';
  return platform === 'zalo' ? r.to.replace(/^84(?=\d{9,10}$)/, '0') : r.to;
};
const linkOf = (r: OutreachRecipient): string => {
  const { platform } = props.campaign;
  if (platform === 'page') return r.ref ? `/facebook?conv=${encodeURIComponent(r.ref)}` : '';
  if (!r.chat || !r.account) return '';
  const base = platform === 'messenger' ? '/facebook' : `/${platform}/chat`;
  return `${base}?acc=${encodeURIComponent(r.account)}&chat=${encodeURIComponent(r.chat)}`;
};
const people = computed<BulkPerson[]>(() =>
  recipients.value.map((r) => ({
    id: r.id,
    name: r.name || shownTo(r) || 'Khách',
    sub: [
      r.name && shownTo(r),
      r.state !== 'waiting' && props.campaign.nicks.length > 1 && r.nick && `${r.nick} gửi`,
    ]
      .filter(Boolean)
      .join(', '),
    state: r.state,
    note: r.note,
    chat: linkOf(r),
    variant: r.state === 'waiting' ? -1 : r.variant,
    at: r.at,
    reply: r.reply || '',
    replyAt: r.replyAt || 0,
    answered: r.answered || '',
  }))
);
/** Ảnh lấy từ cuộc trò chuyện đang có trong Tin nhắn */
const pictures = computed(() => {
  const { platform } = props.campaign;
  const out = new Map<string, string>();
  if (platform === 'page') return out;
  const { store: chats, mediaUrl } = useChatPlatform(platform);
  const byChat = new Map(chats.rows.map((c) => [`${c.account}|${c.id}`, c]));
  for (const r of recipients.value) {
    const c = r.chat && byChat.get(`${r.account}|${r.chat}`);
    if (c) out.set(r.id, mediaUrl(c.account, c.avatar));
  }
  return out;
});

async function control(action: OutreachAction): Promise<void> {
  const c = props.campaign;
  if (busy.value) return;
  if (action === 'stop' || action === 'delete') {
    const ok = await confirm.ask({
      title: action === 'stop' ? 'Dừng hẳn đợt gửi này?' : 'Xoá đợt gửi này?',
      message:
        action === 'stop'
          ? `${c.count.waiting} người chưa gửi sẽ không được gửi nữa.`
          : 'Chỉ xoá bảng theo dõi. Tin đã gửi và danh sách người đã nhắn vẫn giữ.',
      confirmText: action === 'stop' ? 'Dừng hẳn' : 'Xoá',
      variant: 'danger',
    });
    if (!ok) return;
  }
  busy.value = true;
  try {
    await store.control(props.group, c.id, action);
    if (action === 'delete') emit('back');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
const LABEL: Record<RecipientState, string> = {
  waiting: 'Đang chờ',
  sending: 'Đang gửi',
  sent: 'Đã gửi',
  skipped: 'Bỏ qua',
  failed: 'Lỗi',
};
const exportCsv = (): void =>
  downloadCsv(
    'nhan-hang-loat.csv',
    ['Tên', 'Người nhận', 'Trạng thái', 'Nick gửi', 'Ghi chú', 'Lúc', 'Khách trả lời'],
    recipients.value.map((r) => [
      r.name,
      shownTo(r) || r.to,
      LABEL[r.state],
      r.nick,
      r.note,
      r.at ? formatDateTimeVN(r.at) : '',
      r.reply || '',
    ])
  );
async function copyFailed(): Promise<void> {
  const list = recipients.value.filter((r) => r.state === 'failed').map((r) => shownTo(r) || r.to);
  try {
    await navigator.clipboard.writeText(list.join('\n'));
    toast.success(`Đã chép ${list.length} người lỗi.`);
  } catch {
    toast.error('Trình duyệt không cho chép.');
  }
}
</script>

<template>
  <BulkCampaign
    :run="chatRun(campaign)"
    :line="campaign.reason"
    :nicks="nicks"
    :people="people"
    :variants="campaign.variants.length"
    :replies="store.version > 1"
    :back="back"
    :page="campaign.platform === 'page'"
    :busy="busy"
    @back="emit('back')"
    @act="control"
    @chat="router.push($event.chat)"
    @csv="exportCsv"
    @copy="copyFailed"
  >
    <template #avatar="{ person }"
      ><AccountPicture :src="pictures.get(person.id)" :name="person.name" size="rail"
    /></template>
    <template #nick="{ id, label }"
      ><AccountPicture :src="nickPicture(campaign.platform, id)" :name="label" size="rail"
    /></template>
    <template #message>
      <PlainBubble
        v-for="(v, i) in campaign.variants"
        :key="i"
        :text="v.text"
        :files="v.files"
        :tag="campaign.variants.length > 1 ? `Mẫu ${i + 1}` : ''"
      />
    </template>
    <template v-if="campaign.retry" #retry>
      <button type="button" class="chip" :disabled="busy" @click="control('retry')">
        <RotateCcw class="h-3.5 w-3.5" /> Gửi lại {{ campaign.retry }} người lỗi
      </button>
    </template>
  </BulkCampaign>
</template>

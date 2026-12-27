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
import { chatRun, type BulkPerson } from '@/utils/bulkView';
import { downloadCsv } from '@/utils/csv';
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
const props = defineProps<{ group: OutreachGroup; campaign: OutreachCampaign }>();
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
  () => `${props.campaign.id}|${JSON.stringify(props.campaign.count)}`,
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
  if (n.stopped) return n.stopped;
  if (c.state !== 'running') return `đã gửi ${n.round} người trong lượt này`;
  if (n.offline) return `chờ kết nối lại: ${n.offline}`;
  if (n.dayFull) return 'đã đủ số người trong 24 giờ, sẽ tự gửi tiếp';
  if (n.round >= c.perNick) return `đã đủ ${c.perNick} người trong lượt này`;
  if (c.count.waiting === 0) return `đã gửi ${n.round} người`;
  const left = Math.ceil((n.nextAt - now.value) / 1000);
  if (left <= 0) return 'đang gửi';
  return `gửi tiếp sau ${left < 90 ? `${left} giây` : formatDuration(left)}`;
}
const nicks = computed(() =>
  props.campaign.nicks.map((n) => ({
    id: n.id,
    name: n.name,
    text: nickText(props.campaign, n),
    warn: Boolean(n.stopped || n.offline),
  }))
);
const shownTo = (r: OutreachRecipient): string => {
  const { platform } = props.campaign;
  if (platform === 'page' || /^u\d+$/.test(r.to)) return '';
  return platform === 'zalo' ? r.to.replace(/^84(?=\d{9,10}$)/, '0') : r.to;
};
const linkOf = (r: OutreachRecipient): string => {
  const { platform } = props.campaign;
  if (!r.chat || !r.account || platform === 'page') return '';
  const base = platform === 'messenger' ? '/facebook' : `/${platform}/chat`;
  return `${base}?acc=${encodeURIComponent(r.account)}&chat=${encodeURIComponent(r.chat)}`;
};
const people = computed<BulkPerson[]>(() =>
  recipients.value.map((r) => ({
    id: r.id,
    name: r.name || shownTo(r) || 'Khách',
    sub: [
      r.name && shownTo(r),
      r.state !== 'waiting' && props.campaign.nicks.length > 1 && r.nick,
      r.at && formatDateTimeVN(r.at),
    ]
      .filter(Boolean)
      .join(' · '),
    state: r.state,
    note: r.note,
    chat: linkOf(r),
  }))
);

async function control(action: OutreachAction): Promise<void> {
  const c = props.campaign;
  if (busy.value) return;
  if (action === 'stop' || action === 'delete') {
    const ok = await confirm.ask({
      title: action === 'stop' ? 'Dừng hẳn đợt gửi này?' : 'Xoá đợt gửi này?',
      message:
        action === 'stop'
          ? `${c.count.waiting} người chưa gửi sẽ bị bỏ qua.`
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
    ['Tên', 'Người nhận', 'Trạng thái', 'Nick gửi', 'Ghi chú', 'Lúc'],
    recipients.value.map((r) => [
      r.name,
      shownTo(r) || r.to,
      LABEL[r.state],
      r.nick,
      r.note,
      r.at ? formatDateTimeVN(r.at) : '',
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
    :line="
      campaign.reason ||
      `Cách nhau ${campaign.minSec} tới ${campaign.maxSec} giây, mỗi nick ${campaign.perNick} người một lượt`
    "
    :nicks="nicks"
    :people="people"
    :busy="busy"
    @back="emit('back')"
    @act="control"
    @chat="router.push($event.chat)"
    @csv="exportCsv"
    @copy="copyFailed"
  >
    <template #avatar="{ person }"><AccountPicture :name="person.name" size="rail" /></template>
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

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Loader2, Pause, Play, RefreshCw, Send, Trash2 } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { computeClientNextRunAt, useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { ScheduledCampaignDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { campaignState, campaignTitle, sayMoment, sayRepeat } from '@/utils/postCalendar';

/** Một lịch đăng do app chạy: nội dung, các nhóm, những lần đã chạy. */
const props = defineProps<{ campaign: ScheduledCampaignDoc }>();
const emit = defineEmits<{ close: [] }>();
const accounts = useAccountsStore();
const schedules = useSchedulesStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const tab = ref('post');
const post = ref(0);
const running = ref(false);
const saving = ref(false);
const loading = ref(false);
const failed = ref(false);
const logs = computed(() => schedules.logsByCampaign[props.campaign.id] || []);

const posts = computed(() => {
  const c = props.campaign;
  return c.scriptPosts?.length
    ? c.scriptPosts
    : [
        {
          id: 'one',
          html: c.html,
          attachments: c.attachments,
          silent: c.silent,
          linkPreview: c.linkPreview,
          invertMedia: c.invertMedia,
          label: '',
        },
      ];
});
const shown = computed(() => posts.value[Math.min(post.value, posts.value.length - 1)]!);
const order = computed(() => {
  if (posts.value.length < 2) return '';
  if (props.campaign.scriptRotationMode === 'random') return 'Mỗi lượt chọn ngẫu nhiên một bài.';
  const next = ((props.campaign.scriptNextIndex || 0) % posts.value.length) + 1;
  return `Đăng lần lượt từng bài, lượt tới là bài ${next}.`;
});
const facts = computed(() => {
  const c = props.campaign;
  return [
    ['Lịch', sayRepeat(c)],
    ['Lần tới', c.enabled ? (c.nextRunAt ? sayMoment(c.nextRunAt) : 'Đã xong') : 'Đang tạm dừng'],
    ['Nghỉ giữa hai nhóm', `${c.delayMinSec} tới ${c.delayMaxSec} giây`],
    ...(c.lastRunSummary ? [['Lần gần nhất', c.lastRunSummary]] : []),
  ] as string[][];
});
const marks = computed(() =>
  [shown.value.silent && 'không kêu', shown.value.linkPreview && 'hiện khung link']
    .filter(Boolean)
    .join(', ')
);

async function loadLogs(): Promise<void> {
  loading.value = true;
  failed.value = false;
  try {
    await schedules.fetchCampaignLogs(props.campaign.id);
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
watch(
  () => props.campaign.id,
  () => {
    post.value = 0;
    tab.value = 'post';
    void loadLogs();
  },
  { immediate: true }
);

async function toggle(): Promise<void> {
  const c = props.campaign;
  const on = !c.enabled;
  const next = on ? computeClientNextRunAt(c) : c.nextRunAt;
  if (on && next === null) {
    toast.error('Lịch này đã hết hạn, không còn lượt nào để chạy.');
    return;
  }
  saving.value = true;
  try {
    await schedules.toggleCampaignEnabled(c.id, on, next);
    toast.info(on ? `Đã bật lại ${campaignTitle(c)}.` : `Đã tạm dừng ${campaignTitle(c)}.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
async function runNow(): Promise<void> {
  const c = props.campaign;
  const ok = await confirm.ask({
    title: 'Đăng ngay bây giờ?',
    message: `${campaignTitle(c)} sẽ đăng vào ${c.targets.length} nhóm ngay, không đợi tới giờ.`,
    confirmText: 'Đăng ngay',
    variant: 'primary',
  });
  if (!ok) return;
  running.value = true;
  try {
    const res = await dispatchWorkerCommand<{ summary?: string }>('run_campaign_now', {
      campaignId: c.id,
    });
    toast.success(res.summary || 'Đã đăng xong.');
    await loadLogs();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    running.value = false;
  }
}
async function remove(): Promise<void> {
  const c = props.campaign;
  const ok = await confirm.ask({
    title: 'Xoá lịch này?',
    message: `${campaignTitle(c)} sẽ không đăng nữa.`,
    detail: 'Bài đã đăng trước đó vẫn còn trên Telegram.',
    confirmText: 'Xoá lịch',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await schedules.deleteCampaign(c.id);
    toast.success('Đã xoá lịch.');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <SidePanel
    :title="campaignTitle(campaign)"
    :sub="campaignState(campaign)"
    wide
    @close="emit('close')"
  >
    <dl class="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
      <template v-for="[k, v] in facts" :key="k">
        <dt class="text-[#93a3b4]">{{ k }}</dt>
        <dd class="min-w-0 break-words text-slate-100">{{ v }}</dd>
      </template>
    </dl>
    <SegTabs
      v-model="tab"
      label="Phần của lịch"
      :tabs="[
        { id: 'post', label: 'Nội dung' },
        { id: 'groups', label: 'Nhóm', count: campaign.targets.length },
        { id: 'logs', label: 'Đã chạy', count: logs.length },
      ]"
    />

    <template v-if="tab === 'post'">
      <div v-if="posts.length > 1" class="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto">
        <button
          v-for="(p, i) in posts"
          :key="p.id || i"
          type="button"
          class="chip"
          :class="post === i ? 'is-on' : ''"
          @click="post = i"
        >
          {{ p.label?.trim() || `Bài ${i + 1}` }}
        </button>
      </div>
      <p v-if="order" class="mt-2 text-[#93a3b4]">{{ order }}</p>
      <div class="tg-chat-bg -mx-4 mt-3 px-4 py-5">
        <TelegramBubble
          :html="shown.html || (shown.attachments?.length ? '' : 'Bài chưa có chữ')"
          :files="shown.attachments"
          :invert="shown.invertMedia"
          :tag="marks"
        />
      </div>
    </template>

    <div v-else-if="tab === 'groups'" class="-mx-2 mt-2">
      <ListRow
        v-for="t in campaign.targets"
        :key="`${t.accountId}:${t.chatId}:${t.topMsgId}`"
        :title="t.chatTitle"
        :sub="
          [accounts.getAccountById(t.accountId)?.nick || 'Nick đã xoá', t.topicTitle]
            .filter(Boolean)
            .join(' · ')
        "
        still
      >
        <template #lead>
          <TelegramAvatar
            :account-id="t.accountId"
            :entity-id="t.chatId"
            :name="t.chatTitle"
            :fallback-color="accounts.getAccountById(t.accountId)?.color"
            size="rail"
          />
        </template>
      </ListRow>
    </div>

    <template v-else>
      <div class="mt-3 flex items-center justify-between gap-2">
        <p class="text-[#93a3b4]">20 lần gần nhất</p>
        <button
          type="button"
          class="icon-btn"
          title="Tải lại"
          aria-label="Tải lại"
          :disabled="loading"
          @click="loadLogs"
        >
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
        </button>
      </div>
      <p v-if="failed" role="alert" class="py-6 text-center text-[#ffb4a8]">
        Chưa tải được, bấm nút xoay để thử lại.
      </p>
      <p v-else-if="!logs.length" class="py-6 text-center text-[#93a3b4]">
        {{ loading ? 'Đang tải…' : 'Lịch này chưa chạy lần nào.' }}
      </p>
      <details v-for="l in logs" :key="l.id" class="mt-2 rounded-xl bg-[#0e1621] px-3.5 py-2.5">
        <summary class="cursor-pointer">
          <span class="font-semibold text-white">{{ sayMoment(l.startedAt) }}</span>
          <span class="ml-2" :class="l.failed ? 'text-[#ffb4a8]' : 'text-[#7ee0a0]'">{{
            l.failed ? `${l.sent} nhóm đã đăng, ${l.failed} nhóm lỗi` : `${l.sent} nhóm đã đăng`
          }}</span>
        </summary>
        <ul class="mt-2 space-y-1.5">
          <li v-for="(t, i) in l.targets" :key="i" class="flex items-start justify-between gap-3">
            <span class="min-w-0 truncate">{{ t.chatTitle }}</span>
            <span
              class="max-w-[60%] shrink-0 text-right break-words"
              :class="t.status === 'sent' ? 'text-[#7ee0a0]' : 'text-[#ffb4a8]'"
              >{{ t.status === 'sent' ? 'Đã đăng' : t.error || 'Lỗi' }}</span
            >
          </li>
        </ul>
      </details>
    </template>

    <template #foot>
      <div class="flex gap-2">
        <button type="button" class="pbtn flex-1" :disabled="saving" @click="toggle">
          <Pause v-if="campaign.enabled" class="h-4 w-4" />
          <Play v-else class="h-4 w-4" />
          {{ campaign.enabled ? 'Tạm dừng' : 'Bật lại' }}
        </button>
        <button type="button" class="pbtn is-main flex-1" :disabled="running" @click="runNow">
          <Loader2 v-if="running" class="h-4 w-4 animate-spin" />
          <Send v-else class="h-4 w-4" />
          Đăng ngay
        </button>
        <button
          type="button"
          class="pbtn is-bad"
          title="Xoá lịch"
          aria-label="Xoá lịch"
          @click="remove"
        >
          <Trash2 class="h-4 w-4" />
        </button>
      </div>
    </template>
  </SidePanel>
</template>

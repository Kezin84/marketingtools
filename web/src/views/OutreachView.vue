<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Layers, RefreshCw, Trash2 } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import BulkCompose from '@/components/outreach/BulkCompose.vue';
import BulkPage from '@/components/outreach/BulkPage.vue';
import TelegramBulkCampaign from '@/components/outreach/TelegramBulkCampaign.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageRail from '@/components/page/PageRail.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useConfirmStore } from '@/stores/confirm';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useToastStore } from '@/stores/toast';
import { MANY, type BulkNick } from '@/utils/bulkForm';
import type { BulkLimits } from '@/utils/bulkPlan';
import { isLive, telegramRun } from '@/utils/bulkView';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { telegramNickState } from '@/utils/nickState';

/** Nhắn hàng loạt trên Telegram. */
const LIMITS: BulkLimits = { minGap: 5, maxGap: 900, maxEach: 200, dayMax: 0, maxPeople: 2000 };

const accounts = useAccountsStore();
const store = useBulkDmStore();
const confirm = useConfirmStore();
const memory = useMobileAccountStore();
const toast = useToastStore();
const route = useRoute();

const nicks = computed<BulkNick[]>(() =>
  accounts.orderedAccounts.map((a) => ({
    id: a.id,
    name: a.nick,
    offline: a.status === 'online' ? '' : 'Đang tắt',
  }))
);
const account = computed({
  get: () => {
    const id = memory.outreachAccountId;
    if (nicks.value.some((n) => n.id === id)) return id;
    return nicks.value.length === 1 ? nicks.value[0].id : MANY;
  },
  set: (id: string) => {
    memory.outreachAccountId = id;
    open.value = '';
  },
});
const acc = computed(() => accounts.getAccountById(account.value));
const nickName = computed(() => acc.value?.nick || 'Tất cả nick');
/** Nick thường viết được ít chữ hơn, chỉ cần một nick thường là phải theo mức đó */
const premium = computed(() =>
  acc.value ? Boolean(acc.value.isPremium) : accounts.orderedAccounts.every((a) => a.isPremium)
);

const campaigns = computed(() =>
  store.getCampaignsForScope(account.value === MANY ? 'all' : account.value)
);
const runs = computed(() => campaigns.value.map(telegramRun));
const open = ref('');
const campaign = computed(() => campaigns.value.find((c) => c.id === open.value));
const siblings = computed(() => {
  const now = runs.value.find((r) => r.id === open.value);
  return now ? runs.value.filter((r) => isLive(r) === isLive(now)).length > 1 : false;
});
// Bấm thông báo thì mở đúng đợt
watch(
  () => [route.query.run, campaigns.value.length],
  ([id]) => {
    if (typeof id === 'string' && campaigns.value.some((c) => c.id === id)) open.value = id;
  },
  { immediate: true }
);

const rows = computed<PickRow[]>(() =>
  accounts.orderedAccounts.map((a) => {
    const state = telegramNickState(a);
    const busy = store.runningCountByAccount[a.id] || 0;
    return {
      ...state,
      id: a.id,
      name: a.nick,
      sub: busy && !state.off ? 'Đang gửi' : state.sub,
      count: 0,
      acc: a,
    };
  })
);

const menu = computed<MoreItem[]>(() => [
  { label: 'Tải lại', icon: RefreshCw, run: () => void store.refreshState(true) },
  { label: 'Xoá các đợt đã xong', icon: Trash2, run: () => void clearDone() },
]);
async function clearDone(): Promise<void> {
  const all = account.value === MANY;
  const ok = await confirm.ask({
    title: 'Xoá các đợt đã xong?',
    message: `Xoá bảng theo dõi các đợt đã xong của ${all ? 'mọi nick' : nickName.value}. Tin đã gửi không mất.`,
    confirmText: 'Xoá',
    variant: 'warning',
  });
  if (!ok) return;
  try {
    const res = await store.clearHistory({
      accountId: all ? 'all' : account.value,
      onlyFinished: true,
    });
    toast.success(`Đã xoá ${res.removedCampaigns} đợt.`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <PageGate
    v-if="!nicks.length"
    title="Chưa có nick nào để gửi"
    text="Thêm nick Telegram rồi quay lại đây."
  >
    <RouterLink to="/accounts" class="pbtn is-main">Thêm nick Telegram</RouterLink>
  </PageGate>
  <BulkPage
    v-else
    v-model="open"
    :sub="nickName"
    :runs="runs"
    :replies="store.version > 1"
    :menu="menu"
  >
    <template #rail>
      <PageRail
        v-model="account"
        title="Nick Telegram"
        add-to="/accounts"
        sortable
        :rows="rows"
        :top="
          nicks.length > 1
            ? {
                id: MANY,
                name: 'Tất cả nick',
                short: 'Tất cả',
                sub: `${nicks.length} nick`,
                icon: Layers,
              }
            : undefined
        "
      />
    </template>
    <template #lead>
      <TelegramAvatar
        v-if="acc"
        :account-id="acc.id"
        entity-id="me"
        :has-photo="acc.hasPhoto"
        :name="acc.nick"
        :fallback-color="acc.color"
        size="rail"
      />
      <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </template>
    <template #compose>
      <BulkCompose
        :key="account"
        platform="telegram"
        :account="account"
        :nicks="nicks"
        :limits="LIMITS"
        :modern="store.version > 1"
        :premium="premium"
        @created="open = $event"
      />
    </template>
    <template #run>
      <TelegramBulkCampaign
        v-if="campaign"
        :campaign="campaign"
        :back="siblings"
        @back="open = ''"
      />
    </template>
  </BulkPage>
</template>

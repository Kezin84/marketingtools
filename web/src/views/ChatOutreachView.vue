<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Layers } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import BulkList from '@/components/outreach/BulkList.vue';
import ChatBulkCampaign from '@/components/outreach/ChatBulkCampaign.vue';
import ChatBulkDraft from '@/components/outreach/ChatBulkDraft.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageRail from '@/components/page/PageRail.vue';
import { MANY, OUTREACH_NICK_KEY as NICK_KEY, scopeKey, useOutreachStore } from '@/stores/outreach';
import { useZaloStore } from '@/stores/zalo';
import { AI_GROUP_LABEL } from '@/utils/aiApi';
import { chatRun } from '@/utils/bulkView';
import type { PickRow } from '@/utils/nickPicker';
import { nickPicture } from '@/utils/nickPicture';
import {
  OUTREACH_PLATFORMS,
  readPeople,
  type OutreachGroup,
  type OutreachPlatform,
} from '@/utils/outreachApi';
import { platformOf } from '@/utils/platform';

/** Nhắn hàng loạt của các nền tảng. Telegram có trang riêng. */
const props = defineProps<{ group: OutreachGroup }>();

const store = useOutreachStore();
const zalo = useZaloStore();
const route = useRoute();
const pane = ref(false);
/** Đợt đang xem, rỗng là đợt đang soạn */
const campaign = ref('');
const picked = ref('');

const load = computed(() => store.loadState[props.group]);
const scopes = computed(() =>
  OUTREACH_PLATFORMS[props.group].flatMap((platform) => {
    const nicks = store.states[platform]?.nicks || [];
    return [
      ...nicks.map((n) => ({ platform, account: n.id, ready: !n.offline })),
      ...(platform !== 'page' && nicks.length > 1 ? [{ platform, account: MANY, ready: false }] : []),
    ].map((s) => ({ ...s, key: scopeKey(platform as OutreachPlatform, s.account) }));
  })
);
const scope = computed(
  () =>
    scopes.value.find((s) => s.key === picked.value) ||
    scopes.value.find((s) => s.ready) ||
    scopes.value[0]
);
const campaigns = computed(() =>
  scope.value
    ? (store.states[scope.value.platform]?.campaigns || []).filter(
        (c) =>
          scope.value!.account === MANY || c.nicks.some((n) => n.id === scope.value!.account)
      )
    : []
);
const runs = computed(() => campaigns.value.map(chatRun));
const current = computed(() => campaigns.value.find((c) => c.id === campaign.value));
const nick = computed(() => {
  const s = scope.value;
  if (!s) return '';
  if (s.account === MANY) return 'Nhiều nick';
  return store.states[s.platform]?.nicks.find((n) => n.id === s.account)?.name || '';
});
const draft = computed(() =>
  scope.value ? store.draftOf(scope.value.platform, scope.value.account) : null
);
const draftPeople = computed(() => {
  const d = draft.value;
  if (!d || !scope.value) return 0;
  const { platform, account } = scope.value;
  const from =
    platform === 'page'
      ? 'pick'
      : ['zalo', 'whatsapp'].includes(platform) && account !== MANY
        ? d.source
        : 'paste';
  if (from === 'pick') return d.picked.length;
  if (from === 'group') return d.group?.people.length || 0;
  return platform === 'page' ? 0 : readPeople(platform, d.list).people.length;
});

const SECTION: Partial<Record<OutreachPlatform, string>> = { messenger: 'Nick cá nhân', page: 'Trang' };
const rows = computed<PickRow[]>(() =>
  OUTREACH_PLATFORMS[props.group].flatMap((platform) => {
    const info = store.states[platform];
    const busy = new Set(
      (info?.campaigns || [])
        .filter((c) => c.state === 'running')
        .flatMap((c) => c.nicks.map((n) => n.id))
    );
    return (info?.nicks || []).map((n) => ({
      id: scopeKey(platform, n.id),
      name: n.name,
      section: props.group === 'facebook' ? SECTION[platform] : undefined,
      live: !n.offline,
      off: Boolean(n.offline),
      sub: n.offline
        ? 'Mất kết nối'
        : `${busy.has(n.id) ? 'Đang gửi, ' : ''}${n.today}/${info!.dayMax} người trong 24 giờ`,
      count: 0,
      src: nickPicture(platform, n.id),
    }));
  })
);
/** Chia một danh sách cho nhiều nick. Trang thì không chia được. */
const top = computed(() => {
  const s = scopes.value.find((x) => x.account === MANY);
  if (!s) return undefined;
  const n = store.states[s.platform]?.nicks.length || 0;
  return {
    id: s.key,
    name: 'Chia nhiều nick',
    short: 'Nhiều nick',
    sub: props.group === 'facebook' ? `${n} nick cá nhân` : `${n} nick`,
    icon: Layers,
  };
});

function pick(key: string): void {
  picked.value = key;
  campaign.value = '';
  localStorage.setItem(NICK_KEY + props.group, key);
}
watch(
  () => props.group,
  (group) => {
    picked.value = localStorage.getItem(NICK_KEY + group) || '';
    campaign.value = '';
    store.setViewing(group);
  },
  { immediate: true }
);
// Bấm thông báo thì mở đúng nick và phần tiến độ
watch(
  [() => route.query.acc, () => scopes.value.length],
  ([acc]) => {
    const found = typeof acc === 'string' && scopes.value.find((s) => s.account === acc);
    if (!found || platformOf(route.path) !== props.group) return;
    picked.value = found.key;
    // Mở đúng đợt đang gửi của nick này
    const run = campaigns.value.find((c) => c.state === 'running') || campaigns.value[0];
    if (!run) return;
    campaign.value = run.id;
    pane.value = true;
  },
  { immediate: true }
);
function created(id: string): void {
  campaign.value = id;
  void store.load(props.group);
}
onMounted(() => {
  // Để có ảnh đại diện của nick Zalo
  if (zalo.loadState === 'idle') void zalo.load();
});
onBeforeUnmount(() => store.setViewing(null));
</script>

<template>
  <PageGate v-if="load === 'idle'" loading />
  <PageGate
    v-else-if="load !== 'ready'"
    :title="
      load === 'outdated'
        ? 'Worker trên điện thoại chưa có phần nhắn hàng loạt'
        : 'Chưa kết nối được worker'
    "
    :text="load === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : store.loadError"
  >
    <button type="button" class="pbtn is-main" @click="store.load(group)">Thử lại</button>
  </PageGate>
  <PageGate
    v-else-if="!scope"
    title="Chưa có nick nào để gửi"
    :text="
      group === 'facebook'
        ? 'Bật tin nhắn cho nick cá nhân, hoặc bật Trang rồi quay lại đây.'
        : `Thêm nick ${AI_GROUP_LABEL[group]} rồi quay lại đây.`
    "
  >
    <template v-if="group === 'facebook'">
      <RouterLink to="/facebook/personal" class="pbtn is-main">Nick cá nhân</RouterLink>
      <RouterLink to="/facebook/pages" class="pbtn">Trang</RouterLink>
    </template>
    <RouterLink v-else :to="`/${group}`" class="pbtn is-main"
      >Thêm nick {{ AI_GROUP_LABEL[group] }}</RouterLink
    >
  </PageGate>

  <PageColumns v-else :open="pane">
    <template #rail>
      <PageRail
        :model-value="scope.key"
        :title="group === 'facebook' ? 'Nick và Trang' : `Nick ${AI_GROUP_LABEL[group]}`"
        :add-to="group === 'facebook' ? '/facebook/personal' : `/${group}`"
        :rows="rows"
        :top="top"
        @update:model-value="pick"
      />
    </template>
    <template #list>
      <BulkList
        v-model="campaign"
        :nick="nick"
        :runs="runs"
        :draft-name="draft?.name || ''"
        :draft-people="draftPeople"
        @open="pane = true"
      >
        <template v-if="scope.account !== MANY" #lead>
          <AiNickAvatar :id="scope.account" :platform="scope.platform" :name="nick" size="rail" />
        </template>
        <template v-else #lead
          ><span class="rail-all"><Layers class="h-1/2 w-1/2" /></span
        ></template>
      </BulkList>
    </template>
    <ChatBulkCampaign
      v-if="current"
      :group="group"
      :campaign="current"
      @back="
        pane = false;
        campaign = '';
      "
    />
    <ChatBulkDraft
      v-else
      :key="scope.key"
      :platform="scope.platform"
      :account="scope.account"
      :nick="nick"
      @created="created"
      @back="pane = false"
    />
  </PageColumns>
</template>

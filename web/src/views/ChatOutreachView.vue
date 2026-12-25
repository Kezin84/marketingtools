<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Loader2 } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import ChatOutreachForm from '@/components/outreach/ChatOutreachForm.vue';
import ChatOutreachRail from '@/components/outreach/ChatOutreachRail.vue';
import ChatOutreachResults from '@/components/outreach/ChatOutreachResults.vue';
import { MANY, OUTREACH_NICK_KEY as NICK_KEY, scopeKey, useOutreachStore } from '@/stores/outreach';
import { useZaloStore } from '@/stores/zalo';
import { AI_GROUP_LABEL } from '@/utils/aiApi';
import {
  OUTREACH_PLATFORMS,
  type OutreachGroup,
  type OutreachPlatform,
} from '@/utils/outreachApi';
import { platformOf } from '@/utils/platform';

/** Chào khách hàng loạt của các nền tảng. Telegram có trang riêng. */
const props = defineProps<{ group: OutreachGroup }>();

const store = useOutreachStore();
const zalo = useZaloStore();
const route = useRoute();
const tab = ref<'compose' | 'results'>('compose');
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
const running = computed(() =>
  scope.value
    ? (store.states[scope.value.platform]?.campaigns || []).filter(
        (c) =>
          c.state === 'running' &&
          (scope.value!.account === MANY || c.nicks.some((n) => n.id === scope.value!.account))
      ).length
    : 0
);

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
    tab.value = 'results';
  },
  { immediate: true }
);
function created(id: string): void {
  campaign.value = id;
  tab.value = 'results';
  void store.load(props.group);
}
onMounted(() => {
  // Để có ảnh đại diện của nick Zalo
  if (zalo.loadState === 'idle') void zalo.load();
});
onBeforeUnmount(() => store.setViewing(null));
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-7xl space-y-5">
      <header>
        <h1 class="flex items-center gap-2.5 text-lg font-bold text-white">
          <PlatformIcon :name="group" class="h-6 w-6 shrink-0" />
          Chào khách {{ AI_GROUP_LABEL[group] }}
        </h1>
        <p class="mt-1 text-slate-400">
          Nhắn lời chào cho cả danh sách, từng người một, cách nhau ngẫu nhiên.
        </p>
      </header>

      <p v-if="load === 'idle'" class="flex items-center justify-center gap-2 py-16 text-slate-400">
        <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang hỏi worker...
      </p>
      <div
        v-else-if="load !== 'ready' || !scope"
        class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <template v-if="load === 'ready'">
          <p class="font-semibold text-white">Chưa có nick nào để gửi</p>
          <p class="mt-1 text-slate-400">
            {{
              group === 'facebook'
                ? 'Bật tin nhắn cho nick cá nhân, hoặc bật Trang rồi quay lại đây.'
                : `Thêm nick ${AI_GROUP_LABEL[group]} rồi quay lại đây.`
            }}
          </p>
          <div class="mt-3 flex flex-wrap gap-2">
            <RouterLink
              v-for="l in group === 'facebook'
                ? [
                    { to: '/facebook/personal', label: 'Nick cá nhân' },
                    { to: '/facebook/pages', label: 'Trang' },
                  ]
                : [{ to: `/${group}`, label: `Nick ${AI_GROUP_LABEL[group]}` }]"
              :key="l.to"
              :to="l.to"
              class="rounded-xl border border-slate-700 px-4 py-2 font-semibold hover:bg-slate-800"
              >{{ l.label }}</RouterLink
            >
          </div>
        </template>
        <template v-else>
          <p class="font-semibold text-white">
            {{
              load === 'outdated'
                ? 'Worker trên điện thoại chưa có phần chào khách'
                : 'Chưa kết nối được worker'
            }}
          </p>
          <p class="mt-1 text-slate-400">
            {{ load === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : store.loadError }}
          </p>
          <button
            type="button"
            class="mt-3 cursor-pointer rounded-xl border border-slate-700 px-4 py-2 font-semibold hover:bg-slate-800"
            @click="store.load(group)"
          >
            Thử lại
          </button>
        </template>
      </div>

      <div
        v-else
        class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[232px_minmax(0,1fr)] xl:grid-cols-[232px_minmax(0,1fr)_380px]"
      >
        <ChatOutreachRail
          :model-value="scope.key"
          :group="group"
          class="min-w-0 lg:sticky lg:top-0 lg:row-span-2 xl:row-span-1"
          @update:model-value="pick"
        />
        <div
          role="tablist"
          aria-label="Mục"
          class="flex min-w-0 gap-1 rounded-xl bg-slate-900 p-1 font-semibold xl:hidden"
        >
          <button
            v-for="t in [
              { id: 'compose' as const, label: 'Soạn' },
              { id: 'results' as const, label: 'Tiến độ' },
            ]"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="tab === t.id"
            class="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 transition"
            :class="tab === t.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
            @click="tab = t.id"
          >
            {{ t.label }}
            <span
              v-if="t.id === 'results' && running"
              class="rounded-full bg-emerald-500 px-1.5 text-[10px] leading-4 text-slate-950"
              >{{ running }}</span
            >
          </button>
        </div>
        <ChatOutreachForm
          :platform="scope.platform"
          :account="scope.account"
          class="min-w-0 xl:block"
          :class="{ hidden: tab !== 'compose' }"
          @created="created"
        />
        <ChatOutreachResults
          v-model="campaign"
          :group="group"
          :platform="scope.platform"
          :account="scope.account"
          class="min-w-0 xl:block"
          :class="{ hidden: tab !== 'results' }"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeftRight,
  Bot,
  Check,
  ExternalLink,
  Loader2,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-vue-next';
import AiDraftCard from '@/components/ai/AiDraftCard.vue';
import AiExchangeDialog from '@/components/ai/AiExchangeDialog.vue';
import AiExchanges from '@/components/ai/AiExchanges.vue';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import AiNickRail from '@/components/ai/AiNickRail.vue';
import AiNicks from '@/components/ai/AiNicks.vue';
import AiScripts from '@/components/ai/AiScripts.vue';
import AiSettingsForm from '@/components/ai/AiSettingsForm.vue';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useZaloStore } from '@/stores/zalo';
import {
  AI_GROUP_LABEL,
  aiGroupOf,
  aiNickLabel,
  type AiGroup,
  type AiPlatform,
} from '@/utils/aiApi';
import { aiSettingsPath, isFacebookPath, isZaloPath } from '@/utils/platform';
import { formatDateTimeVN } from '@/utils/time';

const ai = useAiReplyStore();
const zalo = useZaloStore();
const route = useRoute();
const router = useRouter();

const TABS = [
  { id: 'drafts', label: 'Chờ duyệt' },
  { id: 'nicks', label: 'Bật tắt' },
  { id: 'scripts', label: 'Kịch bản' },
  { id: 'logs', label: 'Đã trả lời' },
  { id: 'exchanges', label: 'Gửi & nhận' },
  { id: 'settings', label: 'Thông tin shop' },
] as const;
const KIND = {
  auto: { label: 'Tự gửi', cls: 'bg-emerald-500/15 text-emerald-300' },
  approved: { label: 'Bạn duyệt', cls: 'bg-sky-500/15 text-sky-300' },
  ignored: { label: 'Không cần trả lời', cls: 'bg-slate-700/70 text-slate-300' },
};

const tab = ref<(typeof TABS)[number]['id']>('drafts');
/** Trang của nền tảng nào chỉ hiện nền tảng đó */
const group = computed<AiGroup>(() =>
  isFacebookPath(route.path) ? 'facebook' : isZaloPath(route.path) ? 'zalo' : 'telegram'
);
/** Mã nick đang xem, rỗng = mọi nick của nền tảng */
const picked = ref('');
/** Lượt hỏi AI đang mở xem */
const exchange = ref('');
watch(
  () => [group.value, route.query.tab, route.query.acc] as const,
  ([now, wanted, acc], before) => {
    if (typeof acc === 'string') picked.value = acc;
    else if (now !== before?.[0]) picked.value = '';
    tab.value = TABS.find((t) => t.id === wanted)?.id || tab.value;
    exchange.value = '';
  },
  { immediate: true }
);

const accounts = computed(() =>
  ai.state.accounts.filter((a) => aiGroupOf(a.platform) === group.value)
);
// Nick bị xóa thì quay về xem chung
watch(
  () => ai.loadState === 'ready' && picked.value && !accounts.value.some((a) => a.key === picked.value),
  (gone) => {
    if (gone) picked.value = '';
  },
  { immediate: true }
);
const inView = (x: { platform: AiPlatform; account: string }): boolean =>
  picked.value
    ? `${x.platform}:${x.account}` === picked.value
    : aiGroupOf(x.platform) === group.value;
const drafts = computed(() => ai.state.drafts.filter(inView));
const logs = computed(() => ai.state.logs.filter(inView));
/** Nick vừa gọi AI bị lỗi. Worker cũ chỉ có một lỗi chung */
const troubles = computed(() => {
  const list = accounts.value
    .filter((a) => a.lastError && (!picked.value || a.key === picked.value))
    .map((a) => ({ key: a.key, text: `${aiNickLabel(a.platform, a.name)}: ${a.lastError}` }));
  return ai.hasScripts || !ai.state.lastError ? list : [{ key: '', text: ai.state.lastError }];
});
const nickOf = (platform: AiPlatform, id: string): string =>
  ai.state.accounts.find((a) => a.platform === platform && a.id === id)?.name || 'đã xóa';

const steps = computed(() => [
  ai.hasModels
    ? { done: ai.state.hasKey, label: 'Thêm model AI', tab: 'models' as const }
    : { done: ai.state.hasKey, label: 'Nhập khóa API', tab: 'settings' as const },
  { done: ai.state.hasKnowledge, label: 'Ghi thông tin shop', tab: 'settings' as const },
  {
    done: accounts.value.some((a) => a.mode !== 'off'),
    label: 'Bật nick muốn dùng',
    tab: 'nicks' as const,
  },
]);
function openStep(id: (typeof steps.value)[number]['tab']): void {
  if (id === 'models') void router.push(aiSettingsPath(route.path));
  else tab.value = id;
}
const setupDone = computed(() => steps.value.every((s) => s.done));

onMounted(() => {
  ai.setViewing(true);
  // Để có ảnh đại diện của nick Zalo
  if (zalo.loadState === 'idle') void zalo.load();
});
onBeforeUnmount(() => ai.setViewing(false));
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-6xl space-y-5">
      <header>
        <div class="flex items-center justify-between gap-3">
          <h1 class="flex items-center gap-2.5 text-lg font-bold text-white">
            <PlatformIcon :name="group" class="h-6 w-6 shrink-0" />
            Phản hồi AI {{ AI_GROUP_LABEL[group] }}
          </h1>
          <RouterLink
            :to="aiSettingsPath(route.path)"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
          >
            <SlidersHorizontal class="h-3.5 w-3.5" /> Cài đặt AI
          </RouterLink>
        </div>
        <p class="mt-1 text-slate-400">
          AI đọc tin khách nhắn riêng rồi soạn hoặc tự trả lời. Trang này chỉ hiện nick
          {{ AI_GROUP_LABEL[group] }}.
        </p>
      </header>

      <p
        v-if="ai.loadState === 'idle'"
        class="flex items-center justify-center gap-2 py-16 text-slate-400"
      >
        <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang hỏi worker...
      </p>
      <div
        v-else-if="ai.loadState !== 'ready'"
        class="rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <p class="font-semibold text-white">
          {{
            ai.loadState === 'outdated'
              ? 'Worker trên điện thoại chưa có phần phản hồi AI'
              : 'Chưa kết nối được worker'
          }}
        </p>
        <p class="mt-1 text-slate-400">
          {{ ai.loadState === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : ai.loadError }}
        </p>
        <button
          type="button"
          class="mt-3 rounded-xl border border-slate-700 px-4 py-2 font-semibold hover:bg-slate-800"
          @click="ai.load()"
        >
          Thử lại
        </button>
      </div>

      <div v-else class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[232px_minmax(0,1fr)]">
        <AiNickRail v-model="picked" :group="group" class="min-w-0 lg:sticky lg:top-0" />
        <div class="min-w-0 space-y-4">
        <div
          role="tablist"
          aria-label="Mục"
          class="flex gap-1 overflow-x-auto rounded-xl bg-slate-900 p-1 text-xs font-semibold sm:text-sm"
        >
          <button
            v-for="t in TABS"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="tab === t.id"
            class="flex flex-auto shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-2 whitespace-nowrap transition"
            :class="tab === t.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
            @click="tab = t.id"
          >
            {{ t.label }}
            <span
              v-if="t.id === 'drafts' && drafts.length"
              class="rounded-full bg-red-500 px-1.5 text-[10px] leading-4 text-white"
              >{{ drafts.length }}</span
            >
          </button>
        </div>

        <p
          v-if="ai.state.stopped"
          role="alert"
          class="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-rose-200"
        >
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
          <span class="min-w-0"
            >{{ ai.state.stopped }}
            <RouterLink :to="aiSettingsPath(route.path)" class="font-semibold underline">Mở Cài đặt AI</RouterLink></span
          >
        </p>
        <p
          v-for="x in ai.state.stopped ? [] : troubles"
          :key="x.key"
          role="alert"
          class="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-rose-200"
        >
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
          <span class="min-w-0 break-words">Lần gọi AI gần nhất bị lỗi. {{ x.text }}</span>
        </p>

        <template v-if="tab === 'drafts'">
          <div v-if="drafts.length" class="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            <AiDraftCard
              v-for="d in drafts"
              :key="`${d.platform}|${d.account}|${d.chat}`"
              :draft="d"
              :nick="nickOf(d.platform, d.account)"
              @exchange="exchange = $event"
            />
          </div>
          <div
            v-else
            class="rounded-2xl border border-slate-800 bg-slate-900/70 px-5 py-10 text-center"
          >
            <Bot class="mx-auto h-9 w-9 text-slate-600" />
            <p v-if="setupDone" class="mt-2 text-slate-400">
              Không có câu nào chờ duyệt. Khách nhắn tới thì câu AI soạn hiện ở đây.
            </p>
            <template v-else>
              <p class="mt-2 font-semibold text-white">Làm xong ba bước này là dùng được</p>
              <ol class="mx-auto mt-4 max-w-xs space-y-2 text-left">
                <li v-for="(s, i) in steps" :key="s.label">
                  <button
                    type="button"
                    class="flex w-full items-center gap-3 rounded-xl border border-slate-800 px-3.5 py-2.5 text-left hover:bg-slate-800/60"
                    @click="openStep(s.tab)"
                  >
                    <span
                      class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                      :class="s.done ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-slate-200'"
                    >
                      <Check v-if="s.done" class="h-3.5 w-3.5" aria-label="Xong" />
                      <template v-else>{{ i + 1 }}</template>
                    </span>
                    <span :class="s.done ? 'text-slate-400 line-through' : 'text-slate-100'">{{
                      s.label
                    }}</span>
                  </button>
                </li>
              </ol>
            </template>
          </div>
        </template>

        <AiNicks v-else-if="tab === 'nicks'" :group="group" :account="picked" />

        <template v-else-if="tab === 'scripts' || tab === 'exchanges'">
          <p
            v-if="!ai.hasScripts"
            class="rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-10 text-center text-slate-400"
          >
            Worker trên điện thoại chưa có phần này. Cài bản worker mới là dùng được.
          </p>
          <AiScripts
            v-else-if="tab === 'scripts'"
            :group="group"
            :account="picked"
            @exchange="exchange = $event"
          />
          <AiExchanges v-else :group="group" :account="picked" @open="exchange = $event" />
        </template>

        <template v-else-if="tab === 'logs'">
          <ul
            v-if="logs.length"
            class="divide-y divide-slate-800/80 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70"
          >
            <li v-for="l in logs" :key="l.id" class="flex gap-3 px-4 py-3.5">
              <AiNickAvatar
                :id="l.account"
                :platform="l.platform"
                :name="nickOf(l.platform, l.account)"
              />
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <b class="min-w-0 truncate text-white">{{ l.name }}</b>
                  <span
                    class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                    :class="KIND[l.kind].cls"
                    >{{ KIND[l.kind].label }}</span
                  >
                  <span
                    v-if="l.script"
                    class="max-w-48 truncate rounded-full bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold text-violet-300"
                    >{{ l.script }}</span
                  >
                  <span class="ml-auto flex shrink-0">
                  <button
                    v-if="l.exchange"
                    type="button"
                    class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    title="Xem đã gửi gì cho AI và AI trả về gì"
                    :aria-label="`Xem đã gửi gì cho AI về ${l.name}`"
                    @click="exchange = l.exchange"
                  >
                    <ArrowLeftRight class="h-4 w-4" />
                  </button>
                  <RouterLink
                    v-if="l.url"
                    :to="l.url"
                    class="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    title="Mở cuộc trò chuyện"
                    :aria-label="`Mở cuộc trò chuyện với ${l.name}`"
                    ><ExternalLink class="h-4 w-4"
                  /></RouterLink>
                  </span>
                </div>
                <p class="text-xs text-slate-500">
                  {{ aiNickLabel(l.platform, nickOf(l.platform, l.account)) }} ·
                  {{ formatDateTimeVN(l.at) }}
                </p>
                <p class="mt-1.5 break-words whitespace-pre-line text-slate-400">
                  {{ l.question }}
                </p>
                <p
                  v-if="l.text"
                  class="mt-1 break-words whitespace-pre-line"
                  :class="l.kind === 'ignored' ? 'text-xs text-slate-500' : 'text-slate-100'"
                >
                  {{ l.kind === 'ignored' ? l.text : `↳ ${l.text}` }}
                </p>
                <p v-if="l.check" class="mt-1.5 flex items-start gap-1.5 text-xs text-amber-300">
                  <TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span class="min-w-0 break-words">Bạn nên xem lại: {{ l.check }}</span>
                </p>
              </div>
            </li>
          </ul>
          <p
            v-else
            class="rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-10 text-center text-slate-400"
          >
            AI chưa trả lời ai.
          </p>
        </template>
        <!-- Giữ lại chữ đang gõ dở khi xem sang mục khác -->
        <KeepAlive
          ><AiSettingsForm
            v-if="tab === 'settings'"
            :group="group"
            :account="picked"
            @exchange="exchange = $event"
        /></KeepAlive>
        </div>
      </div>
    </div>
    <AiExchangeDialog v-if="exchange" :id="exchange" @close="exchange = ''" />
  </div>
</template>

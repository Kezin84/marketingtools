<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeftRight,
  Bot,
  Check,
  CheckCheck,
  ExternalLink,
  Layers,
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
import PageTabs from '@/components/layout/PageTabs.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageWide from '@/components/page/PageWide.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloStore } from '@/stores/zalo';
import { aiApi, aiGroupOf, aiNickLabel, type AiGroup, type AiPlatform } from '@/utils/aiApi';
import { AI_MODE_LABEL } from '@/utils/aiMode';
import { aiSettingsPath, platformOf } from '@/utils/platform';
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
  auto: { label: 'Tự gửi', cls: 'bg-[#1f7a45] text-white' },
  approved: { label: 'Bạn duyệt', cls: 'bg-(--chat-own) text-white' },
  ignored: { label: 'Không cần trả lời', cls: 'bg-[#42525f] text-white' },
};

const tab = ref<(typeof TABS)[number]['id']>('drafts');
/** Trang của nền tảng nào chỉ hiện nền tảng đó */
const group = computed<AiGroup>(() => platformOf(route.path));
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
  () =>
    ai.loadState === 'ready' && picked.value && !accounts.value.some((a) => a.key === picked.value),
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
const running = computed(() => accounts.value.filter((a) => a.mode !== 'off').length);
const pickedNick = computed(() => accounts.value.find((a) => a.key === picked.value));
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

// ---- Gửi hết một lượt ----
const confirm = useConfirmStore();
const toast = useToastStore();
/** Câu đã sửa trong từng thẻ */
const edits = ref<Record<string, string>>({});
const sendingAll = ref(0);
/** Câu AI không chắc thì vẫn phải xem từng câu */
const sure = computed(() =>
  drafts.value.filter((d) => !d.human && !d.reason && (edits.value[d.id] ?? d.text).trim())
);
let alive = true;
async function sendAll(): Promise<void> {
  const list = sure.value.map((d) => ({ id: d.id, text: (edits.value[d.id] ?? d.text).trim() }));
  const left = drafts.value.length - list.length;
  const ok = await confirm.ask({
    title: `Gửi cả ${list.length} tin?`,
    message: 'Gửi lần lượt từng tin, đúng như chữ đang hiện trong thẻ.',
    detail: left ? `Còn ${left} câu AI không chắc thì để lại cho bạn xem.` : undefined,
    confirmText: 'Gửi hết',
    variant: 'primary',
  });
  if (!ok) return;
  let failed = 0;
  let error = '';
  for (const [i, d] of list.entries()) {
    if (!alive) return;
    sendingAll.value = list.length - i;
    // Vừa bỏ hoặc vừa gửi tay trong lúc chờ thì thôi
    if (!ai.state.drafts.some((x) => x.id === d.id)) continue;
    try {
      await ai.act(() => aiApi.send(d.id, d.text));
    } catch (err) {
      failed++;
      error = (err as Error).message;
    }
    if (i < list.length - 1) await new Promise((r) => window.setTimeout(r, 1500));
  }
  sendingAll.value = 0;
  if (failed) toast.error(`${failed} tin chưa gửi được: ${error}`);
  else toast.success(`Đã gửi ${list.length} tin`);
}

onMounted(() => {
  ai.setViewing(true);
  // Để có ảnh đại diện của nick Zalo
  if (zalo.loadState === 'idle') void zalo.load();
});
onBeforeUnmount(() => {
  alive = false;
  ai.setViewing(false);
});
</script>

<template>
  <PageGate v-if="ai.loadState === 'idle'" loading />
  <PageGate
    v-else-if="ai.loadState !== 'ready'"
    :title="
      ai.loadState === 'outdated'
        ? 'Worker trên điện thoại chưa có phần phản hồi AI'
        : 'Chưa kết nối được worker'
    "
    :text="ai.loadState === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : ai.loadError"
  >
    <button type="button" class="pbtn is-main" @click="ai.load()">Thử lại</button>
  </PageGate>
  <PageWide
    v-else
    title="Trả lời tự động"
    :sub="
      pickedNick
        ? `${pickedNick.name} · ${AI_MODE_LABEL[pickedNick.mode]}`
        : `AI đang bật ở ${running} nick`
    "
  >
    <template #rail><AiNickRail v-model="picked" :group="group" /></template>
    <template #lead>
      <AiNickAvatar
        v-if="pickedNick"
        :id="pickedNick.id"
        :platform="pickedNick.platform"
        :name="pickedNick.name"
        size="rail"
      />
      <span v-else class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </template>
    <template #tabs><PageTabs embedded class="lg:w-56" /></template>
    <template #actions>
      <RouterLink
        :to="aiSettingsPath(route.path)"
        class="icon-btn"
        title="Cài đặt AI"
        aria-label="Cài đặt AI"
        ><SlidersHorizontal class="h-4.5 w-4.5"
      /></RouterLink>
    </template>
    <template #filters>
      <div class="flex items-center gap-2 max-lg:flex-wrap">
        <div
          role="tablist"
          aria-label="Mục"
          class="no-scrollbar flex min-w-0 flex-1 gap-1.5 overflow-x-auto"
        >
          <button
            v-for="t in TABS"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="tab === t.id"
            class="chip"
            :class="tab === t.id ? 'is-on' : ''"
            @click="tab = t.id"
          >
            {{ t.label }}
            <span v-if="t.id === 'drafts' && drafts.length" class="tabular-nums">{{
              drafts.length
            }}</span>
          </button>
        </div>
        <button
          v-if="tab === 'drafts' && (sure.length > 1 || sendingAll)"
          type="button"
          class="pbtn max-lg:w-full"
          :disabled="sendingAll > 0"
          @click="sendAll"
        >
          <Loader2 v-if="sendingAll" class="h-4 w-4 animate-spin" />
          <CheckCheck v-else class="h-4 w-4" />
          {{ sendingAll ? `Đang gửi, còn ${sendingAll} tin` : `Gửi cả ${sure.length} tin` }}
        </button>
      </div>
    </template>
    <div class="min-h-0 flex-1 overflow-y-auto p-3 lg:p-5 lg:pt-4">
      <div class="space-y-4" :class="tab === 'drafts' ? '' : 'max-w-5xl'">
        <p
          v-if="ai.state.stopped"
          role="alert"
          class="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[#ffb4a8]"
        >
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
          <span class="min-w-0"
            >{{ ai.state.stopped }}
            <RouterLink :to="aiSettingsPath(route.path)" class="font-semibold underline"
              >Mở Cài đặt AI</RouterLink
            ></span
          >
        </p>
        <p
          v-for="x in ai.state.stopped ? [] : troubles"
          :key="x.key"
          role="alert"
          class="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[#ffb4a8]"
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
              @text="edits[d.id] = $event"
            />
          </div>
          <div v-else class="rounded-2xl px-5 py-10 text-center bg-[#17212b]">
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
                    class="flex w-full items-center gap-3 rounded-xl border border-black/25 px-3.5 py-2.5 text-left hover:bg-slate-800/60"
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
            class="rounded-2xl px-4 py-10 text-center text-slate-400 bg-[#17212b]"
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
            class="divide-y divide-slate-800/80 overflow-hidden rounded-2xl bg-[#17212b]"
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
                    class="rounded-full px-2 py-0.5 text-xs font-semibold"
                    :class="KIND[l.kind].cls"
                    >{{ KIND[l.kind].label }}</span
                  >
                  <span
                    v-if="l.script"
                    class="max-w-48 truncate rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-semibold text-violet-300"
                    >{{ l.script }}</span
                  >
                  <span class="ml-auto flex shrink-0">
                    <button
                      v-if="l.exchange"
                      type="button"
                      class="icon-btn !h-7 !w-7"
                      title="Xem đã gửi gì cho AI và AI trả về gì"
                      :aria-label="`Xem đã gửi gì cho AI về ${l.name}`"
                      @click="exchange = l.exchange"
                    >
                      <ArrowLeftRight class="h-4 w-4" />
                    </button>
                    <RouterLink
                      v-if="l.url"
                      :to="l.url"
                      class="icon-btn !h-7 !w-7"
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
                <p v-if="l.check" class="mt-1.5 flex items-start gap-1.5 text-xs text-[#ffc857]">
                  <TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span class="min-w-0 break-words">Bạn nên xem lại: {{ l.check }}</span>
                </p>
              </div>
            </li>
          </ul>
          <p v-else class="rounded-2xl px-4 py-10 text-center text-slate-400 bg-[#17212b]">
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
    <AiExchangeDialog v-if="exchange" :id="exchange" @close="exchange = ''" />
  </PageWide>
</template>

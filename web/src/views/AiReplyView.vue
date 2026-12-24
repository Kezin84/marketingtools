<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Bot, Check, ExternalLink, Loader2, TriangleAlert } from 'lucide-vue-next';
import AiDraftCard from '@/components/ai/AiDraftCard.vue';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import AiNicks from '@/components/ai/AiNicks.vue';
import AiSettingsForm from '@/components/ai/AiSettingsForm.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useZaloStore } from '@/stores/zalo';
import { AI_PLATFORM_LABEL, aiGroupOf, type AiGroup, type AiPlatform } from '@/utils/aiApi';
import { isFacebookPath, isZaloPath } from '@/utils/platform';
import { formatDateTimeVN } from '@/utils/time';

const ai = useAiReplyStore();
const zalo = useZaloStore();
const route = useRoute();

const TABS = [
  { id: 'drafts', label: 'Chờ duyệt' },
  { id: 'nicks', label: 'Chọn nick' },
  { id: 'logs', label: 'Đã trả lời' },
  { id: 'settings', label: 'Cài đặt' },
] as const;
const GROUPS: Array<{ id: AiGroup | 'all'; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'zalo', label: 'Zalo' },
];
const KIND = {
  auto: { label: 'Tự gửi', cls: 'bg-emerald-500/15 text-emerald-300' },
  approved: { label: 'Bạn duyệt', cls: 'bg-sky-500/15 text-sky-300' },
  ignored: { label: 'Không cần trả lời', cls: 'bg-slate-700/70 text-slate-300' },
};

const tab = ref<(typeof TABS)[number]['id']>(
  TABS.find((t) => t.id === route.query.tab)?.id || 'drafts'
);
const group = ref<AiGroup | 'all'>('all');
// Mở từ menu của nền tảng nào thì xem nền tảng đó trước
watch(
  () => route.path,
  (path) => {
    if (isFacebookPath(path)) group.value = 'facebook';
    else if (isZaloPath(path)) group.value = 'zalo';
    else if (path === '/ai-reply') group.value = 'telegram';
  },
  { immediate: true }
);

const inGroup = (p: AiPlatform, g = group.value): boolean => g === 'all' || aiGroupOf(p) === g;
const drafts = computed(() => ai.state.drafts.filter((d) => inGroup(d.platform)));
const logs = computed(() => ai.state.logs.filter((l) => inGroup(l.platform)));
const draftsIn = (g: AiGroup | 'all'): number =>
  ai.state.drafts.filter((d) => inGroup(d.platform, g)).length;
const nickOf = (platform: AiPlatform, id: string): string =>
  ai.state.accounts.find((a) => a.platform === platform && a.id === id)?.name || 'đã xóa';

const steps = computed(() => [
  { done: ai.state.hasKey, label: 'Nhập khóa API', tab: 'settings' as const },
  { done: ai.state.hasKnowledge, label: 'Ghi thông tin shop', tab: 'settings' as const },
  {
    done: ai.state.accounts.some((a) => a.mode !== 'off'),
    label: 'Bật nick muốn dùng',
    tab: 'nicks' as const,
  },
]);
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
    <div class="mx-auto max-w-5xl space-y-5">
      <header>
        <h1 class="text-lg font-bold text-white">Phản hồi AI</h1>
        <p class="mt-1 text-slate-400">
          AI đọc tin khách nhắn riêng rồi soạn hoặc tự trả lời, dùng cho Telegram, Facebook và Zalo.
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

      <template v-else>
        <div
          role="tablist"
          aria-label="Mục"
          class="grid grid-cols-4 gap-1 rounded-xl bg-slate-900 p-1 text-xs font-semibold sm:text-sm"
        >
          <button
            v-for="t in TABS"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="tab === t.id"
            class="flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-1 py-2 whitespace-nowrap transition"
            :class="tab === t.id ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
            @click="tab = t.id"
          >
            {{ t.label }}
            <span
              v-if="t.id === 'drafts' && draftsIn('all')"
              class="rounded-full bg-red-500 px-1.5 text-[10px] leading-4 text-white"
              >{{ draftsIn('all') }}</span
            >
          </button>
        </div>

        <p
          v-if="ai.state.lastError"
          role="alert"
          class="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-rose-200"
        >
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
          Lần gọi AI gần nhất bị lỗi: {{ ai.state.lastError }}
        </p>

        <div
          v-if="tab !== 'settings'"
          role="group"
          aria-label="Lọc nền tảng"
          class="flex flex-wrap gap-1.5"
        >
          <button
            v-for="g in GROUPS"
            :key="g.id"
            type="button"
            :aria-pressed="group === g.id"
            class="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition"
            :class="
              group === g.id
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-slate-700 text-slate-300 hover:bg-slate-800'
            "
            @click="group = g.id"
          >
            {{ g.label }}
            <span v-if="tab === 'drafts' && draftsIn(g.id)" class="tabular-nums opacity-80">{{
              draftsIn(g.id)
            }}</span>
          </button>
        </div>

        <template v-if="tab === 'drafts'">
          <div v-if="drafts.length" class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <AiDraftCard
              v-for="d in drafts"
              :key="`${d.platform}|${d.account}|${d.chat}`"
              :draft="d"
              :nick="nickOf(d.platform, d.account)"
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
                    @click="tab = s.tab"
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

        <AiNicks v-else-if="tab === 'nicks'" :group="group" />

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
                  <RouterLink
                    v-if="l.url"
                    :to="l.url"
                    class="ml-auto shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    title="Mở cuộc trò chuyện"
                    :aria-label="`Mở cuộc trò chuyện với ${l.name}`"
                    ><ExternalLink class="h-4 w-4"
                  /></RouterLink>
                </div>
                <p class="text-xs text-slate-500">
                  {{ AI_PLATFORM_LABEL[l.platform] }} · nick {{ nickOf(l.platform, l.account) }} ·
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
        <KeepAlive><AiSettingsForm v-if="tab === 'settings'" /></KeepAlive>
      </template>
    </div>
  </div>
</template>

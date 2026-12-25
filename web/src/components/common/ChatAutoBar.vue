<script lang="ts">
/** Worker cũ chưa có phần này thì một lúc sau mới hỏi lại */
const OUTDATED_MS = 5 * 60_000;
let outdatedUntil = 0;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Bot, MessageSquareHeart } from 'lucide-vue-next';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import type { AiPlatform } from '@/utils/aiApi';
import { aiSettingsPath } from '@/utils/platform';
import { chatAutoApi, type ChatAutoView } from '@/utils/chatAutoApi';
import { WorkerOutdatedError } from '@/utils/facebookApi';

/** Hai nút dưới tên khách: trả lời AI và trả lời tự động, bật tắt cho riêng khách này. */
const props = defineProps<{
  platform: AiPlatform;
  account: string;
  chat: string;
  name: string;
  nick: string;
  /** Đổi khi có tin mới, để đọc lại trạng thái */
  lastMessage?: string | number;
}>();

const RELOAD_MS = 1_500;
const AI_PAGES: Record<AiPlatform, string> = {
  telegram: '/ai-reply',
  page: '/facebook/ai',
  messenger: '/facebook/ai',
  zalo: '/zalo/ai',
};
const AUTO_PAGES: Record<AiPlatform, { path: string; prefix: string }> = {
  telegram: { path: '/auto-reply', prefix: '' },
  page: { path: '/facebook/auto-reply', prefix: 'page:' },
  messenger: { path: '/facebook/auto-reply', prefix: 'nick:' },
  zalo: { path: '/zalo/auto-reply', prefix: '' },
};

const router = useRouter();
const confirm = useConfirmStore();
const toast = useToastStore();
const aiStore = useAiReplyStore();

const view = ref<ChatAutoView | null>(null);
const failed = ref(false);
const outdated = ref(Date.now() < outdatedUntil);
const busy = ref<'' | 'ai' | 'auto'>('');
let run = 0;
let timer = 0;

const target = () => ({ platform: props.platform, account: props.account, chat: props.chat });

async function load(): Promise<void> {
  if (Date.now() < outdatedUntil || document.hidden) return;
  const at = ++run;
  try {
    const next = await chatAutoApi.get(target());
    if (at !== run) return;
    view.value = next;
    failed.value = false;
    outdated.value = false;
  } catch (err) {
    if (at !== run) return;
    failed.value = !view.value;
    if (!(err instanceof WorkerOutdatedError)) return;
    outdatedUntil = Date.now() + OUTDATED_MS;
    outdated.value = true;
  }
}

watch(
  () => [props.platform, props.account, props.chat].join('|'),
  () => {
    view.value = null;
    failed.value = false;
    void load();
  },
  { immediate: true }
);
// Tự tay rep thì menu nghỉ, chờ worker nhận tin xong rồi mới hỏi lại
watch(
  () => props.lastMessage,
  () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), RELOAD_MS);
  }
);
onMounted(() => document.addEventListener('visibilitychange', load));
onBeforeUnmount(() => {
  run++;
  window.clearTimeout(timer);
  document.removeEventListener('visibilitychange', load);
});

const clock = (ts: number): string =>
  new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

interface Toggle {
  id: 'ai' | 'auto';
  label: string;
  icon: typeof Bot;
  on: boolean;
  /** Vẫn bật nhưng tạm thời không trả lời */
  resting: boolean;
  text: string;
}
const toggles = computed<Toggle[]>(() => {
  const v = view.value;
  const list: Toggle[] = [];
  const unknown = failed.value ? 'Chưa đọc được' : 'Đang xem...';
  const aiOn = Boolean(v && v.ai.hasKey && v.ai.mode !== 'off' && v.ai.chat && !v.ai.archived);
  list.push({
    id: 'ai',
    label: 'Trả lời AI',
    icon: Bot,
    on: aiOn,
    resting: false,
    text: !v
      ? unknown
      : !v.ai.hasKey || v.ai.mode === 'off'
        ? 'Nick chưa bật'
        : !v.ai.chat
          ? 'Tắt với khách này'
          : v.ai.archived
            ? 'Bỏ qua chat lưu trữ'
            : v.ai.mode === 'auto'
              ? 'Tự gửi'
              : 'Soạn sẵn chờ duyệt',
  });
  if (v && !v.auto) return list;
  const a = v?.auto;
  list.push({
    id: 'auto',
    label: 'Trả lời tự động',
    icon: MessageSquareHeart,
    on: Boolean(a && a.account && a.chat && !a.skip),
    resting: Boolean(a?.pausedUntil),
    text: !a
      ? unknown
      : !a.account
        ? 'Nick chưa bật'
        : !a.chat
          ? 'Tắt với khách này'
          : a.skip === 'excluded'
            ? 'Khách ngoại lệ'
            : a.skip === 'archived'
              ? 'Bỏ qua chat lưu trữ'
              : a.pausedUntil
                ? `Menu nghỉ tới ${clock(a.pausedUntil)}`
                : 'Đang bật',
  });
  return list;
});

/** Phải chỉnh ở trang cài đặt thì hỏi rồi đưa tới đó */
async function openSettings(id: 'ai' | 'auto', message: string): Promise<void> {
  const ok = await confirm.ask({
    title: id === 'ai' ? 'Trả lời AI' : 'Trả lời tự động',
    message,
    confirmText: 'Mở cài đặt',
  });
  if (!ok) return;
  if (id === 'ai') {
    if (!view.value?.ai.hasKey && aiStore.hasModels) {
      await router.push(aiSettingsPath(AI_PAGES[props.platform]));
      return;
    }
    const tab = view.value?.ai.hasKey ? 'nicks' : 'settings';
    await router.push({
      path: AI_PAGES[props.platform],
      query: { tab, acc: `${props.platform}:${props.account}` },
    });
    return;
  }
  const { path, prefix } = AUTO_PAGES[props.platform];
  await router.push({ path, query: { acc: prefix + props.account } });
}

async function save(id: 'ai' | 'auto', on: boolean): Promise<void> {
  if (busy.value) return;
  busy.value = id;
  const at = ++run;
  const { name } = props;
  try {
    const next = await chatAutoApi.set({ ...target(), name }, { [id]: on });
    if (at === run) view.value = next;
    if (id === 'ai') void aiStore.load();
    toast.success(
      `${on ? 'Đã bật' : 'Đã tắt'} ${id === 'ai' ? 'trả lời AI' : 'trả lời tự động'} với ${name}`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}

async function click(t: Toggle): Promise<void> {
  const v = view.value;
  if (!v) {
    failed.value = false;
    return load();
  }
  if (busy.value) return;
  if (t.id === 'ai') {
    if (!v.ai.hasKey) return openSettings('ai', 'AI chưa có model nào để dùng. Mở cài đặt để thêm?');
    if (v.ai.mode === 'off') {
      return openSettings(
        'ai',
        `${props.nick} chưa bật trả lời AI. Bật cho nick trước, rồi tắt riêng những khách không muốn AI trả lời.`
      );
    }
    if (v.ai.chat && v.ai.archived) {
      toast.info('AI không trả lời cuộc trò chuyện đã lưu trữ. Bỏ lưu trữ thì AI chạy lại.');
      return;
    }
    return save('ai', !v.ai.chat);
  }
  const a = v.auto;
  if (!a) return;
  if (!a.account) {
    return openSettings(
      'auto',
      `${props.nick} chưa bật trả lời tự động. Bật cho nick trước, rồi tắt riêng những khách không muốn máy trả lời.`
    );
  }
  if (!a.chat) return save('auto', true);
  if (a.skip) {
    return openSettings(
      'auto',
      a.skip === 'excluded'
        ? 'Khách này nằm trong Danh sách ngoại lệ của nick nên máy không trả lời. Mở cài đặt để bỏ ra?'
        : 'Nick đang bỏ qua các cuộc trò chuyện đã lưu trữ. Mở cài đặt để đổi?'
    );
  }
  if (a.pausedUntil) {
    const res = await confirm.askWithChoice({
      title: 'Trả lời tự động đang nghỉ',
      message: `Vừa có người rep tay hoặc khách xin gặp người thật, nên menu và câu hỏi hàng nghỉ tới ${clock(a.pausedUntil)} với khách này.`,
      confirmText: 'Xong',
      choices: [
        { value: 'on', label: 'Cho chạy lại ngay' },
        { value: 'off', label: 'Tắt hẳn với khách này' },
      ],
    });
    if (res.confirmed) await save('auto', res.choice === 'on');
    return;
  }
  return save('auto', false);
}
</script>

<template>
  <div
    v-if="!outdated"
    class="flex shrink-0 gap-2 border-b border-slate-800/80 bg-slate-900/60 px-3 py-1.5 lg:px-4"
  >
    <button
      v-for="t in toggles"
      :key="t.id"
      type="button"
      role="switch"
      :aria-checked="t.on"
      :aria-label="`${t.label} với ${name}: ${t.text}`"
      :title="`${t.label}: ${t.text}`"
      :disabled="(!view && !failed) || busy !== ''"
      class="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border px-2.5 py-1 text-left transition disabled:opacity-60 lg:max-w-64"
      :class="
        t.on && !t.resting
          ? 'border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15'
          : t.on
            ? 'border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/15'
            : 'border-slate-700/80 bg-slate-950/50 hover:bg-slate-800/70'
      "
      @click="click(t)"
    >
      <component
        :is="t.icon"
        class="hidden h-4 w-4 shrink-0 sm:block"
        :class="t.on ? (t.resting ? 'text-amber-300' : 'text-emerald-300') : 'text-slate-400'"
      />
      <span class="min-w-0 flex-1 leading-tight">
        <span class="block truncate text-xs font-semibold text-slate-100">{{ t.label }}</span>
        <span
          class="block truncate text-[11px]"
          :class="t.on ? (t.resting ? 'text-amber-200' : 'text-emerald-300') : 'text-slate-400'"
          >{{ t.text }}</span
        >
      </span>
      <span
        aria-hidden="true"
        class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors"
        :class="t.on ? (t.resting ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-slate-700'"
      >
        <span
          class="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
          :class="t.on ? 'translate-x-[19px]' : 'translate-x-[3px]'"
        />
      </span>
    </button>
  </div>
</template>

<script lang="ts">
/** Worker cũ chưa có phần này thì một lúc sau mới hỏi lại */
const OUTDATED_MS = 5 * 60_000;
let outdatedUntil = 0;
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Bot, ChevronDown, MessageSquareHeart, Moon, UserRound } from 'lucide-vue-next';
import ChatAutoPanel from '@/components/common/ChatAutoPanel.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import { aiGroupOf, type AiPlatform } from '@/utils/aiApi';
import {
  chatAutoApi,
  modeOf,
  patchFor,
  restOf,
  type ChatAutoPatch,
  type ChatAutoView,
  type ChatMode,
} from '@/utils/chatAutoApi';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { aiReplyPath, aiSettingsPath } from '@/utils/platform';
import { shortClock } from '@/utils/restTime';

/** Nút cạnh tên khách: ai đang trả lời khách này. Bấm vào để đổi, bật tắt từng phần, cho máy nghỉ. */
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
const AUTO_PAGES: Partial<Record<AiPlatform, { path: string; prefix: string }>> = {
  telegram: { path: '/auto-reply', prefix: '' },
  page: { path: '/facebook/auto-reply', prefix: 'page:' },
  messenger: { path: '/facebook/auto-reply', prefix: 'nick:' },
};

const router = useRouter();
const toast = useToastStore();
const aiStore = useAiReplyStore();
const layout = useLayoutStore();

const view = ref<ChatAutoView | null>(null);
const failed = ref(false);
const outdated = ref(Date.now() < outdatedUntil);
const busy = ref(false);
const open = ref(false);
const button = ref<HTMLButtonElement | null>(null);
const box = ref<HTMLElement | null>(null);
const at = ref({ top: 0, left: 0 });
let run = 0;
let timer = 0;
let wake = 0;

const target = () => ({ platform: props.platform, account: props.account, chat: props.chat });

async function load(): Promise<void> {
  if (Date.now() < outdatedUntil || document.hidden || busy.value) return;
  const turn = ++run;
  try {
    const next = await chatAutoApi.get(target());
    if (turn !== run) return;
    view.value = next;
    failed.value = false;
    outdated.value = false;
  } catch (err) {
    if (turn !== run) return;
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
    open.value = false;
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
const reload = (): void => void load();
/** Khung chat hẹp thì nút chỉ còn hình, nhường chỗ cho tên khách */
const TIGHT = 480;
const sizer = new ResizeObserver(([entry]) => {
  const head = entry?.target as HTMLElement | undefined;
  if (head) head.toggleAttribute('data-tight', entry!.contentRect.width < TIGHT);
});
watch(
  button,
  (el) => {
    sizer.disconnect();
    const head = el?.closest('.chat-head');
    if (head) sizer.observe(head);
  },
  { flush: 'post' }
);
onMounted(() => document.addEventListener('visibilitychange', reload));
onBeforeUnmount(() => {
  run++;
  window.clearTimeout(timer);
  window.clearTimeout(wake);
  document.removeEventListener('visibilitychange', reload);
  sizer.disconnect();
  close();
});

const mode = computed(() => (view.value ? modeOf(view.value) : 'me'));
const rest = computed(() => (view.value ? restOf(view.value) : 0));
// Hết giờ nghỉ thì nút tự đổi lại
watch(
  () => Math.max(rest.value, view.value?.auto?.pausedUntil || 0),
  (until) => {
    window.clearTimeout(wake);
    const ms = until - Date.now();
    if (until && ms < 86_400_000) wake = window.setTimeout(reload, Math.max(1_000, ms + 1_000));
  }
);
const LOOK: Record<ChatMode, { label: string; icon: typeof Bot }> = {
  rules: { label: 'Theo mẫu', icon: MessageSquareHeart },
  ai: { label: 'AI', icon: Bot },
  both: { label: 'Mẫu và AI', icon: Bot },
  me: { label: 'Tự trả lời', icon: UserRound },
};
const look = computed(() => {
  if (!view.value) return { label: failed.value ? 'Chưa đọc được' : 'Đang xem', icon: UserRound };
  if (rest.value) return { label: `Nghỉ tới ${shortClock(rest.value)}`, icon: Moon };
  return LOOK[mode.value];
});

const WIDTH = 372;
function place(): void {
  const r = button.value?.getBoundingClientRect();
  if (!r) return;
  const h = box.value?.offsetHeight || 0;
  at.value = {
    left: Math.max(8, Math.min(r.right - WIDTH, innerWidth - WIDTH - 8)),
    top: Math.max(8, Math.min(r.bottom + 8, innerHeight - h - 8)),
  };
}
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  close();
  button.value?.focus();
}
function close(): void {
  open.value = false;
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', place);
}
async function toggle(): Promise<void> {
  if (open.value) return close();
  if (!view.value) {
    failed.value = false;
    await load();
    if (!view.value) return void toast.error('Chưa hỏi được điện thoại, thử lại sau ít phút.');
  } else void load();
  open.value = true;
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  place();
  await nextTick();
  place();
  box.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
}
// Bảng dài ngắn tuỳ chế độ, đổi xong thì xếp lại cho khỏi tràn
watch(view, () => open.value && void nextTick(place));

async function save(patch: ChatAutoPatch): Promise<void> {
  if (busy.value || Object.keys(patch).length === 0) return;
  busy.value = true;
  const turn = ++run;
  try {
    const next = await chatAutoApi.set({ ...target(), name: props.name }, patch);
    if (turn === run) view.value = next;
    if (patch.ai !== undefined) void aiStore.load();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function openSettings(id: 'ai' | 'auto'): Promise<void> {
  close();
  if (id === 'ai') {
    const page = aiReplyPath(aiGroupOf(props.platform));
    if (!view.value?.ai.hasKey && aiStore.hasModels) {
      await router.push(aiSettingsPath(page));
      return;
    }
    const tab = view.value?.ai.hasKey ? 'nicks' : 'settings';
    await router.push({ path: page, query: { tab, acc: `${props.platform}:${props.account}` } });
    return;
  }
  const { path, prefix } = AUTO_PAGES[props.platform] || {
    path: `/${props.platform}/auto-reply`,
    prefix: '',
  };
  await router.push({ path, query: { acc: prefix + props.account } });
}
</script>

<template>
  <button
    v-if="!outdated"
    ref="button"
    type="button"
    class="chat-auto flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2.5 text-[13px] font-bold whitespace-nowrap transition"
    :class="
      open
        ? rest
          ? 'bg-[#8a5d10] text-white'
          : 'bg-[#23784a] text-white'
        : rest
          ? 'bg-[#f5c451]/15 text-[#ffc857] hover:bg-[#f5c451]/25'
          : mode === 'me'
            ? 'bg-white/7 text-[#b7c4d1] hover:bg-white/13'
            : 'bg-[#5fd38a]/15 text-[#7ee0a0] hover:bg-[#5fd38a]/25'
    "
    :title="`Ai trả lời ${name}: ${look.label}`"
    :aria-label="`Ai trả lời ${name}: ${look.label}`"
    aria-haspopup="dialog"
    :aria-expanded="open"
    @click.stop="toggle"
  >
    <component :is="look.icon" class="h-4.5 w-4.5 shrink-0" />
    <span class="chat-auto-text max-lg:hidden">{{ look.label }}</span>
    <ChevronDown class="chat-auto-text h-3.5 w-3.5 max-lg:hidden" />
  </button>
  <Teleport to="body">
    <div
      v-if="open && view"
      class="fixed inset-0 z-50 max-lg:flex max-lg:items-end max-lg:bg-black/60"
      :data-chat="platform"
      @click.self="close"
    >
      <div
        ref="box"
        role="dialog"
        aria-modal="true"
        aria-label="Ai trả lời khách này"
        class="overflow-y-auto bg-[#1c2835] text-slate-100 max-lg:max-h-[88dvh] max-lg:w-full max-lg:rounded-t-3xl lg:absolute lg:max-h-[calc(100dvh-16px)] lg:rounded-2xl lg:shadow-2xl lg:shadow-black/60 lg:ring-1 lg:ring-white/10"
        :style="
          layout.isDesktop
            ? { top: `${at.top}px`, left: `${at.left}px`, width: `${WIDTH}px` }
            : { paddingBottom: 'env(safe-area-inset-bottom)' }
        "
      >
        <ChatAutoPanel
          :view="view"
          :name="name"
          :nick="nick"
          :busy="busy"
          @mode="save(patchFor(view, $event))"
          @part="(part, on) => save({ part, on })"
          @rest="save({ rest: $event })"
          @resume="save({ auto: true })"
          @settings="openSettings"
          @close="close"
        />
      </div>
    </div>
  </Teleport>
</template>

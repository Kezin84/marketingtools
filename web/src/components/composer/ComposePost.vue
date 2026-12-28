<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  CalendarClock,
  Clock,
  Files,
  MapPin,
  Megaphone,
  Repeat,
  Send,
  UserRound,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import GroupPicker from '@/components/composer/GroupPicker.vue';
import PostWhen from '@/components/composer/PostWhen.vue';
import PostWrite from '@/components/composer/PostWrite.vue';
import SavedSetPanel from '@/components/composer/SavedSetPanel.vue';
import SchedulePanel from '@/components/composer/SchedulePanel.vue';
import TemplatePanel from '@/components/composer/TemplatePanel.vue';
import BulkFace from '@/components/outreach/BulkFace.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import PostCompose from '@/components/posting/PostCompose.vue';
import PostStage from '@/components/posting/PostStage.vue';
import PostWhere from '@/components/posting/PostWhere.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useComposerStore } from '@/stores/composer';
import { useConfirmStore } from '@/stores/confirm';
import { usePostRunsStore } from '@/stores/postRuns';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { CampaignTarget, PostingScriptDoc, PostScriptItem } from '@/types';
import {
  draftHasContent,
  generateNativeBatchSlotsForDraft,
  postItemHasContent,
  sayWhen,
} from '@/utils/composerDraft';
import { clockOf, sayMoment } from '@/utils/postCalendar';
import { finishOf } from '@/utils/postPlan';
import { postRunApi } from '@/utils/postRunApi';
import { shortClock } from '@/utils/restTime';

/** Soạn bài Telegram: đăng ở đâu, bài viết, khi nào đăng. */
const props = defineProps<{ now: number }>();
/** Nick đang chọn nhóm, rỗng = không mở bảng chọn nhóm */
const picking = defineModel<string>('picking', { required: true });
const emit = defineEmits<{ made: [r: { runs: string[]; loops: number; here: boolean }] }>();

const accounts = useAccountsStore();
const store = useComposerStore();
const runs = usePostRunsStore();
const schedules = useSchedulesStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const panel = ref<'' | 'time' | 'sets' | 'templates'>('');
const write = ref<InstanceType<typeof PostWrite> | null>(null);
const ALL = '__selected__';

function openPicker(): void {
  picking.value =
    store.editingNick ||
    store.nicks[0] ||
    accounts.onlineAccounts[0]?.id ||
    accounts.orderedAccounts[0]?.id ||
    ALL;
}
watch(
  picking,
  (id) => {
    if (id) panel.value = '';
    if (id && id !== ALL) accounts.watchDialogs(id);
  },
  { immediate: true }
);
onMounted(store.freshen);

// ---- Xem trước ----
interface Seen {
  target: CampaignTarget | null;
  post: PostScriptItem;
}
const all = computed<Seen[]>(() =>
  store.plan.units.flatMap((u) => {
    const { dispatchMode: mode, nativeSubMode, scriptRotationMode } = u.draft;
    const byGroup =
      (mode === 'now' || (mode === 'native_schedule' && nativeSubMode === 'single')) &&
      scriptRotationMode !== 'random';
    return u.targets.map((target, i) => ({
      target,
      post:
        (byGroup ? u.posts[i % Math.max(1, u.posts.length)] : null) ||
        (u.posts.includes(store.post) ? store.post : u.posts[0]) ||
        store.post,
    }));
  })
);
/** Chưa bấm mũi tên thì luôn xem bài đang viết */
const turned = ref(false);
const at = ref(0);
watch([() => store.post.id, () => store.post.html, () => store.post.attachments.length], () => {
  turned.value = false;
});
const seen = computed<Seen & { index: number }>(() => {
  if (turned.value && all.value.length) {
    const index = at.value % all.value.length;
    return { ...all.value[index], index };
  }
  const mine = (s: Seen): boolean =>
    s.post === store.post && (!store.own || s.target?.accountId === store.editingNick);
  const index = Math.max(0, all.value.findIndex(mine));
  return { target: all.value[index]?.target || null, post: store.post, index };
});
function turn(step: 1 | -1): void {
  at.value = (seen.value.index + step + all.value.length) % all.value.length;
  turned.value = true;
}
const sender = computed(
  () =>
    accounts.getAccountById(seen.value.target?.accountId || store.editingNick) ||
    accounts.onlineAccounts[0] ||
    accounts.orderedAccounts[0] ||
    null
);
const modes = computed(
  () =>
    new Set(
      store.plan.units.map((u) =>
        u.draft.dispatchMode === 'native_schedule'
          ? u.draft.nativeSubMode === 'batch'
            ? 'batch'
            : 'plan'
          : u.draft.dispatchMode === 'now'
            ? 'now'
            : 'loop'
      )
    )
);
const kind = computed(() => (modes.value.size > 1 ? 'mixed' : ([...modes.value][0] ?? 'now')));
const time = computed(() => {
  const d = store.draft;
  if (d.dispatchMode === 'now') return clockOf(props.now);
  if (d.dispatchMode === 'native_schedule' && d.nativeSubMode === 'single') {
    const ms = new Date(d.nativeDateTime).getTime();
    return Number.isFinite(ms) ? clockOf(ms) : '';
  }
  return '';
});

// ---- Con số và nút đăng ----
const batch = computed(() =>
  store.plan.units.reduce(
    (n, u) =>
      n +
      (u.draft.dispatchMode === 'native_schedule' && u.draft.nativeSubMode === 'batch'
        ? generateNativeBatchSlotsForDraft(u.draft).slots.length * u.targets.length
        : u.targets.length),
    0
  )
);
const places = computed(() => store.plan.units.reduce((n, u) => n + u.targets.length, 0));
const facts = computed(() => {
  const units = store.plan.units;
  const list = [
    { icon: MapPin, label: 'Đăng vào', value: `${places.value} nơi` },
    { icon: UserRound, label: 'Nick đăng', value: `${store.nicks.length} nick` },
  ];
  if (!places.value) return list;
  if (kind.value === 'batch')
    return [...list, { icon: Files, label: 'Sẽ hẹn', value: `${batch.value} bài` }];
  if (kind.value === 'loop')
    return [...list, { icon: Repeat, label: 'Lịch', value: sayWhen(units[0].draft) }];
  if (kind.value === 'mixed') return list;
  return [
    ...list,
    { icon: Clock, label: 'Đăng xong khoảng', value: shortClock(finishOf(units, props.now)) },
  ];
});
const problem = computed(() => store.problem(props.now));
/** Trang còn trắng thì chưa cần nhắc bằng màu vàng */
const quiet = computed(
  () => !store.targets.length && !draftHasContent(store.shared) && !draftHasContent(store.draft)
);
const old = computed(() => runs.loadState === 'outdated');
const hint = computed(() => {
  if (store.plan.skipped.length)
    return `Bỏ qua ${store.plan.skipped.join(', ')} vì chưa có bài riêng.`;
  const off = store.nicks.filter((id) => accounts.getAccountById(id)?.status !== 'online');
  if (off.length) return `${off.map(store.nickName).join(', ')} đang tắt, bật lên mới đăng được.`;
  if (old.value && kind.value !== 'loop')
    return 'Điện thoại chưa cập nhật bản mới, giữ trang này mở tới khi đăng xong.';
  return '';
});
const go = computed(() => {
  if (kind.value === 'mixed') return { icon: CalendarClock, label: 'Đăng theo từng nick' };
  if (kind.value === 'loop') return { icon: Repeat, label: 'Bật lịch lặp' };
  if (kind.value === 'batch')
    return { icon: CalendarClock, label: batch.value ? `Hẹn ${batch.value} bài` : 'Hẹn giờ' };
  if (kind.value === 'plan') {
    const ms = new Date((store.plan.units[0]?.draft || store.draft).nativeDateTime).getTime();
    return {
      icon: CalendarClock,
      label: Number.isFinite(ms) ? `Hẹn ${sayMoment(ms)}` : 'Hẹn giờ',
    };
  }
  return { icon: Send, label: places.value ? `Đăng vào ${places.value} nơi` : 'Đăng ngay' };
});
async function submit(): Promise<void> {
  if (problem.value) return;
  const skipped = store.plan.skipped.length;
  try {
    const r = await store.submit();
    if (skipped) toast.info(`Đã bỏ qua ${skipped} nick chưa có bài riêng.`);
    emit('made', r);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

const testing = ref(false);
async function test(): Promise<void> {
  const nick = sender.value;
  if (!nick || testing.value) return;
  if (!postItemHasContent(seen.value.post)) return toast.info('Soạn bài trước đã.');
  testing.value = true;
  try {
    await postRunApi.test(nick.id, seen.value.post, seen.value.target?.chatTitle || 'Tên nhóm');
    toast.success(`Đã đăng thử vào Tin đã lưu của ${nick.nick}.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    testing.value = false;
  }
}

// ---- Bộ đã lưu ----
const sets = computed(() =>
  schedules.postingScripts.map((s) => ({
    id: s.id,
    name: s.name,
    count: s.targets.length,
    on: store.setOn(s),
  }))
);
function toggleSet(id: string): void {
  const s = schedules.postingScripts.find((x) => x.id === id);
  if (s) store.toggleSet(s);
}
const by = computed(() => {
  const { nicks } = store;
  return `Đăng bằng ${nicks.length > 1 ? `${nicks.length} nick` : store.nickName(nicks[0])}`;
});
const faces = computed(() => [...new Map(store.targets.map((t) => [t.chatId, t])).values()]);
const savingSet = ref(false);
const setNick = computed(
  () =>
    accounts.getAccountById(
      store.editingNick || (store.nicks.length === 1 ? store.nicks[0] : '')
    ) || null
);
async function saveSet(raw: string, forNick: boolean, id?: string): Promise<void> {
  const name = raw.trim();
  if (!name) return toast.error('Đặt tên cho bộ này đã.');
  if (!store.targets.length && !draftHasContent(store.draft))
    return toast.error('Chọn nhóm hoặc soạn bài trước đã.');
  savingSet.value = true;
  try {
    await store.saveSet(name, forNick && setNick.value ? setNick.value.id : '', id);
    toast.success(`Đã lưu bộ "${name}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSet.value = false;
  }
}
function updateSet(): void {
  const cur = schedules.postingScripts.find((s) => s.id === store.setId);
  if (cur) void saveSet(cur.name, Boolean(cur.accountId), cur.id);
}
function applySet(s: PostingScriptDoc, keepPosts: boolean): void {
  store.useSet(s, keepPosts);
  store.freshen();
  panel.value = '';
  toast.success(`Đã lấy bộ "${s.name}", ${s.targets.length} nhóm.`);
}
async function removeSet(s: PostingScriptDoc): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá bộ "${s.name}"?`,
    message: 'Các bài đã hẹn từ trước vẫn giữ nguyên.',
    confirmText: 'Xoá bộ',
    variant: 'danger',
  });
  if (!ok) return;
  await schedules.deletePostingScript(s.id);
  if (store.setId === s.id) store.setId = '';
}

function onLeave(e: BeforeUnloadEvent): void {
  if (store.here) e.preventDefault();
}
onMounted(() => window.addEventListener('beforeunload', onLeave));
onBeforeUnmount(() => window.removeEventListener('beforeunload', onLeave));
</script>

<template>
  <PostCompose
    :over="seen.target?.topicTitle ? `Chủ đề ${seen.target.topicTitle}` : 'Trong nhóm'"
    :place="seen.target?.chatTitle || 'Chưa chọn nhóm'"
    :many="all.length > 1"
    :facts="facts"
    :problem="problem"
    :quiet="quiet"
    :hint="hint"
    :go="go.label"
    :go-icon="go.icon"
    :busy="store.sending"
    :test="old ? '' : 'Đăng thử'"
    :testing="testing"
    :short="{ label: sayWhen(store.draft), value: `${places} nơi, ${store.nicks.length} nick` }"
    @turn="turn"
    @go="submit"
    @test="test"
  >
    <template #default="{ wide, width }">
      <section v-if="store.here" class="rounded-2xl bg-[#17212b] px-4 py-3" role="status">
        <div class="flex items-center gap-3">
          <Megaphone class="h-4.5 w-4.5 shrink-0 text-(--chat-tick)" />
          <p class="min-w-0 flex-1 truncate text-white">
            Đã đăng {{ store.here.done }}/{{ store.here.total }}, tiếp theo {{ store.here.next }}
          </p>
          <button type="button" class="pbtn" @click="store.stopHere">Dừng</button>
        </div>
        <span class="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-white/12"
          ><span
            class="block h-full bg-[#4dcd7e] transition-[width]"
            :style="{ width: `${(store.here.done / Math.max(1, store.here.total)) * 100}%` }"
        /></span>
      </section>
      <PostWhere
        :wide="width >= 520"
        :sets="sets"
        :total="store.targets.length"
        :by="by"
        sets-title="Lấy lại cả nhóm, giờ và bài của một bộ"
        @toggle="toggleSet"
        @pick="openPicker"
        @list="picking = ALL"
        @sets="panel = 'sets'"
      >
        <template #faces="{ max }">
          <span v-for="t in faces.slice(0, max)" :key="t.chatId">
            <BulkFace
              platform="telegram"
              :person="{
                name: t.chatTitle,
                avatar: '',
                account: t.accountId,
                chatId: t.chatId,
                photoBy: t.accountId,
              }"
            />
          </span>
        </template>
      </PostWhere>
      <PostWrite ref="write" :wide="width >= 520" @templates="panel = $event ? 'templates' : ''" />
      <PostWhen :wide="wide || width >= 520" @time="panel = 'time'" />
    </template>
    <template #preview>
      <PostStage :empty="!postItemHasContent(seen.post)">
        <TelegramBubble
          :html="seen.post.html"
          :files="seen.post.attachments"
          :invert="seen.post.invertMedia"
          :time="time"
          :tag="seen.post.silent ? 'không báo chuông' : ''"
          :group="seen.target?.chatTitle"
        >
          <template v-if="sender" #avatar>
            <TelegramAvatar
              :account-id="sender.id"
              entity-id="me"
              :has-photo="sender.hasPhoto"
              :name="sender.nick"
              :fallback-color="sender.color"
              size="rail"
            />
          </template>
        </TelegramBubble>
      </PostStage>
    </template>
    <template #panel>
      <GroupPicker
        v-if="picking"
        v-model="picking"
        @close="picking = ''"
        @save="
          picking = '';
          panel = 'sets';
        "
      />
      <SchedulePanel
        v-else-if="panel === 'time'"
        :draft="store.draft"
        :groups="store.own ? store.countOf(store.editingNick) : store.targets.length"
        :sub="store.own ? `Riêng cho ${store.nickName(store.editingNick)}` : sayWhen(store.draft)"
        :kept="!old"
        @close="panel = ''"
      />
      <SavedSetPanel
        v-else-if="panel === 'sets'"
        :nick="setNick"
        :active-id="store.setId || null"
        :busy="savingSet"
        :groups="store.targets.length"
        :nicks="store.nicks.length"
        @close="panel = ''"
        @save="saveSet"
        @update="updateSet"
        @apply="applySet"
        @remove="removeSet"
      />
      <TemplatePanel
        v-else-if="panel === 'templates'"
        :draft="store.draft"
        :nick="setNick"
        @close="panel = ''"
        @load="(t, append) => write?.loadTemplate(t, append)"
      />
    </template>
  </PostCompose>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  CalendarClock,
  ChevronDown,
  Clock,
  Eraser,
  MapPin,
  RefreshCw,
  Repeat,
  Save,
  Send,
  UserRound,
} from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import GapBox from '@/components/posting/GapBox.vue';
import GroupSets from '@/components/posting/GroupSets.vue';
import PostCompose from '@/components/posting/PostCompose.vue';
import PostStage from '@/components/posting/PostStage.vue';
import PostTools from '@/components/posting/PostTools.vue';
import PostWhere from '@/components/posting/PostWhere.vue';
import ZaloGroupPicker from '@/components/zalo/posts/ZaloGroupPicker.vue';
import ZaloPostTime from '@/components/zalo/posts/ZaloPostTime.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { MediaAttachment, PostingScriptDoc } from '@/types';
import { createDefaultComposerDraft, draftToPostingScriptData } from '@/utils/composerDraft';
import { khoKey } from '@/utils/kho';
import type { MoreItem } from '@/utils/moreMenu';
import type { PickRow } from '@/utils/nickPicker';
import { formatDuration, toOutreachFile } from '@/utils/outreachApi';
import { clockOf, sayMoment } from '@/utils/postCalendar';
import { shortClock } from '@/utils/restTime';
import { expandSpin } from '@/utils/spintax';
import { extractPlainText, sentLength } from '@/utils/telegramFormat';
import { toLocalDateTimeInput } from '@/utils/time';
import type { ZaloPost, ZaloPostGroup, ZaloRepeat } from '@/utils/zaloApi';
import { repeatText } from '@/utils/zaloPostText';

/** Soạn một bài rồi đăng vào nhiều nhóm Zalo. */
const props = defineProps<{ now: number; nicks: PickRow[]; nick: string }>();
/** Nick đang chọn nhóm, rỗng = không mở bảng chọn nhóm */
const picking = defineModel<string>('picking', { required: true });
const emit = defineEmits<{ made: [post: ZaloPost] }>();

const MAX_TEXT = 2000;
const ALL = '__selected__';
const store = useZaloPostsStore();
const chat = useZaloChatStore();
const schedules = useSchedulesStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const panel = ref<'' | 'time' | 'sets'>('');
watch(picking, (id) => {
  if (id) panel.value = '';
});

const d = computed(() => store.draft);
const targets = computed(() => store.draft.targets);
const used = computed(() => [...new Set(targets.value.map((t) => t.account))]);
const pictureOf = (t: ZaloPostGroup): string =>
  store.groups[t.account]?.list.find((g) => g.chat === t.chat)?.avatar || '';
const faces = computed(() => [...new Map(targets.value.map((t) => [t.chat, t])).values()]);
const by = computed(
  () =>
    `Đăng bằng ${used.value.length > 1 ? `${used.value.length} nick` : chat.nickName(used.value[0])}`
);
// Mở lại trang với nhóm đã chọn từ trước: tải nhóm của các nick đó để có ảnh
watch(
  () => used.value.join(),
  () => used.value.forEach((id) => void store.loadGroups(id)),
  { immediate: true }
);

// ---- Bộ nhóm đã lưu ----
const keyOf = (t: ZaloPostGroup): string => `${t.account}|${t.chat}`;
const groupsOf = (s: PostingScriptDoc): ZaloPostGroup[] =>
  s.targets.map((t) => ({ account: t.accountId, chat: t.chatId, name: t.chatTitle }));
const chosen = computed(() => new Set(targets.value.map(keyOf)));
const isOn = (s: PostingScriptDoc): boolean =>
  s.targets.length > 0 && groupsOf(s).every((t) => chosen.value.has(keyOf(t)));
const sets = computed(() =>
  schedules.zaloSets.map((s) => ({
    id: s.id,
    name: s.name,
    count: s.targets.length,
    on: isOn(s),
  }))
);
function toggleSet(id: string): void {
  const s = schedules.zaloSets.find((x) => x.id === id);
  if (!s) return;
  const list = groupsOf(s);
  if (!isOn(s)) {
    store.draft.targets = [...targets.value, ...list.filter((t) => !chosen.value.has(keyOf(t)))];
    return;
  }
  // Nhóm còn nằm trong bộ khác đang chọn thì giữ lại
  const kept = new Set(
    schedules.zaloSets.filter((x) => x.id !== id && isOn(x)).flatMap((x) => groupsOf(x).map(keyOf))
  );
  const gone = new Set(list.map(keyOf).filter((k) => !kept.has(k)));
  store.draft.targets = targets.value.filter((t) => !gone.has(keyOf(t)));
}
const savingSet = ref(false);
async function saveSet(name: string): Promise<void> {
  savingSet.value = true;
  try {
    await schedules.savePostingScript({
      platform: 'zalo',
      name,
      accountId: null,
      contentScope: 'shared',
      targets: targets.value.map((t) => ({
        accountId: t.account,
        chatId: t.chat,
        chatTitle: t.name,
      })),
      sharedData: draftToPostingScriptData(createDefaultComposerDraft()),
    });
    toast.success(`Đã lưu bộ "${name}".`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    savingSet.value = false;
  }
}
async function removeSet(id: string): Promise<void> {
  const s = schedules.zaloSets.find((x) => x.id === id);
  if (!s) return;
  const ok = await confirmModal.ask({
    title: `Xoá bộ "${s.name}"?`,
    message: 'Các bài đã hẹn từ trước vẫn giữ nguyên.',
    confirmText: 'Xoá bộ',
    variant: 'danger',
  });
  if (ok) await schedules.deletePostingScript(id);
}

// ---- Bài viết ----
const box = ref<HTMLElement | null>(null);
const editor = ref<InstanceType<typeof TelegramEditor> | null>(null);
const filled = computed(() => Boolean(d.value.html.trim() || d.value.files.length));
function take(html: string, files: MediaAttachment[]): void {
  const now = d.value;
  now.html = now.html.trim() && html ? `${now.html}\n${html}` : html || now.html;
  now.files = [...now.files, ...files].slice(0, 10);
}
const naming = ref<string | null>(null);
const saving = ref(false);
async function saveTemplate(): Promise<void> {
  const title = naming.value?.trim();
  if (!title || saving.value) return;
  saving.value = true;
  try {
    await schedules.saveTemplate({
      title,
      category: 'Zalo',
      html: d.value.html,
      attachments: d.value.files,
      linkPreview: true,
      silent: false,
      invertMedia: false,
    });
    naming.value = null;
    toast.success('Đã lưu bài mẫu.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
const menu = computed<MoreItem[]>(() => [
  {
    label: 'Lưu thành bài mẫu',
    icon: Save,
    disabled: !filled.value,
    run: () => (naming.value = ''),
  },
  {
    label: 'Xoá trắng nội dung',
    icon: Eraser,
    disabled: !filled.value,
    run: () => {
      d.value.html = '';
      d.value.files = [];
    },
  },
]);

// ---- Khi nào đăng ----
const MODES = [
  { id: 'now', label: 'Đăng ngay', icon: Send },
  { id: 'plan', label: 'Hẹn giờ', icon: Clock },
  { id: 'loop', label: 'Lặp lại', icon: Repeat },
];
const mode = computed({
  get: () => (d.value.repeat !== 'none' ? 'loop' : d.value.scheduleOn ? 'plan' : 'now'),
  set: (id: string) => {
    d.value.scheduleOn = id !== 'now';
    if (id !== 'loop') d.value.repeat = 'none';
    else if (d.value.repeat === 'none') d.value.repeat = 'daily';
    if (d.value.scheduleOn && !(new Date(d.value.scheduleAt).getTime() > Date.now()))
      d.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  },
});
const startAt = computed(() =>
  d.value.scheduleOn ? new Date(d.value.scheduleAt).getTime() || 0 : 0
);
const repeat = computed<ZaloRepeat>(() => {
  const { repeat: kind, days, hours } = d.value;
  if (kind === 'daily') return { kind: 'days', days: [0, 1, 2, 3, 4, 5, 6] };
  if (kind === 'days') return { kind: 'days', days };
  if (kind === 'hours') return { kind: 'hours', hours: Number(hours) };
  return { kind: 'none' };
});
const when = computed(() => {
  const first = startAt.value ? sayMoment(startAt.value) : '';
  if (mode.value !== 'loop') return first || 'Đăng ngay';
  const loop = repeatText(repeat.value) || 'Chọn thứ trong tuần';
  return `${loop}, ${first ? `bắt đầu ${first}` : 'bắt đầu ngay'}`;
});
const SPEEDS = [
  ['Nhanh', 10, 30],
  ['Vừa', 30, 90],
  ['Chậm', 120, 300],
] as const;
/** Nick có nhiều nhóm nhất quyết định đăng trong bao lâu, vì các nick đăng cùng lúc */
const seconds = computed(() => {
  const per = new Map<string, number>();
  for (const t of targets.value) per.set(t.account, (per.get(t.account) || 0) + 1);
  return (
    (Math.max(0, Math.max(0, ...per.values()) - 1) *
      (Number(d.value.minSec) + Number(d.value.maxSec))) /
    2
  );
});
const problem = computed(() => {
  const x = d.value;
  if (!targets.value.length) return 'Chưa chọn nhóm nào.';
  if (!extractPlainText(x.html).trim() && !x.files.length) return 'Bài chưa có nội dung.';
  const long = sentLength(x.html);
  if (long > MAX_TEXT) return `Bài dài ${long} ký tự, Zalo chỉ cho ${MAX_TEXT}.`;
  const [min, max] = [Number(x.minSec), Number(x.maxSec)];
  if (!(min >= 3 && max >= min && max <= 3600))
    return 'Nghỉ giữa hai nhóm từ 3 tới 3600 giây, số sau không nhỏ hơn số trước.';
  if (x.scheduleOn && !(startAt.value > props.now)) return 'Giờ hẹn đã qua, chọn giờ khác.';
  if (x.repeat === 'days' && !x.days.length) return 'Chọn ít nhất một thứ trong tuần.';
  if (x.repeat === 'hours' && !(Number(x.hours) >= 1 && Number(x.hours) <= 72))
    return 'Lặp lại mỗi 1 tới 72 giờ.';
  return '';
});
const hint = computed(() => {
  const off = used.value.filter((id) => props.nicks.find((n) => n.id === id)?.off);
  return off.length
    ? `${off.map(chat.nickName).join(', ')} đang mất kết nối, bật lên mới đăng được.`
    : '';
});

// ---- Xem trước ----
const at = ref(0);
const seen = computed(() => targets.value[at.value % Math.max(1, targets.value.length)]);
function turn(step: 1 | -1): void {
  at.value = (at.value + step + targets.value.length) % targets.value.length;
}
const spin = ref(0);
const spun = (pick: (o: string[]) => number): string =>
  expandSpin(d.value.html, { html: true, pick });
const hasSpin = computed(() => spun(() => 0) !== d.value.html);
const preview = computed(() => spun((o) => spin.value % o.length));
const place = computed(() =>
  (seen.value?.name || 'Tên nhóm').replace(/&/g, '&amp;').replace(/</g, '&lt;')
);
const sender = computed(
  () => props.nicks.find((r) => r.id === (seen.value?.account || props.nick)) || props.nicks[0]
);
const facts = computed(() => [
  { icon: MapPin, label: 'Đăng vào', value: `${targets.value.length} nơi` },
  { icon: UserRound, label: 'Nick đăng', value: `${used.value.length} nick` },
  ...(targets.value.length
    ? [
        mode.value === 'loop'
          ? { icon: Repeat, label: 'Lịch', value: repeatText(repeat.value) || 'Chưa chọn' }
          : {
              icon: Clock,
              label: 'Đăng xong khoảng',
              value: shortClock((startAt.value || props.now) + seconds.value * 1000),
            },
      ]
    : []),
]);
const go = computed(() => {
  if (d.value.post) return { icon: Save, label: 'Lưu thay đổi' };
  if (mode.value === 'loop') return { icon: Repeat, label: 'Bật lịch lặp' };
  if (startAt.value) return { icon: CalendarClock, label: `Hẹn ${sayMoment(startAt.value)}` };
  const n = targets.value.length;
  return { icon: Send, label: n ? `Đăng vào ${n} nơi` : 'Đăng ngay' };
});

const sending = ref(false);
async function submit(): Promise<void> {
  if (problem.value || sending.value) return;
  const x = d.value;
  sending.value = true;
  try {
    const post = await store.save({
      ...(x.post ? { post: x.post } : {}),
      kind: 'post',
      html: x.html,
      files: x.files.map(toOutreachFile),
      targets: x.targets,
      minSec: Number(x.minSec),
      maxSec: Number(x.maxSec),
      startAt: startAt.value,
      repeat: repeat.value,
    });
    store.clearDraft();
    emit('made', post);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}
const openPicker = (): void => void (picking.value = used.value[0] || props.nick || ALL);
</script>

<template>
  <PostCompose
    over="Trong nhóm"
    :place="seen?.name || 'Chưa chọn nhóm'"
    :many="targets.length > 1"
    :facts="facts"
    :problem="problem"
    :quiet="!targets.length && !filled"
    :hint="hint"
    :go="go.label"
    :go-icon="go.icon"
    :busy="sending"
    :short="{ label: when, value: `${targets.length} nơi, ${used.length} nick` }"
    @turn="turn"
    @go="submit"
  >
    <template #default="{ wide, width }">
      <section
        v-if="d.post"
        class="flex items-center gap-3 rounded-2xl bg-(--chat-own)/45 px-4 py-2.5"
      >
        <p class="min-w-0 flex-1 text-white">Đang sửa bài đã hẹn</p>
        <button type="button" class="pbtn" @click="store.clearDraft(true)">Bỏ sửa</button>
      </section>
      <PostWhere
        :wide="width >= 520"
        :sets="sets"
        :total="targets.length"
        :by="by"
        @toggle="toggleSet"
        @pick="openPicker"
        @list="picking = ALL"
        @sets="panel = 'sets'"
      >
        <template #faces="{ max }">
          <span v-for="t in faces.slice(0, max)" :key="t.chat">
            <AccountPicture :src="pictureOf(t)" :name="t.name" size="rail" />
          </span>
        </template>
      </PostWhere>

      <BulkStep :n="2" title="Bài viết">
        <template #end>
          <span class="-mr-2"><MoreMenu :items="menu" label="Tuỳ chọn bài viết" /></span>
        </template>
        <div ref="box">
          <TelegramEditor
            ref="editor"
            v-model="d.html"
            v-model:attachments="d.files"
            bar
            tall
            zalo
            no-tokens
            placeholder="Viết bài đăng, dán hoặc kéo ảnh vào đây"
          >
            <PostTools
              :kho="used.map((id) => khoKey('zalo', id))"
              :box="box"
              tokens
              @insert="editor?.insertToken($event)"
              @take="take"
              @template="
                d.html = $event.html;
                d.files = [...($event.attachments || [])];
              "
            />
          </TelegramEditor>
        </div>
      </BulkStep>

      <BulkStep :n="3" title="Khi nào đăng">
        <template #end>
          <SegTabs
            v-model="mode"
            fit
            label="Khi nào đăng"
            :tabs="MODES"
            :class="width >= 520 ? '' : 'w-full'"
          />
        </template>
        <div
          class="grid gap-2.5"
          :class="(wide || width >= 520) && mode !== 'now' ? 'grid-cols-2' : ''"
        >
          <button
            v-if="mode !== 'now'"
            type="button"
            class="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl bg-[#0e1621] px-3 py-2.5 text-left hover:bg-[#121d2a] focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
            aria-haspopup="dialog"
            @click="panel = 'time'"
          >
            <CalendarClock class="h-4.5 w-4.5 shrink-0 text-(--chat-tick)" />
            <span class="min-w-0 flex-1">
              <span class="block text-[12.5px] leading-snug text-[#93a3b4]">{{
                mode === 'loop' ? 'Lịch lặp' : 'Ngày giờ'
              }}</span>
              <span class="block truncate font-semibold text-white">{{ when }}</span>
            </span>
            <ChevronDown class="h-4 w-4 shrink-0 text-[#93a3b4]" />
          </button>
          <GapBox v-model:min="d.minSec" v-model:max="d.maxSec" :speeds="SPEEDS" :floor="3" />
        </div>
      </BulkStep>
    </template>

    <template #preview>
      <PostStage :empty="!filled">
        <TelegramBubble
          :html="preview"
          :files="d.files"
          :time="clockOf(startAt || now)"
          :group="place"
        >
          <template v-if="sender" #avatar>
            <AccountPicture :src="sender.src" :name="sender.name" size="rail" />
          </template>
        </TelegramBubble>
        <button
          v-if="hasSpin"
          type="button"
          class="chip mt-2 self-end bg-[#1c2935]!"
          @click="spin++"
        >
          <RefreshCw class="h-3.5 w-3.5" /> Xem câu khác
        </button>
      </PostStage>
    </template>

    <template #panel>
      <ZaloGroupPicker
        v-if="picking"
        v-model="picking"
        :nicks="nicks"
        @close="picking = ''"
        @save="
          picking = '';
          panel = 'sets';
        "
      />
      <ZaloPostTime
        v-else-if="panel === 'time'"
        :draft="d"
        :sub="when"
        :takes="seconds >= 60 ? formatDuration(seconds) : ''"
        @close="panel = ''"
      />
      <GroupSets
        v-else-if="panel === 'sets'"
        :sets="sets"
        :total="targets.length"
        :busy="savingSet"
        @close="panel = ''"
        @toggle="toggleSet"
        @save="saveSet"
        @remove="removeSet"
      />
      <PageDialog v-if="naming !== null" title="Lưu thành bài mẫu" @close="naming = null">
        <input
          v-model="naming"
          type="text"
          maxlength="100"
          class="field"
          placeholder="Tên bài mẫu"
          aria-label="Tên bài mẫu"
          @keydown.enter.prevent="saveTemplate"
        />
        <template #foot>
          <button
            type="button"
            class="pbtn is-main w-full"
            :disabled="!naming.trim() || saving"
            @click="saveTemplate"
          >
            Lưu
          </button>
        </template>
      </PageDialog>
    </template>
  </PostCompose>
</template>

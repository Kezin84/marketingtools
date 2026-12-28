<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Eraser,
  FileText,
  Loader2,
  Pause,
  PencilLine,
  RefreshCw,
  Repeat,
  Save,
  Send,
  X,
} from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageHead from '@/components/page/PageHead.vue';
import PageRail from '@/components/page/PageRail.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import ZaloGroupRows from '@/components/zalo/ZaloGroupRows.vue';
import ZaloNickGate from '@/components/zalo/ZaloNickGate.vue';
import ZaloPostScreen from '@/components/zalo/ZaloPostScreen.vue';
import ZaloPostTime from '@/components/zalo/ZaloPostTime.vue';
import { useLayoutStore } from '@/stores/layout';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { MoreItem } from '@/utils/moreMenu';
import { formatDuration, toOutreachFile } from '@/utils/outreachApi';
import { expandSpin } from '@/utils/spintax';
import { extractPlainText, sentLength } from '@/utils/telegramFormat';
import { formatDateTimeVN, toLocalDateTimeInput } from '@/utils/time';
import type { ZaloPost, ZaloPostDetail, ZaloPostGroup, ZaloRepeat } from '@/utils/zaloApi';
import { useZaloGroupPick } from '@/utils/zaloGroupPick';
import { useZaloNickRows } from '@/utils/zaloNickRows';
import {
  postAlarming,
  postCount,
  postSnippet,
  postStatus,
  repeatText,
  toAttachment,
} from '@/utils/zaloPostText';

/** Soạn một bài rồi gửi vào nhiều nhóm Zalo: gửi ngay, hẹn giờ hoặc lặp lại. */
const MAX_TEXT = 2000;
const TOP = '__chosen__';

const store = useZaloPostsStore();
const chat = useZaloChatStore();
const schedules = useSchedulesStore();
const layout = useLayoutStore();
const toast = useToastStore();
const route = useRoute();
const { rows, nick, pick: pickNick } = useZaloNickRows('telehub_zalo_post_nick');

const draft = computed(() => store.draft);
const targets = computed({
  get: () => store.draft.targets,
  set: (v: ZaloPostGroup[]) => (store.draft.targets = v),
});

const now = ref(Date.now());
let clock = 0;
onMounted(() => {
  store.setViewing(true);
  clock = window.setInterval(() => (now.value = Date.now()), 1000);
});
onBeforeUnmount(() => {
  store.setViewing(false);
  window.clearInterval(clock);
});

// ---- Cột nick ----
const onTop = ref(false);
const nicksUsed = computed(() => new Set(targets.value.map((t) => t.account)).size);
const railRows = computed(() =>
  rows.value.map((r) => {
    const n = targets.value.filter((t) => t.account === r.id).length;
    return { ...r, sub: r.off ? r.sub : n ? `${n} nhóm` : 'Chưa chọn' };
  })
);
const chosenSub = computed(() =>
  targets.value.length
    ? `${targets.value.length} nhóm, ${nicksUsed.value} nick`
    : 'Chưa chọn nhóm nào'
);
function pickRail(id: string): void {
  onTop.value = id === TOP;
  if (id !== TOP) pickNick(id);
  tab.value = 'groups';
  pane.value = false;
}

// ---- Cột danh sách ----
const tab = ref(route.query.tab === 'list' ? 'posts' : 'groups');
/** Điện thoại: đang xem phần chính */
const pane = ref(false);
const groups = useZaloGroupPick(() => nick.value?.id || '', targets);
const { search, adminOnly, free, allOn, source } = groups;
const done = ref(false);
const isDone = (p: ZaloPost): boolean => p.state === 'done';
const shownPosts = computed(() => store.posts.filter((p) => isDone(p) === done.value));
const running = computed(() => store.posts.filter((p) => !isDone(p)).length);
const tabs = computed(() => [
  { id: 'groups', label: 'Nhóm gửi', count: targets.value.length },
  { id: 'posts', label: 'Bài đã gửi, đã hẹn', count: running.value },
]);
const openId = ref('');
const open = computed(() => store.posts.find((p) => p.id === openId.value));
function show(p: ZaloPost): void {
  openId.value = p.id;
  pane.value = true;
}
function fresh(): void {
  openId.value = '';
  tab.value = 'groups';
  pane.value = true;
}
const look = (p: ZaloPost) =>
  p.state === 'done'
    ? ({ icon: Check, tone: p.count.failed ? 'wait' : 'good' } as const)
    : p.state === 'paused'
      ? ({ icon: Pause, tone: 'wait' } as const)
      : p.state === 'running'
        ? ({ icon: Send, tone: 'main' } as const)
        : ({ icon: p.repeat.kind === 'none' ? Clock : Repeat, tone: 'mute' } as const);
const drop = (t: ZaloPostGroup): void => {
  targets.value = targets.value.filter((x) => x.account !== t.account || x.chat !== t.chat);
};

// ---- Bài mẫu ----
const picking = ref(false);
const templateRows = computed(() =>
  schedules.templates.map((t) => ({
    id: t.id,
    title: t.title,
    sub: extractPlainText(t.html) || `${t.attachments?.length || 0} ảnh, tệp`,
  }))
);
function useTemplate(id: string): void {
  const t = schedules.templates.find((x) => x.id === id);
  if (t) {
    draft.value.html = t.html;
    draft.value.files = [...(t.attachments || [])];
  }
  picking.value = false;
}
const savingName = ref<string | null>(null);
const saving = ref(false);
async function saveTemplate(): Promise<void> {
  const title = savingName.value?.trim();
  if (!title || saving.value) return;
  saving.value = true;
  try {
    await schedules.saveTemplate({
      title,
      category: 'Zalo',
      html: draft.value.html,
      attachments: draft.value.files,
      linkPreview: true,
      silent: false,
      invertMedia: false,
    });
    savingName.value = null;
    toast.success('Đã lưu bài mẫu');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

// ---- Bài đang soạn ----
const filled = computed(() => Boolean(draft.value.html.trim() || draft.value.files.length));
const menu = computed<MoreItem[]>(() => [
  {
    label: 'Lưu thành bài mẫu',
    icon: Save,
    disabled: !filled.value,
    run: () => (savingName.value = ''),
  },
  {
    label: 'Xoá trắng nội dung',
    icon: Eraser,
    disabled: !filled.value,
    run: () => {
      draft.value.html = '';
      draft.value.files = [];
    },
  },
  {
    label: 'Bỏ chọn hết nhóm',
    icon: X,
    disabled: !targets.value.length,
    run: () => (targets.value = []),
  },
]);
const turn = ref(0);
const spun = (pick: (o: string[]) => number): string =>
  expandSpin(draft.value.html, { html: true, pick });
const hasSpin = computed(() => spun(() => 0) !== draft.value.html);
const preview = computed(() => spun((o) => turn.value % o.length));
const firstGroup = computed(() =>
  (targets.value[0]?.name || 'Tên nhóm').replace(/&/g, '&amp;').replace(/</g, '&lt;')
);
const sender = computed(
  () => rows.value.find((r) => r.id === targets.value[0]?.account) || nick.value
);

// ---- Giờ gửi ----
const timing = ref(false);
function later(on: boolean): void {
  draft.value.scheduleOn = on;
  if (!on) return;
  if (!draft.value.scheduleAt) {
    draft.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  }
  timing.value = true;
}
const startAt = computed(() =>
  draft.value.scheduleOn ? new Date(draft.value.scheduleAt).getTime() || 0 : 0
);
const when = computed(() => (startAt.value ? formatDateTimeVN(startAt.value) : 'Hẹn giờ'));
const repeat = computed<ZaloRepeat>(() => {
  const d = draft.value;
  if (d.repeat === 'daily') return { kind: 'days', days: [0, 1, 2, 3, 4, 5, 6] };
  if (d.repeat === 'days') return { kind: 'days', days: d.days };
  if (d.repeat === 'hours') return { kind: 'hours', hours: Number(d.hours) };
  return { kind: 'none' };
});
/** Nick có nhiều nhóm nhất quyết định gửi trong bao lâu, vì các nick gửi cùng lúc */
const takes = computed(() => {
  const per = new Map<string, number>();
  for (const t of targets.value) per.set(t.account, (per.get(t.account) || 0) + 1);
  const { minSec, maxSec } = draft.value;
  const seconds = (Math.max(0, ...per.values()) - 1) * ((Number(minSec) + Number(maxSec)) / 2);
  return seconds >= 60 ? formatDuration(seconds) : '';
});
const problem = computed(() => {
  const d = draft.value;
  if (!extractPlainText(d.html).trim() && !d.files.length) return 'Bài chưa có nội dung';
  if (sentLength(d.html) > MAX_TEXT) return `Nội dung tối đa ${MAX_TEXT} ký tự`;
  if (!d.targets.length) return 'Chưa chọn nhóm nào';
  const [min, max] = [Number(d.minSec), Number(d.maxSec)];
  if (!(min >= 3 && max >= min && max <= 3600))
    return 'Thời gian nghỉ từ 3 tới 3600 giây, số sau không nhỏ hơn số trước';
  if (d.scheduleOn && !(startAt.value > now.value)) return 'Chọn giờ hẹn sau lúc này';
  if (d.repeat === 'days' && !d.days.length) return 'Chọn ít nhất một ngày trong tuần';
  if (d.repeat === 'hours' && !(Number(d.hours) >= 1 && Number(d.hours) <= 72))
    return 'Lặp lại mỗi 1 tới 72 giờ';
  return '';
});
const goText = computed(() => {
  const act = draft.value.post ? 'Lưu thay đổi' : draft.value.scheduleOn ? 'Hẹn giờ' : 'Gửi ngay';
  return targets.value.length ? `${act}, ${targets.value.length} nhóm` : act;
});

const sending = ref(false);
async function submit(): Promise<void> {
  if (problem.value || sending.value) return;
  const d = draft.value;
  sending.value = true;
  try {
    const post = await store.save({
      ...(d.post ? { post: d.post } : {}),
      kind: 'post',
      html: d.html,
      files: d.files.map(toOutreachFile),
      targets: d.targets,
      minSec: Number(d.minSec),
      maxSec: Number(d.maxSec),
      startAt: startAt.value,
      repeat: repeat.value,
    });
    toast.success(
      d.post ? 'Đã lưu thay đổi' : d.scheduleOn ? 'Đã hẹn giờ' : 'Đang gửi lần lượt vào các nhóm'
    );
    store.clearDraft();
    done.value = false;
    tab.value = 'posts';
    openId.value = post.id;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = false;
  }
}
function edit(p: ZaloPostDetail, copy: boolean): void {
  const daily = p.repeat.kind === 'days' && p.repeat.days.length === 7;
  store.draft = {
    post: copy ? '' : p.id,
    html: p.html,
    files: p.files.map(toAttachment),
    targets: p.targets.map(({ account, chat: id, name }) => ({ account, chat: id, name })),
    minSec: p.minSec,
    maxSec: p.maxSec,
    scheduleOn: !copy,
    scheduleAt: copy ? '' : toLocalDateTimeInput(new Date(p.startAt)),
    repeat: copy || p.repeat.kind === 'none' ? 'none' : daily ? 'daily' : p.repeat.kind,
    days: p.repeat.kind === 'days' && !daily ? p.repeat.days : [],
    hours: p.repeat.kind === 'hours' ? p.repeat.hours : 3,
  };
  fresh();
}
</script>

<template>
  <ZaloNickGate :ready="Boolean(nick)">
    <PageGate
      v-if="store.loadState !== 'ready'"
      :loading="store.loadState === 'idle'"
      :title="
        store.loadState === 'outdated'
          ? 'Điện thoại chưa có phần đăng bài Zalo'
          : 'Chưa kết nối được điện thoại'
      "
      :text="
        store.loadState === 'outdated'
          ? 'Cài bản mới trên điện thoại rồi bấm Thử lại.'
          : store.loadError
      "
    >
      <button type="button" class="pbtn is-main" @click="store.load()">Thử lại</button>
    </PageGate>
    <PageColumns v-else-if="nick" :open="pane">
      <template #rail>
        <PageRail
          :model-value="onTop ? TOP : nick.id"
          title="Nick Zalo"
          add-to="/zalo"
          :rows="railRows"
          :top="{
            id: TOP,
            name: 'Đã chọn',
            short: 'Đã chọn',
            sub: chosenSub,
            icon: CheckCircle2,
          }"
          @update:model-value="pickRail"
        />
      </template>

      <template #list>
        <ListPane
          v-model:search="search"
          rail
          title="Đăng bài"
          :sub="tab === 'posts' ? `${store.posts.length} bài` : onTop ? chosenSub : nick.name"
          :placeholder="tab === 'groups' && !onTop ? 'Tìm nhóm' : ''"
        >
          <template #lead><NickPicture :nick="nick" /></template>
          <template #actions>
            <button
              v-if="tab === 'groups' && !onTop"
              type="button"
              class="icon-btn"
              title="Tải lại"
              aria-label="Tải lại danh sách nhóm"
              :disabled="source?.loading"
              @click="groups.reload"
            >
              <RefreshCw class="h-4.5 w-4.5" :class="source?.loading ? 'animate-spin' : ''" />
            </button>
          </template>
          <template #top>
            <SegTabs v-model="tab" :tabs="tabs" label="Mục" class="mx-3 mb-2.5" />
          </template>
          <template #filters>
            <div class="flex flex-wrap gap-1.5 px-3 pb-2.5">
              <template v-if="tab === 'posts'">
                <button
                  v-for="f in [
                    { on: false, label: 'Đang chạy, đã hẹn' },
                    { on: true, label: 'Đã xong' },
                  ]"
                  :key="f.label"
                  type="button"
                  class="chip"
                  :class="done === f.on ? 'is-on' : ''"
                  :aria-pressed="done === f.on"
                  @click="done = f.on"
                >
                  {{ f.label }}
                </button>
              </template>
              <button
                v-else-if="onTop"
                type="button"
                class="chip"
                :disabled="!targets.length"
                @click="targets = []"
              >
                Bỏ chọn hết
              </button>
              <template v-else>
                <button
                  type="button"
                  class="chip"
                  :disabled="!free.length"
                  @click="groups.toggleAll"
                >
                  {{
                    allOn
                      ? 'Bỏ chọn hết'
                      : free.length
                        ? `Chọn hết ${free.length} nhóm`
                        : 'Chọn hết'
                  }}
                </button>
                <button
                  type="button"
                  class="chip"
                  :class="adminOnly ? 'is-on' : ''"
                  :aria-pressed="adminOnly"
                  @click="adminOnly = !adminOnly"
                >
                  Mình quản lý
                </button>
              </template>
            </div>
          </template>

          <template v-if="tab === 'posts'">
            <p v-if="!shownPosts.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
              {{ done ? 'Chưa có bài nào gửi xong.' : 'Chưa có bài nào đang chờ gửi.' }}
            </p>
            <ListRow
              v-for="p in shownPosts"
              :key="p.id"
              v-bind="look(p)"
              :title="postSnippet(p)"
              :right="postCount(p)"
              :sub="
                [postStatus(p, now, chat.nickName), repeatText(p.repeat)].filter(Boolean).join(', ')
              "
              :sub-tone="postAlarming(p) ? 'wait' : 'dim'"
              :progress="
                p.inRound
                  ? ((p.count.sent + p.count.failed) / Math.max(1, p.count.total)) * 100
                  : null
              "
              :on="openId === p.id"
              @click="show(p)"
            />
          </template>
          <template v-else-if="onTop">
            <p v-if="!targets.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
              Chưa chọn nhóm nào. Bấm một nick rồi chọn nhóm.
            </p>
            <ListRow
              v-for="t in targets"
              :key="`${t.account}|${t.chat}`"
              still
              :title="t.name"
              :sub="chat.nickName(t.account)"
            >
              <template #lead><AccountPicture src="" :name="t.name" size="rail" /></template>
              <template #end>
                <button
                  type="button"
                  class="icon-btn"
                  :aria-label="`Bỏ ${t.name}`"
                  @click="drop(t)"
                >
                  <X class="h-4 w-4" />
                </button>
              </template>
            </ListRow>
          </template>
          <ZaloGroupRows v-else :pick="groups" />

          <template v-if="!layout.isDesktop && tab === 'groups'" #foot>
            <button type="button" class="pbtn is-main w-full" @click="fresh">
              <PencilLine class="h-4 w-4" />
              {{ targets.length ? `Soạn bài cho ${targets.length} nhóm` : 'Soạn bài' }}
            </button>
          </template>
        </ListPane>
      </template>

      <ZaloPostScreen
        v-if="open"
        :post="open"
        :now="now"
        @back="pane = false"
        @fresh="fresh"
        @edit="edit"
      />
      <template v-else>
        <PageHead
          back
          :title="draft.post ? 'Sửa bài đã hẹn' : 'Bài mới'"
          :sub="chosenSub"
          @back="pane = false"
        >
          <template v-if="sender" #lead><NickPicture :nick="sender" /></template>
          <button v-if="draft.post" type="button" class="chip" @click="store.clearDraft(true)">
            Bỏ sửa
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Lấy bài mẫu"
            aria-label="Lấy bài mẫu"
            @click="picking = true"
          >
            <FileText class="h-5 w-5" />
          </button>
          <MoreMenu :items="menu" />
        </PageHead>

        <ChatStage :note="filled ? 'Bài sẽ hiện trong nhóm như thế này' : ''">
          <p v-if="!filled" class="m-auto max-w-xs text-center text-sm text-slate-400">
            Gõ bài hoặc thêm ảnh ở ô bên dưới, bài sẽ hiện ở đây.
          </p>
          <template v-else>
            <TelegramBubble
              :html="preview"
              :files="draft.files"
              :time="draft.scheduleOn && startAt ? when : ''"
              :group="firstGroup"
            >
              <template v-if="sender" #avatar>
                <AccountPicture :src="sender.src" :name="sender.name" size="rail" />
              </template>
            </TelegramBubble>
            <button
              v-if="hasSpin"
              type="button"
              class="chip self-end bg-[#1c2935]!"
              @click="turn++"
            >
              <RefreshCw class="h-3.5 w-3.5" /> Xem câu khác
            </button>
          </template>
        </ChatStage>

        <footer
          class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4"
        >
          <TelegramEditor
            v-model="draft.html"
            v-model:attachments="draft.files"
            bar
            zalo
            placeholder="Viết bài đăng"
          />
          <div class="flex items-center gap-1.5 max-lg:flex-wrap">
            <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
              <button
                type="button"
                class="chip"
                :class="draft.scheduleOn ? '' : 'is-on'"
                @click="later(false)"
              >
                <Send class="h-3.5 w-3.5" /> Gửi ngay
              </button>
              <button
                type="button"
                class="chip"
                :class="draft.scheduleOn ? 'is-on' : ''"
                @click="later(true)"
              >
                <Clock class="h-3.5 w-3.5" /> {{ when }}
              </button>
              <button
                type="button"
                class="chip"
                :class="draft.repeat === 'none' ? '' : 'is-on'"
                @click="timing = true"
              >
                <Repeat class="h-3.5 w-3.5" /> {{ repeatText(repeat) || 'Lặp lại' }}
              </button>
              <button
                type="button"
                class="chip"
                title="Nghỉ giữa hai nhóm để khỏi bị Zalo chặn"
                @click="timing = true"
              >
                Nghỉ {{ draft.minSec }} đến {{ draft.maxSec }} giây
              </button>
            </div>
            <button
              type="button"
              class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
              :disabled="Boolean(problem) || sending"
              @click="submit"
            >
              <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
              <CalendarClock v-else-if="draft.scheduleOn" class="h-4 w-4" />
              <Send v-else class="h-4 w-4" />
              {{ goText }}
            </button>
          </div>
          <p
            v-if="filled ? problem || takes : ''"
            class="!mt-1.5 text-xs lg:text-right"
            :class="problem ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
          >
            {{ problem || `Gửi hết khoảng ${takes}. Điện thoại phải đang bật.` }}
          </p>
        </footer>
        <ZaloPostTime
          v-if="timing"
          :draft="draft"
          :sub="chosenSub"
          :takes="takes"
          @close="timing = false"
        />
      </template>

      <PickDialog
        v-if="picking"
        title="Bài mẫu"
        :rows="templateRows"
        @close="picking = false"
        @pick="useTemplate"
      />
      <PageDialog v-if="savingName !== null" title="Lưu thành bài mẫu" @close="savingName = null">
        <input
          v-model="savingName"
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
            :disabled="!savingName.trim() || saving"
            @click="saveTemplate"
          >
            Lưu
          </button>
        </template>
      </PageDialog>
    </PageColumns>
  </ZaloNickGate>
</template>

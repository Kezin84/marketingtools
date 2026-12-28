<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Bell,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Plus,
  Save,
  Timer,
  Trash2,
  Users,
  Zap,
} from 'lucide-vue-next';
import BumpDue from '@/components/facebook/bump/BumpDue.vue';
import BumpHistory from '@/components/facebook/bump/BumpHistory.vue';
import BumpLineEditor from '@/components/facebook/bump/BumpLineEditor.vue';
import BumpTime from '@/components/facebook/bump/BumpTime.vue';
import BumpWho from '@/components/facebook/bump/BumpWho.vue';
import PageHead from '@/components/page/PageHead.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useToastStore } from '@/stores/toast';
import { actorOf, isFilled, useBumpAccounts } from '@/utils/bumpAccounts';
import type { BumpLine, BumpPost, BumpSetup } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';
import { formatShortTime } from '@/utils/time';

/** Một bài đang up: các câu sẽ bình luận, ai chấm, giờ chạy. */
const props = defineProps<{ post: BumpPost }>();
const emit = defineEmits<{ back: []; removed: [] }>();

const RISK_KEY = 'telehub_bump_risk_ok';
const store = useFacebookBumpStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const { cookieNicks, choices, isProven } = useBumpAccounts();
const panel = ref<'' | 'who' | 'time' | 'log'>('');

// ── Bản đang sửa ──
const newLine = (): BumpLine => ({ id: crypto.randomUUID(), text: '', file: null, sticker: null });
const setupOf = (p: BumpPost): BumpSetup => ({
  mode: p.mode,
  actors: p.actors.map((a) => ({ ...a })),
  lines: p.lines.map((l) => ({ ...l })),
  everyHours: p.everyHours,
  perDay: p.perDay,
  fromHour: p.fromHour,
  toHour: p.toHour,
});
/** Câu trống không lưu nên không tính là đã sửa */
const shape = (s: BumpSetup): string =>
  JSON.stringify({
    ...s,
    lines: s.lines.filter(isFilled).map((l) => ({ ...l, text: l.text.trim() })),
  });
function open(p: BumpPost): BumpSetup {
  const s = setupOf(p);
  if (!s.lines.length) s.lines = [newLine()];
  return s;
}
const draft = ref<BumpSetup>(open(props.post));
/** Bản trên điện thoại lúc bắt đầu sửa */
const base = ref(shape(setupOf(props.post)));
const dirty = computed(() => shape(draft.value) !== base.value);
watch(
  () => props.post,
  (p, old) => {
    // Đang sửa dở thì giữ nguyên chữ người dùng đang gõ
    if (p.id === old.id && (dirty.value || shape(setupOf(p)) === base.value)) return;
    draft.value = open(p);
    base.value = shape(setupOf(p));
  }
);

const auto = computed(() => draft.value.mode === 'auto');
const lines = computed(() => draft.value.lines.filter(isFilled));
const hasWebOnly = computed(() =>
  draft.value.lines.some(
    (l) => l.sticker || l.file?.mimeType.startsWith('video/') || l.file?.mimeType === 'image/gif'
  )
);
/** Trang chấm ngoài bài của mình, hoặc gửi video và nhãn dán, thì phải đi qua nick quản lý */
const needsVia = (o: AccountOption): boolean =>
  auto.value && o.kind === 'page' && (props.post.pageId !== o.id || hasWebOnly.value);
const proven = computed(() =>
  choices.value.some((o) => actorOf(draft.value.actors, o) && isProven(o, props.post))
);
/** Nick lấy nhãn dán: ưu tiên nick đang chọn để chấm */
const stickerNick = computed(
  () =>
    draft.value.actors.find(
      (a) => a.kind === 'nick' && cookieNicks.value.some((n) => n.id === a.id)
    )?.id ||
    cookieNicks.value[0]?.id ||
    ''
);
const problem = computed(() => {
  if (!lines.value.length) return 'Viết ít nhất một câu.';
  if (!auto.value) return '';
  if (!draft.value.actors.length) return 'Bấm "Ai chấm" để chọn ít nhất một acc.';
  return proven.value ? '' : 'Bấm "Ai chấm" rồi Chấm thử ít nhất một acc trước khi bật.';
});
const status = computed(() => {
  const p = props.post;
  if (store.state?.running === p.id) return 'Đang chấm';
  if (p.due) return 'Tới giờ, chờ mình chấm';
  return p.on ? `Đang chạy, lượt tới khoảng ${formatShortTime(p.nextAt)}` : 'Đang tắt';
});

// ── Lưu, bật, chấm thử ──
async function save(on?: boolean): Promise<boolean> {
  const setup = { ...draft.value, lines: lines.value };
  const saved = await store.save(props.post.id, { ...setup, ...(on === undefined ? {} : { on }) });
  if (!saved) return false;
  draft.value = open(saved);
  base.value = shape(setupOf(saved));
  return true;
}
async function toggleOn(): Promise<void> {
  if (props.post.on) {
    if (await store.save(props.post.id, { on: false })) toast.success('Đã tắt up bài này');
    return;
  }
  if (problem.value) return toast.error(problem.value);
  if (auto.value && !localStorage.getItem(RISK_KEY)) {
    const ok = await confirm.ask({
      title: 'Bật tự chấm?',
      message:
        'Facebook không thích công cụ tự bình luận. Chấm nhiều hoặc lặp câu có thể làm nick bị hạn chế hoặc khoá.',
      detail: 'Nên viết từ 5 câu khác nhau, dùng 2 đến 3 acc cho mỗi bài.',
      confirmText: 'Tôi hiểu, cứ bật',
      variant: 'warning',
    });
    if (!ok) return;
    localStorage.setItem(RISK_KEY, '1');
  }
  if (await save(true)) toast.success('Đã bật up bài này');
}
const lineTitle = (l: BumpLine): string =>
  l.text.trim().slice(0, 70) ||
  (l.sticker ? 'Nhãn dán' : l.file?.mimeType.startsWith('video/') ? 'Video' : 'Ảnh');
async function tryActor(o: AccountOption): Promise<void> {
  const actor = actorOf(draft.value.actors, o);
  if (!actor) return;
  if (!lines.value.length) return toast.error('Viết ít nhất một câu trước đã');
  if (needsVia(o) && !actor.via) return toast.error('Chọn nick quản lý Trang trước đã');
  const { confirmed, choice } = await confirm.askWithChoice({
    title: `Chấm thử bằng ${o.name}?`,
    message: 'Sẽ gửi thật một bình luận vào bài này. Chọn câu muốn gửi.',
    confirmText: 'Gửi bình luận',
    cancelText: 'Để sau',
    choices: lines.value.slice(0, 8).map((l) => ({ value: l.id, label: lineTitle(l) })),
  });
  if (!confirmed) return;
  if (dirty.value && !(await save())) return;
  const log = await store.trial(props.post.id, actor, choice);
  if (!log) return;
  if (log.state === 'done') toast.success(`${o.name} chấm được rồi`);
  else toast.error(log.error || 'Chưa chấm được');
}
async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Bỏ bài này khỏi danh sách up?',
    message: 'Bài và các bình luận trên Facebook vẫn giữ nguyên.',
    confirmText: 'Bỏ bài',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (ok && (await store.remove(props.post.id))) emit('removed');
}
const MODES = [
  { id: 'auto', icon: Zap, label: 'Tự chấm', title: 'Tới giờ tự bình luận' },
  { id: 'remind', icon: Bell, label: 'Nhắc tôi', title: 'Tới giờ thì báo, mình tự dán' },
] as const;
</script>

<template>
  <PageHead back :title="post.text || 'Bài không có chữ'" @back="emit('back')">
    <template #lead>
      <img
        v-if="post.picture"
        :src="post.picture"
        alt=""
        referrerpolicy="no-referrer"
        class="h-10 w-10 rounded-xl object-cover"
      />
      <span
        v-else
        class="flex h-10 w-10 items-center justify-center rounded-full bg-(--chat-main) text-white"
        ><FileText class="h-5 w-5"
      /></span>
    </template>
    <template #sub>
      <p
        class="truncate text-xs"
        :class="post.due ? 'text-[#ffc857]' : post.on ? 'text-[#7ee0a0]' : 'text-[#93a3b4]'"
      >
        {{ status }}
      </p>
    </template>
    <button
      type="button"
      class="icon-btn"
      :class="panel === 'log' ? 'is-on' : ''"
      title="Các lượt đã chấm"
      aria-label="Các lượt đã chấm"
      @click="panel = 'log'"
    >
      <History class="h-4.5 w-4.5" />
    </button>
    <button
      type="button"
      class="icon-btn"
      title="Bỏ bài khỏi danh sách up"
      aria-label="Bỏ bài khỏi danh sách up"
      :disabled="store.busy !== ''"
      @click="remove"
    >
      <Trash2 class="h-4.5 w-4.5" />
    </button>
    <SwitchToggle
      class="mx-1.5"
      label="Up bài này"
      :model-value="post.on"
      :disabled="store.busy !== ''"
      @update:model-value="toggleOn"
    />
  </PageHead>

  <div class="tg-chat-bg min-h-0 flex-1 overflow-y-auto p-3 text-sm lg:p-5">
    <div class="mx-auto max-w-[620px] space-y-3">
      <p
        v-if="post.error"
        role="alert"
        class="rounded-xl bg-[#4a2024] px-3 py-2.5 text-[13px] break-words text-[#ffb4a8]"
      >
        {{ post.error }}
      </p>
      <BumpDue :post="post" />
      <article class="pcard">
        <p class="text-[13px] text-[#93a3b4]">{{ post.placeName }}</p>
        <p class="mt-0.5 line-clamp-4 break-words whitespace-pre-wrap text-slate-100">
          {{ post.text || 'Bài không có chữ' }}
        </p>
        <img
          v-if="post.picture"
          :src="post.picture"
          alt="Ảnh trong bài"
          referrerpolicy="no-referrer"
          class="mt-3 max-h-44 rounded-xl object-contain"
        />
        <a
          :href="post.url"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-2 inline-flex items-center gap-1 text-[13px] font-semibold text-(--chat-tick) hover:underline"
          >Xem bài trên Facebook<ExternalLink class="h-3 w-3"
        /></a>
      </article>
      <p
        class="mx-auto w-fit rounded-full bg-[#1c2935]/90 px-3 py-1 text-center text-xs font-semibold text-slate-200"
      >
        Mỗi lượt bình luận một câu bất kỳ dưới đây, nên có từ 5 câu
      </p>
      <ul class="space-y-2.5">
        <BumpLineEditor
          v-for="(l, i) in draft.lines"
          :key="l.id"
          :model-value="l"
          :index="i"
          :nick-id="stickerNick"
          :can-remove="draft.lines.length > 1"
          @update:model-value="draft.lines[i] = $event"
          @remove="draft.lines.splice(i, 1)"
        />
      </ul>
      <button
        type="button"
        class="chip !bg-[#1c2935] hover:!bg-[#263747]"
        :disabled="draft.lines.length >= 50"
        @click="draft.lines.push(newLine())"
      >
        <Plus class="h-3.5 w-3.5" /> Thêm câu
      </button>
    </div>
  </div>

  <footer class="shrink-0 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
    <div class="flex items-center gap-1.5 max-lg:flex-wrap">
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
        <button
          v-for="m in MODES"
          :key="m.id"
          type="button"
          class="chip"
          :class="draft.mode === m.id ? 'is-on' : ''"
          :aria-pressed="draft.mode === m.id"
          :title="m.title"
          @click="draft.mode = m.id"
        >
          <component :is="m.icon" class="h-3.5 w-3.5" /> {{ m.label }}
        </button>
        <button type="button" class="chip" @click="panel = 'who'">
          <Users class="h-3.5 w-3.5" />
          {{ draft.actors.length ? `Ai chấm: ${draft.actors.length} acc` : 'Ai chấm' }}
        </button>
        <button type="button" class="chip" @click="panel = 'time'">
          <Timer class="h-3.5 w-3.5" />
          {{ draft.everyHours < 24 ? `${draft.everyHours} giờ` : `${draft.everyHours / 24} ngày` }}
          một lần
        </button>
      </div>
      <button
        type="button"
        class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
        :disabled="!dirty || store.busy !== ''"
        @click="save()"
      >
        <Loader2 v-if="store.busy === 'save'" class="h-4 w-4 animate-spin" />
        <Save v-else class="h-4 w-4" /> {{ dirty ? 'Lưu thay đổi' : 'Đã lưu' }}
      </button>
    </div>
    <p class="mt-1.5 text-xs" :class="problem ? 'text-[#ffc857]' : 'text-[#93a3b4]'">
      {{
        problem ||
        (post.on
          ? auto
            ? 'Tới giờ điện thoại tự bình luận, điện thoại phải đang bật.'
            : 'Tới giờ điện thoại báo, mình tự dán câu vào bài.'
          : 'Sẵn sàng rồi, gạt nút ở góc trên để bật.')
      }}
    </p>
  </footer>

  <BumpWho
    v-if="panel === 'who'"
    v-model="draft.actors"
    :post="post"
    :auto="auto"
    :needs-via="needsVia"
    @close="panel = ''"
    @trial="tryActor"
  />
  <BumpTime v-else-if="panel === 'time'" v-model="draft" @close="panel = ''" />
  <BumpHistory v-else-if="panel === 'log'" :post-id="post.id" @close="panel = ''" />
</template>

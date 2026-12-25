<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Bell,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  MessageCircle,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Zap,
} from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import BumpLineEditor from '@/components/facebook/BumpLineEditor.vue';
import PageManagerSelect from '@/components/facebook/PageManagerSelect.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { bumpKey, useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import type { BumpActor, BumpLine, BumpLog, BumpPost, BumpSetup } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

/** Cài đặt up cho một bài: cách chạy, ai chấm, câu nào, giờ nào. */
const props = defineProps<{ post: BumpPost }>();
const emit = defineEmits<{ removed: [] }>();

const store = useFacebookBumpStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const auth = useAuthStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const VIA_KEY = 'telehub_bump_page_admin';
const RISK_KEY = 'telehub_bump_risk_ok';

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
const filled = (l: BumpLine): boolean => Boolean(l.text.trim() || l.file || l.sticker);
/** Câu trống không lưu nên không tính là đã sửa */
const shape = (s: BumpSetup): string =>
  JSON.stringify({
    ...s,
    lines: s.lines.filter(filled).map((l) => ({ ...l, text: l.text.trim() })),
  });

function open(p: BumpPost): BumpSetup {
  const s = setupOf(p);
  if (!s.lines.length) s.lines = [newLine()];
  return s;
}
const draft = ref<BumpSetup>(open(props.post));
/** Bản trên worker lúc bắt đầu sửa */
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

// ── Ai chấm ──
const cookieNicks = computed(() => personal.accounts.filter((a) => a.hasCookie));
const nickOptions = computed<AccountOption[]>(() =>
  cookieNicks.value.map((a) => ({
    value: a.id,
    kind: 'nick',
    id: a.id,
    name: messenger.nickName(a.id),
  }))
);
const choices = computed<AccountOption[]>(() => [
  ...nickOptions.value,
  ...fb.enabledPages.map((p): AccountOption => ({
    value: p.id,
    kind: 'page',
    id: p.id,
    name: p.name,
  })),
]);
const actorOf = (o: AccountOption): BumpActor | undefined =>
  draft.value.actors.find((a) => a.kind === o.kind && a.id === o.id);
const keyOf = (o: AccountOption): string => `${o.kind}:${o.id}`;

const admins = ref<Record<string, string>>(readAdmins());
function readAdmins(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(VIA_KEY) || '{}') as Record<string, string>) || {};
  } catch {
    return {};
  }
}
function defaultVia(pageId: string): string {
  const used = store.posts
    .flatMap((p) => p.actors)
    .find((a) => a.kind === 'page' && a.id === pageId && a.via);
  const usable = cookieNicks.value.filter((a) => personal.managesPage(a.id, pageId) !== false);
  const saved = admins.value[pageId] || used?.via || '';
  if (usable.some((a) => a.id === saved)) return saved;
  const manager = usable.find((a) => personal.managesPage(a.id, pageId));
  return manager?.id || (usable.length === 1 ? usable[0].id : '');
}
function toggleActor(o: AccountOption): void {
  draft.value.actors = actorOf(o)
    ? draft.value.actors.filter((a) => !(a.kind === o.kind && a.id === o.id))
    : [
        ...draft.value.actors,
        {
          kind: o.kind === 'page' ? 'page' : 'nick',
          id: o.id,
          via: o.kind === 'page' ? defaultVia(o.id) : '',
        },
      ];
}
/** Dòng nhỏ dưới tên nick: quản lý Trang nào trong các Trang đang bật */
function roleText(o: AccountOption): { text: string; tone: string } | null {
  if (o.kind !== 'nick' || !fb.enabledPages.length) return null;
  const roles = fb.enabledPages.map((p) => ({ p, manages: personal.managesPage(o.id, p.id) }));
  const names = roles.filter((r) => r.manages).map((r) => r.p.name);
  if (names.length) return { text: `Quản lý ${names.join(', ')}`, tone: 'text-emerald-300' };
  return roles.every((r) => r.manages === false)
    ? { text: 'Không quản lý Trang nào', tone: 'text-slate-400' }
    : { text: 'Chưa kiểm tra quản lý Trang', tone: 'text-slate-400' };
}
/** Nick quản lý cũng vào chấm với tên của chính nick đó */
const optionOfNick = (id: string): AccountOption | undefined =>
  nickOptions.value.find((n) => n.id === id);
function toggleNick(id: string): void {
  const nick = optionOfNick(id);
  if (nick) toggleActor(nick);
}
function setVia(o: AccountOption, via: string): void {
  admins.value = { ...admins.value, [o.id]: via };
  localStorage.setItem(VIA_KEY, JSON.stringify(admins.value));
  draft.value.actors = draft.value.actors.map((a) =>
    a.kind === 'page' && a.id === o.id ? { ...a, via } : a
  );
}
const hasWebOnly = computed(() =>
  draft.value.lines.some(
    (l) => l.sticker || l.file?.mimeType.startsWith('video/') || l.file?.mimeType === 'image/gif'
  )
);
/** Chế độ nhắc thì người dùng tự chấm, không cần chấm thử hay nick quản lý */
const auto = computed(() => draft.value.mode === 'auto');
/** Trang chấm ngoài bài của mình, hoặc gửi video và nhãn dán, thì phải đi qua nick quản lý */
const needsVia = (o: AccountOption): boolean =>
  auto.value && o.kind === 'page' && (props.post.pageId !== o.id || hasWebOnly.value);
const isProven = (o: AccountOption): boolean =>
  Boolean(store.state?.proven[keyOf(o)]?.includes(props.post.place));
const stoppedOf = (o: AccountOption) => store.state?.stopped[keyOf(o)];
const provenCount = computed(() => choices.value.filter((o) => actorOf(o) && isProven(o)).length);

/** Nick lấy nhãn dán: ưu tiên nick đang chọn để chấm */
const stickerNick = computed(
  () =>
    draft.value.actors.find(
      (a) => a.kind === 'nick' && cookieNicks.value.some((n) => n.id === a.id)
    )?.id ||
    cookieNicks.value[0]?.id ||
    ''
);

// ── Lưu, bật, chấm thử ──
const lineCount = computed(() => draft.value.lines.filter(filled).length);
const problem = computed(() => {
  if (!lineCount.value) return 'Viết ít nhất một câu.';
  if (draft.value.mode === 'remind') return '';
  if (!draft.value.actors.length) return 'Chọn ít nhất một tài khoản để chấm.';
  return provenCount.value ? '' : 'Bấm "Chấm thử" cho ít nhất một tài khoản trước khi bật.';
});

async function save(on?: boolean): Promise<boolean> {
  const setup = { ...draft.value, lines: draft.value.lines.filter(filled) };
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
  if (draft.value.mode === 'auto' && !localStorage.getItem(RISK_KEY)) {
    const ok = await confirm.ask({
      title: 'Bật tự chấm?',
      message:
        'Facebook không thích công cụ tự bình luận. Chấm nhiều hoặc lặp câu có thể làm nick bị hạn chế hoặc khóa.',
      detail: 'Nên viết từ 5 câu khác nhau, dùng 2 đến 3 tài khoản cho mỗi bài.',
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
  const actor = actorOf(o);
  if (!actor) return;
  const lines = draft.value.lines.filter(filled);
  if (!lines.length) return toast.error('Viết ít nhất một câu trước đã');
  if (needsVia(o) && !actor.via) return toast.error('Chọn nick quản lý Trang trước đã');
  const { confirmed, choice } = await confirm.askWithChoice({
    title: `Chấm thử bằng ${o.name}?`,
    message: 'Sẽ gửi thật một bình luận vào bài này. Chọn câu muốn gửi.',
    confirmText: 'Gửi bình luận',
    cancelText: 'Để sau',
    choices: lines.slice(0, 8).map((l) => ({ value: l.id, label: lineTitle(l) })),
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

// ── Nhắc ──
const dueLine = computed(() => props.post.lines.find((l) => l.id === props.post.due?.lineId));
const dueActor = computed(() => {
  const a = props.post.due?.actor;
  return a ? choices.value.find((o) => o.kind === a.kind && o.id === a.id) : undefined;
});
const mediaUrl = (l: BumpLine): string =>
  l.file ? buildUploadedMediaUrl(l.file.filename, auth.idToken || '') : '';
const opened = ref(false);
watch(
  () => props.post.due?.lineId,
  () => (opened.value = false)
);
function copyDue(): void {
  const text = props.post.due?.text;
  if (!text) return;
  navigator.clipboard
    .writeText(text)
    .then(() => toast.success('Đã chép, dán vào ô bình luận'))
    .catch(() => toast.error('Không chép được, hãy bôi đen rồi chép tay'));
}
async function answer(done: boolean): Promise<void> {
  if (await store.answer(props.post.id, done))
    toast.success(done ? 'Đã ghi lại, sẽ nhắc lượt sau' : 'Đã bỏ lượt này');
}

// ── Nhật ký ──
const logs = computed(() =>
  (store.state?.log || []).filter((l) => l.postId === props.post.id).slice(0, 30)
);
const LOG_STATE: Record<BumpLog['state'], { label: string; tone: string }> = {
  done: { label: 'Đã chấm', tone: 'text-emerald-300' },
  failed: { label: 'Lỗi', tone: 'text-rose-300' },
  unsure: { label: 'Chưa chắc', tone: 'text-amber-300' },
  skipped: { label: 'Bỏ lượt', tone: 'text-slate-400' },
};
const MEDIA = { photo: 'Ảnh', video: 'Video', sticker: 'Nhãn dán' } as const;
const logText = (l: BumpLog): string =>
  [l.media && `[${MEDIA[l.media]}]`, l.text].filter(Boolean).join(' ');

const hours = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const MODES = [
  { id: 'auto', icon: Zap, label: 'Tự chấm', text: 'Tới giờ tự bình luận' },
  { id: 'remind', icon: Bell, label: 'Nhắc tôi', text: 'Tới giờ thì báo, bạn tự dán' },
] as const;

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4';
const title = 'text-base font-semibold text-white';
const btn =
  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition disabled:cursor-default disabled:opacity-50';
const primary = `${btn} bg-blue-600 text-white hover:bg-blue-500`;
const ghost = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const select =
  'h-11 w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm';
</script>

<template>
  <div class="space-y-4">
    <!-- Bài -->
    <section :class="card">
      <div class="flex items-start gap-3">
        <img
          v-if="post.picture"
          :src="post.picture"
          alt=""
          referrerpolicy="no-referrer"
          class="h-16 w-16 shrink-0 rounded-lg object-cover"
        />
        <div class="min-w-0 flex-1">
          <p class="truncate text-xs text-slate-400">{{ post.placeName }}</p>
          <p class="mt-0.5 line-clamp-2 text-sm break-words text-slate-100">
            {{ post.text || 'Bài không có chữ' }}
          </p>
          <a
            :href="post.url"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-1 inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-sky-400 hover:underline"
            >Xem bài<ExternalLink class="h-3 w-3"
          /></a>
        </div>
        <button
          type="button"
          class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
          :disabled="store.busy !== ''"
          aria-label="Bỏ bài khỏi danh sách up"
          title="Bỏ bài khỏi danh sách up"
          @click="remove"
        >
          <Trash2 class="h-4 w-4" />
        </button>
      </div>
      <div class="mt-3 flex items-center gap-3 border-t border-slate-800 pt-3">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold" :class="post.on ? 'text-emerald-300' : 'text-slate-300'">
            {{ post.on ? 'Đang chạy' : 'Đang tắt' }}
          </p>
          <p class="text-xs text-slate-400">
            <template v-if="store.state?.running === post.id">Đang chấm...</template>
            <template v-else-if="post.due">Tới giờ, chờ bạn chấm</template>
            <template v-else-if="post.on"
              >Lượt tới khoảng {{ formatDateTimeVN(post.nextAt) }}</template
            >
            <template v-else>{{ problem || 'Sẵn sàng để bật' }}</template>
          </p>
        </div>
        <button
          type="button"
          role="switch"
          :aria-checked="post.on"
          aria-label="Up bài này"
          :disabled="store.busy !== ''"
          class="relative h-7 w-12 shrink-0 cursor-pointer rounded-full transition disabled:cursor-default disabled:opacity-60"
          :class="post.on ? 'bg-emerald-600' : 'bg-slate-700'"
          @click="toggleOn"
        >
          <span
            class="absolute top-1 left-1 h-5 w-5 rounded-full bg-white transition"
            :class="post.on ? 'translate-x-5' : ''"
          />
        </button>
      </div>
      <p
        v-if="post.error"
        role="alert"
        class="mt-3 rounded-xl bg-rose-500/10 px-3 py-2 text-xs break-words text-rose-200"
      >
        {{ post.error }}
      </p>
    </section>

    <!-- Tới giờ -->
    <section v-if="post.due" class="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
      <h2 :class="title">Tới giờ chấm</h2>
      <div v-if="dueActor" class="mt-3 flex items-center gap-2.5">
        <AccountAvatar :option="dueActor" />
        <p class="min-w-0 text-sm text-slate-200">
          Chấm bằng <b class="text-white">{{ dueActor.name }}</b>, nhớ chuyển đúng tài khoản trên
          Facebook
        </p>
      </div>
      <p
        v-if="post.due.text"
        class="mt-3 rounded-xl bg-slate-950/70 p-3 text-sm break-words whitespace-pre-wrap text-slate-100 select-all"
      >
        {{ post.due.text }}
      </p>
      <div v-if="dueLine?.file || dueLine?.sticker" class="mt-3 flex items-center gap-3">
        <img
          v-if="dueLine.sticker"
          :src="dueLine.sticker.url"
          alt="Nhãn dán"
          referrerpolicy="no-referrer"
          class="h-16 w-16 object-contain"
        />
        <video
          v-else-if="dueLine.file?.mimeType.startsWith('video/')"
          :src="mediaUrl(dueLine)"
          muted
          preload="metadata"
          class="h-16 rounded-lg bg-black"
        />
        <img
          v-else
          :src="mediaUrl(dueLine)"
          alt="Ảnh kèm bình luận"
          class="h-16 rounded-lg object-cover"
        />
        <a
          v-if="dueLine.file"
          :href="mediaUrl(dueLine)"
          :download="dueLine.file.name"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold text-sky-400 hover:underline"
          ><Download class="h-4 w-4" />Tải về để đính kèm</a
        >
        <p v-else class="text-xs text-slate-300">Chọn nhãn dán này trên Facebook</p>
      </div>
      <div class="mt-4 grid gap-2 sm:grid-cols-2">
        <a
          :href="post.url"
          target="_blank"
          rel="noopener noreferrer"
          :class="opened ? ghost : primary"
          @click="
            copyDue();
            opened = true;
          "
          ><Copy class="h-4 w-4" />{{
            opened ? 'Mở lại bài' : post.due.text ? 'Chép và mở bài' : 'Mở bài'
          }}</a
        >
        <button
          type="button"
          :disabled="store.busy !== ''"
          :class="opened ? `${btn} bg-emerald-700 text-white hover:bg-emerald-600` : ghost"
          @click="answer(true)"
        >
          <Check class="h-4 w-4" />Đã chấm xong
        </button>
      </div>
      <button
        type="button"
        :disabled="store.busy !== ''"
        class="mt-2 min-h-10 cursor-pointer text-xs font-semibold text-slate-300 hover:text-white"
        @click="answer(false)"
      >
        Bỏ lượt này
      </button>
    </section>

    <!-- Câu -->
    <section :class="card">
      <h2 :class="title">Câu để chấm</h2>
      <p class="mt-0.5 mb-3 text-xs text-slate-400">
        Mỗi lượt lấy ngẫu nhiên một câu, không lặp câu vừa dùng. Nên có từ 5 câu.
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
        :disabled="draft.lines.length >= 50"
        class="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-sky-400 hover:bg-slate-800 disabled:opacity-50"
        @click="draft.lines.push(newLine())"
      >
        <Plus class="h-4 w-4" />Thêm câu
      </button>
    </section>

    <!-- Ai chấm -->
    <section :class="card">
      <h2 :class="title">Ai chấm</h2>
      <p class="mt-0.5 mb-3 text-xs text-slate-400">
        Tick nhiều tài khoản thì chia lượt, mỗi lần chỉ một tài khoản.
        <template v-if="auto">Chấm thử được rồi mới tự chạy.</template>
      </p>
      <p
        v-if="!choices.length"
        class="rounded-xl border border-dashed border-slate-700 px-4 py-6 text-center text-xs text-slate-400"
      >
        Chưa có nick có cookie hoặc Trang nào đang bật.
      </p>
      <ul class="space-y-1.5">
        <li
          v-for="o in choices"
          :key="keyOf(o)"
          class="rounded-xl"
          :class="actorOf(o) ? 'bg-slate-950/70' : ''"
        >
          <div class="flex items-center gap-2 pr-2">
            <label class="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 px-2.5">
              <input
                type="checkbox"
                :checked="Boolean(actorOf(o))"
                class="h-5 w-5 shrink-0 accent-blue-500 [color-scheme:dark]"
                @change="toggleActor(o)"
              />
              <AccountAvatar :option="o" />
              <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-slate-100">{{
                  o.name
                }}</span>
                <span
                  v-if="auto && actorOf(o)"
                  class="block truncate text-xs"
                  :class="
                    stoppedOf(o)
                      ? 'text-rose-300'
                      : isProven(o)
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                  "
                  >{{
                    stoppedOf(o) ? 'Đang ngừng' : isProven(o) ? 'Chạy được' : 'Chưa chấm thử'
                  }}</span
                >
                <span v-else class="block text-xs text-slate-400">{{
                  o.kind === 'page' ? 'Trang' : 'Nick cá nhân'
                }}</span>
                <span
                  v-if="roleText(o)"
                  class="block truncate text-xs"
                  :class="roleText(o)?.tone"
                  >{{ roleText(o)?.text }}</span
                >
              </span>
            </label>
            <button
              v-if="auto && actorOf(o)"
              type="button"
              :disabled="store.busy !== '' || Boolean(store.state?.running)"
              class="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-sky-400 hover:bg-slate-800 disabled:cursor-default disabled:opacity-50"
              @click="tryActor(o)"
            >
              <Loader2 v-if="store.busy === `trial:${keyOf(o)}`" class="h-4 w-4 animate-spin" />
              <Send v-else class="h-4 w-4" />{{
                store.busy === `trial:${keyOf(o)}` ? 'Đang chấm' : 'Chấm thử'
              }}
            </button>
          </div>
          <div
            v-if="auto && actorOf(o) && stoppedOf(o)"
            class="flex items-start gap-2 px-2.5 pb-2.5"
          >
            <p class="min-w-0 flex-1 text-xs break-words text-rose-200">
              {{ stoppedOf(o)?.reason }}
            </p>
            <button
              type="button"
              :disabled="store.busy !== ''"
              class="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-sky-400 hover:bg-slate-800"
              @click="store.resume(keyOf(o))"
            >
              <RotateCcw class="h-3.5 w-3.5" />Cho chạy lại
            </button>
          </div>
          <div v-if="actorOf(o) && o.kind === 'page'" class="px-2.5 pb-3">
            <p class="mb-1.5 text-xs text-slate-300">Trang cá nhân quản lý Trang này</p>
            <p v-if="!nickOptions.length" class="text-xs text-amber-300">
              Chưa có nick cá nhân nào có cookie. Thêm ở mục Nick cá nhân.
            </p>
            <template v-else>
              <PageManagerSelect
                :model-value="actorOf(o)?.via || ''"
                :page-id="o.id"
                :page-name="o.name"
                @update:model-value="setVia(o, $event)"
              />
              <p
                v-if="!actorOf(o)?.via"
                class="mt-1.5 text-xs"
                :class="needsVia(o) ? 'text-amber-300' : 'text-slate-400'"
              >
                {{
                  needsVia(o)
                    ? 'Bài này phải chọn thì Trang mới chấm được.'
                    : 'Cần khi Trang gửi video, nhãn dán.'
                }}
              </p>
              <label
                v-if="optionOfNick(actorOf(o)?.via || '')"
                class="mt-1 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-slate-200"
              >
                <input
                  type="checkbox"
                  :checked="draft.actors.some((a) => a.kind === 'nick' && a.id === actorOf(o)?.via)"
                  class="h-5 w-5 shrink-0 accent-blue-500 [color-scheme:dark]"
                  @change="toggleNick(actorOf(o)?.via || '')"
                />
                Cho nick này vào chấm luôn
              </label>
            </template>
          </div>
        </li>
      </ul>
    </section>

    <!-- Cách chạy và lịch -->
    <section :class="card">
      <h2 :class="title">Cách chạy</h2>
      <div class="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Cách chạy">
        <button
          v-for="m in MODES"
          :key="m.id"
          type="button"
          role="radio"
          :aria-checked="draft.mode === m.id"
          class="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-left transition"
          :class="
            draft.mode === m.id
              ? 'border-blue-500 bg-blue-500/15'
              : 'border-slate-700 hover:bg-slate-800'
          "
          @click="draft.mode = m.id"
        >
          <component
            :is="m.icon"
            class="h-5 w-5 shrink-0"
            :class="draft.mode === m.id ? 'text-sky-300' : 'text-slate-400'"
          />
          <span>
            <span class="block text-sm font-semibold text-white">{{ m.label }}</span>
            <span class="block text-xs text-slate-400">{{ m.text }}</span>
          </span>
        </button>
      </div>
      <div class="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <label class="text-xs text-slate-300">
          <span class="mb-1.5 block">Cách nhau khoảng</span>
          <select v-model.number="draft.everyHours" :class="select">
            <option v-for="h in [2, 3, 4, 6, 8, 12, 24, 48, 72]" :key="h" :value="h">
              {{ h }} giờ
            </option>
          </select>
        </label>
        <label class="text-xs text-slate-300">
          <span class="mb-1.5 block">Tối đa mỗi ngày</span>
          <select v-model.number="draft.perDay" :class="select">
            <option v-for="n in hours(1, store.state?.limits.perPostDay || 5)" :key="n" :value="n">
              {{ n }} lượt
            </option>
          </select>
        </label>
        <label class="text-xs text-slate-300">
          <span class="mb-1.5 block">Chạy từ</span>
          <select v-model.number="draft.fromHour" :class="select">
            <option v-for="h in hours(0, 23)" :key="h" :value="h">{{ h }} giờ</option>
          </select>
        </label>
        <label class="text-xs text-slate-300">
          <span class="mb-1.5 block">Đến</span>
          <select v-model.number="draft.toHour" :class="select">
            <option v-for="h in hours(draft.fromHour + 1, 24)" :key="h" :value="h">
              {{ h }} giờ
            </option>
          </select>
        </label>
      </div>
      <p class="mt-3 flex items-start gap-1.5 text-xs text-slate-400">
        <Clock class="mt-0.5 h-3.5 w-3.5 shrink-0" />Giờ thật lệch ngẫu nhiên một chút. Khách vừa
        bình luận thì lượt đó tự bỏ qua. Mỗi tài khoản tối đa
        {{ store.state?.limits.perActorDay || 15 }} lượt một ngày.
      </p>
    </section>

    <div
      v-if="dirty"
      class="sticky bottom-3 z-10 flex items-center gap-3 rounded-2xl border border-slate-700 bg-slate-900 p-3 shadow-2xl"
    >
      <p class="min-w-0 flex-1 text-sm text-slate-300">Có thay đổi chưa lưu</p>
      <button type="button" :disabled="store.busy !== ''" :class="primary" @click="save()">
        <Loader2 v-if="store.busy === 'save'" class="h-4 w-4 animate-spin" />Lưu
      </button>
    </div>

    <!-- Nhật ký -->
    <section :class="card">
      <h2 :class="title">Nhật ký</h2>
      <p v-if="!logs.length" class="mt-2 text-xs text-slate-400">Chưa chấm lượt nào.</p>
      <ul v-else class="mt-2 divide-y divide-slate-800">
        <li v-for="l in logs" :key="l.id" class="flex gap-3 py-2.5 text-sm">
          <MessageCircle class="mt-0.5 h-4 w-4 shrink-0" :class="LOG_STATE[l.state].tone" />
          <div class="min-w-0 flex-1">
            <p class="text-slate-200">
              <b class="font-semibold text-white">{{ l.actorName }}</b>
              <span class="ml-1.5 text-xs font-semibold" :class="LOG_STATE[l.state].tone">{{
                LOG_STATE[l.state].label
              }}</span>
            </p>
            <p v-if="logText(l)" class="line-clamp-2 text-xs break-words text-slate-300">
              {{ logText(l) }}
            </p>
            <p v-if="l.error" class="text-xs break-words text-slate-400">{{ l.error }}</p>
          </div>
          <div class="shrink-0 text-right text-xs text-slate-400">
            <p>{{ formatRelativeTime(l.at) }}</p>
            <a
              v-if="l.url"
              :href="l.url"
              target="_blank"
              rel="noopener noreferrer"
              class="font-semibold text-sky-400 hover:underline"
              >Xem</a
            >
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

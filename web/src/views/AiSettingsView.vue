<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import {
  FlaskConical,
  GripVertical,
  KeyRound,
  Loader2,
  PenLine,
  Plus,
  Trash2,
  TriangleAlert,
} from 'lucide-vue-next';
import AiModelDialog from '@/components/ai/AiModelDialog.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { aiApi, type AiModel, type AiModelsView } from '@/utils/aiApi';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { isFacebookPath, isZaloPath } from '@/utils/platform';
import { formatDateTimeVN } from '@/utils/time';

/** Danh sách model AI, khóa API và số token còn lại. Dùng chung cho mọi nền tảng. */
const POLL_MS = 5_000;

const ai = useAiReplyStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const route = useRoute();
const replyPath = computed(() =>
  isFacebookPath(route.path) ? '/facebook/ai' : isZaloPath(route.path) ? '/zalo/ai' : '/ai-reply'
);

const view = ref<AiModelsView | null>(null);
const outdated = ref(false);
const loadError = ref('');
/** Tăng khi có lệnh mới, để câu trả lời cũ về muộn không ghi đè */
let version = 0;
let timer = 0;

function show(next: AiModelsView): void {
  version++;
  view.value = next;
  void ai.load();
}
async function load(): Promise<void> {
  const at = ++version;
  try {
    const next = await aiApi.models();
    if (at !== version || dragging.value) return;
    view.value = next;
    outdated.value = false;
    loadError.value = '';
  } catch (err) {
    if (at !== version) return;
    outdated.value = err instanceof WorkerOutdatedError;
    loadError.value = (err as Error).message;
  }
}
function plan(): void {
  timer = window.setTimeout(async () => {
    if (!document.hidden && !outdated.value && !busy.value && !dragging.value) await load();
    plan();
  }, POLL_MS);
}
onMounted(() => {
  void load();
  plan();
});
onBeforeUnmount(() => {
  version++;
  window.clearTimeout(timer);
  release();
});

const num = (n: number): string => Math.round(n).toLocaleString('vi-VN');
const leftOf = (m: AiModel): number => Math.max(0, m.quota - m.used);
const providerOf = (m: AiModel) => view.value?.providers.find((p) => p.id === m.provider);
const providerText = (m: AiModel): string => {
  const p = providerOf(m);
  return p ? `${p.name} · khóa ...${p.keyTail}` : '';
};
const summary = computed(() => {
  const on = view.value?.models.filter((m) => m.enabled && !m.out) || [];
  if (!on.length) return '';
  const free = on.filter((m) => m.quota > 0);
  const total = free.reduce((sum, m) => sum + leftOf(m), 0);
  return [
    free.length ? `Còn khoảng ${num(total)} token ở ${free.length} model` : '',
    free.length < on.length ? `${on.length - free.length} model không giới hạn` : '',
  ]
    .filter(Boolean)
    .join(', ');
});
const hasBytePlus = computed(() => view.value?.providers.some((p) => p.name === 'BytePlus'));

function chipOf(m: AiModel): { label: string; cls: string } {
  if (!m.enabled) return { label: 'Đang tắt', cls: 'bg-slate-700/70 text-slate-300' };
  if (m.out) return { label: 'Hết token', cls: 'bg-rose-500/15 text-rose-300' };
  if (m.active) return { label: 'Đang dùng', cls: 'bg-emerald-500/15 text-emerald-300' };
  if (m.restUntil) return { label: 'Đang lỗi, tạm nghỉ', cls: 'bg-amber-500/15 text-amber-200' };
  return { label: 'Chờ tới lượt', cls: 'bg-sky-500/15 text-sky-300' };
}

/** Mã model đang có lệnh chạy, để khóa nút của nó */
const busy = ref('');
async function run(id: string, fn: () => Promise<AiModelsView>, done = ''): Promise<void> {
  if (busy.value) return;
  busy.value = id;
  try {
    show(await fn());
    if (done) toast.success(done);
  } catch (err) {
    toast.error((err as Error).message);
    await load();
  } finally {
    busy.value = '';
  }
}
const toggle = (m: AiModel) => run(m.id, () => aiApi.switchModel(m.id, !m.enabled));
const test = (m: AiModel) => run(m.id, () => aiApi.testModel(m.id), `${m.model} trả lời được`);
async function remove(m: AiModel): Promise<void> {
  const lastOfKey = view.value?.models.filter((x) => x.provider === m.provider).length === 1;
  const ok = await confirm.ask({
    title: `Xóa ${m.model}?`,
    message: lastOfKey
      ? `Đây là model cuối dùng khóa ${providerOf(m)?.name || ''} này nên khóa cũng bị xóa theo.`
      : 'AI sẽ không dùng model này nữa. Khóa API vẫn giữ cho các model khác.',
    confirmText: 'Xóa',
    variant: 'danger',
  });
  if (ok) await run(m.id, () => aiApi.deleteModel(m.id), 'Đã xóa model');
}

// ---- Thêm, sửa ----
const editing = ref<{ model?: AiModel } | null>(null);
function saved(next: AiModelsView): void {
  editing.value = null;
  show(next);
}

// ---- Kéo đổi thứ tự ----
const dragging = ref('');
let orderBefore = '';
const rows = ref<HTMLElement | null>(null);
const idsNow = (): string[] => view.value?.models.map((m) => m.id) || [];
function swap(from: number, to: number): void {
  const list = view.value?.models;
  if (!list || to < 0 || to >= list.length) return;
  const [m] = list.splice(from, 1);
  list.splice(to, 0, m);
}
function grab(e: PointerEvent, id: string): void {
  if (busy.value || e.button !== 0) return;
  orderBefore = idsNow().join();
  dragging.value = id;
  // Nghe ở window, vì dòng đang kéo bị đổi chỗ trong trang thì nút của nó không nhận tiếp được
  window.addEventListener('pointermove', drag);
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', drop);
}
function release(): void {
  window.removeEventListener('pointermove', drag);
  window.removeEventListener('pointerup', drop);
  window.removeEventListener('pointercancel', drop);
}
function drag(e: PointerEvent): void {
  if (!dragging.value || !rows.value) return;
  const at = idsNow().indexOf(dragging.value);
  const middle = (i: number): number => {
    const box = rows.value?.children[i]?.getBoundingClientRect();
    return box ? box.top + box.height / 2 : NaN;
  };
  if (e.clientY < middle(at - 1)) swap(at, at - 1);
  else if (e.clientY > middle(at + 1)) swap(at, at + 1);
}
function drop(): void {
  release();
  if (!dragging.value) return;
  const id = dragging.value;
  dragging.value = '';
  if (idsNow().join() !== orderBefore) void run(id, () => aiApi.orderModels(idsNow()));
}
function nudge(id: string, by: number): void {
  if (busy.value) return;
  const at = idsNow().indexOf(id);
  const before = idsNow().join();
  swap(at, at + by);
  if (idsNow().join() !== before) void run(id, () => aiApi.orderModels(idsNow()));
}

// ---- Đổi khóa ----
const keyOf = ref('');
const newKey = ref('');
async function saveKey(): Promise<void> {
  const id = keyOf.value;
  if (!newKey.value.trim() || busy.value) return;
  busy.value = id;
  try {
    show(await aiApi.changeKey(id, newKey.value.trim()));
    keyOf.value = '';
    newKey.value = '';
    toast.success('Đã đổi khóa');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70';
const btn =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-default disabled:opacity-50';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-4xl space-y-5">
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-lg font-bold text-white">Cài đặt AI</h1>
          <p class="mt-1 text-slate-400">
            Hết token ở model trên thì tự chuyển xuống model dưới. Dùng chung cho Telegram, Facebook, Zalo
            và Spin AI.
          </p>
        </div>
        <button
          v-if="view"
          type="button"
          class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 font-semibold text-white transition hover:bg-blue-500"
          @click="editing = {}"
        >
          <Plus class="h-4 w-4" /> Thêm model
        </button>
      </header>

      <template v-if="view">
        <p
          v-if="view.stopped"
          role="alert"
          class="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-rose-200"
        >
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" /> {{ view.stopped }}
        </p>

        <section :class="card">
          <div v-if="!view.models.length" class="px-5 py-12 text-center">
            <p class="font-semibold text-white">Chưa có model nào</p>
            <p class="mt-1 text-slate-400">
              Bấm Thêm model rồi dán lệnh curl của nhà cung cấp, app tự lấy địa chỉ, khóa và tên model.
            </p>
          </div>
          <template v-else>
            <p v-if="summary" class="border-b border-slate-800 px-4 py-3 font-semibold text-white tabular-nums">
              {{ summary }}
            </p>
            <ol ref="rows" class="divide-y divide-slate-800">
              <li
                v-for="(m, i) in view.models"
                :key="m.id"
                class="flex gap-2 py-3.5 pr-4 pl-1.5"
                :class="dragging === m.id ? 'bg-slate-800' : ''"
              >
                <button
                  type="button"
                  class="flex w-9 shrink-0 cursor-grab touch-none flex-col items-center gap-1 self-start rounded-lg py-1 text-slate-400 hover:text-white active:cursor-grabbing"
                  :aria-label="`${m.model} đang ở vị trí ${i + 1}. Kéo hoặc bấm mũi tên lên xuống để đổi thứ tự`"
                  title="Kéo để đổi thứ tự"
                  @pointerdown="grab($event, m.id)"
                  @keydown.up.prevent="nudge(m.id, -1)"
                  @keydown.down.prevent="nudge(m.id, 1)"
                >
                  <span class="text-sm font-bold tabular-nums">{{ i + 1 }}</span>
                  <GripVertical class="h-4 w-4" />
                </button>
                <div class="min-w-0 flex-1 space-y-2">
                  <div class="flex items-start gap-3">
                    <div class="min-w-0 flex-1">
                      <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <b class="break-all text-white">{{ m.model }}</b>
                        <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold" :class="chipOf(m).cls">{{
                          chipOf(m).label
                        }}</span>
                      </p>
                      <p class="mt-0.5 truncate text-xs text-slate-400">{{ providerText(m) }}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      :aria-checked="m.enabled"
                      :aria-label="`Dùng ${m.model}`"
                      :disabled="busy !== ''"
                      class="relative mt-0.5 h-6 w-11 shrink-0 cursor-pointer rounded-full transition disabled:opacity-60"
                      :class="m.enabled ? 'bg-blue-600' : 'bg-slate-700'"
                      @click="toggle(m)"
                    >
                      <span
                        class="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform"
                        :class="m.enabled ? 'translate-x-5' : ''"
                      />
                    </button>
                  </div>
                  <template v-if="m.quota">
                    <div class="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        class="h-full transition-[width] duration-500"
                        :class="m.out ? 'bg-rose-500' : 'bg-sky-500'"
                        :style="{ width: `${Math.min(100, (m.used / m.quota) * 100)}%` }"
                      />
                    </div>
                    <p class="text-xs text-slate-300 tabular-nums">
                      Đã dùng {{ num(m.used) }} / {{ num(m.quota) }} token
                    </p>
                  </template>
                  <p v-else class="text-xs text-slate-300 tabular-nums">
                    Đã dùng {{ num(m.used) }} token, không giới hạn
                  </p>
                  <p v-if="m.lastError" class="text-xs break-words text-amber-200">
                    {{ formatDateTimeVN(m.lastAt) }}: {{ m.lastError }}
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <button type="button" :disabled="busy !== ''" :class="btn" @click="test(m)">
                      <Loader2 v-if="busy === m.id" class="h-3.5 w-3.5 animate-spin" />
                      <FlaskConical v-else class="h-3.5 w-3.5" /> Thử
                    </button>
                    <button type="button" :disabled="busy !== ''" :class="btn" @click="editing = { model: m }">
                      <PenLine class="h-3.5 w-3.5" /> Sửa
                    </button>
                    <button type="button" :disabled="busy !== ''" :class="btn" @click="remove(m)">
                      <Trash2 class="h-3.5 w-3.5" /> Xóa
                    </button>
                  </div>
                </div>
              </li>
            </ol>
          </template>
        </section>

        <p v-if="hasBytePlus" class="text-xs text-slate-400">
          Với BytePlus, giữ chế độ Free Tokens Only đang bật thì hết token free là model tự dừng, không bị tính
          tiền. App chỉ đếm được phần nó gọi, nên model đã dùng ở chỗ khác thì bấm Sửa và ghi số đã dùng.
        </p>

        <section v-if="view.providers.length" :class="[card, 'p-4']">
          <h2 class="flex items-center gap-2 font-bold text-white">
            <KeyRound class="h-4 w-4 text-sky-400" /> Khóa API
          </h2>
          <p class="mt-1 text-xs text-slate-400">
            Khóa được mã hóa và chỉ lưu trên điện thoại chạy worker. AI chạy model của bên nào thì tin nhắn của
            khách được gửi sang bên đó.
          </p>
          <ul class="mt-2 divide-y divide-slate-800">
            <li v-for="p in view.providers" :key="p.id" class="py-3">
              <div class="flex items-center gap-3">
                <div class="min-w-0 flex-1">
                  <p class="font-semibold text-slate-100">{{ p.name }} ...{{ p.keyTail }}</p>
                  <p class="truncate text-xs text-slate-400">{{ p.baseUrl }}</p>
                </div>
                <button
                  type="button"
                  :aria-expanded="keyOf === p.id"
                  :class="btn"
                  @click="((keyOf = keyOf === p.id ? '' : p.id), (newKey = ''))"
                >
                  {{ keyOf === p.id ? 'Thôi' : 'Đổi khóa' }}
                </button>
              </div>
              <form v-if="keyOf === p.id" class="mt-2 flex gap-2" @submit.prevent="saveKey">
                <input
                  v-model="newKey"
                  type="password"
                  autocomplete="new-password"
                  placeholder="Dán khóa mới"
                  :aria-label="`Khóa mới của ${p.name}`"
                  class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
                />
                <button type="submit" :disabled="!newKey.trim() || busy !== ''" :class="btn">
                  <Loader2 v-if="busy === p.id" class="h-3.5 w-3.5 animate-spin" /> Lưu
                </button>
              </form>
            </li>
          </ul>
        </section>

        <RouterLink :to="replyPath" class="inline-block text-xs font-semibold text-sky-300 hover:text-sky-200">
          Bật AI cho nick và ghi thông tin shop ở trang Phản hồi AI
        </RouterLink>
      </template>

      <div v-else-if="outdated || loadError" :class="[card, 'p-5']">
        <p class="font-semibold text-white">
          {{ outdated ? 'Worker trên điện thoại chưa có danh sách model' : 'Chưa kết nối được worker' }}
        </p>
        <p class="mt-1 text-slate-400">
          {{
            outdated
              ? 'Cài bản worker mới rồi bấm Thử lại. Trong lúc chờ, khóa và model vẫn sửa được ở trang Phản hồi AI.'
              : loadError
          }}
        </p>
        <button type="button" :class="[btn, 'mt-3']" @click="load">Thử lại</button>
      </div>
      <p v-else class="flex items-center justify-center gap-2 py-16 text-slate-400">
        <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang hỏi worker...
      </p>
    </div>

    <AiModelDialog
      v-if="editing && view"
      :model="editing.model"
      :providers="view.providers"
      @close="editing = null"
      @saved="saved"
    />
  </div>
</template>

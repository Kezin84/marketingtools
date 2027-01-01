<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ListTree,
  Loader2,
  MousePointerClick,
  Plus,
  RotateCw,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-vue-next';
import { useLayoutStore } from '@/stores/layout';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcFlowStore, type ListCol, type PickAsk } from '@/stores/pcFlow';
import { useToastStore } from '@/stores/toast';
import { pcFlowApi, type PickBox, type PickResult, type PickView } from '@/utils/pcFlowApi';
import { createStep } from '@/utils/pcSteps';
import { kindOf } from '@/utils/pcStepKinds';
import type { PcTarget, PcWorkflowStepType } from '@/utils/pcWorkflowApi';

/** Trang web đang mở trên máy tính, chạm vào đâu thì app nhớ chỗ đó. */
const props = defineProps<{
  ask: PickAsk;
  profileId: string;
  /** Trang bước này đang làm trên đó, tính từ các bước phía trước */
  startUrl: () => Promise<string>;
  /** Đang chạy từng bước thì mượn luôn trang đó */
  runId: string;
  /** Chỗ đã chỉ lần trước */
  old?: PcTarget;
}>();
const emit = defineEmits<{ page: [url: string] }>();
const flow = usePcFlowStore();
const browser = usePcBrowserStore();
const layout = useLayoutStore();
const toast = useToastStore();

const profile = ref(props.profileId || browser.profiles[0]?.id || '');
const view = ref<PickView | null>(null);
const address = ref('');
const loading = ref(false);
const working = ref(false);
const failed = ref('');
const real = ref(false);
const zoom = ref(false);
const spot = ref<PickResult | null>(null);
const oldBox = ref<PickBox | null>(null);

function show(v: PickView): void {
  view.value = v;
  address.value = v.url === 'about:blank' ? '' : v.url;
}
async function open(typed = ''): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  failed.value = '';
  spot.value = null;
  try {
    const url = typed || (props.runId ? '' : await props.startUrl());
    show(
      await flow.openPick({ profileId: profile.value, url, runId: props.runId, fresh: !!typed })
    );
    if (props.old && !typed) {
      const res = await pcFlowApi.pickFind(browser.conn, view.value!.id, props.old, []);
      oldBox.value = res.box;
      show(res.view);
    }
  } catch (err) {
    failed.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(() => open());
// Lượt chạy từng bước đã kết thúc thì trang mượn của nó cũng đóng theo
watch(
  () => props.runId,
  (now, old) => old && !now && leave()
);

/** Làm một việc trên trang thật: cuộn, bấm, gõ, sang trang khác */
async function act(body: { do: string } & Record<string, unknown>): Promise<void> {
  if (!view.value || working.value) return;
  working.value = true;
  spot.value = null;
  oldBox.value = null;
  try {
    show((await pcFlowApi.pickDo(browser.conn, view.value.id, body)).view);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    working.value = false;
  }
}
function go(): void {
  const url = address.value.trim();
  if (!url) return;
  if (view.value) void act({ do: 'goto', url });
  else void open(url);
}
let wheel = 0;
let wheelTimer = 0;
function onWheel(e: WheelEvent): void {
  if (!view.value || zoom.value) return;
  e.preventDefault();
  wheel += e.deltaY;
  window.clearTimeout(wheelTimer);
  const { x, y } = at(e);
  const send = (): void => {
    if (working.value) {
      wheelTimer = window.setTimeout(send, 120);
      return;
    }
    const dy = wheel;
    wheel = 0;
    void act({ do: 'scroll', x, y, dy });
  };
  wheelTimer = window.setTimeout(send, 90);
}
const scrollBy = (sign: number): Promise<void> =>
  act({
    do: 'scroll',
    x: view.value!.w / 2,
    y: view.value!.h / 2,
    dy: sign * view.value!.h * 0.75,
  });

const picture = ref<HTMLElement | null>(null);
function at(e: MouseEvent): { x: number; y: number } {
  const b = picture.value!.getBoundingClientRect();
  return {
    x: Math.round(((e.clientX - b.left) / b.width) * view.value!.w),
    y: Math.round(((e.clientY - b.top) / b.height) * view.value!.h),
  };
}
async function tap(e: MouseEvent): Promise<void> {
  if (!view.value || working.value) return;
  const { x, y } = at(e);
  if (real.value) return act({ do: 'click', x, y });
  working.value = true;
  oldBox.value = null;
  try {
    const res = (await pcFlowApi.pickAt(browser.conn, view.value.id, x, y)).spot;
    spot.value = res;
    if (res) chosen(res);
    else toast.info('Chỗ này không có gì để chọn, chạm vào chữ hoặc nút');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    working.value = false;
  }
}
const place = (b: PickBox): Record<string, string> => ({
  left: `${(b.x / view.value!.w) * 100}%`,
  top: `${(b.y / view.value!.h) * 100}%`,
  width: `${(b.w / view.value!.w) * 100}%`,
  height: `${(b.h / view.value!.h) * 100}%`,
});
const typing = ref('');
async function typeIn(): Promise<void> {
  if (!typing.value) return;
  await act({ do: 'type', text: typing.value });
  typing.value = '';
}

// ---- Chọn xong thì làm gì ----
/** Lấy đúng chỗ chạm, hay cái nút, cái ô bao quanh */
const wide = ref(false);
const cols = ref<ListCol[]>(props.ask.mode === 'list' ? [...props.ask.cols] : []);
/** Trong lúc ghép bước, bấm "Lấy cả danh sách" thì chuyển qua chọn cột */
const listing = ref(props.ask.mode === 'list');
const now = computed(() => (spot.value ? (wide.value ? spot.value.act : spot.value.exact) : null));
const both = computed(
  () => Boolean(spot.value) && spot.value!.exact.target.css[0] !== spot.value!.act.target.css[0]
);

type Job =
  | 'read_value'
  | 'click'
  | 'screenshot'
  | 'copy'
  | 'wait_for'
  | 'type_text'
  | 'check_box'
  | 'select_option'
  | 'upload_file';
const JOBS: Array<{ id: Job; sub: string }> = [
  { id: 'read_value', sub: 'Nhớ để dùng sau' },
  { id: 'click', sub: 'Bấm một cái' },
  { id: 'screenshot', sub: 'Lưu thành ảnh' },
  { id: 'copy', sub: 'Chữ, link, ảnh' },
  { id: 'wait_for', sub: 'Thấy rồi làm tiếp' },
  { id: 'type_text', sub: 'Cho ô nhập chữ' },
];
const BY_KIND: Partial<Record<PickResult['act']['kind'], Job>> = {
  button: 'click',
  field: 'type_text',
  password: 'type_text',
  check: 'check_box',
  select: 'select_option',
  file: 'upload_file',
};
const job = ref<Job>('read_value');
const jobs = computed(() => {
  const own = spot.value ? BY_KIND[spot.value.act.kind] : undefined;
  return own && !JOBS.some((j) => j.id === own)
    ? [{ id: own, sub: kindOf(own).hint }, ...JOBS]
    : JOBS;
});
const form = ref({ name: '', number: false, mouse: 'click', text: '', what: 'text' });
const colName = ref('');
const colTake = ref('text');

function chosen(res: PickResult): void {
  const { ask } = props;
  /** Chạm trúng tấm ảnh, kể cả ảnh nằm trong link */
  const pic = !res.exact.text && Boolean(res.exact.image);
  if (ask.mode === 'spot') wide.value = !ask.exact;
  else pickJob(BY_KIND[res.act.kind] || 'read_value');
  form.value = {
    name: '',
    number: Boolean(res.exact.number) && res.exact.text.length < 30,
    mouse: 'click',
    text: '',
    what: pic ? 'image' : 'text',
  };
  colTake.value = form.value.number ? 'number' : pic ? 'image' : 'text';
  const names = [pic ? 'Ảnh' : form.value.number ? 'Giá' : 'Tên', 'Link', 'Ghi chú'];
  colName.value =
    names.find((n) => !cols.value.some((c) => c.name === n)) || `Cột ${cols.value.length + 1}`;
}
function pickJob(id: Job): void {
  job.value = id;
  wide.value = !['read_value', 'copy', 'screenshot', 'wait_for'].includes(id);
}

const added = ref(0);
function addStep(also = false): void {
  const { ask } = props;
  if (ask.mode !== 'new' || !now.value) return;
  const step = createStep(job.value as PcWorkflowStepType);
  const f = form.value;
  step.params.target = now.value.target;
  if (job.value === 'read_value') step.params.take = f.number ? 'number' : 'text';
  if (job.value === 'click') step.params.mouse = f.mouse;
  if (job.value === 'copy') step.params.what = f.what;
  if (job.value === 'screenshot') step.params.area = 'spot';
  if (job.value === 'type_text') step.params.text = f.text;
  if (job.value === 'select_option') step.params.value = f.text;
  if ('name' in step.params) step.params.name = f.name.trim();
  emit('page', view.value!.url);
  ask.add(step);
  added.value += 1;
  toast.success(`Đã thêm bước ${kindOf(step.type).name}`);
  const { box } = now.value;
  spot.value = null;
  if (also) void act({ do: 'click', x: box.x + box.w / 2, y: box.y + box.h / 2 });
}
function addCol(): void {
  const s = spot.value?.similar;
  const name = colName.value.trim();
  if (!s || !name) return;
  if (cols.value.some((c) => c.name === name)) {
    toast.error('Đã có cột tên này, đặt tên khác');
    return;
  }
  cols.value.push({ name, take: colTake.value, target: s.target });
  spot.value = null;
}
function useSpot(): void {
  if (props.ask.mode === 'spot' && now.value) props.ask.done(now.value.target);
}
function finish(): void {
  const { ask } = props;
  if (ask.mode === 'spot') return ask.done(null);
  if (ask.mode === 'list') return ask.done(cols.value);
  if (listing.value && cols.value.length) {
    const step = createStep('read_list');
    step.params.cols = cols.value;
    emit('page', view.value!.url);
    ask.add(step);
    toast.success('Đã thêm bước Đọc cả danh sách');
  }
  ask.done();
}
function leave(): void {
  const { ask } = props;
  if (ask.mode === 'new') ask.done();
  else ask.done(null);
}
const hint = computed(() =>
  real.value
    ? 'Đang bấm thật vào trang, tắt đi để chọn chỗ'
    : listing.value
      ? 'Chạm vào tên, giá hoặc ảnh của một món'
      : 'Chạm vào đâu, app nhớ chỗ đó. Chưa bấm thật vào trang'
);
</script>

<template>
  <Teleport to="body" :disabled="layout.isDesktop">
    <section
      class="fixed inset-0 z-[60] flex flex-col bg-[#0e1621] text-sm text-slate-200 lg:absolute lg:z-30"
      :aria-label="ask.title"
    >
      <header
        class="flex shrink-0 items-center gap-2 border-b border-black/30 bg-[#17212b] px-2 py-2.5 pt-[max(10px,env(safe-area-inset-top))] lg:pr-4"
      >
        <button type="button" class="icon-btn" aria-label="Quay lại" @click="leave">
          <ArrowLeft class="h-5 w-5" />
        </button>
        <div class="min-w-0 flex-1">
          <h2 class="truncate font-bold text-white">
            {{ listing ? 'Chỉ vào một món' : ask.title }}
          </h2>
          <p
            class="text-[13px] text-[#a9b8c7] max-lg:truncate"
            :class="real ? '!text-[#ffc857]' : ''"
          >
            {{ hint }}
          </p>
        </div>
        <button
          type="button"
          class="pbtn"
          :class="real ? '!bg-[#8a5d10] !text-white' : ''"
          :aria-pressed="real"
          :disabled="!view"
          title="Để đóng bảng che, mở menu, đăng nhập"
          @click="real = !real"
        >
          <MousePointerClick class="h-4 w-4" />
          <span class="max-sm:sr-only">Cho bấm thật</span>
        </button>
        <button v-if="ask.mode !== 'spot'" type="button" class="pbtn is-main" @click="finish">
          {{ listing && cols.length ? `Xong ${cols.length} cột` : 'Xong' }}
        </button>
      </header>

      <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div class="flex min-h-0 min-w-0 flex-1 flex-col lg:p-4">
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#dfe3e8] lg:rounded-2xl">
            <div class="flex shrink-0 items-center gap-0.5 bg-white px-1.5 py-1.5 text-[#26323e]">
              <button
                type="button"
                class="bar-btn"
                aria-label="Trang trước"
                :disabled="!view || working"
                @click="act({ do: 'back' })"
              >
                <Undo2 class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="bar-btn"
                aria-label="Tải lại trang"
                :disabled="!view || working"
                @click="act({ do: 'reload' })"
              >
                <RotateCw class="h-4 w-4" :class="working || loading ? 'animate-spin' : ''" />
              </button>
              <input
                v-model="address"
                type="text"
                inputmode="url"
                spellcheck="false"
                autocapitalize="off"
                aria-label="Địa chỉ trang"
                placeholder="Gõ địa chỉ trang rồi nhấn Enter"
                class="min-w-0 flex-1 rounded-full bg-[#e9ecf0] px-3.5 py-1.5 text-[13.5px] outline-none placeholder:text-[#5d6a77] focus:ring-2 focus:ring-[#2f6fb8] max-lg:text-base"
                @keydown.enter.prevent="go"
              />
              <button
                type="button"
                class="bar-btn"
                aria-label="Cuộn lên"
                :disabled="!view || working"
                @click="scrollBy(-1)"
              >
                <ArrowUp class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="bar-btn"
                aria-label="Cuộn xuống"
                :disabled="!view || working"
                @click="scrollBy(1)"
              >
                <ArrowDown class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="bar-btn lg:!hidden"
                :class="zoom ? '!bg-[#2f6fb8] !text-white' : ''"
                aria-label="Phóng to"
                :aria-pressed="zoom"
                @click="zoom = !zoom"
              >
                <ZoomIn class="h-4 w-4" />
              </button>
            </div>
            <form
              v-if="real && view"
              class="flex shrink-0 gap-2 bg-[#fff0c9] px-2.5 py-2"
              @submit.prevent="typeIn"
            >
              <input
                v-model="typing"
                type="text"
                aria-label="Gõ vào ô đang chọn trên trang"
                placeholder="Bấm vào ô trên trang rồi gõ ở đây"
                class="min-w-0 flex-1 rounded-lg bg-white px-3 py-1.5 text-[#26323e] outline-none max-lg:text-base"
              />
              <button type="submit" class="rounded-lg bg-[#2b3d50] px-3 font-semibold text-white">
                Gõ
              </button>
              <button
                type="button"
                class="rounded-lg bg-[#2b3d50] px-3 font-semibold text-white"
                @click="act({ do: 'enter' })"
              >
                Enter
              </button>
            </form>
            <div class="min-h-0 flex-1 overflow-auto" @wheel="onWheel">
              <div
                v-if="view"
                ref="picture"
                class="relative select-none"
                :class="[
                  real ? 'cursor-pointer' : 'cursor-crosshair',
                  zoom ? 'w-[260%]' : 'w-full',
                ]"
                @click="tap"
              >
                <img
                  :src="view.image"
                  :alt="`Trang ${view.title || view.url}`"
                  class="block w-full"
                  :class="working ? 'opacity-80' : ''"
                  draggable="false"
                />
                <template v-if="spot && listing && spot.similar">
                  <span
                    v-for="(b, i) in spot.similar.boxes"
                    :key="i"
                    class="mark is-same"
                    :style="place(b)"
                  />
                </template>
                <span v-if="oldBox" class="mark is-old" :style="place(oldBox)" />
                <span v-if="now" class="mark" :style="place(now.box)" />
              </div>
              <div
                v-else
                class="flex h-full min-h-60 flex-col items-center justify-center gap-3 p-6 text-center text-[#3d4a57]"
              >
                <template v-if="loading">
                  <Loader2 class="h-7 w-7 animate-spin" />
                  Đang mở trang trên máy tính, chờ vài giây
                </template>
                <template v-else>
                  <p class="font-semibold">{{ failed || 'Chưa mở trang nào' }}</p>
                  <button
                    type="button"
                    class="rounded-xl bg-[#1e5fa8] px-4 py-2.5 font-semibold text-white"
                    @click="open()"
                  >
                    Mở lại
                  </button>
                </template>
              </div>
            </div>
          </div>
        </div>

        <aside
          class="flex max-h-[46dvh] shrink-0 flex-col overflow-y-auto border-black/30 bg-[#17212b] pb-[env(safe-area-inset-bottom)] max-lg:border-t lg:max-h-none lg:w-[340px] lg:border-l"
          aria-label="Chỗ đang chọn"
        >
          <!-- Chưa chạm vào đâu -->
          <div v-if="!spot" class="space-y-4 p-4">
            <p v-if="!listing || !cols.length" class="text-[#c4d1dd]">
              {{
                added
                  ? `Đã thêm ${added} bước. Chạm chỗ tiếp theo, hoặc bấm Xong.`
                  : listing
                    ? 'Chạm vào tên của một món, app tự tìm các món giống nó.'
                    : oldBox
                      ? 'Khung xanh là chỗ đang chọn. Chạm chỗ khác để đổi.'
                      : 'Chạm vào chữ, nút hoặc ảnh trên trang.'
              }}
            </p>
            <p v-if="old && view && !loading && !oldBox && !added" class="text-[#ffc857]">
              Không thấy chỗ đã chỉ lần trước trên trang này.
            </p>
            <label v-if="!runId && browser.profiles.length > 1" class="block">
              <span class="mb-1.5 block text-[13px] text-[#a9b8c7]">Mở bằng hồ sơ</span>
              <select v-model="profile" class="field" :disabled="loading" @change="open()">
                <option v-for="p in browser.profiles" :key="p.id" :value="p.id">
                  {{ p.name }}
                </option>
              </select>
            </label>
          </div>

          <div v-else class="space-y-4 p-4">
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <p class="text-[13px] text-[#a9b8c7]">Đang chọn</p>
                <p class="line-clamp-3 font-bold break-words text-white">
                  {{ now!.text || now!.target.label }}
                </p>
              </div>
              <button type="button" class="icon-btn" aria-label="Bỏ chọn" @click="spot = null">
                <X class="h-4.5 w-4.5" />
              </button>
            </div>

            <!-- Đang gom danh sách -->
            <template v-if="listing">
              <p v-if="!spot.similar" class="text-[#ffc857]">
                Trang không có món nào khác giống chỗ này. Thử chạm vào đúng chữ hoặc giá.
              </p>
              <template v-else>
                <p class="text-[#7ee0a0]">Thấy {{ spot.similar.count }} món giống nhau</p>
                <ul
                  v-if="spot.similar.samples.some(Boolean)"
                  class="space-y-1 text-[13px] text-[#c4d1dd]"
                >
                  <li v-for="(t, i) in spot.similar.samples.slice(0, 4)" :key="i" class="truncate">
                    {{ t }}
                  </li>
                </ul>
                <div class="flex gap-2">
                  <input
                    v-model="colName"
                    type="text"
                    class="field"
                    maxlength="60"
                    aria-label="Tên cột"
                  />
                  <select v-model="colTake" class="field !w-auto" aria-label="Lấy gì">
                    <option value="text">Chữ</option>
                    <option value="number">Số</option>
                    <option value="link">Link</option>
                    <option value="image">Link ảnh</option>
                  </select>
                </div>
                <button type="button" class="pbtn is-main w-full !min-h-11" @click="addCol">
                  <Plus class="h-4 w-4" />
                  Thêm cột này
                </button>
              </template>
            </template>

            <template v-else>
              <!-- Ghép bước mới ngay tại chỗ vừa chạm -->
              <div v-if="ask.mode === 'new'">
                <p class="mb-2 font-bold text-white">Làm gì ở chỗ này?</p>
                <div class="grid grid-cols-2 gap-2">
                  <button
                    v-for="j in jobs"
                    :key="j.id"
                    type="button"
                    class="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left"
                    :class="job === j.id ? 'bg-(--chat-own)' : 'bg-[#0e1621] hover:bg-[#121d2a]'"
                    :aria-pressed="job === j.id"
                    @click="pickJob(j.id)"
                  >
                    <component
                      :is="kindOf(j.id).icon"
                      class="h-4.5 w-4.5 shrink-0 text-(--chat-tick)"
                    />
                    <span class="min-w-0">
                      <span class="block text-[13.5px] font-semibold text-white">{{
                        kindOf(j.id).name
                      }}</span>
                      <span class="block text-[12.5px] text-[#a9b8c7]">{{ j.sub }}</span>
                    </span>
                  </button>
                </div>
              </div>

              <div v-if="both" class="flex gap-1.5">
                <button
                  type="button"
                  class="chip"
                  :class="wide ? '' : 'is-on'"
                  @click="wide = false"
                >
                  Đúng chỗ chạm
                </button>
                <button
                  type="button"
                  class="chip"
                  :class="wide ? 'is-on' : ''"
                  @click="wide = true"
                >
                  Cả nút, cả ô
                </button>
              </div>

              <template v-if="ask.mode === 'new'">
                <template v-if="job === 'read_value' && now!.number">
                  <div class="flex items-baseline justify-between gap-3">
                    <span class="truncate text-[#a9b8c7]">{{ now!.text }}</span>
                    <b class="text-lg text-[#7ee0a0]">{{
                      form.number ? now!.number : now!.text
                    }}</b>
                  </div>
                  <div class="flex gap-1.5">
                    <button
                      type="button"
                      class="chip"
                      :class="form.number ? 'is-on' : ''"
                      @click="form.number = true"
                    >
                      Chỉ lấy số
                    </button>
                    <button
                      type="button"
                      class="chip"
                      :class="form.number ? '' : 'is-on'"
                      @click="form.number = false"
                    >
                      Giữ nguyên chữ
                    </button>
                  </div>
                </template>
                <div v-if="job === 'click'" class="flex flex-wrap gap-1.5">
                  <button
                    v-for="[id, text] in [
                      ['click', 'Bấm'],
                      ['double', 'Bấm đúp'],
                      ['right', 'Chuột phải'],
                      ['hover', 'Rê vào'],
                    ]"
                    :key="id"
                    type="button"
                    class="chip"
                    :class="form.mouse === id ? 'is-on' : ''"
                    @click="form.mouse = id!"
                  >
                    {{ text }}
                  </button>
                </div>
                <div v-if="job === 'copy'" class="flex flex-wrap gap-1.5">
                  <button
                    v-for="[id, text] in [
                      ['text', 'Chữ'],
                      ['link', 'Link'],
                      ['image', 'Ảnh'],
                    ]"
                    :key="id"
                    type="button"
                    class="chip"
                    :class="form.what === id ? 'is-on' : ''"
                    @click="form.what = id!"
                  >
                    {{ text }}
                  </button>
                </div>
                <p v-if="job === 'type_text' && now!.kind === 'password'" class="text-[#ffc857]">
                  Đây là ô mật khẩu. Thêm bước xong hãy chọn mật khẩu đã cất, đừng ghi vào đây.
                </p>
                <label v-else-if="job === 'type_text' || job === 'select_option'" class="block">
                  <span class="mb-1.5 block font-semibold text-white">{{
                    job === 'type_text' ? 'Nội dung gõ' : 'Chọn mục có chữ'
                  }}</span>
                  <input v-model="form.text" type="text" class="field" />
                </label>
                <label v-if="['read_value', 'copy', 'screenshot'].includes(job)" class="block">
                  <span class="mb-1.5 block font-semibold text-white">Nhớ với tên</span>
                  <input
                    v-model="form.name"
                    type="text"
                    class="field"
                    maxlength="60"
                    :placeholder="
                      form.number && job === 'read_value' ? 'Ví dụ: Giá mới' : 'Ví dụ: Tên hàng'
                    "
                  />
                </label>
                <button type="button" class="pbtn is-main w-full !min-h-11" @click="addStep()">
                  <Plus class="h-4 w-4" />
                  Thêm bước này
                </button>
                <button
                  v-if="job === 'click' && form.mouse === 'click'"
                  type="button"
                  class="pbtn w-full"
                  @click="addStep(true)"
                >
                  <MousePointerClick class="h-4 w-4" />
                  Thêm và bấm luôn để đi tiếp
                </button>
                <div
                  v-if="spot.similar && spot.similar.count > 2"
                  class="rounded-xl bg-[#0e1621] p-3"
                >
                  <p class="font-semibold text-white">Có {{ spot.similar.count }} chỗ giống nhau</p>
                  <p class="mb-2.5 text-[13px] text-[#a9b8c7]">Lấy hết thay vì chỉ một chỗ</p>
                  <button type="button" class="pbtn" @click="listing = true">
                    <ListTree class="h-4 w-4" />
                    Lấy cả danh sách
                  </button>
                </div>
              </template>
              <button v-else type="button" class="pbtn is-main w-full !min-h-11" @click="useSpot">
                <Check class="h-4 w-4" />
                Dùng chỗ này
              </button>
            </template>
          </div>

          <!-- Các cột đã chọn -->
          <div v-if="listing && cols.length" class="border-t border-white/8 p-4">
            <p class="mb-2 font-bold text-white">Đã chọn {{ cols.length }} cột</p>
            <ul class="space-y-1.5">
              <li
                v-for="(c, i) in cols"
                :key="c.name"
                class="flex items-center gap-2 rounded-xl bg-[#0e1621] py-1 pr-1 pl-3"
              >
                <span class="min-w-0 flex-1 truncate">{{ c.name }}</span>
                <button
                  type="button"
                  class="icon-btn"
                  :aria-label="`Bỏ cột ${c.name}`"
                  @click="cols.splice(i, 1)"
                >
                  <X class="h-4 w-4" />
                </button>
              </li>
            </ul>
            <p class="mt-2 text-[13px] text-[#a9b8c7]">
              Chạm tiếp thứ khác trong cùng món đó, hoặc bấm Xong.
            </p>
          </div>
        </aside>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.bar-btn {
  display: inline-flex;
  flex: none;
  width: 34px;
  height: 34px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: #3d4a57;
  cursor: pointer;
}
.bar-btn:hover {
  background: #e9ecf0;
}
.bar-btn:disabled {
  opacity: 0.4;
}
.mark {
  position: absolute;
  border: 3px solid #f04f3e;
  border-radius: 6px;
  box-shadow: 0 0 0 3px rgb(255 255 255 / 0.75);
  pointer-events: none;
}
.mark.is-same {
  border: 2px dashed #1f7a45;
  background: rgb(31 122 69 / 0.1);
}
.mark.is-old {
  border-color: #2f6fb8;
}
</style>

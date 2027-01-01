<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue';
import {
  ArrowLeft,
  ChevronDown,
  CircleAlert,
  ClipboardPaste,
  Ellipsis,
  Eye,
  Hand,
  ImageUp,
  Keyboard,
  Layers,
  Loader2,
  Lock,
  MonitorOff,
  Play,
  Plus,
  RotateCw,
  Scan,
  Smartphone,
  Square,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-vue-next';
import RemoteKeys from '@/components/browser/remote/RemoteKeys.vue';
import RemoteSheet from '@/components/browser/remote/RemoteSheet.vue';
import RemoteStage from '@/components/browser/remote/RemoteStage.vue';
import RemoteSwitch from '@/components/browser/remote/RemoteSwitch.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { pcFlowApi } from '@/utils/pcFlowApi';
import { useRemote } from '@/utils/pcRemote';
import type { RemoteField, RemoteOption } from '@/utils/pcRemoteApi';

/** Điều khiển một hồ sơ trên máy tính ngay từ điện thoại. */
const props = defineProps<{ id: string }>();
const emit = defineEmits<{ close: []; pick: [id: string] }>();
const store = usePcBrowserStore();
const toast = useToastStore();

const profile = computed(() => store.profiles.find((p) => p.id === props.id) || null);
const live = computed(() => profile.value?.live || null);
const stage = ref<InstanceType<typeof RemoteStage> | null>(null);
const keys = ref<InstanceType<typeof RemoteKeys> | null>(null);
const { info, size, lost, seen, open, act, hold, scroll } = useRemote(toRef(props, 'id'), {
  image: (pic) => stage.value?.draw(pic) || Promise.resolve(),
  info: (now) => keys.value?.follow(now.focus || ''),
});
const canAct = computed(() => info.value.state === 'on' && Boolean(info.value.canAct));
const byScript = computed(() => info.value.state === 'on' && info.value.mode === 'script');

// ---- Khung màn hình: bàn phím che bớt thì thu lại, bấm Xoay ngang thì quay cả khung ----
const turned = ref(false);
const screen = ref({ w: innerWidth, h: innerHeight, top: 0 });
function measure(): void {
  const v = window.visualViewport;
  screen.value = {
    w: innerWidth,
    h: v ? Math.round(v.height) : innerHeight,
    top: v ? Math.round(v.offsetTop) : 0,
  };
}
const upright = computed(() => screen.value.h > screen.value.w * 0.9 || typing.value);
const spin = computed(() => turned.value && upright.value && !typing.value);
/** Cầm ngang mà bàn phím đang mở thì chỉ còn một dải hẹp, chỉ giữ hình và ô gõ */
const tight = computed(() => typing.value && screen.value.h < 330);
const wide = computed(() => spin.value || (!upright.value && screen.value.h < 560));
const frameStyle = computed(() => {
  const { w, h, top } = screen.value;
  return spin.value
    ? { width: `${h}px`, height: `${w}px`, transform: `translate(${w}px, ${top}px) rotate(90deg)` }
    : { width: `${w}px`, height: `${h}px`, transform: `translateY(${top}px)` };
});
const toLocal = (e: { clientX: number; clientY: number }): { x: number; y: number } =>
  spin.value
    ? { x: e.clientY - screen.value.top, y: screen.value.w - e.clientX }
    : { x: e.clientX, y: e.clientY - screen.value.top };

// ---- Gõ chữ ----
const typing = ref(false);
function stopKeys(): void {
  typing.value = false;
  stage.value?.aim(null);
}
function openKeys(): void {
  if (typing.value) return keys.value?.close();
  stage.value?.aim(null);
  keys.value?.start(info.value.focus === 'password' ? 'password' : 'text');
}
async function paste(): Promise<void> {
  const text = await navigator.clipboard?.readText?.().catch(() => '');
  if (text) {
    await keys.value?.flush();
    keys.value?.reset();
    await act({ do: 'type', text });
  } else {
    if (!typing.value) openKeys();
    toast.info('Giữ ngón tay vào ô gõ chữ rồi chọn Dán');
  }
}

// ---- Chạm ----
type Sheet = '' | 'menu' | 'tabs' | 'profiles' | 'options';
const sheet = ref<Sheet>('');
const options = ref<RemoteOption[]>([]);
let optionAt = { x: 0, y: 0 };
const DATES = ['date', 'time', 'month', 'week', 'datetime-local'];
const fieldAt = (x: number, y: number): RemoteField | undefined =>
  // Ô nhỏ nằm trong ô lớn thì lấy ô nhỏ
  (info.value.fields || [])
    .filter((f) => x >= f.x - 3 && x <= f.x + f.w + 3 && y >= f.y - 3 && y <= f.y + f.h + 3)
    .sort((a, b) => a.w * a.h - b.w * b.h)[0];

/** iPhone có máy chỉ nhận lệnh bật bàn phím ở đúng lúc nhấc ngón tay, nên nhắc lại lần nữa */
let fresh = false;
function lift(): void {
  if (fresh) keys.value?.focus();
  fresh = false;
}
async function tap(x: number, y: number): Promise<void> {
  const field = fieldAt(x, y);
  if (field?.kind === 'select') {
    const res = await act({ do: 'options', x, y });
    if (res?.options?.length) {
      options.value = res.options;
      optionAt = { x, y };
      sheet.value = 'options';
      return;
    }
  } else if (field) {
    stage.value?.aim({ x, y });
    // Phải bật bàn phím ngay trong cú chạm, chờ máy tính trả lời thì iPhone không cho
    keys.value?.start(field.kind, { x, y });
    fresh = true;
    if (DATES.includes(field.kind)) return;
  } else if (typing.value) keys.value?.close();
  await act({ do: 'tap', x, y });
}
async function choose(index: number): Promise<void> {
  sheet.value = '';
  await act({ do: 'choose', ...optionAt, index });
}
const denied = (): void => {
  toast.info(
    info.value.hold === 'wait'
      ? 'Chờ máy làm xong bước này'
      : 'Kịch bản đang chạy, bấm Tạm dừng để tự làm'
  );
};

// ---- Địa chỉ, thẻ ----
const editing = ref(false);
const address = ref('');
const shownUrl = computed(() => (info.value.url || '').replace(/^https?:\/\/(www\.)?/, ''));
function editUrl(e: FocusEvent): void {
  editing.value = true;
  address.value = info.value.url || '';
  keys.value?.close();
  requestAnimationFrame(() => editing.value && (e.target as HTMLInputElement).select());
}
function go(e: Event): void {
  (e.target as HTMLElement).querySelector('input')?.blur();
  if (address.value.trim()) void act({ do: 'goto', url: address.value.trim() });
}
const tabs = computed(() => info.value.tabs || []);
async function toTab(id: string): Promise<void> {
  sheet.value = '';
  await act({ do: 'tab', id });
}
async function newTab(): Promise<void> {
  sheet.value = '';
  await act({ do: 'new-tab' });
}

// ---- Trang hỏi, trang chờ chọn ảnh ----
const answer = ref('');
watch(
  () => info.value.dialog,
  (d, old) => {
    if (d && d.text !== old?.text) answer.value = d.value;
  }
);
const reply = (ok: boolean): Promise<unknown> => {
  const text = answer.value;
  info.value = { ...info.value, dialog: null };
  return act({ do: 'answer', ok, text });
};
const sending = ref('');
async function sendFiles(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const list = [...(input.files || [])];
  input.value = '';
  const names: string[] = [];
  try {
    for (const [i, f] of list.entries()) {
      sending.value = list.length > 1 ? `Đang gửi ${i + 1} trên ${list.length}` : 'Đang gửi';
      names.push((await pcFlowApi.upload(store.conn, f)).name);
    }
    if (names.length) await act({ do: 'files', names });
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = '';
  }
}

// ---- Kịch bản đang chạy ----
const asking = ref(false);
async function setHold(on: boolean): Promise<void> {
  asking.value = true;
  await hold(on);
  asking.value = false;
}
const place = computed(() => {
  const l = live.value;
  const at = l?.stepNo ? `Bước ${l.stepNo} trên ${l.stepCount}` : '';
  return [at, l?.currentAction].filter(Boolean).join(', ');
});
const waiting = computed(() => asking.value || info.value.hold === 'wait');
const sub = computed(() => {
  const now = info.value;
  if (lost.value) return { text: 'Mất nối, đang thử lại', dot: 'bg-[#ff9d8f]' };
  if (now.state === 'opening') return { text: 'Đang mở', dot: 'bg-[#8fd0ff]' };
  if (now.state !== 'on') return { text: 'Đang tắt', dot: 'bg-[#7f90a0]' };
  if (now.mode !== 'script') {
    return { text: typing.value ? 'Đang gõ chữ' : 'Bạn đang điều khiển', dot: 'bg-[#5fd08a]' };
  }
  if (now.hold === 'code') return { text: 'Chờ bạn nhập mã', dot: 'bg-[#ffc857]' };
  if (now.hold === 'held') return { text: 'Kịch bản đang tạm dừng', dot: 'bg-[#ffc857]' };
  return { text: 'Kịch bản đang chạy', dot: 'bg-[#ffc857]' };
});

async function shut(): Promise<void> {
  sheet.value = '';
  try {
    await store.closeProfile(props.id);
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
function switchTo(id: string): void {
  sheet.value = '';
  if (id !== props.id) emit('pick', id);
}

const TOOLS = computed(() => [
  { label: 'Bàn phím', icon: Keyboard, on: typing.value, off: !canAct.value, run: openKeys },
  { label: 'Dán', icon: ClipboardPaste, off: !canAct.value, run: () => void paste() },
  ...(wide.value
    ? [
        {
          label: 'Trước',
          icon: Undo2,
          off: !canAct.value,
          run: () => void act({ do: 'back' }),
        },
        {
          label: 'Tải lại',
          icon: RotateCw,
          off: !canAct.value,
          run: () => void act({ do: 'reload' }),
        },
      ]
    : []),
  {
    label: stage.value?.whole ? 'Phóng to' : 'Cả trang',
    icon: stage.value?.whole ? ZoomIn : Scan,
    off: !seen.value,
    run: () => stage.value?.toggle(),
  },
  ...((wide.value || screen.value.w >= 1024) && !spin.value
    ? []
    : [
        {
          label: spin.value ? 'Xoay dọc' : 'Xoay ngang',
          icon: Smartphone,
          run: () => {
            turned.value = !turned.value;
          },
        },
      ]),
  { label: 'Hồ sơ', icon: Layers, run: () => (sheet.value = 'profiles') },
]);

// ---- Mở, giữ màn hình sáng, dọn dẹp ----
let lock: { release: () => Promise<void> } | null = null;
async function stayAwake(): Promise<void> {
  if (document.hidden) return;
  lock = (await navigator.wakeLock?.request('screen').catch(() => null)) || null;
}
watch(
  () => props.id,
  () => {
    keys.value?.close();
    void open();
  }
);
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && sheet.value) sheet.value = '';
}
onMounted(() => {
  measure();
  window.visualViewport?.addEventListener('resize', measure);
  window.visualViewport?.addEventListener('scroll', measure);
  window.addEventListener('resize', measure);
  window.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', stayAwake);
  void stayAwake();
  void open();
});
onBeforeUnmount(() => {
  window.visualViewport?.removeEventListener('resize', measure);
  window.visualViewport?.removeEventListener('scroll', measure);
  window.removeEventListener('resize', measure);
  window.removeEventListener('keydown', onKey);
  document.removeEventListener('visibilitychange', stayAwake);
  void lock?.release().catch(() => undefined);
  void store.refresh(true);
});
</script>

<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-[60] overflow-hidden overscroll-none bg-[#0e1621]">
      <section
        data-remote-root="1"
        class="absolute top-0 left-0 flex origin-top-left overflow-hidden bg-[#0e1621] text-sm text-slate-200"
        :class="
          wide
            ? 'flex-row pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]'
            : 'flex-col'
        "
        :style="frameStyle"
        :aria-label="`Điều khiển ${profile?.name || 'hồ sơ'}`"
      >
        <template v-if="!wide && !tight">
          <header
            class="flex shrink-0 items-center gap-0.5 bg-[#17212b] px-1 pt-[max(4px,env(safe-area-inset-top))] pb-1"
          >
            <button type="button" class="big" aria-label="Quay lại" @click="emit('close')">
              <ArrowLeft class="h-5 w-5" />
            </button>
            <button
              type="button"
              class="min-h-11 min-w-0 flex-1 cursor-pointer px-1 text-left"
              aria-label="Đổi hồ sơ"
              @click="sheet = 'profiles'"
            >
              <span class="flex items-center gap-1 text-base leading-snug font-bold text-white">
                <span class="truncate">{{ profile?.name || 'Hồ sơ' }}</span>
                <ChevronDown class="h-4 w-4 shrink-0" />
              </span>
              <span class="flex items-center gap-1.5 text-[13px] leading-snug text-[#a9b8c7]">
                <span class="h-2 w-2 shrink-0 rounded-full" :class="sub.dot" />
                <span class="truncate">{{ sub.text }}</span>
              </span>
            </button>
            <button
              v-if="tabs.length"
              type="button"
              class="big"
              :aria-label="`${tabs.length} thẻ đang mở`"
              :disabled="!canAct"
              @click="sheet = 'tabs'"
            >
              <span
                class="flex h-[22px] min-w-[22px] items-center justify-center rounded-md border-2 border-current px-0.5 text-[13px] leading-none font-bold tabular-nums"
                >{{ tabs.length }}</span
              >
            </button>
            <button type="button" class="big" aria-label="Thêm tuỳ chọn" @click="sheet = 'menu'">
              <Ellipsis class="h-5 w-5" />
            </button>
          </header>
          <form
            v-if="!typing"
            class="flex shrink-0 items-center gap-0.5 border-b border-black/35 bg-[#17212b] px-1 pb-1"
            @submit.prevent="go"
          >
            <button
              type="button"
              class="big"
              aria-label="Trang trước"
              :disabled="!canAct"
              @click="act({ do: 'back' })"
            >
              <Undo2 class="h-5 w-5" />
            </button>
            <label
              class="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-[#0e1621] px-3.5 focus-within:ring-1 focus-within:ring-(--chat-tick)"
            >
              <Lock v-if="/^https:/.test(info.url || '')" class="h-3.5 w-3.5 shrink-0" />
              <input
                :value="editing ? address : shownUrl"
                type="text"
                inputmode="url"
                enterkeyhint="go"
                autocomplete="off"
                autocapitalize="off"
                autocorrect="off"
                spellcheck="false"
                aria-label="Địa chỉ trang"
                placeholder="Gõ địa chỉ hoặc từ cần tìm"
                class="w-full min-w-0 bg-transparent text-base text-ellipsis outline-none placeholder:text-[#8899a9]"
                :disabled="!canAct"
                @focus="editUrl"
                @blur="editing = false"
                @input="address = ($event.target as HTMLInputElement).value"
              />
            </label>
            <button
              type="button"
              class="big"
              aria-label="Tải lại"
              :disabled="!canAct"
              @click="act({ do: 'reload' })"
            >
              <RotateCw class="h-5 w-5" />
            </button>
          </form>
        </template>

        <RemoteStage
          ref="stage"
          :w="size.w"
          :h="size.h"
          :page="info.url || ''"
          :mass="info.mass"
          :to-local="toLocal"
          :can-act="canAct"
          @tap="tap"
          @drag="(points) => act({ do: 'drag', points })"
          @scroll="(m) => canAct && scroll(m)"
          @denied="denied"
          @lift="lift"
        >
          <span
            v-if="byScript && !canAct"
            class="pointer-events-none absolute top-2.5 left-2.5 flex h-8 items-center gap-1.5 rounded-full bg-[#0e1621]/85 px-3 font-semibold"
          >
            <Eye class="h-4 w-4" />
            Chỉ xem
          </span>
          <div
            v-if="!seen || info.state !== 'on'"
            class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0a1018]/90 p-6 text-center text-[15px] text-[#c3cfda]"
            @pointerdown.stop
          >
            <template v-if="info.state === 'opening' || info.state === 'on'">
              <Loader2 class="h-7 w-7 animate-spin" />
              {{ lost ? 'Chưa nối được với máy tính, đang thử lại' : 'Đang mở trên máy tính' }}
            </template>
            <template v-else>
              <component
                :is="info.state === 'error' ? CircleAlert : MonitorOff"
                class="h-8 w-8 text-[#93a3b4]"
              />
              <p>
                {{
                  info.state === 'error'
                    ? info.error
                    : info.state === 'busy'
                      ? 'Hồ sơ này đang chờ tới lượt chạy kịch bản'
                      : 'Hồ sơ này đã đóng'
                }}
              </p>
              <button
                v-if="info.state !== 'busy'"
                type="button"
                class="pbtn is-main !min-h-11"
                @click="open"
              >
                Mở lại
              </button>
            </template>
          </div>
        </RemoteStage>

        <!-- Bên dưới khi cầm dọc, bên phải khi xoay ngang -->
        <div
          class="flex shrink-0 flex-col bg-[#17212b]"
          :class="wide ? 'w-[216px] justify-between gap-2 overflow-y-auto p-2.5' : ''"
        >
          <div v-if="wide" class="flex items-center gap-1">
            <div class="min-w-0 flex-1">
              <p class="truncate font-bold text-white">{{ profile?.name }}</p>
              <p class="flex items-center gap-1.5 text-[13px] text-[#a9b8c7]">
                <span class="h-2 w-2 shrink-0 rounded-full" :class="sub.dot" />
                <span class="truncate">{{ sub.text }}</span>
              </p>
            </div>
            <button type="button" class="big" aria-label="Thêm tuỳ chọn" @click="sheet = 'menu'">
              <Ellipsis class="h-5 w-5" />
            </button>
          </div>

          <!-- Kịch bản đang giữ hồ sơ này -->
          <section
            v-if="byScript && !typing"
            class="space-y-2.5"
            :class="wide ? '' : 'border-t border-black/35 px-4 pt-3.5 pb-1'"
            aria-live="polite"
          >
            <div v-if="!wide || !canAct">
              <p class="truncate text-[15px] font-bold text-white">
                {{
                  info.hold === 'code'
                    ? 'Trang đang hỏi mã xác minh'
                    : info.hold === 'held'
                      ? 'Bạn đang tự làm'
                      : live?.workflowName || 'Kịch bản'
                }}
              </p>
              <p class="text-[13px] text-[#a9b8c7]" :class="canAct ? '' : 'truncate'">
                {{
                  info.hold === 'code'
                    ? 'Nhập xong trên trang rồi cho máy chạy tiếp.'
                    : info.hold === 'held'
                      ? 'Làm xong thì cho máy chạy tiếp.'
                      : waiting
                        ? 'Chờ máy làm xong bước này'
                        : place
                }}
              </p>
            </div>
            <div
              v-if="!canAct && live?.stepCount"
              class="h-1.5 overflow-hidden rounded-full bg-[#2b3a49]"
            >
              <div
                class="h-full rounded-full bg-(--chat-tick) transition-[width] duration-500"
                :style="{ width: `${((live.stepNo || 0) / live.stepCount) * 100}%` }"
              />
            </div>
            <div class="flex gap-2">
              <template v-if="canAct">
                <button v-if="!wide" type="button" class="pbtn flex-1 !min-h-11" @click="shut">
                  <Square class="h-4 w-4" />
                  Dừng hẳn
                </button>
                <button
                  type="button"
                  class="pbtn is-main flex-1 !min-h-11"
                  :disabled="asking"
                  @click="setHold(false)"
                >
                  <Play class="h-4 w-4" />
                  Chạy tiếp
                </button>
              </template>
              <button
                v-else
                type="button"
                class="pbtn is-main flex-1 !min-h-11 !whitespace-normal"
                :disabled="waiting"
                @click="setHold(true)"
              >
                <Loader2 v-if="waiting" class="h-4 w-4 animate-spin" />
                <Hand v-else class="h-4 w-4" />
                Tạm dừng để tự làm
              </button>
            </div>
          </section>

          <RemoteKeys
            ref="keys"
            :open="typing"
            :tight="tight"
            :send="act"
            @open="typing = true"
            @close="stopKeys"
            @paste="paste"
          />

          <nav
            v-if="!typing"
            aria-label="Công cụ điều khiển"
            :class="
              wide
                ? 'grid grid-cols-2 gap-2'
                : 'flex gap-1 px-2 pt-1.5 pb-[max(8px,env(safe-area-inset-bottom))]'
            "
          >
            <button
              v-for="t in TOOLS"
              :key="t.label"
              type="button"
              class="tool"
              :class="wide ? 'is-wide' : ''"
              :disabled="t.off"
              @click="t.run"
            >
              <component :is="t.icon" class="h-5.5 w-5.5" />
              {{ t.label }}
            </button>
          </nav>
          <button
            v-if="wide"
            type="button"
            class="pbtn !min-h-11 !bg-transparent"
            @click="emit('close')"
          >
            <ArrowLeft class="h-4.5 w-4.5" />
            Thoát
          </button>
        </div>

        <!-- Các bảng trượt -->
        <RemoteSwitch
          v-if="sheet === 'profiles'"
          :current="id"
          @pick="switchTo"
          @close="sheet = ''"
        />
        <RemoteSheet
          v-else-if="sheet === 'menu'"
          :title="profile?.name || 'Hồ sơ'"
          @close="sheet = ''"
        >
          <button
            v-if="tabs.length"
            type="button"
            class="line"
            :disabled="!canAct"
            @click="sheet = 'tabs'"
          >
            <Layers class="h-5 w-5 text-[#a5b3c2]" />
            Các thẻ đang mở
            <span class="ml-auto tabular-nums">{{ tabs.length }}</span>
          </button>
          <button type="button" class="line" :disabled="!canAct" @click="newTab">
            <Plus class="h-5 w-5 text-[#a5b3c2]" />
            Thẻ mới
          </button>
          <button
            type="button"
            class="line !text-[#ffb4a8]"
            :disabled="info.state !== 'on'"
            @click="shut"
          >
            <Square class="h-5 w-5" />
            {{ byScript ? 'Dừng hẳn kịch bản' : 'Đóng hồ sơ trên máy tính' }}
          </button>
          <p v-if="info.mode === 'hidden'" class="px-3 pt-2 text-[13px] text-[#a9b8c7]">
            {{
              store.settings?.remoteAutoClose
                ? 'Bấm Quay lại thì hồ sơ vẫn mở ẩn, 10 phút không ai xem sẽ tự đóng.'
                : 'Bấm Quay lại thì hồ sơ vẫn mở ẩn tới khi bạn đóng.'
            }}
          </p>
        </RemoteSheet>
        <RemoteSheet v-else-if="sheet === 'tabs'" title="Thẻ đang mở" @close="sheet = ''">
          <ul class="space-y-1.5">
            <li
              v-for="t in tabs"
              :key="t.id"
              class="flex items-center rounded-xl pr-1"
              :class="t.on ? 'bg-[#22384f]' : 'bg-[#1d2935]'"
            >
              <button
                type="button"
                class="min-h-12 min-w-0 flex-1 cursor-pointer truncate px-3.5 text-left text-[15px] text-white"
                @click="toTab(t.id)"
              >
                {{ t.title || 'Thẻ trống' }}
              </button>
              <button
                type="button"
                class="big"
                :aria-label="`Đóng thẻ ${t.title}`"
                @click="act({ do: 'close-tab', id: t.id })"
              >
                <X class="h-4.5 w-4.5" />
              </button>
            </li>
          </ul>
          <button type="button" class="pbtn mt-3 w-full !min-h-11" @click="newTab">
            <Plus class="h-4 w-4" />
            Thẻ mới
          </button>
        </RemoteSheet>
        <RemoteSheet v-else-if="sheet === 'options'" title="Chọn một mục" @close="sheet = ''">
          <button
            v-for="(o, i) in options"
            :key="i"
            type="button"
            class="line"
            :class="o.on ? '!bg-[#22384f] !text-white' : ''"
            :disabled="o.off"
            @click="choose(i)"
          >
            {{ o.text || 'Để trống' }}
          </button>
        </RemoteSheet>

        <RemoteSheet v-if="info.dialog" title="Trang đang hỏi" @close="reply(false)">
          <p class="px-1 pb-3 text-[15px] break-words whitespace-pre-wrap text-white">
            {{ info.dialog.text }}
          </p>
          <input
            v-if="info.dialog.type === 'prompt'"
            v-model="answer"
            type="text"
            class="field mb-3"
            aria-label="Trả lời"
          />
          <div class="flex gap-2">
            <button
              v-if="info.dialog.type !== 'alert'"
              type="button"
              class="pbtn flex-1 !min-h-11"
              @click="reply(false)"
            >
              Huỷ
            </button>
            <button type="button" class="pbtn is-main flex-1 !min-h-11" @click="reply(true)">
              OK
            </button>
          </div>
        </RemoteSheet>
        <RemoteSheet
          v-else-if="info.chooser"
          :title="info.chooser.many ? 'Trang đang chờ ảnh, tệp' : 'Trang đang chờ một ảnh, tệp'"
          sub="Lấy từ máy bạn đang cầm"
          @close="act({ do: 'files', names: [] })"
        >
          <label class="pbtn is-main w-full !min-h-12" :class="sending ? 'opacity-60' : ''">
            <Loader2 v-if="sending" class="h-4.5 w-4.5 animate-spin" />
            <ImageUp v-else class="h-4.5 w-4.5" />
            {{ sending || 'Chọn ảnh, tệp' }}
            <input
              type="file"
              class="sr-only"
              :multiple="info.chooser.many"
              :disabled="Boolean(sending)"
              @change="sendFiles"
            />
          </label>
        </RemoteSheet>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.big {
  display: inline-flex;
  flex: none;
  width: 44px;
  height: 44px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: #c3cfda;
  cursor: pointer;
}
.big:hover {
  background: rgb(255 255 255 / 0.07);
}
.big:disabled {
  opacity: 0.4;
  pointer-events: none;
}
.tool {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  height: 56px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border-radius: 14px;
  color: #c3cfda;
  font-size: 12.5px;
  line-height: 16px;
  white-space: nowrap;
  cursor: pointer;
}
.tool:active {
  background: #2b5278;
}
.tool.is-wide {
  height: 58px;
  background: #22303d;
  color: #fff;
}
.tool:disabled {
  opacity: 0.4;
  pointer-events: none;
}
.line {
  display: flex;
  width: 100%;
  min-height: 48px;
  align-items: center;
  gap: 12px;
  border-radius: 12px;
  padding: 8px 12px;
  text-align: left;
  font-size: 15px;
  cursor: pointer;
}
.line:hover {
  background: rgb(255 255 255 / 0.07);
}
.line:disabled {
  opacity: 0.4;
  pointer-events: none;
}
</style>

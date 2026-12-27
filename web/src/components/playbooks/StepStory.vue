<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Clock,
  Eye,
  Film,
  ImagePlus,
  Link2,
  Loader2,
  Plus,
  Settings2,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PlainBar from '@/components/page/PlainBar.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import StoryFrame from '@/components/stories/StoryFrame.vue';
import StoryPhone from '@/components/stories/StoryPhone.vue';
import { buildUploadedMediaUrl, getAuthIdToken, uploadMediaFiles } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment, PlaybookStepDef, StoryAccountOverride } from '@/types';
import { expandSpin } from '@/utils/spintax';
import { createDraftSlot, renderSlotToCanvas, type StoryDraftSlot } from '@/utils/storyDraft';

/** Việc "Đăng Story": ảnh chung, nhiều ảnh xoay vòng, hoặc mỗi nick một ảnh */
const props = defineProps<{ step: PlaybookStepDef; own?: string }>();
const accounts = useAccountsStore();
const toast = useToastStore();
const c = computed(() => props.step.config);
const nick = ref(props.own || accounts.orderedAccounts[0]?.id || '');
const at = ref(0);
const busy = ref(false);
const token = ref('');
onMounted(async () => {
  token.value = await getAuthIdToken(false).catch(() => '');
});
const srcOf = (m?: MediaAttachment | null): string =>
  m?.filename && token.value ? buildUploadedMediaUrl(m.filename, token.value) : '';

const MODES = [
  ['shared', 'Chung một ảnh'],
  ['pool', 'Nhiều ảnh xoay vòng'],
  ['per_account', 'Mỗi nick một ảnh'],
] as const;
const mode = computed(() => (props.own ? 'shared' : c.value.storyContentMode || 'shared'));
const pool = computed(() => c.value.storyMediaPool || []);
const mine = computed(() => c.value.storyPerAccountContent?.[nick.value]);
function patchMine(x: Partial<StoryAccountOverride>, id = nick.value): void {
  const all = (c.value.storyPerAccountContent ||= {});
  all[id] = { ...all[id], ...x };
}
const media = computed<MediaAttachment | null>(() =>
  mode.value === 'pool'
    ? pool.value[at.value] || null
    : mode.value === 'per_account'
      ? mine.value?.media || null
      : c.value.storyMedia || null
);
const caption = computed({
  get: () =>
    (mode.value === 'per_account' ? mine.value?.captionHtml : c.value.storyCaptionHtml) || '',
  set: (v: string) => {
    if (mode.value === 'per_account') patchMine({ captionHtml: v });
    else c.value.storyCaptionHtml = v;
  },
});
const link = computed({
  get: () => (mode.value === 'per_account' ? mine.value?.ctaUrl : c.value.storyCtaUrl) || '',
  set: (v: string) => {
    if (mode.value === 'per_account') patchMine({ ctaUrl: v });
    else c.value.storyCtaUrl = v;
  },
});
const said = computed(() =>
  expandSpin(caption.value, { html: true, pick: () => 0 })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim()
);

// Ảnh vừa chọn, còn đang đặt vào khung, chưa tải lên
const slot = ref<StoryDraftSlot | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
let img: HTMLImageElement | null = null;
let drag: { x: number; y: number; fromX: number; fromY: number } | null = null;
const read = (url: string): Promise<HTMLImageElement> =>
  new Promise((ok, no) => {
    const el = new Image();
    el.onload = () => ok(el);
    el.onerror = () => no(new Error('Không đọc được ảnh này.'));
    el.src = url;
  });
function drop(): void {
  if (slot.value?.objectUrl) URL.revokeObjectURL(slot.value.objectUrl);
  slot.value = null;
  img = null;
}
onBeforeUnmount(drop);
async function hold(file: File): Promise<void> {
  const url = URL.createObjectURL(file);
  try {
    const el = await read(url);
    drop();
    img = el;
    const s = createDraftSlot('viec');
    const r = el.naturalWidth / Math.max(1, el.naturalHeight);
    Object.assign(s, {
      file,
      objectUrl: url,
      name: file.name,
      width: el.naturalWidth,
      height: el.naturalHeight,
      frameMode: r >= 0.5 && r <= 0.63 ? 'original' : 'fit_blur',
    });
    slot.value = s;
  } catch (err) {
    URL.revokeObjectURL(url);
    toast.error((err as Error).message);
  }
}
watch(
  slot,
  async () => {
    await nextTick();
    renderSlotToCanvas(canvas.value, slot.value, img, Boolean(drag));
  },
  { deep: true }
);
async function framed(s: StoryDraftSlot, el: HTMLImageElement): Promise<File> {
  if (s.frameMode === 'original') return s.file!;
  const out = document.createElement('canvas');
  out.width = 1080;
  out.height = 1920;
  renderSlotToCanvas(out, s, el);
  const blob = await new Promise<Blob | null>((ok) => out.toBlob(ok, 'image/jpeg', 0.92));
  if (!blob) throw new Error('Không xuất được ảnh Story.');
  return new File([blob], `${s.name.replace(/\.[^.]+$/, '') || 'story'}_story.jpg`, {
    type: 'image/jpeg',
  });
}
/** Ảnh lẻ còn dùng làm ảnh chung khi việc chưa có ảnh nào */
function put(m: MediaAttachment): void {
  if (mode.value === 'pool') {
    c.value.storyMediaPool = [...pool.value, m];
    at.value = pool.value.length - 1;
  } else if (mode.value === 'per_account') patchMine({ media: m });
  if (mode.value === 'shared' || !c.value.storyMedia) c.value.storyMedia = m;
}
/** Tải ảnh đang đặt khung lên. Sai thì trả về false để ở lại màn này. */
async function flush(): Promise<boolean> {
  if (!slot.value || !img) return true;
  busy.value = true;
  try {
    const [m] = await uploadMediaFiles([await framed(slot.value, img)]);
    if (m) put(m);
    drop();
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  } finally {
    busy.value = false;
  }
}
defineExpose({ flush });

async function pickMode(id: (typeof MODES)[number][0]): Promise<void> {
  if (await flush()) c.value.storyContentMode = id;
}
async function pickNick(id: string): Promise<void> {
  if (await flush()) nick.value = id;
}
async function onPick(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const files = [...(el.files || [])];
  el.value = '';
  await take(files);
}
async function take(files: File[]): Promise<void> {
  if (!files.length) return;
  if (files.length === 1 && files[0]!.type.startsWith('image/')) return hold(files[0]!);
  busy.value = true;
  try {
    const ready: File[] = [];
    for (const f of files) {
      if (!f.type.startsWith('image/')) {
        ready.push(f);
        continue;
      }
      const url = URL.createObjectURL(f);
      const el = await read(url);
      const s = createDraftSlot('viec');
      const r = el.naturalWidth / Math.max(1, el.naturalHeight);
      Object.assign(s, {
        file: f,
        name: f.name,
        frameMode: r >= 0.5 && r <= 0.63 ? 'original' : 'fit_blur',
      });
      ready.push(await framed(s, el));
      URL.revokeObjectURL(url);
    }
    const up = await uploadMediaFiles(ready);
    if (mode.value === 'per_account' && up.length > 1) {
      // Nhiều ảnh một lúc thì chia cho các nick, bắt đầu từ nick đang mở
      const ids = accounts.orderedAccounts.map((a) => a.id);
      const from = Math.max(0, ids.indexOf(nick.value));
      const used = up.slice(0, ids.length - from);
      used.forEach((m, i) => patchMine({ media: m }, ids[from + i]));
      if (!c.value.storyMedia) c.value.storyMedia = up[0]!;
      toast.success(`Đã chia ${used.length} ảnh cho ${used.length} nick.`);
    } else up.forEach(put);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

const canDrag = computed(() => Boolean(slot.value && slot.value.frameMode !== 'original'));
function down(e: PointerEvent): void {
  const s = slot.value;
  if (!s || !canDrag.value) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  const cover = s.frameMode === 'cover';
  drag = {
    x: e.clientX,
    y: e.clientY,
    fromX: cover ? s.coverPanX : s.fitOffsetX,
    fromY: cover ? s.coverPanY : s.fitOffsetY,
  };
}
function move(e: PointerEvent): void {
  const s = slot.value;
  const box = canvas.value?.getBoundingClientRect();
  if (!drag || !s || !img || !box?.width) return;
  const dx = (e.clientX - drag.x) / box.width;
  const dy = (e.clientY - drag.y) / box.height;
  const near = (v: number, lim: number): number =>
    Math.abs(v) < 2 ? 0 : Math.round(Math.max(-lim, Math.min(lim, v)));
  if (s.frameMode === 'cover') {
    const k = Math.max(1080 / img.naturalWidth, 1920 / img.naturalHeight) * s.coverZoom;
    const roomX = (img.naturalWidth * k - 1080) / 2;
    const roomY = (img.naturalHeight * k - 1920) / 2;
    if (roomX > 1) s.coverPanX = near(drag.fromX - ((dx * 1080) / roomX) * 100, 100);
    if (roomY > 1) s.coverPanY = near(drag.fromY - ((dy * 1920) / roomY) * 100, 100);
  } else {
    s.fitOffsetX = near(drag.fromX + dx * 100, 40);
    s.fitOffsetY = near(drag.fromY + dy * 100, 40);
  }
}
function up(): void {
  drag = null;
  renderSlotToCanvas(canvas.value, slot.value, img);
}
function wheel(e: WheelEvent): void {
  const s = slot.value;
  if (!s || !canDrag.value) return;
  const by = e.deltaY < 0 ? 0.06 : -0.06;
  if (s.frameMode === 'cover') {
    s.coverZoom = Number(Math.max(1, Math.min(2.4, s.coverZoom + by)).toFixed(2));
  } else s.fitZoom = Number(Math.max(0.72, Math.min(1.25, s.fitZoom + by)).toFixed(2));
}

// Sửa ảnh: cắt, viết chữ, che mờ
const editing = ref(false);
const editUrl = computed(() => slot.value?.objectUrl || srcOf(media.value));
async function saveEdit(file: File): Promise<void> {
  editing.value = false;
  if (slot.value) return hold(file);
  busy.value = true;
  try {
    const [m] = await uploadMediaFiles([file]);
    if (!m) return;
    if (mode.value === 'pool') {
      c.value.storyMediaPool = pool.value.map((x, i) => (i === at.value ? m : x));
    } else if (mode.value === 'per_account') patchMine({ media: m });
    else c.value.storyMedia = m;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
function clearMedia(): void {
  if (slot.value) return drop();
  if (mode.value === 'pool') {
    c.value.storyMediaPool = pool.value.filter((_, i) => i !== at.value);
    at.value = Math.max(0, at.value - 1);
  } else if (mode.value === 'per_account') patchMine({ media: null });
  else c.value.storyMedia = null;
}

const who = computed(
  () =>
    accounts.getAccountById(props.own || (mode.value === 'per_account' ? nick.value : '')) ||
    accounts.orderedAccounts[0]
);
const SEES = { all: 'Mọi người xem', contacts: 'Danh bạ xem', close_friends: 'Bạn thân xem' };
</script>

<template>
  <div
    v-if="!own"
    class="shrink-0 space-y-2 border-b border-black/30 bg-[#17212b] px-4 py-2.5 text-[13px]"
  >
    <div class="no-scrollbar flex gap-1.5 overflow-x-auto">
      <button
        v-for="[id, label] in MODES"
        :key="id"
        type="button"
        class="chip"
        :class="mode === id ? 'is-on' : ''"
        :aria-pressed="mode === id"
        @click="pickMode(id)"
      >
        {{ label }}
      </button>
    </div>
    <div v-if="mode === 'per_account'" class="no-scrollbar flex gap-1.5 overflow-x-auto">
      <button
        v-for="a in accounts.orderedAccounts"
        :key="a.id"
        type="button"
        class="chip"
        :class="a.id === nick ? 'is-on' : ''"
        @click="pickNick(a.id)"
      >
        <span
          class="h-2 w-2 rounded-full"
          :class="
            c.storyPerAccountContent?.[a.id]?.media?.filename ? 'bg-[#4dcd7e]' : 'bg-white/30'
          "
        />
        {{ a.nick }}
      </button>
    </div>
    <div v-else-if="mode === 'pool'" class="flex items-center gap-2">
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto p-0.5">
        <button
          v-for="(m, i) in pool"
          :key="m.id"
          type="button"
          class="relative h-14 w-9 shrink-0 cursor-pointer overflow-hidden rounded-lg bg-[#0e1621]"
          :class="at === i && !slot ? 'ring-2 ring-(--chat-tick)' : 'opacity-75 hover:opacity-100'"
          :aria-label="`Ảnh ${i + 1}`"
          @click="flush().then((ok) => ok && (at = i))"
        >
          <img
            v-if="m.kind === 'photo' && srcOf(m)"
            :src="srcOf(m)"
            class="h-full w-full object-cover"
            alt=""
          />
          <Film v-else class="mx-auto h-4 w-4 text-slate-400" />
        </button>
        <label
          class="flex h-14 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/5 text-slate-300 hover:bg-white/10"
          title="Thêm ảnh, video"
        >
          <Plus class="h-4 w-4" />
          <input
            type="file"
            accept="image/*,video/*"
            multiple
            class="sr-only"
            aria-label="Thêm ảnh, video"
            @change="onPick"
          />
        </label>
      </div>
      <button
        type="button"
        class="ml-auto shrink-0 cursor-pointer text-slate-400 underline decoration-dotted underline-offset-4 hover:text-white"
        title="Bấm để đổi"
        @click="c.storyPoolStrategy = c.storyPoolStrategy === 'random' ? 'round_robin' : 'random'"
      >
        {{ c.storyPoolStrategy === 'random' ? 'Chọn ngẫu nhiên' : 'Lần lượt từng nick' }}
      </button>
    </div>
  </div>
  <StoryFrame v-if="slot" :slot_="slot" @edit="editing = true" />

  <div
    class="tg-chat-bg relative min-h-0 flex-1 p-3 lg:p-6"
    @dragover.prevent
    @drop.prevent="take([...($event.dataTransfer?.files || [])])"
  >
    <label
      v-if="!slot && !media"
      class="flex h-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-white/15 text-sm text-slate-300 hover:border-white/30"
    >
      <Loader2 v-if="busy" class="h-8 w-8 animate-spin" />
      <ImagePlus v-else class="h-8 w-8" />
      <span class="font-semibold">Chọn ảnh hoặc video</span>
      <span v-if="mode === 'per_account'" class="px-6 text-center text-slate-400">
        Chọn nhiều ảnh thì chia cho các nick, bắt đầu từ {{ who?.nick }}
      </span>
      <input
        type="file"
        accept="image/*,video/*"
        :multiple="mode !== 'shared'"
        class="sr-only"
        aria-label="Chọn ảnh hoặc video"
        @change="onPick"
      />
    </label>
    <template v-else>
      <StoryPhone :name="who?.nick" :caption="said" :link="Boolean(link.trim())">
        <canvas
          v-if="slot"
          ref="canvas"
          width="540"
          height="960"
          class="h-full w-full touch-none"
          :class="canDrag ? 'cursor-grab active:cursor-grabbing' : ''"
          @pointerdown="down"
          @pointermove="move"
          @pointerup="up"
          @pointercancel="up"
          @wheel.prevent="wheel"
        />
        <video
          v-else-if="media?.kind === 'video'"
          :src="srcOf(media)"
          class="h-full w-full object-contain"
          muted
          controls
        />
        <img v-else :src="srcOf(media)" class="h-full w-full object-cover" alt="" />
        <template v-if="who" #avatar>
          <TelegramAvatar
            :account-id="who.id"
            entity-id="me"
            :has-photo="who.hasPhoto"
            :name="who.nick"
            :fallback-color="who.color"
            size="rail"
          />
        </template>
      </StoryPhone>
      <div class="absolute top-3 right-3 flex flex-col gap-1.5 lg:top-6 lg:right-6">
        <button
          type="button"
          class="icon-btn !bg-[#17212b]"
          title="Bỏ ảnh này"
          aria-label="Bỏ ảnh này"
          @click="clearMedia"
        >
          <X class="h-5 w-5" />
        </button>
        <label class="icon-btn cursor-pointer !bg-[#17212b]" title="Đổi ảnh khác">
          <ImagePlus class="h-5 w-5" />
          <input
            type="file"
            accept="image/*,video/*"
            class="sr-only"
            aria-label="Đổi ảnh khác"
            @change="onPick"
          />
        </label>
        <button
          v-if="!slot && media?.kind === 'photo'"
          type="button"
          class="icon-btn !bg-[#17212b]"
          title="Sửa ảnh"
          aria-label="Sửa ảnh"
          @click="editing = true"
        >
          <SlidersHorizontal class="h-5 w-5" />
        </button>
        <Loader2 v-if="busy" class="mx-auto h-5 w-5 animate-spin" />
      </div>
    </template>
  </div>

  <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
    <PlainBar
      v-model="caption"
      text-only
      html
      label="Chữ trên Story"
      placeholder="Viết chữ trên Story, không bắt buộc"
    />
    <div class="no-scrollbar flex gap-1.5 overflow-x-auto [&>*]:shrink-0">
      <ChipPop
        :label="SEES[(c.storyPrivacy || 'all') as keyof typeof SEES] || 'Ai xem'"
        :icon="Eye"
      >
        <template #default="{ close }">
          <button
            v-for="(label, id) in SEES"
            :key="id"
            type="button"
            class="side-row w-full px-3 py-2 text-left"
            :class="(c.storyPrivacy || 'all') === id ? 'is-on' : ''"
            @click="
              c.storyPrivacy = id;
              close();
            "
          >
            {{ label }}
          </button>
        </template>
      </ChipPop>
      <ChipPop :label="`Hiện ${c.storyPeriodHours || 24} giờ`" :icon="Clock">
        <template #default="{ close }">
          <button
            v-for="h in [24, 6, 12, 48] as const"
            :key="h"
            type="button"
            class="side-row flex w-full justify-between px-3 py-2 text-left"
            :class="(c.storyPeriodHours || 24) === h ? 'is-on' : ''"
            @click="
              c.storyPeriodHours = h;
              close();
            "
          >
            {{ h }} giờ <span v-if="h !== 24" class="text-slate-400">nick Premium</span>
          </button>
        </template>
      </ChipPop>
      <ChipPop :label="link ? 'Có nút mở link' : 'Thêm link'" :icon="Link2" :on="Boolean(link)">
        <label class="block">
          <span class="mb-1.5 block text-[13px] text-slate-400"
            >Link mở từ Story, chỉ nick Premium dùng được</span
          >
          <input v-model="link" type="url" class="field" placeholder="https://" />
        </label>
      </ChipPop>
      <ChipPop label="Khác" :icon="Settings2" :on="c.storyPinned || c.storyNoforwards">
        <div class="flex items-center justify-between gap-3 py-1">
          <span>Ghim lên trang cá nhân</span>
          <SwitchToggle
            :model-value="Boolean(c.storyPinned)"
            small
            label="Ghim lên trang cá nhân"
            @update:model-value="c.storyPinned = $event"
          />
        </div>
        <div class="flex items-center justify-between gap-3 py-1">
          <span>Không cho chụp màn hình, chuyển tiếp</span>
          <SwitchToggle
            :model-value="Boolean(c.storyNoforwards)"
            small
            label="Không cho chụp màn hình, chuyển tiếp"
            @update:model-value="c.storyNoforwards = $event"
          />
        </div>
      </ChipPop>
    </div>
  </footer>
  <ImageEditModal
    :open="editing"
    :image-url="editUrl"
    :file-name="slot?.name || media?.originalName || 'story.jpg'"
    @close="editing = false"
    @save="saveEdit"
  />
</template>

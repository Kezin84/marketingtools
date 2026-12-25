<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { Check, Loader2, Music, Play, Save, Square, Trash2, Upload, X } from 'lucide-vue-next';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useRingtonesStore, type RingtoneOption } from '@/stores/ringtones';
import { useToastStore } from '@/stores/toast';
import {
  MAX_CLIP_SECONDS,
  MAX_SOURCE_FILE_MB,
  MIN_CLIP_SECONDS,
  decodeAudioFile,
  exportClip,
} from '@/utils/ringtoneClip';
import {
  CLIP_PREVIEW_ID,
  RINGTONES,
  isCustomRingtone,
  playClipPreview,
  playRingtone,
  playingRingtoneId,
  preloadCustomRingtone,
  stopRingtone,
  type RingtoneGroup,
} from '@/utils/sound';

const confirmModal = useConfirmStore();
const inboxStore = useInboxStore();
const ringtonesStore = useRingtonesStore();
const toast = useToastStore();

const BUILT_IN_GROUPS: Array<{ id: RingtoneGroup; label: string; note?: string }> = [
  {
    id: 'platform',
    label: 'Kiểu các nền tảng',
    note: 'Âm mô phỏng, không phải file gốc của hãng. Muốn đúng tiếng gốc, tải file lên ở phần Chuông của bạn.',
  },
  { id: 'trending', label: 'Kiểu thịnh hành' },
  { id: 'message', label: 'Tin nhắn ngắn gọn' },
  { id: 'melody', label: 'Giai điệu quen thuộc' },
];

const groups = computed<
  Array<{ id: string; label: string; note?: string; tones: RingtoneOption[] }>
>(() => [
  { id: 'custom', label: 'Chuông của bạn', tones: ringtonesStore.customTones },
  ...BUILT_IN_GROUPS.map((g) => ({ ...g, tones: RINGTONES.filter((r) => r.group === g.id) })),
]);

onUnmounted(stopRingtone);

async function play(id: string) {
  if (isCustomRingtone(id)) {
    stopRingtone();
    try {
      await preloadCustomRingtone(id);
    } catch (err) {
      toast.error(`Chưa tải được chuông: ${(err as Error).message}`);
      return;
    }
  }
  await playRingtone(id);
}

function togglePreview(id: string) {
  if (playingRingtoneId.value === id) stopRingtone();
  else void play(id);
}

async function selectTone(id: string) {
  void play(id);
  if (id === ringtonesStore.selected.id) return;
  try {
    await inboxStore.saveSoundSettings({ ringtoneId: id });
  } catch (err) {
    toast.error(`Chưa lưu được chuông: ${(err as Error).message}`);
  }
}

async function enableSound() {
  try {
    await inboxStore.saveSoundSettings({ soundEnabled: true });
  } catch (err) {
    toast.error(`Chưa bật được chuông: ${(err as Error).message}`);
  }
}

async function removeTone(tone: RingtoneOption) {
  const ok = await confirmModal.ask({
    title: 'Xoá chuông',
    message: `Xoá chuông "${tone.name}" khỏi mọi thiết bị?`,
    confirmText: 'Xoá chuông',
    variant: 'danger',
  });
  if (!ok) return;
  if (playingRingtoneId.value === tone.id) stopRingtone();
  try {
    await ringtonesStore.removeCustom(tone.id);
    toast.success(`Đã xoá chuông ${tone.name}.`);
  } catch (err) {
    toast.error(`Chưa xoá được chuông: ${(err as Error).message}`);
  }
}

// ---------- Custom ringtone editor ----------
const fileInput = ref<HTMLInputElement[]>([]);
const decoding = ref(false);
const saving = ref(false);
let source: AudioBuffer | null = null;
const sourceSeconds = ref(0);
const clipName = ref('');
const clipStart = ref(0);
const clipLength = ref(0);

const minLength = computed(() => Math.min(MIN_CLIP_SECONDS, sourceSeconds.value));
const maxLength = computed(() => Math.min(MAX_CLIP_SECONDS, sourceSeconds.value));
const maxStart = computed(() => Math.max(0, sourceSeconds.value - minLength.value));
const effectiveLength = computed(() =>
  Math.min(clipLength.value, sourceSeconds.value - clipStart.value)
);

function formatTime(total: number): string {
  const tenths = Math.round(total * 10);
  const minutes = Math.floor(tenths / 600);
  return `${minutes}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}

async function onFilePicked(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  closeEditor();
  decoding.value = true;
  try {
    source = await decodeAudioFile(file);
    // Round down so the sliders can never point past the end of the file
    sourceSeconds.value = Math.floor(source.duration * 10) / 10;
    clipName.value = file.name.replace(/\.[^.]+$/, '').slice(0, 40);
    clipStart.value = 0;
    clipLength.value = Math.min(10, maxLength.value);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    decoding.value = false;
    // Allow picking the same file again
    input.value = '';
  }
}

function previewClip() {
  if (source) void playClipPreview(source, clipStart.value, effectiveLength.value);
}

function toggleClipPreview() {
  if (playingRingtoneId.value === CLIP_PREVIEW_ID) stopRingtone();
  else previewClip();
}

function closeEditor() {
  if (playingRingtoneId.value === CLIP_PREVIEW_ID) stopRingtone();
  source = null;
  sourceSeconds.value = 0;
}

async function saveClip() {
  if (!source) return;
  saving.value = true;
  try {
    const seconds = effectiveLength.value;
    const wav = await exportClip(source, clipStart.value, seconds);
    const confirmed = await ringtonesStore.addCustom(clipName.value, wav, seconds);
    closeEditor();
    toast.success(
      confirmed
        ? 'Đã lưu và chọn chuông của bạn.'
        : 'Đã lưu chuông trên máy này, sẽ tự đồng bộ khi có kết nối tới Firebase.'
    );
  } catch (err) {
    toast.error(`Chưa lưu được chuông: ${(err as Error).message}`);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2 text-sm font-bold text-white">
        <Music class="h-4 w-4 text-sky-400" />
        <span>Bộ chuông thông báo</span>
      </div>
      <span
        class="max-w-full truncate rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30"
      >
        Đang dùng: {{ ringtonesStore.selected.name }}
      </span>
    </div>
    <p class="leading-relaxed text-slate-400">
      Chạm vào tên chuông để chọn và nghe, bấm nút tròn để chỉ nghe thử. Chuông phát khi SUPER SONAI đang mở; khi đóng app hoặc khoá màn hình, máy dùng âm thông báo của hệ thống.
    </p>

    <div
      v-if="!inboxStore.notifSettings.soundEnabled"
      class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-amber-100"
    >
      <span>Âm thanh chuông đang tắt nên tin nhắn mới sẽ không kêu.</span>
      <button
        type="button"
        class="rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 transition hover:bg-amber-400"
        @click="enableSound"
      >
        Bật chuông
      </button>
    </div>

    <div v-for="group in groups" :key="group.id" class="space-y-2">
      <div class="flex items-center justify-between gap-2 pt-1">
        <h3 class="text-[11px] font-bold tracking-wide text-slate-300 uppercase">
          {{ group.label }}
        </h3>
        <button
          v-if="group.id === 'custom'"
          type="button"
          :disabled="decoding || saving"
          class="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
          @click="fileInput[0]?.click()"
        >
          <Loader2 v-if="decoding" class="h-3.5 w-3.5 animate-spin" />
          <Upload v-else class="h-3.5 w-3.5" />
          <span>{{ decoding ? 'Đang đọc file' : 'Tải chuông lên' }}</span>
        </button>
      </div>
      <p v-if="group.note" class="text-[11px] leading-relaxed text-slate-400">{{ group.note }}</p>

      <template v-if="group.id === 'custom'">
        <input
          ref="fileInput"
          type="file"
          accept="audio/*,video/mp4,.mp3,.m4a,.m4r,.aac,.wav,.ogg"
          class="hidden"
          @change="onFilePicked"
        />

        <div
          v-if="sourceSeconds > 0"
          class="space-y-3 rounded-xl border border-sky-500/40 bg-slate-950/60 p-3.5"
        >
          <label class="block space-y-1">
            <span class="font-semibold text-slate-200">Tên chuông</span>
            <input
              v-model="clipName"
              type="text"
              maxlength="40"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </label>
          <label v-if="maxStart > 0" class="block space-y-1">
            <span class="flex justify-between gap-2">
              <span class="font-semibold text-slate-200">Bắt đầu từ</span>
              <span class="text-slate-300 tabular-nums">
                {{ formatTime(clipStart) }} / {{ formatTime(sourceSeconds) }}
              </span>
            </span>
            <input
              v-model.number="clipStart"
              type="range"
              min="0"
              :max="maxStart"
              step="0.1"
              class="w-full accent-sky-500"
              @change="previewClip"
            />
          </label>
          <label v-if="maxLength > minLength" class="block space-y-1">
            <span class="flex justify-between gap-2">
              <span class="font-semibold text-slate-200">Độ dài</span>
              <span class="text-slate-300 tabular-nums">{{ effectiveLength.toFixed(1) }} giây</span>
            </span>
            <input
              v-model.number="clipLength"
              type="range"
              :min="minLength"
              :max="maxLength"
              step="0.1"
              class="w-full accent-sky-500"
              @change="previewClip"
            />
          </label>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              :disabled="saving"
              class="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
              @click="saveClip"
            >
              <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
              <Save v-else class="h-3.5 w-3.5" />
              <span>Lưu và dùng chuông này</span>
            </button>
            <button
              type="button"
              class="flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-slate-200 transition hover:bg-slate-800"
              @click="toggleClipPreview"
            >
              <Square v-if="playingRingtoneId === CLIP_PREVIEW_ID" class="h-3.5 w-3.5 fill-current" />
              <Play v-else class="h-3.5 w-3.5 fill-current" />
              <span>{{ playingRingtoneId === CLIP_PREVIEW_ID ? 'Dừng' : 'Nghe thử' }}</span>
            </button>
            <button
              type="button"
              :disabled="saving"
              class="flex items-center gap-1.5 rounded-lg px-3 py-2 text-slate-400 transition hover:text-slate-200"
              @click="closeEditor"
            >
              <X class="h-3.5 w-3.5" />
              <span>Huỷ</span>
            </button>
          </div>
        </div>

        <p v-else-if="group.tones.length === 0" class="leading-relaxed text-slate-400">
          Chọn file MP3, M4A, WAV hoặc video MP4 (tối đa {{ MAX_SOURCE_FILE_MB }}MB), rồi cắt đoạn bạn thích, dài nhất {{ MAX_CLIP_SECONDS }} giây.
        </p>
      </template>

      <div v-if="group.tones.length > 0" class="grid gap-2 sm:grid-cols-2">
        <div
          v-for="tone in group.tones"
          :key="tone.id"
          class="flex min-w-0 items-center gap-2.5 rounded-xl border pl-2.5 transition"
          :class="
            tone.id === ringtonesStore.selected.id
              ? 'border-sky-500/60 bg-sky-500/10'
              : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
          "
        >
          <button
            type="button"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition"
            :class="
              playingRingtoneId === tone.id
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800 text-sky-300 hover:bg-slate-700'
            "
            :aria-label="playingRingtoneId === tone.id ? `Dừng ${tone.name}` : `Nghe thử ${tone.name}`"
            @click="togglePreview(tone.id)"
          >
            <Square v-if="playingRingtoneId === tone.id" class="h-3.5 w-3.5 fill-current" />
            <Play v-else class="h-3.5 w-3.5 fill-current" />
          </button>
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 py-2.5 pr-3 text-left"
            :aria-pressed="tone.id === ringtonesStore.selected.id"
            @click="selectTone(tone.id)"
          >
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold text-slate-100">{{ tone.name }}</span>
              <span class="block truncate text-[11px] text-slate-400">{{ tone.desc }}</span>
            </span>
            <Check v-if="tone.id === ringtonesStore.selected.id" class="h-4 w-4 shrink-0 text-sky-400" />
          </button>
          <button
            v-if="group.id === 'custom'"
            type="button"
            class="mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
            :aria-label="`Xoá ${tone.name}`"
            @click="removeTone(tone)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { Check, Loader2, Play, Square, Trash2, Upload } from 'lucide-vue-next';
import InfoRow from '@/components/nick/InfoRow.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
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
    note: 'Tiếng làm giống, không phải tiếng gốc. Muốn đúng tiếng gốc thì tải file lên.',
  },
  { id: 'trending', label: 'Đang được dùng nhiều' },
  { id: 'message', label: 'Tiếng ngắn' },
  { id: 'melody', label: 'Giai điệu' },
];

const groups = computed<
  Array<{ id: string; label: string; note?: string; tones: RingtoneOption[] }>
>(() => [
  { id: 'custom', label: 'Chuông của anh', tones: ringtonesStore.customTones },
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

async function setSound(on: boolean) {
  if (!on) stopRingtone();
  try {
    await inboxStore.saveSoundSettings({ soundEnabled: on });
  } catch (err) {
    toast.error(`Chưa lưu được: ${(err as Error).message}`);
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
        ? 'Đã lưu, từ giờ dùng chuông này'
        : 'Đã lưu trên máy này, có mạng sẽ tự gửi sang máy khác'
    );
  } catch (err) {
    toast.error(`Chưa lưu được chuông: ${(err as Error).message}`);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="pcard">
    <InfoRow
      title="Kêu chuông khi có tin"
      :sub="`Đang dùng: ${ringtonesStore.selected.name}. Chỉ kêu khi đang mở app, lúc khoá máy thì máy tự báo`"
    >
      <SwitchToggle
        :model-value="inboxStore.notifSettings.soundEnabled"
        label="Kêu chuông khi có tin"
        @update:model-value="setSound"
      />
    </InfoRow>
  </section>

  <section v-for="group in groups" :key="group.id" class="pcard">
    <div class="flex items-center gap-3">
      <div class="min-w-0 flex-1">
        <h3 class="font-semibold text-white">{{ group.label }}</h3>
        <p v-if="group.note" class="text-[13px] text-[#93a3b4]">{{ group.note }}</p>
        <p
          v-else-if="group.id === 'custom' && !group.tones.length && !sourceSeconds"
          class="text-[13px] text-[#93a3b4]"
        >
          File nhạc hoặc video MP4, tối đa {{ MAX_SOURCE_FILE_MB }} MB. Cắt lấy đoạn dài nhất
          {{ MAX_CLIP_SECONDS }} giây.
        </p>
      </div>
      <button
        v-if="group.id === 'custom'"
        type="button"
        class="pbtn"
        :disabled="decoding || saving"
        @click="fileInput[0]?.click()"
      >
        <Loader2 v-if="decoding" class="h-4 w-4 animate-spin" />
        <Upload v-else class="h-4 w-4" /> {{ decoding ? 'Đang đọc file' : 'Tải chuông lên' }}
      </button>
    </div>

    <template v-if="group.id === 'custom'">
      <input
        ref="fileInput"
        type="file"
        accept="audio/*,video/mp4,.mp3,.m4a,.m4r,.aac,.wav,.ogg"
        class="hidden"
        @change="onFilePicked"
      />
      <form
        v-if="sourceSeconds > 0"
        class="mt-3.5 space-y-3.5 border-t border-black/25 pt-3.5"
        @submit.prevent="saveClip"
      >
        <label class="block text-[13px] text-[#93a3b4]">
          Tên chuông
          <input v-model="clipName" type="text" maxlength="40" class="field mt-1.5" />
        </label>
        <label v-if="maxStart > 0" class="block text-[13px] text-[#93a3b4]">
          <span class="flex justify-between gap-2">
            Bắt đầu từ
            <span class="text-slate-200 tabular-nums">
              {{ formatTime(clipStart) }} / {{ formatTime(sourceSeconds) }}
            </span>
          </span>
          <input
            v-model.number="clipStart"
            type="range"
            min="0"
            :max="maxStart"
            step="0.1"
            class="mt-1.5 w-full accent-(--chat-main)"
            @change="previewClip"
          />
        </label>
        <label v-if="maxLength > minLength" class="block text-[13px] text-[#93a3b4]">
          <span class="flex justify-between gap-2">
            Độ dài
            <span class="text-slate-200 tabular-nums">{{ effectiveLength.toFixed(1) }} giây</span>
          </span>
          <input
            v-model.number="clipLength"
            type="range"
            :min="minLength"
            :max="maxLength"
            step="0.1"
            class="mt-1.5 w-full accent-(--chat-main)"
            @change="previewClip"
          />
        </label>
        <div class="flex flex-wrap gap-2">
          <button type="submit" class="pbtn is-main" :disabled="saving">
            <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu và dùng
          </button>
          <button type="button" class="pbtn" @click="toggleClipPreview">
            <Square v-if="playingRingtoneId === CLIP_PREVIEW_ID" class="h-3.5 w-3.5 fill-current" />
            <Play v-else class="h-3.5 w-3.5 fill-current" />
            {{ playingRingtoneId === CLIP_PREVIEW_ID ? 'Dừng' : 'Nghe thử' }}
          </button>
          <button type="button" class="pbtn" :disabled="saving" @click="closeEditor">Bỏ</button>
        </div>
      </form>
    </template>

    <div v-if="group.tones.length" class="mt-3.5 grid gap-2 sm:grid-cols-2">
      <div
        v-for="tone in group.tones"
        :key="tone.id"
        class="flex min-w-0 items-center gap-3 rounded-xl pl-3 transition"
        :class="
          tone.id === ringtonesStore.selected.id
            ? 'bg-(--chat-own) text-white'
            : 'bg-[#0e1621] text-slate-200 hover:bg-[#131f2b]'
        "
      >
        <button
          type="button"
          class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition"
          :class="
            playingRingtoneId === tone.id
              ? 'bg-(--chat-main) text-white'
              : 'bg-white/12 text-white hover:bg-white/20'
          "
          :aria-label="
            playingRingtoneId === tone.id ? `Dừng ${tone.name}` : `Nghe thử ${tone.name}`
          "
          @click="togglePreview(tone.id)"
        >
          <Square v-if="playingRingtoneId === tone.id" class="h-3.5 w-3.5 fill-current" />
          <Play v-else class="h-3.5 w-3.5 fill-current" />
        </button>
        <button
          type="button"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2.5 pr-3 text-left"
          :aria-pressed="tone.id === ringtonesStore.selected.id"
          @click="selectTone(tone.id)"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate font-semibold">{{ tone.name }}</span>
            <span class="block truncate text-[13px] opacity-75">{{ tone.desc }}</span>
          </span>
          <Check v-if="tone.id === ringtonesStore.selected.id" class="h-4 w-4 shrink-0" />
        </button>
        <button
          v-if="group.id === 'custom'"
          type="button"
          class="icon-btn mr-1"
          :aria-label="`Xoá ${tone.name}`"
          title="Xoá chuông"
          @click="removeTone(tone)"
        >
          <Trash2 class="h-4 w-4" />
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { FolderPlus, Loader2, Mic, Play, RotateCcw, Send, Square, X } from 'lucide-vue-next';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import KorvaSetup from '@/components/voice/KorvaSetup.vue';
import VoiceChoice from '@/components/voice/VoiceChoice.vue';
import { useToastStore } from '@/stores/toast';
import { durationText } from '@/utils/chatLook';
import {
  level,
  makeClip,
  record,
  type Recording,
  type Sound,
  type VoiceClip,
  type VoiceFormat,
} from '@/utils/voice/clip';
import { checkKorva, korva, korvaCanRun, korvaReady, speak, warmKorva } from '@/utils/voice/korva';
import { voicePref } from '@/utils/voice/prefs';
import { needVoicePackage } from '@/utils/voice/ready';

/**
 * Gửi tin thoại: giọng AI đọc chữ đang gõ trong ô nhập, hoặc tự nói vào micro.
 * Đổi cuộc trò chuyện thì nơi gọi phải bỏ bảng này đi, để khỏi gửi nhầm người.
 */
const props = defineProps<{
  /** Chữ đang gõ trong ô nhập */
  text: string;
  format: VoiceFormat;
  /** Mỗi nick nhớ một giọng riêng */
  nick: string;
  nickName: string;
}>();
const emit = defineEmits<{
  send: [clip: VoiceClip, usedText: boolean];
  /** Cất vào Kho nội dung */
  keep: [clip: VoiceClip];
  close: [];
}>();

const MAX_TEXT = 1500;
const MAX_RECORD_MS = 10 * 60_000;
const MIN_RECORD_MS = 700;
const TAB_KEY = 'telehub_voice_tab';

const toast = useToastStore();
const tab = ref<'ai' | 'mic'>(
  !korvaCanRun || localStorage.getItem(TAB_KEY) === 'mic' ? 'mic' : 'ai'
);
const tabs = [
  { id: 'ai', name: 'Giọng AI' },
  { id: 'mic', name: 'Tự ghi âm' },
] as const;
let gone = false;

function show(id: 'ai' | 'mic'): void {
  if (tab.value === id) return;
  tab.value = id;
  localStorage.setItem(TAB_KEY, id);
  dropRecording();
  forget();
}

/** Bản đang chờ gửi, nghe thử đúng cái khách sẽ nghe */
const clip = ref<{ clip: VoiceClip; url: string } | null>(null);
function forget(): void {
  if (clip.value) URL.revokeObjectURL(clip.value.url);
  clip.value = null;
}
async function keep(sound: Sound): Promise<VoiceClip> {
  const made = await makeClip(sound, props.format);
  forget();
  if (!gone) clip.value = { clip: made, url: URL.createObjectURL(made.file) };
  return made;
}

// ---- Giọng AI ----

const said = computed(() => props.text.trim());
const pref = computed(() => voicePref(props.nick));
const busy = ref<'' | 'listen' | 'send'>('');
watch([said, pref], () => tab.value === 'ai' && forget());

async function readAloud(): Promise<VoiceClip> {
  const { voice, speed } = pref.value;
  return keep(level(await speak(said.value, voice, speed)));
}
async function listen(): Promise<void> {
  busy.value = 'listen';
  try {
    await readAloud();
  } catch (err) {
    if (!gone) toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}

// ---- Tự ghi âm ----

const live = ref<Recording | null>(null);
const recordedMs = ref(0);
const loud = ref<number[]>([]);
let startedAt = 0;
let ticker = 0;

async function startRecording(): Promise<void> {
  forget();
  try {
    const started = await record();
    if (gone || tab.value !== 'mic') return started.drop();
    live.value = started;
  } catch (err) {
    return void toast.error((err as Error).message);
  }
  startedAt = Date.now();
  recordedMs.value = 0;
  loud.value = [];
  ticker = window.setInterval(() => {
    recordedMs.value = Date.now() - startedAt;
    loud.value = [...loud.value.slice(-47), live.value?.loudness() || 0];
    if (recordedMs.value >= MAX_RECORD_MS) void stopRecording();
  }, 100);
}
async function stopRecording(): Promise<VoiceClip | null> {
  const now = live.value;
  if (!now) return null;
  window.clearInterval(ticker);
  live.value = null;
  if (Date.now() - startedAt < MIN_RECORD_MS) {
    now.drop();
    toast.error('Ghi âm ngắn quá, hãy nói lâu hơn một chút');
    return null;
  }
  try {
    return await keep(await now.finish());
  } catch (err) {
    toast.error((err as Error).message);
    return null;
  }
}
function dropRecording(): void {
  window.clearInterval(ticker);
  live.value?.drop();
  live.value = null;
}

// ---- Gửi ----

const canSend = computed(
  () =>
    !busy.value &&
    (tab.value === 'ai'
      ? korvaReady.value && Boolean(said.value) && said.value.length <= MAX_TEXT
      : Boolean(live.value || clip.value))
);
async function send(): Promise<void> {
  if (!canSend.value) return;
  const ai = tab.value === 'ai';
  busy.value = 'send';
  try {
    await needVoicePackage();
    const ready = live.value ? await stopRecording() : clip.value?.clip || (await readAloud());
    if (ready && !gone) emit('send', ready, ai);
  } catch (err) {
    if (!gone) toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}

onMounted(async () => {
  await checkKorva();
  if (!gone && tab.value === 'ai' && korvaReady.value) warmKorva();
});
onBeforeUnmount(() => {
  gone = true;
  dropRecording();
  forget();
});
</script>

<template>
  <div
    class="voice-panel flex flex-col overflow-hidden rounded-2xl bg-[#1c2835] text-slate-100 shadow-2xl ring-1 ring-black/30"
    role="dialog"
    aria-label="Gửi ghi âm"
    @keydown.esc.stop="emit('close')"
  >
    <div class="flex items-center gap-1 p-2 pb-1.5" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.id"
        type="button"
        role="tab"
        :aria-selected="tab === t.id"
        class="h-8 cursor-pointer rounded-full px-3.5 text-[13px] font-semibold transition"
        :class="
          tab === t.id ? 'bg-(--chat-accent)/30 text-white' : 'text-slate-400 hover:text-white'
        "
        @click="show(t.id)"
      >
        {{ t.name }}
      </button>
      <button
        type="button"
        class="ml-auto flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-white/8 hover:text-white"
        aria-label="Đóng"
        @click="emit('close')"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div class="max-h-[46vh] overflow-y-auto px-3.5 pt-1.5 pb-3">
      <template v-if="tab === 'ai'">
        <p v-if="!korva.checked" class="flex items-center gap-2 text-sm text-[#93a3b4]">
          <Loader2 class="h-4 w-4 animate-spin" /> Đang xem bộ giọng
        </p>
        <KorvaSetup v-else-if="!korvaReady" />
        <template v-else>
          <VoiceChoice :nick="nick" :disabled="busy === 'send'" />
          <p class="mt-2.5 text-xs text-[#93a3b4]">Giọng này được nhớ riêng cho {{ nickName }}</p>
        </template>
      </template>

      <div v-else class="flex flex-col items-center gap-3 py-2">
        <template v-if="live">
          <div class="flex h-9 items-center gap-[3px]" aria-hidden="true">
            <span
              v-for="(v, i) in loud"
              :key="i"
              class="w-[3px] rounded-full bg-(--chat-tick)"
              :style="{ height: `${3 + v * 32}px` }"
            />
          </div>
          <p class="flex items-center gap-2 text-sm font-semibold tabular-nums" role="status">
            <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
            Đang ghi {{ durationText(recordedMs / 1000) }}
          </p>
        </template>
        <button
          v-else-if="!clip"
          type="button"
          class="flex h-16 w-16 cursor-pointer items-center justify-center rounded-full bg-rose-600 text-white transition hover:bg-rose-500 active:scale-95"
          aria-label="Bắt đầu ghi âm"
          @click="startRecording"
        >
          <Mic class="h-7 w-7" />
        </button>
        <p v-if="!live && !clip" class="text-sm text-[#93a3b4]">Bấm để bắt đầu nói</p>
      </div>

      <div
        v-if="clip"
        class="voice-preview mt-2 flex items-center justify-center gap-2 rounded-xl bg-black/20 px-3 py-2.5"
      >
        <VoiceBubble
          :key="clip.url"
          :src="clip.url"
          :duration="clip.clip.ms / 1000"
          :wave="clip.clip.wave"
          :autoplay="tab === 'ai' && busy !== 'send'"
        />
        <button
          type="button"
          class="icon-btn"
          title="Lưu ghi âm này vào kho để dùng lại"
          aria-label="Lưu ghi âm vào kho"
          @click="emit('keep', clip.clip)"
        >
          <FolderPlus class="h-4.5 w-4.5" />
        </button>
      </div>
      <p v-if="tab === 'ai' && korvaReady && !said" class="mt-2.5 text-sm text-amber-200">
        Gõ nội dung vào ô nhắn tin bên dưới, giọng AI sẽ đọc đúng chữ đó.
      </p>
      <p v-else-if="tab === 'ai' && said.length > MAX_TEXT" class="mt-2.5 text-sm text-rose-300">
        Mỗi ghi âm đọc tối đa {{ MAX_TEXT.toLocaleString('vi-VN') }} chữ cái, hãy tách ra.
      </p>
    </div>

    <div
      v-if="tab === 'ai' ? korvaReady : live || clip"
      class="flex items-center justify-end gap-2 border-t border-black/25 p-2.5"
    >
      <button v-if="tab === 'ai'" type="button" class="pbtn" :disabled="!canSend" @click="listen">
        <Loader2 v-if="busy === 'listen'" class="h-4 w-4 animate-spin" />
        <Play v-else class="h-4 w-4" />
        {{ busy === 'listen' ? 'Đang đọc' : 'Nghe thử' }}
      </button>
      <template v-else-if="live">
        <button type="button" class="pbtn" @click="dropRecording">Bỏ</button>
        <button type="button" class="pbtn" @click="stopRecording">
          <Square class="h-3.5 w-3.5 fill-current" /> Dừng để nghe lại
        </button>
      </template>
      <button v-else type="button" class="pbtn" :disabled="!!busy" @click="startRecording">
        <RotateCcw class="h-4 w-4" /> Ghi lại
      </button>
      <button type="button" class="pbtn is-main" :disabled="!canSend" @click="send">
        <Loader2 v-if="busy === 'send'" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" /> Gửi ghi âm
      </button>
    </div>
  </div>
</template>

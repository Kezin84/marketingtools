<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Check,
  FolderPlus,
  Languages,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Send,
  Square,
  X,
} from 'lucide-vue-next';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import KorvaSetup from '@/components/voice/KorvaSetup.vue';
import TinyAsrSetup from '@/components/voice/TinyAsrSetup.vue';
import VoiceChoice from '@/components/voice/VoiceChoice.vue';
import { useToastStore } from '@/stores/toast';
import { durationText } from '@/utils/chatLook';
import { chatTranslatePref, translateMessage } from '@/utils/translate';
import { langShort } from '@/utils/voice/languages';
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
import {
  checkTinyAsr,
  openLiveSession,
  tapAudioTrack,
  tinyasr,
  tinyasrCanRun,
  tinyasrReady,
  warmTinyAsr,
  type LiveSession,
} from '@/utils/voice/tinyasr';

/**
 * Bảng giọng nói dùng chung cho mọi nền tảng:
 * - Giọng AI: đọc chữ đang gõ thành tin thoại (KorvaTTS)
 * - Tự ghi âm: nói vào micro rồi gửi thành tin thoại
 * - Nói ra chữ: nói tiếng Việt trực tiếp thành văn bản (TinyASR) để điền vào ô nhắn
 */
const props = defineProps<{
  /** Chữ đang gõ trong ô nhập */
  text: string;
  format: VoiceFormat;
  /** Mỗi nick nhớ một giọng riêng */
  nick: string;
  nickName: string;
  /** Nền tảng không gửi được tệp âm thanh (vd: Threads) chỉ mở tab Nói ra chữ */
  dictateOnly?: boolean;
  /** Mã cuộc trò chuyện để hỗ trợ nút "Dịch & điền" sang ngôn ngữ của khách */
  convKey?: string;
}>();
const emit = defineEmits<{
  send: [clip: VoiceClip, usedText: boolean];
  /** Cất vào Kho nội dung */
  keep: [clip: VoiceClip];
  /** Điền chữ vừa nói vào ô nhắn tin */
  text: [value: string];
  close: [];
}>();

const MAX_TEXT = 1500;
const MAX_RECORD_MS = 10 * 60_000;
const MIN_RECORD_MS = 700;
const TAB_KEY = 'telehub_voice_tab';

type TabId = 'ai' | 'mic' | 'stt';
const toast = useToastStore();

function initialTab(): TabId {
  if (props.dictateOnly) return 'stt';
  const saved = localStorage.getItem(TAB_KEY);
  if (saved === 'stt' && tinyasrCanRun) return 'stt';
  if (saved === 'mic' || !korvaCanRun) return 'mic';
  return 'ai';
}
const tab = ref<TabId>(initialTab());
const tabs = computed(() =>
  props.dictateOnly
    ? ([{ id: 'stt', name: 'Nói ra chữ' }] as const)
    : ([
        { id: 'ai', name: 'Giọng AI' },
        { id: 'mic', name: 'Tự ghi âm' },
        { id: 'stt', name: 'Nói ra chữ' },
      ] as const)
);
let gone = false;

function show(id: TabId): void {
  if (tab.value === id) return;
  tab.value = id;
  if (!props.dictateOnly) localStorage.setItem(TAB_KEY, id);
  dropRecording();
  dropDictation();
  forget();
  if (id === 'stt' && tinyasrReady.value) warmTinyAsr();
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

// ---- Nói ra chữ (TinyASR trực tiếp) ----

const sttStarting = ref(false);
const sttListening = ref(false);
const sttFinishing = ref(false);
const sttTranslating = ref(false);
const sttText = ref('');
const sttFrozen = ref('');
const sttPartial = ref('');
const sttLoud = ref<number[]>([]);
const customerLang = computed(() => (props.convKey ? chatTranslatePref(props.convKey).lang : ''));
let sttSession: LiveSession | null = null;
let sttUntap: (() => void) | null = null;
let sttStream: MediaStream | null = null;
let sttBase = '';

function joinDictation(base: string, part: string): string {
  const a = base.trim();
  const b = part.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

async function startDictation(): Promise<void> {
  if (sttStarting.value || sttListening.value) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    return void toast.error('Trình duyệt này không cho dùng micro. Hãy mở bằng địa chỉ https');
  }
  sttStarting.value = true;
  sttBase = sttText.value.trim();
  sttFrozen.value = '';
  sttPartial.value = '';
  sttLoud.value = [];
  try {
    const stream = await navigator.mediaDevices
      .getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      .catch((err: DOMException) => {
        throw new Error(
          err.name === 'NotFoundError'
            ? 'Máy này không có micro'
            : 'Chưa được dùng micro. Bấm ổ khóa cạnh địa chỉ web rồi cho phép Micro'
        );
      });
    if (gone || tab.value !== 'stt') {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    sttStream = stream;
    const session = await openLiveSession({
      onUpdate: (u) => {
        if (gone) return;
        sttFrozen.value = u.frozen;
        sttPartial.value = u.partial;
        sttText.value = joinDictation(sttBase, u.text);
      },
    });
    if (gone || tab.value !== 'stt') {
      session.cancel();
      stream.getTracks().forEach((t) => t.stop());
      sttStream = null;
      return;
    }
    sttSession = session;
    const track = stream.getAudioTracks()[0];
    sttUntap = await tapAudioTrack(track, (pcm, lvl) => {
      sttLoud.value = [...sttLoud.value.slice(-39), lvl];
      sttSession?.push(pcm);
    });
    sttListening.value = true;
  } catch (err) {
    dropDictation();
    if (!gone) toast.error((err as Error).message || 'Không mở được chế độ nói ra chữ');
  } finally {
    sttStarting.value = false;
  }
}

async function stopDictation(): Promise<string> {
  if (!sttListening.value && !sttSession) return sttText.value.trim();
  sttListening.value = false;
  sttFinishing.value = true;
  sttUntap?.();
  sttUntap = null;
  sttStream?.getTracks().forEach((t) => t.stop());
  sttStream = null;
  const session = sttSession;
  sttSession = null;
  try {
    const finalRes = session ? await session.stop() : null;
    const finalPart = finalRes?.text || '';
    const merged = joinDictation(sttBase, finalPart || joinDictation(sttFrozen.value, sttPartial.value));
    sttText.value = merged;
    sttFrozen.value = merged;
    sttPartial.value = '';
    return merged;
  } catch {
    return sttText.value.trim();
  } finally {
    sttFinishing.value = false;
  }
}

function dropDictation(): void {
  sttListening.value = false;
  sttStarting.value = false;
  sttFinishing.value = false;
  sttUntap?.();
  sttUntap = null;
  sttStream?.getTracks().forEach((t) => t.stop());
  sttStream = null;
  sttSession?.cancel();
  sttSession = null;
}

function resetDictation(): void {
  dropDictation();
  sttText.value = '';
  sttFrozen.value = '';
  sttPartial.value = '';
  sttLoud.value = [];
  sttBase = '';
}

async function useDictation(translateToCustomer = false): Promise<void> {
  const out = sttListening.value ? await stopDictation() : sttText.value.trim();
  if (!out || gone) return;
  if (translateToCustomer && customerLang.value) {
    sttTranslating.value = true;
    try {
      const res = await translateMessage({
        text: out,
        targetLang: customerLang.value,
        direction: 'out',
        convKey: props.convKey,
      });
      if (!gone && res.text) {
        emit('text', res.text);
        emit('close');
      }
    } catch (err) {
      if (!gone) toast.error((err as Error).message || 'Không dịch được');
    } finally {
      sttTranslating.value = false;
    }
    return;
  }
  emit('text', out);
  emit('close');
}

// ---- Gửi tin thoại ----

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
  await Promise.all([props.dictateOnly ? Promise.resolve() : checkKorva(), checkTinyAsr()]);
  if (!gone && tab.value === 'ai' && korvaReady.value) warmKorva();
  if (!gone && tab.value === 'stt' && tinyasrReady.value) warmTinyAsr();
});
onBeforeUnmount(() => {
  gone = true;
  dropRecording();
  dropDictation();
  forget();
});
</script>

<template>
  <div
    class="voice-panel flex flex-col overflow-hidden rounded-2xl bg-[#1c2835] text-slate-100 shadow-2xl ring-1 ring-black/30"
    role="dialog"
    :aria-label="dictateOnly ? 'Nói ra chữ' : 'Gửi ghi âm hoặc nói ra chữ'"
    @keydown.esc.stop="emit('close')"
  >
    <div class="flex items-center gap-1 p-2 pb-1.5" role="tablist">
      <button
        v-for="t in tabs"
        :key="t.id"
        type="button"
        role="tab"
        :aria-selected="tab === t.id"
        class="h-8 cursor-pointer rounded-full px-3 text-[13px] font-semibold transition"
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

    <div class="max-h-[48vh] overflow-y-auto px-3.5 pt-1.5 pb-3">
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

      <div v-else-if="tab === 'mic'" class="flex flex-col items-center gap-3 py-2">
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

      <!-- Tab Nói ra chữ -->
      <div v-else class="flex flex-col gap-3 py-1">
        <p v-if="!tinyasr.checked" class="flex items-center gap-2 text-sm text-[#93a3b4]">
          <Loader2 class="h-4 w-4 animate-spin" /> Đang xem bộ nghe
        </p>
        <TinyAsrSetup v-else-if="!tinyasrReady && !sttStarting" @done="warmTinyAsr" />
        <template v-else>
          <div v-if="sttListening" class="flex flex-col items-center gap-2 py-1">
            <div class="flex h-8 items-center gap-[3px]" aria-hidden="true">
              <span
                v-for="(v, i) in sttLoud"
                :key="i"
                class="w-[3px] rounded-full bg-(--chat-tick)"
                :style="{ height: `${3 + v * 28}px` }"
              />
            </div>
            <p class="flex items-center gap-2 text-xs font-semibold text-slate-200" role="status">
              <span class="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
              Đang nghe tiếng Việt... cứ nói tự nhiên
            </p>
          </div>
          <div v-else-if="!sttText" class="flex flex-col items-center gap-2.5 py-2">
            <button
              type="button"
              :disabled="sttStarting"
              class="flex h-16 w-16 cursor-pointer items-center justify-center rounded-full bg-(--chat-accent) text-white transition hover:brightness-110 active:scale-95 disabled:opacity-60"
              aria-label="Bắt đầu nói ra chữ"
              @click="startDictation"
            >
              <Loader2 v-if="sttStarting" class="h-7 w-7 animate-spin" />
              <Mic v-else class="h-7 w-7" />
            </button>
            <p class="text-sm text-[#93a3b4]">
              {{ sttStarting ? 'Đang khởi động bộ nghe...' : 'Bấm micro và nói để nhập chữ' }}
            </p>
          </div>

          <textarea
            v-if="sttListening || sttText"
            v-model="sttText"
            rows="3"
            :readonly="sttListening"
            placeholder="Chữ bạn nói sẽ hiện dần ở đây..."
            aria-label="Văn bản nhận diện từ giọng nói"
            class="w-full resize-none rounded-xl border border-white/10 bg-[#0e1621] px-3 py-2 text-sm leading-5 text-slate-100 outline-none focus:border-(--chat-accent)"
          />
          <p v-if="sttListening && sttPartial" class="text-xs text-[#93a3b4] italic">
            Đang nghe: {{ sttPartial }}
          </p>
        </template>
      </div>

      <div
        v-if="clip && tab !== 'stt'"
        class="voice-preview mt-2 flex items-center justify-center gap-2 rounded-xl bg-black/20 px-3 py-2.5"
      >
        <VoiceBubble
          :key="clip.url"
          :src="clip.url"
          :duration="clip.clip.ms / 1000"
          :wave="clip.clip.wave"
          :autoplay="tab === 'ai' && busy !== 'send'"
          :transcribable="false"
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
      v-if="tab === 'stt' ? sttListening || Boolean(sttText.trim()) : tab === 'ai' ? korvaReady : live || clip"
      class="flex items-center justify-end gap-2 border-t border-black/25 p-2.5"
    >
      <template v-if="tab === 'stt'">
        <button
          v-if="sttText && !sttListening"
          type="button"
          class="pbtn"
          @click="resetDictation"
        >
          <RotateCcw class="h-4 w-4" /> Xoá
        </button>
        <button
          v-if="sttListening"
          type="button"
          class="pbtn"
          @click="stopDictation"
        >
          <Square class="h-3.5 w-3.5 fill-current" /> Dừng nói
        </button>
        <button
          v-else-if="sttText"
          type="button"
          class="pbtn"
          :disabled="sttStarting"
          @click="startDictation"
        >
          <Mic class="h-4 w-4" /> Nói tiếp
        </button>
        <button
          v-if="customerLang"
          type="button"
          class="pbtn"
          :disabled="sttFinishing || sttTranslating || (!sttText.trim() && !sttListening)"
          @click="useDictation(true)"
        >
          <Loader2 v-if="sttTranslating" class="h-4 w-4 animate-spin" />
          <Languages v-else class="h-4 w-4" /> Dịch {{ langShort(customerLang) }} & điền
        </button>
        <button
          type="button"
          class="pbtn is-main"
          :disabled="sttFinishing || sttTranslating || (!sttText.trim() && !sttListening)"
          @click="useDictation(false)"
        >
          <Loader2 v-if="sttFinishing" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" /> Điền vào ô nhắn
        </button>
      </template>
      <template v-else>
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
      </template>
    </div>
  </div>
</template>

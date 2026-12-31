<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Captions,
  Check,
  ChevronDown,
  Copy,
  Languages,
  Loader2,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-vue-next';
import LangPicker from '@/components/voice/LangPicker.vue';
import { durationText } from '@/utils/chatLook';
import {
  chatTranslatePref,
  getCachedTranslation,
  noteCustomerLang,
  translateMessage,
} from '@/utils/translate';
import { isVietnameseCode, langLabel } from '@/utils/voice/languages';
import {
  getCachedTranscript,
  tinyasr,
  tinyasrCanRun,
  transcribeAudioUrl,
} from '@/utils/voice/tinyasr';

/**
 * Tin thoại hoặc bài nhạc nghe ngay trong khung chat, kèm nút chuyển thành chữ đa ngôn ngữ (75 ngôn ngữ)
 * và tự dịch sang tiếng Việt nếu khách nói ngoại ngữ.
 */
const props = withDefaults(
  defineProps<{
    src: string;
    duration?: number;
    /** Sóng âm: mỗi ký tự là một cột, cao 0 tới 31 viết theo hệ 32 */
    wave?: string;
    name?: string;
    autoplay?: boolean;
    /** Ẩn nút chuyển chữ ở các chỗ xem trước không cần thiết */
    transcribable?: boolean;
    /** Mã cuộc trò chuyện để đồng bộ ngôn ngữ khách đã nhận diện */
    convKey?: string;
  }>(),
  { transcribable: true }
);

const audio = ref<HTMLAudioElement | null>(null);
const opened = ref(false);
const playing = ref(false);
const waiting = ref(false);
const failed = ref(false);
const at = ref(0);
const real = ref(0);

const transcript = ref('');
const transcriptLang = ref('');
const translationVi = ref('');
const translating = ref(false);
const showTranscript = ref(false);
const transcribing = ref(false);
const decodeProgress = ref(0);
const statusNote = ref('');
const transcriptError = ref('');
const emptySpeech = ref(false);
const pickingLang = ref(false);
const copied = ref(false);
let copyTimer = 0;

const total = computed(() => props.duration || real.value);
const ratio = computed(() => (total.value ? Math.min(1, at.value / total.value) : 0));
const bars = computed(() =>
  [...(props.wave || '')].map((c) => 3 + Math.round((parseInt(c, 32) / 31) * 17))
);
const canTranscribe = computed(() => props.transcribable && tinyasrCanRun && Boolean(props.src));
const isForeign = computed(
  () => Boolean(transcriptLang.value) && !isVietnameseCode(transcriptLang.value)
);

async function autoTranslateToVi(text: string, sourceLang: string): Promise<void> {
  if (!text || isVietnameseCode(sourceLang)) {
    translationVi.value = '';
    return;
  }
  const cached = getCachedTranslation(text, 'vi', 'in');
  if (cached && cached.provider !== 'same') {
    translationVi.value = cached.text;
    return;
  }
  translating.value = true;
  try {
    const res = await translateMessage({
      text,
      targetLang: 'vi',
      sourceLang,
      direction: 'in',
      convKey: props.convKey,
    });
    if (res.provider !== 'same' && res.text.trim().toLowerCase() !== text.trim().toLowerCase()) {
      translationVi.value = res.text;
    }
  } catch {
    // Không chặn hiển thị nguyên văn nếu dịch tạm lỗi
  } finally {
    translating.value = false;
  }
}

watch(
  () => props.src,
  (src) => {
    const cached = props.transcribable ? getCachedTranscript(src) : null;
    transcript.value = cached?.text || '';
    transcriptLang.value = cached?.lang || '';
    translationVi.value = '';
    showTranscript.value = Boolean(cached?.text);
    transcriptError.value = '';
    emptySpeech.value = false;
    pickingLang.value = false;
    if (cached?.text && cached.lang && !isVietnameseCode(cached.lang)) {
      const vi = getCachedTranslation(cached.text, 'vi', 'in');
      if (vi && vi.provider !== 'same') translationVi.value = vi.text;
    }
  },
  { immediate: true }
);

/** Mở tin thoại khác thì tin đang nghe tự dừng */
const STOP = 'tg-voice-stop';
const onOther = (e: Event): void => {
  if ((e as CustomEvent).detail !== audio.value) audio.value?.pause();
};
window.addEventListener(STOP, onOther);
onBeforeUnmount(() => {
  window.removeEventListener(STOP, onOther);
  window.clearTimeout(copyTimer);
  audio.value?.pause();
});

async function toggle(): Promise<void> {
  const el = audio.value;
  if (!el) return;
  if (!el.paused) return el.pause();
  if (!opened.value) {
    opened.value = true;
    el.src = props.src;
  }
  waiting.value = el.readyState < 3;
  failed.value = false;
  window.dispatchEvent(new CustomEvent(STOP, { detail: el }));
  try {
    await el.play();
  } catch (err) {
    if (!['AbortError', 'NotAllowedError'].includes((err as Error).name)) {
      failed.value = true;
      opened.value = false;
    }
  } finally {
    waiting.value = false;
  }
}

onMounted(() => props.autoplay && void toggle());

function seek(e: MouseEvent): void {
  const el = audio.value;
  if (!el || !opened.value || !total.value) return;
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  el.currentTime = ((e.clientX - box.left) / box.width) * total.value;
  at.value = el.currentTime;
}

async function runTranscribe(force = false, langOverride?: string): Promise<void> {
  if (transcribing.value || !canTranscribe.value) return;
  if (!force && !langOverride && transcript.value) {
    showTranscript.value = !showTranscript.value;
    return;
  }
  pickingLang.value = false;
  transcribing.value = true;
  showTranscript.value = true;
  transcriptError.value = '';
  emptySpeech.value = false;
  decodeProgress.value = 0;
  statusNote.value = '';
  translationVi.value = '';
  const preferredLang = props.convKey ? chatTranslatePref(props.convKey).lang || 'vi' : 'vi';
  try {
    const res = await transcribeAudioUrl(props.src, {
      lang: langOverride || 'auto',
      preferredLang,
      force: force || Boolean(langOverride),
      onProgress: (info) => {
        decodeProgress.value = info.progress;
        if (info.note) statusNote.value = info.note;
        if (info.lang) transcriptLang.value = info.lang;
        if (info.text) transcript.value = info.text;
      },
    });
    transcript.value = res.text;
    transcriptLang.value = res.lang;
    emptySpeech.value = !res.text;
    if (res.text && res.lang && !isVietnameseCode(res.lang)) {
      if (props.convKey) noteCustomerLang(props.convKey, res.lang);
      void autoTranslateToVi(res.text, res.lang);
    }
  } catch (err) {
    transcriptError.value = (err as Error).message || 'Không chuyển chữ được';
  } finally {
    transcribing.value = false;
    statusNote.value = '';
  }
}

function chooseLang(code: string): void {
  void runTranscribe(true, code);
}

async function copyTranscript(): Promise<void> {
  const out = translationVi.value
    ? `${transcript.value}\n\n[Tiếng Việt]: ${translationVi.value}`
    : transcript.value;
  if (!out) return;
  try {
    await navigator.clipboard.writeText(out);
    copied.value = true;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => (copied.value = false), 1500);
  } catch {
    // Bỏ qua
  }
}
</script>

<template>
  <div class="w-60 max-w-full" :class="showTranscript ? 'w-72 sm:w-80' : ''" @click.stop>
    <div class="flex items-center gap-2.5">
      <audio
        ref="audio"
        preload="none"
        @play="playing = true"
        @pause="playing = false"
        @ended="at = 0"
        @timeupdate="at = ($event.target as HTMLAudioElement).currentTime"
        @loadedmetadata="
          real = Number.isFinite(($event.target as HTMLAudioElement).duration)
            ? ($event.target as HTMLAudioElement).duration
            : 0
        "
      />
      <button
        type="button"
        class="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-(--chat-accent) text-white transition hover:brightness-110 active:scale-95"
        :aria-label="playing ? 'Dừng' : 'Nghe'"
        @click="toggle"
      >
        <Loader2 v-if="waiting" class="h-5 w-5 animate-spin" />
        <Pause v-else-if="playing" class="h-5 w-5 fill-current" />
        <Play v-else class="h-5 w-5 translate-x-[1px] fill-current" />
      </button>
      <div class="min-w-0 flex-1">
        <p v-if="name" class="truncate text-[13px] font-medium">{{ name }}</p>
        <div class="flex h-6 cursor-pointer items-center gap-[2px]" @click="seek">
          <template v-if="bars.length">
            <span
              v-for="(h, i) in bars"
              :key="i"
              class="min-w-0 flex-1 rounded-full"
              :class="i / bars.length < ratio ? 'bg-(--chat-tick)' : 'bg-(--chat-tick)/35'"
              :style="{ height: `${h}px` }"
            />
          </template>
          <span v-else class="h-1 w-full overflow-hidden rounded-full bg-(--chat-tick)/30">
            <span class="block h-full bg-(--chat-tick)" :style="{ width: `${ratio * 100}%` }" />
          </span>
        </div>
        <div class="flex items-center justify-between gap-2 text-[11px] leading-none text-white/60">
          <a
            v-if="failed"
            :href="src"
            target="_blank"
            rel="noopener noreferrer"
            class="text-rose-300 underline"
          >
            Không nghe được ở đây, bấm để mở
          </a>
          <span v-else>{{
            at > 0 || total ? durationText(at > 0 ? at : total) : 'Tin thoại'
          }}</span>
          <button
            v-if="canTranscribe"
            type="button"
            class="inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium transition"
            :class="
              showTranscript || transcribing
                ? 'bg-white/15 text-white'
                : 'text-white/75 hover:bg-white/10 hover:text-white'
            "
            :disabled="transcribing"
            :title="transcript ? (showTranscript ? 'Ẩn chữ' : 'Hiện chữ') : 'Chuyển tin thoại thành chữ'"
            @click="runTranscribe(false)"
          >
            <Loader2 v-if="transcribing" class="h-3 w-3 animate-spin" />
            <Captions v-else class="h-3 w-3" />
            <span>{{
              transcribing
                ? decodeProgress > 0
                  ? `${Math.floor(decodeProgress * 100)}%`
                  : 'Đang nghe'
                : transcript && showTranscript
                  ? 'Ẩn chữ'
                  : 'Chữ'
            }}</span>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="showTranscript && (transcribing || transcript || transcriptError || emptySpeech)"
      class="mt-2 mb-3 rounded-xl bg-black/20 px-2.5 py-2 text-[13px] leading-5 text-slate-100 select-text"
    >
      <p
        v-if="transcribing && (statusNote || tinyasr.installing !== null)"
        class="flex items-center gap-1.5 text-xs text-white/75"
      >
        <Loader2 class="h-3.5 w-3.5 shrink-0 animate-spin" />
        <span>
          {{ statusNote || tinyasr.installingNote || 'Đang tải gói ngôn ngữ...' }}
          <template v-if="decodeProgress > 0"> {{ Math.floor(decodeProgress * 100) }}%</template>
        </span>
      </p>
      <p v-else-if="transcriptError" class="flex items-center justify-between gap-2 text-xs text-rose-300">
        <span class="min-w-0 break-words">{{ transcriptError }}</span>
        <button
          type="button"
          class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-white hover:bg-white/20"
          @click="runTranscribe(true)"
        >
          <RotateCcw class="h-3 w-3" /> Thử lại
        </button>
      </p>
      <p v-else-if="emptySpeech" class="text-xs text-white/60 italic">
        Không nghe thấy lời nói trong đoạn này.
      </p>
      <template v-else>
        <p class="whitespace-pre-wrap break-words">{{ transcript || 'Đang chuyển thành chữ...' }}</p>

        <!-- Bản dịch tiếng Việt tự động khi khách nói tiếng nước ngoài -->
        <div
          v-if="isForeign && (translating || translationVi)"
          class="mt-1.5 border-t border-white/10 pt-1.5"
        >
          <p v-if="translating" class="flex items-center gap-1.5 text-[11px] text-white/65">
            <Loader2 class="h-3 w-3 animate-spin" /> Đang dịch sang tiếng Việt...
          </p>
          <template v-else>
            <p class="mb-0.5 flex items-center gap-1 text-[10px] text-(--chat-tick)">
              <Languages class="h-3 w-3" /> Tiếng Việt
            </p>
            <p class="whitespace-pre-wrap break-words text-white">{{ translationVi }}</p>
          </template>
        </div>

        <div
          v-if="transcript && !transcribing"
          class="mt-1.5 flex items-center justify-between gap-2 border-t border-white/10 pt-1 text-[11px] text-white/60"
        >
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-white"
            title="Đổi ngôn ngữ và chuyển chữ lại"
            @click="pickingLang = !pickingLang"
          >
            <span>{{ langLabel(transcriptLang || 'vi') }}</span>
            <ChevronDown class="h-3 w-3" />
          </button>
          <div class="flex items-center gap-1.5">
            <button
              v-if="isForeign && !translationVi && !translating"
              type="button"
              class="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-(--chat-tick) hover:bg-white/10"
              @click="autoTranslateToVi(transcript, transcriptLang)"
            >
              <Languages class="h-3 w-3" /> Dịch Việt
            </button>
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-white"
              @click="copyTranscript"
            >
              <Check v-if="copied" class="h-3 w-3 text-emerald-400" />
              <Copy v-else class="h-3 w-3" />
              {{ copied ? 'Đã chép' : 'Chép' }}
            </button>
          </div>
        </div>

        <div v-if="pickingLang" class="mt-2 rounded-xl bg-black/35 p-2">
          <LangPicker
            :model-value="transcriptLang || 'auto'"
            allow-auto
            @update:model-value="chooseLang"
          />
        </div>
      </template>
    </div>
  </div>
</template>

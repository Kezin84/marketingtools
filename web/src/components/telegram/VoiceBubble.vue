<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Loader2, Pause, Play } from 'lucide-vue-next';
import { durationText } from '@/utils/chatLook';

/** Tin thoại hoặc bài nhạc nghe ngay trong khung chat. */
const props = defineProps<{
  src: string;
  duration?: number;
  /** Sóng âm: mỗi ký tự là một cột, cao 0 tới 31 viết theo hệ 32 */
  wave?: string;
  name?: string;
  autoplay?: boolean;
}>();

const audio = ref<HTMLAudioElement | null>(null);
const opened = ref(false);
const playing = ref(false);
const waiting = ref(false);
const failed = ref(false);
const at = ref(0);
const real = ref(0);

const total = computed(() => props.duration || real.value);
const ratio = computed(() => (total.value ? Math.min(1, at.value / total.value) : 0));
const bars = computed(() =>
  [...(props.wave || '')].map((c) => 3 + Math.round((parseInt(c, 32) / 31) * 17))
);

/** Mở tin thoại khác thì tin đang nghe tự dừng */
const STOP = 'tg-voice-stop';
const onOther = (e: Event): void => {
  if ((e as CustomEvent).detail !== audio.value) audio.value?.pause();
};
window.addEventListener(STOP, onOther);
onBeforeUnmount(() => {
  window.removeEventListener(STOP, onOther);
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
    // NotAllowedError: trình duyệt không cho tự phát, bấm nút là nghe được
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
</script>

<template>
  <div class="flex w-60 max-w-full items-center gap-2.5" @click.stop>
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
      <p class="text-[11px] leading-none text-white/60">
        <a
          v-if="failed"
          :href="src"
          target="_blank"
          rel="noopener noreferrer"
          class="text-rose-300 underline"
        >
          Không nghe được ở đây, bấm để mở
        </a>
        <template v-else>{{
          at > 0 || total ? durationText(at > 0 ? at : total) : 'Tin thoại'
        }}</template>
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  X,
} from 'lucide-vue-next';
import CallAvatar from '@/components/calls/CallAvatar.vue';
import VideoTrack from '@/components/calls/VideoTrack.vue';
import { useCallsStore, type CallSession } from '@/stores/calls';
import { PLATFORM_NAMES } from '@/utils/calls/callApi';

/** Khung đang gọi: điện thoại kín màn hình, máy tính là khung nổi kéo được, thu nhỏ thành một thanh. */
const props = defineProps<{ session: CallSession }>();
const store = useCallsStore();

const now = ref(Date.now());
const clock = window.setInterval(() => (now.value = Date.now()), 500);
onBeforeUnmount(() => window.clearInterval(clock));

const call = computed(() => props.session.call);
const ended = computed(() => call.value.phase === 'ended');
const timeOf = (seconds: number): string => {
  const s = Math.max(0, seconds);
  const two = (n: number): string => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
};

const status = computed(() => {
  const { talkAt, link, seconds } = props.session;
  const { phase, end, note, out } = call.value;
  if (phase === 'ended') {
    if (note) return note;
    if (end === 'missed') return 'Không trả lời';
    if (end === 'busy') return 'Máy bận hoặc từ chối';
    if (end === 'declined') return 'Đã từ chối';
    if (end === 'elsewhere') return 'Đã nghe ở máy khác';
    return seconds ? `Đã kết thúc, ${timeOf(seconds)}` : 'Đã kết thúc';
  }
  if (talkAt) {
    return link === 'lost'
      ? 'Mạng yếu, đang nối lại...'
      : timeOf(Math.floor((now.value - talkAt) / 1000));
  }
  if (phase === 'calling') return 'Đang gọi...';
  if (phase === 'ringing' && out) return 'Đang đổ chuông...';
  return 'Đang nối máy...';
});

const myVideo = computed(() =>
  props.session.camera ? new MediaStream([props.session.camera]) : null
);
const hasVideo = computed(() => Boolean(props.session.theirVideo || myVideo.value));
/** Điện thoại mới có hai camera */
const twoCameras = window.matchMedia('(pointer: coarse)').matches;

const wide = ref(false);
watch(hasVideo, (on) => {
  if (!on) wide.value = false;
});

/** Kéo khung ở máy tính, không cho ra khỏi màn hình */
const box = ref<HTMLElement | null>(null);
const moved = ref({ x: 0, y: 0 });
let drag: { x: number; y: number; rect: DOMRect; from: { x: number; y: number } } | null = null;
function onDown(ev: PointerEvent): void {
  if (wide.value || !box.value || !window.matchMedia('(min-width: 640px)').matches) return;
  if ((ev.target as HTMLElement).closest('button')) return;
  drag = {
    x: ev.clientX,
    y: ev.clientY,
    rect: box.value.getBoundingClientRect(),
    from: { ...moved.value },
  };
  (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
}
function onMove(ev: PointerEvent): void {
  if (!drag) return;
  const { rect } = drag;
  const dx = Math.min(
    Math.max(ev.clientX - drag.x, 8 - rect.left),
    window.innerWidth - 8 - rect.right
  );
  const dy = Math.min(
    Math.max(ev.clientY - drag.y, 8 - rect.top),
    window.innerHeight - 8 - rect.bottom
  );
  moved.value = { x: drag.from.x + dx, y: drag.from.y + dy };
}
// Khung đổi cỡ khi có hình thì về chỗ cũ, không để lọt ra ngoài
watch(hasVideo, () => (moved.value = { x: 0, y: 0 }));

const round =
  'flex h-13 w-13 cursor-pointer items-center justify-center rounded-full transition active:scale-95 disabled:opacity-40';
const plain = 'bg-white/15 text-white hover:bg-white/25';
const lit = 'bg-white text-slate-900 hover:bg-slate-200';
const corner =
  'flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/25 text-slate-200 transition hover:bg-black/45 hover:text-white';
</script>

<template>
  <!-- Thu nhỏ: một thanh ngay dưới đầu khung chat, không che nút nào -->
  <div
    v-if="store.small"
    :data-chat="call.platform"
    class="pointer-events-auto fixed top-[calc(env(safe-area-inset-top)+66px)] right-3 z-[75] flex max-w-[calc(100vw-1.5rem)] sm:top-[72px] sm:right-6 items-center gap-1 rounded-full bg-[#1f8a4c] py-1 pr-1 pl-1.5 text-sm text-white shadow-xl shadow-black/50"
    :class="ended ? 'bg-slate-700' : ''"
  >
    <button
      type="button"
      class="flex min-w-0 cursor-pointer items-center gap-2 rounded-full pr-2 text-left"
      title="Mở lại khung gọi"
      @click="store.small = false"
    >
      <CallAvatar :call="call" :size="28" />
      <span class="truncate font-semibold">{{ call.name }}</span>
      <span class="shrink-0 tabular-nums">{{ status }}</span>
    </button>
    <button
      v-if="!ended"
      type="button"
      class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#e53935] hover:bg-[#ef4b47]"
      aria-label="Tắt máy"
      title="Tắt máy"
      @click="store.hangUp()"
    >
      <PhoneOff class="h-4 w-4" />
    </button>
  </div>

  <section
    v-else
    ref="box"
    role="dialog"
    :aria-label="`Cuộc gọi với ${call.name}`"
    :data-chat="call.platform"
    class="pointer-events-auto fixed z-[75] flex flex-col overflow-hidden bg-[#0e1621] text-white shadow-2xl shadow-black/60"
    :class="
      wide
        ? 'inset-0'
        : [
            'inset-0 sm:inset-auto sm:top-[72px] sm:right-6 sm:rounded-3xl sm:border sm:border-white/10',
            hasVideo
              ? 'sm:h-[min(620px,calc(100dvh-96px))] sm:w-[min(860px,calc(100vw-3rem))]'
              : 'sm:h-[440px] sm:w-[340px]',
          ]
    "
    :style="wide || (!moved.x && !moved.y) ? undefined : { translate: `${moved.x}px ${moved.y}px` }"
  >
    <VideoTrack
      v-if="session.theirVideo"
      :stream="session.theirVideo"
      class="absolute inset-0 h-full w-full bg-black object-contain"
    />
    <div
      v-else
      class="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,color-mix(in_srgb,var(--chat-accent)_45%,#17212b),#0e1621_75%)]"
      aria-hidden="true"
    />

    <!-- Tên, giờ, nút thu nhỏ. Nắm vào đây để kéo khung -->
    <div
      class="relative flex shrink-0 touch-none items-start gap-2 p-3 pt-[calc(env(safe-area-inset-top)+12px)] sm:cursor-move sm:pt-3"
      :class="session.theirVideo ? 'bg-gradient-to-b from-black/70 to-transparent pb-8' : ''"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="drag = null"
      @pointercancel="drag = null"
    >
      <div v-if="session.theirVideo" class="min-w-0 flex-1 px-1">
        <p class="truncate font-bold">{{ call.name }}</p>
        <p class="text-[13px] text-slate-200 tabular-nums" aria-live="polite">{{ status }}</p>
      </div>
      <p v-else class="min-w-0 flex-1 truncate px-1 pt-2 text-xs text-slate-300">
        {{ PLATFORM_NAMES[call.platform] }}, gọi bằng nick
        <b class="font-semibold text-(--chat-tick)">{{ call.nick }}</b>
      </p>
      <button
        v-if="hasVideo"
        type="button"
        :class="[corner, 'max-sm:hidden']"
        :title="wide ? 'Thu lại' : 'Phóng to'"
        :aria-label="wide ? 'Thu lại' : 'Phóng to'"
        @click="wide = !wide"
      >
        <component :is="wide ? Minimize2 : Maximize2" class="h-4 w-4" />
      </button>
      <button
        v-if="ended"
        type="button"
        :class="corner"
        title="Đóng"
        aria-label="Đóng"
        @click="store.dismiss()"
      >
        <X class="h-4.5 w-4.5" />
      </button>
      <button
        v-else
        type="button"
        :class="corner"
        title="Thu nhỏ để nhắn tin tiếp"
        aria-label="Thu nhỏ"
        @click="store.small = true"
      >
        <Minus class="h-4.5 w-4.5" />
      </button>
    </div>

    <div
      v-if="!session.theirVideo"
      class="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 pb-6 text-center"
    >
      <CallAvatar :call="call" :size="112" />
      <p class="line-clamp-2 max-w-full text-xl font-bold break-words">{{ call.name }}</p>
      <p
        class="text-[15px] tabular-nums"
        :class="ended && call.note ? 'text-amber-200' : 'text-slate-300'"
        aria-live="polite"
      >
        {{ status }}
      </p>
    </div>
    <div v-else class="flex-1" />

    <VideoTrack
      v-if="myVideo"
      :stream="myVideo"
      :mirrored="session.facing === 'user'"
      class="absolute right-3 bottom-28 h-36 w-24 rounded-2xl bg-black object-cover shadow-lg ring-1 shadow-black/50 ring-white/20 sm:h-28 sm:w-44"
    />

    <p
      v-if="session.theirMuted && !ended"
      class="relative mx-auto mb-3 flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1 text-xs"
    >
      <MicOff class="h-3.5 w-3.5" /> {{ call.name }} đang tắt micro
    </p>

    <div
      v-if="ended && call.needsConsent"
      class="relative flex shrink-0 flex-col items-center gap-2 px-6 pt-1 pb-[calc(env(safe-area-inset-bottom)+24px)] text-center sm:pb-6"
    >
      <button
        type="button"
        class="h-11 w-full max-w-72 cursor-pointer rounded-full bg-[#1f8a4c] font-semibold text-white transition hover:bg-[#259a56] disabled:opacity-60"
        :disabled="store.asking"
        @click="store.askConsent()"
      >
        {{ store.asking ? 'Đang gửi...' : 'Gửi lời xin phép gọi' }}
      </button>
      <p class="text-xs text-slate-300">Khách nhận một tin có nút Đồng ý, gọi được trong 7 ngày.</p>
    </div>

    <div
      v-if="!ended"
      class="relative flex shrink-0 items-center justify-center gap-4 p-4 pb-[calc(env(safe-area-inset-bottom)+20px)] sm:pb-5"
      :class="session.theirVideo ? 'bg-gradient-to-t from-black/70 to-transparent' : ''"
    >
      <button
        type="button"
        :class="[round, session.muted ? lit : plain]"
        :title="session.muted ? 'Bật micro' : 'Tắt micro'"
        :aria-label="session.muted ? 'Bật micro' : 'Tắt micro'"
        :aria-pressed="session.muted"
        @click="store.toggleMute()"
      >
        <component :is="session.muted ? MicOff : Mic" class="h-5.5 w-5.5" />
      </button>
      <button
        v-if="store.hasCameraButton"
        type="button"
        :class="[round, session.camera ? lit : plain]"
        :title="session.camera ? 'Tắt camera' : 'Bật camera'"
        :aria-label="session.camera ? 'Tắt camera' : 'Bật camera'"
        :aria-pressed="Boolean(session.camera)"
        @click="store.toggleCamera()"
      >
        <component :is="session.camera ? Video : VideoOff" class="h-5.5 w-5.5" />
      </button>
      <button
        v-if="session.camera && twoCameras"
        type="button"
        :class="[round, plain]"
        title="Đổi camera trước, sau"
        aria-label="Đổi camera trước, sau"
        @click="store.flipCamera()"
      >
        <SwitchCamera class="h-5.5 w-5.5" />
      </button>
      <button
        type="button"
        :class="[round, 'bg-[#e53935] text-white hover:bg-[#ef4b47]']"
        title="Tắt máy"
        aria-label="Tắt máy"
        @click="store.hangUp()"
      >
        <PhoneOff class="h-5.5 w-5.5" />
      </button>
    </div>
  </section>
</template>

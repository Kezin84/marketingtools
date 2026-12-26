import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Nhỏ hơn ngưỡng coi là đang xem tin cũ, để lúc đang trượt không bị hiểu nhầm */
const MAX_GLIDE_PX = 120;
const AWAY_PX = 160;
/** Nhiều tin về một lúc là đang tải bù, không cần hiệu ứng */
const MAX_ARRIVALS = 5;

function play(el: HTMLElement | null, from: Keyframe, duration: number): Animation | null {
  if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  return el.animate([from, { opacity: 1, transform: 'none' }], { duration, easing: EASE });
}

/** Có tin mới ở dưới: phần tin cũ trượt lên thay vì nhảy */
export function glideUp(el: HTMLElement | null, distance: number): Animation | null {
  if (distance <= 0) return null;
  return play(el, { transform: `translateY(${Math.min(distance, MAX_GLIDE_PX)}px)` }, 240);
}

/** Vừa mở một cuộc trò chuyện */
export const fadeIn = (el: HTMLElement | null): Animation | null =>
  play(el, { opacity: 0, transform: 'translateY(6px)' }, 180);

/** Đưa một tin vào giữa khung và nháy nền để dễ thấy */
export function jumpToMessage(scroller: HTMLElement | null, id: string): void {
  const el = scroller?.querySelector<HTMLElement>(`[data-msg="${CSS.escape(id)}"]`);
  if (!scroller || !el) return;
  const box = el.getBoundingClientRect();
  const gap = (scroller.clientHeight - box.height) / 2;
  const top = scroller.scrollTop + box.top - scroller.getBoundingClientRect().top - gap;
  scroller.scrollTo({ top, behavior: 'smooth' });
  el.animate([{ backgroundColor: 'rgb(245 158 11 / 0.3)' }, { backgroundColor: 'transparent' }], {
    duration: 2000,
    easing: 'ease-in',
  });
}

/** Những tin vừa tới ở cuối khung chat đang mở, không tính tin tải lúc mở hay kéo thêm tin cũ */
export function useArrivals(chat: () => string, keys: () => string[]) {
  const arrived = shallowRef(new Set<string>());
  let known = new Set<string>();

  watch(
    [chat, keys] as const,
    ([now, list], [before]) => {
      if (now !== before) arrived.value = new Set();
      else {
        const last = list.map((k) => known.has(k)).lastIndexOf(true);
        const fresh = last >= 0 ? list.slice(last + 1) : [];
        if (fresh.length > 0 && fresh.length <= MAX_ARRIVALS) {
          arrived.value = new Set([...arrived.value, ...fresh]);
        }
      }
      known = new Set(list);
    },
    { immediate: true }
  );
  return (key: string): boolean => arrived.value.has(key);
}

/** Cuộn khung chat: luôn bám tin cuối, trừ khi đang kéo lên xem tin cũ */
export function useChatScroll(options: {
  chat: () => string;
  /** Khóa của tin cuối */
  last: () => string | undefined;
  /** Tin cuối là của mình thì luôn cuộn xuống */
  mine: () => boolean;
}) {
  const scroller = ref<HTMLElement | null>(null);
  const content = ref<HTMLElement | null>(null);
  const awayFromBottom = ref(false);
  let motion: Animation | null = null;

  function onScroll(): void {
    const el = scroller.value;
    awayFromBottom.value = Boolean(el && el.scrollHeight - el.scrollTop - el.clientHeight > AWAY_PX);
  }
  function jumpToBottom(): void {
    // Đang trượt dở thì chiều cao đo được bị lệch
    motion?.finish();
    motion = null;
    if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight;
    onScroll();
  }
  function scrollToBottom(): void {
    scroller.value?.scrollTo({ top: scroller.value.scrollHeight, behavior: 'smooth' });
  }
  /** Ảnh tải xong hoặc ô nhập cao lên thì vẫn giữ ở tin cuối */
  function stick(): void {
    if (!awayFromBottom.value && motion?.playState !== 'running') jumpToBottom();
  }
  function run(animation: Animation | null): void {
    motion = animation;
    if (animation) animation.onfinish = stick;
  }

  watch(
    [options.chat, options.last] as const,
    async ([chat, last], [oldChat, oldLast]) => {
      const opened = chat !== oldChat || !oldLast;
      const follow = opened || !awayFromBottom.value || options.mine();
      const before = scroller.value?.scrollTop || 0;
      await nextTick();
      if (!follow) return;
      jumpToBottom();
      if (!last) return;
      run(
        opened
          ? fadeIn(content.value)
          : glideUp(content.value, (scroller.value?.scrollTop || 0) - before)
      );
    }
  );

  const observer = new ResizeObserver(stick);
  watch([scroller, content], (now) => {
    observer.disconnect();
    for (const el of now) if (el) observer.observe(el);
  });
  onMounted(() => {
    jumpToBottom();
    if (options.last()) run(fadeIn(content.value));
  });
  onBeforeUnmount(() => observer.disconnect());

  return { scroller, content, awayFromBottom, onScroll, scrollToBottom };
}

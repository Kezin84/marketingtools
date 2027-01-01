import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue';

type Spot = { x: number; y: number };

/**
 * Khung màn hình điều khiển từ xa: bàn phím che bớt thì thu lại, bấm Xoay ngang thì quay cả khung,
 * giữ màn hình điện thoại sáng trong lúc dùng.
 */
export function useRemoteFrame(typing: Ref<boolean>) {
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
      ? {
          width: `${h}px`,
          height: `${w}px`,
          transform: `translate(${w}px, ${top}px) rotate(90deg)`,
        }
      : { width: `${w}px`, height: `${h}px`, transform: `translateY(${top}px)` };
  });
  const toLocal = (e: { clientX: number; clientY: number }): Spot =>
    spin.value
      ? { x: e.clientY - screen.value.top, y: screen.value.w - e.clientX }
      : { x: e.clientX, y: e.clientY - screen.value.top };

  let lock: { release: () => Promise<void> } | null = null;
  async function stayAwake(): Promise<void> {
    if (document.hidden) return;
    lock = (await navigator.wakeLock?.request('screen').catch(() => null)) || null;
  }
  onMounted(() => {
    measure();
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    document.addEventListener('visibilitychange', stayAwake);
    void stayAwake();
  });
  onBeforeUnmount(() => {
    window.visualViewport?.removeEventListener('resize', measure);
    window.visualViewport?.removeEventListener('scroll', measure);
    window.removeEventListener('resize', measure);
    document.removeEventListener('visibilitychange', stayAwake);
    void lock?.release().catch(() => undefined);
  });
  return { turned, screen, spin, tight, wide, frameStyle, toLocal };
}

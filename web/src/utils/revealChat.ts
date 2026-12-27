import { nextTick, shallowRef, watch, type Ref } from 'vue';
import type { CrmPlatform } from '@/utils/crmTarget';

/** Cuộc trò chuyện vừa bấm ở bảng Tin mới, cột tin nhắn sẽ nhảy tới đúng dòng của nó */
interface Target {
  platform: CrmPlatform;
  account: string;
  chat: string;
}
const target = shallowRef<Target | null>(null);

export function revealChat({ platform, account, chat }: Target): void {
  target.value = { platform, account, chat };
}

/** Đưa dòng đang chọn vào giữa cột, đang thấy đủ thì đứng yên */
function centerPicked(box: HTMLElement): void {
  const row = box.querySelector('.side-row.is-on');
  if (!row) return;
  const at = row.getBoundingClientRect();
  const area = box.getBoundingClientRect();
  if (at.top >= area.top && at.bottom <= area.bottom) return;
  box.scrollTop += at.top - area.top - (area.height - at.height) / 2;
}

/** Dùng ở từng cột tin nhắn, box là khung cuộn */
export function useRevealChat(
  box: Ref<HTMLElement | null>,
  list: {
    platforms: CrmPlatform[];
    /** Bỏ các bộ lọc đang che mất dòng này */
    show: (t: Target) => void;
    /** Cuộc này đã mở và đã nằm trong danh sách */
    ready: (t: Target) => boolean;
    /** Danh sách hiện dần thì hiện thêm cho tới dòng này */
    grow?: (t: Target) => void;
  }
): void {
  const mine = (): Target | null =>
    target.value && list.platforms.includes(target.value.platform) ? target.value : null;
  watch(mine, (t) => t && list.show(t), { immediate: true });
  watch(
    () => {
      const t = mine();
      return t && box.value && list.ready(t) ? t : null;
    },
    async (t) => {
      if (!t) return;
      target.value = null;
      list.grow?.(t);
      await nextTick();
      if (box.value) centerPicked(box.value);
    },
    { immediate: true, flush: 'post' }
  );
}

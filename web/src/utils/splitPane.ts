import { inject, type InjectionKey, type Ref } from 'vue';
import type { MediaAttachment } from '@/types';
import type { CrmPlatform } from '@/utils/crmTarget';

/** Khung chat nằm trong một ô của trang chia màn hình thì biết thêm những thứ này */
export interface PaneContext {
  platform: CrmPlatform;
  /** Ô thứ mấy, tính từ 0 */
  index: Ref<number>;
  /** Đang được chọn: chỉ ô này tính là đã xem, nhận phím tắt và hiện hồ sơ khách */
  selected: Ref<boolean>;
  /** Hiện hai nút trả lời AI và trả lời tự động */
  showAuto: Ref<boolean>;
  /** Ô hẹp đang mở phần nút phụ */
  more: Ref<boolean>;
  /** Vừa được chọn bởi chính cú bấm này */
  justPicked: () => boolean;
  /** Điện thoại: quay lại danh sách */
  back: () => void;
  /** Mở một cuộc Telegram khác vào ô này */
  openTelegram: (account: string, chat: string, name: string) => void;
  /** Kho tin của nền tảng, và bản riêng của ô này */
  base: object;
  view: object;
}

/** Ô hẹp hơn mức này thì cất bớt nút, thấp hơn mức này thì cất hai nút trả lời AI */
export const NARROW_PANE = 600;
export const SHORT_PANE = 420;
/** Hẹp hơn mức này thì chỉ còn đủ chỗ cho tên khách và vài nút */
export const TINY_PANE = 340;

export const PANE: InjectionKey<PaneContext> = Symbol('split-pane');

/** null = đang ở trang tin nhắn bình thường */
export const usePane = (): PaneContext | null => inject(PANE, null);

/** Trong ô thì trả về kho tin của riêng ô, ở trang tin nhắn thì giữ nguyên */
export function usePaneStore<T extends object>(store: T): T {
  const pane = usePane();
  return pane?.base === store ? (pane.view as T) : store;
}

/** Kho chung, nhưng phần đang mở (tin, tin đang trả lời...) lấy của riêng ô */
export function overlayStore<T extends object>(store: T, own: object): T {
  return new Proxy(store, {
    get: (base, key) => Reflect.get(key in own ? own : base, key),
    set: (base, key, value) => Reflect.set(key in own ? own : base, key, value),
  });
}

/** Chữ và tệp đang soạn dở ở khung Telegram, giữ lại khi đổi màn hoặc đóng ô */
export const paneDrafts = new Map<string, { html: string; files: MediaAttachment[] }>();
/** Lần cuối tải tin từ Telegram của từng cuộc, để đổi màn qua lại không tải lại */
export const paneFetchedAt = new Map<string, number>();

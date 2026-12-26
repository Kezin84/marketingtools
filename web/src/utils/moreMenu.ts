import type { Component } from 'vue';

/** Một dòng trong nút ba chấm */
export interface MoreItem {
  label: string;
  icon: Component;
  /** Mở trang khác, không có thì chạy `run` */
  to?: string;
  run?: () => void;
  disabled?: boolean;
  /** Đang bật */
  on?: boolean;
  title?: string;
}

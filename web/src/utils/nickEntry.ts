import type { AccountDoc } from '@/types';

/** Một nick trong trang Nick, giống nhau ở mọi nền tảng */
export interface NickEntry {
  id: string;
  name: string;
  sub: string;
  subTone: 'dim' | 'wait' | 'bad' | 'good';
  right?: string;
  live: boolean;
  /** Đang tắt hoặc hỏng: ảnh mờ đi */
  off: boolean;
  /** Chữ để ô tìm dò thêm: mã số, ghi chú, proxy */
  find?: string;
  src?: string;
  /** Nick Telegram lấy ảnh theo cách khác */
  acc?: Pick<AccountDoc, 'id' | 'hasPhoto' | 'color'>;
}

/** Nhãn màu cạnh ảnh đại diện lớn */
export interface NickMark {
  label: string;
  tone: 'good' | 'main' | 'wait' | 'bad' | 'mute';
  title?: string;
}

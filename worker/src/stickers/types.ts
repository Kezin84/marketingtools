import type { InboxNickSource } from './files';

/** Nhãn dán và GIF của các nền tảng ngoài Telegram. Web gọi chung một kiểu, mỗi nền tảng một nguồn. */

export const PLATFORMS = ['zalo', 'messenger', 'instagram', 'whatsapp', 'page', 'threads'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Nick hoặc Trang đang chat, web gửi lên dạng "zalo:mã" */
export interface Scope {
  platform: Platform;
  id: string;
}

export interface StickerView {
  id: string;
  /** Mã bộ, rỗng khi không rõ hoặc là GIF */
  set: string;
  /** Icon đi kèm, chỉ khi nền tảng cho biết */
  alt: string;
  /** Chữ mô tả hình */
  label?: string;
  format: 'image' | 'mp4' | 'lottie';
  w: number;
  h: number;
  thumb: boolean;
  premium: false;
}

/** Nhãn dán của Messenger, Instagram, WhatsApp: gửi kèm các mã này thì bên kia thấy đúng là nhãn dán */
export interface BridgedSticker {
  network: string;
  id: string;
  pack: string;
  emoji?: string;
}

/** Lấy hình ở đâu và gửi đi thế nào */
export interface Source {
  /** Bản đã chép về data/stickers */
  saved?: string;
  url?: string;
  /** Bản nhẹ để xem trước */
  preview?: string;
  /** Cùng GIF này ở dạng video, WhatsApp chỉ nhận dạng này */
  mp4?: string;
  media?: InboxNickSource;
  telegram?: { account: string; doc: string };
  zalo?: { id: number; cateId: number; type: number };
  bridged?: BridgedSticker;
}

export interface Known extends StickerView {
  gif?: boolean;
  from: Source;
}

export interface PackView {
  set: string;
  name: string;
  title: string;
  /** 0 = chưa rõ */
  count: number;
  kind: 'sticker';
  installed: boolean;
  covers: StickerView[];
}

export interface Pack {
  set: string;
  title: string;
  count: number;
  icon?: Source;
  /** Vài hình đầu để xem trước */
  covers?: Known[];
}

/** Chỉ tới một hình: mã, kèm nơi tìm lại khi worker đã quên */
export interface ItemRef {
  id: string;
  set: string;
  chat: string;
  msg: string;
  /** Ảnh trong tin của Trang */
  url: string;
}

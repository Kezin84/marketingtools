import { Api } from 'teleproto';

/** Thông tin tệp kèm trong tin nhắn, đủ để web vẽ khung trước khi tải tệp. */
export interface MessageMediaInfo {
  kind: 'photo' | 'sticker' | 'gif' | 'round' | 'video' | 'voice' | 'audio' | 'file';
  docId?: string;
  w?: number;
  h?: number;
  duration?: number;
  size?: number;
  name?: string;
  mime?: string;
  /** Có ảnh nhỏ để xem trước */
  thumb?: boolean;
  /** Sóng âm: mỗi ký tự là một cột, cao 0 tới 31 viết theo hệ 32 */
  wave?: string;
  /** Nhãn dán: icon đi kèm và mã bộ */
  alt?: string;
  set?: string;
}

const WAVE_BARS = 40;

/** Telegram gói mỗi cột sóng âm trong 5 bit, tối đa 100 cột */
export function unpackWaveform(bytes: Uint8Array): string {
  const count = Math.floor((bytes.length * 8) / 5);
  if (count === 0) return '';
  const at = (i: number): number => {
    const bit = i * 5;
    const pair = bytes[bit >> 3] | ((bytes[(bit >> 3) + 1] || 0) << 8);
    return (pair >> (bit & 7)) & 31;
  };
  const bars = Math.min(WAVE_BARS, count);
  let out = '';
  for (let b = 0; b < bars; b++) {
    const end = Math.max(Math.floor(((b + 1) * count) / bars), Math.floor((b * count) / bars) + 1);
    let top = 0;
    for (let i = Math.floor((b * count) / bars); i < end; i++) top = Math.max(top, at(i));
    out += top.toString(32);
  }
  return out;
}

/** Mã bộ nhãn dán gồm số bộ và khóa, vì Telegram cần cả hai để mở bộ */
export const stickerSetKey = (set?: Api.TypeInputStickerSet): string =>
  set instanceof Api.InputStickerSetID ? `${set.id}.${set.accessHash}` : '';

/** Ảnh nhỏ lớn nhất của tệp, bỏ các bản chỉ là nét vẽ hoặc ảnh mờ */
export function documentThumb(
  doc: Api.Document
): Api.PhotoSize | Api.PhotoCachedSize | Api.PhotoSizeProgressive | null {
  let best: Api.PhotoSize | Api.PhotoCachedSize | Api.PhotoSizeProgressive | null = null;
  for (const t of doc.thumbs || []) {
    if (
      t instanceof Api.PhotoSize ||
      t instanceof Api.PhotoCachedSize ||
      t instanceof Api.PhotoSizeProgressive
    ) {
      if (!best || t.w > best.w) best = t;
    }
  }
  return best;
}

export function describeDocument(doc: Api.Document): MessageMediaInfo {
  const info: MessageMediaInfo = {
    kind: 'file',
    docId: String(doc.id),
    size: Number(doc.size),
    mime: doc.mimeType || '',
  };
  let animated = doc.mimeType === 'image/gif';
  for (const a of doc.attributes || []) {
    if (a instanceof Api.DocumentAttributeSticker) {
      info.kind = 'sticker';
      if (a.alt) info.alt = a.alt;
      const set = stickerSetKey(a.stickerset);
      if (set) info.set = set;
    } else if (a instanceof Api.DocumentAttributeVideo) {
      if (info.kind === 'file') info.kind = a.roundMessage ? 'round' : 'video';
      info.duration = Math.round(a.duration);
      info.w = a.w;
      info.h = a.h;
    } else if (a instanceof Api.DocumentAttributeAudio) {
      info.kind = a.voice ? 'voice' : 'audio';
      info.duration = a.duration;
      const name = [a.performer, a.title].filter(Boolean).join(' - ');
      if (name) info.name = name;
      const wave = a.waveform ? unpackWaveform(a.waveform) : '';
      if (wave) info.wave = wave;
    } else if (a instanceof Api.DocumentAttributeImageSize) {
      info.w = a.w;
      info.h = a.h;
    } else if (a instanceof Api.DocumentAttributeFilename) {
      if (!info.name) info.name = a.fileName;
    } else if (a instanceof Api.DocumentAttributeAnimated) {
      animated = true;
    }
  }
  if (animated && (info.kind === 'video' || info.kind === 'file')) info.kind = 'gif';
  if (documentThumb(doc)) info.thumb = true;
  return info;
}

export function describeMedia(media?: Api.TypeMessageMedia): MessageMediaInfo | null {
  if (media instanceof Api.MessageMediaPhoto && media.photo instanceof Api.Photo) {
    let w = 0;
    let h = 0;
    for (const s of media.photo.sizes) {
      if ('w' in s && s.w > w) {
        w = s.w;
        h = s.h;
      }
    }
    return { kind: 'photo', ...(w && h ? { w, h } : {}) };
  }
  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    return describeDocument(media.document);
  }
  return null;
}

/** Trường `media` của tin nhắn, bỏ hẳn khi tin không có tệp */
export function mediaField(media?: Api.TypeMessageMedia): { media?: MessageMediaInfo } {
  const info = describeMedia(media);
  return info ? { media: info } : {};
}

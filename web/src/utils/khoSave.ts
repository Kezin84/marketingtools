import type { MediaAttachment } from '@/types';
import { callWorker, WorkerOutdatedError } from '@/utils/facebookApi';
import { dropUpload, startUploads, startVoice, uploaded } from '@/utils/uploads';
import { makeClip, readSound, type VoiceClip, type VoiceFormat } from '@/utils/voice/clip';

/** Lấy tệp của một tin nhắn về để cất vào Kho nội dung. */
export interface ChatFile {
  url: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'file';
  size?: number;
  /** Trình duyệt không được đọc thẳng thì nhờ điện thoại tải: đường gọi và thông tin gửi kèm */
  phone?: [path: string, body: Record<string, unknown>];
}

const MAX_BYTES = 50 * 1024 * 1024;
const TYPES = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mp4', file: '' };
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
};

async function store(start: () => MediaAttachment): Promise<MediaAttachment> {
  const temp = start();
  try {
    return await uploaded(temp);
  } finally {
    dropUpload(temp.id);
  }
}
export const storeVoice = (clip: VoiceClip): Promise<MediaAttachment> =>
  store(() => startVoice(clip));

async function viaPhone([path, body]: NonNullable<ChatFile['phone']>): Promise<MediaAttachment> {
  try {
    const kept = await callWorker<MediaAttachment | null>(path, body);
    if (kept?.filename) return kept;
  } catch (err) {
    throw err instanceof WorkerOutdatedError
      ? new Error('Cần cài gói mới trên điện thoại mới lấy được tệp của tin này')
      : err;
  }
  throw new Error('Tin này không có tệp');
}

export async function keepChatFile(file: ChatFile, uploadUrl: (name: string) => string) {
  if ((file.size || 0) > MAX_BYTES) throw new Error('Kho chỉ cất được tệp tối đa 50 MB');
  let res = await fetch(file.url, { referrerPolicy: 'no-referrer' }).catch(() => null);
  if (!res?.ok) {
    if (!file.phone) throw new Error('Không tải được tệp của tin này');
    const kept = await viaPhone(file.phone);
    // Ghi âm còn phải đọc ra để biết dài bao lâu
    if (file.kind !== 'audio') return kept;
    res = await fetch(uploadUrl(kept.filename));
    if (!res.ok) throw new Error('Không tải được tệp của tin này');
  }
  const blob = await res.blob();
  if (file.kind === 'audio') return storeVoice(await makeClip(await readSound(blob), 'm4a'));
  const type =
    TYPES[file.kind] && !blob.type.startsWith(`${file.kind}/`) ? TYPES[file.kind] : blob.type;
  const name = /\.\w{2,5}$/.test(file.name)
    ? file.name
    : `${file.name || (file.kind === 'video' ? 'video' : 'anh')}${EXTENSIONS[type] || ''}`;
  return store(() => startUploads([new File([blob], name, { type })])[0]);
}

/** Ghi âm trong kho, đổi sang đúng dạng nền tảng đang chat cần */
export async function voiceFromKho(
  att: MediaAttachment,
  url: string,
  format: VoiceFormat
): Promise<VoiceClip> {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw new Error('Không lấy được ghi âm này từ điện thoại');
  const blob = await res.blob();
  const isOgg = /ogg|opus/.test(att.mimeType) || /\.ogg$/i.test(att.filename);
  if (isOgg === (format === 'ogg') && att.voice) {
    return { file: new File([blob], att.originalName, { type: att.mimeType }), ...att.voice };
  }
  return makeClip(await readSound(blob), format);
}

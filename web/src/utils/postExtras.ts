import type { MediaAttachment } from '@/types';
import type { PostExtras, UploadedFile } from '@/utils/facebookApi';

/** Ảnh trong bài đang soạn. original = bản trước khi sửa, để lấy lại được. */
export type DraftFile = MediaAttachment & { alt?: string; original?: MediaAttachment };

export const emptyExtras = (): PostExtras => ({ tags: [], place: null, feeling: '' });

export const toUploaded = (f: DraftFile): UploadedFile => ({
  filename: f.filename,
  mimeType: f.mimeType,
  name: f.originalName,
  ...(f.alt?.trim() ? { alt: f.alt.trim() } : {}),
});

/** Mã lấy từ bảng cảm xúc trong tài liệu Graph API của Facebook */
export const FEELINGS: Array<{ id: string; emoji: string; label: string }> = [
  { id: '528297480516636', emoji: '😀', label: 'hạnh phúc' },
  { id: '123103951186111', emoji: '🥰', label: 'được yêu' },
  { id: '308167675961412', emoji: '🤩', label: 'hào hứng' },
  { id: '443609379021593', emoji: '🙏', label: 'biết ơn' },
  { id: '525497104142297', emoji: '😇', label: 'có phúc' },
  { id: '494709810570459', emoji: '😍', label: 'đang yêu' },
  { id: '379355252154431', emoji: '😤', label: 'tự hào' },
  { id: '460758320708708', emoji: '🎉', label: 'như lễ hội' },
  { id: '477906418922117', emoji: '😄', label: 'vui vẻ' },
  { id: '502842009736003', emoji: '✨', label: 'tuyệt vời' },
  { id: '380040505422122', emoji: '🤗', label: 'rất tuyệt' },
  { id: '235625646568477', emoji: '😌', label: 'hài lòng' },
  { id: '257237487735977', emoji: '😎', label: 'thư giãn' },
  { id: '361889323906463', emoji: '💪', label: 'có động lực' },
  { id: '481524978563580', emoji: '🔥', label: 'quyết tâm' },
  { id: '304503342999403', emoji: '😏', label: 'tự tin' },
  { id: '385225238232619', emoji: '🍀', label: 'may mắn' },
  { id: '125401434308511', emoji: '🌈', label: 'hy vọng' },
  { id: '182008128606193', emoji: '🤤', label: 'đói bụng' },
  { id: '542241122475897', emoji: '🏃', label: 'bận rộn' },
  { id: '457215007658974', emoji: '😫', label: 'mệt mỏi' },
  { id: '447011778694338', emoji: '😴', label: 'buồn ngủ' },
  { id: '123408067820719', emoji: '😲', label: 'bất ngờ' },
  { id: '122644777898046', emoji: '🥹', label: 'hoài niệm' },
  { id: '175710752574432', emoji: '😢', label: 'buồn' },
  { id: '230944533704180', emoji: '😔', label: 'cô đơn' },
  { id: '169789739868247', emoji: '😟', label: 'lo lắng' },
  { id: '474440915941169', emoji: '😠', label: 'tức giận' },
];
export const feelingOf = (id: string) => FEELINGS.find((f) => f.id === id);

/** Trang gắn thẻ bằng "@Tên" ngay trong bài, xóa chữ đi là hết gắn */
export const activeMentions = (text: string, tags: PostExtras['tags']): PostExtras['tags'] =>
  tags.filter((t) => text.includes(`@${t.name}`));

/** Bỏ dấu để tìm tên gõ không dấu */
export const plainText = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

/** Tin do máy gửi thay người. Không có = người gửi, hoặc tin gửi trước khi có phần này. */
export type SentBy = 'ai' | 'ai-ok' | 'reply' | 'greet' | 'order' | 'post';

export interface SentByTag {
  label: string;
  title: string;
  ai: boolean;
  /** Bề ngang nhãn, để chừa chỗ ở cuối dòng chữ */
  width: number;
}

const ai = (title: string): SentByTag => ({ label: 'AI', title, ai: true, width: 40 });
const auto = (title: string): SentByTag => ({ label: 'Tự động', title, ai: false, width: 68 });

const TAGS: Record<SentBy, SentByTag> = {
  ai: ai('AI tự trả lời'),
  'ai-ok': ai('AI soạn, đã được duyệt trước khi gửi'),
  reply: auto('Trả lời theo mẫu'),
  greet: auto('Tin nhắn hàng loạt'),
  order: auto('Tin báo đơn hàng gửi tự động'),
  post: auto('Bài hẹn giờ gửi tự động'),
};

/** Worker mới hơn có thể gửi loại web chưa biết */
export const sentByTag = (by?: string): SentByTag | undefined => TAGS[by as SentBy];

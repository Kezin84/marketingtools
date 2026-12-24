import type { AiMode, AiPlatform } from '@/utils/aiApi';
import { callWorker, qs } from '@/utils/facebookApi';

export interface ChatTarget {
  platform: AiPlatform;
  account: string;
  chat: string;
}

/** Trả lời tự động và trả lời AI đang thế nào với một khách */
export interface ChatAutoView {
  /** null = nền tảng này chưa chạy phần tự động trả lời */
  auto: {
    /** Nick đang bật */
    account: boolean;
    /** Khách này không bị tắt riêng */
    chat: boolean;
    /** Đang nghỉ vì vừa có người rep tay, 0 = không nghỉ */
    pausedUntil: number;
    skip: '' | 'excluded' | 'archived';
  } | null;
  ai: { hasKey: boolean; mode: AiMode; chat: boolean; archived: boolean };
}

export const chatAutoApi = {
  get: (target: ChatTarget) => callWorker<ChatAutoView>(`chat-auto?${qs({ ...target })}`),
  set: (target: ChatTarget & { name: string }, patch: { auto?: boolean; ai?: boolean }) =>
    callWorker<ChatAutoView>('chat-auto', { ...target, ...patch }),
};

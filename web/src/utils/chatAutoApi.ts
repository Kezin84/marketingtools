import type { AiMode, AiPlatform } from '@/utils/aiApi';
import { callWorker, qs } from '@/utils/facebookApi';

export interface ChatTarget {
  platform: AiPlatform;
  account: string;
  chat: string;
}

/** Các phần của trả lời theo mẫu mà mỗi khách bật tắt riêng được */
export type ChatPartId = 'ask' | 'menu' | 'greet' | 'timed' | 'follow';
export interface ChatPartState {
  id: ChatPartId;
  /** Nick đang bật phần này */
  nick: boolean;
  /** Không bị tắt riêng với khách này */
  chat: boolean;
  text: string;
}

/** Trả lời tự động và trả lời AI đang thế nào với một khách */
export interface ChatAutoView {
  /** null = nền tảng này chưa chạy phần tự động trả lời */
  auto: {
    /** Nick đang bật */
    account: boolean;
    /** Khách này không bị tắt riêng */
    chat: boolean;
    /** Menu và từ khoá đang nghỉ vì vừa có người rep tay, 0 = không nghỉ */
    pausedUntil: number;
    skip: '' | 'excluded' | 'archived';
    /** Điện thoại chạy gói cũ thì không có hai mục này */
    restUntil?: number;
    parts?: ChatPartState[];
  } | null;
  ai: { hasKey: boolean; mode: AiMode; chat: boolean; archived: boolean; restUntil?: number };
}

/** Ai trả lời khách: theo mẫu, AI, cả hai, hay chủ nick tự nhắn */
export type ChatMode = 'rules' | 'ai' | 'both' | 'me';

export const rulesRun = (v: ChatAutoView): boolean =>
  Boolean(v.auto && v.auto.account && v.auto.chat && !v.auto.skip);
export const aiRuns = (v: ChatAutoView): boolean =>
  v.ai.hasKey && v.ai.mode !== 'off' && v.ai.chat && !v.ai.archived;

export function modeOf(v: ChatAutoView): ChatMode {
  if (rulesRun(v)) return aiRuns(v) ? 'both' : 'rules';
  return aiRuns(v) ? 'ai' : 'me';
}
/** Đang nghỉ với khách này tới lúc nào, 0 = không nghỉ */
export function restOf(v: ChatAutoView): number {
  const until = Math.max(v.auto?.restUntil || 0, v.ai.restUntil || 0);
  return modeOf(v) !== 'me' && until > Date.now() ? until : 0;
}

export interface ChatAutoPatch {
  auto?: boolean;
  ai?: boolean;
  part?: ChatPartId;
  on?: boolean;
  /** Cho máy nghỉ tới lúc này, 0 = chạy lại */
  rest?: number;
}

/** Chỉ gửi phần phải đổi. Chọn tự trả lời thì tắt cả hai, để nick bật sau này máy vẫn không chen vào */
export function patchFor(v: ChatAutoView, mode: ChatMode): ChatAutoPatch {
  const patch: ChatAutoPatch = {};
  const rules = mode === 'rules' || mode === 'both';
  const ai = mode === 'ai' || mode === 'both';
  if (v.auto && v.auto.chat !== rules && (rules || mode === 'me' || v.auto.account)) {
    patch.auto = rules;
  }
  if (v.ai.chat !== ai && (ai || mode === 'me' || (v.ai.hasKey && v.ai.mode !== 'off'))) {
    patch.ai = ai;
  }
  if (restOf(v)) patch.rest = 0;
  return patch;
}

export const chatAutoApi = {
  get: (target: ChatTarget) => callWorker<ChatAutoView>(`chat-auto?${qs({ ...target })}`),
  set: (target: ChatTarget & { name: string }, patch: ChatAutoPatch) =>
    callWorker<ChatAutoView>('chat-auto', { ...target, ...patch }),
};

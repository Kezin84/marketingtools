import { getWorkerBaseUrl } from '@/config/firebase';
import { waitForNews } from '@/utils/eventLine';
import { callWorker } from '@/utils/facebookApi';

/** Khớp với worker/src/calls/callHub.ts */
export type CallPlatform = 'telegram' | 'zalo' | 'whatsapp' | 'page';
export type CallPhase = 'calling' | 'ringing' | 'connecting' | 'talking' | 'ended';
export type CallEnd = 'hangup' | 'missed' | 'declined' | 'busy' | 'failed' | 'elsewhere';

export interface LiveCall {
  id: string;
  platform: CallPlatform;
  account: string;
  nick: string;
  chat: string;
  name: string;
  avatar?: string;
  video: boolean;
  out: boolean;
  phase: CallPhase;
  at: number;
  talkAt?: number;
  end?: CallEnd;
  note?: string;
  owner: string;
  /** Khách của Trang chưa cho gọi, gửi lời xin phép được */
  needsConsent?: boolean;
}

export interface CallEvents {
  boot: string;
  seq: number;
  platforms: CallPlatform[];
  calls: LiveCall[];
  signals: Array<{ call: string; data: unknown }>;
}

export interface CallTarget {
  platform: CallPlatform;
  account: string;
  nick: string;
  chat: string;
  name: string;
  avatar?: string;
}

/** Mỗi trang đang mở có một mã, để cuộc gọi chỉ thuộc về một trang */
export const CALL_PAGE = crypto.randomUUID();

export const callApi = {
  events: (since: number, boot: string, abort: AbortController) =>
    waitForNews<CallEvents>(
      'calls/events',
      { since: String(since), boot, page: CALL_PAGE },
      abort
    ),
  start: (to: CallTarget, video: boolean) =>
    callWorker<LiveCall>('calls/start', {
      platform: to.platform,
      account: to.account,
      chat: to.chat,
      video,
      page: CALL_PAGE,
    }),
  /** Gửi khách lời xin phép gọi */
  ask: ({ platform, account, chat }: Pick<LiveCall, 'platform' | 'account' | 'chat'>) =>
    callWorker<null>('calls/ask', { platform, account, chat }),
  accept: (id: string) => callWorker<LiveCall>('calls/accept', { id, page: CALL_PAGE }),
  hangUp: (id: string, failed = '') =>
    callWorker<null>('calls/hangup', { id, page: CALL_PAGE, failed }, 15_000),
  signal: (id: string, items: unknown[]) =>
    callWorker<null>('calls/signal', { id, page: CALL_PAGE, items }, 15_000),
};

/** Đang đóng trang: trình duyệt chỉ cho gửi nốt một yêu cầu ngắn */
export function hangUpOnLeave(id: string, idToken: string): void {
  void fetch(`${getWorkerBaseUrl()}/api/calls/hangup`, {
    method: 'POST',
    keepalive: true,
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, page: CALL_PAGE }),
  }).catch(() => undefined);
}

export const PLATFORM_NAMES: Record<CallPlatform, string> = {
  telegram: 'Telegram',
  zalo: 'Zalo',
  whatsapp: 'WhatsApp',
  page: 'Trang Facebook',
};

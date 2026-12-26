import type { AccountDoc } from '@/types';
import { PHASE_LABEL, type MessengerPhase } from '@/utils/messengerApi';

/** Trạng thái một nick, dùng cho cột nick và bảng chọn nick trên điện thoại */
export interface NickState {
  live: boolean;
  /** Tắt hoặc lỗi */
  off: boolean;
  sub: string;
}

export const telegramNickState = (acc: AccountDoc): NickState => {
  if (acc.status === 'online') {
    return { live: true, off: false, sub: acc.username ? `@${acc.username}` : 'Đang chạy' };
  }
  return acc.status === 'connecting'
    ? { live: false, off: false, sub: 'Đang kết nối' }
    : { live: false, off: true, sub: 'Đang tắt' };
};

export const phaseNickState = (phase: MessengerPhase): NickState => ({
  live: phase === 'connected',
  off: phase === 'logged_out' || phase === 'error',
  sub: PHASE_LABEL[phase],
});

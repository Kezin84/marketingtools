import { Api } from 'teleproto';
import { callText, makeCall, type CallInfo } from '../utils/callInfo';

/** Telegram ghi cuộc gọi bằng loại tin riêng, không phải tin nhắn thường. Không phải cuộc gọi thì null. */
export function callOf(m: unknown): CallInfo | null {
  if (!(m instanceof Api.MessageService)) return null;
  const { action } = m;
  if (action instanceof Api.MessageActionPhoneCall) {
    const { reason } = action;
    return makeCall({
      video: action.video,
      seconds: action.duration,
      result:
        reason instanceof Api.PhoneCallDiscardReasonMissed
          ? 'missed'
          : reason instanceof Api.PhoneCallDiscardReasonBusy
            ? 'declined'
            : undefined,
    });
  }
  if (action instanceof Api.MessageActionConferenceCall) {
    return makeCall({
      video: action.video,
      group: true,
      seconds: action.duration,
      result: action.missed ? 'missed' : undefined,
    });
  }
  return null;
}

/**
 * Tin hiện được trong khung chat: tin thường và cuộc gọi. Hai loại chung các hàm đọc người gửi,
 * cuộc gọi chỉ thiếu phần chữ và tệp, mà mọi nơi đọc đều coi các phần đó là có thể trống.
 */
export const isChatMessage = (m: unknown): m is Api.Message =>
  m instanceof Api.Message || callOf(m) !== null;

/** Chữ của tin, cuộc gọi thì là câu mô tả */
export function textOf(m: Api.Message, mine = Boolean(m.out)): string {
  const call = callOf(m);
  return call ? callText(call, mine) : m.message || '';
}
export const callField = (m: Api.Message): { call?: CallInfo } => {
  const call = callOf(m);
  return call ? { call } : {};
};

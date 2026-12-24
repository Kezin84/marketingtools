import crypto from 'node:crypto';

/**
 * Mở khóa các cuộc trò chuyện ẩn. Mỗi nick một mã PIN 4 số riêng, đặt trong app Zalo.
 * Nhập đúng thì trình duyệt đó nhận một chìa khóa tạm, máy khác vẫn phải tự nhập.
 * Mã PIN không được lưu lại ở đâu cả.
 */
export const zaloPinTiming = { block: 5 * 60_000, key: 12 * 3600_000 };
const MAX_WRONG = 5;

const keys = new Map<string, { account: string; pinHash: string; until: number }>();
const wrong = new Map<string, { count: number; until: number }>();

/** Báo lỗi nếu nick này đang bị khóa vì nhập sai nhiều lần. Hỏi trước khi gọi Zalo. */
export function checkPinAllowed(account: string, pin: string): void {
  if (!/^\d{4}$/.test(pin)) throw new Error('Mã PIN phải đúng 4 chữ số');
  const w = wrong.get(account);
  if (!w || w.count < MAX_WRONG) return;
  const left = w.until - Date.now();
  if (left > 0) {
    throw new Error(`Nhập sai quá nhiều lần, chờ ${Math.ceil(left / 60_000)} phút rồi thử lại`);
  }
  wrong.delete(account);
}

/** pinHash = mã PIN mà Zalo trả về, đã băm MD5 */
export function openWithPin(account: string, pin: string, pinHash: string): string {
  // Kiểm tra lại vì nhiều yêu cầu có thể cùng chờ Zalo trả lời
  checkPinAllowed(account, pin);
  if (crypto.createHash('md5').update(pin).digest('hex') !== pinHash.toLowerCase()) {
    const count = (wrong.get(account)?.count || 0) + 1;
    wrong.set(account, { count, until: Date.now() + zaloPinTiming.block });
    throw new Error(
      count < MAX_WRONG
        ? `Sai mã PIN, còn ${MAX_WRONG - count} lần thử`
        : `Nhập sai quá nhiều lần, chờ ${Math.ceil(zaloPinTiming.block / 60_000)} phút rồi thử lại`
    );
  }
  wrong.delete(account);
  for (const [k, v] of keys) if (v.until < Date.now()) keys.delete(k);
  const key = crypto.randomBytes(24).toString('hex');
  keys.set(key, { account, pinHash, until: Date.now() + zaloPinTiming.key });
  return key;
}

export function isPinKey(account: string, key: string): boolean {
  const k = keys.get(key);
  return k?.account === account && k.until > Date.now();
}

export function dropPinKey(key: string): void {
  keys.delete(key);
}

/** Đổi mã PIN trong app Zalo thì chìa khóa cũ hết dùng được. Không truyền pinHash = bỏ hết. */
export function dropOldPinKeys(account: string, pinHash?: string): void {
  for (const [k, v] of keys) if (v.account === account && v.pinHash !== pinHash) keys.delete(k);
  if (pinHash === undefined) wrong.delete(account);
}

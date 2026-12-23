/** Đọc hiểu tin khách khi bot đang hỏi thông tin đơn hàng. File này chỉ xử lý chữ, không gửi gì. */

export type OrderStep = 'quantity' | 'address' | 'phone' | '';

export interface OrderFields {
  quantity: string;
  address: string;
  phone: string;
}

const NUMBER_WORD =
  /(^|\s)(một|mot|hai|ba|bốn|bon|năm|nam|sáu|sau|bảy|bay|tám|tam|chín|chin|mười|muoi|nửa|nua|vài|vai|chục|chuc)(?=\s|$|[.,!])/i;
const PHONE = /(?:\+|\b)\d[\d\s.-]{7,16}\d\b/g;

const clean = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Số điện thoại Việt Nam hoặc Philippines nằm trong tin, bỏ trống nếu không có */
export function findPhone(text: string): string {
  for (const raw of text.match(PHONE) || []) {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 13) continue;
    if (/^(0|84|63|9)/.test(digits)) return clean(raw);
  }
  return '';
}

/** "Shop còn tôm hùm không ạ" -> "tôm hùm". Không tách được thì giữ nguyên câu */
export function guessItem(text: string): string {
  const line = clean(text);
  const m = line.match(/(?:^|\s)(?:còn|có|con|co)\s+(.+?)\s+(?:không|khong|hông|hong|hok|ko|kh|k)(?=\s|$|[?.!,])/i);
  const item = (m?.[1] || line).replace(/^(?:bán|ban|món|mon)\s+/i, '');
  return item.slice(0, 200);
}

/**
 * Điền tin khách vào đúng ô còn thiếu. Khách hay gửi gộp nên số điện thoại được nhặt ra ở bước nào
 * cũng được. Trả về null khi tin không giống câu trả lời cho bước đang hỏi.
 */
export function readAnswer(
  step: OrderStep,
  text: string,
  current: OrderFields
): OrderFields | null {
  const next = { ...current };
  const phone = findPhone(text);
  const rest = clean(phone ? text.replace(phone, ' ') : text).replace(/^[\s,.;-]+|[\s,;-]+$/g, '');

  if (step === 'quantity') {
    if (rest.length > 60 || !(/\d/.test(rest) || NUMBER_WORD.test(rest))) return null;
    next.quantity = rest;
  } else if (step === 'address') {
    if (rest.length < 5) return null;
    next.address = rest.slice(0, 300);
  } else if (step === 'phone') {
    if (!phone) return null;
  } else {
    return null;
  }
  if (phone) next.phone = phone;
  return next;
}

export function nextStep(f: OrderFields): OrderStep {
  if (!f.quantity) return 'quantity';
  if (!f.address) return 'address';
  if (!f.phone) return 'phone';
  return '';
}

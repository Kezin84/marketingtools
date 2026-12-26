/** Nhặt số điện thoại và địa chỉ khách gửi trong tin nhắn, để gợi ý lưu vào hồ sơ. */

const PHONE = /(?:\+|\b)\d[\d\s.-]{7,16}\d\b/g;
const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();
export const digitsOf = (s: string): string => s.replace(/\D/g, '');

/** Số Việt Nam hoặc Philippines, giống cách worker đọc tin đặt hàng */
export function findPhone(text: string): string {
  for (const raw of text.match(PHONE) || []) {
    const digits = digitsOf(raw);
    if (digits.length < 9 || digits.length > 13) continue;
    if (/^(0|84|63|9)/.test(digits)) return clean(raw);
  }
  return '';
}

const PLACE =
  /(^|[\s,.])(đường|phố|phường|quận|huyện|thị xã|thị trấn|xã|thôn|xóm|ấp|khu phố|kdc|kđt|chung cư|toà|tòa|căn hộ|ngõ|ngách|hẻm|kiệt|tỉnh|thành phố|tp|q\.?\s?\d+|p\.?\s?\d+|hà nội|sài gòn|hcm|hồ chí minh|đà nẵng|hải phòng|cần thơ|huế|street|st\.|brgy|barangay|city|bldg|building|tower|condo|unit|makati|manila|pasay|taguig|quezon)(?=$|[\s,.\d])/iu;
/** "5 cái", "20k", "3 giờ": số đếm chứ không phải số nhà */
const COUNT =
  /^\d+\s*(k|tr|triệu|nghìn|ngàn|đ|vnd|cái|chiếc|bộ|đôi|hộp|thùng|chai|gói|kg|g|lít|size|người|ngày|giờ|h|phút|tháng|năm|tuổi|lần|cây|con|suất|phần|bịch|túi|tấm|mẫu|màu)(?=$|[\s,.])/iu;
/** "Đà Nẵng nhé, giao trước thứ sáu": từ đây trở đi là lời nhắn, không phải địa chỉ */
const TALK = /[\s,]+(nhé|nha|nhá|ạ|giúp|giùm)(?=$|[\s,.!]).*$/iu;
const HOUSE = /(^|[:,]\s*)(số nhà |nhà số |số |nhà )?\d+[\p{L}]?([/-]\d+[\p{L}]?)*\s+\p{Lu}\p{L}+/u;

/** Trả về phần giống địa chỉ, không chắc thì để trống */
export function findAddress(text: string): string {
  const phone = findPhone(text);
  for (const line of text.split('\n')) {
    const rest = clean(phone ? line.replace(phone, ' ') : line)
      .replace(/^(địa chỉ|đ\/c|đc|dc|giao (về|tới|đến)|ship (về|tới|đến)|address)\s*[:-]?\s*/iu, '')
      .replace(TALK, '')
      .replace(/^[\s,.;:-]+|[\s,;:-]+$/g, '');
    if (rest.length < 8 || rest.length > 200 || rest.includes('?') || /https?:/i.test(rest))
      continue;
    if (COUNT.test(rest)) continue;
    if (HOUSE.test(rest) || (PLACE.test(rest) && /[\d,]/.test(rest))) return rest;
  }
  return '';
}

/** Một tin trong khung chat, chỉ lấy phần cần để đọc thông tin khách */
export interface CustomerLine {
  text: string;
  mine: boolean;
  at: number;
}

const LOOK_BACK = 40;

/**
 * Số và địa chỉ mới nhất khách đã gửi. Ô nào đã có thì chỉ gợi ý khi khách gửi cái khác sau lần lưu cuối.
 */
export function suggestContact(
  lines: CustomerLine[],
  saved: { phone: string; address: string; at: number }
): { phone: string; address: string } {
  const recent = lines
    .slice(-LOOK_BACK)
    .filter((l) => !l.mine && l.text)
    .reverse();
  const pick = (read: (s: string) => string, now: string, same: (a: string) => string): string => {
    for (const l of now ? recent.filter((x) => x.at > saved.at) : recent) {
      const found = read(l.text);
      if (found) return same(found) === same(now) ? '' : found;
    }
    return '';
  };
  return {
    phone: pick(findPhone, saved.phone, digitsOf),
    address: pick(findAddress, saved.address, (s) => clean(s).toLowerCase()),
  };
}

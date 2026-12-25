/** Số điện thoại về dạng quốc tế không có dấu cộng: 0901 234 567 -> 84901234567 */
export function normalizePhone(input: string): string {
  const compact = input.replace(/[\s.\-()]/g, '');
  const wrong = new Error('Số điện thoại chưa đúng');
  if (!/^\+?\d+$/.test(compact)) throw wrong;
  const digits = compact.replace(/^\+|^00/, '');
  const abroad = digits !== compact;
  let phone = digits;
  if (!abroad && digits.startsWith('0')) phone = `84${digits.slice(1)}`;
  else if (!abroad && digits.length === 9) phone = `84${digits}`;
  phone = phone.replace(/^840/, '84');
  if (phone.startsWith('84') ? !/^84\d{9,10}$/.test(phone) : !/^\d{8,15}$/.test(phone)) throw wrong;
  return phone;
}

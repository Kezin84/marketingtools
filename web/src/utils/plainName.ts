/** Tên viết bằng chữ kiểu cách ("𝘾𝙇𝘼𝙐𝘿𝙀 ᴬᴵ") đổi về chữ thường ("CLAUDE AI") cho dễ đọc ở cỡ nhỏ. */
export const plainName = (name: string): string => name.normalize('NFKC').trim() || name;

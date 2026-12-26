import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';

export type PushPlatform =
  'telegram' | 'page' | 'messenger' | 'zalo' | 'instagram' | 'threads' | 'whatsapp';

/** Cuộc trò chuyện của một thông báo, tên ngắn vì cả gói chỉ được 4 KB */
export interface PushRef {
  /** Nền tảng */
  p: PushPlatform;
  /** Nick hoặc Trang */
  a: string;
  /** Cuộc trò chuyện */
  c: string;
  /** Khách của Trang */
  u?: string;
  /** Ảnh khách vừa gửi: mã tin, hoặc địa chỉ tệp trên máy chủ tin nhắn */
  m?: string;
  /** Trang: giờ của tin này, để "Đã xem" không nuốt tin tới sau */
  t?: number;
}

const TTL_MS = 24 * 60 * 60_000;
const MAX_TICKET = 1_500;
const keyFile = path.join(env.dataDir, 'push-key');
let key: Buffer | null = null;

/** Khóa ký nằm trên điện thoại, còn nguyên khi khởi động lại nên thông báo cũ vẫn bấm được */
function signingKey(): Buffer {
  if (key) return key;
  try {
    const saved = fs.readFileSync(keyFile);
    if (saved.length === 32) return (key = saved);
  } catch {
    // Chưa có thì tạo mới
  }
  key = crypto.randomBytes(32);
  try {
    fs.writeFileSync(keyFile, key, { mode: 0o600 });
  } catch (err) {
    console.warn('[Push] Chưa lưu được khóa ký:', (err as Error).message);
  }
  return key;
}

const sign = (body: string): string =>
  crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');

/**
 * Lúc thông báo hiện ra thì app đang đóng, không có phiên đăng nhập. Vé này chỉ mở được đúng ảnh và
 * nút "Đã xem" của một cuộc trò chuyện, trong một ngày.
 */
export function pushTicket(ref: PushRef): string {
  const body = Buffer.from(JSON.stringify({ ...ref, e: Date.now() + TTL_MS })).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function readPushTicket(raw: unknown): PushRef | null {
  if (typeof raw !== 'string' || raw.length > MAX_TICKET) return null;
  const [body, mark, extra] = raw.split('.');
  if (!body || !mark || extra !== undefined) return null;
  const a = Buffer.from(mark);
  const b = Buffer.from(sign(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const ref = JSON.parse(Buffer.from(body, 'base64url').toString()) as PushRef & { e: number };
  return ref.e > Date.now() ? ref : null;
}

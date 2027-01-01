import path from 'node:path';
import { Router } from 'express';
import { readEncrypted, writeEncrypted } from '../autoReply/plainSend';
import { env } from '../config/env';

/**
 * Địa chỉ và mã của máy tính chạy Trình duyệt ảo, cất một chỗ để thiết bị nào đăng nhập web
 * cũng tự nối được. Có mã này là điều khiển được máy tính, nên lưu có khoá và chỉ trả cho chủ app.
 */
interface SharedPc {
  url: string;
  token: string;
  name: string;
  /** Tài khoản Tailscale phải đăng nhập trên thiết bị kia */
  account: string;
  updatedAt: number;
}

const FILE = path.join(env.dataDir, 'shared-pc.enc');
const str = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

/** Chỉ nhận địa chỉ Tailscale, để mã không bao giờ bị gửi sang trang lạ */
function cleanUrl(raw: unknown): string {
  try {
    const u = new URL(str(raw, 300));
    return u.protocol === 'https:' && u.hostname.endsWith('.ts.net') ? u.origin : '';
  } catch {
    return '';
  }
}

export function createSharedPcRouter(): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    let pc: SharedPc | null = null;
    try {
      pc = readEncrypted<SharedPc>(FILE);
    } catch {
      // Tệp hỏng thì coi như chưa lưu, máy tính sẽ ghi lại
    }
    res.set('Cache-Control', 'no-store').json({ result: { pc } });
  });
  router.post('/', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const url = cleanUrl(body.url);
    const token = str(body.token, 200);
    if (!url || token.length < 16) {
      res.status(400).json({ error: 'Địa chỉ hoặc mã của máy tính chưa đúng' });
      return;
    }
    const pc: SharedPc = {
      url,
      token,
      name: str(body.name, 80) || 'Máy tính',
      account: str(body.account, 120),
      updatedAt: Date.now(),
    };
    writeEncrypted(FILE, pc);
    res.set('Cache-Control', 'no-store').json({ result: { pc } });
  });
  return router;
}

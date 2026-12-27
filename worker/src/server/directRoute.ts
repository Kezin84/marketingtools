import crypto from 'node:crypto';
import dgram from 'node:dgram';
import type { Request, Response } from 'express';
import { env } from '../config/env';

/**
 * Trình duyệt đi thẳng tới điện thoại qua Tailscale. Địa chỉ và khóa chỉ đưa cho người đã đăng nhập,
 * sau đó trình duyệt dùng khóa để chắc rằng máy ở địa chỉ đó đúng là điện thoại này.
 */
const key = crypto.randomBytes(32).toString('hex');
const TAILSCALE = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
/** Máy chủ tên miền của Tailscale. Chỉ hỏi hệ thống sẽ đi bằng địa chỉ nào chứ không gửi gì. */
const TAILSCALE_DNS = '100.100.100.100';

function tailscaleAddress(): Promise<string> {
  return new Promise((resolve) => {
    // Termux không cho đọc danh sách mạng nên phải hỏi kiểu này
    const socket = dgram.createSocket('udp4');
    const done = (address: string): void => {
      socket.close();
      resolve(TAILSCALE.test(address) ? address : '');
    };
    socket.once('error', () => done(''));
    socket.connect(53, TAILSCALE_DNS, () => done(socket.address().address));
  });
}

export async function sendDirectRoute(_req: Request, res: Response): Promise<void> {
  const address = await tailscaleAddress();
  if (!address) {
    res.status(400).json({ ok: false, error: 'Điện thoại chưa bật Tailscale' });
    return;
  }
  res.json({ ok: true, result: { url: `http://${address}:${env.mediaServerPort}`, key } });
}

export function proveDirectRoute(req: Request, res: Response): void {
  const nonce = String(req.query.n || '');
  if (!/^[\w-]{16,64}$/.test(nonce)) {
    res.status(400).json({ ok: false, error: 'Thiếu mã kiểm tra' });
    return;
  }
  res.json({ proof: crypto.createHmac('sha256', key).update(nonce).digest('hex') });
}

/** Ghi vào trả lời thời gian worker làm việc này, để web biết chậm ở đường truyền hay ở nền tảng */
export function timeReplies(_req: Request, res: Response, next: () => void): void {
  const began = performance.now();
  const json = res.json.bind(res);
  res.json = (body) => {
    if (!res.headersSent) {
      res.setHeader('X-Worker-Ms', String(Math.max(1, Math.round(performance.now() - began))));
    }
    return json(body);
  };
  next();
}

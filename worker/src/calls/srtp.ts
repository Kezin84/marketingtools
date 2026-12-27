import crypto from 'node:crypto';
import { rtpHeaderSize, seqGap } from './rtp';

const TAG = 10;
/** 16 byte khóa và 14 byte muối */
export const SRTP_MASTER = 30;

/** Mã hóa gói RTP theo RFC 3711, kiểu AES_CM_128_HMAC_SHA1_80. Hai chiều dùng chung một khóa. */
export class Srtp {
  private readonly cipher: Buffer;
  private readonly auth: Buffer;
  private readonly salt: Buffer;
  /** Số thứ tự đầy đủ gần nhất của từng dòng */
  private readonly out = new Map<number, number>();
  private readonly in = new Map<number, number>();

  constructor(master: Buffer) {
    if (master.length < SRTP_MASTER) throw new Error('Khóa cuộc gọi quá ngắn');
    const key = master.subarray(0, 16);
    const salt = master.subarray(16, SRTP_MASTER);
    const derive = (label: number, size: number): Buffer => {
      const iv = Buffer.alloc(16);
      salt.copy(iv);
      iv[7] ^= label;
      return crypto.createCipheriv('aes-128-ctr', key, iv).update(Buffer.alloc(size));
    };
    this.cipher = derive(0, 16);
    this.auth = derive(1, 20);
    this.salt = derive(2, 14);
  }

  private crypt(p: Buffer, head: number, index: number): Buffer {
    const iv = Buffer.alloc(16);
    this.salt.copy(iv);
    for (let i = 0; i < 4; i++) iv[4 + i] ^= p[8 + i];
    const at = Buffer.alloc(6);
    at.writeUIntBE(index, 0, 6);
    for (let i = 0; i < 6; i++) iv[8 + i] ^= at[i];
    const body = crypto.createCipheriv('aes-128-ctr', this.cipher, iv).update(p.subarray(head));
    return Buffer.concat([p.subarray(0, head), body]);
  }
  private sign(p: Buffer, index: number): Buffer {
    const round = Buffer.alloc(4);
    round.writeUInt32BE(Math.floor(index / 0x10000) >>> 0, 0);
    return crypto.createHmac('sha1', this.auth).update(p).update(round).digest().subarray(0, TAG);
  }
  private indexOf(seen: Map<number, number>, p: Buffer): { ssrc: number; index: number } {
    const seq = p.readUInt16BE(2);
    const ssrc = p.readUInt32BE(8);
    const last = seen.get(ssrc);
    const index = last === undefined ? seq : last + seqGap(last & 0xffff, seq);
    return { ssrc, index: index < 0 ? seq : index };
  }

  protect(p: Buffer): Buffer {
    const head = rtpHeaderSize(p);
    if (!head) return p;
    const { ssrc, index } = this.indexOf(this.out, p);
    this.out.set(ssrc, Math.max(index, this.out.get(ssrc) ?? 0));
    const sealed = this.crypt(p, head, index);
    return Buffer.concat([sealed, this.sign(sealed, index)]);
  }
  /** null = gói này không được mã hóa bằng khóa của cuộc gọi */
  open(p: Buffer): Buffer | null {
    const head = rtpHeaderSize(p);
    if (!head || p.length < head + TAG) return null;
    const { ssrc, index } = this.indexOf(this.in, p);
    const sealed = p.subarray(0, p.length - TAG);
    if (!crypto.timingSafeEqual(this.sign(sealed, index), p.subarray(p.length - TAG))) return null;
    this.in.set(ssrc, Math.max(index, this.in.get(ssrc) ?? 0));
    return this.crypt(sealed, head, index);
  }
}

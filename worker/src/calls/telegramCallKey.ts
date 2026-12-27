import crypto from 'node:crypto';

/**
 * Hai máy tự thỏa thuận khóa của cuộc gọi, máy chủ Telegram chỉ chuyển hộ nên không nghe được.
 * Theo tài liệu core.telegram.org/api/end-to-end/video-calls.
 */
const KEY_BYTES = 256;
/** Số nguyên tố Telegram đang dùng. Máy chủ đưa số khác thì không gọi, tránh bị tráo khóa. */
const PRIME_SHA256 = '02f85e7687fc6f33ba678226a963b3c8a191b47c890cf30debe17c1d623b5af1';
const SAFE_EDGE = 1n << 1984n;

const toNumber = (b: Buffer): bigint => BigInt(`0x${b.toString('hex') || '0'}`);
const toBytes = (n: bigint): Buffer =>
  Buffer.from(n.toString(16).padStart(KEY_BYTES * 2, '0'), 'hex');
export const sha256 = (...parts: Buffer[]): Buffer => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

function power(base: bigint, exponent: bigint, prime: bigint): bigint {
  let result = 1n;
  let b = base % prime;
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % prime;
    b = (b * b) % prime;
  }
  return result;
}

export interface DhNumbers {
  p: Buffer;
  g: number;
  random: Buffer;
}

export class CallKey {
  private readonly prime: bigint;
  private readonly secret: bigint;
  /** g_a nếu mình gọi đi, g_b nếu mình nghe */
  readonly mine: Buffer;
  private shared: Buffer | null = null;

  constructor({ p, g, random }: DhNumbers) {
    if (p.length !== KEY_BYTES || sha256(p).toString('hex') !== PRIME_SHA256) {
      throw new Error('Telegram đưa bộ số lạ để tạo khóa cuộc gọi');
    }
    if (![3, 4, 5, 7].includes(g)) throw new Error('Telegram đưa bộ số lạ để tạo khóa cuộc gọi');
    this.prime = toNumber(p);
    // Trộn số ngẫu nhiên của mình với của máy chủ, máy mình có yếu thì khóa vẫn khó đoán
    const own = crypto.randomBytes(KEY_BYTES);
    for (let i = 0; i < Math.min(random.length, own.length); i++) own[i] ^= random[i];
    this.secret = (toNumber(own) % (this.prime - 3n)) + 2n;
    this.mine = toBytes(this.checked(power(BigInt(g), this.secret, this.prime)));
  }

  private checked(value: bigint): bigint {
    if (value <= SAFE_EDGE || value >= this.prime - SAFE_EDGE) {
      throw new Error('Khóa cuộc gọi không an toàn');
    }
    return value;
  }

  /** Mã băm gửi trước, để lúc đưa số thật không ai đổi được */
  get commitment(): Buffer {
    return sha256(this.mine);
  }

  /** promised = mã băm bên gọi đã gửi lúc đổ chuông, chỉ có khi mình là người nghe */
  combine(theirs: Buffer, promised?: Buffer): bigint {
    if (promised && !sha256(theirs).equals(promised)) {
      throw new Error('Khóa cuộc gọi không khớp');
    }
    this.shared = toBytes(power(this.checked(toNumber(theirs)), this.secret, this.prime));
    return this.fingerprint;
  }

  /** 8 byte cuối của SHA-1, là số có dấu như Telegram gửi */
  get fingerprint(): bigint {
    return crypto.createHash('sha1').update(this.key).digest().readBigInt64LE(12);
  }

  get key(): Buffer {
    if (!this.shared) throw new Error('Chưa có khóa cuộc gọi');
    return this.shared;
  }
}
